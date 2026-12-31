import { Task } from "@/models/Task";
import { PersonalEvent } from "@/models/PersonalEvent";
import { Reservation } from "@/models/Reservation";
import { esc, answerCallback, sendTelegram, type TgButton } from "./telegram";
import { whenLabel, type TgReply } from "./telegramCommands";
import { parseKst } from "./tgQuick";
import { setDraft, clearDraft, type Draft } from "./tgDraft";
import { canEditTaskDoc, type SessionUser } from "./permissions";
import { logActivity } from "./activity";
import { touchChanged } from "./changes";
import { notify } from "./notify";
import { refreshRsvpMessages } from "./rsvp";
import { notifyAdoptersOfChange } from "./taskAdopt";

// 등록한 뒤 날짜·시간 고치기 — 등록 답장의 [✏️ 날짜·시간 고치기]를 누르고 새 날짜나 시간을 보내면 그 일정만 고친다
//  · 날짜만("금요일") → 시간은 그대로 / 시간만("15-17") → 날짜는 그대로 / "종일" → 종일로
//  · 장비 예약이 걸린 일정은 예약 시간도 같이 옮겨야 해서 사이트에서 고치게 안내한다
// 콜백: fx:t:<일정 id> / fx:p:<개인 일정 id> / fx:x 그만두기

const KST = 9 * 3600_000;
const DAY = 86_400_000;
export const fixButton = (kind: "t" | "p", id: string): TgButton => ({ text: "✏️ 날짜·시간 고치기", data: `fx:${kind}:${id}` });
const iso = (d: Date) => d.toISOString().slice(0, 10);
const kstDay = (d: Date) => iso(new Date(d.getTime() + KST));
const kstInstant = (day: string, time: string) => { const [y, m, d] = day.split("-").map(Number), [hh, mm] = time.split(":").map(Number); return new Date(Date.UTC(y, m - 1, d, hh, mm) - KST); };

type Span = { startDate: Date; endDate: Date; allDay: boolean };
/** 보낸 글로 새 기간을 정한다. 알아보지 못하면 null, 시각이 거꾸로면 "bad" */
export function fixedSpan(cur: Span, text: string): Span | null | "bad" {
  const wantsAllDay = /종일|하루\s*종일/.test(text);
  const p = parseKst(`일정 ${text.replace(/하루\s*종일|종일/g, " ")}`);
  const timeFound = !p.allDay && !wantsAllDay;
  if (!p.dateFound && !timeFound && !wantsAllDay) return null;
  const curStartDay = cur.allDay ? iso(cur.startDate) : kstDay(cur.startDate);
  if (timeFound) {
    if (p.endTime <= p.startTime) return "bad";
    const day = p.dateFound ? p.startDate : curStartDay;
    return { startDate: kstInstant(day, p.startTime), endDate: kstInstant(day, p.endTime), allDay: false };
  }
  if (cur.allDay || wantsAllDay) {
    const startDay = p.dateFound ? p.startDate : curStartDay;
    const span = p.dateFound && p.endDate !== p.startDate
      ? new Date(p.endDate).getTime() - new Date(p.startDate).getTime()
      : cur.allDay ? Math.max(0, new Date(iso(cur.endDate)).getTime() - new Date(iso(cur.startDate)).getTime()) : 0;
    const s = new Date(startDay);
    return { startDate: s, endDate: new Date(s.getTime() + span), allDay: true };
  }
  const delta = new Date(p.startDate).getTime() - new Date(curStartDay).getTime(); // 날짜만 — 시간은 그대로
  return { startDate: new Date(cur.startDate.getTime() + delta), endDate: new Date(cur.endDate.getTime() + delta), allDay: false };
}

const ASK = "새 날짜나 시간을 이 대화에 보내 주세요.\n예) 금요일 · 1/8 · 15-17 · 내일 오후 3시~5시 · 종일\n\n날짜만 보내면 시간은 그대로, 시간만 보내면 날짜는 그대로예요.";

export async function handleFixCallback(p: { user: SessionUser; chatId: string; messageId: number; callbackId: string; data: string }) {
  const [, kind, id] = p.data.split(":");
  if (kind === "x") {
    await clearDraft(p.user.id);
    await answerCallback(p.callbackId, "고치지 않았어요.");
    return;
  }
  if (kind === "p") {
    const ev: any = await PersonalEvent.findById(id).select("userId title").lean().catch(() => null);
    if (!ev) { await answerCallback(p.callbackId, "삭제된 일정이에요."); return; }
    if (String(ev.userId) !== p.user.id) { await answerCallback(p.callbackId, "본인 개인 일정만 고칠 수 있어요."); return; }
    await setDraft(p.user.id, { kind: "fix", target: "p", id: String(ev._id), at: new Date() });
    await answerCallback(p.callbackId);
    await sendTelegram(p.chatId, `✏️ <b>${esc(ev.title)}</b>\n${ASK}`, { html: true, buttons: [[{ text: "그만두기", data: "fx:x" }]] });
    return;
  }
  const t: any = await Task.findOne({ _id: id, deletedAt: null }).select("title teamIds createdBy allDepts").lean().catch(() => null);
  if (!t) { await answerCallback(p.callbackId, "삭제된 일정이에요."); return; }
  if (!canEditTaskDoc(p.user, (t.teamIds ?? []).map(String), t.createdBy ? String(t.createdBy) : null, !!t.allDepts)) { await answerCallback(p.callbackId, "고칠 권한이 없어요."); return; }
  if (await Reservation.exists({ relatedTaskId: t._id, status: { $in: ["booked", "pending"] } })) {
    await answerCallback(p.callbackId);
    await sendTelegram(p.chatId, `📦 <b>${esc(t.title)}</b>\n장비 예약이 걸려 있어 예약 시간도 같이 옮겨야 해요. 사이트의 일정 상세에서 고쳐 주세요.`, { html: true });
    return;
  }
  await setDraft(p.user.id, { kind: "fix", target: "t", id: String(t._id), at: new Date() });
  await answerCallback(p.callbackId);
  await sendTelegram(p.chatId, `✏️ <b>${esc(t.title)}</b>\n${ASK}`, { html: true, buttons: [[{ text: "그만두기", data: "fx:x" }]] });
}

