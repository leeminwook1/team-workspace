import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { User } from "@/models/User";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canEditTaskDoc, canSeeTeams, isTeamRole, type SessionUser } from "@/lib/permissions";
import { touchChanged } from "@/lib/changes";
import { logActivity } from "@/lib/activity";
import { notifyAssigned } from "@/lib/assignNotice";
import { isConfirmed, hiddenProposed } from "@/lib/certainty";
import { getDepts } from "@/lib/dept";
import {
  RSVP_STATUSES, saveResponse, rsvpSummary, rsvpTargetIds, rsvpTargetsWithTeam, headsTargets, sendRsvpRequest, defaultRsvpDeadline, refreshRsvpMessages,
  teamOfUser, teamOpen, syncSplitOn, type RsvpStatus,
} from "@/lib/rsvp";

// /api/tasks/:id/rsvp — 모임 참석 확인 · 촬영 가능 여부
//  GET    ?team=   요약 + 명단(이름·응답·사유). 과별 묻기(공동 촬영)면 과마다 나눠서 teams[]
//  POST   { status, reason? }          내 응답 (과원)
//  PATCH  { on?, kind?, deadline?, remind?, assign?, team? }  켜기/끄기·마감 변경·미응답자 재알림·담당자 지정 (일정 수정 권한자)
//         kind: "shoot"이면 촬영 가능 여부(가능·불가·미정)로 묻는다 — 처음 켤 때만
//         assign: userId — 촬영 가능 여부에서 고른 사람을 담당자로 지정 (지정하면 그 과 묻기를 마감)
//         team: 과별 묻기에서 어느 과 몫인지 — [우리 과에 묻기]·마감·재알림이 그 과에만

const ORG = ["admin", "manager", "deputy", "secretary"];

async function load(id: string) {
  return Task.findById(id);
}

/** 과별 묻기에서 이 과 몫을 다룰 수 있나 — 그 과 사람(과장·부과장 등 일정 수정 권한자)·부장단·관리자 */
function canManageTeam(user: SessionUser, teamId: string) {
  return ORG.includes(user.role) || String(user.teamId) === teamId;
}

async function people(task: any, teamId: string | null) {
  const all = (task.rsvp.targets ?? []).map(String);
  const ids = Array.from(new Set([...all, ...(task.rsvp.responses ?? []).map((r: any) => String(r.userId))]));
  const users: any[] = await User.find({ _id: { $in: ids } }).select("name role").lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const resp = new Map((task.rsvp.responses ?? []).map((r: any) => [String(r.userId), r]));
  const assignees = (task.assignees ?? []).map(String);
  return all
    .filter((id: string) => !teamId || teamOfUser(task.rsvp, id) === teamId)
    .map((id: string) => {
      const r: any = resp.get(id);
      return { id, name: byId.get(id)?.name ?? "?", status: (r?.status ?? null) as RsvpStatus | null, reason: r?.reason ?? "", at: r?.at ?? null, assigned: assignees.includes(id) };
    })
    .sort((a: any, b: any) => a.name.localeCompare(b.name, "ko"));
}

