import { connectDB } from "@/lib/mongodb";
import { Directive } from "@/models/Directive";
import { Task } from "@/models/Task";
import { PersonalEvent } from "@/models/PersonalEvent";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canManageDirective } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { notify } from "@/lib/notify";
import { touchChanged } from "@/lib/changes";

// POST /api/directives/:id/convert — TODO(또는 분배 항목)를 일정으로 등록
// body: { assignmentId?: string, target?: "team" | "personal" }
//  · team(기본, 과장만): 달력의 과 일정. assignmentId가 있으면 그 과원 담당 일정, 없으면 TODO 전체
//  · personal: 개인 일정(내 캘린더). assignmentId가 있으면 그 과원의 내 캘린더(본인 또는 과장),
//    없으면 등록하는 과장 본인의 내 캘린더
export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const dir: any = await Directive.findById(params.id).lean();
  if (!dir) return json({ error: "TODO를 찾을 수 없습니다." }, 404);

  const body = await req.json().catch(() => ({}));
  const assignmentId: string | undefined = body?.assignmentId;
  const manager = canManageDirective(user, String(dir.teamId), String(dir.createdBy));

  if (body?.target === "personal") return toPersonal(dir, assignmentId, user, manager);

  if (!manager) {
    return json({ error: "과 일정 등록은 과장만 가능합니다." }, 403);
  }

  let title = dir.title;
  let assignees: string[] = [];
  let assignment: any = null;

  if (assignmentId) {
    assignment = (dir.assignments ?? []).find((a: any) => String(a._id) === String(assignmentId));
    if (!assignment) return json({ error: "분배 항목을 찾을 수 없습니다." }, 404);
    if (assignment.taskId) return json({ error: "이미 일정으로 등록된 항목입니다." }, 409);
    if (assignment.note) title = `${dir.title} · ${assignment.note}`;
    assignees = [String(assignment.userId)];
  } else {
    // TODO 전체 등록: 이미 등록됐으면 중복 방지
    if (dir.convertedTaskId) return json({ error: "이미 일정으로 등록된 TODO입니다." }, 409);
  }

  // 마감일이 있으면 그 날, 없으면 오늘 (allDay 일정)
  const day = dir.dueDate ? new Date(dir.dueDate) : new Date();
  const dateOnly = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()));

  const task = await Task.create({
    title,
    description: dir.body || "",
    teamIds: [dir.teamId],
    assignees,
    createdBy: user.id,
    startDate: dateOnly,
    endDate: dateOnly,
    allDay: true,
    priority: dir.priority,
  });

  // 원자적 연결 — 동시 클릭 시 taskId/convertedTaskId가 이미 채워졌으면 지고,
  // 진 쪽은 방금 만든 일정을 지워 중복 등록을 막는다.
  const claim = assignment
    ? await Directive.findOneAndUpdate(
        { _id: params.id, assignments: { $elemMatch: { _id: assignmentId, taskId: null } } },
        { $set: { "assignments.$.taskId": task._id } }
      )
    : await Directive.findOneAndUpdate(
        { _id: params.id, convertedTaskId: null },
        { $set: { convertedTaskId: task._id } }
      );
  if (!claim) {
    await Task.deleteOne({ _id: task._id });
    return json({ error: "이미 일정으로 등록되었습니다." }, 409);
  }

  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetTitle: task.title });
  await touchChanged("directive"); // '일정 등록됨' 표시도 즉시 반영

  // 담당 팀원에게 알림 (등록한 본인 제외)
  await notify(assignees.filter((a) => a !== user.id), {
    type: "task_assigned",
    title: "TODO가 내 일정으로 등록됐어요",
    body: title,
    link: `/calendar?task=${String(task._id)}`,
  });

  return json({ taskId: String(task._id) }, 201);
}

/** 마감일이 있으면 그 날, 없으면 오늘 (하루 종일) */
function dueDay(dir: any) {
  const day = dir.dueDate ? new Date(dir.dueDate) : new Date();
  return new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()));
}

// 개인 일정(내 캘린더)으로 — 개인 일정은 본인과 과장·관리자만 보는 일정이라 과 달력에는 나오지 않는다
async function toPersonal(dir: any, assignmentId: string | undefined, user: { id: string }, manager: boolean) {
  let ownerId = user.id;
  let title = `[TODO] ${dir.title}`;
  let assignment: any = null;
  if (assignmentId) {
    assignment = (dir.assignments ?? []).find((a: any) => String(a._id) === String(assignmentId));
    if (!assignment) return json({ error: "분배 항목을 찾을 수 없습니다." }, 404);
    // 받은 과원 본인, 또는 과장이 그 과원 몫으로
    if (String(assignment.userId) !== user.id && !manager) return json({ error: "내가 받은 TODO만 내 캘린더에 넣을 수 있어요." }, 403);
    if (assignment.personalId) return json({ error: "이미 개인 일정으로 등록된 항목입니다." }, 409);
    ownerId = String(assignment.userId);
    if (assignment.note) title = `[TODO] ${dir.title} · ${assignment.note}`;
  } else {
    if (!manager) return json({ error: "개인 일정 등록 권한이 없습니다." }, 403);
    if (dir.convertedPersonalId) return json({ error: "이미 개인 일정으로 등록된 TODO입니다." }, 409);
  }

  const day = dueDay(dir);
  const ev = await PersonalEvent.create({
    userId: ownerId,
    title: title.slice(0, 120),
    memo: [dir.body || "", "— TODO에서 등록"].filter(Boolean).join("\n\n").slice(0, 1000),
    startDate: day,
    endDate: day,
    allDay: true,
  });

  // 원자적 연결 — 동시 클릭이면 진 쪽이 방금 만든 일정을 지운다
  const claim = assignment
    ? await Directive.findOneAndUpdate(
        { _id: dir._id, assignments: { $elemMatch: { _id: assignmentId, personalId: null } } },
        { $set: { "assignments.$.personalId": ev._id } }
      )
    : await Directive.findOneAndUpdate({ _id: dir._id, convertedPersonalId: null }, { $set: { convertedPersonalId: ev._id } });
  if (!claim) {
    await PersonalEvent.deleteOne({ _id: ev._id });
    return json({ error: "이미 개인 일정으로 등록되었습니다." }, 409);
  }

  await touchChanged("directive");
  await touchChanged("personal");
  // 과장이 과원 몫을 넣어 준 경우 그 과원에게 알림
  if (ownerId !== user.id) {
    await notify([ownerId], {
      type: "directive",
      title: "TODO가 내 캘린더에 등록됐어요",
      body: title,
      link: "/personal",
    });
  }
  return json({ personalId: String(ev._id) }, 201);
}
