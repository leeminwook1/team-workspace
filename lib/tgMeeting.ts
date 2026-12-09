import { Meeting } from "@/models/Meeting";
import { answerCallback } from "./telegram";
import { notify } from "./notify";
import { confirmMeeting, refreshProposalMessages, whenLabel, ackMeeting } from "./meetings";
import type { SessionUser } from "./permissions";

// 면담 후보 시간 버튼 — mt:<meetingId>:<후보 번호> / mt:<meetingId>:x (다른 시간 원해요) / mt:<meetingId>:ok (정해진 시간 확인)
export async function handleMeetingCallback(p: { user: SessionUser; chatId: string; messageId: number; callbackId: string; data: string }) {
  const [, id, pick] = p.data.split(":");
  const m: any = await Meeting.findById(id).catch(() => null);
  if (!m) { await answerCallback(p.callbackId, "삭제된 면담이에요."); return; }
  if (String(m.guestId) !== p.user.id) { await answerCallback(p.callbackId, "면담받는 분만 고를 수 있어요."); return; }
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
  await confirmMeeting(m, new Date(slot), p.user);
  await answerCallback(p.callbackId, `${whenLabel(slot)}로 정했어요!`);
}
