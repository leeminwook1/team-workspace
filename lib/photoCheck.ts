// 과제 사진 자동 피드백 — 밝기·초점·색·얼굴을 재서 고칠 점을 말로 알려준다.
// 브라우저 안에서만 계산하고 사진을 어디에도 보내지 않는다 (화면 부분은 components/assignments/PhotoCheck.tsx).
// 점수를 매기지 않는다: 어둡게 찍기·실루엣처럼 일부러 한 표현일 수 있어 "의도한 게 아니라면"으로 말한다.

export type Measure = {
  w: number; h: number;
  mean: number; p1: number; p50: number; p99: number; // 밝기 0~1 (평균·아래 1%·가운데·위 1%)
  hi: number; lo: number; // 하얗게 날아간 / 까맣게 뭉개진 넓이 비율
  sat: number; // 평균 채도 0~1
  warm: number; // + 따뜻함(노랑·빨강) / - 차가움(파랑)
  sharp: number; // 가장 또렷한 부분의 선명도 0~100
};
export type Face = { n: number; area: number; luma: number; sharp: number; blink: number; cx: number; top: number; bottom: number; left: number; right: number };
export type Tip = { good: boolean; key: string; text: string };

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function sharpOf(g: Float32Array, W: number, x0: number, y0: number, x1: number, y1: number) {
  let s = 0, q = 0, n = 0;
  for (let y = Math.max(1, y0); y < y1 - 1; y++) for (let x = Math.max(1, x0); x < x1 - 1; x++) {
    const i = y * W + x, v = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - W] - g[i + W];
    s += v; q += v * v; n++;
  }
  if (!n) return 0;
  const m = s / n;
  return clamp(((Math.log10(q / n - m * m + 1) - 1.2) / 1.8) * 100, 0, 100);
}
export function grayOf(d: ArrayLike<number>) {
  const g = new Float32Array(d.length / 4);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  return g;
}

/** 사진 한 장 재기 — RGBA 픽셀 (긴 변 1024px 안팎) */
export function measure(d: ArrayLike<number>, w: number, h: number): Measure {
  const g = grayOf(d), n = w * h, hist = new Uint32Array(256);
  let sat = 0, warm = 0, sum = 0;
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    const r = d[i], b = d[i + 2], mx = Math.max(r, d[i + 1], b), mn = Math.min(r, d[i + 1], b);
    hist[g[j] | 0]++; sum += g[j];
    if (mx) sat += (mx - mn) / mx;
    warm += (r - b) / 255;
  }
  const pct = (q: number) => { let a = 0; for (let i = 0; i < 256; i++) { a += hist[i]; if (a >= n * q) return i / 255; } return 1; };
  let hi = 0, lo = 0;
  for (let i = 251; i < 256; i++) hi += hist[i];
  for (let i = 0; i < 5; i++) lo += hist[i];
  // 배경 흐림은 감점하지 않도록 8×8로 나눠 가장 또렷한 네 칸만 본다
  const T = 8, tiles: number[] = [];
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) tiles.push(sharpOf(g, w, Math.floor((x * w) / T), Math.floor((y * h) / T), Math.floor(((x + 1) * w) / T), Math.floor(((y + 1) * h) / T)));
  tiles.sort((a, b) => b - a);
  return {
    w, h, mean: sum / n / 255, p1: pct(0.01), p50: pct(0.5), p99: pct(0.99), hi: hi / n, lo: lo / n,
    sat: sat / n, warm: warm / n, sharp: (tiles[0] + tiles[1] + tiles[2] + tiles[3]) / 4,
  };
}

const shutterOf = (caption: string) => { const m = caption.match(/(?<![\d.])1\/(\d{1,5})(?!\d)/); return m ? Number(m[1]) : null; };

