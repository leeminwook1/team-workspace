import { connectDB } from "@/lib/mongodb";
import { Contest } from "@/models/Contest";
import { Task } from "@/models/Task";
import { badId, json, requireActiveUser } from "@/lib/api";
import { resolveDeptId, deptHas, getDeptById } from "@/lib/dept";
import { canCreateTask, canSeeTeams, canEditTask, type SessionUser } from "@/lib/permissions";
import { filterValidAssignees } from "@/lib/assignees";
import { notify } from "@/lib/notify";
import { logActivity } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";

// 공모전 출품 — 과마다 하나
//  POST  { assignees, deadline?(YYYY-MM-DD), teamId?(부장단) }  [출품 준비] → 마감일 일정(담당자) 생성
//  PATCH { result: ""|"submitted"|"award"|"none", note?, teamId? } 결과 기록 — 그 과 과장·부과장·담당자·만든 사람

const KST = 9 * 3600_000;
const kstDay = (d: Date) => { const k = new Date(d.getTime() + KST); return `${k.getUTCFullYear()}-${String(k.getUTCMonth() + 1).padStart(2, "0")}-${String(k.getUTCDate()).padStart(2, "0")}`; };

export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);

  await connectDB();
  const teamId = await resolveDeptId(user, typeof body?.teamId === "string" ? body.teamId : null);
  if (!teamId) return json({ error: "어느 과가 출품하는지 골라주세요." }, 400);
  if (!(await deptHas(teamId, "contests"))) return json({ error: "공모전 기능을 쓰지 않는 과예요." }, 403);
  if (!canCreateTask(user, teamId)) return json({ error: "일정을 만들 권한이 없어요." }, 403);

  const c: any = await Contest.findById(params.id);
  if (!c) return json({ error: "공모전을 찾을 수 없어요." }, 404);
  const existing = (c.entries ?? []).find((e: any) => String(e.teamId) === teamId);
  if (existing?.taskId && (await Task.exists({ _id: existing.taskId }))) {
    return json({ error: "이미 출품 준비 중이에요.", taskId: String(existing.taskId) }, 409);
  }

  const deadline = typeof body?.deadline === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.deadline)
    ? body.deadline
    : c.endDate ? kstDay(new Date(c.endDate)) : null;
  if (!deadline) return json({ error: "마감일을 정해주세요 (상시 접수 공모전)." }, 400);
  const assignees = await filterValidAssignees(Array.isArray(body?.assignees) ? body.assignees : [], [teamId]);
  const day = new Date(deadline); // 종일 일정 = UTC 자정 저장 규칙

  const link = c.homepage || c.sources?.[0]?.url || "";
  const task = await Task.create({
    title: `📮 출품 — ${c.title}`.slice(0, 200),
    description: [c.host && `주최: ${c.host}`, c.prize && `시상: ${c.prize}`, c.target && `대상: ${c.target}`, link && `접수: ${link}`].filter(Boolean).join("\n"),
    teamIds: [teamId], assignees, createdBy: user.id,
    startDate: day, endDate: day, allDay: true, priority: "high",
    origin: { kind: "contest", id: c._id },
  });
  c.entries = (c.entries ?? []).filter((e: any) => String(e.teamId) !== teamId);
  c.entries.push({ teamId, taskId: task._id, createdBy: user.id, result: "", at: new Date() });
  await c.save();

  if (assignees.length) {
    await notify(assignees.filter((id) => id !== user.id), {
      type: "task_assigned", title: "📮 공모전 출품 담당이 됐어요", body: `${c.title} — 마감 ${deadline.slice(5).replace("-", "/")}`, link: `/calendar?task=${task._id}`,
    });
  }
  const dept = await getDeptById(teamId);
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetTitle: `공모전 출품 준비 (${dept?.name ?? ""}) — ${c.title}` });
  await touchChanged("task");
  return json({ taskId: String(task._id) }, 201);
}

const RESULTS = ["", "submitted", "award", "none"];
function canRecord(user: SessionUser, teamId: string, task: any) {
  if (canEditTask(user, teamId)) return true; // 과장·부과장·부장단·관리자
  if (!task) return false;
  return String(task.createdBy) === user.id || (task.assignees ?? []).some((a: any) => String(a) === user.id);
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  if (!RESULTS.includes(body?.result)) return json({ error: "결과를 골라주세요." }, 400);

  await connectDB();
  const teamId = await resolveDeptId(user, typeof body?.teamId === "string" ? body.teamId : null);
  if (!teamId || !canSeeTeams(user, [teamId])) return json({ error: "어느 과 출품인지 알 수 없어요." }, 400);
  const c: any = await Contest.findById(params.id);
  const entry = c?.entries?.find((e: any) => String(e.teamId) === teamId);
  if (!entry) return json({ error: "출품 준비한 기록이 없어요." }, 404);
  const task: any = entry.taskId ? await Task.findById(entry.taskId).select("createdBy assignees status").lean() : null;
  if (!canRecord(user, teamId, task)) return json({ error: "결과를 기록할 권한이 없어요 (담당자·과장·부과장)." }, 403);

  entry.result = body.result;
  entry.resultNote = typeof body?.note === "string" ? body.note.trim().slice(0, 200) : entry.resultNote ?? "";
  c.markModified("entries");
  await c.save();
  // 출품했거나 결과가 나왔으면 일정도 완료로
  if (body.result && task && task.status !== "done") await Task.updateOne({ _id: entry.taskId }, { $set: { status: "done" } });
  await logActivity({ actorId: user.id, actorName: user.name, action: "update", targetTitle: `공모전 결과 기록 — ${c.title}`, meta: { detail: body.result || "준비 중" } });
  await touchChanged("task");
  return json({ ok: true });
}
