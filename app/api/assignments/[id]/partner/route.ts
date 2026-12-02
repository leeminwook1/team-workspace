import { connectDB } from "@/lib/mongodb";
import { Assignment, Submission } from "@/models/Assignment";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canSubmitAssignment } from "@/lib/permissions";
import { mySubmissionQuery } from "@/lib/assignmentTeam";
import { notify } from "@/lib/notify";
import { touchChanged } from "@/lib/changes";

// POST /api/assignments/:id/partner { action: "accept" | "decline" | "leave", submissionId }
//  accept  초대 수락 → 함께 낸 것으로 (내 제출이 따로 있으면 먼저 취소해야 함)
//  decline 초대 거절
//  leave   수락했던 같이 하기에서 빠지기 (내 몫은 미제출로 돌아감)
export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  const action = body?.action;
  const sid = typeof body?.submissionId === "string" ? body.submissionId : "";
  { const bad = badId(sid); if (bad) return bad; }

  await connectDB();
  const a: any = await Assignment.findById(params.id).select("teamId title closed").lean();
  if (!a) return json({ error: "과제를 찾을 수 없습니다." }, 404);
  if (!canSubmitAssignment(user, String(a.teamId))) return json({ error: "이 과제에 참여할 권한이 없어요." }, 403);
  if (a.closed) return json({ error: "마감된 과제예요." }, 409);
  const s: any = await Submission.findOne({ _id: sid, assignmentId: a._id, "partners.userId": user.id });
  if (!s) return json({ error: "같이 하기 초대를 찾을 수 없어요." }, 404);
  const me = s.partners.find((p: any) => String(p.userId) === user.id);
  const owner = String(s.userId);
  const link = `/assignments/${String(a._id)}`;

  if (action === "accept") {
    if (me.status === "accepted") return json({ ok: true });
    const mine: any = await Submission.findOne({ ...mySubmissionQuery(a._id, user.id), _id: { $ne: s._id } }).select("_id").lean();
    if (mine) return json({ error: "이미 낸 과제가 있어요. 내 제출을 취소한 뒤 수락해주세요." }, 409);
    me.status = "accepted";
    s.markModified("partners");
    await s.save();
    // 다른 사람에게서 받은 초대는 정리
    await Submission.updateMany({ assignmentId: a._id, _id: { $ne: s._id } }, { $pull: { partners: { userId: user.id, status: "pending" } } });
    await notify([owner], { type: "assignment", title: `🤝 ${user.name} 님이 같이 하기를 수락했어요`, body: a.title, link });
  } else if (action === "decline" || action === "leave") {
    if (action === "decline" && me.status !== "pending") return json({ error: "이미 수락한 초대예요. '빠지기'를 눌러주세요." }, 409);
    s.partners = s.partners.filter((p: any) => String(p.userId) !== user.id);
    s.markModified("partners");
    await s.save();
    await notify([owner], {
      type: "assignment",
      title: action === "decline" ? `${user.name} 님이 같이 하기를 거절했어요` : `${user.name} 님이 같이 하기에서 빠졌어요`,
      body: a.title, link,
    });
  } else {
    return json({ error: "알 수 없는 동작이에요." }, 400);
  }
  await touchChanged("assignment");
  return json({ ok: true });
}
