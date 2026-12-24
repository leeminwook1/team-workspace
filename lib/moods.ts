import type { Measure } from "./photoCheck";

// 레퍼런스 분위기 — 잰 값으로 나눈다. 한 사진이 여러 분위기에 들 수 있다 (예: 어두운 + 따뜻한)
export const MOODS = [
  { id: "warm", name: "따뜻한", on: (m: Measure) => !mono(m) && m.warm > 0.13 },
  { id: "cool", name: "차가운", on: (m: Measure) => !mono(m) && m.warm < -0.02 },
  { id: "bright", name: "밝은", on: (m: Measure) => m.p50 > 0.58 },
  { id: "dark", name: "어두운", on: (m: Measure) => m.p50 < 0.27 },
  { id: "vivid", name: "색이 진한", on: (m: Measure) => !mono(m) && m.sat > 0.48 },
  { id: "soft", name: "색이 옅은", on: (m: Measure) => !mono(m) && m.sat < 0.22 },
  { id: "mono", name: "흑백", on: (m: Measure) => mono(m) },
  { id: "plain", name: "자연스러운", on: (_: Measure) => false }, // 어디에도 들지 않는 사진 (moodsOf)
] as const;
export type MoodId = (typeof MOODS)[number]["id"];
const mono = (m: Measure) => m.sat < 0.06;

export function moodsOf(m: Measure): MoodId[] {
  const l = MOODS.filter((x) => x.on(m)).map((x) => x.id);
  return l.length ? l : ["plain"];
}

/** 느낌이 얼마나 다른지 (작을수록 비슷) — 밝기·대비·색감·진하기 */
export function moodGap(a: Measure, b: Measure) {
  const d = (x: number, y: number, w: number) => ((x - y) * w) ** 2;
  return Math.sqrt(d(a.p50, b.p50, 1) + d(a.p99 - a.p1, b.p99 - b.p1, 0.6) + d(a.warm, b.warm, 1.6) + d(a.sat, b.sat, 1)) + (mono(a) !== mono(b) ? 0.5 : 0);
}
