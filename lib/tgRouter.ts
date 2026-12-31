import { handleTelegramCommand, handleTelegramCallback, type TgReply } from "./telegramCommands";
import { sendTelegram, answerCallback } from "./telegram";
import { connectDB } from "./mongodb";
import { findLinkedUser, NOT_LINKED, NOT_LINKED_SHORT } from "./tgUser";
import { tryJoin } from "./tgJoin";
import { getDraft } from "./tgDraft";
import { handlePipelineCallback } from "./tgPipeline";
import { handleReturnCallback, handleIssueText } from "./tgReturn";
import { handleRsvpReasonText, handleRsvpReasonSkip } from "./tgRsvp";
import { handleQuickText, handleQuickCallback } from "./tgQuick";
import { handleBookSetCallback } from "./tgFree";
import { handlePhoto, handleAssignmentCallback } from "./tgPhoto";
import { handleMeetingCallback } from "./tgMeeting";
import { handlePollCallback } from "./tgPoll";
import { handleWeeklyCallback } from "./tgWeekly";
import { handleReviewCallback } from "./directiveReview";
import { handleMinutesCallback, handleMinutesReply, handleMinutesText } from "./tgMinutes";
import { handleTodoCallback, handleMemoCallback, handleMemoAnswerText } from "./tgMore";
import { handleFixCallback, handleFixText } from "./tgFix";
import { handleRsvpRemindCallback } from "./tgRsvpAdmin";

// 텔레그램 업데이트 분배 — 웹훅은 여기만 부른다.
//  · / 명령 → telegramCommands
//  · 1:1 대화방의 사진 → 과제 제출 / 일반 문장 → (이상 내용 입력 대기면) 반납 이상 신고, 아니면 "그냥 쓰기" 등록
//  · 버튼 콜백 → 접두사별 모듈 (기존 접두사는 telegramCommands)

export async function sendReply(chatId: string, reply: TgReply) {
  if (typeof reply === "string") { if (reply) await sendTelegram(chatId, reply); return; }
  if (reply?.text) await sendTelegram(chatId, reply.text, { html: reply.html, buttons: reply.buttons });
}

const PRIVATE_CMDS = new Set([
  "/할일", "/todo", "/요청", "/requests", "/면담", "/meetings", "/응답", "/rsvp", "/참석현황", "/rsvpstatus", "/점검", "/review", "/내일정", "/mine", "/부재", "/absence",
]);

export async function routeMessage(msg: any) {
  const chatId = msg?.chat?.id ? String(msg.chat.id) : "";
  const fromId = msg?.from?.id ? String(msg.from.id) : undefined;
  if (!chatId) return;
  const text: string | undefined = typeof msg.text === "string" ? msg.text : undefined;

  if (text?.startsWith("/")) {
    // 그룹방에서 개인 목록(할 일·요청·면담·참석 확인·점검·부재)을 부르면 답은 개인 대화로 — 그룹 사람들에게 내용이 보이지 않게 (보안 점검 2026-12-15)
    const cmd = text.split(/[\s@]/)[0].toLowerCase();
    const bareList = ["/지시", "/assign"].includes(cmd) && !text.replace(/^\S+/, "").trim(); // 내용 없이 = 내가 보낸 TODO 목록
    if (fromId && chatId !== fromId && (PRIVATE_CMDS.has(cmd) || bareList)) {
      await connectDB();
      if (await findLinkedUser(fromId)) {
        await sendReply(fromId, await handleTelegramCommand(fromId, text, fromId));
        await sendTelegram(chatId, "🔒 개인 내용이라 봇과의 1:1 대화로 보냈어요.");
        return;
      }
    }
    await sendReply(chatId, await handleTelegramCommand(chatId, text, fromId));
    return;
  }
  // 그룹방에서는 / 명령만 — 대화에 끼어들지 않는다
  if (!fromId || chatId !== fromId) return;
  const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
  if (!text && !hasPhoto) return; // 스티커·파일 등은 무시

  await connectDB();
  const linked = await findLinkedUser(fromId);
  if (!linked) {
    if (text && (await tryJoin(chatId, text))) return; // 입장 암호 — 미니 앱(가입 신청) 열어 줌
    await sendTelegram(chatId, NOT_LINKED);
    return;
  }
  const user = linked.user;

  if (hasPhoto) { await sendReply(chatId, await handlePhoto(user, msg)); return; }
  // 회의록 안내에 답장한 글 → 그 회의록에 (다른 입력을 기다리는 중이어도 답장이 먼저)
  if (msg.reply_to_message?.message_id && (await handleMinutesReply(user, chatId, msg))) return;
  const draft = await getDraft(user.id);
  if (draft?.kind === "minutes") { await handleMinutesText(user, chatId, draft, msg); return; }
  if (draft?.kind === "issue") { await sendReply(chatId, await handleIssueText(user, draft, text!)); return; }
  if (draft?.kind === "rsvpReason") { await sendReply(chatId, await handleRsvpReasonText(user, draft, text!)); return; }
  if (draft?.kind === "fix") { await sendReply(chatId, await handleFixText(user, draft, text!)); return; }
  if (draft?.kind === "memoAnswer") { await sendReply(chatId, await handleMemoAnswerText(user, draft, text!)); return; }
  await sendReply(chatId, await handleQuickText(user, text!));
}

