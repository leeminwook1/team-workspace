import { connectDB } from "@/lib/mongodb";
import { Assignment, Submission } from "@/models/Assignment";
import { User } from "@/models/User";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canSubmitAssignment, canManageAssignments } from "@/lib/permissions";
import { sanitizePhotos, removedPhotos, deletePhotos } from "@/lib/assignmentPhotos";
import { filterValidAssignees } from "@/lib/assignees";
import { mySubmissionQuery, submitterIds, MAX_PARTNERS, hasShootPlan, NEED_PLAN } from "@/lib/assignmentTeam";
import { notify } from "@/lib/notify";
import { touchChanged } from "@/lib/changes";

// PUT /api/assignments/:id/submission — 내 제출물 저장(첫 제출·수정 겸용). body: { photos, note, myRefs?, partners? }
// myRefs: 과제 레퍼런스가 아닌 다른 사진을 보고 찍었을 때 참고한 레퍼런스 (빈 배열 = 없음)
// partners: 같이 하기로 초대할 과원 id (제출한 사람만 바꿀 수 있음). 수락한 사람도 사진·노트는 함께 고칠 수 있다
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const body = await req.json().catch(() => null);
  await connectDB();
  const a: any = await Assignment.findById(params.id).select("teamId title closed createdBy").lean();
  if (!a) return json({ error: "과제를 찾을 수 없습니다." }, 404);
  if (!canSubmitAssignment(user, String(a.teamId))) return json({ error: "이 과제에 제출할 권한이 없습니다." }, 403);
  if (a.closed) return json({ error: "마감된 과제라 제출·수정할 수 없어요." }, 409);

  const existing: any = await Submission.findOne(mySubmissionQuery(a._id, user.id));
  // 첫 제출은 출사 계획이 있어야 — 계획 → 출사 → 사진 제출 순서
  if (!existing && !(await hasShootPlan(a._id, user.id))) return json({ error: NEED_PLAN }, 409);
  const isOwner = !existing || String(existing.userId) === user.id;
  const before = (existing?.photos ?? []).map((p: any) => ({ pathname: p.pathname, caption: p.caption }));
  const photos = sanitizePhotos(body?.photos ?? [], user.id, before);
  if (!photos) return json({ error: "사진 정보가 올바르지 않습니다." }, 400);
  if (photos.length === 0) return json({ error: "사진을 1장 이상 올려주세요." }, 400);
  const note = typeof body?.note === "string" ? body.note.trim().slice(0, 2000) : "";
  const refsBefore = (existing?.myRefs ?? []).map((p: any) => ({ pathname: p.pathname, caption: p.caption }));
  const myRefs = sanitizePhotos(body?.myRefs ?? [], user.id, refsBefore);
  if (!myRefs) return json({ error: "참고한 레퍼런스 사진 정보가 올바르지 않습니다." }, 400);
  // 같은 사진을 제출 사진과 레퍼런스에 동시에 쓰지 않게
  const photoSet = new Set(photos.map((p) => p.pathname));
  if (myRefs.some((r) => photoSet.has(r.pathname))) return json({ error: "같은 사진이 제출 사진과 레퍼런스에 함께 들어 있어요." }, 400);
  // 다시 저장해도 이미 선정된 베스트 컷 표시는 유지
  const bestSet = new Set((existing?.photos ?? []).filter((p: any) => p.best).map((p: any) => p.pathname));
  // 보정해서 바꾼 사진(from = 보정 전 사진)은 같은 컷이므로 표시를 이어받는다
  const fromOf = new Map<string, string>((Array.isArray(body?.photos) ? body.photos : []).filter((p: any) => typeof p?.from === "string").map((p: any) => [p.pathname, p.from]));
  const photosOut = photos.map((p) => {
    const from = fromOf.get(p.pathname);
    const carried = !!from && !photoSet.has(from) && bestSet.delete(from); // 한 장에만 이어준다
    return { ...p, best: carried || bestSet.has(p.pathname) };
  });

  // 같이 하기 초대 — 제출한 사람만. 이미 다른 제출물로 낸 사람은 초대할 수 없다
  const prevPartners: { userId: string; status: string }[] = (existing?.partners ?? []).map((p: any) => ({ userId: String(p.userId), status: p.status }));
  let partners = prevPartners;
  let invited: string[] = [];
  if (isOwner && Array.isArray(body?.partners)) {
    const want = (await filterValidAssignees(body.partners.map(String), [String(a.teamId)])).filter((id) => id !== user.id);
    if (want.length > MAX_PARTNERS) return json({ error: `같이 하기는 ${MAX_PARTNERS}명까지예요.` }, 400);
    const keep = new Set(prevPartners.filter((p) => p.status === "accepted").map((p) => p.userId));
    const fresh = want.filter((id) => !keep.has(id));
    if (fresh.length) {
      const taken: any[] = await Submission.find({
        assignmentId: a._id, ...(existing ? { _id: { $ne: existing._id } } : {}),
        $or: [{ userId: { $in: fresh } }, { partners: { $elemMatch: { userId: { $in: fresh }, status: "accepted" } } }],
      }).select("userId partners").lean();
      const busy = Array.from(new Set(taken.flatMap(submitterIds).filter((id) => fresh.includes(id))));
      if (busy.length) {
        const names = ((await User.find({ _id: { $in: busy } }).select("name").lean()) as any[]).map((u) => u.name);
        return json({ error: `${names.join(", ")} 님은 이미 과제를 냈어요. 같이 하려면 그쪽 제출을 먼저 취소해야 해요.` }, 409);
      }
    }
    const prevBy = new Map(prevPartners.map((p) => [p.userId, p]));
    partners = want.map((id) => prevBy.get(id) ?? { userId: id, status: "pending" });
    invited = want.filter((id) => !prevBy.has(id));
  }

  const isFirst = !existing;
  let sub: any = existing;
  if (existing) {
    existing.photos = photosOut;
    existing.myRefs = myRefs;
    existing.note = note;
    if (isOwner) { existing.partners = partners; existing.markModified("partners"); }
    await existing.save();
  } else {
    sub = await Submission.create({ assignmentId: a._id, userId: user.id, photos: photosOut, myRefs, note, partners });
  }
  await deletePhotos([...removedPhotos(before, photos), ...removedPhotos(refsBefore, myRefs)]);
  await touchChanged("assignment");

  // 첫 제출 시 출제자에게 알림
  if (isFirst && String(a.createdBy) !== user.id) {
    await notify([String(a.createdBy)], {
      type: "assignment",
      title: "📸 과제가 제출됐어요",
      body: `${a.title} — ${user.name} 님 (${photos.length}장)`,
      link: `/assignments/${String(a._id)}`,
    });
  }
  if (invited.length) {
    await notify(invited, {
      type: "assignment",
      title: `🤝 ${user.name} 님이 과제를 같이 하자고 해요`,
      body: `${a.title} — 과제 화면에서 수락하면 같이 낸 걸로 돼요`,
      link: `/assignments/${String(a._id)}`,
    });
  }
  return json({ saved: true, first: isFirst, id: String(sub._id) });
}

