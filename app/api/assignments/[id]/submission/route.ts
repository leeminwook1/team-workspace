import { connectDB } from "@/lib/mongodb";
import { Assignment, Submission } from "@/models/Assignment";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canSubmitAssignment, canManageAssignments } from "@/lib/permissions";
import { sanitizePhotos, removedPhotos, deletePhotos } from "@/lib/assignmentPhotos";
import { notify } from "@/lib/notify";
import { touchChanged } from "@/lib/changes";

// PUT /api/assignments/:id/submission — 내 제출물 저장(첫 제출·수정 겸용). body: { photos, note, myRefs? }
// myRefs: 과제 레퍼런스가 아닌 다른 사진을 보고 찍었을 때 참고한 레퍼런스 (빈 배열 = 없음)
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

  const existing: any = await Submission.findOne({ assignmentId: a._id, userId: user.id });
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
  const photosOut = photos.map((p) => ({ ...p, best: bestSet.has(p.pathname) }));

  const isFirst = !existing;
  if (existing) {
    existing.photos = photosOut;
    existing.myRefs = myRefs;
    existing.note = note;
    await existing.save();
  } else {
    await Submission.create({ assignmentId: a._id, userId: user.id, photos: photosOut, myRefs, note });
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
  return json({ saved: true, first: isFirst });
}

// DELETE /api/assignments/:id/submission?user=<id> — 제출 취소 (본인, 또는 팀장이 정리)
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const target = new URL(req.url).searchParams.get("user") || user.id;
  await connectDB();
  const a: any = await Assignment.findById(params.id).select("teamId closed").lean();
  if (!a) return json({ error: "과제를 찾을 수 없습니다." }, 404);
  const manage = canManageAssignments(user, String(a.teamId));
  if (target !== user.id && !manage) return json({ error: "권한이 없습니다." }, 403);
  if (a.closed && !manage) return json({ error: "마감된 과제라 취소할 수 없어요." }, 409);

  const s: any = await Submission.findOneAndDelete({ assignmentId: a._id, userId: target }).lean();
  if (!s) return json({ error: "제출물이 없습니다." }, 404);
  await deletePhotos([...(s.photos ?? []), ...(s.myRefs ?? [])].map((p: any) => p.pathname));
  await touchChanged("assignment");
  return json({ deleted: true });
}
