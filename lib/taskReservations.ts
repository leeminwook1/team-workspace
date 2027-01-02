import { Reservation } from "@/models/Reservation";
import { Resource } from "@/models/Resource";
import { Task } from "@/models/Task";
import { tellTeamEquip } from "./equipNotice";
import { isOver, watchersOf } from "./changeNotice";
import { isConfirmed } from "./certainty";

type By = { id: string; name?: string | null };
const namesOf = async (ids: any[]) => (ids.length ? ((await Resource.find({ _id: { $in: ids } }).select("name").lean()) as any[]).map((r) => r.name as string) : []);

/** 장비 시간을 차지하는 예약 상태 — 확정(booked) + 승인 대기 중인 대여 요청(pending) */
export const HOLD_STATUSES = ["booked", "pending"];

// 업무 ↔ 자원(장비) 예약 연동.
// 업무 기간을 예약 시간창으로 변환하고, 선택된 장비 목록과 기존 연동 예약을 동기화한다.

// 업무의 예약 시간창 — 시간 지정은 그대로, 하루 종일은 KST 날짜 범위 전체
// (allDay의 startDate/endDate는 해당 날짜의 UTC 자정으로 저장됨 → KST 자정은 -9h)
export function taskWindow(task: { startDate: Date; endDate: Date; allDay: boolean }) {
  if (!task.allDay) return { startAt: task.startDate, endAt: task.endDate };
  const KST = 9 * 3600_000;
  return {
    startAt: new Date(task.startDate.getTime() - KST),
    endAt: new Date(task.endDate.getTime() - KST + 24 * 3600_000), // 종료일 그날 자정까지
  };
}

/** 해당 시간창에서 장비 충돌 검사 — 이 업무에 연동된 예약은 제외. 충돌 목록 반환(비면 통과) */
export async function findConflicts(
  resourceIds: string[],
  window: { startAt: Date; endAt: Date },
  excludeTaskId?: string
) {
  if (resourceIds.length === 0) return [];
  const q: any = {
    resourceId: { $in: resourceIds },
    status: { $in: HOLD_STATUSES }, // 승인 대기 중인 대여 요청도 시간을 잡고 있다
    startAt: { $lt: window.endAt },
    endAt: { $gt: window.startAt },
  };
  if (excludeTaskId) q.relatedTaskId = { $ne: excludeTaskId };
  const conflicts = await Reservation.find(q)
    .populate("resourceId", "name")
    .populate("reservedBy", "name")
    .lean();
  return conflicts.map((c: any) => ({
    resource: c.resourceId?.name ?? "자원",
    by: c.reservedBy?.name ?? "?",
    startAt: c.startAt as Date,
    endAt: c.endAt as Date,
  }));
}

/**
 * 생성 직후 이중예약 방어 — 사전 충돌 검사와 create가 원자적이지 않아,
 * 동시 요청 두 개가 모두 검사를 통과할 수 있다. 생성 후 다른 겹침 예약이
 * 보이면 내 예약을 지우고 그 충돌을 반환한다(호출측은 409 처리).
 * 최악의 경우 둘 다 물러나 재시도하게 되지만, 이중예약은 발생하지 않는다.
 */
export async function postCreateGuard(resv: { _id: any; resourceId: any; startAt: Date; endAt: Date }) {
  const other: any = await Reservation.findOne({
    _id: { $ne: resv._id },
    resourceId: resv.resourceId,
    status: { $in: HOLD_STATUSES },
    startAt: { $lt: resv.endAt },
    endAt: { $gt: resv.startAt },
  }).lean();
  if (!other) return null;
  await Reservation.deleteOne({ _id: resv._id });
  return other;
}

/** 수리중·고장·비활성 장비 검사 — 예약 불가 장비 목록 반환 (비면 통과) */
export async function findUnavailableResources(resourceIds: string[]) {
  if (resourceIds.length === 0) return [];
  const rows: any[] = await Resource.find({
    _id: { $in: resourceIds },
    $or: [{ isActive: false }, { status: { $in: ["maintenance", "broken"] } }],
  }).select("name status isActive").lean();
  return rows.map((r) => ({
    name: r.name as string,
    reason: !r.isActive ? "비활성" : r.status === "broken" ? "고장" : "수리·점검 중",
  }));
}

export function unavailableMessage(rows: { name: string; reason: string }[]) {
  return `예약할 수 없는 장비가 있어요: ${rows.map((r) => `${r.name}(${r.reason})`).join(", ")}`;
}

