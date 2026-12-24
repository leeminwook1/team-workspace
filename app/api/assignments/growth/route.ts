import { connectDB } from "@/lib/mongodb";
import { Assignment, Submission } from "@/models/Assignment";
import { User } from "@/models/User";
import { requireActiveUser, json } from "@/lib/api";
import { canSeeGrowth, canSeeTeamGrowth, canViewAssignment } from "@/lib/permissions";
import { pickDept } from "@/lib/dept";
import { measuresOf } from "@/lib/measurePhotos";
import { checksOf, countOf, growthOf, SKILLS, type Shot } from "@/lib/growth";
import type { Measure } from "@/lib/photoCheck";

// GET /api/assignments/growth?who=<userId>|team[&team=<과 id>][&measure=1] — 성장 기록 (최근 1년)
//  · 본인, 자기 과 과장, 관리자만. 부과장·부장단·다른 과원은 볼 수 없다. 순위나 사람끼리 비교는 만들지 않는다
//  · who=team: 이름 없이 과 전체로 (과장이 다음 과제를 정할 때)
const BATCH = 9;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const q = new URL(req.url).searchParams, who = q.get("who") || user.id;
  const whole = who === "team";
  if (!whole && !/^[0-9a-fA-F]{24}$/.test(who)) return json({ error: "잘못된 요청입니다." }, 400);

  await connectDB();
  const { current } = await pickDept(user, q.get("team"), "assignments");
  let teamIds: string[] | null = null; // 볼 과제의 과 — null 이면 볼 수 있는 과제 모두 (본인)
  if (whole) {
    if (!current || !canSeeTeamGrowth(user, current.id)) return json({ error: "볼 권한이 없습니다." }, 403);
    teamIds = [current.id];
  } else if (who !== user.id) {
    const t: any = await User.findById(who).select("teamId").lean();
    if (!t || !canSeeGrowth(user, { id: who, teamId: t.teamId ? String(t.teamId) : null })) return json({ error: "볼 권한이 없습니다." }, 403);
    teamIds = [String(t.teamId)];
  }

  const since = new Date(Date.now() - 366 * 86400_000);
  const mine = whole
    ? { assignmentId: { $in: await Assignment.find({ teamId: teamIds![0] }).distinct("_id") } }
    : { $or: [{ userId: who }, { partners: { $elemMatch: { userId: who, status: "accepted" } } }] };
  const found: any[] = await Submission.find({ ...mine, createdAt: { $gte: since } })
    .select("assignmentId photos myRefs partners feedback createdAt").sort({ createdAt: -1 }).lean();
  const as: any[] = await Assignment.find({ _id: { $in: found.map((s) => s.assignmentId) } }).select("title teamId references").lean();
  const byId = new Map(as.filter((a) => (teamIds ? teamIds.includes(String(a.teamId)) : canViewAssignment(user, String(a.teamId)))).map((a) => [String(a._id), a]));
  const subs = found.filter((s) => byId.has(String(s.assignmentId)) && s.photos?.length);

  // 다른 레퍼런스를 보고 찍었으면 그것과, 아니면 과제 레퍼런스와 견준다
  const refsOf = (s: any): string[] => (s.myRefs?.length ? s.myRefs : byId.get(String(s.assignmentId)).references ?? []).map((p: any) => p.pathname);
  const { by, left } = await measuresOf(subs.flatMap((s) => [...s.photos.map((p: any) => p.pathname), ...refsOf(s)]), q.get("measure") ? BATCH : 0);

  const shots: Shot[] = [];
  const items = subs.map((s) => {
    const a = byId.get(String(s.assignmentId)), want = refsOf(s), refs = want.map((p) => by.get(p)).filter((m): m is Measure => !!m);
    // 레퍼런스를 아직 못 쟀으면 기준이 달라지므로 기다린다
    const ready = !want.length || refs.length > 0 || left === 0;
    const checks = ready ? s.photos.flatMap((p: any) => { const m = by.get(p.pathname); return m ? [checksOf(m, refs)] : []; }) : [];
    for (const c of checks) shots.push({ group: String(a._id), at: +new Date(s.createdAt), checks: c });
    return {
      id: String(s._id), assignmentId: String(a._id), title: a.title, at: s.createdAt, feedback: s.feedback ?? "",
      together: (s.partners ?? []).some((p: any) => p.status === "accepted"),
      photos: s.photos.map((p: any) => ({ pathname: p.pathname, best: !!p.best })),
      counts: SKILLS.map(({ id }) => ({ id, ...countOf(checks, id) })),
    };
  });
  return json({ growth: growthOf(shots), items: whole ? [] : items, photos: shots.length, left });
}
