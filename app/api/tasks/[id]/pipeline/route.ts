import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canEditTaskDoc, canChangeStatusAny } from "@/lib/permissions";
import { touchChanged } from "@/lib/changes";
import { applyPipelineStep, canTouchTeamPipe } from "@/lib/pipelineOps";
import { deptHas } from "@/lib/dept";
import { STEP_KEYS, defaultReportDue, type StepKey } from "@/lib/pipeline";
import { pipeOf, primaryTeam, stepsOf, pipelinesView } from "@/lib/pipelines";

// PATCH /api/tasks/:id/pipeline — 촬영 진행 관리 (과마다 따로 — team 생략 시 주관 과)
//  { team?, step, done }      단계 체크/해제 — 담당자·등록자·과장·부과장·부장단
//  { team?, on, reportDue }   진행 관리 켜기/끄기·보고 마감 변경 — 일정 수정 권한자
//  { team?, selectDue }       셀렉 마감 지정/해제 — 단계 체크 권한자(담당자 포함)
// 켜진 진행이 모두 "보고"까지 끝나면 일정을 완료 처리하고 연동 장비를 자동 반납한다.
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const body = await req.json().catch(() => null);
  if (!body) return json({ error: "잘못된 요청입니다." }, 400);

  await connectDB();
  const task: any = await Task.findById(params.id);
  if (!task) return json({ error: "일정을 찾을 수 없습니다." }, 404);
  const teamIds = (task.teamIds ?? []).map(String);
  const assignees = (task.assignees ?? []).map(String);
  const createdBy = task.createdBy ? String(task.createdBy) : null;
  const canEdit = canEditTaskDoc(user, teamIds, createdBy, !!task.allDepts); // 🏢 전체 과 일정의 진행 켜기·마감은 부장단·올린 사람만
  const canStep = canEdit || canChangeStatusAny(user, teamIds, assignees);

  // 어느 과 진행인지 — 일정에 붙은 과만
  const team = typeof body.team === "string" && body.team ? body.team : primaryTeam(task);
  if (!team || !teamIds.includes(team)) return json({ error: "이 일정의 과가 아니에요." }, 400);
  if (!canTouchTeamPipe(user, task, team)) return json({ error: "다른 과 진행은 그 과에서 관리해요." }, 403);
  const isPrimary = team === primaryTeam(task);
  let pipe = pipeOf(task, team);

  // 켜기/끄기·보고 마감
  if (body.on !== undefined || body.reportDue !== undefined) {
    if (!canEdit) return json({ error: "진행 관리를 바꿀 권한이 없습니다." }, 403);
    if (typeof body.on === "boolean") {
      if (body.on && !(await deptHas(team, "pipeline"))) return json({ error: "이 과는 촬영 진행 기능을 쓰지 않아요." }, 409);
      if (!pipe && !isPrimary && body.on) {
        // 협력 과 진행 새로 만들기
        task.teamPipes.push({ teamId: team, on: true, steps: {}, stepBy: {}, reportDue: defaultReportDue(task.endDate) });
        pipe = pipeOf(task, team);
      } else if (pipe) {
        pipe.on = body.on;
        if (body.on && !pipe.reportDue) pipe.reportDue = defaultReportDue(task.endDate);
      }
    }
    if (body.reportDue !== undefined) {
      if (!pipe) return json({ error: "진행 관리가 꺼져 있어요." }, 409);
      const d = body.reportDue ? new Date(body.reportDue) : null;
      if (d && isNaN(d.getTime())) return json({ error: "날짜 형식이 잘못됐습니다." }, 400);
      pipe.reportDue = d;
    }
  }

  // 셀렉 마감 — 바로 셀렉을 못 할 때 담당자가 기한을 적어둔다
  if (body.selectDue !== undefined) {
    if (!canStep) return json({ error: "셀렉 마감을 정할 권한이 없습니다. (담당자·과장)" }, 403);
    if (!pipe?.on) return json({ error: "진행 관리가 꺼져 있어요." }, 409);
    const d = body.selectDue ? new Date(body.selectDue) : null;
    if (d && isNaN(d.getTime())) return json({ error: "날짜 형식이 잘못됐습니다." }, 400);
    pipe.selectDue = d;
  }

  // 단계 체크 (텔레그램 버튼과 같은 로직 — lib/pipelineOps)
  let equipDone: string[] = [];
  if (body.step !== undefined) {
    const step = body.step as StepKey;
    if (!STEP_KEYS.includes(step) || !(await stepsOf(team)).includes(step)) return json({ error: "알 수 없는 단계입니다." }, 400);
    if (!pipe?.on) return json({ error: "진행 관리가 꺼져 있어요." }, 409);
    if (!canStep) return json({ error: "진행 상황을 바꿀 권한이 없습니다. (담당자·과장)" }, 403);
    const r = await applyPipelineStep(task, step, body.done !== false, user, undefined, team);
    equipDone = r.equipDone;
  } else {
    task.markModified("pipeline");
    task.markModified("teamPipes");
    await task.save();
    await touchChanged("task");
  }

  const view = await pipelinesView(task);
  return json({
    pipeline: view.find((v) => v.teamId === team)?.state ?? null, // 이 과 진행 (예전 화면 호환)
    pipelines: view,
    status: task.status,
    ...(equipDone.length ? { equipReturned: equipDone } : {}),
  });
}
