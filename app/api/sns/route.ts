import { connectDB } from "@/lib/mongodb";
import { SnsPost } from "@/models/SnsPost";
import { Team } from "@/models/Team";
import "@/models/User";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { touchChanged } from "@/lib/changes";
import { getDepts } from "@/lib/dept";
import { brandOf, canLeadSns, cardOf, snsTeam } from "@/lib/sns";
import { cleanLook, tagList } from "@/lib/snsShared";

export const dynamic = "force-dynamic";
const NO_TEAM = "소속 과가 있어야 쓸 수 있어요.";

// GET /api/sns[?team=] — 우리 과 게시물과 로고·기본 모양
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const teamId = await snsTeam(user, new URL(req.url).searchParams.get("team"));
  if (!teamId) return json({ error: NO_TEAM }, 403);
  const [list, brand] = await Promise.all([
    SnsPost.find({ teamId }).select("title cover status askedAt photos.pathname createdBy updatedAt postedAt postedBy planOn owner link").sort({ updatedAt: -1 }).limit(200).populate("createdBy", "name").lean(),
    brandOf(teamId, user),
  ]);
  return json({ posts: (list as any[]).map(cardOf), brand, depts: user.role === "admin" ? (await getDepts()).map((d) => ({ id: d.id, name: d.name })) : [] });
}

// POST /api/sns { title, info?, team? } — 새 게시물 (과의 기본 모양으로 시작)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const limited = await limitWrites(`sns:${user.id}`, 30, 60 * 60_000);
  if (limited) return limited;
  await connectDB();
  const b = await req.json().catch(() => null);
  const teamId = await snsTeam(user, b?.team);
  if (!teamId) return json({ error: NO_TEAM }, 403);
  const title = String(b?.title ?? "").trim().slice(0, 80);
  if (!title) return json({ error: "제목을 적어 주세요." }, 400);
  if ((await SnsPost.countDocuments({ teamId, status: { $ne: "posted" } })) >= 40) return json({ error: "아직 올리지 않은 게시물이 40개예요. 안 쓰는 것을 지운 뒤 만들어 주세요." }, 400);
  const look = { ...(await brandOf(teamId, user)).look, info: typeof b?.info === "string" ? b.info.slice(0, 60) : "" };
  const d = await SnsPost.create({ teamId, title, look, createdBy: user.id });
  await touchChanged("sns");
  return json({ id: String(d._id) }, 201);
}

// PUT /api/sns { team?, look, tags } — 우리 과 기본 모양·해시태그 (과장·부과장)
export async function PUT(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const b = await req.json().catch(() => null);
  const teamId = await snsTeam(user, b?.team);
  if (!teamId || !canLeadSns(user, teamId)) return json({ error: "과장·부과장만 바꿀 수 있어요." }, 403);
  await Team.updateOne({ _id: teamId }, { $set: { "sns.look": { ...cleanLook(b?.look), info: "", cover: false }, "sns.tags": tagList(String(b?.tags ?? "").slice(0, 300)).slice(0, 10).join(" ") } });
  await touchChanged("sns");
  return json({ brand: await brandOf(teamId, user) });
}
