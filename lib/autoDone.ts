import { Task } from "@/models/Task";
import { touchChanged } from "./changes";

// 지난 일정 자동 완료 — 과마다 완료를 누르는 곳·안 누르는 곳이 달라 화면마다 상태가 엇갈려서,
// 밤마다 어제까지 끝난 확정 일정을 '완료'로 바꾼다. (알림 없음 · autoDoneAt에 표시)
// 남겨 두는 것: 보류 · 미정/제안 · 촬영 진행(보고) 남은 일정 · 작업 단계 남은 일정
// 범위: 끝난 지 RECENT_DAYS일 안 — 오래된 일정은 손대지 않는다 (정리할 땐 따로 확인받고)
const RECENT_DAYS = 14;

export function autoDoneQuery(now = new Date()) {
  const todayKst = new Date(now.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  const todayStart = new Date(`${todayKst}T00:00:00+09:00`); // 오늘 KST 0시
  const allDayCut = new Date(`${todayKst}T00:00:00Z`); // 종일은 날짜(UTC 날짜 = 그날)로 저장
  const since = new Date(todayStart.getTime() - RECENT_DAYS * 86400_000);
  return {
    deletedAt: null,
    status: { $in: ["todo", "in_progress"] },
    certainty: { $nin: ["tentative", "proposed"] },
    endDate: { $gte: since },
    $or: [
      { allDay: { $ne: true }, endDate: { $lt: todayStart } },
      { allDay: true, endDate: { $lt: allDayCut } },
    ],
    $nor: [
      { "pipeline.on": true, "pipeline.steps.report": null }, // 촬영 진행 보고 전
      { teamPipes: { $elemMatch: { on: true, "steps.report": null } } }, // 협력 과 촬영 진행 보고 전
      { work: { $elemMatch: { doneAt: null } } }, // 작업 단계 남음
    ],
  };
}

/** 밤(KST 0~6시)에만 — 30분마다 불려도 같은 일정은 한 번만 바뀐다 */
export async function autoCompletePastTasks(now = new Date()): Promise<number | "skip"> {
  const hour = new Date(now.getTime() + 9 * 3600_000).getUTCHours();
  if (hour >= 7) return "skip";
  const r = await Task.updateMany(autoDoneQuery(now), { $set: { status: "done", autoDoneAt: now } });
  if (r.modifiedCount > 0) await touchChanged("task");
  return r.modifiedCount;
}
