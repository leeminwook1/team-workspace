import { connectDB } from "@/lib/mongodb";
import { Reservation } from "@/models/Reservation";
import { Resource } from "@/models/Resource";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canMarkReturned } from "@/lib/permissions";
import { logActivity, reservationLabel } from "@/lib/activity";
import { notify } from "@/lib/notify";
import { tellTeamEquip } from "@/lib/equipNotice";
import { parseReturnCheck, reportIssue } from "@/lib/returnCheck";

// POST /api/reservations/:id/return — 반납 처리 (예약자·admin·과장·부과장·장비 관리 담당자)
export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const r: any = await Reservation.findById(params.id);
  if (!r) return json({ error: "예약을 찾을 수 없습니다." }, 404);
  if (r.status === "returned") return json({ error: "이미 반납 처리된 예약입니다." }, 409);
  if (r.status !== "booked") return json({ error: "취소된 예약은 반납할 수 없습니다." }, 400);

  const res: any = await Resource.findById(r.resourceId).select("name managerId").lean();
  if (!canMarkReturned(user, String(r.reservedBy), res?.managerId ? String(res.managerId) : null, r.teamId ? String(r.teamId) : null)) {
    return json({ error: "반납 처리 권한이 없습니다. (예약자·관리 담당자·과장단)" }, 403);
  }

  const body = await req.json().catch(() => null);
  const check = parseReturnCheck(body?.check);
  if (check && "error" in check) return json({ error: check.error }, 400);

  const now = new Date();
  const late = now.getTime() > new Date(r.endAt).getTime() + 10 * 60_000; // 10분 유예 후 지연 판정
  r.status = "returned";
  r.returnedAt = now;
  r.returnedBy = user.id;
  if (check) r.returnCheck = check;
  await r.save();
  if (check) await reportIssue([res?.name ?? "장비"], check, user, res?.managerId ? [String(res.managerId)] : [], r.teamId ? [String(r.teamId)] : []);

  const label = reservationLabel(res?.name ?? "자원", r.startAt, r.endAt);
  await logActivity({
    actorId: user.id, actorName: user.name, action: "status", targetType: "reservation",
    targetTitle: label,
    meta: { detail: late ? "지연 반납" : "반납 완료" },
  });

  // 알림 — 예약자·장비 관리 담당자에게 (처리한 본인 제외)
  const recipients = [String(r.reservedBy), res?.managerId ? String(res.managerId) : ""]
    .filter((id) => id && id !== user.id);
  await notify(recipients, {
    type: "reservation",
    title: late ? "⏰ 장비가 지연 반납되었습니다" : "✅ 장비가 반납되었습니다",
    body: `${label} — ${user.name} 님이 반납 처리`,
    link: "/resources",
  });

  await tellTeamEquip({ what: "return", teamId: r.teamId, names: [res?.name ?? "장비"], late, by: user, skip: recipients });
  return json({ returned: true, late });
}
