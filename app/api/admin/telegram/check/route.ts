import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { Team } from "@/models/Team";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { canManageTeams } from "@/lib/permissions";
import { checkChat, telegramEnabled } from "@/lib/telegram";

export const maxDuration = 60;

// POST /api/admin/telegram/check — 연결한 사람·그룹방에 지금 닿는지 모두 확인 (Admin). 메시지는 보내지 않는다
export async function POST() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageTeams(user)) return json({ error: "권한이 없습니다." }, 403);
  if (!telegramEnabled()) return json({ error: "서버에 봇 토큰(TELEGRAM_BOT_TOKEN)이 설정되지 않았습니다." }, 400);
  const limited = await limitWrites("tgcheck:all", 3, 60_000);
  if (limited) return limited;
  await connectDB();
  const q = { telegramChatId: { $nin: ["", null] } };
  const [people, groups]: any[][] = await Promise.all([User.find({ status: "active", ...q }).select("telegramChatId").lean(), Team.find({ isActive: true, ...q }).select("telegramChatId").lean()]);
  const chats = Array.from(new Set([...people, ...groups].map((x) => String(x.telegramChatId))));
  const out = { ok: 0, broken: 0, unknown: 0 };
  for (let i = 0; i < chats.length; i += 10) { // 텔레그램 속도 제한(초당 30건) 안쪽으로
    if (i) await new Promise((r) => setTimeout(r, 400));
    for (const s of await Promise.all(chats.slice(i, i + 10).map(checkChat))) out[s]++;
  }
  return json({ total: chats.length, ...out });
}
