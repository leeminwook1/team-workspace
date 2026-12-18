import { Types } from "mongoose";
import { Task } from "@/models/Task";
import { User } from "@/models/User";
import { answerCallback, editTelegramMessage, esc, sendTelegram, type TgButton } from "./telegram";
import { boardTeamId, getDepts } from "./dept";
import { notifyTeamNewTasks, WIDE_LEADS } from "./assignNotice";
import { touchChanged } from "./changes";
import { logActivity } from "./activity";
import type { SessionUser } from "./permissions";

// 부장단 일정 → 🏢 전체 과로 바꾸기 (텔레그램 등록 결과의 버튼)
//   wa:<id>          한 건 등록 결과 — 바꾸고 그 메시지를 고쳐 쓴다
//   wa:<id>:b        여러 건 등록 결과의 n번 — 묶음 메시지는 두고 짧은 답을 따로 보낸다
//   wab:<첫 id>:<끝 id>  여러 건 등록 결과의 [모두] — 그 사이에 내가 만든 부장단 일정을 한꺼번에 (알림도 사람마다 한 번)
// 부장단이 @전체를 빠뜨려도 버튼 한 번으로 — 바꿀 때 각 과 과장·부과장에게 새 일정 알림 (과원은 과장이 가져올 때, 부장단은 등록 때 이미 받음)

const ORG = ["admin", "manager", "deputy", "secretary"];

/** 이 일정을 전체 과로 바꿀 수 있는가 — 부장단 일정 하나(과 1개 = 부장단), 참석 확인·과장 모임 아님, 올린 사람 */
export async function canWiden(user: SessionUser, t: any): Promise<string | null> {
  if (!ORG.includes(user.role)) return "부장단만 바꿀 수 있어요.";
  if (!t || t.deletedAt) return "지워진 일정이에요.";
  if (String(t.createdBy) !== user.id && user.role !== "admin") return "올린 사람만 바꿀 수 있어요.";
  if (t.allDepts) return "이미 전체 과 일정이에요.";
  if (t.audience) return "부장단·과장 일정은 바꿀 수 없어요.";
  const board = await boardTeamId();
  if ((t.teamIds ?? []).length !== 1 || String(t.teamIds[0]) !== board) return "부장단 일정만 바꿀 수 있어요.";
  if (t.rsvp?.on) return "참석 확인을 받는 일정은 지우고 @전체 !참석 으로 다시 올려 주세요.";
  return null;
}

/** 등록 결과에 붙일 버튼 */
export const widenButton = (taskId: string): TgButton => ({ text: "🏢 전체 과로 바꾸기", data: `wa:${taskId}` });

/** 바꾸기 — 실제로 바뀐 일정과 알림 받은 과장·부과장 수 */
async function widen(user: SessionUser, tasks: any[]): Promise<{ changed: any[]; sent: number; others: string[] }> {
  const board = await boardTeamId();
  const others = (await getDepts()).filter((d) => !d.isTest && d.id !== board).map((d) => d.id);
  if (!board || others.length === 0) return { changed: [], sent: 0, others };
  const changed: any[] = [];
  for (const t of tasks) {
    // 두 번 눌러도 한 번만 — 아직 부장단 일정일 때만 바꾼다
    const res = await Task.updateOne({ _id: t._id, allDepts: { $ne: true } }, { $set: { allDepts: true, teamIds: [board, ...others] } });
    if (res.modifiedCount) changed.push(t);
  }
  if (changed.length === 0) return { changed, sent: 0, others };
  await touchChanged("task");
  await logActivity({ actorId: user.id, actorName: user.name ?? "", action: "update", targetTitle: changed.length > 1 ? `${changed[0].title} 외 ${changed.length - 1}건` : changed[0].title, meta: { detail: "부장단 일정 → 전체 과 (텔레그램)" } });
  // 확정 일정만 (미정·제안은 확정할 때). 바꾼 뒤 모양으로 넘겨 과장·부과장만 받게, 부장단은 등록 때 받았으니 다른 과만
  const confirmed = changed.filter((t) => !t.certainty || t.certainty === "confirmed");
  let sent = 0;
  if (confirmed.length) {
    sent = await User.countDocuments({ status: "active", teamId: { $in: others }, role: { $in: WIDE_LEADS }, _id: { $ne: user.id } });
    await notifyTeamNewTasks(confirmed.map((t) => ({ ...t, allDepts: true, teamIds: others, assignees: [] })), user);
  }
  return { changed, sent, others };
}

const doneText = (n: number, depts: number, sent: number) =>
  `${depts}개 과 달력에 올라갔어요.${sent ? ` 각 과 과장·부과장 ${sent}명에게 알렸어요${n > 1 ? "(한 번에 묶어서)" : ""}. 과원은 과장이 우리 과로 가져오면 받아요.` : ""}`;

export async function handleWideCallback(p: { user: SessionUser; chatId: string; messageId: number; callbackId: string; data: string }) {
  const [prefix, a, b] = p.data.split(":");
  const isId = (x?: string) => !!x && /^[0-9a-f]{24}$/i.test(x);

  // 여러 건 등록 — [🏢 모두 전체 과로]
  if (prefix === "wab") {
    if (!isId(a) || !isId(b)) { await answerCallback(p.callbackId, "잘못된 버튼이에요."); return; }
    const list: any[] = await Task.find({ _id: { $gte: new Types.ObjectId(a), $lte: new Types.ObjectId(b) }, createdBy: p.user.id }).sort({ _id: 1 }).lean();
    const ok: any[] = [];
    for (const t of list) if (!(await canWiden(p.user, t))) ok.push(t);
    if (ok.length === 0) { await answerCallback(p.callbackId, "바꿀 부장단 일정이 없어요. (이미 바꿨거나 참석 확인 일정)"); return; }
    const r = await widen(p.user, ok);
    await answerCallback(p.callbackId, `${r.changed.length}건을 전체 과로 바꿨어요.`);
    await sendTelegram(p.chatId, `🏢 <b>${r.changed.length}건을 전체 과 일정으로 바꿨어요</b>\n${r.changed.map((t) => `· ${esc(t.title)}`).join("\n")}\n${doneText(r.changed.length, r.others.length, r.sent)}`, { html: true });
    return;
  }

  if (!isId(a)) { await answerCallback(p.callbackId, "잘못된 버튼이에요."); return; }
  const t: any = await Task.findById(a).lean();
  const why = await canWiden(p.user, t);
  if (why) { await answerCallback(p.callbackId, why); return; }
  const r = await widen(p.user, [t]);
  if (r.changed.length === 0) { await answerCallback(p.callbackId, "이미 전체 과 일정이에요."); return; }
  await answerCallback(p.callbackId, "전체 과 일정으로 바꿨어요.");
  const text = `🏢 <b>전체 과 일정으로 바꿨어요</b> — ${esc(t.title)}\n${doneText(1, r.others.length, r.sent)}`;
  if (b === "b") {
    // 여러 건 등록 메시지는 그대로 두고 (다른 번호 버튼이 있으니) 짧은 답만
    await sendTelegram(p.chatId, text, { html: true });
    return;
  }
  await editTelegramMessage(p.chatId, p.messageId, text, { html: true, buttons: [[{ text: "↩ 방금 등록 취소", data: `undo:${t._id}` }]] }).catch(() => {});
}
