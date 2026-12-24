import crypto from "crypto";
import { del, put } from "@vercel/blob";
import { SnsPost } from "@/models/SnsPost";
import { json, limitWrites } from "@/lib/api";
import { blobEnabled } from "@/lib/assignmentPhotos";
import { openPost } from "@/lib/sns";

export const dynamic = "force-dynamic";

// POST (jpg 본문) — 사진 한 장 올리기. 목록에 넣는 것은 PUT /api/sns/[id]
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const { user, post, error } = await openPost(params.id);
  if (error) return error;
  if (!blobEnabled()) return json({ error: "사진 저장소가 연결되지 않았어요. 관리자에게 문의해 주세요." }, 503);
  if (post.status !== "draft") return json({ error: "확정한 게시물이에요. [고치기]를 누른 뒤 넣어 주세요." }, 409);
  const limited = (await limitWrites(`sns-photo:${user.id}`, 120, 10 * 60_000)) ?? (await limitWrites(`sns-photo-day:${user.id}`, 400, 86_400_000));
  if (limited) return limited;
  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length > 4 * 1024 * 1024) return json({ error: "사진 용량이 너무 커요 (최대 4MB)." }, 400);
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff) return json({ error: "사진 파일이 아니에요." }, 400);
  const pathname = `sns/${post.teamId}/${post._id}/${Date.now()}-${crypto.randomBytes(6).toString("hex")}.jpg`;
  // 이름을 먼저 적어 두고 올린다 — 올리다 끊겨도 게시물을 지울 때 함께 지워진다
  const r = await SnsPost.updateOne({ _id: post._id, status: "draft", "files.59": { $exists: false } }, { $push: { files: pathname } }); // 고친 때도 바뀐다 — 넣는 중에 정리되지 않게
  if (!r.matchedCount) return json({ error: "이 게시물에는 더 올릴 수 없어요. 새 게시물로 만들어 주세요." }, 400);
  await put(pathname, buf, { access: "private", contentType: "image/jpeg", addRandomSuffix: false });
  if (!(await SnsPost.exists({ _id: post._id }))) { await del(pathname).catch(() => {}); return json({ error: "게시물이 지워졌어요." }, 404); }
  return json({ pathname }, 201);
}
