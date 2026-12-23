// 생일 포스터 그리기 — 사진은 서버로 보내지 않고 브라우저 캔버스에서만 다룬다.
// 자리는 폭 1000을 기준으로 적고(높이 H는 A4 1414, 휴대폰 화면 1778) 실제 크기로 늘려 그린다. 그래서 미리보기와 저장본이 똑같다.
export type Pic = { get: () => Promise<ImageBitmap>; done?: (b: ImageBitmap) => void; ratio: number; face?: { x: number; y: number; h: number } }; // 얼굴 자리 0~1
export type PosterText = { title: string; name: string; message: string; date: string; from: string };
export type ThemeId = "cinema" | "magazine" | "party" | "polaroid" | "grid" | "film";
type Colors = { name: string; bg: string; ink: string; accent: string; soft: string };
type Draw = { g: CanvasRenderingContext2D; H: number; c: Colors; t: PosterText; n: number; pic: (i: number, x: number, y: number, w: number, h: number, o?: { r?: number; eye?: number }) => Promise<void> };

export const SIZES = { a4: { label: "A4 인쇄", w: 2480, h: 3508 }, phone: { label: "휴대폰 화면", w: 1440, h: 2560 } } as const;
export type SizeId = keyof typeof SIZES;
export const MAX_PICS = 9;

const HAN = '"Black Han Sans"', DO = '"Do Hyeon"', HAND = '"Gaegu"', SERIF = '"Nanum Myeongjo"', BASE = 'Pretendard Variable, Pretendard, "Malgun Gothic", sans-serif';
const font = (f: string, size: number, w = 400) => `${w} ${size}px ${f}, ${BASE}`;
let sheet: Promise<unknown> | null = null;
const within = <T,>(p: Promise<T>, ms: number) => Promise.race([p, new Promise((r) => setTimeout(r, ms))]);
/** 제목 글꼴 — 못 받아도 기본 글꼴로 그린다. 글자마다 나뉘어 오므로 쓸 글자를 넘긴다 */
export async function loadPosterFonts(text: string) {
  sheet ??= new Promise((ok) => {
    const l = document.createElement("link");
    l.rel = "stylesheet";
    l.href = "https://fonts.googleapis.com/css2?family=Black+Han+Sans&family=Do+Hyeon&family=Gaegu:wght@700&family=Nanum+Myeongjo:wght@800&display=swap";
    l.onload = ok; l.onerror = () => { sheet = null; ok(0); };
    document.head.append(l);
  });
  await within(sheet, 6000);
  await within(Promise.allSettled([font(HAN, 40), font(DO, 40), font(HAND, 40, 700), font(SERIF, 40, 800)].map((f) => document.fonts.load(f, text + "HAPPYBIRTHDAY 0123456789.·"))), 6000);
}

