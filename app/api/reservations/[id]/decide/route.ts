import { connectDB } from "@/lib/mongodb";
import { Reservation } from "@/models/Reservation";
import { Resource } from "@/models/Resource";
import { badId, json, requireActiveUser } from "@/lib/api";
import { canManageResourceOf } from "@/lib/permissions";
import { notify } from "@/lib/notify";
import { tellTeamEquip } from "@/lib/equipNotice";
import { logActivity, reservationLabel } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";

// POST /api/reservations/:id/decide { approve: boolean } — 다른 과 장비 대여 요청 승인·거절 (장비 소속 과 과장·관리자)
export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  if (typeof body?.approve !== "boolean") return json({ error: "잘못된 요청입니다." }, 400);

  await connectDB();
  const r: any = await Reservation.findById(params.id);
  if (!r || r.status !== "pending") return json({ error: "이미 처리됐거나 없는 요청이에요." }, 404);
  const res: any = await Resource.findById(r.resourceId).select("name ownerTeamId status").lean();
  if (!res) return json({ error: "장비를 찾을 수 없어요." }, 404);
  if (!canManageResourceOf(user, res.ownerTeamId ? String(res.ownerTeamId) : null)) {
    return json({ error: "장비 소속 과 과장만 승인할 수 있어요." }, 403);
  }

  const label = reservationLabel(res.name ?? "자원", r.startAt, r.endAt);
  if (body.approve) {
    if (res.status && res.status !== "available") return json({ error: "장비가 지금 수리·고장 상태라 승인할 수 없어요." }, 409);
    // 원자적 승인 — 아직 대기 중일 때만
    const ok = await Reservation.findOneAndUpdate(
      { _id: r._id, status: "pending" },
      { $set: { status: "booked", decidedBy: user.id, decidedAt: new Date() } },
      { new: true }
    );
    if (!ok) return json({ error: "이미 처리된 요청이에요." }, 409);
  } else {
    const ok = await Reservation.findOneAndUpdate(
      { _id: r._id, status: "pending" },
      { $set: { status: "rejected", decidedBy: user.id, decidedAt: new Date() } }
    );
    if (!ok) return json({ error: "이미 처리된 요청이에요." }, 409);
  }

  await logActivity({
    actorId: user.id, actorName: user.name, action: "update", targetType: "reservation",
    targetTitle: label, meta: { detail: body.approve ? "대여 요청 승인" : "대여 요청 거절" },
  });
  await touchChanged("reservation");
  await notify([String(r.reservedBy)], {
    type: "reservation",
    title: body.approve ? "장비 대여 요청이 승인됐어요" : "장비 대여 요청이 거절됐어요",
    body: label,
    link: "/resources?requests=1",
  });
  if (body.approve) await tellTeamEquip({ what: "borrow", teamId: r.teamId, names: [res.name ?? "장비"], win: r, by: { id: String(r.reservedBy) } });
  return json({ status: body.approve ? "booked" : "rejected" });
}