const NEW_PREFIX = new Set(["pl", "rc", "rf", "ri", "rx", "ret", "qa", "bks", "asg", "mt", "dp", "wb", "rr", "dr", "td", "mm", "cd", "cm", "wa", "wab", "mn", "fx", "rn", "hp"]);

export async function routeCallback(p: { fromId: string; chatId: string; messageId: number; messageText: string; data: string; callbackId: string }) {
  const prefix = p.data.split(":")[0];
  if (!NEW_PREFIX.has(prefix)) { await handleTelegramCallback(p); return; }
  await connectDB();
  const linked = await findLinkedUser(p.fromId);
  if (!linked) { await answerCallback(p.callbackId, NOT_LINKED_SHORT); return; }
  const ctx = { user: linked.user, chatId: p.chatId, messageId: p.messageId, callbackId: p.callbackId, data: p.data };
  try {
    if (prefix === "pl") return await handlePipelineCallback(ctx);
    if (prefix === "qa") return await handleQuickCallback(ctx);
    if (prefix === "bks") return await handleBookSetCallback({ ...ctx, messageText: p.messageText });
    if (prefix === "asg") return await handleAssignmentCallback(ctx);
    if (prefix === "mt") return await handleMeetingCallback(ctx);
    if (prefix === "dp") return await handlePollCallback(ctx);
    if (prefix === "wb") return await handleWeeklyCallback(ctx);
    if (prefix === "rr") return await handleRsvpReasonSkip(ctx);
    if (prefix === "dr") return await handleReviewCallback(ctx);
    if (prefix === "mn") return await handleMinutesCallback(ctx);
    if (prefix === "hp") return await (await import("./tgHelp")).handleHelpCallback(ctx); // /도움말 — 기능별로 보기
    if (prefix === "fx") return await handleFixCallback(ctx); // 등록한 뒤 날짜·시간 고치기
    if (prefix === "rn") return await handleRsvpRemindCallback(ctx); // /참석현황 — 미응답자에게 다시 알림
    if (prefix === "td") return await handleTodoCallback(ctx);
    if (prefix === "mm") return await handleMemoCallback(ctx);
    if (prefix === "cd") return await (await import("./tgMonth")).handleCalDayCallback(ctx); // /달력 넘친 날
    if (prefix === "cm") return await (await import("./tgMonth")).handleCalModeCallback(ctx); // /달력 우리 과 ↔ 전체
    if (prefix === "wa" || prefix === "wab") return await (await import("./tgWide")).handleWideCallback(ctx); // 부장단 일정 → 🏢 전체 과로 바꾸기
    return await handleReturnCallback(ctx); // rc rf ri rx ret
  } catch (e) {
    console.error("[telegram] 콜백 처리 오류:", (e as Error)?.message);
    await answerCallback(p.callbackId, "처리 중 오류가 발생했어요.");
  }
}
