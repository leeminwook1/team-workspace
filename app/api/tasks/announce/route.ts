import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { requireActiveUser, json, limitWrites } from "@/lib/api";
import { notifyTeamNewTasks } from "@/lib/assignNotice";

// POST /api/tasks/announce { ids } — [여러 개 등록]이 끝난 뒤, 담당자 없이 올린 일정을 과 전체에 한 번에 알림
// 내가 최근 1시간 안에 올린 일정만 (남의 일정·옛 일정으로 알림을 보내지 못하게)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const limited = await limitWrites(`taskannounce:${user.id}`, 5, 60_000);
  if (limited) return limited;
  const body = await req.json().catch(() => null);
  const ids: string[] = Array.isArray(body?.ids) ? body.ids.filter((x: unknown) => typeof x === "string" && mongoose.isValidObjectId(x)).slice(0, 100) : [];
  if (ids.length === 0) return json({ sent: 0 });
  await connectDB();
  const tasks: any[] = await Task.find({ _id: { $in: ids }, createdBy: user.id, deletedAt: null, createdAt: { $gte: new Date(Date.now() - 3600_000) } }).lean();
  await notifyTeamNewTasks(tasks, user);
  return json({ sent: tasks.length });
}
