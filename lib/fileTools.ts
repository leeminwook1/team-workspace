import type { PDFDocument as Doc, PDFRawStream as Raw } from "pdf-lib";
import { drawPdfPage, openPdf } from "./pdfjs";

// 파일 변환 — 모두 이 기기(브라우저) 안에서 한다. 파일을 서버로 보내지 않으므로 저장소도 쓰지 않는다.
//  · PDF 합치기·쪽 고르기: pdf-lib(MIT) · PDF 그리기: pdf.js(Apache-2.0) · 아이폰 HEIC: heic-to(LGPL-3.0) — 쓸 때만 받는다
export type Out = { name: string; blob: Blob };
/** 진행 말 — 멈추기를 눌렀으면 여기서 Stopped를 던진다 */
export type Say = (s: string) => void;
export class Stopped extends Error {}

export const mb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(n >= 104857600 ? 0 : 1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);
export const baseName = (s: string) => s.replace(/\.[^.]+$/, "").trim() || "파일";
// NFC — 맥에서 고른 한글 이름이 윈도우에서 자모로 풀어져 보이지 않게
export const safeName = (s: string) => s.normalize("NFC").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "파일";
export const isPdf = (f: File) => /\.pdf$/i.test(f.name) || f.type === "application/pdf";
export const isImage = (f: File) => /^image\/(?!svg)/.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif)$/i.test(f.name);
const isHeic = (f: File) => /\.(heic|heif)$/i.test(f.name) || /^image\/hei[cf]/.test(f.type);
const rest = () => new Promise((r) => setTimeout(r)); // 화면이 멈춘 것처럼 보이지 않게
const free = (c: HTMLCanvasElement) => { c.width = c.height = 0; };

// ── 사진
const MAX_AREA = 16_000_000; // 아이폰 캔버스 한도 안쪽
async function openImage(f: File): Promise<ImageBitmap> {
  try { return await createImageBitmap(f, { imageOrientation: "from-image" }); } catch { /* 아래에서 */ }
  if (!isHeic(f)) throw new Error(`‘${f.name}’은(는) 열 수 없는 사진이에요.`);
  const lib = await import("heic-to/next").catch(() => { throw new Error("아이폰 사진(HEIC)을 여는 도구를 받지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요."); });
  try { return await lib.heicTo({ blob: f, type: "bitmap" }); } catch { throw new Error(`‘${f.name}’을(를) 열지 못했어요. 파일이 깨졌는지 확인해 주세요.`); }
}
function paint(b: ImageBitmap, edge: number, white: boolean) {
  const k = Math.min(1, edge / Math.max(b.width, b.height), Math.sqrt(MAX_AREA / (b.width * b.height)));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(b.width * k)); c.height = Math.max(1, Math.round(b.height * k));
  const g = c.getContext("2d"); if (!g) throw new Error("이 기기에서는 사진을 바꿀 수 없어요.");
  if (white) { g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); } // JPG에는 투명한 곳이 없다
  g.imageSmoothingQuality = "high"; g.drawImage(b, 0, 0, c.width, c.height);
  return c;
}
const encode = (c: HTMLCanvasElement, type: string, q?: number) => new Promise<Blob>((ok, no) => c.toBlob((b) => (!b ? no(new Error("사진을 만들지 못했어요. 다른 창을 닫고 다시 해 주세요.")) : b.type !== type ? no(new Error("이 브라우저는 WebP로 저장하지 못해요. JPG를 골라 주세요.")) : ok(b)), type, q));

export type ImageType = "jpeg" | "png" | "webp";
const EXT: Record<ImageType, string> = { jpeg: "jpg", png: "png", webp: "webp" };
export type PhotoOpts = { type: ImageType; edge: number; quality: number; limit: number }; // edge·limit 0 = 그대로·제한 없음
/** 사진 한 장 바꾸기 — limit(바이트)이 있으면 품질을 먼저, 그래도 크면 크기를 줄인다 */
async function photo(f: File, o: PhotoOpts): Promise<Blob> {
  const b = await openImage(f), type = `image/${o.type}`;
  // 같은 형식으로 줄이는데 오히려 커지면 안 된다
  const same = o.type !== "png" && f.type === type, limit = Math.min(o.limit || Infinity, same ? f.size : Infinity);
  try {
    let edge = o.edge || Math.max(b.width, b.height), out: Blob | null = null;
    for (let round = 0; round < 8; round++) {
      const c = paint(b, edge, o.type === "jpeg"); edge = Math.max(c.width, c.height);
      try {
        for (const q of o.type === "png" ? [undefined] : [o.quality, o.quality - 0.1, o.quality - 0.2, o.quality - 0.3, ...(same ? [0.4, 0.3] : [])]) { out = await encode(c, type, q); if (out.size <= limit) return out; }
      } finally { free(c); }
      if (!o.limit || edge <= 320) break; // 원하는 용량을 정했을 때만 크기까지 줄인다
      edge = Math.max(320, Math.round(edge * Math.min(0.85, Math.sqrt(limit / out!.size) * 1.05)));
    }
    return out!;
  } finally { b.close(); }
}

