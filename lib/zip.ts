// 압축 파일 만들기 — JPG는 이미 압축돼 있어 묶기만 한다 (무압축 zip). 파일 이름은 UTF-8
const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Uint8Array) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export async function zip(files: { name: string; blob: Blob }[]): Promise<Blob> {
  const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const body: BlobPart[] = [], list: BlobPart[] = [];
  let at = 0, listed = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.name), size = f.blob.size, sum = crc(new Uint8Array(await f.blob.arrayBuffer()));
    const common = (v: DataView, o: number) => { v.setUint16(o, 20, true); v.setUint16(o + 2, 0x0800, true); v.setUint16(o + 6, time, true); v.setUint16(o + 8, date, true); v.setUint32(o + 10, sum, true); v.setUint32(o + 14, size, true); v.setUint32(o + 18, size, true); v.setUint16(o + 22, name.length, true); };
    const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); common(h, 4);
    const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); common(c, 6); c.setUint32(42, at, true);
    body.push(h.buffer as ArrayBuffer, name, f.blob); list.push(c.buffer as ArrayBuffer, name);
    at += 30 + name.length + size; listed += 46 + name.length;
  }
  const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, listed, true); e.setUint32(16, at, true);
  return new Blob([...body, ...list, e.buffer as ArrayBuffer], { type: "application/zip" });
}