async function detail(task: any, user: SessionUser) {
  if (!task.rsvp?.split) {
    return { summary: rsvpSummary(task.rsvp, user.id), people: await people(task, null) };
  }
  // 과별 — 일정 과마다 한 칸 (내 과 먼저)
  const depts = await getDepts();
  // 일정 과 + 물어본 과 — 부장단·과장 모임은 부장단 일정이지만 과마다 과장에게 물으니 그 과들도 칸으로
  const teamIds: string[] = Array.from(new Set([...(task.teamIds ?? []).map(String), ...(task.rsvp?.askedTeams ?? []).map(String)]));
  const asked = new Set((task.rsvp.askedTeams ?? []).map(String));
  const mineFirst = [...teamIds].sort((a, b) => (a === String(user.teamId) ? -1 : b === String(user.teamId) ? 1 : 0));
  const teams = await Promise.all(mineFirst.map(async (tid) => ({
    id: tid,
    name: depts.find((d) => d.id === tid)?.name ?? "과",
    asked: asked.has(tid),
    canManage: canManageTeam(user, tid),
    summary: asked.has(tid) ? rsvpSummary(task.rsvp, user.id, undefined, tid) : null,
    // 과원은 다른 과 명단·응답·불참 사유를 받지 않는다 (응답 수 합계만) — 과장·부과장·부장단·관리자는 그대로
    people: asked.has(tid) && (user.role !== "member" || tid === String(user.teamId)) ? await people(task, tid) : [],
    hiddenPeople: asked.has(tid) && user.role === "member" && tid !== String(user.teamId),
  })));
  // 전체 취합 — 과별 응답을 더한 값 (부장단이 한눈에)
  const total = teams.reduce((a, t: any) => (t.summary ? { yes: a.yes + t.summary.yes, no: a.no + t.summary.no, maybe: a.maybe + t.summary.maybe, none: a.none + t.summary.none, total: a.total + t.summary.total } : a), { yes: 0, no: 0, maybe: 0, none: 0, total: 0 });
  return { split: true, summary: rsvpSummary(task.rsvp, user.id), teams, total };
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
  if (!isTarget && hiddenProposed(user, task)) return json({ error: "일정을 찾을 수 없습니다." }, 404);
  if (!isTarget && !canSeeTeams(user, (task.teamIds ?? []).map(String))) return json({ error: "다른 과 일정이에요." }, 403);
  if (!task.rsvp?.split && !task.rsvp?.on && !(task.rsvp?.responses ?? []).length) return json({ summary: null, people: [] });
  return json(await detail(task, user));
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
  let task: any = await load(params.id);
  if (!task) return json({ error: "일정을 찾을 수 없습니다." }, 404);
  const isTarget = (task.rsvp?.targets ?? []).some((x: any) => String(x) === user.id);
  if (!isTarget && hiddenProposed(user, task)) return json({ error: "일정을 찾을 수 없습니다." }, 404);
  const sameDept = isTeamRole(user.role) && (task.teamIds ?? []).some((t: any) => String(t) === String(user.teamId));
  // 과별 묻기면 내 과에 묻는 중이어야 (아직 안 물은 과·마감한 과는 응답 불가)
  const open = task.rsvp?.split ? teamOpen(task.rsvp, isTarget ? teamOfUser(task.rsvp, user.id) : String(user.teamId)) : !!task.rsvp?.on;
  if (!open) return json({ error: task.rsvp?.split ? "우리 과에는 아직 묻지 않았거나 마감됐어요." : "참석 확인을 받지 않는 일정이에요." }, 409);
  if (!isTarget && !sameDept) return json({ error: "참석 확인 대상이 아니에요." }, 403);

  task = await saveResponse(task, user.id, status, reason, user.teamId ? String(user.teamId) : null);
  if (!task) return json({ error: "일정을 찾을 수 없습니다." }, 404);
  await touchChanged("task");
  await refreshRsvpMessages(String(task._id), null, { byUser: user.id }); // 웹에서 응답해도 텔레그램 현황 갱신 (과별이면 내 과 메시지만)
  return json(await detail(task, user));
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
  const teamIds: string[] = (task.teamIds ?? []).map(String);

  // 공동 촬영에서 촬영 가능 여부를 처음 켤 때 — 과별 묻기로 시작 (켠 사람 과, 없으면 주관 과)
  const firstShoot = body.on === true && !task.rsvp?.on && !task.rsvp?.split && !(task.rsvp?.responses ?? []).length && body.kind === "shoot" && teamIds.length > 1;
  if (firstShoot) {
    task.rsvp.split = true;
    task.rsvp.kind = "shoot";
    task.rsvp.targets = [];
    task.rsvp.askedTeams = [];
    task.rsvp.closedTeams = [];
    task.rsvp.teamOf = {};
    if (!body.team) body.team = teamIds.includes(String(user.teamId)) ? String(user.teamId) : teamIds[0];
  }

  // 참석 확인 없이 올린 부장단·과장 일정 — 대상(볼 사람)이 바뀌면 안 되니 나중에 켜지 않는다
  if (task.audience && !task.rsvp?.split && body.on === true) {
    return json({ error: "과장 일정의 참석 확인은 등록할 때만 켤 수 있어요. 참석 확인이 필요하면 새로 등록해 주세요." }, 400);
  }

  // ── 과별 묻기 ──
  if (task.rsvp?.split) {
    const team = typeof body.team === "string" ? body.team : (typeof body.assign === "string" ? teamOfUser(task.rsvp, body.assign) : null);
    // 부장단·과장 모임은 일정 과가 부장단 하나라, 응답을 모으는 과(askedTeams)도 이 일정의 과로 본다
    const splitTeams = new Set([...teamIds, ...(task.rsvp?.askedTeams ?? []).map(String)]);
    if (!team || !splitTeams.has(team)) return json({ error: "어느 과 몫인지 알 수 없어요." }, 400);
    if (!canManageTeam(user, team)) return json({ error: "다른 과 몫은 그 과에서 관리해요." }, 403);
    const has = (arr: any[], id: string) => (arr ?? []).some((x: any) => String(x) === id);
    let sendTo: string[] = [];
    let reminder = false;
    let note = "";

    if (typeof body.assign === "string") {
      const uid = body.assign;
      if (!has(task.rsvp.targets, uid)) return json({ error: "응답 대상인 과원만 담당자로 지정할 수 있어요." }, 400);
      const already = has(task.assignees, uid);
      if (!already) task.assignees.push(uid);
      if (!has(task.rsvp.closedTeams, team)) task.rsvp.closedTeams.push(team); // 이 과 묻기만 마감
      syncSplitOn(task);
      task.markModified("rsvp");
      await task.save();
      if (!already) {
        const u: any = await User.findById(uid).select("name").lean();
        await notifyAssigned(task, [uid], user, { head: "촬영 담당자로 지정됐어요" });
        await logActivity({ actorId: user.id, actorName: user.name, action: "update", targetTitle: task.title, meta: { detail: `담당자 지정 — ${u?.name ?? ""} (촬영 가능 여부)` } });
      }
      await refreshRsvpMessages(String(task._id));
      await touchChanged("task");
      return json(await detail(task, user));
    }

    if (body.on === true && !teamOpen(task.rsvp, team)) {
      // [우리 과에 묻기] / 다시 켜기 — 이 과 사람만 대상에 더하고, 아직 답하지 않은 사람에게 보낸다
      // 부장단·과장 모임 — 다시 켜도 그 과 과장(·부과장)만 (과원 전체를 더하지 않는다)
      const members = task.audience === "heads" || task.audience === "leads"
        ? (await headsTargets(task.audience, [team], teamIds[0])).filter((m) => m.teamId === team)
        : await rsvpTargetsWithTeam([team]);
      const answered = new Set((task.rsvp.responses ?? []).map((r: any) => String(r.userId)));
      for (const m of members) if (!has(task.rsvp.targets, m.id)) task.rsvp.targets.push(m.id);
      task.rsvp.teamOf = { ...(task.rsvp.teamOf ?? {}), ...Object.fromEntries(members.map((m) => [m.id, m.teamId])) };
      if (!has(task.rsvp.askedTeams, team)) task.rsvp.askedTeams.push(team);
      task.rsvp.closedTeams = (task.rsvp.closedTeams ?? []).filter((x: any) => String(x) !== team);
      if (!task.rsvp.deadline) task.rsvp.deadline = defaultRsvpDeadline(task.startDate);
      sendTo = members.map((m) => m.id).filter((id) => !answered.has(id)); // 누른 사람도 받는다
      note = "켬";
    } else if (body.on === false && teamOpen(task.rsvp, team)) {
      task.rsvp.closedTeams.push(team);
      note = "끔";
    }
    if (body.deadline !== undefined) {
      // 응답 마감은 모든 과가 함께 쓴다 — 부장단·관리자·올린 사람·주관 과만 바꾼다
      const shared = (task.teamIds ?? []).length > 1;
      const mayDeadline = !shared || ["admin", "manager", "deputy", "secretary"].includes(user.role) || String(task.createdBy) === user.id
        || (!task.allDepts && canManageTeam(user, teamIds[0]));
      if (!mayDeadline) return json({ error: "응답 마감은 일정을 올린 쪽에서 정해요." }, 403);
      const d = body.deadline ? new Date(body.deadline) : null;
      if (d && isNaN(d.getTime())) return json({ error: "날짜 형식이 잘못됐습니다." }, 400);
      task.rsvp.deadline = d;
    }
    if (body.remind === true) {
      if (!teamOpen(task.rsvp, team)) return json({ error: "이 과는 묻는 중이 아니에요." }, 409);
      const answered = new Set((task.rsvp.responses ?? []).map((r: any) => String(r.userId)));
      sendTo = (task.rsvp.targets ?? []).map(String).filter((id: string) => teamOfUser(task.rsvp, id) === team && !answered.has(id));
      reminder = true;
      task.rsvp.remindedAt = new Date();
    }
    syncSplitOn(task);
    task.markModified("rsvp");
    await task.save();
    // 미정·제안 일정은 지금 묻지 않는다 — 확정할 때 아직 답 안 한 사람에게 한 번만 간다 (두 번 알림 방지)
    const held = !isConfirmed(task);
    if (held) sendTo = [];
    await sendRsvpRequest(task, sendTo, { reminder });
    if (note) {
      const tn = (await getDepts()).find((d) => d.id === team)?.name ?? "";
      await logActivity({ actorId: user.id, actorName: user.name, action: "update", targetTitle: task.title, meta: { detail: `${tn} 촬영 가능 여부 ${note}` } });
    }
    if (!reminder) await refreshRsvpMessages(String(task._id));
    await touchChanged("task");
    return json({ ...(await detail(task, user)), sent: sendTo.length, held });
  }

  // ── 한 번에 묻기 (모임 참석 확인·한 과 일정) ──
  // 🏢 전체 과 일정을 한 번에 켜기·다시 알림은 부장단·관리자·올린 사람만 — 아무 과장이 전 직원에게 알림 보내던 문제 (보안 점검 2026-12-15)
  // (과별 묻기는 위에서 자기 과 몫만 관리)
  if (!canEditTaskDoc(user, teamIds, task.createdBy ? String(task.createdBy) : null, !!task.allDepts)) {
    return json({ error: "전체 과 일정의 참석 확인은 부장단이 관리해요." }, 403);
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
      await notifyAssigned(task, [uid], user, { head: "촬영 담당자로 지정됐어요" });
      await logActivity({ actorId: user.id, actorName: user.name, action: "update", targetTitle: task.title, meta: { detail: `담당자 지정 — ${u?.name ?? ""} (촬영 가능 여부)` } });
    }
    if (wasOn) await refreshRsvpMessages(String(task._id));
    await touchChanged("task");
    return json(await detail(task, user));
  }

  let sendTo: string[] = [];
  let reminder = false;
  let toggled: "on" | "off" | null = null;
  if (body.on === true && !task.rsvp?.on) {
    // 켜면 과원 전체를 대상으로 잡고 요청을 보낸다 (켠 사람도 받는다).
    // 다시 켜는 경우 기존 대상·응답은 유지하고, 새 과원을 더해 아직 답하지 않은 사람에게만 보낸다.
    const current = await rsvpTargetIds(teamIds);
    const prev: string[] = (task.rsvp.targets ?? []).map(String);
    const targets = Array.from(new Set([...prev, ...current]));
    const answered = new Set((task.rsvp.responses ?? []).map((r: any) => String(r.userId)));
    task.rsvp.on = true;
    if (!(task.rsvp.responses ?? []).length && (body.kind === "shoot" || body.kind === "meeting")) task.rsvp.kind = body.kind; // 처음 켤 때만 종류를 정한다
    task.rsvp.targets = targets;
    if (!task.rsvp.deadline) task.rsvp.deadline = defaultRsvpDeadline(task.startDate);
    sendTo = targets.filter((id) => !answered.has(id)); // 켠 사람도 받는다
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
    sendTo = (task.rsvp.targets ?? []).map(String).filter((id: string) => !answered.has(id));
    reminder = true;
    task.rsvp.remindedAt = new Date();
  }
  task.markModified("rsvp");
  await task.save();
  const held = !isConfirmed(task); // 미정·제안 — 확정할 때 보낸다
  if (held) sendTo = [];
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
  return json({ ...(await detail(task, user)), sent: sendTo.length, held });
}

