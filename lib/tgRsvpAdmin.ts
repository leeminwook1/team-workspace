import { Task } from "@/models/Task";
import { User } from "@/models/User";
import { esc, answerCallback, sendTelegram, type TgButton } from "./telegram";
import { whenLabel, type TgReply } from "./telegramCommands";
import { isDeptLead, type SessionUser } from "./permissions";
import { openFor, sendRsvpRequest, kindOf } from "./rsvp";
import { touchChanged } from "./changes";

// /참석현황 — 내가 받는 중인 참석 확인·촬영 가능 여부: 몇 명 답했는지·누가 아직인지, [🔔 다시 알림] 버튼
//  · 내가 올린 일정 + (과장·부과장) 우리 과 일정. 🏢 전체 과 일정은 올린 사람·부장단만
//  · 다시 알림은 한 일정에 1시간에 한 번 (웹 일정 상세의 [미응답 N명에게 다시 알림]과 같은 동작)
// 콜백: rn:<일정 id>

const ORG = ["admin", "manager", "deputy", "secretary"];
const HOUR = 3600_000;

function mayRemind(user: SessionUser, t: any) {
  if (String(t.createdBy ?? "") === user.id) return true;
  if (ORG.includes(user.role)) return !!t.allDepts || !!t.audience || (t.teamIds ?? []).length > 1 || (t.teamIds ?? []).some((x: any) => String(x) === String(user.teamId));
  return !t.allDepts && isDeptLead(user.role) && !!user.teamId && (t.teamIds ?? []).some((x: any) => String(x) === String(user.teamId));
}
const pendingOf = (t: any) => {
  const answered = new Set((t.rsvp?.responses ?? []).map((r: any) => String(r.userId)));
  return (t.rsvp?.targets ?? []).map(String).filter((id: string) => !answered.has(id) && openFor(t.rsvp, id));
};

export async function listRsvpStatus(user: SessionUser): Promise<TgReply> {
  const mine: any[] = [{ createdBy: user.id }];
  if (user.teamId && (isDeptLead(user.role) || ORG.includes(user.role))) mine.push({ teamIds: user.teamId });
  const list: any[] = (await Task.find({ deletedAt: null, $or: [{ "rsvp.on": true }, { "rsvp.split": true }], endDate: { $gte: new Date(Date.now() - 12 * HOUR) }, $and: [{ $or: mine }] })
    .select("title startDate endDate allDay rsvp teamIds createdBy allDepts audience certainty").sort({ startDate: 1 }).limit(30).lean())
    .filter((t: any) => mayRemind(user, t)).slice(0, 8);
  if (list.length === 0) return "🙋 지금 받고 있는 참석 확인이 없어요.\n일정을 올릴 때 !참석 을 붙이거나, 사이트 일정 상세에서 [참석 확인 받기]를 켜면 여기에 나와요.";
  const ids = Array.from(new Set(list.flatMap(pendingOf)));
  const names = new Map(((await User.find({ _id: { $in: ids } }).select("name").lean()) as any[]).map((u) => [String(u._id), u.name as string]));
  const buttons: TgButton[][] = [];
  const blocks = list.map((t, i) => {
    const pend = pendingOf(t), total = (t.rsvp?.targets ?? []).filter((id: any) => openFor(t.rsvp, String(id))).length;
    const { when, timeStr } = whenLabel(t.startDate, t.endDate, t.allDay);
    const who = pend.map((id: string) => names.get(id) ?? "?");
    if (pend.length) buttons.push([{ text: `🔔 ${i + 1}번 미응답 ${pend.length}명에게 다시 알림`, data: `rn:${t._id}` }]);
    return `<b>${i + 1}. ${esc(t.title)}</b>\n${when} ${timeStr} · ${kindOf(t) === "shoot" ? "촬영 가능 여부" : "참석 확인"} ${total - pend.length}/${total}명 답함`
      + (pend.length ? `\n아직: ${esc(who.slice(0, 10).join(", "))}${who.length > 10 ? ` 외 ${who.length - 10}명` : ""}` : "\n모두 답했어요 ✅");
  });
  return { text: `🙋 받고 있는 참석 확인 ${list.length}건\n\n${blocks.join("\n\n")}`, html: true, buttons: buttons.length ? buttons : undefined };
}

export async function handleRsvpRemindCallback(p: { user: SessionUser; chatId: string; callbackId: string; data: string }) {
  const id = p.data.split(":")[1];
  const t: any = await Task.findOne({ _id: id, deletedAt: null }).lean().catch(() => null);
  if (!t || !(t.rsvp?.on || t.rsvp?.split)) { await answerCallback(p.callbackId, "끝났거나 삭제된 일정이에요."); return; }
  if (!mayRemind(p.user, t)) { await answerCallback(p.callbackId, "다시 알릴 권한이 없어요."); return; }
  if (t.certainty && t.certainty !== "confirmed") { await answerCallback(p.callbackId, "미정 일정이라 지금은 알리지 않아요. 확정하면 알림이 가요."); return; }
  const pend = pendingOf(t);
  if (pend.length === 0) { await answerCallback(p.callbackId, "모두 답했어요."); return; }
  // 1시간에 한 번 — 여러 번 눌러도, 두 사람이 같이 눌러도 한 번만 나간다
  const now = new Date();
  const claim = await Task.updateOne({ _id: t._id, $or: [{ "rsvp.remindedAt": null }, { "rsvp.remindedAt": { $exists: false } }, { "rsvp.remindedAt": { $lt: new Date(now.getTime() - HOUR) } }] }, { $set: { "rsvp.remindedAt": now } });
  if (!claim.modifiedCount) { await answerCallback(p.callbackId, "조금 전에 알렸어요. 1시간 뒤에 다시 알릴 수 있어요."); return; }
  await sendRsvpRequest(t, pend, { reminder: true });
  await touchChanged("task");
  await answerCallback(p.callbackId, `${pend.length}명에게 다시 알렸어요.`);
  await sendTelegram(p.chatId, `🔔 <b>${esc(t.title)}</b> — 아직 답하지 않은 ${pend.length}명에게 다시 알렸어요.`, { html: true });
}
