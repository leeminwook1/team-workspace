import { box, font, HAND, loadPosterFonts, SERIF, write } from "./posterKit";
import { RATIOS, snsPhoto, TEMPLATES, type Look, type Shot } from "./snsShared";

// SNS 사진 한 장 그리기 — 미리보기와 저장본이 같은 함수를 쓴다 (크기만 다름)
const SANS = "Pretendard Variable";
type Ctx = CanvasRenderingContext2D;
type Rect = { x: number; y: number; w: number; h: number };
/** flat — 투명한 곳이 없는 로고. 한 색으로 바꾸면 네모가 되므로 원래 색으로만 쓴다 */
/** multi — 여러 색 로고(속이 찬 배지 등). 한 색으로 칠하면 안의 글자·그림이 사라지므로 ‘알아서’에서는 원래 색 */
export type Logo = { img: HTMLCanvasElement; flat: boolean; multi: boolean; temp: boolean };
/** 또렷한 점의 5% 넘게가 가장 많은 색과 다르면 여러 색 */
function manyColors(d: Uint8ClampedArray) {
  const bins = new Map<number, number[]>(); let all = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 230) { const k = ((d[i] >> 5) << 6) | ((d[i + 1] >> 5) << 3) | (d[i + 2] >> 5), b = bins.get(k) ?? [0, 0, 0, 0]; b[0]++; b[1] += d[i]; b[2] += d[i + 1]; b[3] += d[i + 2]; bins.set(k, b); all++; }
  const list = Array.from(bins.values()).map((b) => [b[0], b[1] / b[0], b[2] / b[0], b[3] / b[0]]).sort((a, b) => b[0] - a[0]), top = list[0];
  return !!top && list.filter((b) => Math.hypot(b[1] - top[1], b[2] - top[2], b[3] - top[3]) > 70).reduce((n, b) => n + b[0], 0) > all * 0.05;
}

export const newCanvas = (w: number, h: number) => { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); const g = c.getContext("2d"); if (!g) throw new Error("이 기기에서는 그림을 그릴 수 없어요."); g.imageSmoothingQuality = "high"; return { c, g }; };
export async function getBitmap(pathname: string) { const r = await fetch(snsPhoto(pathname)); if (!r.ok) throw new Error("사진을 불러오지 못했어요."); return createImageBitmap(await r.blob()); }

/** 로고 불러오기 — 둘레의 빈 곳을 잘라 크기가 제대로 나오게 한다. 로고가 없으면 과 이름으로 임시 로고 */
export async function loadLogo(pathname: string, teamName: string): Promise<Logo> {
  if (pathname) {
    const b = await getBitmap(pathname), { c, g } = newCanvas(b.width, b.height);
    g.drawImage(b, 0, 0); b.close();
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1, clear = 0;
    for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { if (d[(y * c.width + x) * 4 + 3] > 12) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } else clear++; }
    if (x1 < 0) throw new Error("로고가 비어 있어요.");
    const t = newCanvas(x1 - x0 + 1, y1 - y0 + 1);
    t.g.drawImage(c, -x0, -y0);
    return { img: t.c, flat: clear < c.width * c.height * 0.01, multi: manyColors(d), temp: false };
  }
  await document.fonts.load(font(SANS, 40, 800), teamName).catch(() => {});
  const text = teamName || "LOGO", m = newCanvas(1, 1).g; m.font = font(SANS, 120, 800);
  const { c, g } = newCanvas(m.measureText(text).width + 120, 200);
  g.strokeStyle = g.fillStyle = "#fff"; g.lineWidth = 10; box(g, 8, 8, c.width - 16, 184, 92); g.stroke();
  g.font = font(SANS, 120, 800); g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(text, c.width / 2, 106);
  return { img: c, flat: false, multi: false, temp: true };
}

const shade = (g: Ctx, W: number, y0: number, y1: number, from: number, to: number) => { const l = g.createLinearGradient(0, y0, 0, y1); l.addColorStop(0, `rgba(0,0,0,${from})`); l.addColorStop(1, `rgba(0,0,0,${to})`); g.fillStyle = l; g.fillRect(0, y0, W, y1 - y0 + 1); };
function tint(l: Logo, color: string) { const { c, g } = newCanvas(l.img.width, l.img.height); g.drawImage(l.img, 0, 0); g.globalCompositeOperation = "source-in"; g.fillStyle = color; g.fillRect(0, 0, c.width, c.height); return c; }
/** 그 자리가 얼마나 밝은가 0~1 */
function bright(g: Ctx, r: Rect) {
  const s = newCanvas(12, 12); s.g.drawImage(g.canvas, r.x, r.y, r.w, r.h, 0, 0, 12, 12);
  const d = s.g.getImageData(0, 0, 12, 12).data; let n = 0;
  for (let i = 0; i < d.length; i += 4) n += d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  return n / 144 / 255;
}