export function conflictMessage(conflicts: { resource: string; by: string; startAt: Date; endAt: Date }[]) {
  const fmt = (d: Date) => new Date(d).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const first = conflicts[0];
  const rest = conflicts.length > 1 ? ` 외 ${conflicts.length - 1}건` : "";
  return `장비가 이미 예약된 시간입니다: ${first.resource} (${first.by} — ${fmt(first.startAt)}~${fmt(first.endAt)})${rest}`;
}

/**
 * 업무의 연동 예약을 원하는 장비 목록·시간창에 맞춘다.
 * - 목록에서 빠진 장비 → 예약 취소
 * - 유지되는 장비 → 시간창·담당자 갱신
 * - 새 장비 → 예약 생성
 * owners: 장비별 담당자(resourceId → userId) — 그 사람 이름으로 예약이 잡혀
 *         반납·수정 책임이 그 사람에게 간다 (미지정 = actorId).
 * 충돌 검사는 호출 측에서 findConflicts로 먼저 통과시킨 뒤 호출할 것.
 */
export async function syncTaskReservations(
  task: { _id: any; teamIds: any[] },
  resourceIds: string[],
  window: { startAt: Date; endAt: Date },
  actorId: string,
  owners?: Record<string, string>,
  requestIds: string[] = [], // 협력 과 장비 — 확정 대신 대여 요청(pending)으로 잡는다 (그 과 과장 승인)
): Promise<{ raced: string[]; requested: string[] }> {
  // 승인 대기 중인 대여 요청도 이 일정의 장비로 본다 (다시 저장해도 중복으로 만들지 않게)
  const existing: any[] = await Reservation.find({ relatedTaskId: task._id, status: { $in: HOLD_STATUSES } }).lean();
  const asRequest = new Set(requestIds);
  const requested: string[] = []; // 이번에 새로 대여 요청한 장비 id
  const wanted = new Set(resourceIds);
  const have = new Map(existing.map((r) => [String(r.resourceId), r]));

  const toCancel = existing.filter((r) => !wanted.has(String(r.resourceId)));
  if (toCancel.length > 0) {
    await Reservation.updateMany({ _id: { $in: toCancel.map((r) => r._id) } }, { $set: { status: "cancelled" } });
  }

  const fresh: string[] = [], moved: any[] = [], lost = new Set<string>(); // 과원 알림용 — 새로 빌린 것·시간이 바뀐 것·밀려난 것
  const raced: string[] = []; // 생성 직후 이중예약 방어에서 밀려난(내 예약이 취소된) 장비 이름
  for (const rid of resourceIds) {
    const owner = owners?.[rid] ?? null;
    const cur = have.get(rid);
    if (cur) {
      // 시간창·담당자가 달라졌으면 갱신
      const set: any = {};
      const timeMoved = new Date(cur.startAt).getTime() !== window.startAt.getTime() || new Date(cur.endAt).getTime() !== window.endAt.getTime();
      if (timeMoved) {
        set.startAt = window.startAt;
        set.endAt = window.endAt;
      }
      if (owner && String(cur.reservedBy) !== owner) set.reservedBy = owner;
      if (Object.keys(set).length > 0) await Reservation.updateOne({ _id: cur._id }, { $set: set });
      // 시간이 옮겨졌다면 갱신 직후 재검사 — 동시 재조정 레이스로 겹치면 물린다
      if (timeMoved) {
        const other = await postCreateGuard({ _id: cur._id, resourceId: cur.resourceId, startAt: window.startAt, endAt: window.endAt });
        if (!other && cur.status === "booked") moved.push(cur);
        if (other) {
          const rn: any = await Resource.findById(rid).select("name").lean();
          raced.push(rn?.name ?? "장비");
        }
      }
    } else {
      const created = await Reservation.create({
        resourceId: rid,
        teamId: task.teamIds[0],
        reservedBy: owner ?? actorId,
        relatedTaskId: task._id,
        startAt: window.startAt,
        endAt: window.endAt,
        note: asRequest.has(rid) ? "일정 연동 대여 요청" : "일정 연동 예약",
        status: asRequest.has(rid) ? "pending" : "booked",
      });
      if (asRequest.has(rid)) requested.push(rid); else fresh.push(rid);
      // 직접 예약 경로(POST /reservations)와 동일한 생성 직후 재검사 —
      // 동시 요청 두 개가 사전 충돌검사를 모두 통과해 이중예약되는 레이스를 막는다.
      const other = await postCreateGuard(created);
      if (other) {
        lost.add(rid);
        const rn: any = await Resource.findById(rid).select("name").lean();
        raced.push(rn?.name ?? "장비");
      }
    }
  }
  // 과원에게 — 이미 끝낸 일정의 장비를 정리하는 것은 알리지 않는다
  const t: any = fresh.length || moved.length || toCancel.length ? await Task.findById(task._id).lean() : null;
  if (t && t.status !== "done") {
    const base = { teamId: task.teamIds[0], by: { id: actorId }, title: t.title as string };
    const got = fresh.filter((x) => !lost.has(x)), off = toCancel.filter((r) => r.status === "booked");
    if (got.length) await tellTeamEquip({ ...base, what: "borrow", names: await namesOf(got), win: window });
    if (off.length) await tellTeamEquip({ ...base, what: "cancel", names: await namesOf(off.map((r) => r.resourceId)), win: off[0] });
    // 일정 시간이 바뀌었다는 알림을 이미 받는 사람은 빼고
    if (moved.length) await tellTeamEquip({ ...base, what: "move", names: await namesOf(moved.map((r) => r.resourceId)), win: window, was: moved[0], skip: await toldOf(t) });
  }
  return { raced, requested };
}

