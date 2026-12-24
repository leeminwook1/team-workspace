"use client";
import { htmlMeta, MAX_DECK, MAX_PAGES, PART, withShim, type DeckPage } from "@/lib/deckShared";

// 고른 파일 열기 — PDF는 이 기기에서 쪽마다 그림으로 바꾼다 (원본은 서버로 보내지 않는다)
const PDFJS = "/pdfjs-4.10.38"; // pdf.js legacy 판 — 오래된 아이폰·텔레그램 안에서도 열리게. 한글 글꼴이 빠진 PDF를 위해 cmaps·standard_fonts도 함께 둔다

export type Pages = { count: number; get: (i: number) => Promise<string> };
export type Opened =
  | { kind: "html"; title: string; html: string }
  | { kind: "pages"; title: string; count: number; draw: (i: number, edge: number) => Promise<HTMLCanvasElement>; room?: number; close: () => void }; // room — 한 쪽에 쓸 용량 (사진 자료는 넉넉히)

export class PptError extends Error {}
const nameOf = (f: File) => f.name.replace(/\.[^.]+$/, "").trim().slice(0, 80) || "발표 자료";

export async function openFile(f: File): Promise<Opened> {
  if (/\.(pptx?|ppsx?|key|odp)$/i.test(f.name)) throw new PptError();
  if (/\.html?$/i.test(f.name) || f.type === "text/html") return { kind: "html", title: nameOf(f), html: decode(await f.arrayBuffer()) };
  if (!/\.pdf$/i.test(f.name) && f.type !== "application/pdf") throw new Error("PDF나 HTML 파일만 열 수 있어요.");
  const lib = await import(/* webpackIgnore: true */ `${PDFJS}/pdf.min.mjs` as string).catch(() => { throw new Error("PDF를 여는 도구를 받지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요."); });
  lib.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.mjs`;
  const doc = await lib.getDocument({ data: await f.arrayBuffer(), cMapUrl: `${PDFJS}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDFJS}/standard_fonts/`, isEvalSupported: false }).promise
    .catch((e: Error) => { throw new Error(e?.name === "PasswordException" ? "비밀번호가 걸린 PDF예요. 비밀번호를 풀고 다시 골라 주세요." : "PDF를 열지 못했어요. 파일이 깨졌는지 확인해 주세요."); });
  return {
    kind: "pages", title: nameOf(f), count: doc.numPages, close: () => void doc.destroy(),
    async draw(i, edge) {
      const p = await doc.getPage(i + 1), one = p.getViewport({ scale: 1 }), v = p.getViewport({ scale: edge / Math.max(one.width, one.height) });
      const c = document.createElement("canvas"); c.width = Math.round(v.width); c.height = Math.round(v.height);
      const g = c.getContext("2d");
      if (!g) throw new Error("이 기기에서는 PDF를 그릴 수 없어요.");
      g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      await p.render({ canvasContext: g, viewport: v }).promise;
      p.cleanup();
      return c;
    },
  };
}

// 옛 한글(EUC-KR)로 저장한 HTML도 깨지지 않게
function decode(b: ArrayBuffer) {
  try { return new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return new TextDecoder("euc-kr").decode(b); }
}
const jpeg = (c: HTMLCanvasElement, q: number) => new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("그림으로 바꾸지 못했어요."))), "image/jpeg", q));
const free = (c: HTMLCanvasElement) => { c.width = c.height = 0; }; // 아이폰은 캔버스 메모리를 바로 돌려주지 않는다

/** 올리지 않고 이 기기에서만 보기 */
export function localPages(o: Extract<Opened, { kind: "pages" }>): Pages {
  const made = new Map<number, Promise<string>>();
  const edge = Math.min(3840, Math.max(1600, Math.max(screen.width, screen.height) * (window.devicePixelRatio || 1)));
  let line: Promise<unknown> = Promise.resolve(); // 한 쪽씩 차례로
  return {
    count: o.count,
    get(i) {
      const had = made.get(i); if (had) return had;
      const p = line.then(async () => { const c = await o.draw(i, edge), b = await jpeg(c, 0.92); free(c); return URL.createObjectURL(b); });
      line = p.catch(() => {}); made.set(i, p); p.catch(() => made.delete(i));
      // 큰 파일도 버티게 가까운 쪽만 남긴다
      for (const [k, v] of Array.from(made)) if (Math.abs(k - i) > 12) { made.delete(k); v.then(URL.revokeObjectURL, () => {}); }
      return p;
    },
  };
}
export const localHtml = (html: string) => URL.createObjectURL(new Blob([withShim(html, htmlMeta)], { type: "text/html;charset=utf-8" }));

/** 서버의 자료 — 지금 보는 쪽이 든 덩어리부터 받아 쪽마다 자른다 */
export function remotePages(id: string, pages: DeckPage[]): Pages & { close: () => void } {
  const starts = pages.reduce<number[]>((a, p) => [...a, a[a.length - 1] + p.size], [0]);
  const parts = new Map<number, Promise<Blob>>(), urls = new Map<number, string>();
  const part = (i: number) => {
    const had = parts.get(i); if (had) return had;
    const p = (async () => {
      for (let n = 0; ; n++) {
        const r = await fetch(`/api/decks/${id}/part?i=${i}`).catch(() => null);
        if (r?.ok) return r.blob();
        if (r?.status === 401 || r?.status === 404 || n >= 2) throw new Error(r?.status === 404 ? "자료가 지워졌어요." : r?.status === 401 ? "로그인이 끝났어요. 다시 로그인해 주세요." : "자료를 받지 못했어요.");
        await new Promise((ok) => setTimeout(ok, 800 * (n + 1)));
      }
    })();
    parts.set(i, p); p.catch(() => parts.delete(i));
    return p;
  };
  return {
    count: pages.length,
    async get(i) {
      const had = urls.get(i); if (had) return had;
      const a = starts[i], b = starts[i + 1], from = Math.floor(a / PART), to = Math.floor((b - 1) / PART);
      const got = await Promise.all(Array.from({ length: to - from + 1 }, (_, k) => part(from + k)));
      const again = urls.get(i); if (again) return again;
      const url = URL.createObjectURL(new Blob(got, { type: "image/jpeg" }).slice(a - from * PART, b - from * PART, "image/jpeg"));
      urls.set(i, url);
      return url;
    },
    close() { urls.forEach((u) => URL.revokeObjectURL(u)); urls.clear(); parts.clear(); },
  };
}

async function send(url: string, init: RequestInit) {
  const r = await fetch(url, init).catch(() => null), d = await r?.json().catch(() => null);
  if (!r?.ok) throw Object.assign(new Error(d?.error ?? "올리지 못했어요. 연결을 확인하고 다시 해 주세요."), { again: !r || r.status >= 500 });
  return d;
}
const asJson = (method: string, body: unknown): RequestInit => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** 가볍게 바꿔서 올린다 — 새 자료의 id */
export async function upload(o: Opened, x: { title: string; notify: boolean; teamId?: string; taskId?: string }, say: (s: string) => void): Promise<{ id: string; told: number }> {
  let body: Blob, pages: DeckPage[] = [], cover = "";
  if (o.kind === "html") body = new Blob([o.html]);
  else {
    if (o.count > MAX_PAGES) throw new Error(`${MAX_PAGES}쪽까지 올릴 수 있어요 (이 파일은 ${o.count}쪽). 나눠서 올리거나 ‘내 화면에만 띄우기’로 보여 주세요.`);
    const blobs: Blob[] = [], room = Math.min(o.room ?? 450_000, Math.floor((MAX_DECK * 0.98) / o.count));
    for (let i = 0; i < o.count; i++) {
      say(`가볍게 바꾸는 중 ${i + 1}/${o.count}쪽`);
      const c = await o.draw(i, 1920);
      if (!i) {
        const s = document.createElement("canvas"), k = 320 / c.width; s.width = 320; s.height = Math.min(320, Math.round(c.height * k));
        const g = s.getContext("2d")!; g.imageSmoothingQuality = "high"; g.drawImage(c, 0, 0, 320, c.height * k); cover = s.toDataURL("image/jpeg", 0.7);
      }
      let b = await jpeg(c, 0.84);
      for (const q of [0.72, 0.58, 0.42, 0.3]) { if (b.size <= room) break; b = await jpeg(c, q); }
      pages.push({ w: c.width, h: c.height, size: b.size }); blobs.push(b); free(c);
    }
    body = new Blob(blobs);
  }
  say("올리는 중");
  const { id } = await send("/api/decks", asJson("POST", { title: x.title, teamId: x.teamId, taskId: x.taskId || undefined, kind: o.kind, pages, size: body.size, cover }));
  const n = Math.ceil(body.size / PART);
  for (let i = 0; i < n; i++) {
    say(`올리는 중 ${Math.round((i / n) * 100)}%`);
    const bytes = await body.slice(i * PART, (i + 1) * PART).arrayBuffer();
    for (let k = 0; ; k++) {
      try { await send(`/api/decks/${id}/part?i=${i}`, { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: bytes }); break; }
      catch (e) { if (k >= 2 || !(e as { again?: boolean }).again) throw e; await new Promise((ok) => setTimeout(ok, 1000 * (k + 1))); }
    }
  }
  const d = await send(`/api/decks/${id}`, asJson("PATCH", { action: "finish", notify: x.notify }));
  return { id, told: d.told ?? 0 };
}
