import { del } from "@vercel/blob";
import { connectDB } from "./mongodb";
import { SnsPost } from "@/models/SnsPost";
import { Team } from "@/models/Team";
import { badId, json, requireActiveUser } from "./api";
import { blobEnabled, PHOTO_PREFIX } from "./assignmentPhotos";
import { thumbPath } from "./photoResize";
import { getDepts } from "./dept";
import { notify } from "./notify";
import { User } from "@/models/User";
import { BOARD_ROLES, inTeam, isActive, isDeptLead, type SessionUser } from "./permissions";
import { cleanLook, KEEP_IDLE, MAX_SHOTS, kstDay, type Brand, type Person, type Shot, type SnsCard, type SnsDetail } from "./snsShared";

// SNS 관리 — 그 과 사람만 본다 (시스템 관리자는 전체). 만들기·고치기는 과원 누구나, 확정·로고는 과장·부과장
export const canSeeSns = (u: SessionUser, teamId: unknown) => isActive(u) && (u.role === "admin" || inTeam(u, String(teamId)));
export const canLeadSns = (u: SessionUser, teamId: unknown) => canSeeSns(u, teamId) && (u.role === "admin" || isDeptLead(u.role) || BOARD_ROLES.includes(u.role));
const canDelete = (u: SessionUser, d: any) => canLeadSns(u, d.teamId) || String(d.createdBy?._id ?? d.createdBy) === u.id;

/** 어느 과 것을 볼지 — 관리자만 고를 수 있고 나머지는 늘 자기 과 */
export async function snsTeam(u: SessionUser, asked?: string | null): Promise<string | null> {
  if (u.role !== "admin") return u.teamId ? String(u.teamId) : null;
  const depts = await getDepts();
  return depts.find((d) => d.id === asked)?.id ?? depts.find((d) => d.id === String(u.teamId))?.id ?? depts[0]?.id ?? null;
}

const iso = (d: any) => (d ? new Date(d).toISOString() : null);
export const cardOf = (d: any): SnsCard => ({
  id: String(d._id), title: d.title, cover: d.cover ?? "", status: d.status, asked: d.status === "draft" && !!d.askedAt, count: d.photos?.length ?? 0,
  by: d.createdBy?.name ?? "", updatedAt: iso(d.updatedAt)!, postedAt: iso(d.postedAt), postedBy: d.postedBy?.name ?? "", planOn: d.planOn ?? "", owner: d.owner?.name || d.createdBy?.name || "", link: d.link ?? "",
});
export const detailOf = (d: any, u: SessionUser): SnsDetail => ({
  ...cardOf(d), teamId: String(d.teamId), look: cleanLook(d.look), photos: (d.photos ?? []).map(shotOf), caption: d.caption ?? "", rev: d.rev, logo: d.logo ?? "", purged: !!d.purgedAt,
  consent: d.consent ? { name: d.consent.name ?? "", at: iso(d.consent.at)! } : null, approved: d.approvedBy ? { name: d.approvedBy.name ?? "", at: iso(d.approvedBy.at)! } : null,
  canApprove: canLeadSns(u, d.teamId), canDelete: canDelete(u, d), ownerId: String(d.owner?.by ?? d.createdBy?._id ?? ""),
});
const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const shotOf = (p: any): Shot => ({ pathname: p.pathname, src: p.src ?? "", mode: p.mode === "fill" || p.mode === "fit" ? p.mode : "auto", x: num(p.x, 0, 1, 0.5), y: num(p.y, 0, 1, 0.5), zoom: num(p.zoom, 1, 3, 1) });

/** 화면이 보낸 사진 목록 — 이 게시물에 올라온 파일만 받는다 */
export function cleanShots(v: unknown, files: string[]): Shot[] | null {
  if (!Array.isArray(v) || v.length > MAX_SHOTS) return null;
  const ok = new Set(files), out: Shot[] = [];
  for (const p of v) {
    if (!ok.delete(p?.pathname)) return null; // 없는 파일이거나 두 번 나온 것
    const src = typeof p.src === "string" && p.src.startsWith(PHOTO_PREFIX) && p.src.length < 200 ? p.src : "";
    out.push(shotOf({ ...p, src }));
  }
  return out;
}

export async function brandOf(teamId: string, u: SessionUser): Promise<Brand> {
  const t: any = await Team.findById(teamId).select("name sns").lean();
  return { teamId, teamName: t?.name ?? "", logo: t?.sns?.logo ?? "", look: cleanLook(t?.sns?.look), tags: t?.sns?.tags ?? "", canEdit: canLeadSns(u, teamId) };
}

/** 로그인·권한을 확인하고 게시물을 찾는다 */
export async function openPost(id: string): Promise<{ user: SessionUser; post: any; error: null } | { user: null; post: null; error: Response }> {
  const no = (error: Response) => ({ user: null, post: null, error });
  const bad = badId(id); if (bad) return no(bad);
  const { user, error } = await requireActiveUser();
  if (error) return no(error);
  await connectDB();
  const post: any = await SnsPost.findById(id).populate("createdBy", "name").lean();
  if (!post || !canSeeSns(user, post.teamId)) return no(json({ error: "게시물이 없어요. 지워졌거나 다른 과 게시물이에요." }, 404));
  return { user, post, error: null };
}

