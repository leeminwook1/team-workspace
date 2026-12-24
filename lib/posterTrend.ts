import { BASE, box, FAT, fit, font, GUGI, HAND, range, rowsOf, SCRIPT, seeded, write, type Colors, type Draw } from "./posterKit";

// 생일 포스터 — 요즘 느낌 테마 (네컷·피드·음악·단톡방·Y2K·스티커·하트·티켓). 자리 기준은 lib/poster.ts와 같다 (폭 1000).
// 그림말(이모지)은 기기마다 달라 보여서 쓰지 않고 모두 직접 그린다. 특정 서비스의 이름·로고는 넣지 않는다.
export type TrendId = "fourcut" | "feed" | "music" | "chat" | "y2k" | "sticker" | "heart" | "ticket";
type G = CanvasRenderingContext2D;

const at = (g: G, x: number, y: number, deg: number, fn: () => void) => { g.save(); g.translate(x, y); g.rotate((deg * Math.PI) / 180); fn(); g.restore(); };
const heartPath = (g: G, x: number, y: number, s: number) => { g.beginPath(); g.moveTo(x, y + s * 0.92); g.bezierCurveTo(x - s * 0.42, y + s * 0.62, x - s * 1.06, y + s * 0.2, x - s, y - s * 0.32); g.bezierCurveTo(x - s * 0.94, y - s * 0.86, x - s * 0.3, y - s * 1.0, x, y - s * 0.46); g.bezierCurveTo(x + s * 0.3, y - s * 1.0, x + s * 0.94, y - s * 0.86, x + s, y - s * 0.32); g.bezierCurveTo(x + s * 1.06, y + s * 0.2, x + s * 0.42, y + s * 0.62, x, y + s * 0.92); g.closePath(); };
const heart = (g: G, x: number, y: number, s: number, color: string) => { heartPath(g, x, y, s); g.fillStyle = color; g.fill(); };
const spark = (g: G, x: number, y: number, s: number, color: string) => { g.beginPath(); for (const i of range(4)) { const a = (i * Math.PI) / 2, b = a + Math.PI / 2; if (!i) g.moveTo(x + Math.cos(a) * s, y + Math.sin(a) * s); g.quadraticCurveTo(x, y, x + Math.cos(b) * s, y + Math.sin(b) * s); } g.closePath(); g.fillStyle = color; g.fill(); };
const star = (g: G, x: number, y: number, s: number) => { g.beginPath(); for (const i of range(10)) { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? s * 0.5 : s; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } g.closePath(); };
const smile = (g: G, x: number, y: number, s: number, color: string, ink: string) => { g.fillStyle = color; g.beginPath(); g.arc(x, y, s, 0, 7); g.fill(); g.fillStyle = ink; for (const d of [-1, 1]) { g.beginPath(); g.ellipse(x + d * s * 0.32, y - s * 0.22, s * 0.1, s * 0.18, 0, 0, 7); g.fill(); } g.strokeStyle = ink; g.lineWidth = s * 0.11; g.lineCap = "round"; g.beginPath(); g.arc(x, y + s * 0.05, s * 0.55, 0.35, Math.PI - 0.35); g.stroke(); g.lineCap = "butt"; };
const flower = (g: G, x: number, y: number, s: number, color: string, mid: string) => { g.fillStyle = color; for (const i of range(5)) { const a = (i * Math.PI * 2) / 5 - 0.3; g.beginPath(); g.arc(x + Math.cos(a) * s * 0.55, y + Math.sin(a) * s * 0.55, s * 0.46, 0, 7); g.fill(); } g.fillStyle = mid; g.beginPath(); g.arc(x, y, s * 0.36, 0, 7); g.fill(); };
/** 리본 */
const bow = (g: G, x: number, y: number, s: number, color: string, line: string) => {
  g.fillStyle = color; g.strokeStyle = line; g.lineWidth = Math.max(2, s * 0.045); g.lineJoin = "round";
  for (const d of [-1, 1]) {
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + d * s * 0.2, y + s * 0.6, x + d * s * 0.62, y + s * 1.05); g.lineTo(x + d * s * 0.36, y + s * 1.02); g.lineTo(x + d * s * 0.26, y + s * 1.2); g.quadraticCurveTo(x + d * s * 0.02, y + s * 0.6, x, y); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(x, y); g.bezierCurveTo(x + d * s * 0.4, y - s * 0.75, x + d * s * 1.15, y - s * 0.7, x + d * s, y); g.bezierCurveTo(x + d * s * 1.1, y + s * 0.55, x + d * s * 0.4, y + s * 0.4, x, y); g.fill(); g.stroke();
  }
  box(g, x - s * 0.17, y - s * 0.2, s * 0.34, s * 0.4, s * 0.12); g.fill(); g.stroke();
};
const shade = (g: G, blur: number, y: number, color: string) => { g.shadowColor = color; g.shadowBlur = blur * (g.getTransform().a || 1); g.shadowOffsetY = y * (g.getTransform().a || 1); };
const flat = (g: G) => { g.shadowColor = "transparent"; g.shadowBlur = 0; g.shadowOffsetY = 0; };
const slope = (g: G, H: number, ...cs: string[]) => { const l = g.createLinearGradient(0, 0, 700, H); cs.forEach((c, i) => l.addColorStop(i / (cs.length - 1), c)); return l; };
const join = (...s: string[]) => s.filter(Boolean).join("  ·  ");
/** 날짜 글에서 월·일만 ("1월 5일" → ["1","5"]) */
const md = (date: string) => (date.match(/\d+/g) ?? []).slice(-2);

