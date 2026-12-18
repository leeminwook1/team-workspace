import { Task } from "@/models/Task";
import { User } from "@/models/User";
import { answerCallback, editTelegramMessage, esc, type TgButton } from "./telegram";
import { boardTeamId, getDepts } from "./dept";
import { notifyTeamNewTasks, WIDE_LEADS } from "./assignNotice";
import { touchChanged } from "./changes";
import { logActivity } from "./activity";
import type { SessionUser } from "./permissions";

// 부장단 일정 → 🏢 전체 과로 바꾸기 (텔레그램 등록 결과의 버튼 wa:<task id>)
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

export async function handleWideCallback(p: { user: SessionUser; chatId: string; messageId: number; callbackId: string; data: string }) {
  const id = p.data.split(":")[1];
  const t: any = /^[0-9a-f]{24}$/i.test(id) ? await Task.findById(id) : null;
  const why = await canWiden(p.user, t);
  if (why) { await answerCallback(p.callbackId, why); return; }
  const board = String(t.teamIds[0]);
  const others = (await getDepts()).filter((d) => !d.isTest && d.id !== board).map((d) => d.id);
  if (others.length === 0) { await answerCallback(p.callbackId, "올릴 과가 없어요."); return; }
  // 두 번 눌러도 한 번만 — 아직 부장단 일정일 때만 바꾼다
  const res = await Task.updateOne({ _id: t._id, allDepts: { $ne: true } }, { $set: { allDepts: true, teamIds: [board, ...others] } });
  if (res.modifiedCount === 0) { await answerCallback(p.callbackId, "이미 전체 과 일정이에요."); return; }
  await touchChanged("task");
  await logActivity({ actorId: p.user.id, actorName: p.user.name ?? "", action: "update", targetTitle: t.title, meta: { detail: "부장단 일정 → 전체 과 (텔레그램)" } });
  // 과원 알림 — 확정 일정만 (미정·제안은 확정할 때). 부장단은 등록할 때 받았으니 다른 과만
  const confirmed = !t.certainty || t.certainty === "confirmed";
  let sent = 0;
  if (confirmed) {
    sent = await User.countDocuments({ status: "active", teamId: { $in: others }, role: { $in: WIDE_LEADS }, _id: { $ne: p.user.id } });
    await notifyTeamNewTasks([{ ...t.toObject(), allDepts: true, teamIds: others, assignees: [] }], p.user); // 바꾼 뒤 모양으로 — 과장·부과장만
  }
  await answerCallback(p.callbackId, "전체 과 일정으로 바꿨어요.");
  await editTelegramMessage(
    p.chatId, p.messageId,
    `🏢 <b>전체 과 일정으로 바꿨어요</b> — ${esc(t.title)}\n${others.length}개 과 달력에 올라갔어요.${sent ? ` 각 과 과장·부과장 ${sent}명에게 알렸어요. 과원은 과장이 우리 과로 가져오면 받아요.` : confirmed ? "" : " (미정 일정이라 확정할 때 알려요)"}`,
    { html: true, buttons: [[{ text: "↩ 방금 등록 취소", data: `undo:${t._id}` }]] },
  ).catch(() => {});
}