export async function deleteFiles(paths: string[]) {
  if (!paths.length) return;
  if (!blobEnabled()) throw new Error("저장소 미연결");
  await del([...paths, ...paths.map(thumbPath)]);
}

/** 올린 게시물의 사진 파일 지우기 — 작은 표지·글·링크는 남긴다. 실패하면 30분 크론이 다시 한다 */
export async function purgePosted(d: any) {
  try {
    await deleteFiles(d.files ?? []);
    await SnsPost.updateOne({ _id: d._id, status: "posted" }, { $set: { purgedAt: new Date(), files: [] } }, { timestamps: false });
    return true;
  } catch (e) { console.error("[sns] 사진 정리 실패:", e); return false; }
}

/** 사진 파일 정리 (30분 크론) — 올렸는데 못 지운 것, 그리고 7일 동안 고치지 않았고 올릴 날도 7일 지난 것.
 *  올리지 않은 것은 글을 남기고 '만드는 중'으로 돌린다 (사진만 다시 넣으면 된다) */
export async function purgeSns(now = new Date()) {
  const cut = new Date(+now - KEEP_IDLE * 86_400_000);
  let n = 0;
  for (const d of (await SnsPost.find({ status: "posted", purgedAt: null }).select("files").limit(20).lean()) as any[]) if (await purgePosted(d)) n++;
  const idle = { status: { $ne: "posted" }, "files.0": { $exists: true }, updatedAt: { $lte: cut }, planOn: { $lte: kstDay(cut) } }; // planOn이 비면 "" — 늘 앞선다
  for (const d of (await SnsPost.find(idle).select("files").limit(20).lean()) as any[]) {
    // 게시물에서 먼저 빼고 파일을 지운다 — 그 사이 누가 고쳤으면 그대로 둔다
    const r = await SnsPost.updateOne({ _id: d._id, ...idle }, { $set: { ...NO_PHOTOS }, $inc: { rev: 1 } }, { timestamps: false });
    if (!r.matchedCount) continue;
    try { await deleteFiles(d.files); await SnsPost.updateOne({ _id: d._id }, { $pull: { files: { $in: d.files } } }, { timestamps: false }); n++; } catch (e) { console.error("[sns] 사진 정리 실패:", e); }
  }
  return n;
}
/** 사진이 없어진 게시물 — 사진을 다시 넣고 확인·확정도 다시 받는다 */
export const NO_PHOTOS = { status: "draft", photos: [], consent: null, askedAt: null, approvedBy: null, logo: "" };

/** 올릴 사람으로 고를 수 있는 사람 — 그 과의 활동 중인 사람 */
export async function snsPeople(teamId: unknown): Promise<Person[]> {
  return ((await User.find({ teamId, status: "active" }).select("name").sort({ name: 1 }).lean()) as any[]).map((p) => ({ id: String(p._id), name: p.name }));
}

export const REMIND_HOUR = 9;
/** 오늘 올리기로 한 게시물 — 올릴 사람에게 아침 9시 뒤 한 번 (30분 크론) */
export async function sendSnsReminders(now = new Date()) {
  const today = kstDay(now), hour = new Date(+now + 9 * 3600_000).getUTCHours();
  if (hour < REMIND_HOUR || hour >= 21) return 0;
  const list: any[] = await SnsPost.find({ planOn: today, status: { $ne: "posted" }, remindedOn: { $ne: today } }).select("title status teamId createdBy owner").lean();
  let n = 0;
  for (const d of list) {
    const claim = await SnsPost.updateOne({ _id: d._id, planOn: today, status: { $ne: "posted" }, remindedOn: { $ne: today } }, { $set: { remindedOn: today } }, { timestamps: false });
    if (!claim.modifiedCount) continue;
    // 올릴 사람이 과를 옮겼거나 쉬고 있으면 과장·부과장에게
    const who = String(d.owner?.by ?? d.createdBy);
    let to: string[] = (await User.exists({ _id: who, status: "active", $or: [{ teamId: d.teamId }, { role: "admin" }] })) ? [who] : [];
    if (!to.length) to = ((await User.find({ teamId: d.teamId, status: "active", role: { $in: ["leader", "vice_leader"] } }).select("_id").lean()) as any[]).map((x) => String(x._id));
    await notify(to, { type: "sns", title: `📸 오늘 SNS에 올리는 날 — ${d.title}`, body: d.status === "ready" ? "확정된 게시물이에요. 사진을 저장해서 올리고 [인스타에 올렸어요]를 눌러 주세요." : "아직 확정 전이에요. 마무리하고 확정을 받아 주세요.", link: `/sns/${d._id}` });
    n++;
  }
  return n;
}
