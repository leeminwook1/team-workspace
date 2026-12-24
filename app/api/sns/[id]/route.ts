import { SnsPost } from "@/models/SnsPost";
import { User } from "@/models/User";
import { json } from "@/lib/api";
import { touchChanged } from "@/lib/changes";
import { notify } from "@/lib/notify";
import { brandOf, canLeadSns, cleanShots, deleteFiles, detailOf, NO_PHOTOS, openPost, purgePosted, REMIND_HOUR, snsPeople } from "@/lib/sns";
import { cleanLook, instaLink, isDay, kstDay, MAX_CAPTION } from "@/lib/snsShared";

export const dynamic = "force-dynamic";
type P = { params: { id: string } };
const STALE = "그 사이 다른 사람이 고쳤어요. 새 내용을 확인한 뒤 다시 해 주세요.";

export async function GET(_: Request, { params }: P) {
  const { user, post, error } = await openPost(params.id);
  if (error) return error;
  return json({ post: detailOf(post, user), brand: await brandOf(String(post.teamId), user), people: await snsPeople(post.teamId) });
}

// PUT { rev, title, look, photos, caption, cover } — 만드는 중인 게시물 저장
export async function PUT(req: Request, { params }: P) {
  const { user, post, error } = await openPost(params.id);
  if (error) return error;
  const b = await req.json().catch(() => null);
  const photos = cleanShots(b?.photos, post.files ?? []);
  const title = String(b?.title ?? "").trim().slice(0, 80);
  if (!photos) return json({ error: "사진 목록이 맞지 않아요. 새로고침한 뒤 다시 해 주세요." }, 400);
  if (!title) return json({ error: "제목을 적어 주세요." }, 400);
  const cover = typeof b?.cover === "string" && b.cover.length < 60_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(b.cover) ? b.cover : photos.length ? post.cover : "";
  const had = new Set((post.photos ?? []).map((p: any) => p.pathname)), keep = new Set(photos.map((p) => p.pathname));
  const added = photos.some((p) => !had.has(p.pathname));
  const gone = Array.from(had).filter((p) => !keep.has(p as any)) as string[];
  const d: any = await SnsPost.findOneAndUpdate(
    { _id: post._id, status: "draft", rev: b?.rev },
    // 고치면 확인 요청은 거두고, 새 사진이 들어오면 찍힌 분 확인도 다시 받는다
    { $set: { title, photos, cover, look: cleanLook(b?.look), caption: String(b?.caption ?? "").slice(0, MAX_CAPTION), askedAt: null, ...(added ? { consent: null } : {}) }, $inc: { rev: 1 }, ...(gone.length ? { $pull: { files: { $in: gone } } } : {}) },
    { new: true }
  ).populate("createdBy", "name").lean();
  if (!d) return json({ error: STALE }, 409);
  await deleteFiles(gone).catch((e) => console.error("[sns] 뺀 사진 삭제 실패:", e));
  await touchChanged("sns");
  return json({ post: detailOf(d, user) });
}