/** 일정 변경·취소 알림(lib/changeNotice)을 받는 사람 — 장비 알림까지 두 통 가지 않게 */
async function toldOf(t: any): Promise<string[]> {
  if (!isConfirmed(t) || isOver(t)) return [];
  const w = await watchersOf(t);
  return [...w.assignees, ...w.others];
}

/** 업무(들) 삭제 시 연동 예약 일괄 취소. by를 주면 과원에게 장비가 풀렸다고 알린다 (task = 취소 알림이 따로 가는 일정) */
export async function cancelTaskReservations(taskIds: any[], by?: By, o?: { title?: string; task?: any }) {
  if (taskIds.length === 0) return;
  const held: any[] = by ? await Reservation.find({ relatedTaskId: { $in: taskIds }, status: "booked" }).select("resourceId teamId startAt endAt").lean() : [];
  await Reservation.updateMany(
    { relatedTaskId: { $in: taskIds }, status: { $in: HOLD_STATUSES } }, // 승인 대기 대여 요청도 함께 취소
    { $set: { status: "cancelled" } }
  );
  if (by && held.length) await tellTeamEquip({ what: "cancel", teamId: held[0].teamId, names: await namesOf(held.map((r) => r.resourceId)), win: held[0], title: o?.task?.title ?? o?.title, by, skip: o?.task ? await toldOf(o.task) : [] });
}

/**
 * 일정 완료 시 연동 장비 자동 반납.
 * - 사용이 시작된 예약(startAt ≤ 지금) → 반납 처리 (returned)
 * - 아직 시작 전인 예약 → 취소 (수령한 적이 없으므로 반납 이력 대신 취소)
 * 반환: 처리된 장비 이름 목록 (호출 측에서 로그·알림 문구에 사용)
 */
export async function returnTaskReservations(taskId: any, actorId: string, quiet = false) {
  const now = new Date();
  // 일정이 끝났는데 아직 승인 안 난 대여 요청은 의미가 없으니 취소
  await Reservation.updateMany({ relatedTaskId: taskId, status: "pending" }, { $set: { status: "cancelled" } });
  const linked: any[] = await Reservation.find({ relatedTaskId: taskId, status: "booked" })
    .populate("resourceId", "name")
    .lean();
  if (linked.length === 0) return { returned: [] as string[], cancelled: [] as string[] };

  const started = linked.filter((r) => new Date(r.startAt) <= now);
  const future = linked.filter((r) => new Date(r.startAt) > now);

  if (started.length > 0) {
    await Reservation.updateMany(
      { _id: { $in: started.map((r) => r._id) } },
      { $set: { status: "returned", returnedAt: now, returnedBy: actorId } }
    );
  }
  if (future.length > 0) {
    await Reservation.updateMany(
      { _id: { $in: future.map((r) => r._id) } },
      { $set: { status: "cancelled" } }
    );
  }
  if (!quiet) {
    const t: any = await Task.findById(taskId).select("title").lean(), base = { teamId: linked[0].teamId, by: { id: actorId }, title: t?.title };
    const names = (a: any[]) => a.map((r) => r.resourceId?.name ?? "장비");
    await tellTeamEquip({ ...base, what: "return", names: names(started) });
    await tellTeamEquip({ ...base, what: "cancel", names: names(future), win: future[0] });
  }
  return {
    returned: started.map((r) => r.resourceId?.name ?? "장비"),
    cancelled: future.map((r) => r.resourceId?.name ?? "장비"),
  };
}