export async function handleFixText(user: SessionUser, draft: Extract<Draft, { kind: "fix" }>, text: string): Promise<TgReply> {
  const again = { text: "🤔 날짜나 시간을 알아보지 못했어요. 다시 보내 주세요.\n예) 금요일 · 1/8 · 15-17 · 종일", buttons: [[{ text: "그만두기", data: "fx:x" }]] };
  if (draft.target === "p") {
    const ev: any = await PersonalEvent.findById(draft.id);
    if (!ev || String(ev.userId) !== user.id) { await clearDraft(user.id); return "⚠ 삭제된 일정이에요."; }
    const s = fixedSpan(ev, text);
    if (s === "bad") return "❌ 종료 시각이 시작보다 빨라요. 다시 보내 주세요.";
    if (!s) return again;
    ev.startDate = s.startDate; ev.endDate = s.endDate; ev.allDay = s.allDay;
    await ev.save();
    await clearDraft(user.id);
    await touchChanged("personal");
    const { when, timeStr } = whenLabel(s.startDate, s.endDate, s.allDay);
    return { text: `✏️ 고쳤어요: <b>${esc(ev.title)}</b>\n${when} ${timeStr}`, html: true, buttons: [[fixButton("p", String(ev._id))]] };
  }
  const task: any = await Task.findOne({ _id: draft.id, deletedAt: null });
  if (!task) { await clearDraft(user.id); return "⚠ 삭제된 일정이에요."; }
  if (!canEditTaskDoc(user, (task.teamIds ?? []).map(String), task.createdBy ? String(task.createdBy) : null, !!task.allDepts)) { await clearDraft(user.id); return "❌ 고칠 권한이 없어요."; }
  if (await Reservation.exists({ relatedTaskId: task._id, status: { $in: ["booked", "pending"] } })) { await clearDraft(user.id); return "📦 장비 예약이 걸려 있어 사이트의 일정 상세에서 고쳐 주세요."; }
  const s = fixedSpan(task, text);
  if (s === "bad") return "❌ 종료 시각이 시작보다 빨라요. 다시 보내 주세요.";
  if (!s) return again;
  const same = +task.startDate === +s.startDate && +task.endDate === +s.endDate && !!task.allDay === s.allDay;
  await Task.updateOne({ _id: task._id }, { $set: { startDate: s.startDate, endDate: s.endDate, allDay: s.allDay } });
  await clearDraft(user.id);
  const { when, timeStr } = whenLabel(s.startDate, s.endDate, s.allDay);
  if (!same) {
    await touchChanged("task");
    await logActivity({ actorId: user.id, actorName: user.name ?? "", action: "update", targetTitle: task.title, meta: { detail: "날짜·시간 고침 (텔레그램)" } });
    const confirmed = !task.certainty || task.certainty === "confirmed";
    const tell = (task.assignees ?? []).map(String).filter((a: string) => a !== user.id);
    if (confirmed && tell.length) await notify(tell, { type: "change", title: "담당 업무 일정이 변경됐어요", body: `${task.title}\n🕑 ${when} ${timeStr}`, link: `/calendar?task=${String(task._id)}` });
    if (task.rsvp?.on || task.rsvp?.split) await refreshRsvpMessages(String(task._id)).catch(() => null); // 참석 확인 메시지의 날짜도 맞춘다
    if (task.allDepts && task.linkGroup) await notifyAdoptersOfChange({ ...task.toObject(), ...s }, user.id, `🕑 ${when} ${timeStr}${task.location ? ` · 📍 ${task.location}` : ""}`).catch(() => null);
  }
  return {
    text: `✏️ 고쳤어요: <b>${esc(task.title)}</b>\n${when} ${timeStr}${!same && (task.assignees ?? []).length ? "\n담당자에게 바뀐 시간을 알렸어요." : ""}`,
    html: true,
    buttons: [[fixButton("t", String(task._id))], [{ text: "↩ 등록 취소", data: `undo:${task._id}` }]],
  };
}
