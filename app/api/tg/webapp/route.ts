import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { json } from "@/lib/api";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { verifyInitData } from "@/lib/tgWebApp";
import { ROLE_LABEL, type Role } from "@/lib/permissions";
import { attachSession } from "@/lib/tgSession";
import { makeHandoff } from "@/lib/tgHandoff";
import { isAdmitted } from "@/lib/tgJoin";


// POST /api/tg/webapp { initData, accountId? } — 텔레그램 미니 앱 자동 로그인 (연동 계정이 여럿이면 { choose } → 골라서 다시)
// 텔레그램이 서명한 initData를 확인하고, 그 텔레그램 계정과 연동된(설정 → 텔레그램 연동) 활성 사용자로 로그인 쿠키를 만든다.
export async function POST(req: Request) {
  const rl = await rateLimit(`tgwebapp:${clientIp(req.headers)}`, 20, 10 * 60_000);
  if (!rl.ok) return json({ error: "요청이 너무 잦아요. 잠시 후 다시 열어 주세요." }, 429);

  const body = await req.json().catch(() => null);
  const tgUser = verifyInitData(typeof body?.initData === "string" ? body.initData : "", process.env.TELEGRAM_BOT_TOKEN ?? "");
  if (!tgUser) return json({ error: "텔레그램 정보를 확인하지 못했어요. 텔레그램에서 다시 열어 주세요." }, 401);

  await connectDB();
  // 1:1 대화방 챗 ID = 텔레그램 사용자 ID — 연동 때 저장한 값. 한 텔레그램이 여러 계정(예: 내 계정 + 관리자 계정)에 연동돼 있을 수 있다
  const all: any[] = await User.find({ telegramChatId: String(tgUser.id) }).select("name email role teamId status").sort({ createdAt: 1 }).lean();
  if (all.length === 0) return json({ linked: false, admitted: await isAdmitted(String(tgUser.id)), error: "아직 텔레그램이 HCH 계정과 연동되지 않았어요." }, 404);
  const active = all.filter((x) => x.status === "active");
  if (active.length === 0) return json({ linked: true, error: "승인 대기 중이거나 사용이 중지된 계정이에요." }, 403);
  // 여러 계정이면 고르게 한다 — 고른 계정(accountId)은 이 텔레그램에 연동된 것 중에서만
  const pick = typeof body?.accountId === "string" ? active.find((x) => String(x._id) === body.accountId) : null;
  if (active.length > 1 && !pick) {
    return json({ choose: active.map((x) => ({ id: String(x._id), name: x.name, role: ROLE_LABEL[x.role as Role] ?? x.role })) });
  }
  const u = pick ?? active[0];

  // 쿠키 — iframe(텔레그램 PC·웹)에서도 쓰이게. 그래도 막히는 환경을 위해 브라우저로 넘길 1회용 링크도 함께 준다
  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
  const res = json({ ok: true, name: u.name, handoff: `${base}/api/tg/handoff?t=${makeHandoff(String(u._id))}` });
  await attachSession(res, u, { embedded: true, via: "텔레그램 앱" });
  return res;
}
