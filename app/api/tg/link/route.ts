import { enableChatMenu } from "@/lib/telegram";
import bcrypt from "bcryptjs";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { json } from "@/lib/api";
import { clientIp, isBlocked, recordFailure, clearFailures } from "@/lib/rateLimit";
import { verifyInitData } from "@/lib/tgWebApp";
import { attachSession } from "@/lib/tgSession";
import { makeHandoff } from "@/lib/tgHandoff";

// POST /api/tg/link { initData, email, password } — 이미 계정이 있는 사람: 미니 앱에서 이메일·비밀번호로 한 번 로그인하면 텔레그램이 연동된다
// (웹에서 연동 코드를 받아 /link 로 보내는 과정을 대신)
export async function POST(req: Request) {
  const key = `login:${clientIp(req.headers)}`; // 웹 로그인과 같은 실패 횟수 제한 (15분에 10번)
  if (await isBlocked(key, 10)) return json({ error: "로그인 실패가 많아요. 15분 뒤 다시 시도해 주세요." }, 429);

  const body = await req.json().catch(() => null);
  const tgUser = verifyInitData(typeof body?.initData === "string" ? body.initData : "", process.env.TELEGRAM_BOT_TOKEN ?? "");
  if (!tgUser) return json({ error: "텔레그램 정보를 확인하지 못했어요. 텔레그램에서 다시 열어 주세요." }, 401);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (!email || !password) return json({ error: "이메일과 비밀번호를 입력해 주세요." }, 400);

  await connectDB();
  const u: any = await User.findOne({ email }).select("name email role teamId status passwordHash").lean();
  const ok = u ? await bcrypt.compare(password, u.passwordHash) : false;
  if (!u || !ok || u.status === "disabled") {
    await recordFailure(key, 15 * 60_000);
    return json({ error: "이메일 또는 비밀번호가 맞지 않아요." }, 401);
  }
  await clearFailures(key);
  await User.updateOne({ _id: u._id }, { $set: { telegramChatId: String(tgUser.id) }, $unset: { tgFail: 1 } });
  if (u.status === "active") await enableChatMenu(String(tgUser.id)); // 명령 메뉴·☰ 버튼은 연동한 대화방에만
  if (u.status !== "active") return json({ linked: true, pending: true, message: "텔레그램을 연동했어요. 승인되면 바로 열려요." });

  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
  const res = json({ ok: true, name: u.name, handoff: `${base}/api/tg/handoff?t=${makeHandoff(String(u._id))}` });
  await attachSession(res, u, { embedded: true, via: "텔레그램 연동" });
  return res;
}
