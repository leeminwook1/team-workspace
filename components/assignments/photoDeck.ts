import { photoUrl } from "@/lib/imageResize";
import { write } from "@/lib/posterKit";
import type { Opened } from "@/components/decks/file";

// 과제 사진 → 발표 자료. 표지 → 레퍼런스 한 장 → 사진 한 장씩.
// 사진 쪽은 사진 비율을 그대로 따라간다 — 16:9에 맞추면 세로 사진이 휴대폰에서 아주 작아진다
export type Shot = { pathname: string; who: string; info: string; note: string; best: boolean };
const EDGE = 1920, SANS = "Pretendard Variable", BG = "#111317";

const canvas = (w: number, h: number) => {
  const c = document.createElement("canvas"); c.width = Math.round(w); c.height = Math.round(h);
  const g = c.getContext("2d"); if (!g) throw new Error("이 기기에서는 그림을 그릴 수 없어요.");
  g.imageSmoothingQuality = "high"; g.fillStyle = BG; g.fillRect(0, 0, c.width, c.height);
  return { c, g };
};
const cover = (g: CanvasRenderingContext2D, b: CanvasImageSource, bw: number, bh: number, w: number, h: number) => { const k = Math.max(w / bw, h / bh); g.drawImage(b, (w - bw * k) / 2, (h - bh * k) / 2, bw * k, bh * k); };

export async function photoDeck(o: { title: string; sub: string; shots: Shot[]; refs: string[] }, got: (n: number, total: number) => void): Promise<{ opened: Opened; missed: number }> {
  const want = Array.from(new Set([...o.refs, ...o.shots.map((s) => s.pathname)])), files = new Map<string, Blob>();
  let next = 0, n = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i = next++; i < want.length; i = next++) {
      try { const r = await fetch(photoUrl(want[i])); if (r.ok) { const b = await r.blob(); (await createImageBitmap(b)).close(); files.set(want[i], b); } } catch { /* 못 받거나 깨진 사진은 뺀다 */ }
      got(++n, want.length);
    }
  }));
  const shots = o.shots.filter((s) => files.has(s.pathname)), refs = o.refs.filter((p) => files.has(p));
  if (!shots.length) throw new Error("사진을 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요.");
  const open = (p: string) => createImageBitmap(files.get(p)!);
  const head = refs.length ? 2 : 1;

  async function front(k: number) {
    const w = EDGE * k, h = 1080 * k, { c, g } = canvas(w, h), b = await open((shots.find((s) => s.best) ?? shots[0]).pathname);
    const s = canvas(64, 36); cover(s.g, b, b.width, b.height, 64, 36); b.close(); // 작게 줄였다 키워 흐리게 (아이폰은 filter를 못 쓴다)
    g.drawImage(s.c, 0, 0, w, h);
    g.fillStyle = "rgba(10,12,16,0.58)"; g.fillRect(0, 0, w, h);
    const x = 130 * k, room = w - 260 * k, th = write(g, o.title, x, h * 0.56, { f: SANS, weight: 800, color: "#fff", w: room, big: 150 * k, small: 70 * k, rows: 3, align: "left" }, true);
    if (!th) throw new Error("제목을 적어 주세요.");
    write(g, [o.sub, `사진 ${shots.length}장`].filter(Boolean).join(" · "), x, h * 0.6, { f: SANS, weight: 500, color: "rgba(255,255,255,0.82)", w: room, big: 58 * k, small: 40 * k, rows: 2, align: "left" });
    return c;
  }
  async function references(k: number) {
    const w = EDGE * k, h = 1080 * k, { c, g } = canvas(w, h), gap = 18 * k, top = 150 * k, W = w - 120 * k, H = h - top - 60 * k;
    write(g, "레퍼런스", 60 * k, 44 * k, { f: SANS, weight: 700, color: "#fff", w: W, big: 62 * k, small: 40 * k, align: "left" });
    const bs = await Promise.all(refs.map(open)), half = bs.length > 3 ? Math.ceil(bs.length / 2) : bs.length, rows = [bs.slice(0, half), bs.slice(half)].filter((r) => r.length);
    const hs = rows.map((r) => Math.min((H - gap * (rows.length - 1)) / rows.length, (W - gap * (r.length - 1)) / r.reduce((a, b) => a + b.width / b.height, 0)));
    let y = top + (H - hs.reduce((a, b) => a + b, 0) - gap * (rows.length - 1)) / 2;
    rows.forEach((r, i) => {
      let x = (w - r.reduce((a, b) => a + (b.width / b.height) * hs[i], 0) - gap * (r.length - 1)) / 2;
      for (const b of r) { const bw = (b.width / b.height) * hs[i]; g.drawImage(b, x, y, bw, hs[i]); x += bw + gap; }
      y += hs[i] + gap;
    });
    bs.forEach((b) => b.close());
    return c;
  }
  async function photo(s: Shot, k: number) {
    const b = await open(s.pathname), r = b.width / b.height, w = (r >= 1 ? EDGE : EDGE * r) * k, h = w / r;
    const text = !!(s.who || s.info || s.best), line = w * 0.072, bar = (text ? line : 0) + (s.note ? line * 0.8 : 0), pad = bar ? w * 0.022 : 0;
    const { c, g } = canvas(w, h + bar + pad * 2);
    g.drawImage(b, 0, 0, w, h); b.close();
    const x = w * 0.03, y = h + pad;
    if (text) {
      const who = [s.best ? "★" : "", s.who].filter(Boolean).join(" ");
      write(g, who, x, y + line * 0.12, { f: SANS, weight: 700, color: s.best ? "#ffd84a" : "#fff", w: w * (s.info ? 0.44 : 0.94), big: w * 0.046, small: w * 0.03, align: "left" });
      write(g, s.info, w - x, y + line * 0.2, { f: SANS, weight: 500, color: "rgba(255,255,255,0.78)", w: w * (who ? 0.48 : 0.94), big: w * 0.036, small: w * 0.026, align: "right" });
    }
    if (s.note) write(g, s.note.replace(/\s+/g, " "), x, y + (text ? line : 0) + line * 0.08, { f: SANS, weight: 400, color: "rgba(255,255,255,0.7)", w: w * 0.94, big: w * 0.032, small: w * 0.026, align: "left" });
    return c;
  }
  await document.fonts.ready;
  return {
    missed: want.length - files.size,
    opened: {
      kind: "pages", title: o.title, count: head + shots.length, room: 900_000, close: () => files.clear(),
      draw: (i, edge) => { const k = edge / EDGE; return i === 0 ? front(k) : i < head ? references(k) : photo(shots[i - head], k); },
    },
  };
}
