import { connectDB } from "@/lib/mongodb";
import { Contest } from "@/models/Contest";
import { badId, json, requireActiveUser } from "@/lib/api";
import { featuresFor } from "@/lib/dept";

// POST /api/contests/:id/star — 관심 표시 켜기/끄기 (공모전 기능을 쓰는 과)
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const bad = badId(params.id);
  if (bad) return bad;
  if (!(await featuresFor(user)).contests) return json({ error: "공모전 기능을 쓰지 않는 과예요." }, 403);

  await connectDB();
  const c: any = await Contest.findById(params.id).select("stars").lean();
  if (!c) return json({ error: "공모전을 찾을 수 없어요." }, 404);
  const on = !(c.stars ?? []).some((s: any) => String(s) === user.id);
  const updated: any = await Contest.findByIdAndUpdate(params.id, on ? { $addToSet: { stars: user.id } } : { $pull: { stars: user.id } }, { new: true })
    .select("stars")
    .lean();
  return json({ starred: on, stars: (updated?.stars ?? []).length });
}
