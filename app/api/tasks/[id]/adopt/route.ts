import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { requireActiveUser, json, badId } from "@/lib/api";
import { adoptTask } from "@/lib/taskAdopt";
import { touchChanged } from "@/lib/changes";
import { logActivity } from "@/lib/activity";

// POST /api/tasks/:id/adopt — 🏢 전체 과·여러 과 일정을 우리 과 일정으로 가져오기 (그 과 과장·부과장, 촬영 과는 촬영으로)
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const src: any = await Task.findById(params.id).lean();
  if (!src) return json({ error: "일정을 찾을 수 없어요." }, 404);
  if (!src.allDepts) return json({ error: "부장단이 여러 과에 올린 일정만 가져올 수 있어요." }, 400);
  const r = await adoptTask(user, src);
  if ("error" in r) return json({ error: r.error }, r.status);
  if (r.created) {
    await touchChanged("task");
    await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "task", targetTitle: src.title, meta: { detail: "우리 과 일정으로 가져오기" } });
  }
  return json({ id: r.id, created: r.created }, r.created ? 201 : 200);
}
