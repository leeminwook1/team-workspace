import crypto from "crypto";
import sharp from "sharp";
import { put } from "@vercel/blob";
import { connectDB } from "@/lib/mongodb";
import { SnsPost } from "@/models/SnsPost";
import { Team } from "@/models/Team";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { blobEnabled } from "@/lib/assignmentPhotos";
import { touchChanged } from "@/lib/changes";
import { canLeadSns, deleteFiles, snsTeam } from "@/lib/sns";

export const dynamic = "force-dynamic";

async function swap(teamId: string, logo: string) {
  const before: any = await Team.findOneAndUpdate({ _id: teamId }, { $set: { "sns.logo": logo } }).select("sns").lean();
  const old = before?.sns?.logo;
  // 이 로고로 확정한 게시물이 있으면 남겨 둔다
  if (old && !(await SnsPost.exists({ logo: old }))) await deleteFiles([old]).catch((e) => console.error("[sns] 예전 로고 삭제 실패:", e));
  await touchChanged("sns");
}

// POST /api/sns/logo?team= (png 본문) — 과 로고. JPG로 바꾸면 투명한 배경이 사라지므로 PNG로만 받는다
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!blobEnabled()) return json({ error: "사진 저장소가 연결되지 않았어요. 관리자에게 문의해 주세요." }, 503);
  await connectDB();
  const teamId = await snsTeam(user, new URL(req.url).searchParams.get("team"));
  if (!teamId || !canLeadSns(user, teamId)) return json({ error: "과장·부과장만 바꿀 수 있어요." }, 403);
  const limited = await limitWrites(`sns-logo:${user.id}`, 20, 60 * 60_000);
  if (limited) return limited;
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length || buf.length > 3 * 1024 * 1024) return json({ error: "로고 파일이 너무 커요. 3MB까지 올릴 수 있어요." }, 400);
  let png: Buffer;
  try {
    const img = sharp(buf, { limitInputPixels: 4000 * 4000 });
    if ((await img.metadata()).format !== "png") throw 0;
    png = await img.resize({ width: 1200, height: 1200, fit: "inside", withoutEnlargement: true }).png().toBuffer();
  } catch { return json({ error: "로고로 쓸 수 없는 파일이에요. PNG로 올려 주세요." }, 400); }
  const pathname = `sns/${teamId}/logo/${Date.now()}-${crypto.randomBytes(6).toString("hex")}.png`;
  await put(pathname, png, { access: "private", contentType: "image/png", addRandomSuffix: false });
  await swap(teamId, pathname);
  return json({ logo: pathname }, 201);
}

// DELETE /api/sns/logo?team= — 임시 로고(과 이름)로 되돌리기
export async function DELETE(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const teamId = await snsTeam(user, new URL(req.url).searchParams.get("team"));
  if (!teamId || !canLeadSns(user, teamId)) return json({ error: "과장·부과장만 바꿀 수 있어요." }, 403);
  await swap(teamId, "");
  return json({});
}
