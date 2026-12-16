import { Meeting } from "@/models/Meeting";
import { answerCallback, editTelegramMessage } from "./telegram";
import { notify } from "./notify";
import { confirmMeeting, pickProblem, refreshProposalMessages, whenLabel, ackMeeting, dayCheckMeeting } from "./meetings";
import type { SessionUser } from "./permissions";

// 면담 후보 시간 버튼 — mt:<meetingId>:<후보 번호> / mt:<meetingId>:x (다른 시간 원해요) / mt:<meetingId>:ok (정해진 시간 확인)
//   당일 아침 확인 — mt:<meetingId>:day (변동 없어요) / mt:<meetingId>:chg (바꿔야 해요)
export async function handleMeetingCallback(p: { user: SessionUser; chatId: string; messageId: number; callbackId: string; data: string; messageText?: string }) {
  const [, id, pick, stampArg] = p.data.split(":");
  const m: any = await Meeting.findById(id).catch(() => null);
  if (!m) { await answerCallback(p.callbackId, "삭제된 면담이에요."); return; }
  if (String(m.guestId) !== p.user.id) { await answerCallback(p.callbackId, "면담받는 분만 고를 수 있어요."); return; }
  // 당일 확인
  if (pick === "day" || pick === "chg") {
    if (m.status !== "confirmed") { await answerCallback(p.callbackId, "취소됐거나 바뀐 면담이에요."); return; }
    // 오늘 물어본 그 시간의 면담이어야 — 시간이 바뀐 뒤 예전 메시지 버튼은 받지 않는다
    const startMin = m.startAt ? Math.floor(new Date(m.startAt).getTime() / 60_000) : null;
    const kDay = (d: Date) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
    const stale = !m.dayCheckAt || !m.startAt || kDay(new Date(m.startAt)) !== kDay(new Date()) || (stampArg && Number(stampArg) !== startMin);
    if (stale) {
      await answerCallback(p.callbackId, "면담 시간이 바뀌었어요. 면담 화면에서 새 시간을 확인해 주세요.");
      await editTelegramMessage(p.chatId, p.messageId, "🗣 면담 시간이 바뀌어 이 확인은 끝났어요. 면담 화면에서 새 시간을 확인해 주세요.").catch(() => {});
      return;
    }
    const ok = pick === "day";
    await dayCheckMeeting(m, p.user, ok);
    await answerCallback(p.callbackId, ok ? "확인했어요! 면담하는 분께 알려 드렸어요." : "바꿔야 한다고 알려 드렸어요. 곧 연락이 올 거예요.");
    // 버튼을 걷고 답을 남긴다
    await editTelegramMessage(p.chatId, p.messageId, `🗣 오늘 면담 — ${whenLabel(m.startAt, m.durationMin)}\n\n➡️ ${ok ? "✅ 변동 없어요 (알려 드렸어요)" : "🔁 바꿔야 해요 (알려 드렸어요)"}`).catch(() => {});
    return;
  }
  // 👍 확인했어요 — 면담 잡은 사람이 정한 시간을 확인
  if (pick === "ok") {
    if (m.status !== "confirmed") { await answerCallback(p.callbackId, "취소됐거나 바뀐 면담이에요."); await refreshProposalMessages(m); return; }
    const first = await ackMeeting(m, p.user);
    await answerCallback(p.callbackId, first ? "확인했어요! 알려 드렸어요." : "이미 확인했어요.");
    if (!first) await refreshProposalMessages(m);
    return;
  }
  if (m.status !== "proposed") {
    await answerCallback(p.callbackId, m.status === "confirmed" ? "이미 정해진 면담이에요." : "취소된 면담이에요.");
    await refreshProposalMessages(m);
    return;
  }
  if (pick === "x") {
    m.wantsOther = true;
    await m.save();
    await notify([String(m.hostId)], {
      type: "meeting", title: `🙋 ${p.user.name ?? ""} 님이 다른 면담 시간을 원해요`,
      body: "면담 화면에서 다른 후보를 보내거나 시간을 정해 주세요.", link: "/meetings",
    });
    await answerCallback(p.callbackId, "다른 시간을 요청했어요.");
    await refreshProposalMessages(m);
    return;
  }
  const slot = m.slots?.[Number(pick)];
  if (!slot) { await answerCallback(p.callbackId, "지난 후보예요. 새 메시지를 확인해 주세요."); return; }
  const problem = await pickProblem(m, new Date(slot));
  if (problem) { await answerCallback(p.callbackId, problem); return; }
  await confirmMeeting(m, new Date(slot), p.user);
  await answerCallback(p.callbackId, `${whenLabel(slot)}로 정했어요!`);
}
