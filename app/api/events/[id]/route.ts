import { connectDB } from "@/lib/mongodb";
import { Directive } from "@/models/Directive";
import { Event } from "@/models/Event";
import "@/models/Team";
import "@/models/User";
import mongoose from "mongoose";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canManageEventDoc, canDeleteEvent, canOwnEvent, canSeeTeams, isBoardRole } from "@/lib/permissions";
import { Task } from "@/models/Task";
import { eventUpdateSchema } from "@/lib/validations";
import { logActivity } from "@/lib/activity";
import { notify } from "@/lib/notify";
import { touchChanged } from "@/lib/changes";
import { EVENT_TEMPLATES, milestoneDate } from "@/lib/eventTemplates";
import { canSeeItem, cleanVis } from "@/lib/itemVisibility";
import { filterValidAssignees } from "@/lib/assignees";
import type { SessionUser } from "@/lib/permissions";
import { canCreateDirective } from "@/lib/permissions";
import { syncMilestoneTodos } from "@/lib/milestoneTodo";

function serializeFull(e: any, u?: SessionUser) {
  const see = (it: any) => !u || canSeeItem(u, it);
  // 할 일의 과 — 예전 할 일(과 없음)은 행사를 만든 과(첫 과)로 본다
  const firstTeam = e.teamIds?.[0] ? String(e.teamIds[0]._id ?? e.teamIds[0]) : null;
  return {
    id: String(e._id),
    title: e.title,
    description: e.description ?? "", // 스크립트로 넣은 행사 등 칸이 없는 경우
    retro: { good: e.retro?.good ?? "", bad: e.retro?.bad ?? "", next: e.retro?.next ?? "", by: e.retro?.by ?? "", at: e.retro?.at ?? null },
    prevRetro: e.prevRetro?.good || e.prevRetro?.bad || e.prevRetro?.next ? { title: e.prevRetro.title ?? "", date: e.prevRetro.date ?? null, good: e.prevRetro.good ?? "", bad: e.prevRetro.bad ?? "", next: e.prevRetro.next ?? "" } : null,
    teams: (e.teamIds ?? []).filter(Boolean).map((tm: any) => ({ id: String(tm._id ?? tm), name: tm.name ?? "", color: tm.color ?? "#8b95a1" })),
    eventDate: e.eventDate,
    endDate: e.endDate ?? null,
    prepStart: e.prepStart ?? null,
    location: e.location ?? "",
    meetTime: e.meetTime ?? "",
    meetPlace: e.meetPlace ?? "",
    brief: {
      dress: e.brief?.dress ?? "", caution: e.brief?.caution ?? "",
      delivery: e.brief?.delivery ?? "", contact: e.brief?.contact ?? "",
    },
    positions: (e.positions ?? []).map((p: any) => ({
      id: String(p._id),
      name: p.name,
      note: p.note ?? "",
      people: (p.userIds ?? []).filter((u: any) => u?.name).map((u: any) => ({ id: String(u._id), name: u.name })),
    })),
    createdBy: e.createdBy ? String(e.createdBy._id ?? e.createdBy) : null,
    items: (e.items ?? []).filter(see).map((it: any) => ({
      id: String(it._id),
      title: it.title,
      status: it.status,
      teamId: it.teamId ? String(it.teamId) : firstTeam,
      ownerId: it.ownerId ? String(it.ownerId) : null, // 맡긴 사람 (점검)
      visibility: it.visibility ?? "all",
      assignee: it.assigneeId?.name ? { id: String(it.assigneeId._id ?? it.assigneeId), name: it.assigneeId.name } : null,
      dueDate: it.dueDate ?? null,
      note: it.note ?? "",
    })),
    program: (e.program ?? []).map((p: any) => ({
      id: String(p._id),
      time: p.time ?? "",
      title: p.title,
      note: p.note ?? "",
      must: !!p.must,
    })),
    createdAt: e.createdAt,
    updatedAt: e.updatedAt,
    closedAt: e.closedAt ?? null,
    type: e.type ?? "",
    stage: e.stage ?? "plan",
    color: e.color ?? "", ongoing: !!e.ongoing, onHold: !!e.onHold,
    // 문서(글·표)·자료(파일·링크)
    docs: (e.docs ?? []).map((d: any) => ({ id: String(d._id), title: d.title, blocks: d.blocks ?? [], updatedAt: d.updatedAt, updatedBy: d.updatedBy?.name ?? "" })),
    files: (e.files ?? []).map((f: any) => ({
      id: String(f._id), kind: f.kind ?? "file", name: f.name, category: f.category ?? "etc", size: f.size ?? 0,
      contentType: f.contentType ?? "", url: f.url ?? "", at: f.at, uploadedBy: f.uploadedBy?.name ? { id: String(f.uploadedBy._id), name: f.uploadedBy.name } : null,
    })).sort((a: any, b: any) => String(b.at).localeCompare(String(a.at))),
    // 총괄 책임자 — 지정 안 했으면 만든 사람
    manager: e.managerId?.name ? { id: String(e.managerId._id), name: e.managerId.name } : e.createdBy?.name ? { id: String(e.createdBy._id), name: e.createdBy.name } : null,
    milestones: (e.milestones ?? []).filter(see).map((m: any) => ({
      id: String(m._id), title: m.title, offset: m.offset ?? null, done: !!m.done,
      time: m.time ?? "", round: m.round ?? "", mtype: m.mtype ?? "", visibility: m.visibility ?? "all",
      teamId: m.teamId ? String(m.teamId) : null,
      assignee: m.assigneeId ? { id: String(m.assigneeId._id ?? m.assigneeId), name: m.assigneeId.name ?? "" } : null,
      assignees: ((m.assigneeIds ?? []).length ? m.assigneeIds : m.assigneeId ? [m.assigneeId] : []).filter(Boolean).map((u: any) => ({ id: String(u._id ?? u), name: u.name ?? "" })),
      date: milestoneDate(m, e.eventDate)?.toISOString() ?? null,
    })).sort((a: any, b: any) => (a.date ?? "9").localeCompare(b.date ?? "9")),
  };
}