/** 이름이 겹치면 (2)를 붙인다 — 압축 파일 안에서 덮어쓰지 않게 */
export function unique(list: Out[]): Out[] {
  const had = new Set<string>();
  return list.map((x) => { const m = x.name.match(/^(.*?)(\.[^.]+)?$/)!; let name = x.name; for (let i = 2; had.has(name.toLowerCase()); i++) name = `${m[1]} (${i})${m[2] ?? ""}`; had.add(name.toLowerCase()); return { ...x, name }; });
}

export async function convertPhotos(files: File[], o: PhotoOpts, say: Say): Promise<{ list: Out[]; bad: string[] }> {
  const list: Out[] = [], bad: string[] = [];
  for (let i = 0; i < files.length; i++) {
    say(`사진 바꾸는 중 ${i + 1}/${files.length}`); await rest();
    try { list.push({ name: `${safeName(baseName(files[i].name))}.${EXT[o.type]}`, blob: await photo(files[i], o) }); } catch (e) { if (e instanceof Stopped) throw e; bad.push((e as Error).message); }
  }
  return { list: unique(list), bad };
}

// ── PDF
const lib = () => import("pdf-lib").catch(() => { throw new Error("PDF를 만드는 도구를 받지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요."); });
async function loadDoc(f: File): Promise<Doc> {
  const { PDFDocument, EncryptedPDFError } = await lib();
  let d: Doc;
  try { d = await PDFDocument.load(await f.arrayBuffer(), { updateMetadata: false }); d.getPageCount(); } catch (e) { // 쪽을 세어 봐야 깨진 파일이 드러난다
    throw new Error(e instanceof EncryptedPDFError || /encrypt/i.test((e as Error)?.message ?? "") ? `‘${f.name}’은(는) 비밀번호나 편집 제한이 걸려 있어요. 제한을 푼 파일로 다시 해 주세요.` : `‘${f.name}’을(를) 열지 못했어요. 파일이 깨졌는지 확인해 주세요.`);
  }
  return d;
}
const asPdf = async (d: Doc) => new Blob([(await d.save()) as BlobPart], { type: "application/pdf" });
// 입력 칸이 있는 PDF는 적은 값이 쪽 내용이 되게 굳힌다 — 그냥 옮기면 값이 안 보이는 뷰어가 있다
function flatten(d: Doc) { try { const f = d.getForm(); if (f.getFields().length) f.flatten({ updateFieldAppearances: false }); } catch { /* 굳히지 못하면 그대로 옮긴다 */ } }

const A4: [number, number] = [595.28, 841.89];
/** PDF와 사진을 순서대로 하나의 PDF로 */
export async function mergePdf(files: File[], fit: "a4" | "photo", say: Say): Promise<Blob> {
  const { PDFDocument } = await lib(), out = await PDFDocument.create();
  for (let i = 0; i < files.length; i++) {
    const f = files[i]; say(`합치는 중 ${i + 1}/${files.length}`); await rest();
    if (isPdf(f)) { const d = await loadDoc(f); flatten(d); for (const p of await out.copyPages(d, d.getPageIndices())) out.addPage(p); continue; }
    const b = await openImage(f); let c: HTMLCanvasElement;
    try { c = paint(b, 2600, true); } finally { b.close(); }
    const img = await out.embedJpg(await (await encode(c, "image/jpeg", 0.9)).arrayBuffer()), wide = c.width > c.height, w = c.width, h = c.height; free(c);
    if (fit === "photo") { const k = A4[1] / Math.max(w, h); out.addPage([w * k, h * k]).drawImage(img, { x: 0, y: 0, width: w * k, height: h * k }); continue; }
    const [W, H] = wide ? [A4[1], A4[0]] : A4, m = 24, k = Math.min((W - m * 2) / w, (H - m * 2) / h);
    out.addPage([W, H]).drawImage(img, { x: (W - w * k) / 2, y: (H - h * k) / 2, width: w * k, height: h * k });
  }
  say("저장하는 중"); await rest();
  return asPdf(out);
}

/** 고른 쪽만 (순서대로) — turn: 원래에서 더 돌린 각도. each면 한 쪽씩 따로 */
export async function pickPages(f: File, pages: { i: number; turn: number }[], each: boolean, say: Say): Promise<Out[]> {
  const { PDFDocument, degrees } = await lib(), src = await loadDoc(f), base = safeName(baseName(f.name)), list: Out[] = [];
  flatten(src);
  const make = async (part: typeof pages) => {
    const d = await PDFDocument.create();
    (await d.copyPages(src, part.map((x) => x.i))).forEach((p, k) => { if (part[k].turn) p.setRotation(degrees((p.getRotation().angle + part[k].turn) % 360)); d.addPage(p); });
    return asPdf(d);
  };
  if (!each) { say("만드는 중"); await rest(); return [{ name: `${base} (고른 쪽).pdf`, blob: await make(pages) }]; }
  for (let k = 0; k < pages.length; k++) { say(`나누는 중 ${k + 1}/${pages.length}`); await rest(); list.push({ name: `${base} ${String(pages[k].i + 1).padStart(3, "0")}쪽.pdf`, blob: await make([pages[k]]) }); }
  return list;
}

