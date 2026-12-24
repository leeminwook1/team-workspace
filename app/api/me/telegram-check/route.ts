import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { checkChat, telegramEnabled } from "@/lib/telegram";

// POST /api/me/telegram-check — 내 텔레그램에 지금 닿는지 확인 (차단을 푼 뒤 누른다)
export async function POST() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const limited = await limitWrites(`tgcheck:${user.id}`, 10, 10 * 60_000);
  if (limited) return limited;
  if (!telegramEnabled()) return json({ state: "unknown" });
  await connectDB();
  const me: any = await User.findById(user.id).select("telegramChatId").lean();
  if (!me?.telegramChatId) return json({ error: "연결된 텔레그램이 없어요. 설정에서 연결해 주세요." }, 400);
  return json({ state: await checkChat(String(me.telegramChatId)) });
}
