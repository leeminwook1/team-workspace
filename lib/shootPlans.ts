import { Task } from "@/models/Task";
import { Category } from "@/models/Category";
import { User } from "@/models/User";
import { notify } from "./notify";
import { taskWindow, findConflicts, conflictMessage, syncTaskReservations, findUnavailableResources, unavailableMessage, cancelTaskReservations } from "./taskReservations";
import { splitEquipment, notifyBorrowRequests } from "./partners";
import { foreignMessage } from "./resourceAccess";
import { cleanPlaceUrl } from "./meetings";
import { touchChanged } from "./changes";
import type { SessionUser } from "./permissions";

// 출사 계획 — 과제 화면에서 올리면 과 달력에 '출사' 일정이 생기고(장비 예약 포함) 과장에게 알림이 간다.
// 같이 가는 과원을 태그하면 그 일정의 담당자가 된다.

export type PlanInput = {
  start: Date; end: Date; place: string; placeUrl: string;
  ownGear: boolean; gearNote: string; staff: string; ownConcept: boolean; concept: string;
  resourceIds: string[];
};

/** 요청 본문 정리 — 오류면 문자열 */
export function parsePlan(body: any): PlanInput | string {
  const start = new Date(body?.startAt), end = new Date(body?.endAt);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) return "날짜와 시간을 정해 주세요.";
  if (end <= start) return "끝나는 시간이 시작보다 빨라요.";
  const s = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const ownConcept = !!body?.ownConcept;
  return {
    start, end,
    place: s(body?.place, 120), placeUrl: cleanPlaceUrl(body?.placeUrl),
    ownGear: !!body?.ownGear, gearNote: s(body?.gearNote, 300),
    staff: s(body?.staff, 300),
    ownConcept, concept: ownConcept ? s(body?.concept, 1000) : "",
    resourceIds: Array.isArray(body?.resourceIds) ? Array.from(new Set<string>(body.resourceIds.map(String))).filter((id) => /^[0-9a-f]{24}$/i.test(id)).slice(0, 40) : [],
  };
}

/** 달력 일정 설명 — 계획 내용을 한눈에 */
export function planDescription(assignmentTitle: string, p: PlanInput) {
  return [
    `📷 과제 「${assignmentTitle}」 출사`,
    p.placeUrl && `장소 링크: ${p.placeUrl}`,
    p.ownGear && `개인 장비: ${p.gearNote || "사용"}`,
    p.staff && `섭외 인원: ${p.staff}`,
    p.ownConcept && p.concept && `촬영 컨셉 (다른 레퍼런스): ${p.concept}`,
  ].filter(Boolean).join("\n");
}

/** 출사 카테고리 (우리 과 전용 또는 공통) — 없으면 null */
async function outingCategory(teamId: string) {
  const c: any = await Category.findOne({ isActive: true, name: /출사/, $or: [{ teamId }, { teamId: null }] }).select("_id").lean();
  return c ? c._id : null;
}

/** 장비 확인 — 오류면 { error, status } */
async function checkEquipment(ids: string[], teamId: string, window: { startAt: Date; endAt: Date }, excludeTaskId?: string) {
  if (ids.length === 0) return { request: [] as string[] };
  const split = await splitEquipment(ids, teamId);
  if (split.blocked.length) return { error: foreignMessage(split.blocked), status: 403 };
  const unavailable = await findUnavailableResources(ids);
  if (unavailable.length) return { error: unavailableMessage(unavailable), status: 409 };
  const conflicts = await findConflicts(ids, window, excludeTaskId);
  if (conflicts.length) return { error: conflictMessage(conflicts), status: 409 };
  return { request: split.request };
}

/** 계획 → 과 달력 출사 일정 만들기·고치기. 반환: task 또는 오류 */
export async function upsertPlanTask(opts: {
  user: SessionUser; teamId: string; assignment: { _id: any; title: string }; members: string[]; plan: PlanInput; taskId?: string | null;
}): Promise<{ task: any; raced: string[] } | { error: string; status: number }> {
  const { user, teamId, assignment, members, plan } = opts;
  const window = taskWindow({ startDate: plan.start, endDate: plan.end, allDay: false });
  const eq = await checkEquipment(plan.resourceIds, teamId, window, opts.taskId ?? undefined);
  if ("error" in eq) return { error: eq.error!, status: eq.status! };

  const fields = {
    title: `📷 출사 — ${assignment.title}`.slice(0, 120),
    description: planDescription(assignment.title, plan),
    location: plan.place,
    startDate: plan.start, endDate: plan.end, allDay: false,
    assignees: members,
  };
  let task: any = opts.taskId ? await Task.findById(opts.taskId) : null;
  if (task) {
    Object.assign(task, fields);
    await task.save();
  } else {
    task = await Task.create({
      ...fields, teamIds: [teamId], createdBy: user.id, categoryId: await outingCategory(teamId),
      origin: { kind: "assignment", id: assignment._id },
    });
  }
  // 장비 — 올린 사람 이름으로 예약 (협력 과 장비는 대여 요청)
  const r = await syncTaskReservations(task, plan.resourceIds, window, user.id, undefined, eq.request);
  await notifyBorrowRequests(r.requested, task.title, user);
  await touchChanged("task");
  return { task, raced: r.raced };
}

/** 출사 일정 지우기 (계획 삭제) — 휴지통으로, 장비 예약 취소 */
export async function removePlanTask(taskId: string | null | undefined, by?: { id: string; name?: string | null }, title?: string) {
  if (!taskId) return;
  await Task.updateOne({ _id: taskId }, { $set: { deletedAt: new Date() } });
  await cancelTaskReservations([taskId], by, { title });
  await touchChanged("task");
}

/** 과장에게 알림 */
export async function notifyLeader(teamId: string, user: SessionUser, title: string, body: string, link: string) {
  const leaders: any[] = await User.find({ teamId, role: "leader", status: "active" }).select("_id").lean();
  await notify(leaders.map((u) => String(u._id)).filter((id) => id !== user.id), { type: "assignment", title, body, link });
}