/** 로고 — box 안에서 자리(place)에 맞춰. 놓은 곳을 돌려준다 */
function putLogo(g: Ctx, l: Logo, look: Look, b: Rect, W: number, max = 1): Rect {
  const r = l.img.width / l.img.height, area = { s: 0.0075, m: 0.0125, l: 0.022 }[look.size] * W * W * max;
  let w = Math.min(Math.sqrt(area * r), W * 0.5), h = w / r;
  if (h > b.h) { h = b.h; w = h * r; }
  if (w > b.w) { w = b.w; h = w / r; }
  const at = { x: look.place.endsWith("l") ? b.x : look.place.endsWith("r") ? b.x + b.w - w : b.x + (b.w - w) / 2, y: look.place.startsWith("t") ? b.y : b.y + b.h - h, w, h };
  let img = l.img, light = false;
  const under = bright(g, at);
  if (!l.flat) {
    const tone = look.tone === "auto" && l.multi ? "color" : look.tone === "auto" || (l.temp && look.tone === "color") ? (under < 0.62 ? "white" : "black") : look.tone;
    if (tone !== "color") { img = tint(l, tone === "white" ? "#ffffff" : "#15171a"); light = tone === "white"; }
  }
  g.save();
  if (light) { g.shadowColor = "rgba(0,0,0,0.35)"; g.shadowBlur = W * 0.012; }
  else if (img === l.img && under < 0.4) { g.shadowColor = "rgba(255,255,255,0.55)"; g.shadowBlur = W * 0.014; } // 어두운 사진 위 색 로고
  g.drawImage(img, at.x, at.y, w, h);
  g.restore();
  return at;
}

export const fitsAll = (s: Pick<Shot, "mode">, photoRatio: number, boxRatio: number) => s.mode === "fit" || (s.mode === "auto" && photoRatio > boxRatio * 1.3);
function putPhoto(g: Ctx, b: ImageBitmap, s: Shot, r: Rect, back: string | null) {
  g.save(); g.beginPath(); g.rect(r.x, r.y, r.w, r.h); g.clip();
  if (fitsAll(s, b.width / b.height, r.w / r.h)) {
    if (back) { g.fillStyle = back; g.fillRect(r.x, r.y, r.w, r.h); }
    else { // 뒤는 같은 사진을 흐리게 — 작게 줄였다 키운다 (아이폰은 filter를 못 쓴다)
      const m = newCanvas(24, Math.round((24 * r.h) / r.w)), k = Math.max(m.c.width / b.width, m.c.height / b.height);
      m.g.drawImage(b, (m.c.width - b.width * k) / 2, (m.c.height - b.height * k) / 2, b.width * k, b.height * k);
      g.drawImage(m.c, r.x, r.y, r.w, r.h); g.fillStyle = "rgba(0,0,0,0.28)"; g.fillRect(r.x, r.y, r.w, r.h);
    }
    const k = Math.min(r.w / b.width, r.h / b.height), w = b.width * k, h = b.height * k;
    g.drawImage(b, r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h);
  } else {
    const k = Math.max(r.w / b.width, r.h / b.height) * s.zoom, w = b.width * k, h = b.height * k;
    g.drawImage(b, r.x - (w - r.w) * s.x, r.y - (h - r.h) * s.y, w, h);
  }
  g.restore();
}

/** 사진이 들어가는 자리 (W=1080 기준 비율) — 화면에서 끌어 옮길 때도 쓴다 */
export function photoRect(look: Look, W: number, H: number): Rect {
  const u = W / 1080, tall = look.ratio === "9:16", top = tall ? H * 0.13 : 0, bot = tall ? H * 0.18 : 0; // 스토리는 위아래가 앱 화면에 가려진다
  const inset = (x: number, t: number, b: number) => ({ x: x * u, y: top + t * u, w: W - 2 * x * u, h: H - top - bot - (t + b) * u });
  switch (look.template) {
    case "white": case "black": return inset(56, 56, 150);
    case "film": return inset(108, 60, 124);
    case "polaroid": return inset(70, 70, 220);
    default: return { x: 0, y: 0, w: W, h: H };
  }
}

