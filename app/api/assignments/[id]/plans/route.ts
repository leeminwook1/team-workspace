import { connectDB } from "@/lib/mongodb";
import { Assignment } from "@/models/Assignment";
import { ShootPlan } from "@/models/ShootPlan";
import { Reservation } from "@/models/Reservation";
import "@/models/Resource";
import "@/models/User";
import { requireActiveUser, json, badId, limitWrites } from "@/lib/api";
import { canSubmitAssignment, canViewAssignment, canManageAssignments } from "@/lib/permissions";
import { filterValidAssignees } from "@/lib/assignees";
import { logActivity } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";
import { parsePlan, upsertPlanTask, notifyLeader } from "@/lib/shootPlans";

const KST = 9 * 3600_000;
const whenText = (s: Date, e: Date) => {
  const k = new Date(s.getTime() + KST), ke = new Date(e.getTime() + KST);
  const hm = (d: Date) => `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
  return `${k.getUTCMonth() + 1}/${k.getUTCDate()}(${"일월화수목금토"[k.getUTCDay()]}) ${hm(k)}–${hm(ke)}`;
};

export async function serializePlans(assignmentId: any, user: any, teamId: string) {
  const plans: any[] = await ShootPlan.find({ assignmentId }).populate("members", "name").populate("createdBy", "name").sort({ startAt: 1 }).lean();
  const taskIds = plans.map((p) => p.taskId).filter(Boolean);
  const resv: any[] = taskIds.length
    ? await Reservation.find({ relatedTaskId: { $in: taskIds }, status: { $in: ["booked", "pending"] } }).populate("resourceId", "name").select("relatedTaskId resourceId status").lean()
    : [];
  return plans.map((p) => ({
    id: String(p._id),
    createdBy: { id: String(p.createdBy?._id ?? p.createdBy), name: p.createdBy?.name ?? "" },
    members: (p.members ?? []).map((m: any) => ({ id: String(m._id ?? m), name: m.name ?? "" })),
    startAt: p.startAt, endAt: p.endAt,
    place: p.place ?? "", placeUrl: p.placeUrl ?? "",
    ownGear: !!p.ownGear, gearNote: p.gearNote ?? "", staff: p.staff ?? "",
    ownConcept: !!p.ownConcept, concept: p.concept ?? "",
    taskId: p.taskId ? String(p.taskId) : null,
    equipment: resv.filter((r) => String(r.relatedTaskId) === String(p.taskId) && r.resourceId)
      .map((r) => ({ id: String(r.resourceId._id), name: r.resourceId.name, pending: r.status === "pending" })),
    canEdit: String(p.createdBy?._id ?? p.createdBy) === user.id || canManageAssignments(user, teamId),
  }));
}

// GET /api/assignments/:id/plans — 이 과제의 출사 계획
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const a: any = await Assignment.findById(params.id).select("teamId").lean();
  if (!a || !canViewAssignment(user, String(a.teamId))) return json({ error: "과제를 찾을 수 없어요." }, 404);
  return json({ plans: await serializePlans(a._id, user, String(a.teamId)), canPlan: canSubmitAssignment(user, String(a.teamId)) });
}

// POST /api/assignments/:id/plans — 출사 계획 올리기
// { startAt, endAt, place, placeUrl, memberIds[], resourceIds[], ownGear, gearNote, staff, ownConcept, concept }
// → 과 달력 출사 일정(장비 예약 포함) + 과장 알림
export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const limited = await limitWrites(`plan:${user.id}`, 20, 60_000);
  if (limited) return limited;
  await connectDB();
  const a: any = await Assignment.findById(params.id).select("teamId title closed").lean();
  if (!a) return json({ error: "과제를 찾을 수 없어요." }, 404);
  const teamId = String(a.teamId);
  if (!canSubmitAssignment(user, teamId)) return json({ error: "이 과제의 과원만 출사 계획을 올릴 수 있어요." }, 403);
  if (a.closed) return json({ error: "마감된 과제예요." }, 409);

  const body = await req.json().catch(() => null);
  const plan = parsePlan(body);
  if (typeof plan === "string") return json({ error: plan }, 400);
  // 같이 가는 사람 — 우리 과 과원만 (+ 올린 사람)
  const tagged = await filterValidAssignees(Array.isArray(body?.memberIds) ? body.memberIds : [], [teamId]);
  const members = Array.from(new Set([user.id, ...tagged]));

  const r = await upsertPlanTask({ user, teamId, assignment: a, members, plan });
  if ("error" in r) return json({ error: r.error }, r.status);
  const doc = await ShootPlan.create({
    assignmentId: a._id, teamId, createdBy: user.id, members, startAt: plan.start, endAt: plan.end,
    place: plan.place, placeUrl: plan.placeUrl, ownGear: plan.ownGear, gearNote: plan.gearNote,
    staff: plan.staff, ownConcept: plan.ownConcept, concept: plan.concept, taskId: r.task._id,
  });

  const others = members.length - 1;
  await notifyLeader(teamId, user,
    `📷 ${user.name ?? ""} 님이 출사 계획을 올렸어요`,
    `${a.title} · ${whenText(plan.start, plan.end)}${plan.place ? ` · 📍 ${plan.place}` : ""}${others ? ` · 외 ${others}명` : ""}`,
    `/assignments/${String(a._id)}`);
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "assignment", targetTitle: `출사 계획 — ${a.title}` });
  await touchChanged("assignment");
  return json({ id: String(doc._id), taskId: String(r.task._id), ...(r.raced.length ? { warning: `동시 예약으로 일부 장비 연동에 실패했어요: ${r.raced.join(", ")}` } : {}) }, 201);
}
