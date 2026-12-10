// 분류별 작업 단계 — 촬영이 아닌 작업(디자인·음향·기획…)도 단계로 진행을 맞춘다.
// 분류(관리자 → 카테고리)에 단계 이름을 적어 두면, 그 분류 일정마다 단계 체크가 생긴다.

/** 입력 정리 — "시안, 검토 → 확정" 같은 글이나 배열 → 이름 목록 (최대 8개, 각 20자) */
export function cleanSteps(v: unknown): string[] {
  const arr = Array.isArray(v) ? v.map(String) : typeof v === "string" ? v.split(/\s*(?:,|→|->|>|\/|\n)\s*/) : [];
  const out: string[] = [];
  for (const x of arr) {
    const s = x.trim().slice(0, 20);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= 8) break;
  }
  return out;
}

export type WorkStep = { name: string; doneAt: string | null; doneBy?: string | null };

/** 일정에 붙일 빈 단계 */
export const initWork = (steps: string[]) => steps.map((name) => ({ name, doneAt: null, doneBy: null }));
