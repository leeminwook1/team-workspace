import crypto from "crypto";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { requireActiveUser, json } from "@/lib/api";
import { rateLimit } from "@/lib/rateLimit";

// POST /api/me/telegram-code — 텔레그램 연동 코드 발급 (10분 유효)
// 발급받은 코드를 봇에게 "/연동 <코드>"로 보내면 챗 ID가 자동 연결된다.
export async function POST() {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const rl = await rateLimit(`tgcode:${user.id}`, 5, 10 * 60 * 1000);
  if (!rl.ok) return json({ error: `요청이 너무 잦아요. ${Math.ceil(rl.retryAfterSec / 60)}분 뒤 다시 시도해주세요.` }, 429);
  // 6자리 — 지금 살아 있는 다른 사람 코드와 겹치지 않게 (겹치면 엉뚱한 계정이 연동될 수 있음)
  let code = "";
  for (let i = 0; i < 5; i++) {
    code = String(crypto.randomInt(100000, 1000000));
    if (!(await User.exists({ tgLinkCode: code, tgLinkCodeExp: { $gt: new Date() }, _id: { $ne: user.id } }))) break;
  }
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await User.updateOne({ _id: user.id }, { $set: { tgLinkCode: code, tgLinkCodeExp: expiresAt } });

  return json({ code, expiresAt });
}