export async function drawShot(o: { look: Look; shot: Shot; bitmap: ImageBitmap; logo: Logo; title: string; no: number; width: number }): Promise<HTMLCanvasElement> {
  const { look, logo, title, no } = o, size = RATIOS.find((r) => r.id === look.ratio)!, W = o.width, H = Math.round((W * size.h) / size.w), u = W / 1080;
  const { c, g } = newCanvas(W, H), r = photoRect(look, W, H), info = look.info.trim(), cover = look.cover && no === 0;
  await loadPosterFonts(title + info).catch(() => {});
  await Promise.allSettled([700, 800, 500].map((w) => document.fonts.load(font(SANS, 40, w), title + info)));
  const framed = TEMPLATES.find((t) => t.id === look.template)!.framed, t = look.template;
  const bg = t === "white" || t === "polaroid" ? "#ffffff" : t === "black" ? "#0f1012" : t === "film" ? "#141210" : "#000000";
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  putPhoto(g, o.bitmap, o.shot, r, framed ? bg : null);
  const m = 52 * u, tall = look.ratio === "9:16", safe: Rect = { x: m, y: tall ? H * 0.13 : m, w: W - 2 * m, h: tall ? H * 0.69 : H - 2 * m };
  const word = (text: string, x: number, y: number, w: number, big: number, color: string, align: CanvasTextAlign, f = SANS, weight = 600, rows = 1, up = false) => {
    g.save(); if (!framed) { g.shadowColor = "rgba(0,0,0,0.45)"; g.shadowBlur = 14 * u; } // 사진 위 흰 글씨
    const h = write(g, text, x, y, { f, weight, color, w, big: big * u, small: big * 0.55 * u, rows, align }, up);
    g.restore(); return h;
  };
  // 눈·흰 하늘처럼 밝은 곳은 그늘을 더 진하게
  const dim = (y0: number, y1: number, from: number, to: number) => { const k = 0.3 * bright(g, { x: 0, y: y0, w: W, h: y1 - y0 }); shade(g, W, y0, y1, from && from + k, to && to + k); };

  if (cover) { g.fillStyle = "rgba(8,10,14,0.42)"; g.fillRect(r.x, r.y, r.w, r.h); }
  if (framed) {
    const dark = bg !== "#ffffff", top = r.y + r.h, room = t === "polaroid" ? 220 * u : t === "film" ? 124 * u : 150 * u, ink = dark ? "#f4f4f2" : "#1b1d21";
    if (t === "film") {
      g.fillStyle = "#f3efe6"; const n = Math.round((r.h + 184 * u) / (72 * u)), y0 = r.y - 60 * u, gap = (r.h + 184 * u) / n;
      for (let i = 0; i < n; i++) for (const x of [32 * u, W - 76 * u]) { box(g, x, y0 + gap * i + gap * 0.22, 44 * u, gap * 0.56, 9 * u); g.fill(); }
    }
    // 로고와 글이 서로 겹치지 않게 — 로고 반대쪽에, 로고가 가운데면 글은 왼쪽
    const pad = t === "film" ? 0.26 : t === "polaroid" ? 0.3 : 0.27, line: Rect = { x: r.x, y: top + room * pad, w: r.w, h: room * (1 - 2 * pad) };
    const l = putLogo(g, logo, look, line, W, 0.8), right = look.place.endsWith("l"), center = !right && !look.place.endsWith("r");
    if (info) {
      const free = center ? l.x - r.x - 20 * u : r.w - l.w - 40 * u, cy = line.y + line.h / 2, f = t === "polaroid" ? HAND : SANS, big = t === "polaroid" ? 58 : 34;
      if (free > 120 * u) word(info, right ? r.x + r.w : r.x, cy - big * u * 0.61, free, big, t === "film" ? "#ff9a3c" : ink, right ? "right" : "left", f, t === "polaroid" ? 700 : 600);
    }
  } else {
    if (t === "magazine") {
      dim(0, H * (tall ? 0.4 : 0.3), 0.42, 0); dim(H * (tall ? 0.62 : 0.75), H, 0, 0.4);
      g.strokeStyle = "rgba(255,255,255,0.85)"; g.lineWidth = 2.5 * u;
      const e = 28 * u; g.strokeRect(e, tall ? safe.y - 24 * u : e, W - 2 * e, tall ? safe.h + 48 * u : H - 2 * e);
      const top = look.place.startsWith("t") ? safe.y + 130 * u : safe.y + 16 * u;
      if (!cover) word(title, W / 2, top, safe.w - 40 * u, 76, "#ffffff", "center", SERIF, 800, 1);
    }
    const band = t === "info" && info ? 1 : 0;
    if (band) dim(H * (tall ? 0.6 : 0.72), H, 0, 0.55);
    const edge = t === "magazine" ? 14 * u : 0, spot: Rect = { x: safe.x + edge, y: safe.y + edge, w: safe.w - 2 * edge, h: safe.h - 2 * edge };
    const l = putLogo(g, logo, look, spot, W);
    if (info && (band || t === "magazine")) {
      // 로고가 아래에 있으면 비켜 쓴다
      const low = look.place.startsWith("b"), mid = look.place === "bc", left = look.place !== "bl", base = spot.y + spot.h;
      if (mid) word(info, W / 2, l.y - 16 * u, spot.w, 40, "#ffffff", "center", SANS, 600, 1, true);
      else word(info, left ? spot.x : spot.x + spot.w, base, low ? spot.w - l.w - 40 * u : spot.w, 42, "#ffffff", left ? "left" : "right", SANS, 600, 1, true);
    }
  }
  if (cover) {
    const cy = r.y + r.h / 2, h = write(g, title, W / 2, cy, { f: SANS, weight: 800, color: "#ffffff", w: r.w - 2 * m, big: 118 * u, small: 52 * u, rows: 3 }, true);
    if (info && h && t !== "info" && t !== "magazine" && !framed) word(info, W / 2, cy + 22 * u, r.w - 2 * m, 42, "rgba(255,255,255,0.9)", "center", SANS, 500);
  }
  return c;
}
export const toJpg = (c: HTMLCanvasElement, q = 0.93) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("사진을 만들지 못했어요. 다른 창을 닫고 다시 해 주세요."))), "image/jpeg", q));