// PATCH { action, rev } — consent(on) · ask · approve · reopen · posted(link, on) · unpost · plan(on, owner)
export async function PATCH(req: Request, { params }: P) {
  const { user, post, error } = await openPost(params.id);
  if (error) return error;
  const b = await req.json().catch(() => null), now = new Date(), me = { by: user.id, name: user.name ?? "", at: now };
  const lead = canLeadSns(user, post.teamId), link = `/sns/${post._id}`, maker = String(post.createdBy?._id ?? "");
  if (b?.action === "plan") { // 올릴 날·올릴 사람 — 내용이 아니므로 확정은 풀리지 않는다
    const on = b.on || "", today = kstDay(), id = String(b.owner ?? "");
    if (on && (!isDay(on) || (on < today && on !== post.planOn))) return json({ error: "오늘이나 앞으로의 날짜를 골라 주세요." }, 400);
    const who = (await snsPeople(post.teamId)).find((p) => p.id === id) ?? (id === maker ? { id, name: post.createdBy?.name ?? "" } : null);
    if (!who) return json({ error: "올릴 사람을 다시 골라 주세요. 우리 과 사람만 고를 수 있어요." }, 400);
    const late = on === today && new Date(+now + 9 * 3600_000).getUTCHours() >= REMIND_HOUR; // 오늘 아침 알림 때가 지났으면 보내지 않는다
    const moved = on !== (post.planOn ?? "") || who.id !== String(post.owner?.by ?? maker);
    const p: any = await SnsPost.findOneAndUpdate({ _id: post._id, status: { $ne: "posted" } }, { $set: { planOn: on, owner: { by: who.id, name: who.name }, ...(moved ? { remindedOn: late ? on : "" } : {}) } }, { new: true, timestamps: false }).populate("createdBy", "name").lean();
    if (!p) return json({ error: STALE }, 409);
    await touchChanged("sns");
    if (on && moved && who.id !== user.id) await notify([who.id], { type: "sns", title: `📸 SNS 올릴 날이 정해졌어요 — ${p.title}`, body: `${Number(on.slice(5, 7))}월 ${Number(on.slice(8))}일에 올려 주세요.${late ? "" : " 그날 아침에 다시 알려 드릴게요."}`, link });
    return json({ post: detailOf(p, user) });
  }
  let from: string, set: Record<string, unknown>;
  switch (b?.action) {
    case "consent": from = "draft"; set = { consent: b.on ? me : null, askedAt: null }; break;
    case "ask": case "approve":
      if (b.action === "approve" && !lead) return json({ error: "확정은 과장·부과장이 할 수 있어요." }, 403);
      if (!post.photos?.length) return json({ error: "사진을 먼저 넣어 주세요." }, 400);
      if (!post.consent) return json({ error: "찍힌 분께 확인했는지 먼저 체크해 주세요." }, 400);
      from = "draft";
      set = b.action === "ask" ? { askedAt: now } : { status: "ready", approvedBy: me, askedAt: null, logo: (await brandOf(String(post.teamId), user)).logo };
      break;
    case "reopen": from = "ready"; set = { status: "draft", approvedBy: null, logo: "" }; break;
    case "unpost": // 잘못 누른 올림 되돌리기 — 사진은 이미 지웠으므로 글만 살려 '만드는 중'으로
      from = "posted"; set = { ...NO_PHOTOS, purgedAt: null, postedAt: null, markedAt: null, postedBy: null, link: "" }; break;
    case "posted": {
      const url = b.link ? instaLink(b.link) : "";
      if (url === null) return json({ error: "인스타그램 게시물 주소(https://www.instagram.com/…)를 넣어 주세요." }, 400);
      const today = kstDay(), on = b.on || (post.postedAt ? kstDay(post.postedAt) : today);
      if (!isDay(on) || on > today) return json({ error: "올린 날은 오늘이나 지난 날짜로 골라 주세요." }, 400);
      from = post.status === "posted" ? "posted" : "ready"; // 올린 뒤에도 날짜·주소는 고칠 수 있다
      const at = post.postedAt && kstDay(post.postedAt) === on ? post.postedAt : on === today ? now : new Date(`${on}T12:00:00+09:00`);
      set = { status: "posted", link: url, postedAt: at, ...(from === "ready" ? { markedAt: now, postedBy: { by: user.id, name: user.name ?? "" } } : {}) };
      break;
    }
    default: return json({ error: "잘못된 요청입니다." }, 400);
  }
  let d: any = await SnsPost.findOneAndUpdate({ _id: post._id, status: from, rev: b.rev, ...(b.action === "ask" || b.action === "approve" ? { consent: { $ne: null } } : {}) }, { $set: set, $inc: { rev: 1 } }, { new: true }).populate("createdBy", "name").lean();
  if (!d) return json({ error: STALE }, 409);
  if (b.action === "posted" && from === "ready" && (await purgePosted(d))) d = { ...d, purgedAt: now, files: [] }; // 올렸으면 사진은 더 두지 않는다
  await touchChanged("sns");
  if (b.action === "ask") {
    const leads: any[] = await User.find({ teamId: post.teamId, status: "active", role: { $in: ["leader", "vice_leader"] }, _id: { $ne: user.id } }).select("_id").lean();
    await notify(leads.map((x) => x._id), { type: "sns", title: `📸 SNS 게시물 확인 — ${d.title}`, body: `${user.name ?? ""} 님이 사진 ${d.photos.length}장으로 만들었어요. 보고 확정해 주세요.`, link });
  }
  if (b.action === "approve" && maker && maker !== user.id) await notify([maker], { type: "sns", title: `✅ SNS 게시물 확정 — ${d.title}`, body: "이제 사진을 저장해서 올릴 수 있어요.", link });
  return json({ post: detailOf(d, user) });
}

export async function DELETE(_: Request, { params }: P) {
  const { user, post, error } = await openPost(params.id);
  if (error) return error;
  if (!detailOf(post, user).canDelete) return json({ error: "만든 사람이나 과장·부과장만 지울 수 있어요." }, 403);
  try { await deleteFiles(post.files ?? []); } catch (e) { console.error("[sns] 삭제 실패:", e); return json({ error: "사진을 지우지 못했어요. 잠시 뒤 다시 해 주세요." }, 502); }
  await SnsPost.deleteOne({ _id: post._id });
  await touchChanged("sns");
  return json({});
}
