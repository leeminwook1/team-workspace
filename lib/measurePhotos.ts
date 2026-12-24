import { get } from "@vercel/blob";
import sharp from "sharp";
import { PhotoMeasure } from "@/models/PhotoMeasure";
import { blobEnabled } from "./assignmentPhotos";
import { measure, type Measure } from "./photoCheck";

// 과제 사진 재기 (서버) — 휴대폰이 원본을 모두 내려받지 않게 서버에서 한 번만 재고 숫자를 남긴다.
// 화면의 자동 피드백(components/assignments/PhotoCheck.tsx)과 같은 함수·같은 크기(긴 변 1024px)로 잰다.
const VERSION = 1, EDGE = 1024, LANES = 3;

export async function measureBuffer(buf: Buffer): Promise<Measure> {
  const { data, info } = await sharp(buf, { failOn: "none" }).rotate()
    .resize({ width: EDGE, height: EDGE, fit: "inside", withoutEnlargement: true, kernel: "cubic" })
    .toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return measure(data, info.width, info.height);
}

/** 잰 값 모으기. limit > 0 이면 아직 안 잰 사진을 그만큼 재고, 남은 장수를 함께 돌려준다 */
export async function measuresOf(paths: string[], limit = 0): Promise<{ by: Map<string, Measure>; left: number }> {
  const uniq = Array.from(new Set(paths));
  const have: any[] = await PhotoMeasure.find({ pathname: { $in: uniq }, v: VERSION }).select("pathname m").lean();
  const by = new Map<string, Measure>(), seen = new Set<string>();
  for (const d of have) { seen.add(d.pathname); if (d.m) by.set(d.pathname, d.m); }
  const todo = uniq.filter((p) => !seen.has(p));
  if (!blobEnabled()) return { by, left: 0 };
  const now = todo.slice(0, limit);
  let done = 0, next = 0;
  const lane = async () => {
    for (let i = next++; i < now.length; i = next++) {
      const pathname = now[i];
      try {
        const r = await get(pathname, { access: "private" });
        let m: Measure | null = null;
        if (r && r.statusCode === 200) {
          const buf = Buffer.from(await new Response(r.stream).arrayBuffer());
          m = await measureBuffer(buf).catch(() => null); // 깨진 사진은 다시 재지 않는다
        }
        await PhotoMeasure.updateOne({ pathname }, { $set: { v: VERSION, m } }, { upsert: true });
        if (m) by.set(pathname, m);
        done++;
      } catch (e) {
        console.error("[photo measure] 재지 못함:", e); // 저장소·연결 문제 — 다음에 다시
      }
    }
  };
  await Promise.all(Array.from({ length: LANES }, lane));
  return { by, left: todo.length - done };
}
