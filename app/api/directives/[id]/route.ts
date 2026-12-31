import { connectDB } from "@/lib/mongodb";
import { milestoneFromDirective, unlinkMilestone } from "@/lib/milestoneTodo";
import { Directive } from "@/models/Directive";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canManageDirective, canEditDirective } from "@/lib/permissions";
import { directiveUpdateSchema } from "@/lib/validations";
import { logActivity } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";
import { filterValidAssignees } from "@/lib/assignees";
import { notify } from "@/lib/notify";
import { applyReview } from "@/lib/directiveReview";
import { setMyDirectiveDone } from "@/lib/directiveDone";

const MANAGE_KEYS = ["status", "assignments"]; // 팀장 권한
const EDIT_KEYS = ["title", "body", "dueDate", "priority"]; // 발신자 권한
const dueLabel = (d: Date) => new Date(d).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric", weekday: "short", timeZone: "UTC" }); // 마감은 UTC 자정으로 저장된 '날짜'

// PATCH /api/directives/:id — 상태·과원 재배분(과장) / 본문 수정(발신자·admin) / 내 몫 완료(받은 과원)
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const body = await req.json().catch(() => null);
  const parsed = directiveUpdateSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  await connectDB();
  const dir: any = await Directive.findById(params.id);
  if (!dir) return json({ error: "TODO를 찾을 수 없습니다." }, 404);

  const d = parsed.data;

  // 받은 과원 — 내 몫 완료 체크 (다른 필드와 섞지 않는다)
  if (d.myDone !== undefined) {
    if (!(dir.assignments ?? []).some((a: any) => String(a.userId) === user.id)) return json({ error: "내가 받은 TODO가 아니에요." }, 403);
    await setMyDirectiveDone(dir, user, d.myDone); // lib/directiveDone.ts — 텔레그램 /할일과 같은 규칙
    return json({ id: String(dir._id) });
  }

  // 점검 — 지시한 사람이 확인 완료 / 다시 요청
  if (d.review) {
    if (String(dir.createdBy) !== user.id && user.role !== "admin") return json({ error: "지시한 사람만 점검할 수 있어요." }, 403);
    const r = await applyReview(dir, d.review, d.reviewNote ?? "", user.name ?? "");
    return r ? json({ error: r }, 409) : json({ id: String(dir._id) });
  }

  // 재촉 — 아직 안 끝낸 사람에게 다시 알림. 12시간에 한 번 (여러 번 눌러도, 둘이 같이 눌러도 한 번만)
  if (d.nudge) {
    if (!canManageDirective(user, String(dir.teamId), String(dir.createdBy))) return json({ error: "재촉은 보낸 사람·과장만 할 수 있어요." }, 403);
    const pend = dir.status === "done" ? [] : (dir.assignments ?? []).filter((a: any) => !a.done && String(a.userId) !== user.id).map((a: any) => String(a.userId));
    if (pend.length === 0) return json({ error: "아직 안 끝낸 사람이 없어요." }, 409);
    const now = new Date();
    const got = await Directive.updateOne(
      { _id: dir._id, $or: [{ nudgedAt: null }, { nudgedAt: { $exists: false } }, { nudgedAt: { $lt: new Date(now.getTime() - 12 * 3600_000) } }] },
      { $set: { nudgedAt: now } }, { timestamps: false });
    if (!got.modifiedCount) return json({ error: "조금 전에 재촉했어요. 12시간 뒤에 다시 할 수 있어요.", code: "recent" }, 429);
    await notify(pend, {
      type: "directive",
      title: `⏰ 아직 남아 있어요 — ${dir.title}`,
      body: `${user.name ?? "과장"}님이 다시 확인을 부탁했어요${dir.dueDate ? `\n📅 기한 ${dueLabel(dir.dueDate)}` : ""}`,
      link: `/directives?q=${encodeURIComponent(dir.title)}`,
    });
    return json({ id: String(dir._id), nudged: pend.length });
  }

  const keys = Object.keys(d);
  const teamId = String(dir.teamId);
  const needsManage = keys.some((k) => MANAGE_KEYS.includes(k));
  const needsEdit = keys.some((k) => EDIT_KEYS.includes(k));

  if (needsManage && !canManageDirective(user, teamId, String(dir.createdBy))) {
    return json({ error: "상태 변경·배분은 과장만 할 수 있어요." }, 403);
  }
  if (needsEdit && !canEditDirective(user, String(dir.createdBy))) {
    return json({ error: "TODO 내용 수정은 발신자만 가능합니다." }, 403);
  }

  let added: string[] = [];
  if (d.title !== undefined) dir.title = d.title;
  if (d.body !== undefined) dir.body = d.body;
  if (d.priority !== undefined) dir.priority = d.priority;
  const oldDue = dir.dueDate ? new Date(dir.dueDate).getTime() : 0;
  if (d.dueDate !== undefined) dir.dueDate = d.dueDate ? new Date(d.dueDate) : null;
  const dueMoved = d.dueDate !== undefined && !!dir.dueDate && new Date(dir.dueDate).getTime() !== oldDue;
  if (d.status !== undefined) {
    // 완료 시각 기록 — 처리 소요 리포트용 (완료에서 벗어나면 초기화)
    if (d.status === "done" && dir.status !== "done") dir.doneAt = new Date();
    else if (d.status !== "done") dir.doneAt = null;
    dir.status = d.status;
  }
  if (d.assignments !== undefined) {
    // 분배 대상은 이 팀의 활성 소속자만 — 임의·타 팀 userId 주입 차단 (변환 시 알림도 이들에게만)
    const validIds = new Set(await filterValidAssignees(d.assignments.map((a) => a.userId), [teamId]));
    // 재분배 갱신: 기존 taskId(일정 연결)는 동일 사용자 항목이면 유지
    const prevByUser = new Map<string, any>();
    (dir.assignments ?? []).forEach((a: any) => prevByUser.set(String(a.userId), a));
    dir.assignments = d.assignments
      .filter((a) => validIds.has(String(a.userId)))
      .map((a) => {
        const prev = prevByUser.get(String(a.userId));
        // 완료·읽음 기록은 과원이 남긴 것이라 그대로 유지
        return {
          userId: a.userId, note: a.note ?? "",
          done: prev ? !!prev.done : false, doneAt: prev?.doneAt ?? null, readAt: prev?.readAt ?? null,
          taskId: prev?.taskId ?? null,
        };
      });
    // 새로 추가된 과원에게 알림
    added = dir.assignments.map((a: any) => String(a.userId)).filter((id: string) => !prevByUser.has(id) && id !== user.id);
  }

  await dir.save();
  await touchChanged("directive"); // 상태·분배 변경은 로그를 안 남기므로 직접 신호
  if (dir.milestone?.msId && d.status !== undefined) await milestoneFromDirective(dir); // 행사 마일스톤 ✓도 같이
  // 기한이 바뀌면 아직 안 끝낸 사람에게 알린다 (방금 추가된 사람은 '새 TODO'로 받는다)
  if (dueMoved && dir.status !== "done") {
    const tell = (dir.assignments ?? []).filter((a: any) => !a.done && String(a.userId) !== user.id && !added.includes(String(a.userId))).map((a: any) => String(a.userId));
    if (tell.length) await notify(tell, {
      type: "directive",
      title: `📅 기한이 바뀌었어요 — ${dir.title}`,
      body: `${dueLabel(dir.dueDate)}까지 · ${user.name ?? "과장"}님이 바꿨어요`,
      link: `/directives?q=${encodeURIComponent(dir.title)}`,
    });
  }
  if (added.length) {
    await notify(added, {
      type: "directive",
      title: `📝 새 TODO — ${dir.title}`,
      body: `${user.name ?? "과장"}님이 보냈어요`,
      link: `/directives?q=${encodeURIComponent(dir.title)}`,
    });
  }
  return json({ id: String(dir._id) });
}

// DELETE /api/directives/:id — 발신자 본인 또는 admin
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const dir: any = await Directive.findById(params.id).lean();
  if (!dir) return json({ error: "TODO를 찾을 수 없습니다." }, 404);
  if (!canEditDirective(user, String(dir.createdBy))) {
    return json({ error: "TODO 삭제는 발신자 또는 시스템 관리자만 가능합니다." }, 403);
  }

  await Directive.deleteOne({ _id: params.id });
  await unlinkMilestone(dir); // 행사 마일스톤 담당으로 생긴 TODO면 그 담당도 비운다
  await logActivity({ actorId: user.id, actorName: user.name, action: "delete", targetType: "directive", targetTitle: dir.title });
  return json({ deleted: true });
}
