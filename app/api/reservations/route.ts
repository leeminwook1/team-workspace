import { connectDB } from "@/lib/mongodb";
import { Reservation } from "@/models/Reservation";
import "@/models/Resource";
import "@/models/User";
import "@/models/Team";
import { requireActiveUser, json, limitWrites } from "@/lib/api";
import { canReserve } from "@/lib/permissions";
import { reservationSchema } from "@/lib/validations";
import { postCreateGuard } from "@/lib/taskReservations";
import { logActivity, reservationLabel } from "@/lib/activity";
import { Resource } from "@/models/Resource";
import { resolveDeptId } from "@/lib/dept";
import { ownerLeaders, tooLongReservation, MAX_RESERVATION_DAYS } from "@/lib/resourceAccess";
import { HOLD_STATUSES } from "@/lib/taskReservations";
import { notify } from "@/lib/notify";
import { tellTeamEquip } from "@/lib/equipNotice";

// GET /api/reservations?resource=&from=&to= — 예약 조회 (예약 현황은 모든 과가 같이 본다)
export async function GET(req: Request) {
  const { error } = await requireActiveUser();
  if (error) return error;

  const url = new URL(req.url);
  const resource = url.searchParams.get("resource");
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");

  await connectDB();
  const q: any = { status: { $in: ["booked", "returned", "pending"] } }; // 반납 완료도 이력으로, 승인 대기 대여 요청도 표시
  if (resource) q.resourceId = resource;
  if (from && to) {
    q.startAt = { $lt: new Date(to) };
    q.endAt = { $gt: new Date(from) };
  } else {
    // 기간 미지정 시 전량 반환 방지 — 최근 90일 ~ 180일 뒤 창으로 제한
    q.startAt = { $lt: new Date(Date.now() + 180 * 86400_000) };
    q.endAt = { $gt: new Date(Date.now() - 90 * 86400_000) };
  }

  const list = await Reservation.find(q)
    .populate("resourceId", "name ownerTeamId")
    .populate("reservedBy", "name")
    .populate("teamId", "name color")
    .populate("returnedBy", "name")
    .sort({ startAt: 1 })
    .lean();

  return json({
    reservations: list.map((r: any) => ({
      id: String(r._id),
      resource: r.resourceId ? { id: String(r.resourceId._id), name: r.resourceId.name, ownerTeamId: r.resourceId.ownerTeamId ? String(r.resourceId.ownerTeamId) : null } : null,
      reservedBy: r.reservedBy ? { id: String(r.reservedBy._id), name: r.reservedBy.name } : null,
      team: r.teamId ? { id: String(r.teamId._id), name: r.teamId.name, color: r.teamId.color } : null,
      startAt: r.startAt,
      endAt: r.endAt,
      note: r.note,
      status: r.status,
      returnedAt: r.returnedAt ?? null,
      returnedByName: r.returnedBy?.name ?? null,
      relatedTaskId: r.relatedTaskId ? String(r.relatedTaskId) : null,
    })),
  });
}

// POST /api/reservations — 예약 생성, 겹치면 409 (설계 4.6 충돌 방지 핵심)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const limited = await limitWrites(`reserve:${user.id}`, 30, 60_000);
  if (limited) return limited;

  const body = await req.json().catch(() => null);
  const parsed = reservationSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const d = parsed.data;
  // 예약 소속 과 — 과원은 자기 과, 부장단·관리자는 고른 과
  const deptId = await resolveDeptId(user, d.teamId);
  if (!deptId) return json({ error: "어느 과 예약인지 골라주세요." }, 400);
  d.teamId = deptId;
  if (!canReserve(user, deptId)) {
    return json({ error: "예약 권한이 없습니다." }, 403);
  }

  const startAt = new Date(d.startAt);
  const endAt = new Date(d.endAt);
  if (endAt <= startAt) return json({ error: "종료 시각이 시작 시각보다 빠릅니다." }, 400);
  if (tooLongReservation(startAt, endAt)) return json({ error: `예약은 한 번에 ${MAX_RESERVATION_DAYS}일까지예요. 더 길면 나눠서 예약해 주세요.` }, 400);

  await connectDB();
  // 장비 상태 확인 — 수리중/고장 장비는 예약 불가
  const resDoc: any = await Resource.findById(d.resourceId).select("name status isActive ownerTeamId").lean();
  if (!resDoc || !resDoc.isActive) return json({ error: "예약할 수 없는 장비입니다." }, 400);
  // 다른 과 장비 — 대여 요청으로 받아 그 과 과장이 승인하면 확정 (그동안 시간은 잡아 둔다)
  const ownerTeam = resDoc.ownerTeamId ? String(resDoc.ownerTeamId) : null;
  const isRequest = ownerTeam != null && ownerTeam !== deptId;
  if (resDoc.status && resDoc.status !== "available") {
    const label = resDoc.status === "maintenance" ? "수리·점검 중" : "고장";
    return json({ error: `${resDoc.name}은(는) 현재 ${label}이라 예약할 수 없어요.` }, 409);
  }
  // [startAt, endAt) 구간 겹침 검사 — 같은 자원의 booked 예약과 겹치면 거절
  const conflict = await Reservation.findOne({
    resourceId: d.resourceId,
    status: { $in: HOLD_STATUSES }, // 승인 대기 요청도 시간을 잡고 있다
    startAt: { $lt: endAt },
    endAt: { $gt: startAt },
  })
    .populate("reservedBy", "name")
    .lean();

  if (conflict) {
    const c: any = conflict;
    return json(
      {
        error: `이미 예약된 시간입니다. (${c.reservedBy?.name ?? "?"} — ${new Date(
          c.startAt
        ).toLocaleString("ko-KR")} ~ ${new Date(c.endAt).toLocaleString("ko-KR")})`,
      },
      409
    );
  }

  const r = await Reservation.create({
    resourceId: d.resourceId,
    teamId: deptId,
    reservedBy: user.id,
    startAt,
    endAt,
    note: d.note,
    status: isRequest ? "pending" : "booked",
    ...(d.batch && !isRequest ? { untold: true } : {}), // 여러 개 — 다 끝난 뒤 한 통으로 (announce)
  });
  // 동시 요청 이중예약 방어 — 생성 후 재검사, 겹침이 보이면 내 예약을 물린다
  const raced = await postCreateGuard(r);
  if (raced) {
    return json({ error: "같은 시간에 다른 예약이 동시에 접수되었습니다. 예약 현황을 확인하고 다시 시도해주세요." }, 409);
  }
  await logActivity({
    actorId: user.id, actorName: user.name, action: "create", targetType: "reservation",
    targetTitle: reservationLabel(resDoc.name ?? "자원", startAt, endAt),
    ...(isRequest ? { meta: { detail: "대여 요청" } } : {}),
  });
  if (isRequest) {
    // 장비 과 과장에게 승인 요청
    const leaders = (await ownerLeaders(ownerTeam!)).filter((id) => id !== user.id);
    await notify(leaders, {
      type: "reservation",
      title: `${user.name ?? "다른 과"}님이 장비 대여를 요청했어요`,
      body: reservationLabel(resDoc.name ?? "자원", startAt, endAt),
      link: "/resources?requests=1",
    });
    return json({ id: String(r._id), pending: true }, 201);
  }
  if (!d.batch) await tellTeamEquip({ what: "borrow", teamId: deptId, names: [resDoc.name ?? "장비"], win: r, title: d.note || undefined, by: user });
  return json({ id: String(r._id) }, 201);
}
