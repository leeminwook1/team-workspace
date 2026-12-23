/** 사진 파일의 촬영 정보(EXIF)를 읽어 설명 칸에 넣을 글로 — "EOS R6 · f/2.8 · 1/125초 · ISO 200 · 85mm". 읽을 수 없으면 빈 글.
 *  올릴 때 사진을 줄이면 촬영 정보가 사라지므로 그 전에 읽는다. 위치 정보는 읽지 않는다 */
export async function exifCaption(file: Blob): Promise<string> {
  try { return captionOf(await file.slice(0, 256 * 1024).arrayBuffer()); } catch { return ""; }
}
export function captionOf(buf: ArrayBuffer): string {
  const v = new DataView(buf);
  if (v.byteLength < 12 || v.getUint16(0) !== 0xffd8) return "";
  let p = 2;
  while (p + 10 < v.byteLength && v.getUint8(p) === 0xff) {
    const mk = v.getUint8(p + 1), len = v.getUint16(p + 2);
    if (mk === 0xda) return "";
    if (mk === 0xe1 && v.getUint32(p + 4) === 0x45786966) return read(v, p + 10);
    p += 2 + len;
  }
  return "";
}
function read(v: DataView, base: number): string {
  const le = v.getUint16(base) === 0x4949;
  const u16 = (o: number) => v.getUint16(base + o, le), u32 = (o: number) => v.getUint32(base + o, le);
  const tags = (at: number) => {
    const m = new Map<number, number>();
    for (let i = 0, n = u16(at); i < n; i++) m.set(u16(at + 2 + i * 12), at + 2 + i * 12);
    return m;
  };
  const root = tags(u32(4)), ptr = root.get(0x8769);
  // 카메라 이름 — "Canon EOS R6"처럼 앞에 붙은 회사 이름은 뺀다
  const me = root.get(0x0110);
  let model = "";
  if (me !== undefined) for (let i = 0, n = Math.min(u32(me + 4), 40), o = n > 4 ? u32(me + 8) : me + 8; i < n; i++) { const ch = v.getUint8(base + o + i); if (!ch) break; model += String.fromCharCode(ch); }
  model = model.replace(/[^\x20-\x7e]/g, "").replace(/^(canon|nikon|sony|fujifilm|olympus|panasonic|leica)\s+(corporation\s+)?/i, "").trim();
  if (ptr === undefined) return "";
  const t = tags(u32(ptr + 8));
  const rat = (tag: number) => { const e = t.get(tag); if (e === undefined) return 0; const o = u32(e + 8), b = u32(o + 4); return b ? u32(o) / b : 0; };
  const f = rat(0x829d), s = rat(0x829a), mm = rat(0x920a), ie = t.get(0x8827);
  const iso = ie === undefined ? 0 : u16(ie + 2) === 3 ? u16(ie + 8) : u32(ie + 8);
  const out = [f && `f/${Math.round(f * 10) / 10}`, s && (s >= 1 ? `${Math.round(s * 10) / 10}초` : `1/${Math.round(1 / s)}초`), iso && `ISO ${iso}`, mm && `${Math.round(mm)}mm`].filter(Boolean);
  return out.length >= 2 ? [model, ...out].filter(Boolean).join(" · ") : "";
}
