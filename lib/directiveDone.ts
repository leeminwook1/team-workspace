import { notify } from "./notify";
import { touchChanged } from "./changes";
import { sendReviewRequest } from "./directiveReview";
import { isBoardRole, type SessionUser } from "./permissions";

// TODO 공용 — 웹(app/api/directives)과 텔레그램(/할일·/지시, lib/tgMore.ts)이 같은 규칙을 쓴다

/** 받은 사람의 내 몫 완료/취소. 바뀌지 않았으면 false.
 *  모두 완료면 — 지시한 일은 '점검 대기'(지시한 사람이 확인), 직접 할 일은 완료. 한 명이라도 하면 진행중, 완료를 풀면 진행중 */
export async function setMyDirectiveDone(dir: any, user: SessionUser, done: boolean): Promise<boolean> {
  const mine = (dir.assignments ?? []).find((a: any) => String(a.userId) === user.id);
  if (!mine) throw new Error("내가 받은 TODO가 아니에요.");
  if (!!mine.done === done) return false;
  mine.done = done;
  mine.doneAt = done ? new Date() : null;
  if (!mine.readAt) mine.readAt = new Date();
  const all = dir.assignments as any[];
  const needsReview = dir.kind !== "self" && String(dir.createdBy) !== user.id;
  if (all.length > 0 && all.every((a) => a.done)) {
    if (needsReview) { if (dir.status !== "review") { dir.status = "review"; dir.doneAt = null; } }
    else if (dir.status !== "done") { dir.status = "done"; dir.doneAt = new Date(); }
  } else if (dir.status === "done" || dir.status === "review" || (dir.status === "todo" && all.some((a) => a.done))) {
    dir.status = "in_progress"; dir.doneAt = null;
  }
  await dir.save();
  await touchChanged("directive");
  if (dir.milestone?.msId) await (await import("./milestoneTodo")).milestoneFromDirective(dir); // 행사 마일스톤 ✓도 같이
  if (done && dir.status === "review") {
    await sendReviewRequest(dir, user.name ?? "");
  } else if (done && String(dir.createdBy) !== user.id) {
    const left = all.filter((a) => !a.done).length;
    await notify([String(dir.createdBy)], {
      type: "directive",
      title: left === 0 ? `🎉 TODO 모두 완료 — ${dir.title}` : `✅ ${user.name}님이 TODO를 완료했어요`,
      body: left === 0 ? `받은 ${all.length}명 모두 완료했어요` : `${dir.title} · 남은 사람 ${left}명`,
      link: `/directives?q=${encodeURIComponent(dir.title)}`,
    });
  }
  return true;
}

/** 새 TODO — 받는 사람에게 알림 (각자 담당 내용 포함) */
export async function notifyDirectiveAssignees(user: { id: string; name?: string | null; role: any }, created: any, assignments: { userId: string; note: string }[], body: string) {
  const due = created.dueDate
    ? `\n⏰ ${new Date(created.dueDate).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric" })}까지`
    : "";
  for (const a of assignments) {
    if (a.userId === user.id) continue;
    await notify([a.userId], {
      type: "directive",
      title: `📝 새 TODO — ${created.title}`,
      body: `${user.name ?? (isBoardRole(user.role) ? "부장단" : "과장")}님이 보냈어요${a.note ? `\n👉 ${a.note}` : ""}${body ? `\n${body.slice(0, 200)}` : ""}${due}`,
      link: `/directives?q=${encodeURIComponent(created.title)}`,
    });
  }
}
