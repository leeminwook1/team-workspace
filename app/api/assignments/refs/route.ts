import { connectDB } from "@/lib/mongodb";
import { Assignment, Submission } from "@/models/Assignment";
import "@/models/User";
import "@/models/Team";
import { requireActiveUser, json } from "@/lib/api";
import { visibleTeamIds } from "@/lib/permissions";
import { measuresOf } from "@/lib/measurePhotos";
import { moodsOf } from "@/lib/moods";

// GET /api/assignments/refs[?measure=1] — 레퍼런스 모음: 볼 수 있는 과제의 레퍼런스 + 과원이 참고한 레퍼런스 (최근 순)
//  · measure=1: 아직 안 잰 사진을 몇 장 재고 돌려준다. 화면이 left가 0이 될 때까지 다시 부른다
const MAX = 400, BATCH = 9;
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const scope = visibleTeamIds(user);
  if (scope !== "all" && !scope.length) return json({ refs: [], left: 0 });

  await connectDB();
  const list: any[] = await Assignment.find(scope === "all" ? {} : { teamId: { $in: scope } })
    .select("title references teamId createdAt").populate("teamId", "name color").sort({ createdAt: -1 }).limit(300).lean();
  const subs: any[] = await Submission.find({ assignmentId: { $in: list.map((a) => a._id) }, "myRefs.0": { $exists: true } })
    .select("assignmentId userId myRefs").populate("userId", "name").lean();
  const own = new Map<string, any[]>();
  for (const s of subs) own.set(String(s.assignmentId), [...(own.get(String(s.assignmentId)) ?? []), s]);

  const refs = list.flatMap((a) => {
    const base = { assignmentId: String(a._id), title: a.title as string, team: a.teamId ? { id: String(a.teamId._id), name: a.teamId.name, color: a.teamId.color } : null };
    return [
      ...(a.references ?? []).map((p: any) => ({ ...base, pathname: p.pathname as string, caption: (p.caption ?? "") as string, by: "" })),
      ...(own.get(String(a._id)) ?? []).flatMap((s) => s.myRefs.map((p: any) => ({ ...base, pathname: p.pathname as string, caption: (p.caption ?? "") as string, by: (s.userId?.name ?? "") as string }))),
    ];
  }).slice(0, MAX);
  const { by, left } = await measuresOf(refs.map((r) => r.pathname), new URL(req.url).searchParams.get("measure") ? BATCH : 0);
  return json({ refs: refs.map((r) => { const m = by.get(r.pathname) ?? null; return { ...r, m, moods: m ? moodsOf(m) : [] }; }), left });
}
