import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canEditTaskDoc } from "@/lib/permissions";
import { touchChanged } from "@/lib/changes";

// PATCH /api/tasks/:id/work { index, done } — 작업 단계 체크 (담당자·일정 수정 권한자)
// 뒤 단계를 체크하면 앞 단계도 함께, 앞 단계를 풀면 뒤 단계도 함께 풀린다 (촬영 진행과 같은 규칙)
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  const index = Number(body?.index);
  const done = !!body?.done;
  await connectDB();
  const task: any = await Task.findById(params.id);
  if (!task) return json({ error: "일정을 찾을 수 없어요." }, 404);
  const isAssignee = (task.assignees ?? []).some((a: any) => String(a) === user.id);
  if (!isAssignee && !canEditTaskDoc(user, (task.teamIds ?? []).map(String), task.createdBy ? String(task.createdBy) : null, !!task.allDepts)) {
    return json({ error: "담당자나 일정을 고칠 수 있는 사람만 체크해요." }, 403);
  }
  const work = task.work ?? [];
  if (!Number.isInteger(index) || index < 0 || index >= work.length) return json({ error: "단계가 올바르지 않아요." }, 400);
  const now = new Date();
  work.forEach((w: any, i: number) => {
    if (done && i <= index && !w.doneAt) { w.doneAt = now; w.doneBy = user.id; }
    if (!done && i >= index) { w.doneAt = null; w.doneBy = null; }
  });
  task.markModified("work");
  await task.save();
  await touchChanged("task");
  return json({ work: work.map((w: any) => ({ name: w.name, doneAt: w.doneAt ?? null })) });
}
