import { connectDB } from "@/lib/mongodb";
import { Exhibition } from "@/models/Exhibition";
import { badId, json, requireActiveUser } from "@/lib/api";
import { featuresFor } from "@/lib/dept";
import { User } from "@/models/User";

// POST /api/exhibitions/:id/star — 전시 '가고 싶어요' 체크 켜기/끄기 — 누가 체크했는지 이름을 돌려준다 (공모전 기능을 쓰는 과)
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const bad = badId(params.id);
  if (bad) return bad;
  if (!(await featuresFor(user)).contests) return json({ error: "공모전 기능을 쓰지 않는 과예요." }, 403);

  await connectDB();
  const c: any = await Exhibition.findById(params.id).select("stars").lean();
  if (!c) return json({ error: "전시를 찾을 수 없어요." }, 404);
  const on = !(c.stars ?? []).some((s: any) => String(s) === user.id);
  const updated: any = await Exhibition.findByIdAndUpdate(params.id, on ? { $addToSet: { stars: user.id } } : { $pull: { stars: user.id } }, { new: true })
    .select("stars")
    .lean();
  // 체크한 사람 이름 (체크한 순서)
  const ids = (updated?.stars ?? []).map(String);
  const people: any[] = await User.find({ _id: { $in: ids } }).select("name").lean();
  const byId = new Map(people.map((u) => [String(u._id), u.name]));
  return json({ starred: on, voters: ids.filter((id: string) => byId.has(id)).map((id: string) => ({ id, name: byId.get(id) })) });
}
