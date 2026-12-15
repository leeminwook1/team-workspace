import { get, put } from "@vercel/blob";
import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import { json, requireActiveUser, badId } from "@/lib/api";
import { blobEnabled } from "@/lib/assignmentPhotos";
import { isImage, isPdf } from "@/lib/eventFiles";
import { toJpeg, thumbPath, THUMB_EDGE } from "@/lib/photoResize";

export const dynamic = "force-dynamic";

// GET /api/events/:id/file?f=<fileId>[&s=thumb] — 행사 자료 보기·받기 (로그인한 사람 모두 — 행사는 모든 과가 본다)
//  · 이미지·PDF는 브라우저에서 바로 열고, 그 밖의 파일은 내려받기
//  · s=thumb: 이미지 썸네일(480px, 처음 볼 때 만들어 저장)
export async function GET(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { error } = await requireActiveUser();
  if (error) return error;
  if (!blobEnabled()) return json({ error: "저장소 미연결" }, 503);
  const sp = new URL(req.url).searchParams;
  await connectDB();
  const ev: any = await Event.findOne({ _id: params.id, deletedAt: null }).select("files").lean();
  const f = (ev?.files ?? []).find((x: any) => String(x._id) === sp.get("f"));
  if (!f || f.kind !== "file" || !f.pathname) return json({ error: "자료를 찾을 수 없어요." }, 404);
  const cache = { "Cache-Control": "private, max-age=604800, immutable" };

  if (sp.get("s") === "thumb" && isImage(f.contentType)) {
    const tp = thumbPath(f.pathname);
    const hit = await get(tp, { access: "private" }).catch(() => null);
    if (hit && hit.statusCode === 200) return new Response(hit.stream, { headers: { "Content-Type": "image/jpeg", ...cache } });
    const orig = await get(f.pathname, { access: "private" }).catch(() => null);
    if (orig && orig.statusCode === 200) {
      try {
        const small = await toJpeg(Buffer.from(await new Response(orig.stream).arrayBuffer()), THUMB_EDGE, 72);
        await put(tp, small, { access: "private", contentType: "image/jpeg", addRandomSuffix: false, allowOverwrite: true } as any).catch(() => {});
        return new Response(new Uint8Array(small), { headers: { "Content-Type": "image/jpeg", ...cache } });
      } catch { /* 원본으로 */ }
    }
  }
  const r = await get(f.pathname, { access: "private" }).catch(() => null);
  if (!r || r.statusCode !== 200) return json({ error: "파일을 찾을 수 없어요." }, 404);
  // 올릴 때 브라우저가 보낸 형식을 그대로 믿지 않는다 — 그림·PDF만 그 형식으로, 나머지는 내려받기 전용 (보안 점검 2026-12-15)
  const inline = (isImage(f.contentType) && !/svg/i.test(f.contentType)) || isPdf(f.contentType);
  return new Response(r.stream, {
    headers: {
      "Content-Type": inline ? f.contentType : "application/octet-stream",
      ...(isPdf(f.contentType) ? {} : { "Content-Security-Policy": "sandbox" }), // PDF는 sandbox면 크롬 뷰어가 안 열림
      "X-Content-Type-Options": "nosniff",
      "Content-Disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
      ...cache,
    },
  });
}
