import { compareOf, feedbackOf, type Measure } from "./photoCheck";

// 성장 기록 — 과제마다 낸 사진을 재서 지난 과제들과 견준다. 점수·순위는 만들지 않는다.
// 레퍼런스가 있으면 밝기·대비·색은 "그 과제의 레퍼런스에 가까운가"로 본다: 어두운 분위기 과제를 냈다고 나빠진 것으로 보이면 안 된다.

export const SKILLS = [
  { id: "focus", name: "초점", good: "또렷한 사진" },
  { id: "light", name: "밝기", good: "밝기가 알맞은 사진" },
  { id: "contrast", name: "대비", good: "대비가 알맞은 사진" },
  { id: "color", name: "색", good: "레퍼런스와 색이 비슷한 사진" },
] as const;
export type SkillId = (typeof SKILLS)[number]["id"];
type Check = { ok: boolean; why?: string };
export type Checks = Partial<Record<SkillId, Check>>; // 볼 수 없는 항목은 없음 (레퍼런스 없는 과제의 색, 흑백 사진)

export function checksOf(m: Measure, refs: Measure[]): Checks {
  const keys = new Set(feedbackOf(m, null, []).filter((t) => !t.good).map((t) => t.key));
  const out: Checks = { focus: keys.has("blur") ? { ok: false, why: "blur" } : { ok: true } };
  if (!refs.length) {
    const why = keys.has("hi") ? "bright" : keys.has("lo") || keys.has("dark") ? "dark" : "";
    out.light = why ? { ok: false, why } : { ok: true };
    out.contrast = keys.has("flat") ? { ok: false, why: "flat" } : { ok: true };
    return out;
  }
  const by = Object.fromEntries(compareOf(m, refs).map((a) => [a.name, a]));
  const of = (name: string, low: string, lowWord: string, high: string): Check => (by[name].same ? { ok: true } : { ok: false, why: by[name].word === lowWord ? low : high });
  out.light = of("밝기", "refDark", "어두워요", "refBright");
  out.contrast = of("대비", "refFlat", "약해요", "refHard");
  if (by["색감"]) {
    const warm = of("색감", "refCool", "차가워요", "refWarm");
    out.color = warm.ok ? of("진하기", "refPale", "옅어요", "refDeep") : warm;
  }
  return out;
}

const NEXT: Record<string, string> = {
  blur: "또렷한 곳이 적은 사진이 있어요. 셔터를 1/125초보다 빠르게 하고, 찍은 뒤 확대해서 초점을 확인해 보세요.",
  bright: "밝은 곳이 하얗게 날아간 사진이 있어요. 노출을 -0.7쯤 내려서 한 장 더 찍어 보세요.",
  dark: "많이 어두운 사진이 있어요. 분위기를 노린 게 아니라면 노출을 올려 보세요.",
  flat: "밋밋해 보이는 사진이 있어요. 옆에서 들어오는 빛을 찾거나, 보정에서 대비를 조금 올려 보세요.",
  refDark: "레퍼런스보다 어둡게 찍는 편이에요. 노출을 한 단계 올려서 한 장 더 찍어 보세요.",
  refBright: "레퍼런스보다 밝게 찍는 편이에요. 노출을 한 단계 내려서 한 장 더 찍어 보세요.",
  refFlat: "레퍼런스보다 대비가 약해요. 빛과 그림자가 함께 있는 자리를 찾아 보세요.",
  refHard: "레퍼런스보다 대비가 강해요. 그늘이나 흐린 날처럼 부드러운 빛에서 찍어 보세요.",
  refCool: "레퍼런스보다 색이 차가워요. 화이트밸런스를 노란 쪽으로 옮기거나 해 질 무렵에 찍어 보세요.",
  refWarm: "레퍼런스보다 색이 따뜻해요. 화이트밸런스를 파란 쪽으로 옮겨 보세요.",
  refPale: "레퍼런스보다 색이 옅어요. 색이 뚜렷한 배경이나 옷을 고르고, 보정에서 활기를 조금 올려 보세요.",
  refDeep: "레퍼런스보다 색이 진해요. 보정에서 채도를 조금 낮춰 보세요.",
};

export type Shot = { group: string; at: number; checks: Checks }; // group = 과제 — 같은 과제끼리 묶는다
export type Count = { ok: number; n: number };
export type Trend = "up" | "down" | "steady" | "same" | "few";
export type SkillSum = { id: SkillId; now: Count; before: Count; trend: Trend };
export type Growth = { skills: SkillSum[]; next: { id: SkillId; text: string; n: number } | null; groups: number; nowGroups: number; beforeGroups: number };

export const countOf = (list: Checks[], id: SkillId): Count => {
  const c = list.map((x) => x[id]).filter((x): x is Check => !!x);
  return { ok: c.filter((x) => x.ok).length, n: c.length };
};
const MIN = 3, STEP = 0.2, SPAN = 3; // 양쪽 모두 3장 이상이고 차이가 뚜렷할 때만 변화를 말한다. 최근 과제는 최대 3번

/** 최근 과제들과 그 앞 과제들 견주기 */
export function growthOf(shots: Shot[]): Growth {
  const at = new Map<string, number>();
  for (const s of shots) at.set(s.group, Math.min(at.get(s.group) ?? Infinity, s.at));
  const order = Array.from(at).sort((a, b) => b[1] - a[1]).map(([g]) => g); // 최근부터
  const k = Math.min(SPAN, Math.ceil(order.length / 2));
  const now = new Set(order.slice(0, k)), before = new Set(order.slice(k, k * 2));
  const pick = (set: Set<string>) => shots.filter((s) => set.has(s.group)).map((s) => s.checks);
  const a = pick(now), b = pick(before);
  const skills = SKILLS.map(({ id }): SkillSum => {
    const n = countOf(a, id), o = countOf(b, id);
    let trend: Trend = "few";
    if (n.n >= MIN && o.n >= MIN) {
      const x = n.ok / n.n, d = x - o.ok / o.n;
      trend = d >= STEP ? "up" : d <= -STEP ? "down" : x >= 0.8 ? "steady" : "same";
    }
    return { id, now: n, before: o, trend };
  });
  const why = new Map<string, { id: SkillId; n: number }>();
  for (const c of a) for (const { id } of SKILLS) { const x = c[id]; if (x?.why) why.set(x.why, { id, n: (why.get(x.why)?.n ?? 0) + 1 }); }
  const top = Array.from(why).sort((x, y) => y[1].n - x[1].n)[0];
  return { skills, next: top ? { id: top[1].id, n: top[1].n, text: NEXT[top[0]] } : null, groups: order.length, nowGroups: now.size, beforeGroups: before.size };
}
