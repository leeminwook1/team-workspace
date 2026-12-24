import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { Category } from "@/models/Category";
import { Minutes } from "@/models/Minutes";
import { json, requireActiveUser } from "@/lib/api";
import { canSeeMinutes, canSeeTaskForMinutes } from "@/lib/docs";
import { CONFIRMED } from "@/lib/certainty";

export const dynamic = "force-dynamic";

// GET /api/minutes/start — 회의록 쓰기를 눌렀을 때 고를 회의 (사흘 전 ~ 내일, 내가 볼 수 있는 회의·모임)
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const now = Date.now(), cats: any[] = await Category.find({ name: /회의|모임/ }).select("_id").lean();
  const list: any[] = await Task.find({
    ...CONFIRMED, deletedAt: null, startDate: { $gte: new Date(now - 3 * 86400_000), $lt: new Date(now + 86400_000) },
    $or: [{ categoryId: { $in: cats.map((c) => c._id) } }, { "rsvp.kind": "meeting" }],
  }).select("title startDate allDay location teamIds assignees rsvp createdBy certainty").sort({ startDate: 1 }).limit(100).lean();
  const seen = list.filter((t) => canSeeTaskForMinutes(user, t));
  const docs: any[] = await Minutes.find({ taskId: { $in: seen.map((t) => t._id) }, deletedAt: null }).select("taskId teamId attendeeIds createdBy finishedAt").lean();
  // 우리 과·내가 들어간 회의 먼저, 지금과 가까운 순
  const mine = (t: any) => (t.teamIds ?? []).some((x: any) => String(x) === String(user.teamId)) || String(t.createdBy) === user.id || (t.assignees ?? []).some((x: any) => String(x) === user.id);
  return json({ meetings: seen.sort((a, b) => Number(mine(b)) - Number(mine(a)) || Math.abs(+a.startDate - now) - Math.abs(+b.startDate - now)).slice(0, 6).map((t) => {
    const m = docs.find((x) => String(x.taskId) === String(t._id) && canSeeMinutes(user, x));
    return { id: String(t._id), title: t.title, date: t.startDate, allDay: !!t.allDay, location: t.location ?? "", minutesId: m ? String(m._id) : null, finished: !!m?.finishedAt };
  }) });
}