export const TREND: Record<TrendId, (d: Draw) => Promise<void>> = {
  /** 네컷 사진 — 사진이 모자라면 조금씩 다르게 잘라 채운다 */
  async fourcut({ g, H, c, t, n, pic }) {
    g.fillStyle = c.bg; g.fillRect(0, 0, 1000, H);
    let low = H - 50;
    low -= write(g, join(t.date, t.from), 500, low, { f: BASE, weight: 600, color: c.accent, w: 860, big: 30, small: 20 }, true) + 6;
    low -= write(g, t.message, 500, low, { f: HAND, weight: 700, color: c.ink, w: 840, big: 44, small: 28, rows: 3 }, true) + 4;
    low -= write(g, t.name, 500, low, { f: FAT, color: c.ink, w: 860, big: 128, small: 56 }, true);
    low -= write(g, t.title, 500, low, { f: FAT, color: c.accent, w: 800, big: 46, small: 28 }, true) + 26;
    const top = 48, gap = 22, w = (904 - gap) / 2, h = (low - top - gap) / 2, zoom = [1, 1.32, 1.18, 1.5];
    for (const i of range(4)) await pic(i % n, 48 + (i % 2) * (w + gap), top + (i >> 1) * (h + gap), w, h, { r: 6, eye: 0.42, zoom: i < n ? 1 : zoom[i] });
    // 사진 위 낙서
    const x1 = 48 + w, y1 = top + h;
    at(g, x1 - 66, top + 66, 14, () => heart(g, 0, 0, 38, c.soft)); at(g, x1 - 128, top + 108, -10, () => heart(g, 0, 0, 18, c.soft));
    spark(g, x1 + gap + 60, y1 - 64, 44, "#ffffff"); spark(g, x1 + gap + 116, y1 - 112, 22, "#ffffff");
    at(g, 48 + 116, low - 52, -8, () => write(g, "HBD!", 0, -44, { f: FAT, color: "#ffffff", w: 220, big: 72, small: 40, stroke: c.accent, strokeW: 12 }));
    at(g, 952 - 72, low - 70, 10, () => smile(g, 0, 0, 46, c.soft, "#2a2230"));
  },
  /** SNS 게시물 */
  async feed({ g, H, c, t, n, pic }) {
    g.fillStyle = slope(g, H, c.bg, c.soft); g.fillRect(0, 0, 1000, H);
    const ink = "#17181c", dim = "#7b8088", k = Math.min(5, n - 1), ring = (x: number, y: number, r: number) => { const l = g.createLinearGradient(x - r, y + r, x + r, y - r); l.addColorStop(0, "#ffb347"); l.addColorStop(0.5, c.accent); l.addColorStop(1, "#8a5bff"); g.strokeStyle = l; g.lineWidth = r * 0.13; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); };
    let top = 46; top += write(g, t.title, 500, top, { f: FAT, color: c.ink, w: 880, big: 78, small: 32 }) + 16;
    const y0 = top, y1 = H - 50, X = 56, W = 888;
    shade(g, 40, 14, "rgba(30,20,60,.25)"); g.fillStyle = "#ffffff"; box(g, X, y0, W, y1 - y0, 34); g.fill(); flat(g);
    let y = y0 + 26;
    if (k) { // 위쪽 스토리
      const r = 58, step = Math.min(168, (W - 60) / k); for (const i of range(k)) { const x = X + 36 + r + 8 + i * step; ring(x, y + r + 6, r + 6); await pic(i + 1, x - r + 5, y + 11, (r - 5) * 2, (r - 5) * 2, { r, eye: 0.45 }); } y += r * 2 + 30;
      g.fillStyle = "#eceef1"; g.fillRect(X, y, W, 2); y += 20;
    }
    ring(X + 76, y + 42, 42); await pic(0, X + 40, y + 6, 72, 72, { r: 36, eye: 0.48 });
    write(g, t.name, X + 136, y + 2, { f: BASE, weight: 800, color: ink, w: 560, big: 34, small: 22, align: "left" });
    write(g, t.date || "오늘", X + 136, y + 45, { f: BASE, weight: 500, color: dim, w: 560, big: 25, small: 18, align: "left" });
    g.fillStyle = ink; for (const i of range(3)) { g.beginPath(); g.arc(X + W - 62 + i * 14, y + 42, 4.5, 0, 7); g.fill(); }
    y += 102;
    // 아래 글 자리를 먼저 잡고 남는 곳을 사진으로
    const cap = t.message.trim() ? fit(g, t.message, BASE, 500, W - 72, 34, 24, 3) : { h: 0 }, foot = 70 + 58 + cap.h + 12 + 46 + (t.from ? 48 : 0) + 26, ph = y1 - foot - y;
    await pic(0, X, y, W, ph, { eye: 0.4 });
    if (n > 1) { g.fillStyle = "rgba(20,20,24,.6)"; box(g, X + W - 116, y + 22, 92, 46, 23); g.fill(); write(g, `1/${n}`, X + W - 70, y + 27, { f: BASE, weight: 600, color: "#ffffff", w: 90, big: 26, small: 20 }); }
    y += ph + 14;
    const iy = y + 28; heart(g, X + 60, iy, 25, "#ff3b57"); g.strokeStyle = ink; g.lineWidth = 5; g.lineJoin = "round";
    g.beginPath(); g.arc(X + 138, iy, 23, 0.9, Math.PI * 2 + 0.45); g.lineTo(X + 162, iy + 23); g.closePath(); g.stroke();
    g.beginPath(); g.moveTo(X + 190, iy - 20); g.lineTo(X + 240, iy - 20); g.lineTo(X + 212, iy + 25); g.lineTo(X + 206, iy + 1); g.closePath(); g.moveTo(X + 206, iy + 1); g.lineTo(X + 240, iy - 20); g.stroke();
    g.beginPath(); g.moveTo(X + W - 78, iy - 24); g.lineTo(X + W - 42, iy - 24); g.lineTo(X + W - 42, iy + 25); g.lineTo(X + W - 60, iy + 8); g.lineTo(X + W - 78, iy + 25); g.closePath(); g.stroke();
    if (n > 1) range(Math.min(5, n)).forEach((i) => { g.fillStyle = i ? "#d4d8de" : c.accent; g.beginPath(); g.arc(500 + (i - (Math.min(5, n) - 1) / 2) * 22, iy, 6.5, 0, 7); g.fill(); });
    y += 66; const L = { f: BASE, align: "left" as const, w: W - 72 }, likes = md(t.date).map((x) => x.padStart(2, "0")).join("").replace(/^0/, "").replace(/\B(?=\d{3}$)/, ",") || "1,004";
    write(g, `좋아요 ${likes}개`, X + 36, y, { ...L, weight: 800, color: ink, big: 32, small: 22 }); y += 52;
    y += write(g, t.message, X + 36, y, { ...L, weight: 500, color: ink, big: 34, small: 24, rows: 3 }) + 8;
    write(g, `#생일축하해  #HBD  #오늘의주인공`, X + 36, y, { ...L, weight: 600, color: c.accent, big: 30, small: 20 }); y += 50;
    if (t.from) write(g, `${t.from} 님이 좋아합니다`, X + 36, y, { ...L, weight: 500, color: dim, big: 27, small: 19 });
  },
  /** 음악 재생 화면 */
  async music({ g, H, c, t, n, pic, haze }) {
    await haze(0); g.fillStyle = c.bg + "a6"; g.fillRect(0, 0, 1000, H);
    const X = 90, W = 820;
    write(g, "NOW PLAYING", 500, 50, { f: BASE, weight: 700, color: c.soft, w: 600, big: 25, small: 18 }); write(g, "HAPPY BIRTHDAY PLAYLIST", 500, 84, { f: BASE, weight: 800, color: c.ink, w: 700, big: 30, small: 20 });
    // 아래부터 채운다
    let low = H - 52;
    const k = Math.min(4, n - 1);
    if (k) { const s = 108, gap = 18; for (const i of range(k)) await pic(i + 1, X + i * (s + gap), low - s, s, s, { r: 14, eye: 0.45 }); const lx = X + k * (s + gap) + 4; if (k < 4) { write(g, "다음 곡", lx, low - s + 14, { f: BASE, weight: 600, color: c.soft, w: 910 - lx, big: 24, small: 18, align: "left" }); write(g, t.from || "우리 모두", lx, low - s + 48, { f: BASE, weight: 800, color: c.ink, w: 910 - lx, big: 32, small: 18, align: "left" }); } low -= s + 30; }
    if (t.message.trim()) { const m = fit(g, t.message, BASE, 800, W - 72, 42, 26, 3), h = m.h + 92; g.fillStyle = c.accent; box(g, X, low - h, W, h, 26); g.fill(); write(g, "가사", X + 36, low - h + 22, { f: BASE, weight: 700, color: c.bg, w: 200, big: 25, small: 18, align: "left" }); write(g, t.message, X + 36, low - h + 62, { f: BASE, weight: 800, color: c.bg, w: W - 72, big: 42, small: 26, rows: 3, align: "left" }); low -= h + 34; }
    const cy = low - 52; g.fillStyle = c.ink; g.beginPath(); g.arc(500, cy, 52, 0, 7); g.fill(); g.fillStyle = c.bg; g.fillRect(480, cy - 21, 13, 42); g.fillRect(507, cy - 21, 13, 42);
    for (const d of [-1, 1]) { g.fillStyle = c.ink; const x = 500 + d * 158; g.beginPath(); g.moveTo(x + d * 20, cy); g.lineTo(x - d * 18, cy - 25); g.lineTo(x - d * 18, cy + 25); g.closePath(); g.fill(); g.fillRect(d > 0 ? x + 20 : x - 27, cy - 25, 7, 50); }
    g.strokeStyle = c.soft; g.lineWidth = 5; g.lineCap = "round"; for (const d of [-1, 1]) { const x = 500 + d * 330; g.beginPath(); g.moveTo(x - 22, cy - 13); g.lineTo(x + 22, cy - 13); g.moveTo(x - 22, cy + 13); g.lineTo(x + 22, cy + 13); g.stroke(); } g.lineCap = "butt";
    low = cy - 52 - 30;
    const [m, d] = md(t.date), time = m && d ? `${m}:${d.padStart(2, "0")}` : "3:65"; write(g, time, X, low - 30, { f: BASE, weight: 600, color: c.soft, w: 200, big: 24, small: 18, align: "left" }); write(g, "12:31", X + W, low - 30, { f: BASE, weight: 600, color: c.soft, w: 200, big: 24, small: 18, align: "right" });
    const by = low - 48, p = m && d ? Math.min(0.96, Math.max(0.04, (+m - 1 + +d / 31) / 12)) : 0.4; g.fillStyle = "rgba(255,255,255,.28)"; box(g, X, by, W, 8, 4); g.fill(); g.fillStyle = c.accent; box(g, X, by, W * p, 8, 4); g.fill(); g.beginPath(); g.arc(X + W * p, by + 4, 13, 0, 7); g.fill();
    low = by - 26;
    low -= write(g, t.title, X, low, { f: BASE, weight: 600, color: c.soft, w: W - 90, big: 36, small: 24, align: "left" }, true) + 2;
    const nh = write(g, t.name, X, low, { f: BASE, weight: 900, color: c.ink, w: W - 90, big: 88, small: 46, align: "left" }, true); heart(g, X + W - 32, low - nh * 0.5, 30, c.accent); low -= nh + 26;
    const top = 148, S = Math.min(W, low - top); shade(g, 50, 20, "rgba(0,0,0,.45)"); g.fillStyle = c.bg; box(g, X, top, W, low - top, 26); g.fill(); flat(g);
    await pic(0, X, top, W, Math.max(S, low - top), { r: 26, eye: 0.42 });
  },
  /** 단톡방 */
  async chat({ g, H, c, t, n, pic }) {
    g.fillStyle = c.bg; g.fillRect(0, 0, 1000, H);
    g.fillStyle = c.soft; g.fillRect(0, 0, 1000, 128); g.strokeStyle = c.ink; g.lineWidth = 6; g.lineCap = "round"; g.lineJoin = "round"; g.beginPath(); g.moveTo(62, 44); g.lineTo(42, 64); g.lineTo(62, 84); g.stroke(); for (const i of range(3)) { g.beginPath(); g.moveTo(918, 46 + i * 18); g.lineTo(956, 46 + i * 18); g.stroke(); } g.lineCap = "butt";
    write(g, `${t.name} 생일파티방`, 500, 38, { f: BASE, weight: 800, color: c.ink, w: 740, big: 40, small: 24 });
    const bubble = (x: number, y: number, w: number, h: number, me: boolean) => { g.fillStyle = me ? c.accent : "#ffffff"; box(g, x, y, w, h, 28); g.fill(); g.beginPath(); if (me) { g.moveTo(x + w - 22, y + 20); g.lineTo(x + w + 17, y + 14); g.lineTo(x + w - 4, y + 48); } else { g.moveTo(x + 22, y + 20); g.lineTo(x - 17, y + 14); g.lineTo(x + 4, y + 48); } g.closePath(); g.fill(); };
    const dark = "#1d1c22", who = t.from || "친구들"; let y = 158;
    if (t.date) { const m = fit(g, t.date, BASE, 600, 500, 26, 18, 1); g.font = font(BASE, m.size, 600); const w = g.measureText(t.date).width + 56; g.fillStyle = "rgba(0,0,0,.16)"; box(g, 500 - w / 2, y, w, 48, 24); g.fill(); write(g, t.date, 500, y + 8, { f: BASE, weight: 600, color: "#ffffff", w: 500, big: 26, small: 18 }); y += 72; }
    const face = (fy: number, i: number) => { g.save(); box(g, 40, fy, 92, 92, 34); g.clip(); g.fillStyle = [c.soft, "#ffffff"][i % 2]; g.fillRect(40, fy, 92, 92); g.restore(); smile(g, 86, fy + 46, 32, i % 2 ? c.accent : "#ffffff", dark); };
    const say = (text: string, me: boolean, big: number, f = BASE, rows = 3) => { if (!text.trim()) return; const mw = me ? 720 : 700, m = fit(g, text, f, 700, mw, big, 26, rows); g.font = font(f, m.size, 700); const w = Math.max(...m.lines.map((l) => g.measureText(l).width)) + 64, h = m.h + 40, x = me ? 948 - w : 158; bubble(x, y, w, h, me); write(g, text, x + 32, y + 20, { f, weight: 700, color: me ? c.ink === "#ffffff" ? dark : c.ink : dark, w: mw, big, small: 26, rows, align: "left" }); y += h + 18; };
    face(y, 0); write(g, who, 158, y, { f: BASE, weight: 600, color: c.ink, w: 600, big: 27, small: 19, align: "left" }); y += 40; say(t.title, false, 60, FAT, 2);
    // 답장과 축하 글 자리를 남기고 사진을 넣는다
    const msg = t.message.trim() ? fit(g, t.message, BASE, 700, 700, 42, 26, 3).h + 40 + 18 + 46 : 0, foot = 118 + 24 + 100 + msg, room = H - y - foot - 8;
    const k = n, rows = k <= 1 ? [1] : k === 2 ? [2] : rowsOf(k), W = 720, gap = 8, rh = (room - gap * (rows.length - 1)) / rows.length; let i = 0; g.save(); box(g, 158, y, W, room, 28); g.clip();
    for (const [r, q] of Array.from(rows.entries())) { const cw = (W - gap * (q - 1)) / q; for (const s of range(q)) await pic(i++, 158 + s * (cw + gap), y + r * (rh + gap), cw, rh, { eye: 0.42 }); } g.restore();
    write(g, "1", 892, y + room - 44, { f: BASE, weight: 700, color: c.ink, w: 60, big: 26, small: 20, align: "left" }); y += room + 20;
    say("헉 다들 고마워!!", true, 46, BASE, 1);
    if (msg) { face(y, 1); write(g, who, 158, y, { f: BASE, weight: 600, color: c.ink, w: 600, big: 27, small: 19, align: "left" }); y += 40; say(t.message, false, 42); }
    g.fillStyle = "#ffffff"; g.fillRect(0, H - 108, 1000, 108); g.fillStyle = "#f0f1f4"; box(g, 100, H - 84, 760, 62, 31); g.fill(); write(g, "생일 축하 메시지 보내기", 134, H - 71, { f: BASE, weight: 500, color: "#8d929b", w: 660, big: 28, small: 20, align: "left" }); g.strokeStyle = "#8d929b"; g.lineWidth = 5; g.beginPath(); g.moveTo(38, H - 53); g.lineTo(70, H - 53); g.moveTo(54, H - 69); g.lineTo(54, H - 37); g.stroke(); g.fillStyle = c.accent; g.beginPath(); g.arc(920, H - 53, 32, 0, 7); g.fill(); heart(g, 920, H - 53, 16, dark);
  },
  /** Y2K — 옛날 컴퓨터 창 */
  async y2k({ g, H, c, t, n, pic }) {
    g.fillStyle = slope(g, H, c.bg, c.soft, c.bg); g.fillRect(0, 0, 1000, H); g.strokeStyle = "rgba(255,255,255,.42)"; g.lineWidth = 2; g.beginPath(); for (let x = 0; x <= 1000; x += 62.5) { g.moveTo(x, 0); g.lineTo(x, H); } for (let y = 0; y <= H; y += 62.5) { g.moveTo(0, y); g.lineTo(1000, y); } g.stroke();
    const bar = 50, win = async (x: number, y: number, w: number, h: number, name: string, body: () => Promise<void> | void) => {
      g.fillStyle = "rgba(40,20,80,.28)"; g.fillRect(x + 12, y + 12, w, h); g.fillStyle = "#e9e6f2"; g.fillRect(x, y, w, h); g.strokeStyle = c.ink; g.lineWidth = 4; g.strokeRect(x, y, w, h);
      const l = g.createLinearGradient(x, 0, x + w, 0); l.addColorStop(0, c.accent); l.addColorStop(1, c.soft); g.fillStyle = l; g.fillRect(x + 6, y + 6, w - 12, bar - 8);
      write(g, name, x + 20, y + 11, { f: GUGI, color: "#ffffff", w: w - 160, big: 26, small: 15, align: "left", stroke: c.ink, strokeW: 4 });
      range(w > 240 ? 3 : 1).forEach((i) => { const s = 29, bx = x + w - 14 - s - i * (s + 5), b = y + 12; g.fillStyle = "#f4f2fa"; g.fillRect(bx, b, s, s); g.strokeStyle = c.ink; g.lineWidth = 3; g.strokeRect(bx, b, s, s); g.beginPath(); if (i === 0) { g.moveTo(bx + 8, b + 8); g.lineTo(bx + s - 8, b + s - 8); g.moveTo(bx + s - 8, b + 8); g.lineTo(bx + 8, b + s - 8); } else if (i === 1) g.rect(bx + 8, b + 8, s - 16, s - 16); else { g.moveTo(bx + 7, b + s - 9); g.lineTo(bx + s - 7, b + s - 9); } g.stroke(); });
      await body();
    };
    let top = 40; top += write(g, "HAPPY BIRTHDAY", 500, top, { f: GUGI, color: "#ffffff", w: 780, big: 96, small: 50, stroke: c.accent, strokeW: 14 }) + 18;
    const msg = fit(g, t.message || " ", BASE, 700, 640, 38, 25, 3), dh = bar + 28 + 62 + (t.message.trim() ? msg.h : 0) + 104, dy = H - 52 - dh - 38;
    const k = Math.min(3, n - 1), mw = k ? 690 : 880, mh = dy - top - 20;
    await win(48, top, mw, mh, "birthday_photo.jpg", () => pic(0, 58, top + bar + 4, mw - 20, mh - bar - 14, { eye: 0.4 }));
    if (k) { const h = Math.min(330, (mh - 40) / k - 18); for (const i of range(k)) { const y = top + 36 + i * (h + 24), x = i % 2 ? 690 : 706; await win(x, y, 252, h, `img_0${i + 2}`, () => pic(i + 1, x + 9, y + bar + 3, 234, h - bar - 12, { eye: 0.44 })); } }
    // 이름 — 큰 창 아래쪽에 겹쳐서
    write(g, t.name, 72, dy - 40, { f: FAT, color: "#ffffff", w: (k ? 620 : 830), big: 150, small: 60, align: "left", stroke: c.ink, strokeW: 20 }, true);
    await win(110, dy, 780, dh, "message.exe", () => {
      g.fillStyle = "#ffd84a"; g.beginPath(); g.arc(188, dy + bar + 62, 40, 0, 7); g.fill(); smile(g, 188, dy + bar + 62, 40, "#ffd84a", c.ink);
      let y = dy + bar + 26; write(g, t.title || "HBD!", 252, y, { f: FAT, color: c.ink, w: 600, big: 48, small: 23, align: "left" }); y += 66;
      if (t.message.trim()) y += write(g, t.message, 252, y, { f: BASE, weight: 700, color: c.ink, w: 600, big: 36, small: 24, rows: 3, align: "left" });
      const by = dy + dh - 78; ["축하하기", "선물 주기"].forEach((s, i) => { const x = 320 + i * 190; g.fillStyle = i ? "#f4f2fa" : c.accent; g.fillRect(x, by, 172, 54); g.strokeStyle = c.ink; g.lineWidth = 4; g.strokeRect(x, by, 172, 54); write(g, s, x + 86, by + 11, { f: BASE, weight: 800, color: i ? c.ink : "#ffffff", w: 150, big: 27, small: 20 }); });
    });
    write(g, join(t.date, t.from), 500, H - 30, { f: BASE, weight: 800, color: c.ink, w: 860, big: 29, small: 20 }, true);
    for (const [x, y, s] of [[60, 60, 34], [944, 118, 46], [950, dy + 40, 40], [58, dy + dh * 0.5, 44], [92, dy + dh * 0.5 - 60, 20]]) spark(g, x, y, s, "#ffffff");
  },
  /** 스티커 다꾸 */
  async sticker({ g, H, c, t, n, pic }) {
    g.fillStyle = c.bg; g.fillRect(0, 0, 1000, H); g.fillStyle = c.soft; const s0 = 1000 / 14; for (let y = 0; y * s0 < H; y++) for (let x = y % 2; x < 14; x += 2) g.fillRect(x * s0, y * s0, s0, s0);
    let top = 56; top += write(g, t.title, 500, top, { f: FAT, color: c.accent, w: 840, big: 72, small: 28, stroke: "#ffffff", strokeW: 20 }) - 6;
    top += write(g, t.name, 500, top, { f: FAT, color: c.ink, w: 860, big: 168, small: 70, stroke: "#ffffff", strokeW: 34 }) + 4;
    // 아래 메모지
    const m = fit(g, t.message || " ", HAND, 700, 720, 50, 30, 4), sign = join(t.date, t.from), memo = !!(t.message.trim() || sign), mh = memo ? (t.message.trim() ? m.h : 0) + (sign ? 96 : 60) : 0, my = H - 54 - mh;
    const rows = rowsOf(n), ch = (my - top - 6) / rows.length, rnd = seeded(53); let i = 0;
    for (const [r, k] of Array.from(rows.entries())) {
      const cw = 940 / k; for (const q of range(k)) {
        const w = Math.min(cw * 0.97, 760), h = Math.min(ch * 0.95, w * 1.15), x = 30 + cw * (q + 0.5), y = top + ch * (r + 0.5), b = Math.min(w, h) * 0.045 + 5;
        await new Promise<void>((ok, no) => { g.save(); g.translate(x, y); g.rotate((((i % 2 ? 1 : -1) * (1.5 + rnd() * 3.5)) * Math.PI) / 180); shade(g, 18, 7, "rgba(30,20,50,.32)"); g.fillStyle = "#ffffff"; box(g, -w / 2, -h / 2, w, h, 40); g.fill(); flat(g); pic(i, -w / 2 + b, -h / 2 + b, w - b * 2, h - b * 2, { r: 40 - b * 0.6, eye: 0.42 }).then(() => { g.restore(); ok(); }, no); });
        i++;
      }
    }
    if (memo) at(g, 500, my + mh / 2, -1.5, () => { shade(g, 16, 6, "rgba(30,20,50,.25)"); g.fillStyle = "#fffef4"; g.fillRect(-410, -mh / 2, 820, mh); flat(g); g.fillStyle = c.accent; g.globalAlpha = 0.6; g.fillRect(-90, -mh / 2 - 20, 180, 42); g.globalAlpha = 1; let y = -mh / 2 + 32; y += write(g, t.message, 0, y, { f: HAND, weight: 700, color: "#33293d", w: 720, big: 50, small: 30, rows: 4 }); write(g, sign, 0, y + 4, { f: HAND, weight: 700, color: c.accent, w: 720, big: 36, small: 24 }); });
    // 흰 테두리 스티커들
    const stick = (x: number, y: number, deg: number, s: number, kind: number) => at(g, x, y, deg, () => { shade(g, 8, 3, "rgba(30,20,50,.3)"); if (kind === 0) { heart(g, 0, 0, s * 1.24, "#ffffff"); flat(g); heart(g, 0, 0, s, c.accent); g.fillStyle = "rgba(255,255,255,.75)"; g.beginPath(); g.ellipse(-s * 0.5, -s * 0.38, s * 0.12, s * 0.22, 0.6, 0, 7); g.fill(); } else if (kind === 1) { g.fillStyle = "#ffffff"; g.beginPath(); g.arc(0, 0, s * 1.18, 0, 7); g.fill(); flat(g); smile(g, 0, 0, s, "#ffd84a", "#33293d"); } else if (kind === 2) { g.lineJoin = "round"; star(g, 0, 0, s); g.strokeStyle = "#ffffff"; g.lineWidth = s * 0.42; g.stroke(); flat(g); g.fillStyle = "#ffc93c"; g.fill(); } else { flower(g, 0, 0, s * 1.24, "#ffffff", "#ffffff"); flat(g); flower(g, 0, 0, s, c.ink, "#ffd84a"); } });
    stick(84, top + 24, -14, 48, 0); stick(918, top + 6, 12, 50, 1); stick(926, my - 26, 14, 50, 2); stick(76, my - 14, -10, 52, 3); stick(70, 74, -12, 36, 2); stick(934, 84, 10, 34, 0);
  },
  /** 하트 리본 — 생일카페 느낌 */
  async heart({ g, H, c, t, n, pic }) {
    g.fillStyle = slope(g, H, c.bg, "#ffffff", c.soft); g.fillRect(0, 0, 1000, H);
    const rnd = seeded(19); for (const i of range(90)) { const x = rnd() * 1000, y = rnd() * H, s = 7 + rnd() * 15; if (x > 90 && x < 910) continue; g.globalAlpha = 0.5; if (i % 2) heart(g, x, y, s, c.accent); else spark(g, x, y, s * 1.4, "#ffffff"); g.globalAlpha = 1; }
    g.strokeStyle = c.accent; g.lineWidth = 4; box(g, 34, 34, 932, H - 68, 42); g.stroke(); g.lineWidth = 2; box(g, 46, 46, 908, H - 92, 34); g.stroke();
    let top = 78; top += write(g, "Happy Birthday", 500, top, { f: SCRIPT, color: c.accent, w: 640, big: 104, small: 60 }) + 6;
    let low = H - 82;
    low -= write(g, join(t.date, t.from), 500, low, { f: BASE, weight: 700, color: c.accent, w: 800, big: 31, small: 20 }, true) + 8;
    low -= write(g, t.message, 500, low, { f: BASE, weight: 600, color: c.ink, w: 780, big: 36, small: 24, rows: 3 }, true) + 14;
    low -= write(g, t.title, 500, low, { f: FAT, color: c.accent, w: 780, big: 48, small: 28 }, true);
    low -= write(g, t.name, 500, low, { f: FAT, color: c.ink, w: 820, big: 140, small: 60 }, true) + 6;
    const k = Math.min(4, n - 1);
    if (k) { const w = 150, h = 190, gap = 26, x = 500 - (k * w + (k - 1) * gap) / 2; for (const i of range(k)) { g.fillStyle = "#ffffff"; shade(g, 16, 5, "rgba(120,40,80,.25)"); box(g, x + i * (w + gap) - 8, low - h - 8, w + 16, h + 16, 20); g.fill(); flat(g); await pic(i + 1, x + i * (w + gap), low - h, w, h, { r: 14, eye: 0.42 }); } low -= h + 30; }
    // 하트 안 사진 — 하트는 위로 0.87s, 아래로 0.92s
    const s = Math.min(424, (low - top - 30) / 1.82), y = (top + low) / 2; shade(g, 34, 10, "rgba(150,40,90,.3)"); heart(g, 500, y, s + 22, "#ffffff"); flat(g);
    heartPath(g, 500, y, s + 8); g.setLineDash([14, 12]); g.strokeStyle = c.accent; g.lineWidth = 5; g.stroke(); g.setLineDash([]);
    g.save(); heartPath(g, 500, y, s - 6); g.clip(); await pic(0, 500 - s * 1.02, y - s * 0.9, s * 2.04, s * 1.84, { eye: 0.47 }); g.restore();
    bow(g, 500, y - s * 0.68, Math.min(84, s * 0.21), c.accent, "#ffffff"); bow(g, 112, 112, 44, c.soft, c.accent); bow(g, 888, 112, 44, c.soft, c.accent);
  },
  /** 콘서트 티켓 */
  async ticket({ g, H, c, t, n, pic }) {
    g.fillStyle = c.bg; g.fillRect(0, 0, 1000, H); g.fillStyle = c.soft; const rnd = seeded(41); for (const _ of range(120)) { g.globalAlpha = 0.25 + rnd() * 0.5; g.beginPath(); g.arc(rnd() * 1000, rnd() * H, 1.5 + rnd() * 3, 0, 7); g.fill(); } g.globalAlpha = 1;
    const X = 70, W = 860, y0 = 58, y1 = H - 58, stub = 268, cut = y1 - stub, r = 34, paper = "#fffaf0", ink = "#17141f";
    // 양옆이 파인 표 모양
    const shape = () => { g.beginPath(); g.moveTo(X + 30, y0); g.arcTo(X + W, y0, X + W, y0 + 30, 30); g.lineTo(X + W, cut - r); g.arc(X + W, cut, r, -Math.PI / 2, Math.PI / 2, true); g.lineTo(X + W, y1 - 30); g.arcTo(X + W, y1, X + W - 30, y1, 30); g.lineTo(X + 30, y1); g.arcTo(X, y1, X, y1 - 30, 30); g.lineTo(X, cut + r); g.arc(X, cut, r, Math.PI / 2, -Math.PI / 2, true); g.lineTo(X, y0 + 30); g.arcTo(X, y0, X + 30, y0, 30); g.closePath(); };
    shade(g, 50, 18, "rgba(0,0,0,.45)"); g.fillStyle = paper; shape(); g.fill(); flat(g); g.save(); shape(); g.clip();
    g.fillStyle = c.accent; g.fillRect(X, y0, W, 86); write(g, "BIRTHDAY LIVE TOUR", X + 36, y0 + 20, { f: FAT, color: c.bg, w: 520, big: 40, small: 26, align: "left" }); write(g, "ADMIT ALL", X + W - 36, y0 + 24, { f: BASE, weight: 800, color: c.bg, w: 260, big: 30, small: 20, align: "right" });
    let low = cut - 34;
    const cell = (label: string, v: string, x: number, w: number) => { write(g, label, x, low - 88, { f: BASE, weight: 700, color: "#8a8494", w, big: 21, small: 16, align: "left" }); write(g, v, x, low - 58, { f: BASE, weight: 800, color: ink, w, big: 38, small: 20, align: "left" }); };
    cell("DATE", t.date || "오늘", X + 36, 236); cell("SEAT", "VIP 1열", X + 300, 190); cell("HOST", t.from || "우리 모두", X + 520, 304); low -= 116;
    low -= write(g, t.message, X + 36, low, { f: BASE, weight: 500, color: "#4d4757", w: W - 72, big: 34, small: 23, rows: 3, align: "left" }, true) + 8;
    low -= write(g, t.name, X + 36, low, { f: FAT, color: ink, w: W - 72, big: 148, small: 60, align: "left" }, true);
    low -= write(g, t.title, X + 36, low, { f: FAT, color: c.accent, w: W - 72, big: 48, small: 28, align: "left", stroke: ink, strokeW: 7 }, true) + 20;
    const k = Math.min(3, n - 1), top = y0 + 86, sw = k ? 230 : 0; await pic(0, X, top, W - sw, low - top, { eye: 0.4 }); if (k) { const h = (low - top - 8 * (k - 1)) / k; for (const i of range(k)) await pic(i + 1, X + W - sw + 8, top + i * (h + 8), sw - 8, h, { eye: 0.44 }); }
    g.restore();
    g.setLineDash([16, 14]); g.strokeStyle = "#b9b2c2"; g.lineWidth = 4; g.beginPath(); g.moveTo(X + r + 14, cut); g.lineTo(X + W - r - 14, cut); g.stroke(); g.setLineDash([]);
    const code = md(t.date).map((x) => x.padStart(2, "0")).join("") || "0000", b = seeded(97 + +code); let x = X + 36; g.fillStyle = ink; while (x < X + 520) { const w = 3 + Math.floor(b() * 4) * 3; g.fillRect(x, cut + 48, Math.min(w, X + 520 - x), 132); x += w + 4 + Math.floor(b() * 3) * 3; }
    write(g, `NO. ${code}-HBD-0001`, X + 36, cut + 192, { f: BASE, weight: 700, color: "#6d6678", w: 480, big: 26, small: 18, align: "left" });
    at(g, X + W - 152, cut + 134, -12, () => { g.strokeStyle = "#e23a6e"; g.lineWidth = 8; g.beginPath(); g.arc(0, 0, 92, 0, 7); g.stroke(); g.lineWidth = 3; g.beginPath(); g.arc(0, 0, 78, 0, 7); g.stroke(); write(g, "입장", 0, -48, { f: FAT, color: "#e23a6e", w: 140, big: 48, small: 30 }); write(g, "완료", 0, 2, { f: FAT, color: "#e23a6e", w: 140, big: 48, small: 30 }); });
  },
};

