import { encode } from "next-auth/jwt";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { json } from "@/lib/api";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { verifyInitData } from "@/lib/tgWebApp";

const SESSION_SEC = 2 * 60 * 60; // lib/auth.ts session.maxAge 와 같게

// POST /api/tg/webapp { initData } — 텔레그램 미니 앱 자동 로그인
// 텔레그램이 서명한 initData를 확인하고, 그 텔레그램 계정과 연동된(설정 → 텔레그램 연동) 활성 사용자로 로그인 쿠키를 만든다.
export async function POST(req: Request) {
  const rl = await rateLimit(`tgwebapp:${clientIp(req.headers)}`, 20, 10 * 60_000);
  if (!rl.ok) return json({ error: "요청이 너무 잦아요. 잠시 후 다시 열어 주세요." }, 429);

  const body = await req.json().catch(() => null);
  const tgUser = verifyInitData(typeof body?.initData === "string" ? body.initData : "", process.env.TELEGRAM_BOT_TOKEN ?? "");
  if (!tgUser) return json({ error: "텔레그램 정보를 확인하지 못했어요. 텔레그램에서 다시 열어 주세요." }, 401);

  await connectDB();
  // 1:1 대화방 챗 ID = 텔레그램 사용자 ID — 연동 때 저장한 값
  const u: any = await User.findOne({ telegramChatId: String(tgUser.id) }).select("name email role teamId status").lean();
  if (!u) return json({ linked: false, error: "아직 텔레그램이 CHQ 계정과 연동되지 않았어요." }, 404);
  if (u.status !== "active") return json({ linked: true, error: "승인 대기 중이거나 사용이 중지된 계정이에요." }, 403);

  const now = Date.now();
  const token = await encode({
    token: { sub: String(u._id), name: u.name, email: u.email, role: u.role ?? "member", teamId: u.teamId ? String(u.teamId) : null, status: u.status, refreshedAt: now },
    secret: process.env.NEXTAUTH_SECRET!,
    maxAge: SESSION_SEC,
  });
  // next-auth와 같은 쿠키 이름 — https에서는 __Secure- 접두사
  const secure = (process.env.NEXTAUTH_URL ?? "").startsWith("https://");
  const name = `${secure ? "__Secure-" : ""}next-auth.session-token`;
  const res = json({ ok: true, name: u.name });
  res.cookies.set(name, token, { httpOnly: true, sameSite: "lax", secure, path: "/", maxAge: SESSION_SEC });
  return res;
}
