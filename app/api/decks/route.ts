import { connectDB } from "@/lib/mongodb";
import { Deck } from "@/models/Deck";
import "@/models/Task";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { blobEnabled } from "@/lib/assignmentPhotos";
import { aliveDecks, deckItem, linkableTask, seeQuery, shareTeamOf, TASK_FIELDS } from "@/lib/decks";
import { MAX_DECK, MAX_PAGES, MAX_TEAM, PART } from "@/lib/deckShared";
import { getDepts, isOrgUser, PICK_DEPT_MSG, resolveDeptId } from "@/lib/dept";

export const dynamic = "force-dynamic";

// GET /api/decks[?task=일정] — 볼 수 있는 발표 자료 (우리 과 + 과장단 자료, 관리자는 전체)
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const admin = user.role === "admin";
  if (!admin && !user.teamId) return json({ decks: [], depts: [] });
  const task = new URL(req.url).searchParams.get("task");
  if (task && !/^[0-9a-f]{24}$/i.test(task)) return json({ decks: [], depts: [] });
  const list: any[] = await Deck.find({ ...aliveDecks(), ...(task ? { taskId: task } : {}), ...seeQuery(user) })
    .select("-parts.pathname").sort({ createdAt: -1 }).limit(100).populate("createdBy", "name").populate("taskId", TASK_FIELDS).lean();
  const decks = list.map((d) => deckItem(d, user)).sort((a, b) => Number(!!b.live) - Number(!!a.live));
  return json({ decks, depts: admin ? (await getDepts()).map((d) => ({ id: d.id, name: d.name })) : [], share: await shareTeamOf(user), org: isOrgUser(user) });
}

// POST /api/decks { title, kind, pages, size, cover, teamId?, taskId?, scope? } — 자리 만들기. 파일은 part로 나눠 올리고 finish로 끝낸다
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!blobEnabled()) return json({ error: "파일 저장소가 연결되지 않았어요. 관리자에게 문의해 주세요." }, 503);
  const limited = await limitWrites(`deck:${user.id}`, 20, 60 * 60_000);
  if (limited) return limited;
  await connectDB();
  const b = await req.json().catch(() => null);
  const teamId = user.role === "admin" ? await resolveDeptId(user, b?.teamId) : user.teamId;
  if (!teamId) return json({ error: user.role === "admin" ? PICK_DEPT_MSG.replace("일정", "자료") : "소속 과가 있어야 올릴 수 있어요." }, 400);
  // 과장까지 보는 자료 — 부장단·관리자는 부장단 자료로, 과장은 자기 과 자료로
  const scope = b?.scope === "heads" || b?.scope === "leads" ? b.scope : "team";
  if (scope !== "team" && String(teamId) !== (await shareTeamOf(user))) return json({ error: "과장과 같이 보는 자료는 부장단과 과장만 올릴 수 있어요." }, 403);
  const title = String(b?.title ?? "").trim().slice(0, 80);
  if (!title) return json({ error: "제목을 적어 주세요." }, 400);
  const kind = b?.kind === "html" ? "html" : "pages";
  const size = Number(b?.size);
  if (!Number.isInteger(size) || size <= 0) return json({ error: "빈 파일이에요." }, 400);
  if (size > MAX_DECK) return json({ error: `자료는 ${MAX_DECK / 1024 / 1024}MB까지 올릴 수 있어요. 더 큰 것은 ‘내 화면에만 띄우기’로 보여 주세요.` }, 400);
  const whole = (n: unknown, max: number) => Number.isInteger(n) && (n as number) > 0 && (n as number) <= max;
  const pages = kind === "pages" && Array.isArray(b?.pages) ? b.pages.map((p: any) => ({ w: p?.w, h: p?.h, size: p?.size })) : [];
  if (kind === "pages" && (!pages.length || pages.length > MAX_PAGES || !pages.every((p: any) => whole(p.w, 9999) && whole(p.h, 9999) && whole(p.size, MAX_DECK)) || pages.reduce((n: number, p: any) => n + p.size, 0) !== size))
    return json({ error: `자료는 1~${MAX_PAGES}쪽까지 올릴 수 있어요.` }, 400);
  const [used] = await Deck.aggregate([{ $match: { teamId: new Deck.base.Types.ObjectId(String(teamId)) } }, { $group: { _id: null, n: { $sum: "$size" } } }]);
  if ((used?.n ?? 0) + size > MAX_TEAM) return json({ error: `우리 과 자료가 ${MAX_TEAM / 1024 / 1024}MB를 넘어요. 보관 중인 자료를 정리한 뒤 올려 주세요.` }, 400);
  if (b?.taskId && !(await linkableTask(b.taskId, teamId, user, scope))) return json({ error: "그 일정에는 붙일 수 없어요. 일정을 다시 골라 주세요." }, 400);
  const cover = typeof b?.cover === "string" && b.cover.length < 60_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.cover) ? b.cover : "";
  const parts = Array.from({ length: Math.ceil(size / PART) }, (_, i) => ({ size: Math.min(PART, size - i * PART), pathname: "" }));
  const d = await Deck.create({ teamId, scope, title, kind, pages, parts, size, cover, createdBy: user.id, taskId: b?.taskId || null, expiresAt: new Date(Date.now() + 86_400_000) }); // 올리다 말면 하루 뒤 정리
  return json({ id: String(d._id) }, 201);
}
