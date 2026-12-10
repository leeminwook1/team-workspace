import { get, put } from "@vercel/blob";
import { toJpeg, thumbPath, THUMB_EDGE } from "@/lib/photoResize";
import { connectDB } from "@/lib/mongodb";
import { Assignment, Submission } from "@/models/Assignment";
import { requireActiveUser, json } from "@/lib/api";
import { canViewAssignment } from "@/lib/permissions";
import { blobEnabled, ownPrefix, PHOTO_PREFIX } from "@/lib/assignmentPhotos";

// GET /api/assignments/photo?p=<pathname>[&s=thumb] — private 사진 스트리밍
//  · s=thumb: 목록·그리드용 작은 사진(긴 변 480px). 처음 볼 때 만들어 thumbs/에 저장해 두고 다음부터 그대로 준다 (예전 사진도)
// 허용: 본인 업로드분(저장 전 미리보기) 또는 그 사진이 속한 과제의 팀을 볼 수 있는 사람
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!blobEnabled()) return json({ error: "저장소 미연결" }, 503);

  const p = new URL(req.url).searchParams.get("p") ?? "";
  if (!p.startsWith(PHOTO_PREFIX) || p.includes("..")) return json({ error: "잘못된 요청입니다." }, 400);

  if (!p.startsWith(ownPrefix(user.id))) {
    await connectDB();
    let teamId: string | null = null;
    const a: any = await Assignment.findOne({ "references.pathname": p }).select("teamId").lean();
    if (a) teamId = String(a.teamId);
    else {
      const s: any = await Submission.findOne({ $or: [{ "photos.pathname": p }, { "myRefs.pathname": p }] }).select("assignmentId").lean();
      if (s) {
        const sa: any = await Assignment.findById(s.assignmentId).select("teamId").lean();
        if (sa) teamId = String(sa.teamId);
      }
    }
    if (!teamId || !canViewAssignment(user, teamId)) return json({ error: "사진을 볼 권한이 없습니다." }, 404);
  }

  const cache = { "Cache-Control": "private, max-age=604800, immutable" };
  if (new URL(req.url).searchParams.get("s") === "thumb") {
    const tp = thumbPath(p);
    const hit = await get(tp, { access: "private" }).catch(() => null);
    if (hit && hit.statusCode === 200) return new Response(hit.stream, { headers: { "Content-Type": "image/jpeg", ...cache } });
    const orig = await get(p, { access: "private" }).catch(() => null);
    if (!orig || orig.statusCode !== 200) return json({ error: "사진을 찾을 수 없습니다." }, 404);
    try {
      const buf = Buffer.from(await new Response(orig.stream).arrayBuffer());
      const small = await toJpeg(buf, THUMB_EDGE, 72);
      await put(tp, small, { access: "private", contentType: "image/jpeg", addRandomSuffix: false, allowOverwrite: true } as any).catch(() => {});
      return new Response(new Uint8Array(small), { headers: { "Content-Type": "image/jpeg", ...cache } });
    } catch {
      // 줄이기 실패 — 원본으로
    }
  }

  const result = await get(p, { access: "private" });
  if (!result || result.statusCode !== 200) return json({ error: "사진을 찾을 수 없습니다." }, 404);

  return new Response(result.stream, {
    headers: {
      "Content-Type": result.blob.contentType ?? "image/jpeg",
      // pathname은 업로드마다 고유(덮어쓰기 없음) → 브라우저에 오래 캐시해도 안전, 공유 캐시는 금지
      "Cache-Control": "private, max-age=604800, immutable",
    },
  });
}
