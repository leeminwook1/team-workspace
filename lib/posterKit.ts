// 포스터 그리기 도구 — 글 맞춰 쓰기, 도형, 글꼴 (lib/poster.ts, lib/posterTrend.ts 가 함께 쓴다)
export type Pic = { get: () => Promise<ImageBitmap>; done?: (b: ImageBitmap) => void; ratio: number; face?: { x: number; y: number; h: number } }; // 얼굴 자리 0~1
export type PosterText = { title: string; name: string; message: string; date: string; from: string };
export type Colors = { name: string; bg: string; ink: string; accent: string; soft: string };
export type Draw = { g: CanvasRenderingContext2D; H: number; c: Colors; t: PosterText; n: number; pic: (i: number, x: number, y: number, w: number, h: number, o?: { r?: number; eye?: number; zoom?: number }) => Promise<void>; haze: (i: number) => Promise<void> /* 사진을 뿌옇게 바탕에 깔기 */ };

export const FAT = '"Bagel Fat One"', GUGI = '"Gugi"', SCRIPT = '"Pacifico"', HAN = '"Black Han Sans"', DO = '"Do Hyeon"', HAND = '"Gaegu"', SERIF = '"Nanum Myeongjo"', BASE = 'Pretendard Variable, Pretendard, "Malgun Gothic", sans-serif';
export const font = (f: string, size: number, w = 400) => `${w} ${size}px ${f}, ${BASE}`;
let sheet: Promise<unknown> | null = null;
const within = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
/** 제목 글꼴 — 못 받아도 기본 글꼴로 그린다. 글자마다 나뉘어 오므로 쓸 글자를 넘긴다 */
export async function loadPosterFonts(text: string) {
  sheet ??= new Promise((ok) => {
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = "https://fonts.googleapis.com/css2?family=Black+Han+Sans&family=Do+Hyeon&family=Gaegu:wght@700&family=Nanum+Myeongjo:wght@800&family=Bagel+Fat+One&family=Gugi&family=Pacifico&display=swap";
    l.onload = ok; l.onerror = () => { sheet = null; ok(0); };
    document.head.append(l);
  });
  await within(sheet, 6000);
  await within(Promise.allSettled([font(HAN, 40), font(DO, 40), font(HAND, 40, 700), font(SERIF, 40, 800), font(FAT, 40), font(GUGI, 40), font(SCRIPT, 40)].map((f) => document.fonts.load(f, text + "HAPPYBIRTHDAY Happy Birthday Day 0123456789.·:/_#"))), 6000);
}

/** 폭과 줄 수 안에 들어가는 가장 큰 글자로 줄을 나눈다 */
export function fit(g: CanvasRenderingContext2D, text: string, f: string, weight: number, w: number, big: number, small: number, rows: number) {
  const src = text.trim();
  for (let size = big; ; size = Math.max(small, size * 0.94)) {
    g.font = font(f, size, weight);
    const lines: string[] = [];
    let whole = true;
    for (const para of src.split(/\n+/)) {
      let line = "";
      for (let word of para.split(/\s+/).filter(Boolean)) {
        if (line && g.measureText(`${line} ${word}`).width <= w) { line += ` ${word}`; continue; }
        if (line) lines.push(line);
        while (g.measureText(word).width > w) { // 한 낱말이 한 줄보다 길 때만 글자에서 끊는다
          whole = false;
          let i = 1; const ch = Array.from(word);
          while (i < ch.length && g.measureText(ch.slice(0, i + 1).join("")).width <= w) i++;
          lines.push(ch.slice(0, i).join("")); word = ch.slice(i).join("");
        }
        line = word;
      }
      if (line) lines.push(line);
    }
    if ((lines.length <= rows && whole) || size <= small) {
      if (lines.length > rows) { lines.length = rows; lines[rows - 1] = `${lines[rows - 1].slice(0, -1)}…`; }
      return { size, lines, h: lines.length * size * 1.22 };
    }
  }
}
type Opt = { f: string; weight?: number; color: string; w: number; big: number; small: number; rows?: number; align?: CanvasTextAlign; stroke?: string; strokeW?: number };
/** 글을 쓰고 차지한 높이를 돌려준다. y는 위쪽 (up이면 아래쪽) */
export function write(g: CanvasRenderingContext2D, text: string, x: number, y: number, o: Opt, up = false) {
  if (!text.trim()) return 0;
  const m = fit(g, text, o.f, o.weight ?? 400, o.w, o.big, o.small, o.rows ?? 1);
  g.font = font(o.f, m.size, o.weight ?? 400); g.textAlign = o.align ?? "center"; g.textBaseline = "middle"; g.fillStyle = o.color;
  const top = up ? y - m.h : y;
  m.lines.forEach((l, i) => {
    const cy = top + (i + 0.5) * m.size * 1.22;
    if (o.stroke) { g.strokeStyle = o.stroke; g.lineWidth = o.strokeW ?? m.size * 0.16; g.lineJoin = "round"; g.strokeText(l, x, cy); }
    g.fillText(l, x, cy);
  });
  return m.h;
}
export const box = (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r = 0) => { g.beginPath(); if (r) { const k = Math.min(r, w / 2, h / 2); g.moveTo(x + k, y); g.arcTo(x + w, y, x + w, y + h, k); g.arcTo(x + w, y + h, x, y + h, k); g.arcTo(x, y + h, x, y, k); g.arcTo(x, y, x + w, y, k); g.closePath(); } else g.rect(x, y, w, h); };
export const fade = (g: CanvasRenderingContext2D, y0: number, y1: number, color: string, from: number, to: number) => { const l = g.createLinearGradient(0, y0, 0, y1), hex = (a: number) => color + Math.round(a * 255).toString(16).padStart(2, "0"); l.addColorStop(0, hex(from)); l.addColorStop(1, hex(to)); g.fillStyle = l; g.fillRect(0, Math.min(y0, y1), 1000, Math.abs(y1 - y0) + 1); };
/** 늘 같은 자리에 흩뿌리는 값 — 미리보기와 저장본이 달라지지 않게 */
export const seeded = (s: number) => () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
export const range = (n: number) => Array.from({ length: n }, (_, i) => i);
/** 사진 n장을 몇 줄로 나눌지 */
export const rowsOf = (n: number) => ({ 1: [1], 2: [1, 1], 3: [1, 2], 4: [2, 2], 5: [2, 3], 6: [2, 2, 2], 7: [2, 3, 2], 8: [3, 2, 3], 9: [3, 3, 3], 10: [3, 4, 3] } as Record<number, number[]>)[n] ?? [n];