// GET /api/events/:id — 행사 + 투두(items) 상세
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const ev: any = await Event.findById(params.id)
    .populate("teamIds", "name color")
    .populate("items.assigneeId", "name")
    .populate("milestones.assigneeId", "name")
    .populate("milestones.assigneeIds", "name")
    .populate("positions.userIds", "name")
    .populate("managerId", "name")
    .populate("files.uploadedBy", "name")
    .populate("docs.updatedBy", "name")
    .populate("createdBy", "name")
    .lean();
  if (!ev || ev.deletedAt) return json({ error: "프로젝트를 찾을 수 없습니다." }, 404);
  // 행사는 모든 과가 함께 본다 — 관리(수정)는 합류한 과·부장단만
  const teamIds = (ev.teamIds ?? []).map((t: any) => String(t._id ?? t));
  const [parent, children, linked]: [any, any[], any[]] = await Promise.all([
    ev.parentId ? Event.findById(ev.parentId).select("title eventDate deletedAt").lean() : Promise.resolve(null),
    Event.find({ parentId: ev._id, deletedAt: null }).populate("teamIds", "name color").sort({ eventDate: 1, createdAt: 1 }).lean(),
    Task.find({ "origin.kind": "event", "origin.id": ev._id, deletedAt: null }).select("teamIds").lean(),
  ]);
  const myTeam = user.teamId ? String(user.teamId) : null;
  return json({
    event: {
      ...serializeFull(ev, user),
      parent: parent && !parent.deletedAt ? { id: String(parent._id), title: parent.title, eventDate: parent.eventDate } : null,
      children: children.map((c) => ({
        id: String(c._id), title: c.title, eventDate: c.eventDate, location: c.location ?? "", meetTime: c.meetTime ?? "",
        teams: (c.teamIds ?? []).map((t: any) => ({ id: String(t._id), name: t.name, color: t.color })),
        itemsTotal: (c.items ?? []).length, itemsDone: (c.items ?? []).filter((it: any) => it.status === "done").length,
      })),
      joined: !!myTeam && teamIds.includes(myTeam),
      myOnCalendar: !!myTeam && linked.some((t) => (t.teamIds ?? []).map(String).includes(myTeam)),
      canManage: canManageEventDoc(user, teamIds),
      canOwn: canOwnEvent(user, ev), // 삭제·종료·보류·단계·제목·날짜·총괄 — 주관 과·부장단·만든 사람
      // 달력에 이미 올린 과
      onCalendar: Array.from(new Set(linked.flatMap((t) => (t.teamIds ?? []).map(String)))),
    },
  });
}