export const TREND_THEMES: { id: TrendId; name: string; about: string; colors: Colors[] }[] = [
  { id: "fourcut", name: "네컷 사진", about: "포토부스에서 찍은 것처럼. 4장 넣으면 딱 좋아요", colors: [{ name: "핑크", bg: "#ffd3e2", ink: "#3b1f33", accent: "#f0508c", soft: "#ffe45c" }, { name: "블랙", bg: "#15141a", ink: "#ffffff", accent: "#a78bff", soft: "#ff7eb6" }, { name: "하늘", bg: "#cfe8ff", ink: "#16305c", accent: "#2f74ff", soft: "#ffe45c" }] },
  { id: "feed", name: "SNS 피드", about: "좋아요 가득 받은 게시물처럼", colors: [{ name: "노을", bg: "#ffd2b8", ink: "#4a1b3d", accent: "#e0357f", soft: "#dcb8ff" }, { name: "민트", bg: "#c4f3e2", ink: "#0f3d3a", accent: "#0a8f7c", soft: "#bcdcff" }, { name: "보라", bg: "#5b3df0", ink: "#ffffff", accent: "#7a48ff", soft: "#ff7ab8" }] },
  { id: "music", name: "플레이리스트", about: "오늘의 노래는 바로 나", colors: [{ name: "라임", bg: "#101312", ink: "#ffffff", accent: "#c8ff4d", soft: "#c3cbc6" }, { name: "핑크", bg: "#1d0f1a", ink: "#ffffff", accent: "#ff9ccb", soft: "#d9c4d1" }, { name: "하늘", bg: "#0d1626", ink: "#ffffff", accent: "#8fd3ff", soft: "#c0cde0" }] },
  { id: "chat", name: "단톡방", about: "축하 메시지가 쏟아지는 채팅방", colors: [{ name: "하늘", bg: "#b4cfe6", ink: "#1f2c3d", accent: "#ffe14a", soft: "#c9dff1" }, { name: "라벤더", bg: "#cfc4f2", ink: "#2d2250", accent: "#ffb3d4", soft: "#ded6f8" }, { name: "다크", bg: "#1c1e26", ink: "#ffffff", accent: "#9ef0c0", soft: "#2b2e39" }] },
  { id: "y2k", name: "Y2K", about: "2000년대 컴퓨터 화면처럼", colors: [{ name: "라벤더", bg: "#b9a4ff", ink: "#2b1a66", accent: "#ff5fb0", soft: "#ffc2ea" }, { name: "사이버", bg: "#7fe3ff", ink: "#10295e", accent: "#4b6bff", soft: "#d3c4ff" }, { name: "라임", bg: "#d6ff7a", ink: "#1e3a1c", accent: "#00a978", soft: "#a8f0dc" }] },
  { id: "sticker", name: "스티커 다꾸", about: "다이어리 꾸미듯 스티커를 붙여서. 사진이 많아도 좋아요", colors: [{ name: "핑크", bg: "#ffe3ee", ink: "#7a4bff", accent: "#ff4f8b", soft: "#ffc9de" }, { name: "연두", bg: "#f3ffd9", ink: "#ff6a3d", accent: "#2faa5a", soft: "#d8f2a4" }, { name: "하늘", bg: "#e6f4ff", ink: "#2b4bd6", accent: "#ff6b57", soft: "#c4e3ff" }] },
  { id: "heart", name: "하트 리본", about: "아이돌 생일카페처럼 사랑스럽게", colors: [{ name: "핑크", bg: "#ffc7dc", ink: "#5a2140", accent: "#ec5a94", soft: "#ffdbe9" }, { name: "라벤더", bg: "#d5c6ff", ink: "#35235f", accent: "#8a62e8", soft: "#e8dfff" }, { name: "버터", bg: "#ffe9a8", ink: "#4d3512", accent: "#e8853a", soft: "#fff1c9" }] },
  { id: "ticket", name: "콘서트 티켓", about: "주인공의 생일 콘서트 입장권", colors: [{ name: "라임", bg: "#17132b", ink: "#ffffff", accent: "#c6ff3d", soft: "#8f7dff" }, { name: "핫핑크", bg: "#3a0d2e", ink: "#ffffff", accent: "#ff8fc7", soft: "#ffc46b" }, { name: "블루", bg: "#0b2a6b", ink: "#ffffff", accent: "#7fe0ff", soft: "#ffffff" }] },
];
