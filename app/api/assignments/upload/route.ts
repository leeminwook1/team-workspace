import crypto from "crypto";
import { put } from "@vercel/blob";
import { requireActiveUser, json } from "@/lib/api";
import { rateLimit } from "@/lib/rateLimit";
import { connectDB } from "@/lib/mongodb";
import { blobEnabled, ownPrefix } from "@/lib/assignmentPhotos";

// POST /api/assignments/upload — 과제 사진 1장 업로드 (multipart "file")
// 클라이언트에서 긴 변 2000px JPEG로 줄여 보내므로 보통 1MB 이하. 함수 본문 한도(4.5MB) 안쪽으로 제한.
const MAX_BYTES = 4 * 1024 * 1024;

export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!blobEnabled()) return json({ error: "사진 저장소가 아직 연결되지 않았습니다. 관리자에게 문의해주세요." }, 503);

  await connectDB();
  const rl = await rateLimit(`asg-upload:${user.id}`, 120, 10 * 60 * 1000);
  if (!rl.ok) return json({ error: "업로드가 너무 잦아요. 잠시 후 다시 시도해주세요." }, 429);

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return json({ error: "사진 파일이 없습니다." }, 400);
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return json({ error: "JPG·PNG·WEBP 사진만 올릴 수 있어요." }, 400);
  if (file.size > MAX_BYTES) return json({ error: "사진 용량이 너무 커요 (최대 4MB)." }, 400);
  // 하루 상한 — 저장소 용량·비용 남용 방지 (보안 점검 2026-12-15)
  const day = await rateLimit(`asg-upload-day:${user.id}`, 400, 24 * 60 * 60 * 1000);
  if (!day.ok) return json({ error: "오늘 올릴 수 있는 사진 수를 넘었어요. 내일 다시 시도해주세요." }, 429);
  // 실제 내용이 그 형식인지 — 브라우저가 보낸 형식(type)만 믿지 않는다
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const isJpg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  const isWebp = String.fromCharCode(...Array.from(head.slice(0, 4))) === "RIFF" && String.fromCharCode(...Array.from(head.slice(8, 12))) === "WEBP";
  const okMagic = file.type === "image/png" ? isPng : file.type === "image/webp" ? isWebp : isJpg;
  if (!okMagic) return json({ error: "사진 파일이 아니에요." }, 400);

  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const pathname = `${ownPrefix(user.id)}${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${ext}`;
  await put(pathname, file, { access: "private", contentType: file.type, addRandomSuffix: false });

  return json({ pathname }, 201);
}
