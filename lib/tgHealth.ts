import { connectDB } from "./mongodb";
import { User } from "@/models/User";
import { Team } from "@/models/Team";
import { touchChanged } from "./changes";
import type { TgKind } from "./tgHealthText";

// 텔레그램 연결 상태 — 보낼 때마다(lib/telegram.ts) 결과를 받아, 끊긴 대화방만 그 사람·과에 적어 둔다.
// 챗 ID를 함께 적으므로 다른 텔레그램으로 다시 연결하면 옛 기록은 저절로 무시된다.

/** 텔레그램 오류 → 끊긴 이유. 속도 제한·서버 오류·잘못된 글처럼 연결과 상관없는 실패는 null */
export function brokenKind(status: number, description: string): TgKind | null {
  const d = description.toLowerCase();
  if (status === 403) {
    if (/deactivated/.test(d)) return "gone";
    if (/initiate/.test(d)) return "nostart";
    if (/kicked|not a member/.test(d)) return "kicked";
    if (/blocked/.test(d)) return "blocked";
    return null;
  }
  if (status === 400) {
    if (/upgraded to a supergroup/.test(d)) return "moved";
    if (/chat not found|peer_id_invalid/.test(d)) return "notfound";
    if (/not enough rights|have no rights|chat_write_forbidden/.test(d)) return "norights";
  }
  return null;
}

/** 대화방 상태 적기 — kind가 null이면 잘 간 것. 바뀐 때만 쓴다. 실패해도 보내기를 막지 않는다 */
export async function markChat(chatId: string, kind: TgKind | null) {
  try {
    await connectDB();
    const M: any = chatId.startsWith("-") ? Team : User; // 그룹방은 음수
    const r = kind
      ? await M.updateMany({ telegramChatId: chatId, $nor: [{ "tgFail.chat": chatId, "tgFail.kind": kind }] }, { $set: { tgFail: { chat: chatId, kind, at: new Date() } } }, { timestamps: false })
      : await M.updateMany({ telegramChatId: chatId, "tgFail.kind": { $exists: true } }, { $unset: { tgFail: 1 } }, { timestamps: false });
    if (r.modifiedCount) await touchChanged("user");
  } catch (e) {
    console.error("[telegram] 상태 기록 실패:", (e as Error)?.message);
  }
}

/** 지금 연결에 해당하는 기록만 */
export function failOf(x: any): { kind: TgKind; at: string } | null {
  const f = x?.tgFail;
  return f?.kind && f.chat && f.chat === x.telegramChatId ? { kind: f.kind, at: new Date(f.at).toISOString() } : null;
}
