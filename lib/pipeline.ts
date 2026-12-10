// 촬영 진행 단계 (서버·클라이언트 공용)
// 과마다 쓰는 단계를 고른다 (Team.pipelineSteps) — 사진과: 촬영 → 백업 → 셀렉 → 보정 → 보고 / 영상과: 촬영 → 백업 → 편집 → 보고
// 순서는 아래 목록 순서로 고정 (앞 단계를 끝내야 다음 단계)

export const PIPELINE_STEPS = [
  { key: "shoot", label: "촬영" },
  { key: "backup", label: "백업" },
  { key: "select", label: "셀렉" },
  { key: "retouch", label: "보정" },
  { key: "edit", label: "편집" },
  { key: "report", label: "보고" },
] as const;

export type StepKey = (typeof PIPELINE_STEPS)[number]["key"];
/** 단계 전체 목록 (모든 과 공통 순서) */
export const STEP_KEYS = PIPELINE_STEPS.map((s) => s.key) as StepKey[];
export const STEP_LABEL: Record<StepKey, string> = Object.fromEntries(PIPELINE_STEPS.map((s) => [s.key, s.label])) as any;

/** 사진과 기본 단계 (단계를 따로 정하지 않은 과) */
export const DEFAULT_STEPS: StepKey[] = ["shoot", "backup", "select", "retouch", "report"];
/** 영상과 기본 단계 — 보정 없이 편집 */
export const VIDEO_STEPS: StepKey[] = ["shoot", "backup", "edit", "report"];

/** 과 설정값 정리 — 모르는 값은 버리고 목록 순서로, 촬영·보고는 항상 포함. 비었으면 이름이 '영상'이면 영상 기본, 아니면 사진 기본 */
export function normalizeSteps(v: unknown, deptName = ""): StepKey[] {
  const picked = Array.isArray(v) ? new Set(v.map(String)) : null;
  if (!picked || picked.size === 0) return deptName.includes("영상") ? [...VIDEO_STEPS] : [...DEFAULT_STEPS];
  picked.add("shoot");
  picked.add("report");
  return STEP_KEYS.filter((k) => picked.has(k));
}

export type PipelineState = {
  on: boolean;
  steps: Partial<Record<StepKey, string | Date | null>>; // 완료 시각 (null = 미완료)
  reportDue: string | Date | null; // 보고 마감
  selectDue: string | Date | null; // 셀렉 마감 (선택)
  keys?: StepKey[]; // 이 과가 쓰는 단계 (없으면 사진과 기본)
  teamId?: string; // 공동 일정 — 어느 과의 진행인지
  teamName?: string;
};

/** 다음에 할 단계 (전부 끝났으면 null) */
export function nextStep(p: PipelineState | null | undefined, keys?: StepKey[]): StepKey | null {
  if (!p?.on) return null;
  return (keys ?? p.keys ?? DEFAULT_STEPS).find((k) => !p.steps?.[k]) ?? null;
}

/** 완료한 단계 수 */
export function doneCount(p: PipelineState | null | undefined, keys?: StepKey[]) {
  if (!p?.on) return 0;
  return (keys ?? p.keys ?? DEFAULT_STEPS).filter((k) => !!p.steps?.[k]).length;
}

/**
 * 촬영 분류인가 — 분류마다 과장이 정한 "📸 촬영 분류" 체크(isShoot)를 따른다.
 * 체크 값이 아직 없는 예전 분류만 이름에 "촬영"이 들어가는지로 본다.
 * 촬영 분류면: 촬영 진행 관리 자동 켜기 · 담당자 없이 올리면 촬영 가능 여부 묻기 · 촬영 목록·통계·주간 보고
 */
export function isShootCategory(name?: string | null, isShoot?: boolean | null) {
  if (typeof isShoot === "boolean") return isShoot;
  return !!name && name.includes("촬영");
}
/** 새 분류의 촬영 체크 기본값 — 이름으로 짐작 (과장이 바꿀 수 있다) */
export const guessShoot = (name: string) => /촬영|중계|스케치|녹화/.test(name);
/** DB 조회 조건 — 촬영 분류 (체크했거나, 체크 값이 없는 예전 분류 중 이름에 "촬영") */
export const SHOOT_CAT_QUERY = { $or: [{ isShoot: true }, { isShoot: { $exists: false }, name: /촬영/ }] };

/** 보고 마감 기본값 — 일정 끝난 날로부터 7일 */
export function defaultReportDue(endDate: Date) {
  return new Date(endDate.getTime() + 7 * 86_400_000);
}

/** API 응답용 — 꺼져 있으면 null. keys를 주면 그 과 단계만 */
export function serializePipeline(p: any, keys?: StepKey[], team?: { id: string; name: string }): PipelineState | null {
  if (!p?.on) return null;
  const ks = keys ?? DEFAULT_STEPS;
  return {
    on: true,
    steps: Object.fromEntries(ks.map((k) => [k, p.steps?.[k] ?? null])),
    reportDue: p.reportDue ?? null,
    selectDue: p.selectDue ?? null,
    keys: ks,
    ...(team ? { teamId: team.id, teamName: team.name } : {}),
  };
}
