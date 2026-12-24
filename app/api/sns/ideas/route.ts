import { connectDB } from "@/lib/mongodb";
import { Assignment, Submission } from "@/models/Assignment";
import { ShootPlan } from "@/models/ShootPlan";
import { SnsPost } from "@/models/SnsPost";
import "@/models/User";
import { json, requireActiveUser } from "@/lib/api";
import { deptHas } from "@/lib/dept";
import { snsTeam } from "@/lib/sns";
import type { Idea } from "@/lib/snsShared";

export const dynamic = "force-dynamic";
const day = (d: any) => new Date(d).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric" });

// GET /api/sns/ideas[?team=] — 최근 과제 사진 (베스트 컷·이미 쓴 사진 표시). 과제를 안 쓰는 과는 빈 목록
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const teamId = await snsTeam(user, new URL(req.url).searchParams.get("team"));
  if (!teamId || !(await deptHas(teamId, "assignments"))) return json({ ideas: [] });
  const list: any[] = await Assignment.find({ teamId }).select("title").sort({ createdAt: -1 }).limit(12).lean();
  const ids = list.map((a) => a._id);
  const [subs, plans, used] = await Promise.all([
    Submission.find({ assignmentId: { $in: ids }, "photos.0": { $exists: true } }).select("assignmentId photos userId").populate("userId", "name").lean() as Promise<any[]>,
    ShootPlan.find({ assignmentId: { $in: ids }, startAt: { $lte: new Date() } }).select("assignmentId place startAt").sort({ startAt: -1 }).lean() as Promise<any[]>,
    SnsPost.distinct("photos.src", { teamId }) as Promise<string[]>,
  ]);
  const done = new Set(used);
  const ideas: Idea[] = list.map((a) => {
    const of = (x: any) => String(x.assignmentId) === String(a._id), plan = plans.find(of);
    return {
      id: String(a._id), title: a.title, place: plan?.place ?? "", date: plan ? day(plan.startAt) : "",
      photos: subs.filter(of).flatMap((s) => s.photos.map((p: any) => ({ pathname: p.pathname, who: s.userId?.name ?? "", best: !!p.best, used: done.has(p.pathname) }))).sort((x, y) => Number(y.best) - Number(x.best)),
    };
  }).filter((a) => a.photos.length);
  return json({ ideas });
}
