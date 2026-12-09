import { DatePoll } from "@/models/DatePoll";
import { answerCallback } from "./telegram";
import { setPick, refreshPollMessages, candLabel, PICK_LABEL, picksOf, type Pick } from "./datePolls";
import { touchChanged } from "./changes";
import type { SessionUser } from "./permissions";

// 모임 날짜 정하기 버튼 — dp:<pollId>:<후보 번호>:<y|n> (같은 걸 다시 누르면 지움)
export async function handlePollCallback(p: { user: SessionUser; chatId: string; messageId: number; callbackId: string; data: string }) {
  const [, id, i, v] = p.data.split(":");
  const poll: any = await DatePoll.findById(id).catch(() => null);
  if (!poll) { await answerCallback(p.callbackId, "삭제된 날짜 정하기예요."); return; }
  if (poll.status !== "open") { await answerCallback(p.callbackId, "이미 정해졌거나 취소됐어요."); await refreshPollMessages(poll, p.user.id); return; }
  const idx = Number(i);
  if (!Number.isInteger(idx) || !poll.candidates?.[idx] || !["y", "n"].includes(v)) { await answerCallback(p.callbackId, "잘못된 버튼이에요."); return; }
  if (String(p.user.teamId) !== String(poll.teamId) && !(poll.targets ?? []).some((t: any) => String(t) === p.user.id)) {
    await answerCallback(p.callbackId, "우리 과 모임이 아니에요."); return;
  }
  await setPick(poll, p.user.id, idx, v as Pick);
  await touchChanged("poll");
  const now = picksOf(poll, p.user.id)[idx];
  await answerCallback(p.callbackId, `${candLabel(poll.candidates[idx])} — ${now ? PICK_LABEL[now as "y" | "n" | "m"] : "지움"}`);
  await refreshPollMessages(poll, p.user.id);
}