/** 마일스톤 담당자 id들 — assigneeIds가 있으면 그것, 없으면 예전 assigneeId 하나 (중복 없이, 최대 10명) */
function msIds(m: any): string[] {
  const raw = Array.isArray(m?.assigneeIds) && m.assigneeIds.length ? m.assigneeIds : m?.assigneeId ? [m.assigneeId] : [];
  return Array.from(new Set<string>(raw.map((x: any) => String(x?._id ?? x)))).slice(0, 10);
}

// PATCH /api/events/:id — 행사 수정 + 투두(items) 갱신 (편집자 역할)
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const body = await req.json().catch(() => null);
  const parsed = eventUpdateSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  await connectDB();
  const ev: any = await Event.findById(params.id);
  if (!ev || ev.deletedAt) return json({ error: "프로젝트를 찾을 수 없습니다." }, 404);
  if (!canManageEventDoc(user, (ev.teamIds ?? []).map(String))) return json({ error: "프로젝트를 수정할 권한이 없습니다." }, 403);

  const d = parsed.data;
  // 합류한 과 — 기본 정보(제목·날짜·장소·단계·종료·보류·총괄 등)는 바꾸지 못한다. 그대로 보낸 값은 괜찮다 (수정 창이 통째로 보낼 수 있어서)
  if (!canOwnEvent(user, ev)) {
    const t = (x: any) => (x ? new Date(x).getTime() : null);
    const changed =
      (d.closed !== undefined && d.closed !== !!ev.closedAt) ||
      (d.title !== undefined && d.title !== ev.title) ||
      (d.eventDate !== undefined && t(d.eventDate) !== t(ev.eventDate)) ||
      (d.endDate !== undefined && t(d.endDate) !== t(ev.endDate)) ||
      (d.prepStart !== undefined && t(d.prepStart) !== t(ev.prepStart)) ||
      (d.location !== undefined && d.location !== (ev.location ?? "")) ||
      (d.description !== undefined && d.description !== (ev.description ?? "")) ||
      (d.meetTime !== undefined && d.meetTime !== (ev.meetTime ?? "")) ||
      (d.meetPlace !== undefined && d.meetPlace !== (ev.meetPlace ?? "")) ||
      (d.type !== undefined && d.type !== (ev.type ?? "")) ||
      (d.color !== undefined && d.color !== (ev.color ?? "")) ||
      (d.ongoing !== undefined && d.ongoing !== !!ev.ongoing) ||
      (d.onHold !== undefined && d.onHold !== !!ev.onHold) ||
      (d.stage !== undefined && d.stage !== (ev.stage ?? "plan")) ||
      (d.managerId !== undefined && String(d.managerId ?? "") !== String(ev.managerId ?? ""));
    if (changed) return json({ error: "프로젝트 제목·날짜·장소·단계·종료처럼 기본 정보(설명·집결 시간·장소 포함)는 주관 과·부장단만 바꿀 수 있어요. 우리 과 할 일·포지션·식순·문서는 고칠 수 있어요." }, 403);
  }
  // 동시 편집 — 화면을 불러온 뒤 다른 사람이 할 일·식순·포지션·마일스톤을 고쳤으면 통째 저장으로 덮어쓰지 않는다
  // (내가 연달아 고친 것은 괜찮다 — 마지막으로 고친 사람이 나면 통과)
  const listEdit = d.items !== undefined || d.program !== undefined || d.positions !== undefined || d.milestones !== undefined;
  if (listEdit && d.baseUpdatedAt && ev.updatedAt && ev.updatedAt.getTime() > Date.parse(d.baseUpdatedAt) + 500
      && ev.editedBy && String(ev.editedBy) !== user.id) {
    return json({ error: "그 사이 다른 사람이 이 프로젝트를 고쳤어요. 최신 내용으로 다시 불러왔으니 다시 한번 해 주세요.", conflict: true }, 409);
  }
  if (listEdit) ev.editedBy = user.id;
  // 행사 종료(보관) / 재개
  if (d.closed !== undefined) {
    ev.closedAt = d.closed ? new Date() : null;
    await logActivity({
      actorId: user.id, actorName: user.name, action: "status", targetType: "event",
      targetTitle: ev.title, meta: { detail: d.closed ? "프로젝트 종료" : "프로젝트 재개" },
    });
  }
  if (d.retro !== undefined) ev.retro = { good: d.retro.good.trim(), bad: d.retro.bad.trim(), next: d.retro.next.trim(), by: user.name ?? "", at: new Date() };
  if (d.title !== undefined) ev.title = d.title;
  if (d.description !== undefined) ev.description = d.description;
  // 참여 과는 바꾸지 않는다. 행사 담당자·우선순위는 쓰지 않음 (할 일에만 담당자)
  if (d.eventDate !== undefined) ev.eventDate = d.eventDate ? new Date(d.eventDate) : null;
  if (d.endDate !== undefined) ev.endDate = d.endDate ? new Date(d.endDate) : null;
  if (d.prepStart !== undefined) ev.prepStart = d.prepStart ? new Date(d.prepStart) : null;
  // 날짜 순서 — 끝날이 행사일보다 앞이면 없앤다, 준비 시작이 행사일보다 뒤면 없앤다
  if (ev.endDate && (!ev.eventDate || ev.endDate <= ev.eventDate)) ev.endDate = null;
  if (ev.prepStart && ev.eventDate && ev.prepStart >= ev.eventDate) ev.prepStart = null;
  if (d.location !== undefined) ev.location = d.location;
  if (d.meetTime !== undefined) ev.meetTime = d.meetTime;
  if (d.meetPlace !== undefined) ev.meetPlace = d.meetPlace;
  if (d.brief !== undefined) ev.brief = d.brief;
  if (d.type !== undefined) ev.type = d.type;
  if (d.color !== undefined) ev.color = d.color;
  if (d.ongoing !== undefined) ev.ongoing = d.ongoing;
  if (d.onHold !== undefined) ev.onHold = d.onHold;
  if (d.stage !== undefined) ev.stage = d.stage;
  const prevManagerId = ev.managerId ? String(ev.managerId) : ""; // 아래 담당자 검사에서 '원래 있던 사람' 판단용 (바꾸기 전 값)
  if (d.managerId !== undefined) ev.managerId = d.managerId || null; // 총괄 책임자
  // 목록 전체 비우기(있던 것 → 0)는 행사 주인만 — 할 일(items)과 같은 규칙. 합류한 과가 포지션·식순·마일스톤을 통째로 지우던 문제 (보안 점검 2026-12-15)
  {
    const wipes =
      (d.positions !== undefined && d.positions.length === 0 && (ev.positions ?? []).length > 0) ||
      (d.program !== undefined && d.program.length === 0 && (ev.program ?? []).length > 0) ||
      (d.milestones !== undefined && d.milestones.length === 0 && (ev.milestones ?? []).some((m: any) => canSeeItem(user, m)));
    if (wipes && !canDeleteEvent(user, ev)) return json({ error: "목록 전체를 비우려면 프로젝트 삭제 권한이 필요합니다." }, 403);
  }
  // 담당자·포지션·총괄 — 이 행사에 합류한 과(부장단 포함)의 활성 사용자만. 아무 사용자 ID로 알림·내 캘린더 끼워 넣기 차단
  {
    const ids = new Set<string>();
    if (d.managerId) ids.add(d.managerId);
    for (const p of d.positions ?? []) for (const u of p.userIds ?? []) ids.add(u);
    for (const it of d.items ?? []) if (it.assigneeId) ids.add(it.assigneeId);
    for (const m of d.milestones ?? []) for (const a of msIds(m)) ids.add(a);
    const evTeamIds = (ev.teamIds ?? []).map(String);
    if (ids.size && evTeamIds.length) { // 과 없는 행사는 예전처럼
      const okIds = new Set(await filterValidAssignees(Array.from(ids).filter((x) => mongoose.isValidObjectId(x)), evTeamIds, { board: true }));
      // 이미 들어 있던 사람은 그대로 허용 (예전 데이터·과를 옮긴 사람 때문에 저장이 막히지 않게)
      for (const p of ev.positions ?? []) for (const u of p.userIds ?? []) okIds.add(String(u));
      for (const it of ev.items ?? []) if (it.assigneeId) okIds.add(String(it.assigneeId));
      for (const m of ev.milestones ?? []) for (const a of msIds(m)) okIds.add(a);
      if (prevManagerId) okIds.add(prevManagerId);
      const bad = Array.from(ids).filter((x) => !okIds.has(x));
      if (bad.length) return json({ error: "이 프로젝트에 합류한 과 사람만 지정할 수 있어요." }, 400);
    }
  }
  // 마일스톤 — 통째로 갱신 (_id 유지). 행사일 기준(offset)이 아니면 날짜를 직접
  let removedTodos: string[] = [];
  if (d.milestones !== undefined) {
    // 담당자 = 그 사람의 TODO가 된다 — 남에게 맡기는 것은 TODO를 보낼 수 있는 사람(과장·부과장·부장단)만, 그 외는 자기 자신만
    const prevAssignee = new Map<string, string[]>((ev.milestones ?? []).map((m: any) => [String(m._id), msIds(m)]));
    if (!canCreateDirective(user) && d.milestones.some((m) => msIds(m).some((a) => a !== user.id && !(m.id ? prevAssignee.get(m.id) ?? [] : []).includes(a)))) {
      return json({ error: "마일스톤 담당자는 과장·부과장·부장단이 정할 수 있어요. (자기 자신은 누구나)" }, 403);
    }
    const prevDir = new Map((ev.milestones ?? []).map((m: any) => [String(m._id), m.directiveId ?? null]));
    const keepIds = new Set(d.milestones.map((m) => m.id).filter(Boolean) as string[]);
    removedTodos = (ev.milestones ?? []).filter((m: any) => m.directiveId && canSeeItem(user, m) && !keepIds.has(String(m._id))).map((m: any) => String(m.directiveId));
    const evTeamSet = new Set((ev.teamIds ?? []).map(String));
    const prevDone = new Map((ev.milestones ?? []).map((m: any) => [String(m._id), m.doneAt]));
    const prevBy = new Map((ev.milestones ?? []).map((m: any) => [String(m._id), m.createdBy ?? null]));
    const hiddenMs = (ev.milestones ?? []).filter((m: any) => !canSeeItem(user, m)).map((m: any) => (m.toObject ? m.toObject() : m));
    const hiddenMsIds = new Set(hiddenMs.map((m: any) => String(m._id)));
    ev.milestones = [...hiddenMs, ...d.milestones.filter((m) => !(m.id && hiddenMsIds.has(m.id))).map((m) => ({
      ...(m.id && mongoose.isValidObjectId(m.id) ? { _id: m.id } : {}),
      title: m.title,
      offset: m.offset ?? null,
      date: m.offset === null || m.offset === undefined ? (m.date && !isNaN(+new Date(m.date)) ? new Date(m.date) : null) : null,
      done: !!m.done,
      time: m.time ?? "", round: m.round ?? "", mtype: m.mtype ?? "",
      doneAt: m.done ? (m.id ? prevDone.get(m.id) ?? new Date() : new Date()) : null,
      visibility: cleanVis(m.visibility), createdBy: (m.id ? prevBy.get(m.id) : null) ?? user.id,
      teamId: m.teamId && (evTeamSet.size === 0 || evTeamSet.has(m.teamId)) ? m.teamId : null,
      assigneeId: msIds(m)[0] ?? null, assigneeIds: msIds(m),
      directiveId: (m.id ? prevDir.get(m.id) : null) ?? null, // 연결된 TODO는 서버가 관리 (보낸 값은 안 믿는다)
    }))];
  }
  // 템플릿 더하기 — 이미 있는 이름은 건너뛰고, 할 일은 내 과(부장단은 첫 과)로
  if (d.applyTemplate) {
    const tpl = EVENT_TEMPLATES[d.applyTemplate];
    const evTeams = (ev.teamIds ?? []).map(String);
    const team = user.teamId && evTeams.includes(String(user.teamId)) ? String(user.teamId) : evTeams[0] ?? null;
    const haveM = new Set((ev.milestones ?? []).map((m: any) => m.title));
    const haveI = new Set((ev.items ?? []).map((i: any) => i.title));
    for (const [title, offset] of tpl.milestones) if (!haveM.has(title)) ev.milestones.push({ title, offset });
    if (team) for (const title of tpl.items) if (!haveI.has(title)) ev.items.push({ title, status: "todo", teamId: team });
    if (!ev.type) ev.type = d.applyTemplate;
  }

  // 포지션 — 새로 배정된 사람에게 알림 (본인 제외)
  const newlyPlaced = new Map<string, string[]>();
  if (d.positions !== undefined) {
    const before = new Set<string>();
    for (const p of ev.positions ?? []) for (const u of p.userIds ?? []) before.add(`${String(p._id)}:${String(u)}`);
    ev.positions = d.positions.map((p) => ({
      ...(p.id && mongoose.isValidObjectId(p.id) ? { _id: p.id } : {}),
      name: p.name,
      userIds: Array.from(new Set(p.userIds ?? [])),
      note: p.note ?? "",
    }));
    for (const p of d.positions) {
      for (const u of Array.from(new Set(p.userIds ?? []))) {
        if (u === user.id || (p.id && before.has(`${p.id}:${u}`))) continue;
        if (!newlyPlaced.has(u)) newlyPlaced.set(u, []);
        newlyPlaced.get(u)!.push(p.name);
      }
    }
  }

  // 할 일 담당자가 새로 지정된 사람 수집 (본인 제외) — 저장 후 알림
  const newlyAssigned = new Map<string, string[]>();
  const reviewFor: { owner: string; title: string }[] = []; // 점검 요청 (맡긴 사람에게)
  if (d.items !== undefined) {
    // 할 일 전체 비우기(N>0 → 0)는 행사 삭제 권한이 있는 사람만 — 편집권한만으로 전체 파괴 방지
    // (내가 볼 수 있는 할 일 기준 — 못 보는 할 일은 어차피 그대로 남으니 '전체 비우기'가 아니다)
    if ((ev.items ?? []).some((it: any) => canSeeItem(user, it)) && d.items.length === 0 && !canDeleteEvent(user, ev)) {
      return json({ error: "프로젝트 할 일 전체를 비우려면 프로젝트 삭제 권한이 필요합니다." }, 403);
    }
    const before = new Map((ev.items ?? []).map((it: any) => [String(it._id), it.assigneeId ? String(it.assigneeId) : ""]));
    // 할 일은 과마다 따로 — 과장·부과장은 우리 과 할 일만 더하고 고치고 지운다. 부장단·관리자는 모든 과.
    // 다른 과 할 일은 요청에 무엇이 오든 DB에 있던 그대로 둔다 (빠져 있어도 지우지 않는다)
    const evTeams = (ev.teamIds ?? []).map(String);
    const firstTeam = evTeams[0] ?? null;
    const allTeamsOk = user.role === "admin" || isBoardRole(user.role);
    const myTeam = user.teamId && evTeams.includes(String(user.teamId)) ? String(user.teamId) : null;
    const teamOf = (it: any) => (it.teamId ? String(it.teamId) : firstTeam);
    const mayEdit = (team: string | null) => allTeamsOk || (!!myTeam && team === myTeam);
    const hiddenIds = new Set((ev.items ?? []).filter((it: any) => !canSeeItem(user, it)).map((it: any) => String(it._id)));
    const old = new Map<string, any>((ev.items ?? []).map((it: any) => [String(it._id), it]));
    const seen = new Set<string>();
    const next: any[] = [];
    for (const it of d.items) {
      const prev = it.id ? old.get(String(it.id)) : null;
      if (prev && hiddenIds.has(String(prev._id))) { seen.add(String(prev._id)); next.push(prev.toObject ? prev.toObject() : prev); continue; } // 못 보는 항목 — 그대로
      if (prev) {
        seen.add(String(prev._id));
        const team = teamOf(prev);
        if (!mayEdit(team)) { next.push(prev.toObject ? prev.toObject() : prev); continue; } // 다른 과 할 일 — 그대로
        const moveTo = allTeamsOk && it.teamId && evTeams.includes(String(it.teamId)) ? String(it.teamId) : team; // 과 옮기기는 부장단·관리자만
        // 점검 — 맡긴 사람이 따로 있으면, 다른 사람이 완료를 누를 때 '점검 대기'로
        // 맡긴 사람은 담당자를 새로 정해 준 사람 — 날짜·메모만 고친 사람이 맡긴 사람이 되지 않게
        const prevAssignee = prev.assigneeId ? String(prev.assigneeId) : "";
        const owner = prev.ownerId ? String(prev.ownerId) : (it.assigneeId && it.assigneeId !== user.id && it.assigneeId !== prevAssignee ? user.id : null);
        let status = it.status ?? "todo";
        if (status === "done" && prev.status !== "done" && owner && owner !== user.id) {
          status = "review";
          if (prev.status !== "review") reviewFor.push({ owner, title: it.title }); // 이미 점검 대기면 다시 알리지 않는다
        }
        next.push({ _id: prev._id, title: it.title, status, teamId: moveTo, assigneeId: it.assigneeId || null, ownerId: owner, createdBy: prev.createdBy ?? (cleanVis(it.visibility) !== "all" ? user.id : null), visibility: cleanVis(it.visibility), dueDate: it.dueDate ? new Date(it.dueDate) : null, note: it.note ?? "" });
      } else {
        // 새 할 일 — 부장단·관리자는 고른 과, 그 외에는 우리 과 (합류하지 않은 과는 추가 불가)
        const team = allTeamsOk ? (it.teamId && evTeams.includes(String(it.teamId)) ? String(it.teamId) : firstTeam) : myTeam;
        if (!team) continue;
        next.push({ title: it.title, status: it.status ?? "todo", teamId: team, assigneeId: it.assigneeId || null, ownerId: it.assigneeId && it.assigneeId !== user.id ? user.id : null, createdBy: user.id, visibility: cleanVis(it.visibility), dueDate: it.dueDate ? new Date(it.dueDate) : null, note: it.note ?? "" });
      }
    }
    // 요청에서 빠진 할 일 — 내가 지울 수 있는 과의 것만 지워지고, 나머지는 남긴다
    for (const [id, prev] of Array.from(old.entries())) {
      if (!seen.has(id) && (!mayEdit(teamOf(prev)) || hiddenIds.has(id))) next.push(prev.toObject ? prev.toObject() : prev);
    }
    ev.items = next;
    for (const it of next) { // 실제로 저장되는 것만 (다른 과 할 일로 알림을 보내지 못하게)
      const a = it.assigneeId ? String(it.assigneeId) : "";
      if (!a || a === user.id) continue;
      const prev = it._id ? (before.get(String(it._id)) ?? "") : "";
      if (a !== prev) {
        if (!newlyAssigned.has(a)) newlyAssigned.set(a, []);
        newlyAssigned.get(a)!.push(it.title);
      }
    }
  }

  // 식순·타임테이블 — items와 동일하게 _id 유지하며 통째로 갱신
  if (d.program !== undefined) {
    ev.program = d.program.map((p) => ({
      ...(p.id && mongoose.isValidObjectId(p.id) ? { _id: p.id } : {}),
      time: p.time ?? "",
      title: p.title,
      note: p.note ?? "",
      must: !!p.must,
    }));
  }

  await ev.save();
  // 마일스톤 담당자 → 그 사람의 TODO (이름·날짜·완료도 같이 맞춘다. 행사일을 옮겨 D-n 날짜가 바뀐 경우 포함)
  if (removedTodos.length || (ev.milestones ?? []).some((m: any) => m.assigneeId || (m.assigneeIds ?? []).length || m.directiveId)) {
    try { await syncMilestoneTodos(ev, user, removedTodos); } catch (e) { console.error("[milestone todo]", (e as Error)?.message); }
  }

  // 알림 — 포지션 배정 + 할 일 담당자 신규 지정
  const dateLabel = ev.eventDate ? (() => { const k = new Date(new Date(ev.eventDate).getTime() + 9 * 3600_000); return ` (${k.getUTCMonth() + 1}/${k.getUTCDate()})`; })() : "";
  for (const [uid, names] of Array.from(newlyPlaced.entries())) {
    await notify([uid], {
      type: "event_assigned",
      title: `🎯 행사 포지션이 정해졌어요 — ${names.join(", ")}`,
      body: `${ev.title}${dateLabel}`,
      link: `/events/${String(ev._id)}`,
    });
  }
  for (const r of reviewFor) {
    await notify([r.owner], {
      type: "event_assigned",
      title: `🔎 점검해 주세요 — ${r.title}`,
      body: `${ev.title} · ${user.name ?? ""}님이 완료했어요. 확인하면 완료돼요.`,
      link: `/events/${String(ev._id)}`,
    });
  }
  for (const [uid, titles] of Array.from(newlyAssigned.entries())) {
    await notify([uid], {
      type: "event_assigned",
      title: "프로젝트 할 일 담당자로 지정됐어요",
      body: `${ev.title} — ${titles.slice(0, 3).join(", ")}${titles.length > 3 ? ` 외 ${titles.length - 3}건` : ""}`,
      link: `/events/${String(ev._id)}`,
    });
  }

  // 행사 필드 수정만 로그 (투두·식순 편집만 있는 경우는 로그 스팸 방지)
  const keys = Object.keys(d);
  const itemsOnly = keys.length >= 1 && keys.every((k) => ["items", "program", "positions", "milestones", "stage"].includes(k));
  if (!itemsOnly) {
    await logActivity({ actorId: user.id, actorName: user.name, action: "update", targetType: "event", targetTitle: ev.title });
  } else {
    await touchChanged("event"); // 투두 이동도 다른 사람 화면에 즉시 반영
  }
  return json({ id: String(ev._id), updatedAt: ev.updatedAt });
}

// DELETE /api/events/:id — admin·과장·부과장 또는 등록자 본인
// 소프트 삭제: 30일간 DB에 남아 있어 복구 가능, 이후 크론이 완전 삭제
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const ev: any = await Event.findById(params.id).lean();
  if (!ev || ev.deletedAt) return json({ error: "프로젝트를 찾을 수 없습니다." }, 404);
  if (!canDeleteEvent(user, ev) || !canSeeTeams(user, (ev.teamIds ?? []).map(String))) {
    return json({ error: "프로젝트 삭제 권한이 없습니다." }, 403);
  }

  await Event.updateOne({ _id: params.id }, { $set: { deletedAt: new Date() } });
  // 마일스톤 담당으로 생긴 TODO 중 아직 안 끝난 것은 같이 지운다 (행사를 되살리면 다음 저장 때 다시 생긴다)
  await Directive.deleteMany({ "milestone.eventId": params.id, status: { $ne: "done" } }).catch(() => null);
  await logActivity({ actorId: user.id, actorName: user.name, action: "delete", targetType: "event", targetTitle: ev.title });
  return json({ deleted: true });
}