// DELETE /api/assignments/:id/submission?user=<id> — 제출 취소 (제출한 본인, 또는 과장이 정리)
// 같이 한 제출물이면 함께한 사람 몫도 같이 취소된다 (같이 하기에서 빠지기는 /partner leave)
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const target = new URL(req.url).searchParams.get("user") || user.id;
  await connectDB();
  const a: any = await Assignment.findById(params.id).select("teamId closed title").lean();
  if (!a) return json({ error: "과제를 찾을 수 없습니다." }, 404);
  const manage = canManageAssignments(user, String(a.teamId));
  if (target !== user.id && !manage) return json({ error: "권한이 없습니다." }, 403);
  if (a.closed && !manage) return json({ error: "마감된 과제라 취소할 수 없어요." }, 409);

  const s: any = await Submission.findOneAndDelete({ assignmentId: a._id, userId: target }).lean();
  if (!s) return json({ error: "제출물이 없습니다. (같이 한 과제는 제출한 사람이 취소하거나 '빠지기'를 눌러주세요)" }, 404);
  await deletePhotos([...(s.photos ?? []), ...(s.myRefs ?? [])].map((p: any) => p.pathname));
  await touchChanged("assignment");
  const others = submitterIds(s).filter((id) => id !== user.id && id !== target);
  if (others.length) {
    await notify(others, { type: "assignment", title: "↩ 같이 낸 과제 제출이 취소됐어요", body: a.title, link: `/assignments/${String(a._id)}` });
  }
  return json({ deleted: true });
}