export async function pdfToPhotos(f: File, type: "jpeg" | "png", edge: number, say: Say): Promise<Out[]> {
  const doc = await openPdf(await f.arrayBuffer()), base = safeName(baseName(f.name)), list: Out[] = [];
  try {
    for (let i = 0; i < doc.numPages; i++) {
      say(`사진으로 바꾸는 중 ${i + 1}/${doc.numPages}쪽`);
      const c = await drawPdfPage(doc, i, edge);
      try { list.push({ name: `${base} ${String(i + 1).padStart(3, "0")}.${EXT[type]}`, blob: await encode(c, `image/${type}`, 0.92) }); } finally { free(c); }
    }
  } finally { void doc.destroy(); }
  return list;
}

export type Shrink = "clear" | "small" | "flat";
/** PDF 용량 줄이기 — clear·small은 안에 든 사진만 다시 줄이고(글자는 그대로), flat은 쪽마다 그림 한 장으로 바꾼다 */
export async function shrinkPdf(f: File, how: Shrink, say: Say): Promise<Blob> {
  if (how === "flat") {
    const { PDFDocument } = await lib(), out = await PDFDocument.create(), doc = await openPdf(await f.arrayBuffer());
    try {
      for (let i = 0; i < doc.numPages; i++) {
        say(`줄이는 중 ${i + 1}/${doc.numPages}쪽`);
        const v = (await doc.getPage(i + 1)).getViewport({ scale: 1 }), c = await drawPdfPage(doc, i, 1500);
        try { const img = await out.embedJpg(await (await encode(c, "image/jpeg", 0.6)).arrayBuffer()); out.addPage([v.width, v.height]).drawImage(img, { x: 0, y: 0, width: v.width, height: v.height }); } finally { free(c); }
      }
    } finally { void doc.destroy(); }
    return asPdf(out);
  }
  const { PDFArray, PDFDict, PDFName, PDFNumber, PDFRawStream } = await lib(), d = await loadDoc(f), ctx = d.context;
  const [edge, q] = how === "clear" ? [2000, 0.8] : [1300, 0.65], N = (s: string) => PDFName.of(s);
  const list = ctx.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.get(N("Subtype")) === N("Image")) as [any, Raw][];
  for (let i = 0; i < list.length; i++) {
    say(`사진 줄이는 중 ${i + 1}/${list.length}`); await rest();
    const [ref, o] = list[i], dict = o.dict, of = dict.lookup(N("Filter")), filter = of instanceof PDFArray ? (of.size() === 1 ? of.lookup(0) : null) : of;
    // 사진(JPG)만 — 인쇄용 4색이나 특별한 색 규칙이 있는 것은 색이 달라질 수 있어 건드리지 않는다
    if (filter !== N("DCTDecode") || dict.has(N("Decode")) || dict.lookup(N("Mask")) instanceof PDFArray) continue;
    const cs = dict.lookup(N("ColorSpace")); let ok = cs === N("DeviceRGB") || cs === N("DeviceGray");
    if (cs instanceof PDFArray && cs.lookup(0) === N("ICCBased")) { const icc: any = cs.lookup(1), n = icc?.dict?.lookup(N("N")); ok = n instanceof PDFNumber && (n.asNumber() === 3 || n.asNumber() === 1); }
    if (!ok) continue;
    let b: ImageBitmap; try { b = await createImageBitmap(new Blob([o.contents as BlobPart], { type: "image/jpeg" }), { imageOrientation: "none" }); } catch { continue; }
    const c = paint(b, edge, true); b.close();
    try {
      const small = new Uint8Array(await (await encode(c, "image/jpeg", q)).arrayBuffer());
      if (small.length > o.contents.length * 0.95) continue;
      const next = PDFDict.withContext(ctx);
      dict.entries().forEach(([k, v]) => { if (k !== N("DecodeParms") && k !== N("Length")) next.set(k, v); });
      next.set(N("Filter"), N("DCTDecode")); next.set(N("ColorSpace"), N("DeviceRGB")); next.set(N("BitsPerComponent"), PDFNumber.of(8)); next.set(N("Width"), PDFNumber.of(c.width)); next.set(N("Height"), PDFNumber.of(c.height));
      ctx.assign(ref, PDFRawStream.of(next, small));
    } finally { free(c); }
  }
  say("저장하는 중"); await rest();
  return asPdf(d);
}