/** 잰 값 → 피드백. 고칠 점은 중요한 것부터 최대 3개, 잘된 점은 최대 2개 */
export function feedbackOf(m: Measure, face: Face | null, refs: Measure[], caption = ""): Tip[] {
  const good: Tip[] = [], tips: Tip[] = [];
  const ok = (key: string, text: string) => good.push({ good: true, key, text });
  const fix = (key: string, text: string) => tips.push({ good: false, key, text });
  const f = face && face.n > 0 && face.area > 0.008 ? face : null; // 너무 작은 얼굴은 판단하지 않는다

  // 1. 얼굴 — 인물 사진이면 가장 먼저 본다
  if (f) {
    if (f.blink > 0.6) fix("blink", "눈을 감은 사람이 있어요. 인물은 같은 자세로 3장 넘게 이어 찍어 두면 고르기 좋아요.");
    if (f.luma < 0.27) fix("faceDark", "얼굴이 어두워요. 빛 쪽으로 몸을 조금 돌리거나 노출을 한 단계 올려 보세요. 보정에서 '어두운 영역'을 올려도 좋아요.");
    else if (f.luma > 0.88) fix("faceBright", "얼굴이 너무 밝아 피부 질감이 날아갔어요. 노출을 조금 내려 보세요.");
    else if (f.luma > 0.45) ok("faceLight", "얼굴 밝기가 알맞아요");
    if (f.sharp < 22 && m.sharp > f.sharp + 40) fix("faceFocus", "얼굴보다 다른 곳이 더 또렷해요. 초점을 눈에 맞춰 보세요.");
    else if (f.sharp >= 40) ok("faceSharp", "얼굴에 초점이 잘 맞았어요");
    if (f.top < 0.015 && f.area < 0.25) fix("headroom", "머리 위가 잘렸거나 아주 좁아요. 위쪽에 여백을 조금 남겨 보세요.");
    if ((f.left < 0.01 || f.right > 0.99) && f.area < 0.25) fix("edge", "얼굴이 화면 끝에 걸렸어요. 조금 더 안쪽에 두면 안정돼 보여요.");
  }

  // 2. 초점·흔들림
  const sh = shutterOf(caption);
  if (m.sharp < 38) {
    if (sh && sh < 125) fix("blur", `전체가 흐릿해요. 셔터 1/${sh}초라 흔들렸을 수 있어요. 1/125초보다 빠르게 찍어 보세요.`);
    else fix("blur", "또렷한 곳이 거의 없어요. 초점이 맞았는지, 흔들리지 않았는지 확대해서 확인해 보세요.");
  } else if (m.sharp >= 80 && !f) ok("sharp", "초점이 또렷해요");

  // 3. 밝기
  if (m.hi > 0.18) fix("hi", `사진의 ${Math.round(m.hi * 100)}%가 하얗게 날아갔어요. 노출을 -0.7쯤 내리면 하늘·밝은 곳의 결이 살아요.`);
  if (m.lo > 0.35) fix("lo", `사진의 ${Math.round(m.lo * 100)}%가 새까맣게 뭉개졌어요. 실루엣을 노린 게 아니라면 노출을 올려 보세요.`);
  else if (m.p50 < 0.12 && !(f && f.luma > 0.4)) fix("dark", "전체가 많이 어두워요. 분위기를 노린 게 아니라면 노출을 올려 보세요.");
  if (m.p99 - m.p1 < 0.45) fix("flat", "밝은 곳과 어두운 곳의 차이가 작아 밋밋해 보여요. 보정에서 대비를 조금 올려 보세요.");
  if (m.hi < 0.05 && m.lo < 0.05 && m.p50 > 0.28 && m.p50 < 0.62) ok("expo", "밝은 곳과 어두운 곳이 모두 살아 있어요");

  // 4. 레퍼런스와 비교 — 여러 장이면 그 범위를 벗어났을 때만
  if (refs.length) {
    const side = (pick: (x: Measure) => number, pad: number) => {
      const v = refs.map(pick), a = Math.min(...v) - pad, b = Math.max(...v) + pad, x = pick(m);
      return x < a ? -1 : x > b ? 1 : 0;
    };
    const br = side((x) => x.p50, 0.12), wm = side((x) => x.warm, 0.12), st = side((x) => x.sat, 0.15);
    // 위에서 이미 밝기를 말했으면 되풀이하지 않고, 흑백 사진에는 색 이야기를 하지 않는다
    const said = tips.some((t) => ["hi", "lo", "dark", "faceDark", "faceBright"].includes(t.key)), mono = m.sat < 0.06;
    if (br && !said) fix("refBright", br < 0 ? "레퍼런스보다 어두운 편이에요. 비슷한 느낌을 내려면 노출을 올려 보세요." : "레퍼런스보다 밝은 편이에요. 비슷한 느낌을 내려면 노출을 내려 보세요.");
    if (wm && !mono) fix("refWarm", wm < 0 ? "레퍼런스보다 색이 차가워요. 색온도를 노란 쪽으로 옮겨 보세요." : "레퍼런스보다 색이 따뜻해요. 색온도를 파란 쪽으로 옮겨 보세요.");
    if (st && !mono) fix("refSat", st < 0 ? "레퍼런스보다 색이 옅어요. 활기를 조금 올려 보세요." : "레퍼런스보다 색이 진해요. 채도를 조금 낮춰 보세요.");
    if (!br && !wm && !st) ok("ref", "레퍼런스와 밝기·색 느낌이 비슷해요");
  }
  return [...good.sort((a, b) => Number(b.key === "ref") - Number(a.key === "ref")).slice(0, 2), ...tips.slice(0, 3)];
}

