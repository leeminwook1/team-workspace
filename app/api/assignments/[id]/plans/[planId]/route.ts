import { connectDB } from "@/lib/mongodb";
import { Assignment } from "@/models/Assignment";
import { ShootPlan } from "@/models/ShootPlan";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canManageAssignments } from "@/lib/permissions";
import { filterValidAssignees } from "@/lib/assignees";
import { touchChanged } from "@/lib/changes";
import { parsePlan, upsertPlanTask, removePlanTask, notifyLeader } from "@/lib/shootPlans";

async function load(params: { id: string; planId: string }, user: any) {
  const p: any = await ShootPlan.findOne({ _id: params.planId, assignmentId: params.id });
  if (!p) return null;
  const a: any = await Assignment.findById(params.id).select("teamId title").lean();
  if (!a) return null;
  const can = String(p.createdBy) === user.id || canManageAssignments(user, String(a.teamId));
  return { p, a, can };
}

// PATCH /api/assignments/:id/plans/:planId — 출사 계획 고치기 (올린 사람·과장·부과장) → 달력 일정·장비 예약도 함께
export async function PATCH(req: Request, { params }: { params: { id: string; planId: string } }) {
  { const bad = badId(params.id) ?? badId(params.planId); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const x = await load(params, user);
  if (!x) return json({ error: "출사 계획을 찾을 수 없어요." }, 404);
  if (!x.can) return json({ error: "올린 사람이나 과장·부과장만 고칠 수 있어요." }, 403);
  const body = await req.json().catch(() => null);
  const plan = parsePlan(body);
  if (typeof plan === "string") return json({ error: plan }, 400);
  const teamId = String(x.a.teamId);
  const tagged = await filterValidAssignees(Array.isArray(body?.memberIds) ? body.memberIds : [], [teamId]);
  const members = Array.from(new Set([String(x.p.createdBy), ...tagged]));

  const r = await upsertPlanTask({ user, teamId, assignment: x.a, members, plan, taskId: x.p.taskId ? String(x.p.taskId) : null });
  if ("error" in r) return json({ error: r.error }, r.status);
  Object.assign(x.p, {
    members, startAt: plan.start, endAt: plan.end, place: plan.place, placeUrl: plan.placeUrl,
    ownGear: plan.ownGear, gearNote: plan.gearNote, staff: plan.staff, ownConcept: plan.ownConcept, concept: plan.concept,
    taskId: r.task._id,
  });
  await x.p.save();
  await notifyLeader(teamId, user, `📷 ${user.name ?? ""} 님이 출사 계획을 바꿨어요`, x.a.title, `/assignments/${params.id}`);
  await touchChanged("assignment");
  return json({ ok: true });
}

// DELETE — 출사 계획 지우기 (달력 일정은 휴지통, 장비 예약 취소)
export async function DELETE(_req: Request, { params }: { params: { id: string; planId: string } }) {
  { const bad = badId(params.id) ?? badId(params.planId); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const x = await load(params, user);
  if (!x) return json({ error: "출사 계획을 찾을 수 없어요." }, 404);
  if (!x.can) return json({ error: "올린 사람이나 과장·부과장만 지울 수 있어요." }, 403);
  await removePlanTask(x.p.taskId ? String(x.p.taskId) : null, user, "출사 계획");
  await ShootPlan.deleteOne({ _id: x.p._id });
  await touchChanged("assignment");
  return json({ deleted: true });
}
