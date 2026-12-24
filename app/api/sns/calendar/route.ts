import { connectDB } from "@/lib/mongodb";
import { SnsPost } from "@/models/SnsPost";
import "@/models/User";
import { json, requireActiveUser } from "@/lib/api";
import { cardOf, snsTeam } from "@/lib/sns";
import { kstDay } from "@/lib/snsShared";

export const dynamic = "force-dynamic";

// GET /api/sns/calendar?month=YYYY-MM[&team=] — 그 달에 올린 것과 올릴 예정인 것
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const q = new URL(req.url).searchParams, month = q.get("month") ?? "";
  if (!/^20\d\d-(0[1-9]|1[0-2])$/.test(month)) return json({ error: "잘못된 요청입니다." }, 400);
  const teamId = await snsTeam(user, q.get("team"));
  if (!teamId) return json({ error: "소속 과가 있어야 쓸 수 있어요." }, 403);
  const [y, m] = month.split("-").map(Number), from = new Date(`${month}-01T00:00:00+09:00`), to = new Date(Date.UTC(y, m, 1) - 9 * 3600_000);
  const [list, last] = await Promise.all([
    SnsPost.find({ teamId, $or: [{ status: "posted", postedAt: { $gte: from, $lt: to } }, { status: { $ne: "posted" }, planOn: { $gte: `${month}-01`, $lte: `${month}-31` } }] })
      .select("title cover status askedAt photos.pathname createdBy updatedAt postedAt postedBy planOn owner link").sort({ postedAt: 1, _id: 1 }).limit(200).populate("createdBy", "name").lean() as Promise<any[]>,
    SnsPost.findOne({ teamId, status: "posted" }).select("postedAt").sort({ postedAt: -1 }).lean() as Promise<any>,
  ]);
  return json({ posts: list.map(cardOf), last: last?.postedAt ? kstDay(last.postedAt) : null });
}