/** 레퍼런스와 비교 — 0~1 막대 위에 레퍼런스 범위(lo~hi)와 이 사진의 자리(x) */
export type Axis = { name: string; lo: number; hi: number; x: number; same: boolean; word: string };
export function compareOf(m: Measure, refs: Measure[]): Axis[] {
  if (!refs.length) return [];
  const axis = (name: string, pick: (x: Measure) => number, a: number, b: number, pad: number, low: string, high: string): Axis => {
    const at = (v: number) => clamp((v - a) / (b - a), 0, 1), v = refs.map(pick), x = pick(m);
    const lo = Math.min(...v) - pad / 2, hi = Math.max(...v) + pad / 2;
    const side = x < lo - pad / 2 ? -1 : x > hi + pad / 2 ? 1 : 0; // 피드백(feedbackOf)과 같은 기준
    return { name, lo: at(lo), hi: at(hi), x: at(x), same: !side, word: side ? (side < 0 ? low : high) : "비슷해요" };
  };
  const mono = m.sat < 0.06;
  return [
    axis("밝기", (x) => x.p50, 0, 1, 0.12, "어두워요", "밝아요"),
    axis("대비", (x) => x.p99 - x.p1, 0.2, 1, 0.12, "약해요", "강해요"),
    ...(mono ? [] : [axis("색감", (x) => x.warm, -0.4, 0.65, 0.12, "차가워요", "따뜻해요"), axis("진하기", (x) => x.sat, 0, 1, 0.15, "옅어요", "진해요")]),
  ];
}

/** 여러 장 → 과장이 고쳐 쓸 피드백 초안 */
export function draftOf(list: Tip[][]): string {
  if (!list.length) return "";
  const count = (good: boolean) => {
    const by = new Map<string, { n: number; text: string; at: number[] }>();
    list.forEach((tips, i) => tips.filter((t) => t.good === good).forEach((t) => {
      const c = by.get(t.key) ?? { n: 0, text: t.text, at: [] };
      c.n++; c.at.push(i + 1); by.set(t.key, c);
    }));
    return Array.from(by.values()).sort((a, b) => b.n - a.n);
  };
  const where = (at: number[]) => (at.length === list.length && at.length > 1 ? "전체" : `${at.slice(0, 5).join("·")}번${at.length > 5 ? " 등" : ""}`);
  const g = count(true).slice(0, 2), t = count(false).slice(0, 3);
  const out: string[] = [];
  if (g.length) out.push("잘된 점", ...g.map((x) => `- ${x.text} (${where(x.at)})`));
  if (t.length) out.push(...(out.length ? [""] : []), "다음에 해볼 점", ...t.map((x) => `- ${x.text} (${where(x.at)})`));
  return out.join("\n");
}