/** 폭과 줄 수 안에 들어가는 가장 큰 글자로 줄을 나눈다 */
function fit(g: CanvasRenderingContext2D, text: string, f: string, weight: number, w: number, big: number, small: number, rows: number) {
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
function write(g: CanvasRenderingContext2D, text: string, x: number, y: number, o: Opt, up = false) {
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
const box = (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r = 0) => { g.beginPath(); if (r) { const k = Math.min(r, w / 2, h / 2); g.moveTo(x + k, y); g.arcTo(x + w, y, x + w, y + h, k); g.arcTo(x + w, y + h, x, y + h, k); g.arcTo(x, y + h, x, y, k); g.arcTo(x, y, x + w, y, k); g.closePath(); } else g.rect(x, y, w, h); };
const fade = (g: CanvasRenderingContext2D, y0: number, y1: number, color: string, from: number, to: number) => { const l = g.createLinearGradient(0, y0, 0, y1), hex = (a: number) => color + Math.round(a * 255).toString(16).padStart(2, "0"); l.addColorStop(0, hex(from)); l.addColorStop(1, hex(to)); g.fillStyle = l; g.fillRect(0, Math.min(y0, y1), 1000, Math.abs(y1 - y0) + 1); };
/** 늘 같은 자리에 흩뿌리는 값 — 미리보기와 저장본이 달라지지 않게 */
const seeded = (s: number) => () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
/** 사진 n장을 몇 줄로 나눌지 */
const rowsOf = (n: number) => ({ 1: [1], 2: [1, 1], 3: [1, 2], 4: [2, 2], 5: [2, 3], 6: [2, 2, 2], 7: [2, 3, 2], 8: [3, 2, 3], 9: [3, 3, 3], 10: [3, 4, 3] } as Record<number, number[]>)[n] ?? [n];

const DRAW: Record<ThemeId, (d: Draw) => Promise<void>> = {
  /** 영화 포스터 — 사진 한 장을 가득, 아래에 큰 이름 */
  async cinema({ g, H, c, t, n, pic }) {
    await pic(0, 0, 0, 1000, H, { eye: 0.34 });
    fade(g, 0, H * 0.2, c.bg, 0.55, 0); fade(g, H * 0.42, H, c.bg, 0, 1); fade(g, H * 0.6, H, c.bg, 0, 0.9);
    write(g, "A HAPPY BIRTHDAY FILM", 500, 54, { f: SERIF, weight: 800, color: c.accent, w: 860, big: 26, small: 18 });
    let y = H - 56;
    y -= write(g, [t.date, t.from].filter(Boolean).join("   ·   "), 500, y, { f: BASE, weight: 600, color: c.soft, w: 860, big: 28, small: 18 }, true) + 26;
    const k = Math.min(5, n - 1);
    if (k > 0) { const w = 132, gap = 14, x = 500 - (k * w + (k - 1) * gap) / 2; for (const i of range(k)) await pic(i + 1, x + i * (w + gap), y - 94, w, 94, { r: 4 }); y -= 94 + 30; }
    y -= write(g, t.message, 500, y, { f: SERIF, weight: 800, color: c.ink, w: 800, big: 34, small: 24, rows: 3 }, true) + 14;
    y -= write(g, t.name, 500, y, { f: HAN, color: c.ink, w: 900, big: 210, small: 70 }, true) - 6;
    write(g, t.title, 500, y, { f: SERIF, weight: 800, color: c.accent, w: 860, big: 46, small: 28 }, true);
  },
  /** 매거진 표지 */
  async magazine({ g, H, c, t, n, pic }) {
    await pic(0, 0, 0, 1000, H, { eye: 0.42 });
    fade(g, 0, H * 0.24, c.bg, 0.72, 0); fade(g, H * 0.5, H, c.bg, 0, 0.88);
    write(g, "BIRTHDAY", 500, 28, { f: SERIF, weight: 800, color: c.accent, w: 930, big: 240, small: 100 });
    g.fillStyle = c.ink; g.fillRect(56, 246, 888, 2);
    write(g, t.date, 56, 256, { f: BASE, weight: 700, color: c.ink, w: 520, big: 27, small: 18, align: "left" });
    write(g, "SPECIAL ISSUE", 944, 256, { f: BASE, weight: 700, color: c.ink, w: 340, big: 27, small: 18, align: "right" });
    const k = Math.min(3, n - 1), side = k > 0 ? 236 : 0, w = 888 - (side ? side + 34 : 0);
    let y = H - 60;
    for (const i of range(k)) { const s = side, py = H - 60 - (k - i) * (s * 0.78 + 18) + 18; g.fillStyle = "#ffffff"; g.fillRect(944 - s - 8, py - 8, s + 16, s * 0.78 + 16); await pic(i + 1, 944 - s, py, s, s * 0.78); }
    y -= write(g, t.from, 56, y, { f: BASE, weight: 700, color: c.accent, w, big: 28, small: 18, align: "left" }, true) + 16;
    y -= write(g, t.message, 56, y, { f: BASE, weight: 500, color: c.ink, w, big: 34, small: 23, rows: 4, align: "left" }, true) + 18;
    y -= write(g, t.name, 56, y, { f: SERIF, weight: 800, color: c.ink, w, big: 150, small: 56, align: "left" }, true) + 2;
    write(g, t.title, 56, y, { f: DO, color: c.accent, w, big: 50, small: 28, align: "left" }, true);
  },
  /** 파티 — 동그란 사진과 색종이 */
  async party({ g, H, c, t, n, pic }) {
    g.fillStyle = c.bg; g.fillRect(0, 0, 1000, H);
    const rnd = seeded(77), hues = [c.accent, c.soft, "#ffffff", c.ink];
    for (const i of range(90)) { const x = rnd() * 1000, y = rnd() * H, s = 8 + rnd() * 16; if (y > H * 0.7 && x > 90 && x < 910) continue; g.save(); g.translate(x, y); g.rotate(rnd() * 6); g.fillStyle = hues[i % 4]; g.globalAlpha = 0.85; if (i % 3) g.fillRect(-s / 2, -s / 5, s, s / 2.5); else { g.beginPath(); g.arc(0, 0, s / 3, 0, 7); g.fill(); } g.restore(); }
    // 가랜드
    const rope = (x: number) => 30 + 78 * (1 - ((x - 500) / 500) ** 2);
    g.strokeStyle = c.ink; g.lineWidth = 4; g.beginPath(); for (let x = 0; x <= 1000; x += 20) g.lineTo(x, rope(x)); g.stroke();
    range(12).forEach((i) => { const x = 14 + i * 82; g.fillStyle = [c.accent, "#ffffff", c.soft][i % 3]; g.beginPath(); g.moveTo(x, rope(x)); g.lineTo(x + 70, rope(x + 70)); g.lineTo(x + 35, rope(x + 35) + 74); g.fill(); });
    const y0 = 206 + write(g, t.title, 500, 206, { f: HAN, color: "#ffffff", w: 880, big: 132, small: 60, stroke: c.ink }) + 24;
    const k = Math.min(4, n - 1), foot = 250 + (t.message ? 110 : 0) + (k ? 190 : 0), R = Math.min(390, (H - y0 - foot) / 2), cy = y0 + R + 8;
    g.fillStyle = "#ffffff"; g.beginPath(); g.arc(500, cy, R + 16, 0, 7); g.fill(); g.strokeStyle = c.accent; g.lineWidth = 10; g.stroke();
    await pic(0, 500 - R, cy - R, R * 2, R * 2, { r: R, eye: 0.44 });
    // 이름표
    const m = fit(g, t.name, HAN, 400, 660, 118, 54, 1); g.font = font(HAN, m.size); const w = g.measureText(m.lines[0] ?? "").width + 110, bh = m.size * 1.34, by = cy + R - bh * 0.45;
    g.fillStyle = c.accent; box(g, 500 - w / 2, by, w, bh, bh / 2); g.fill(); g.strokeStyle = "#ffffff"; g.lineWidth = 9; g.stroke();
    write(g, t.name, 500, by + (bh - m.h) / 2, { f: HAN, color: "#ffffff", w: 660, big: 118, small: 54 });
    let y = by + bh + 26;
    if (k) { const r = 80, gap = 26, x = 500 - (k * r * 2 + (k - 1) * gap) / 2; for (const i of range(k)) { const px = x + i * (r * 2 + gap); g.fillStyle = "#ffffff"; g.beginPath(); g.arc(px + r, y + r, r + 8, 0, 7); g.fill(); await pic(i + 1, px, y, r * 2, r * 2, { r, eye: 0.45 }); } y += r * 2 + 28; }
    y += write(g, t.message, 500, y, { f: DO, color: c.ink, w: 840, big: 42, small: 27, rows: 3 }) + 10;
    write(g, [t.date, t.from].filter(Boolean).join("  ·  "), 500, H - 48, { f: DO, color: c.ink, w: 860, big: 34, small: 22 }, true);
  },
  /** 폴라로이드 — 책상 위에 놓은 사진들 */
  async polaroid({ g, H, c, t, n, pic }) {
    g.fillStyle = c.bg; g.fillRect(0, 0, 1000, H); g.fillStyle = c.soft; for (let y = 20; y < H; y += 40) for (let x = (y / 40) % 2 ? 20 : 40; x < 1000; x += 40) { g.beginPath(); g.arc(x, y, 2.4, 0, 7); g.fill(); }
    let top = 62; top += write(g, t.title, 500, top, { f: HAND, weight: 700, color: c.accent, w: 860, big: 74, small: 40 });
    top += write(g, t.name, 500, top - 6, { f: HAND, weight: 700, color: c.ink, w: 880, big: 164, small: 70 }) + 10;
    let low = H - 54; low -= write(g, [t.date, t.from].filter(Boolean).join("  ·  "), 500, low, { f: HAND, weight: 700, color: c.accent, w: 860, big: 36, small: 24 }, true) + 8;
    low -= write(g, t.message, 500, low, { f: HAND, weight: 700, color: c.ink, w: 840, big: 46, small: 30, rows: 3 }, true) + 24;
    const rows = rowsOf(n), rnd = seeded(31), ch = (low - top) / rows.length; let i = 0;
    for (const [r, k] of Array.from(rows.entries())) {
      const cw = 920 / k, s = Math.min(cw * 0.98, (ch * 1.02) / 1.2, 780), card = s * 0.93;
      for (const q of range(k)) {
        const x = 40 + cw * (q + 0.5), y = top + ch * (r + 0.5), b = card * 0.055, w = card - b * 2;
        g.save(); g.translate(x, y); g.rotate((((i % 2 ? 1 : -1) * (2 + rnd() * 3)) * Math.PI) / 180);
        g.shadowColor = "rgba(40,25,10,.35)"; g.shadowBlur = 26 * (g.getTransform().a || 1); g.shadowOffsetY = 10; g.fillStyle = "#fffdf7"; g.fillRect(-card / 2, -card * 0.6, card, card * 1.2); g.shadowColor = "transparent";
        await pic(i, -w / 2, -card * 0.6 + b, w, w * 1.03, { eye: 0.42 });
        g.fillStyle = c.accent; g.globalAlpha = 0.45; g.save(); g.translate(0, -card * 0.6); g.rotate(-0.05); g.fillRect(-card * 0.13, -card * 0.035, card * 0.26, card * 0.07); g.restore(); g.globalAlpha = 1;
        g.restore(); i++;
      }
    }
  },
  /** 컬러 블록 — 사진과 색 칸을 바둑판으로 */
  async grid({ g, H, c, t, n, pic }) {
    g.fillStyle = c.bg; g.fillRect(0, 0, 1000, H);
    const gap = 14, area = H * 0.62, rows = n === 1 ? [1] : rowsOf(n + 1), rh = (area - 40 - gap * (rows.length - 1)) / rows.length; let i = 0;
    for (const [r, k] of Array.from(rows.entries())) {
      const y = 40 + r * (rh + gap), cw = (920 - gap * (k - 1)) / k;
      for (const q of range(k)) {
        const x = 40 + q * (cw + gap);
        if (i < n) await pic(i, x, y, cw, rh, { r: 10 });
        else { g.fillStyle = c.accent; box(g, x, y, cw, rh, 10); g.fill(); write(g, (t.date.match(/\d+/g) ?? ["♥"]).slice(-2).join("."), x + cw / 2, y + rh / 2 - Math.min(cw * 0.3, rh * 0.5) * 0.61, { f: HAN, color: c.bg, w: cw * 0.8, big: Math.min(cw * 0.3, rh * 0.5), small: 20 }); }
        i++;
      }
    }
    let y = area + 34; const left = { align: "left" as const, w: 900 };
    y += write(g, t.title, 46, y, { f: DO, color: c.accent, big: 62, small: 34, ...left });
    y += write(g, t.name, 46, y - 4, { f: HAN, color: c.ink, big: 196, small: 70, ...left }) + 8;
    write(g, t.message, 46, y, { f: BASE, weight: 600, color: c.ink, big: 34, small: 23, rows: 3, ...left });
    write(g, [t.date, t.from].filter(Boolean).join("  ·  "), 46, H - 44, { f: BASE, weight: 700, color: c.accent, big: 29, small: 19, ...left }, true);
  },
  /** 필름 — 까만 바탕에 필름 줄 */
  async film({ g, H, c, t, n, pic }) {
    g.fillStyle = c.bg; g.fillRect(0, 0, 1000, H);
    let low = H - 56; low -= write(g, [t.date, t.from].filter(Boolean).join("   "), 500, low, { f: BASE, weight: 600, color: c.accent, w: 860, big: 28, small: 18 }, true) + 14;
    low -= write(g, t.message, 500, low, { f: HAND, weight: 700, color: c.soft, w: 820, big: 42, small: 28, rows: 3 }, true) + 8;
    low -= write(g, t.name, 500, low, { f: HAND, weight: 700, color: c.ink, w: 880, big: 156, small: 70 }, true) - 4;
    low -= write(g, t.title, 500, low, { f: DO, color: c.accent, w: 860, big: 52, small: 30 }, true) + 30;
    const rows = n === 2 ? [1, 1] : n === 3 ? [1, 1, 1] : rowsOf(n), top = 44, gap = 20, sh = (low - top - gap * (rows.length - 1)) / rows.length, edge = Math.min(46, sh * 0.13); let i = 0;
    for (const [r, k] of Array.from(rows.entries())) {
      const y = top + r * (sh + gap); g.fillStyle = "#26211c"; g.fillRect(0, y, 1000, sh); g.fillStyle = "#f4efe6";
      const hole = edge * 0.46; for (let x = 14; x < 1000; x += hole * 2.1) for (const hy of [y + edge * 0.26, y + sh - edge * 0.72]) { box(g, x, hy, hole * 1.1, hole, hole * 0.25); g.fill(); }
      const fh = sh - edge * 2, cw = (960 - 16 * (k - 1)) / k;
      for (const q of range(k)) { await pic(i, 20 + q * (cw + 16), y + edge, cw, fh, { r: 5 }); g.font = font(BASE, edge * 0.42, 700); i++; }
    }
  },
};

export const THEMES: { id: ThemeId; name: string; about: string; colors: Colors[] }[] = [
  { id: "cinema", name: "영화 포스터", about: "사진 한 장을 크게, 주인공처럼", colors: [{ name: "밤", bg: "#0d1020", ink: "#ffffff", accent: "#f2c14e", soft: "#c5cad8" }, { name: "와인", bg: "#2a0a14", ink: "#fff6ee", accent: "#ff9d7a", soft: "#e2bfc0" }, { name: "숲", bg: "#0c1f1a", ink: "#f6fff8", accent: "#9be3b1", soft: "#b9d2c6" }] },
  { id: "magazine", name: "매거진", about: "잡지 표지처럼 세련되게", colors: [{ name: "블랙", bg: "#14130f", ink: "#ffffff", accent: "#ffffff", soft: "#dddddd" }, { name: "레드", bg: "#1c0b0b", ink: "#ffffff", accent: "#ff5147", soft: "#eeeeee" }, { name: "옐로", bg: "#17150a", ink: "#ffffff", accent: "#ffe14d", soft: "#eeeeee" }] },
  { id: "party", name: "파티", about: "색종이와 가랜드로 신나게", colors: [{ name: "하늘", bg: "#8fd6ff", ink: "#1b2a5c", accent: "#ff5b7f", soft: "#ffd84a" }, { name: "노랑", bg: "#ffd23f", ink: "#3a2352", accent: "#f0466e", soft: "#5ec8f2" }, { name: "분홍", bg: "#ffb3cd", ink: "#5a1a45", accent: "#7a5cff", soft: "#fff08a" }] },
  { id: "polaroid", name: "폴라로이드", about: "손글씨와 사진 여러 장", colors: [{ name: "크림", bg: "#f3e7d3", ink: "#4a3a2c", accent: "#d0603c", soft: "#e2d0b4" }, { name: "민트", bg: "#d5ebe1", ink: "#22463b", accent: "#2f8f6f", soft: "#bcdacd" }, { name: "라벤더", bg: "#e4def5", ink: "#3b2f63", accent: "#7a5cc9", soft: "#cfc6ea" }] },
  { id: "grid", name: "컬러 블록", about: "사진이 많을 때 깔끔하게", colors: [{ name: "오렌지", bg: "#fff4e6", ink: "#20180f", accent: "#ff6a2b", soft: "#ffd9b8" }, { name: "블루", bg: "#eef4ff", ink: "#101d42", accent: "#2f63ff", soft: "#c9d9ff" }, { name: "다크", bg: "#17181c", ink: "#ffffff", accent: "#c6ff4a", soft: "#444444" }] },
  { id: "film", name: "필름", about: "필름 사진을 늘어놓은 느낌", colors: [{ name: "블랙", bg: "#100e0c", ink: "#fbf3e4", accent: "#ff9a3c", soft: "#d8cbb6" }, { name: "크림", bg: "#efe6d4", ink: "#2b2119", accent: "#c4491d", soft: "#5a4a3b" }, { name: "네이비", bg: "#101a2e", ink: "#f3f6ff", accent: "#7fd0ff", soft: "#c0cde4" }] },
];

/** 사진 수와 모양에 어울리는 순서. 앞의 두 개가 추천 */
export function recommend(pics: { ratio: number; face?: Pic["face"] }[]): ThemeId[] {
  const n = pics.length, tall = (pics[0]?.ratio ?? 1) < 1, face = pics[0]?.face, close = !!face && face.h > 0.12; // 첫 사진에 얼굴이 크게 나왔나
  if (n >= 6) return ["grid", "film", "polaroid", "cinema", "magazine", "party"];
  if (n >= 3) return ["polaroid", "grid", "film", "party", "cinema", "magazine"];
  if (n === 2) return tall ? ["cinema", "polaroid", "magazine", "party", "grid", "film"] : ["polaroid", "film", "grid", "party", "cinema", "magazine"];
  return !tall ? ["party", "polaroid", "grid", "film", "cinema", "magazine"] : close ? ["party", "cinema", "magazine", "polaroid", "grid", "film"] : ["cinema", "magazine", "polaroid", "party", "grid", "film"];
}

export async function drawPoster(o: { theme: ThemeId; color: number; w: number; h: number; pics: Pic[]; text: PosterText }): Promise<HTMLCanvasElement> {
  const cv = document.createElement("canvas"); cv.width = o.w; cv.height = o.h;
  const g = cv.getContext("2d");
  if (!g) throw new Error("이 기기에서는 포스터를 그릴 수 없어요.");
  const k = o.w / 1000, theme = THEMES.find((t) => t.id === o.theme)!;
  g.scale(k, k); g.imageSmoothingQuality = "high";
  await DRAW[o.theme]({
    g, H: o.h / k, c: theme.colors[o.color] ?? theme.colors[0], t: o.text, n: o.pics.length,
    async pic(i, x, y, w, h, { r = 0, eye = 0.4 } = {}) {
      const p = o.pics[i]; if (!p) return;
      const b = await p.get(), s = Math.max(w / b.width, h / b.height), sw = w / s, sh = h / s;
      // 얼굴이 있으면 얼굴을 기준으로, 없으면 세로 사진은 조금 위쪽을 살린다
      const fx = p.face ? p.face.x : 0.5, fy = p.face ? p.face.y : 0.42, at = p.face ? eye : 0.42;
      const sx = Math.min(b.width - sw, Math.max(0, fx * b.width - sw / 2)), sy = Math.min(b.height - sh, Math.max(0, fy * b.height - sh * at));
      g.save(); box(g, x, y, w, h, r); g.clip(); g.drawImage(b, sx, sy, sw, sh, x, y, w, h); g.restore();
      p.done?.(b);
    },
  });
  return cv;
}
