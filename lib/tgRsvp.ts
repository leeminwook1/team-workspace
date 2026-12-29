import { Task } from "@/models/Task";
import { answerCallback, editTelegramMessage, esc } from "./telegram";
import { clearDraft, getDraft, type Draft } from "./tgDraft";
import { kindOf, refreshRsvpMessages } from "./rsvp";
import { touchChanged } from "./changes";
import { card } from "./tgCard";
import type { TgReply } from "./telegramCommands";
import type { SessionUser } from "./permissions";

// 텔레그램 — 참석 확인·촬영 가능 여부에서 [불참]/[불가]를 누른 뒤 보낸 메시지를 사유로 저장

export async function handleRsvpReasonText(user: SessionUser, draft: Extract<Draft, { kind: "rsvpReason" }>, text: string): Promise<TgReply> {
  await clearDraft(user.id);
  const task: any = await Task.findById(draft.taskId);
  if (!task || task.deletedAt) return "⚠ 삭제된 일정이라 사유를 남기지 못했어요.";
  const word = kindOf(task) === "shoot" ? "불가" : "불참";
  const r = (task.rsvp?.responses ?? []).find((x: any) => String(x.userId) === user.id);
  if (!r || r.status !== "no") return `ℹ 응답이 '${word}'이 아니어서 사유는 저장하지 않았어요.`;
  const reason = text.trim().slice(0, 200);
  if (!reason) return "";
  // 내 답의 사유만 고친다 — 그사이 다른 사람이 답해도 서로 지우지 않게
  await Task.updateOne({ _id: task._id, "rsvp.responses": { $elemMatch: { userId: user.id, status: "no" } } }, { $set: { "rsvp.responses.$.reason": reason, "rsvp.responses.$.at": new Date() }, $inc: { __v: 1 } });
  await touchChanged("task");
  await refreshRsvpMessages(String(task._id), null, { byUser: user.id });
  return { text: card({ head: `📝 ${word} 사유를 남겼어요`, title: esc(task.title), info: [esc(reason)], foot: [`바꾸려면 [❌ ${word}]를 다시 누르고 새로 보내주세요`] }), html: true };
}

/** [사유 없이 넘어가기] — 사유 입력 대기를 끝낸다 */
export async function handleRsvpReasonSkip(ctx: { user: SessionUser; chatId: string; messageId: number; callbackId: string }) {
  const d = await getDraft(ctx.user.id);
  if (d?.kind === "rsvpReason") await clearDraft(ctx.user.id);
  await answerCallback(ctx.callbackId);
  await editTelegramMessage(ctx.chatId, ctx.messageId, "👌 사유 없이 넘어갔어요.");
}
