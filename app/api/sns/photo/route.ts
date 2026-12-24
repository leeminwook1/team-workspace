import { get, put } from "@vercel/blob";
import { json, requireActiveUser } from "@/lib/api";
import { blobEnabled } from "@/lib/assignmentPhotos";
import { toJpeg, thumbPath, THUMB_EDGE } from "@/lib/photoResize";
import { canSeeSns } from "@/lib/sns";

export const dynamic = "force-dynamic";
const cache = { "Cache-Control": "private, max-age=604800, immutable", "X-Content-Type-Options": "nosniff" };
const read = async (p: string) => { const r = await get(p, { access: "private" }).catch(() => null); return r && r.statusCode === 200 ? r.stream : null; };

// GET /api/sns/photo?p=[&s=thumb] — 게시물 사진·로고. 경로에 과가 적혀 있어 그것으로 권한을 본다
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const q = new URL(req.url).searchParams, p = q.get("p") ?? "";
  const m = /^sns\/([0-9a-f]{24})\/(logo|[0-9a-f]{24})\/[\w-]+\.(png|jpg)$/.exec(p);
  if (!m || !canSeeSns(user, m[1])) return json({ error: "사진을 볼 수 없어요." }, 404);
  if (!blobEnabled()) return json({ error: "저장소 미연결" }, 503);
  if (q.get("s") === "thumb" && m[3] === "jpg") {
    const tp = thumbPath(p), hit = await read(tp);
    if (hit) return new Response(hit, { headers: { "Content-Type": "image/jpeg", ...cache } });
    const orig = await read(p);
    if (!orig) return json({ error: "사진을 찾을 수 없어요." }, 404);
    const buf = Buffer.from(await new Response(orig).arrayBuffer());
    const small = await toJpeg(buf, THUMB_EDGE, 72).catch(() => null);
    if (small) await put(tp, small, { access: "private", contentType: "image/jpeg", addRandomSuffix: false, allowOverwrite: true } as any).catch(() => {});
    return new Response(new Uint8Array(small ?? buf), { headers: { "Content-Type": "image/jpeg", ...cache } });
  }
  const body = await read(p);
  return body ? new Response(body, { headers: { "Content-Type": m[3] === "png" ? "image/png" : "image/jpeg", ...cache } }) : json({ error: "사진을 찾을 수 없어요." }, 404);
}
