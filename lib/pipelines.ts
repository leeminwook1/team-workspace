import mongoose from "mongoose";
import { getDeptById, getDepts } from "./dept";
import { DEFAULT_STEPS, defaultReportDue, serializePipeline, type PipelineState, type StepKey } from "./pipeline";

// 과별 촬영 진행 (서버) — 한 일정에 과마다 진행을 따로 둔다
//  · 주관 과(teamIds[0]) → task.pipeline (예전 그대로)
//  · 공동 일정의 협력 과 → task.teamPipes[{ teamId, on, steps, stepBy, reportDue, selectDue }]
// 과마다 단계가 다를 수 있다 (사진과: 촬영·백업·셀렉·보정·보고 / 영상과: 촬영·백업·편집·보고) — Dept.pipelineSteps

const idOf = (x: any) => (x == null ? null : String(x._id ?? x));

/** 일정의 주관 과 */
export function primaryTeam(task: any): string | null {
  return idOf(task.teamIds?.[0]);
}

/** 이 과의 진행 (없으면 null) — 주관 과면 task.pipeline, 협력 과면 teamPipes 항목 (mongoose 문서면 그대로 고칠 수 있다) */
export function pipeOf(task: any, teamId?: string | null): any | null {
  const primary = primaryTeam(task);
  if (!teamId || teamId === primary) return task.pipeline ?? null;
  return (task.teamPipes ?? []).find((p: any) => idOf(p.teamId) === teamId) ?? null;
}

/** 이 과가 쓰는 단계 */
export async function stepsOf(teamId: string | null | undefined): Promise<StepKey[]> {
  return (await getDeptById(teamId))?.pipelineSteps ?? DEFAULT_STEPS;
}

/** 켜진 진행 전부 [{ teamId, pipe }] — 주관 과 먼저 */
export function activePipes(task: any): { teamId: string; pipe: any }[] {
  const out: { teamId: string; pipe: any }[] = [];
  const primary = primaryTeam(task);
  if (task.pipeline?.on && primary) out.push({ teamId: primary, pipe: task.pipeline });
  for (const p of task.teamPipes ?? []) if (p.on && idOf(p.teamId) !== primary) out.push({ teamId: idOf(p.teamId)!, pipe: p });
  return out;
}

/** 일정 사용자가 볼 진행 — 내 과 진행이 있으면 그것, 없으면 주관 과 */
export function pipeTeamFor(task: any, userTeamId: string | null | undefined): string | null {
  const pipes = activePipes(task);
  return pipes.find((x) => x.teamId === userTeamId)?.teamId ?? pipes[0]?.teamId ?? null;
}

/**
 * Mongo 조건 — 이 과들에서 촬영 진행이 켜진 일정 (+ 진행 안의 조건)
 * cond 키는 진행 안 경로 (예: { "steps.report": null, reportDue: { $lt: now } })
 */
export function pipeQuery(teamIds: string[], cond: Record<string, any> = {}): Record<string, any> {
  const oids = teamIds.map((id) => new mongoose.Types.ObjectId(id));
  const prefixed = Object.fromEntries(Object.entries(cond).map(([k, v]) => [`pipeline.${k}`, v]));
  return {
    $or: [
      { "teamIds.0": { $in: oids }, "pipeline.on": true, ...prefixed },
      { teamPipes: { $elemMatch: { teamId: { $in: oids }, on: true, ...cond } } },
    ],
  };
}
/** 어느 과든 촬영 진행이 켜진 일정 (+ 조건) — 크론 알림용 */
export function anyPipeQuery(cond: Record<string, any> = {}): Record<string, any> {
  const prefixed = Object.fromEntries(Object.entries(cond).map(([k, v]) => [`pipeline.${k}`, v]));
  return { $or: [{ "pipeline.on": true, ...prefixed }, { teamPipes: { $elemMatch: { on: true, ...cond } } }] };
}

/**
 * 공동 일정의 협력 과 진행 맞추기 — 일정 등록·협력 과 변경 뒤에 부른다 (저장은 호출한 쪽)
 *  · 주관 과 진행이 켜져 있으면, 촬영 진행을 쓰는 협력 과에도 진행을 만든다
 *  · 일정에서 빠진 과의 진행은 지운다
 */
export async function syncTeamPipes(task: any): Promise<boolean> {
  const primary = primaryTeam(task);
  const others = (task.teamIds ?? []).map(idOf).filter((id: string | null) => id && id !== primary) as string[];
  const before = JSON.stringify((task.teamPipes ?? []).map((p: any) => idOf(p.teamId)));
  let pipes: any[] = (task.teamPipes ?? []).filter((p: any) => others.includes(idOf(p.teamId)!));
  if (task.pipeline?.on) {
    const depts = await getDepts();
    for (const id of others) {
      if (pipes.some((p) => idOf(p.teamId) === id)) continue;
      if (!depts.find((d) => d.id === id)?.features.pipeline) continue;
      pipes.push({ teamId: id, on: true, steps: {}, stepBy: {}, reportDue: task.pipeline.reportDue ?? defaultReportDue(task.endDate), selectDue: null });
    }
  }
  pipes = pipes.map((p) => (typeof p.toObject === "function" ? p.toObject() : p));
  const changed = JSON.stringify(pipes.map((p) => idOf(p.teamId))) !== before;
  if (changed) {
    task.teamPipes = pipes;
    task.markModified?.("teamPipes");
  }
  return changed;
}

/** 모든 켜진 진행이 보고까지 끝났나 (일정 완료 판단) */
export async function allPipesReported(task: any): Promise<boolean> {
  const pipes = activePipes(task);
  if (pipes.length === 0) return false;
  for (const { pipe } of pipes) if (!pipe.steps?.report) return false;
  return true;
}

/**
 * 일정 상세용 — 촬영 진행을 쓰는 과마다 [{ teamId, teamName, keys, state(null = 꺼짐) }]
 * (주관 과는 항상, 협력 과는 촬영 진행 기능을 켠 과만)
 */
export async function pipelinesView(task: any): Promise<{ teamId: string; teamName: string; keys: StepKey[]; state: PipelineState | null }[]> {
  const depts = await getDepts();
  const primary = primaryTeam(task);
  const ids = (task.teamIds ?? []).map(idOf).filter(Boolean) as string[];
  const out: { teamId: string; teamName: string; keys: StepKey[]; state: PipelineState | null }[] = [];
  for (const id of ids) {
    const d = depts.find((x) => x.id === id);
    // 촬영 진행을 쓰는 과만 (예전에 켜 둔 진행이 남아 있으면 그 과도 보여 준다)
    if (!d?.features.pipeline && !pipeOf(task, id)?.on) continue;
    if (id !== primary && !d?.features.pipeline) continue;
    const keys = d?.pipelineSteps ?? DEFAULT_STEPS;
    const name = d?.name ?? "";
    out.push({ teamId: id, teamName: name, keys, state: serializePipeline(pipeOf(task, id), keys, { id, name }) });
  }
  return out;
}
