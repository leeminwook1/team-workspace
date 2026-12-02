import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { User } from "@/models/User";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canEditTaskDoc, canSeeTeams, isTeamRole } from "@/lib/permissions";
import { touchChanged } from "@/lib/changes";
import { logActivity } from "@/lib/activity";
import { notify } from "@/lib/notify";
import {
  RSVP_STATUSES, applyResponse, rsvpSummary, rsvpTargetIds, sendRsvpRequest, defaultRsvpDeadline, refreshRsvpMessages, type RsvpStatus,
} from "@/lib/rsvp";

// /api/tasks/:id/rsvp — 모임 참석 확인
//  GET    요약 + 명단(이름·응답·사유)
//  POST   { status, reason? }          내 응답 (과원)
//  PATCH  { on?, kind?, deadline?, remind?, assign? }  켜기/끄기·마감 변경·미응답자 재알림·담당자 지정 (일정 수정 권한자)
//         kind: "shoot"이면 촬영 가능 여부(가능·불가·미정)로 묻는다 — 처음 켤 때만
//         assign: userId — 촬영 가능 여부에서 고른 사람을 담당자로 지정 (지정하면 묻기를 마감)

async function load(id: string) {
  return Task.findById(id);
}

async function detail(task: any, meId: string) {
  const ids = Array.from(new Set([...(task.rsvp.targets ?? []).map(String), ...(task.rsvp.responses ?? []).map((r: any) => String(r.userId))]));
  const users: any[] = await User.find({ _id: { $in: ids } }).select("name role").lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const resp = new Map((task.rsvp.responses ?? []).map((r: any) => [String(r.userId), r]));
  const people = (task.rsvp.targets ?? []).map(String).map((id: string) => {
    const r: any = resp.get(id);
    return { id, name: byId.get(id)?.name ?? "?", status: (r?.status ?? null) as RsvpStatus | null, reason: r?.reason ?? "", at: r?.at ?? null };
  }).sort((a: any, b: any) => a.name.localeCompare(b.name, "ko"));
  const assignees = (task.assignees ?? []).map(String);
  return { summary: rsvpSummary(task.rsvp, meId), people: people.map((p: any) => ({ ...p, assigned: assignees.includes(p.id) })) };
}

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const task: any = await load(params.id);
  if (!task) return json({ error: "일정을 찾을 수 없습니다." }, 404);
  // 다른 과 일정의 참석 명단·불참 사유는 보지 못하게 (대상으로 지정된 사람은 예외)
  const isTarget = (task.rsvp?.targets ?? []).some((x: any) => String(x) === user.id);
  if (!isTarget && !canSeeTeams(user, (task.teamIds ?? []).map(String))) return json({ error: "다른 과 일정이에요." }, 403);
  if (!task.rsvp?.on && !(task.rsvp?.responses ?? []).length) return json({ summary: null, people: [] });
  return json(await detail(task, user.id));
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  const status = body?.status as RsvpStatus;
  if (!RSVP_STATUSES.includes(status)) return json({ error: "응답을 골라주세요." }, 400);
  const reason = typeof body?.reason === "string" ? body.reason : undefined;

  await connectDB();
  const task: any = await load(params.id);
  if (!task) return json({ error: "일정을 찾을 수 없습니다." }, 404);
  if (!task.rsvp?.on) return json({ error: "참석 확인을 받지 않는 일정이에요." }, 409);
  const isTarget = (task.rsvp.targets ?? []).some((x: any) => String(x) === user.id);
  const sameDept = isTeamRole(user.role) && (task.teamIds ?? []).some((t: any) => String(t) === String(user.teamId));
  if (!isTarget && !sameDept) return json({ error: "참석 확인 대상이 아니에요." }, 403);

  applyResponse(task, user.id, status, reason);
  await task.save();
  await touchChanged("task");
  await refreshRsvpMessages(String(task._id)); // 웹에서 응답해도 텔레그램 현황 갱신
  return json(await detail(task, user.id));
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  if (!body) return json({ error: "잘못된 요청입니다." }, 400);

  await connectDB();
  const task: any = await load(params.id);
  if (!task) return json({ error: "일정을 찾을 수 없습니다." }, 404);
  if (!canEditTaskDoc(user, (task.teamIds ?? []).map(String), task.createdBy ? String(task.createdBy) : null)) {
    return json({ error: "참석 확인을 관리할 권한이 없습니다." }, 403);
  }

  // 담당자 지정 — 촬영 가능 여부에서 고른 사람 (응답과 무관하게 대상자면 지정 가능)
  if (typeof body.assign === "string") {
    const uid = body.assign;
    const inTargets = (task.rsvp?.targets ?? []).some((x: any) => String(x) === uid);
    if (!inTargets) return json({ error: "응답 대상인 과원만 담당자로 지정할 수 있어요." }, 400);
    const already = (task.assignees ?? []).some((x: any) => String(x) === uid);
    if (!already) task.assignees.push(uid);
    const wasOn = !!task.rsvp?.on;
    if (task.rsvp?.kind === "shoot") task.rsvp.on = false; // 담당자가 정해지면 더 묻지 않는다 (다시 켜기 가능)
    task.markModified("rsvp");
    await task.save();
    if (!already) {
      const u: any = await User.findById(uid).select("name").lean();
      await notify([uid].filter((x) => x !== user.id), {
        type: "task_assigned", title: "촬영 담당자로 지정됐어요", body: task.title, link: `/calendar?task=${String(task._id)}`,
      });
      await logActivity({ actorId: user.id, actorName: user.name, action: "update", targetTitle: task.title, meta: { detail: `담당자 지정 — ${u?.name ?? ""} (촬영 가능 여부)` } });
    }
    if (wasOn) await refreshRsvpMessages(String(task._id));
    await touchChanged("task");
    return json(await detail(task, user.id));
  }

  let sendTo: string[] = [];
  let reminder = false;
  let toggled: "on" | "off" | null = null;
  if (body.on === true && !task.rsvp?.on) {
    // 켜면 과원 전체를 대상으로 잡고 요청을 보낸다 (본인은 화면에서 바로 응답).
    // 다시 켜는 경우 기존 대상·응답은 유지하고, 새 과원을 더해 아직 답하지 않은 사람에게만 보낸다.
    const current = await rsvpTargetIds((task.teamIds ?? []).map(String));
    const prev: string[] = (task.rsvp.targets ?? []).map(String);
    const targets = Array.from(new Set([...prev, ...current]));
    const answered = new Set((task.rsvp.responses ?? []).map((r: any) => String(r.userId)));
    task.rsvp.on = true;
    if (!(task.rsvp.responses ?? []).length && (body.kind === "shoot" || body.kind === "meeting")) task.rsvp.kind = body.kind; // 처음 켤 때만 종류를 정한다
    task.rsvp.targets = targets;
    if (!task.rsvp.deadline) task.rsvp.deadline = defaultRsvpDeadline(task.startDate);
    sendTo = targets.filter((id) => id !== user.id && !answered.has(id));
    toggled = "on";
  } else if (body.on === false && task.rsvp?.on) {
    task.rsvp.on = false; // 응답 기록은 남겨두고 끈다 (다시 켜면 이어서)
    toggled = "off";
  }
  if (body.deadline !== undefined) {
    const d = body.deadline ? new Date(body.deadline) : null;
    if (d && isNaN(d.getTime())) return json({ error: "날짜 형식이 잘못됐습니다." }, 400);
    task.rsvp.deadline = d;
  }
  if (body.remind === true) {
    if (!task.rsvp?.on) return json({ error: "참석 확인이 꺼져 있어요." }, 409);
    const answered = new Set((task.rsvp.responses ?? []).map((r: any) => String(r.userId)));
    sendTo = (task.rsvp.targets ?? []).map(String).filter((id: string) => !answered.has(id) && id !== user.id);
    reminder = true;
    task.rsvp.remindedAt = new Date();
  }
  task.markModified("rsvp");
  await task.save();
  await sendRsvpRequest(task, sendTo, { reminder });
  if (toggled) {
    // 누가 켜고 껐는지 남긴다 (실수로 끈 경우 추적)
    await logActivity({
      actorId: user.id, actorName: user.name, action: "update", targetTitle: task.title,
      meta: { detail: `${task.rsvp?.kind === "shoot" ? "촬영 가능 여부" : "참석 확인"} ${toggled === "on" ? "켬" : "끔"}` },
    });
  }
  if (!reminder) await refreshRsvpMessages(String(task._id)); // 마감 변경·끄기도 기존 메시지에 반영
  await touchChanged("task");
  return json({ ...(await detail(task, user.id)), sent: sendTo.length });
}
