import bcrypt from "bcryptjs";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { registerSchema } from "@/lib/validations";
import { json } from "@/lib/api";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { getDeptById, orgTeamFor, BOARD_TEAM_NAME } from "@/lib/dept";
import { verifyInitData } from "@/lib/tgWebApp";
import { isAdmitted } from "@/lib/tgJoin";

// POST /api/tg/register { initData, name, email, password, teamId, role } — 텔레그램 미니 앱에서 바로 가입 신청
// 웹 가입과 같지만 텔레그램 계정을 함께 저장해 둔다 → 승인되면 따로 연동 코드 없이 알림·미니 앱 로그인이 바로 된다.
export async function POST(req: Request) {
  const rl = await rateLimit(`tgregister:${clientIp(req.headers)}`, 5, 60 * 60_000);
  if (!rl.ok) return json({ error: "가입 신청이 너무 많아요. 잠시 후 다시 시도해 주세요." }, 429);

  const body = await req.json().catch(() => null);
  const tgUser = verifyInitData(typeof body?.initData === "string" ? body.initData : "", process.env.TELEGRAM_BOT_TOKEN ?? "");
  if (!tgUser) return json({ error: "텔레그램 정보를 확인하지 못했어요. 텔레그램에서 다시 열어 주세요." }, 401);
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);
  const { name, email, password, teamId, role } = parsed.data;

  await connectDB();
  const chatId = String(tgUser.id);
  // 봇에 입장 암호를 보낸 텔레그램만 미니 앱에서 가입 신청 (웹 가입은 그대로)
  if (!(await isAdmitted(chatId))) return json({ error: "봇 대화방에 입장 암호를 먼저 보내 주세요." }, 403);
  const mine: any = await User.findOne({ telegramChatId: chatId, status: { $in: ["active", "pending"] } }).select("status").lean();
  if (mine?.status === "pending") return json({ error: "이미 가입 신청을 했어요. 승인되면 텔레그램으로 알려 드려요." }, 409);
  if (await User.findOne({ email: email.toLowerCase() }).lean()) return json({ error: "이미 가입된 이메일이에요. '계정이 있어요'로 로그인해 주세요." }, 409);

  // 부장단(부장·총교관·서무)은 소속 과 없이, 그 외에는 활성 과
  const board = ["manager", "deputy", "secretary"].includes(role);
  const picked = await getDeptById(teamId);
  const validTeamId = board ? await orgTeamFor(role) : picked && picked.name !== BOARD_TEAM_NAME ? picked.id : null;
  if (!board && !validTeamId) return json({ error: "소속 과를 골라주세요." }, 400);

  const passwordHash = await bcrypt.hash(password, 10);
  await User.create({ name, email, passwordHash, status: "pending", role, teamId: validTeamId, telegramChatId: chatId });
  return json({ message: "가입 신청 완료 — 승인되면 텔레그램으로 알려 드려요." }, 201);
}
