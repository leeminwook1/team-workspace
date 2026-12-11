import { logActivity } from "./activity";
import { touchChanged } from "./changes";
import { returnTaskReservations } from "./taskReservations";
import { canEditTaskDoc, canChangeStatusAny, type SessionUser } from "./permissions";
import { STEP_LABEL, type StepKey } from "./pipeline";
import { pipeOf, primaryTeam, stepsOf, allPipesReported } from "./pipelines";
import { getDeptById } from "./dept";

// 촬영 진행 단계 체크/해제 — 웹(/api/tasks/:id/pipeline)과 텔레그램 버튼이 같이 쓴다.
// 과마다 진행이 따로다 (공동 일정 — lib/pipelines.ts). 단계 목록도 과마다 다르다.
// 켜진 진행이 모두 "보고"까지 끝나면 일정을 완료 처리하고 연동 장비를 자동 반납한다.

/** 공동 일정에서 이 과 진행을 만질 수 있나 — 부장단·관리자는 모든 과, 그 외엔 우리 과 것만 (올린 사람은 주관 과도) */
export function canTouchTeamPipe(user: SessionUser, task: any, team: string | null) {
  if (!team) return false;
  if (["admin", "manager", "deputy", "secretary"].includes(user.role)) return true;
  if (user.teamId && String(user.teamId) === team) return true;
  return !!task.createdBy && String(task.createdBy) === user.id && team === primaryTeam(task);
}

/** 단계 체크 권한 — 담당자·등록자·과장·부과장·부장단 */
export function canStepPipeline(user: SessionUser, task: any) {
  const teamIds = (task.teamIds ?? []).map(String);
  const assignees = (task.assignees ?? []).map(String);
  const createdBy = task.createdBy ? String(task.createdBy) : null;
  return canEditTaskDoc(user, teamIds, createdBy) || canChangeStatusAny(user, teamIds, assignees);
}

/** task는 mongoose 문서 (저장까지 함). 권한·진행관리 켜짐 확인은 호출한 쪽에서. teamId = 어느 과 진행인지 (기본 주관 과) */
export async function applyPipelineStep(task: any, step: StepKey, done: boolean, user: SessionUser, via?: string, teamId?: string | null) {
  const team = teamId ?? primaryTeam(task);
  const pipe = pipeOf(task, team);
  if (!pipe) throw new Error("진행이 없는 과예요");
  if (!pipe.steps) pipe.steps = {};
  if (!pipe.stepBy) pipe.stepBy = {};
  const keys = await stepsOf(team);
  const idx = keys.indexOf(step);
  if (idx < 0) throw new Error("이 과에서 쓰지 않는 단계예요");
  let finished = false;
  if (done) {
    // 앞 단계가 비어 있으면 함께 체크 (보정 완료를 누르면 촬영~셀렉도 완료로 간주)
    for (let i = 0; i <= idx; i++) {
      const k = keys[i];
      if (!pipe.steps[k]) {
        pipe.steps[k] = new Date();
        pipe.stepBy[k] = user.id;
      }
    }
    if (task.status === "todo") task.status = "in_progress";
  } else {
    // 해제 — 뒤 단계도 함께 해제
    for (let i = idx; i < keys.length; i++) {
      const k = keys[i];
      pipe.steps[k] = null;
      pipe.stepBy[k] = null;
    }
    if (task.status === "done") task.status = "in_progress";
  }
  // 켜진 진행이 모두 보고까지 끝나야 일정 완료 (공동 일정은 두 과 모두)
  if (done && step === "report" && task.status !== "done" && (await allPipesReported(task))) {
    task.status = "done";
    finished = true;
  }
  task.markModified("pipeline");
  task.markModified("teamPipes");
  await task.save();
  let equipDone: string[] = [];
  if (finished) {
    const rr = await returnTaskReservations(task._id, user.id);
    equipDone = [...rr.returned, ...rr.cancelled];
  }
  const joint = (task.teamPipes ?? []).some((p: any) => p.on);
  const deptName = joint ? (await getDeptById(team))?.name : null;
  await logActivity({
    actorId: user.id, actorName: user.name ?? "", action: "status", targetTitle: task.title,
    meta: { detail: `${deptName ? `[${deptName}] ` : ""}${STEP_LABEL[step]} ${done ? "완료" : "취소"}${finished ? " — 보고 완료로 일정 종료" : ""}${via ? ` (${via})` : ""}` },
  });
  await touchChanged("task"); // 웹 화면 자동 반영 (텔레그램에서 눌러도)
  return { finished, equipDone };
}
