import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import "@/models/Team";
import { requireActiveUser, json } from "@/lib/api";
import { canManageTeams } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { Team } from "@/models/Team";
import { failOf } from "@/lib/tgHealth";
import { getJoinCode, setJoinCode } from "@/lib/tgJoin";
import { setBotProfile, setBotDefaults, enableChatMenu, disableChatMenu, telegramEnabled, BOT_COMMANDS } from "@/lib/telegram";


// POST /api/admin/telegram — 봇 프로필(이름·소개 글) 등록 + 명령 메뉴·☰ 미니 앱 버튼 (Admin).
// 메뉴는 봇 기본값을 비우고 연동한 사람·등록된 팀 그룹방에만 켠다 — 검색해서 들어온 외부인에겐 아무 메뉴도 안 보이게
export async function POST() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageTeams(user)) return json({ error: "권한이 없습니다." }, 403);
  if (!telegramEnabled()) return json({ error: "서버에 봇 토큰(TELEGRAM_BOT_TOKEN)이 설정되지 않았습니다." }, 400);

  const [profile, defaults] = await Promise.all([setBotProfile(), setBotDefaults()]);
  if (!defaults) return json({ error: "텔레그램 API 호출에 실패했습니다. 서버 로그를 확인하세요." }, 502);
  await connectDB();
  const users: any[] = await User.find({ telegramChatId: { $nin: ["", null] } }).select("telegramChatId status").lean();
  const on = new Set(users.filter((u) => u.status === "active").map((u) => String(u.telegramChatId)));
  const off = Array.from(new Set(users.filter((u) => u.status !== "active").map((u) => String(u.telegramChatId)))).filter((c) => !on.has(c));
  const groups: any[] = await Team.find({ isActive: true, telegramChatId: { $nin: ["", null] } }).select("telegramChatId").lean();
  let menus = 0;
  const jobs: (() => Promise<boolean>)[] = [
    ...Array.from(on).map((c) => () => enableChatMenu(c)),
    ...groups.map((g) => () => enableChatMenu(String(g.telegramChatId), { group: true })),
    ...off.map((c) => () => disableChatMenu(c)),
  ];
  for (let i = 0; i < jobs.length; i += 5) { // 텔레그램 속도 제한 — 5개씩
    const r = await Promise.all(jobs.slice(i, i + 5).map((j) => j()));
    menus += r.filter(Boolean).length;
  }
  return json({ registered: BOT_COMMANDS.length, profile, menu: true, chats: on.size + groups.length, menus });
}

// GET /api/admin/telegram — 텔레그램 연동 현황 (Admin)
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageTeams(user)) return json({ error: "권한이 없습니다." }, 403);

  await connectDB();
  const users = await User.find({ status: "active" })
    .populate("teamId", "name color")
    .select("name email role teamId telegramChatId tgFail updatedAt")
    .sort({ name: 1 })
    .lean();

  const groups: any[] = await Team.find({ isActive: true, telegramChatId: { $nin: ["", null] } }).select("name telegramChatId tgFail").sort({ order: 1 }).lean();

  return json({
    groups: groups.map((g) => ({ id: String(g._id), name: g.name, fail: failOf(g) })), // 과 그룹방
    joinCode: await getJoinCode(), // 봇 입장 암호 (비면 꺼짐)
    users: users.map((u: any) => ({
      id: String(u._id),
      name: u.name,
      email: u.email,
      role: u.role ?? "member",
      team: u.teamId
        ? { id: String(u.teamId._id ?? u.teamId), name: u.teamId.name ?? "", color: u.teamId.color ?? "#8b95a1" }
        : null,
      linked: !!u.telegramChatId,
      fail: failOf(u), // 알림이 안 가는 이유
      // 챗 ID는 식별용으로 끝 4자리만 노출
      chatIdTail: u.telegramChatId ? `…${String(u.telegramChatId).slice(-4)}` : null,
    })),
  });
}

// DELETE /api/admin/telegram — 연동 해제 (Admin) body: { userId }
export async function DELETE(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageTeams(user)) return json({ error: "권한이 없습니다." }, 403);

  const body = await req.json().catch(() => null);
  const userId = body?.userId;
  if (!userId) return json({ error: "userId가 필요합니다." }, 400);

  await connectDB();
  const target: any = await User.findById(userId);
  if (!target) return json({ error: "사용자를 찾을 수 없습니다." }, 404);
  if (!target.telegramChatId) return json({ error: "이미 연동되어 있지 않습니다." }, 409);

  const oldChat = String(target.telegramChatId);
  target.telegramChatId = "";
  target.tgLinkCode = "";
  target.tgLinkCodeExp = null;
  await target.save();
  await disableChatMenu(oldChat);

  await logActivity({
    actorId: user.id, actorName: user.name, action: "update", targetType: "user",
    targetTitle: target.name, meta: { detail: "텔레그램 연동 해제" },
  });
  return json({ unlinked: true });
}

// PATCH /api/admin/telegram { joinCode } — 봇 입장 암호 정하기 (Admin). 빈 값이면 끔 (봇으로 가입 신청 불가)
export async function PATCH(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageTeams(user)) return json({ error: "권한이 없습니다." }, 403);
  const body = await req.json().catch(() => null);
  const code = typeof body?.joinCode === "string" ? body.joinCode.normalize("NFC").trim().replace(/\s+/g, " ") : null;
  if (code === null) return json({ error: "입장 암호를 적어 주세요." }, 400);
  if (code && (code.length < 4 || code.length > 40)) return json({ error: "입장 암호는 4~40자로 정해 주세요." }, 400);
  if (code && /^\/|^\d{6}$/.test(code)) return json({ error: "/로 시작하거나 숫자 6자리(연동 코드와 헷갈림)는 쓸 수 없어요." }, 400);
  await setJoinCode(code, user.id);
  await logActivity({ actorId: user.id, actorName: user.name, action: "update", targetType: "user", targetTitle: "텔레그램 봇 입장 암호", meta: { detail: code ? "변경" : "끔" } });
  return json({ joinCode: code });
}
