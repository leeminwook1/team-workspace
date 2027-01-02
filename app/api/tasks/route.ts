import { taskIssues } from "@/lib/taskChecks";
import { hiddenAllDeptsFor } from "@/lib/taskAdopt";
import { notifyAssigned, notifyTeamNewTasks, notifyAudience } from "@/lib/assignNotice";
import { headsTargets } from "@/lib/rsvp";
import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { User } from "@/models/User";
import "@/models/Team";
import "@/models/User";
import "@/models/Category";
import { requireActiveUser, json, limitWrites } from "@/lib/api";
import { canCreateTaskInAll, visibleTeamIds } from "@/lib/permissions";
import { taskCreateSchema } from "@/lib/validations";
import { logActivity } from "@/lib/activity";
import { notify } from "@/lib/notify";
import { filterValidAssignees } from "@/lib/assignees";
import { Reservation } from "@/models/Reservation";
import { taskWindow, findConflicts, conflictMessage, syncTaskReservations, findUnavailableResources, unavailableMessage } from "@/lib/taskReservations";
import { addInterval, RECUR_BATCH_CAP } from "@/lib/recurrence";
import { dateOccurrences } from "@/lib/repeatRule";
import { foreignMessage } from "@/lib/resourceAccess";
import { validPartners, splitEquipment, notifyBorrowRequests } from "@/lib/partners";
import { syncTeamPipes } from "@/lib/pipelines";
import { resolveDeptId, deptHas, PICK_DEPT_MSG, getDepts, getDeptById, isOrgUser, boardTeamId } from "@/lib/dept";
import type { StepKey } from "@/lib/pipeline";
import { rsvpTargetsWithTeam, rsvpSummary, rsvpTargetIds, defaultRsvpDeadline, sendRsvpRequest, isMeetingCategory } from "@/lib/rsvp";
import { serializePipeline, isShootCategory, defaultReportDue } from "@/lib/pipeline";
import { initWork } from "@/lib/workSteps";
import { Category } from "@/models/Category";
import { linksFor, resolveLink, notifyLinked } from "@/lib/taskLinks";
import { cleanCertainty, certaintyScope } from "@/lib/certainty";

function serialize(t: any, resourcesByTask?: Map<string, { id: string; name: string }[]>, meId?: string, nameById?: Map<string, string>, stepsByTeam?: Map<string, StepKey[]>, links?: Map<string, any[]>) {
  const primary = t.teamIds?.[0] ? String(t.teamIds[0]._id ?? t.teamIds[0]) : "";
  return {
    resources: resourcesByTask?.get(String(t._id)) ?? [],
    id: String(t._id),
    title: t.title,
    description: t.description,
    agenda: t.agenda ?? "",
    shoot: t.shoot ?? null, // 촬영 기록
    teams: (t.teamIds ?? [])
      .filter(Boolean)
      .map((tm: any) => ({ id: String(tm._id ?? tm), name: tm.name ?? "", color: tm.color ?? "#8b95a1" })),
    category: t.categoryId
      ? { id: String(t.categoryId._id ?? t.categoryId), name: t.categoryId.name ?? "", color: t.categoryId.color ?? "#8b95a1", isShoot: isShootCategory(t.categoryId.name, t.categoryId.isShoot) }
      : null,
    work: (t.work ?? []).map((w: any) => ({ name: w.name, doneAt: w.doneAt ?? null })), // 작업 단계
    certainty: t.certainty ?? "confirmed", // 확정도
    assignees: (t.assignees ?? []).map((a: any) => ({
      id: String(a._id ?? a),
      name: a.name ?? "",
    })),
    createdBy: t.createdBy?.name
      ? { id: String(t.createdBy._id ?? t.createdBy), name: t.createdBy.name }
      : (t.createdBy ? { id: String(t.createdBy), name: "" } : null),
    startDate: t.startDate,
    endDate: t.endDate,
    allDay: t.allDay,
    status: t.status,
    priority: t.priority,
    location: t.location,
    recurrenceId: t.recurrenceId ? String(t.recurrenceId) : null,
    pipeline: serializePipeline(t.pipeline, stepsByTeam?.get(primary)), // 주관 과 진행 (과별 진행은 상세에서)
    rsvp: rsvpSummary(t.rsvp, meId, nameById),
    linkGroup: t.linkGroup ? String(t.linkGroup) : null, // 다른 과와 연결된 같은 일정
    allDepts: !!t.allDepts, // 🏢 전체 과 일정 — 고치기·지우기는 부장단·관리자·올린 사람만
    audience: t.audience || "", // 부장단·과장 모임 — 물어본 과장은 우리 과 일정이 아니어도 달력에
    links: links?.get(String(t._id)) ?? [],
  };
}


// GET /api/tasks?from=&to=&team= — 기간·팀별 업무 조회 (조회 범위는 역할에 따름)
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const url = new URL(req.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const team = url.searchParams.get("team");

  await connectDB();
  const q: any = {};
  if (from && to) {
    q.startDate = { $lt: new Date(to) };
    q.endDate = { $gt: new Date(from) };
  } else {
    // 기간 미지정 시 전량 반환 방지 — 최근 1년 ~ 1년 뒤 창으로 제한
    q.startDate = { $lt: new Date(Date.now() + 365 * 86400_000) };
    q.endDate = { $gt: new Date(Date.now() - 365 * 86400_000) };
  }

  // 설계 3.2 — 전사 역할은 전체, 그 외는 소속 팀만 (teamIds 배열에 하나라도 포함되면 매치)
  const scope = visibleTeamIds(user);
  if (scope === "all") {
    if (team) q.teamIds = team;
  } else {
    if (scope.length === 0) return json({ tasks: [] });
    // 부장단·과장 모임에 물어본 사람은 우리 과 일정이 아니어도 본다
    q.$or = [{ teamIds: team && scope.includes(team) ? team : { $in: scope } }, ...(team ? [] : [{ audience: { $in: ["heads", "leads"] }, "rsvp.targets": user.id }])];
  }

  Object.assign(q, certaintyScope(user)); // 제안 일정은 부장단·과장만
  // 성능 (200명 부하 테스트) — 텔레그램 메시지 번호·알림 기록처럼 목록에 안 쓰는 큰 필드는 빼고,
  // 과 이름·색은 캐시(getDepts)에서, 담당자·등록자·참석자 이름은 한 번에 조회한다
  const [tasks, depts] = await Promise.all([
    Task.find(q)
      .select("-rsvp.tgMessages -notice")
      .populate("categoryId", "name color isShoot")
      .sort({ startDate: 1 })
      .lean() as Promise<any[]>,
    getDepts(),
  ]);
  // 우리 과 촬영으로 가져온 부장단 일정은 과 달력에서 숨긴다 (우리 과 촬영 일정 하나만) — 부장단·관리자는 묶어서 하나로
  if (scope !== "all") {
    const hide = await hiddenAllDeptsFor(tasks, user.teamId);
    if (hide.size) for (let i = tasks.length - 1; i >= 0; i--) if (hide.has(String(tasks[i]._id))) tasks.splice(i, 1);
  }
  const deptById = new Map(depts.map((d) => [d.id, d]));
  const userIds = new Set<string>();
  for (const t of tasks) {
    for (const a of t.assignees ?? []) userIds.add(String(a));
    if (t.createdBy) userIds.add(String(t.createdBy));
    for (const r of t.rsvp?.responses ?? []) if (r.status === "yes") userIds.add(String(r.userId)); // 참석자 이름 (달력 칸)
  }

  // 연동 장비·사람 이름·연결된 같은 일정 — 서로 독립이라 동시에
  const [linked, people, links]: [any[], any[], Map<string, any[]>] = await Promise.all([
    Reservation.find({
      relatedTaskId: { $in: tasks.map((t: any) => t._id) },
      status: { $in: ["booked", "pending"] }, // 협력 과 장비 대여 요청(승인 대기)도 이 일정 장비로
    }).populate("resourceId", "name").populate("reservedBy", "name").select("relatedTaskId resourceId reservedBy status").lean() as Promise<any[]>,
    userIds.size ? User.find({ _id: { $in: Array.from(userIds) } }).select("name").lean() as Promise<any[]> : Promise.resolve([]),
    linksFor(tasks, user),
  ]);
  const nameById = new Map<string, string>(people.map((u: any) => [String(u._id), u.name]));
  for (const t of tasks) {
    t.teamIds = (t.teamIds ?? []).map((id: any) => { const d = deptById.get(String(id)); return d ? { _id: id, name: d.name, color: d.color } : id; });
    t.assignees = (t.assignees ?? []).map((id: any) => ({ _id: id, name: nameById.get(String(id)) ?? "" }));
    if (t.createdBy) t.createdBy = { _id: t.createdBy, name: nameById.get(String(t.createdBy)) ?? "" };
  }
  const resourcesByTask = new Map<string, { id: string; name: string; ownerId?: string; ownerName?: string }[]>();
  for (const r of linked) {
    if (!r.resourceId) continue;
    const key = String(r.relatedTaskId);
    if (!resourcesByTask.has(key)) resourcesByTask.set(key, []);
    resourcesByTask.get(key)!.push({
      id: String(r.resourceId._id),
      name: r.status === "pending" ? `${r.resourceId.name} (승인 대기)` : r.resourceId.name,
      ownerId: r.reservedBy ? String(r.reservedBy._id ?? r.reservedBy) : undefined,
      ownerName: r.reservedBy?.name ?? undefined,
    });
  }

  const stepsByTeam = new Map(depts.map((d) => [d.id, d.pipelineSteps]));
  return json({ tasks: tasks.map((t: any) => serialize(t, resourcesByTask, user.id, nameById, stepsByTeam, links)) });
}

// POST /api/tasks — 일정 등록 (과 소속 전원은 자기 과에, 부장단·admin은 고른 과에)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  // 한꺼번에 쏟아붓기 방지 — 1초에 20건씩 API로 바로 보내던 등록(분류·시간 없이)을 막고 '여러 일정 한 번에 등록' 화면으로
  const burst = await limitWrites(`taskburst:${user.id}`, 5, 5_000);
  if (burst) return json({ error: "일정을 너무 빠르게 연달아 등록하고 있어요. 여러 개는 달력의 [여러 개 등록] 화면(/calendar/bulk)에서 미리 보고 한 번에 등록해 주세요." }, 429);
  const limited = await limitWrites(`taskcreate:${user.id}`, 30, 60_000);
  if (limited) return limited;

  const body = await req.json().catch(() => null);
  const parsed = taskCreateSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const d = parsed.data;
  // 과원은 항상 자기 과, 부장단·관리자는 고른 과 (한 일정 = 한 과)
  const deptId = await resolveDeptId(user, d.teamIds?.[0]);
  if (!deptId) return json({ error: PICK_DEPT_MSG }, 400);
  if (!canCreateTaskInAll(user, [deptId])) {
    return json({ error: "일정을 등록할 권한이 없습니다." }, 403);
  }
  // 전체 과 일정 — 부장단·관리자. 일정은 하나(부장단 달력에 하나로), 모든 과 달력에 보이고 참석 확인은 과마다 따로 모은다
  let allDepts = !!d.allDepts && isOrgUser(user);
  // 부장단·과장 일정 — 부장단과 과장(·부과장)만 본다. 일정은 부장단 일정 하나로 두고 과원 달력엔 올리지 않는다.
  // 참석 확인을 켜면 그 사람들에게 참석을 묻고, 끄면 안내 알림만 (볼 사람은 rsvp.targets에 — 달력 조회 기준)
  const audience: "" | "heads" | "leads" = isOrgUser(user) && (!d.repeat || d.repeat === "none") && (d.rsvpAudience === "heads" || d.rsvpAudience === "leads") ? d.rsvpAudience : "";
  if (allDepts && (d.pickedDepts?.length ?? 0) > 0) {
    // 여러 과 고르기 — 고른 과들에만 (활성·실제 과만, 고른 순서대로. 첫 과가 주관)
    const ok = new Set((await getDepts()).filter((x) => !x.isTest).map((x) => x.id));
    const picked = Array.from(new Set(d.pickedDepts!.map(String))).filter((id) => ok.has(id));
    if (picked.length < 2) return json({ error: "여러 과에 올리려면 과를 두 개 이상 골라주세요." }, 400);
    d.teamIds = picked;
  } else if (allDepts) {
    d.teamIds = [deptId, ...(await getDepts()).filter((x) => !x.isTest && x.id !== deptId).map((x) => x.id)];
  } else {
    // 공동 일정 — 주관 과의 협력 과만 함께 붙일 수 있다 (협력 과에 등록 권한이 없어도 된다)
    const partnerIds = await validPartners(deptId, d.partnerTeamIds);
    d.teamIds = [deptId, ...partnerIds];
  }
  // 모임 대상 과 — 전체 과·여러 과를 골랐으면 그 과들, 부장단 일정이면 모든 과, 다른 한 과면 그 과
  let headTeams: string[] = [];
  // 부장단 팀 — 소속 과가 없는 관리자도 부장단 일정으로 (등록 창에서 고른 과를 부장단으로 잘못 보던 것)
  const boardTeam = (await boardTeamId()) ?? (user.teamId ? String(user.teamId) : String(deptId));
  if (audience) {
    const real = (await getDepts()).filter((x) => !x.isTest && x.id !== boardTeam).map((x) => x.id);
    headTeams = (allDepts || d.teamIds.length > 1 ? d.teamIds.map(String) : String(deptId) === boardTeam ? real : [String(deptId)]).filter((id) => id !== boardTeam);
    d.teamIds = [boardTeam];
    allDepts = false;
  }
  if (new Date(d.endDate) < new Date(d.startDate)) {
    return json({ error: "종료가 시작보다 빠를 수 없습니다." }, 400);
  }

  await connectDB();
  // 등록 점검 — 종일인데 제목에 시각, 지난 날짜·먼 날짜(연도 실수), 같은 때 비슷한 일정. 확인(confirm) 없으면 되묻는다
  {
    const issues = (await taskIssues({ title: d.title, start: new Date(d.startDate), end: new Date(d.endDate), allDay: d.allDay, linkTo: d.linkTo }))
      .filter((x) => !(d.confirm ?? []).includes(x.code));
    if (issues.length) return json({ error: issues.map((x) => x.message).join("\n"), code: "confirm", issues }, 409);
  }
  // 담당자는 관여 팀의 활성 소속자만 — 임의 userId 주입·알림 스팸 차단 (join과 동일 정책)
  const validAssignees = await filterValidAssignees(d.assignees ?? [], d.teamIds, { board: true });
  const { repeat, repeatUntil, repeatDates, resourceIds, resourceOwners, pipelineOn: _pipelineOn, rsvpOn: _rsvpOn, availOn: _availOn, partnerTeamIds: _partners, linkTo, allDepts: _all, pickedDepts: _picked, confirm: _confirm, batch, ...fields } = d;
  void _pipelineOn; void _rsvpOn; void _availOn; void _partners; void _all; void _confirm;
  // 장비별 담당자 — 이 일정의 담당자(또는 등록자)만 허용, 그 외 값은 무시(등록자로 대체)
  const ownerAllowed = new Set([...validAssignees, user.id]);
  const owners: Record<string, string> = {};
  for (const [rid, uid] of Object.entries(resourceOwners ?? {})) {
    if ((resourceIds ?? []).includes(rid) && ownerAllowed.has(uid)) owners[rid] = uid;
  }
  const certainty = cleanCertainty(d.certainty, user); // 확정도 — 미정·제안은 알림을 보내지 않는다
  const quiet = certainty !== "confirmed";
  const base = {
    ...fields,
    allDepts,
    audience,
    certainty,
    assignees: validAssignees,
    categoryId: d.categoryId || null,
    createdBy: user.id,
  };
  const start = new Date(d.startDate);
  const end = new Date(d.endDate);

  // 대여 장비 — 반복 일정과는 함께 불가, 충돌 시 업무 생성 전에 거절
  const equip = resourceIds ?? [];
  if (equip.length > 0 && repeat && repeat !== "none") {
    return json({ error: "반복 일정에는 장비 예약을 함께 설정할 수 없습니다." }, 400);
  }
  const window = taskWindow({ startDate: start, endDate: end, allDay: d.allDay });
  // 협력 과 장비는 대여 요청으로(그 과 과장 승인), 그 밖의 다른 과 장비는 지금처럼 막는다
  const equipSplit = await splitEquipment(equip, deptId);
  if (equip.length > 0) {
    if (equipSplit.blocked.length > 0) return json({ error: foreignMessage(equipSplit.blocked) }, 403);
    const unavailable = await findUnavailableResources(equip);
    if (unavailable.length > 0) return json({ error: unavailableMessage(unavailable) }, 409);
    const conflicts = await findConflicts(equip, window);
    if (conflicts.length > 0) return json({ error: conflictMessage(conflicts) }, 409);
  }

  // 담당자로 지정된 사람에게 알림 (등록자 본인 제외)
  // 어떤 일정인지(때·장소·분류·내용)와 지정한 사람을 같이 — 반복 일정은 첫 회차 기준 + 몇 회인지
  // 담당자 없이 올린 확정 일정은 과 전체에 '새 일정' 알림 (여러 개 등록은 다 올린 뒤 한 번에 묶어서)
  const notifyAssignees = async (task: any, count = 1) => {
    if (quiet) return;
    if (validAssignees.length) await notifyAssigned(task, validAssignees, user, count > 1 ? { note: `🔁 반복 일정 ${count}회 — 첫 회차 기준이에요` } : undefined);
    else if (!batch) await notifyTeamNewTasks([task], user, { repeatCount: count });
  };

  // 촬영 진행 관리 — 명시값 우선, 없으면 촬영 카테고리일 때 자동 (반복 일정은 제외)
  // 참석 확인 — 명시값 우선, 없으면 "모임" 카테고리일 때 자동 (반복 일정은 제외)
  let workSteps: ReturnType<typeof initWork> | null = null; // 분류 작업 단계
  let pipelineOn = d.pipelineOn;
  let rsvpOn = d.rsvpOn;
  if (d.categoryId) {
    const cat: any = await Category.findById(d.categoryId).select("name isShoot steps").lean();
    if (cat?.steps?.length) workSteps = initWork(cat.steps);
    if (pipelineOn === undefined) pipelineOn = isShootCategory(cat?.name, cat?.isShoot);
    if (rsvpOn === undefined) rsvpOn = isMeetingCategory(cat?.name);
  }
  if (workSteps) (base as any).work = workSteps; // 반복 일정도 회차마다 단계
  if (pipelineOn && !(await deptHas(deptId, "pipeline"))) pipelineOn = false; // 촬영 진행을 쓰지 않는 과
  if (allDepts) pipelineOn = false; // 전체 과 일정에는 촬영 진행을 붙이지 않는다
  const pipeline = pipelineOn ? { on: true, reportDue: defaultReportDue(end) } : undefined;

  // 다른 과의 같은 일정과 연결 — 단건만 (제목이 비슷하고 시간이 겹쳐야)
  let link: { group: any; target: any } | null = null;
  if (linkTo) {
    if (repeat && repeat !== "none") return json({ error: "반복 일정은 다른 과 일정과 연결할 수 없어요." }, 400);
    const r = await resolveLink(linkTo, { title: d.title, start, end, teamId: deptId });
    if ("error" in r) return json({ error: r.error }, 400);
    link = r;
  }

  // 단건
  if (!repeat || repeat === "none") {
    // 촬영 가능 여부 — 담당자 없이 올린 일정에서 켰을 때 과원 전체에게 가능·불가를 묻는다 (모임 참석 확인보다 우선)
    const availOn = !!d.availOn && validAssignees.length === 0;
    const askOn = availOn || rsvpOn;
    // 공동 촬영의 촬영 가능 여부는 과별로 — 올린 과에만 먼저 묻고, 협력 과는 그 과 과장이 일정 상세에서 [우리 과에 묻기]
    // 전체 과 일정은 모든 과에 한 번에 묻고, 응답은 과마다 따로 모은다
    const split = (availOn && (d.teamIds ?? []).length > 1) || (allDepts && askOn) || (!!audience && askOn);
    const askTeams = split && !allDepts ? [deptId] : d.teamIds; // 모임 참석 확인은 공동 일정이면 두 과 모두
    const withTeam = audience ? await headsTargets(audience, headTeams, boardTeam) : askOn ? await rsvpTargetsWithTeam(askTeams.map(String)) : [];
    const rsvpTargets = withTeam.map((x) => x.id);
    const rsvp = askOn ? {
      on: true, kind: availOn ? "shoot" : "meeting", targets: rsvpTargets, deadline: defaultRsvpDeadline(start), responses: [],
      ...(split ? { split: true, askedTeams: audience ? Array.from(new Set(withTeam.map((x) => x.teamId))) : allDepts ? d.teamIds.map(String) : [deptId], closedTeams: [], teamOf: Object.fromEntries(withTeam.map((x) => [x.id, x.teamId])) } : {}),
    } : audience ? { on: false, kind: "meeting", targets: rsvpTargets, responses: [] } : undefined; // 과장 일정 — 묻지 않고 볼 사람만
    const doc: any = { ...base, startDate: start, endDate: end, ...(pipeline ? { pipeline } : {}), ...(rsvp ? { rsvp } : {}), ...(link ? { linkGroup: link.group } : {}) };
    await syncTeamPipes(doc); // 공동 일정 — 촬영 진행을 쓰는 협력 과에도 진행을 따로 만든다
    const task = await Task.create(doc);
    let raced: string[] = [];
    if (equip.length > 0) {
      const r = await syncTaskReservations(task, equip, window, user.id, owners, equipSplit.request);
      raced = r.raced;
      await notifyBorrowRequests(r.requested, task.title, user);
    }
    await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetTitle: task.title });
    await notifyAssignees(task);
    // 미정·제안 일정은 참석 확인·가능 여부를 아직 보내지 않는다 — 확정하면 그때 보낸다
    if (rsvp?.on && !quiet) await sendRsvpRequest(task, rsvpTargets); // 등록한 사람도 같은 메시지를 받는다 (텔레그램에서 바로 응답·현황 확인)
    else if (audience && !quiet) await notifyAudience(task, rsvpTargets, user);
    if (split && !allDepts && !quiet) await notifyPartnerAsk(task, String(deptId), user.id);
    if (link) await notifyLinked(link.target, task.title, (await getDeptById(deptId))?.name ?? "다른 과", user.id);
    // 동시 예약으로 일부 장비 연동이 밀렸으면 성공(201)이되 경고를 함께 반환
    const warning = raced.length > 0 ? `동시 예약으로 일부 장비 연동에 실패했어요: ${raced.join(", ")}` : undefined;
    return json({ id: String(task._id), ...(warning ? { warning } : {}) }, 201);
  }

  // 날짜 직접 지정 — 고른 날짜마다 같은 시각으로 (시작일 포함). 규칙이 없어 크론이 이어서 만들지 않음 (repeatUntil 없음)
  if (repeat === "dates") {
    const occ = dateOccurrences(start, end, d.allDay, repeatDates ?? []);
    if ("error" in occ) return json({ error: occ.error }, 400);
    if (occ.list.length < 2) return json({ error: "반복할 날짜를 하나 이상 더 골라주세요." }, 400);
    const recurrenceId = new mongoose.Types.ObjectId();
    const created = await Task.insertMany(occ.list.map((o) => ({ ...base, recurrenceId, repeatFreq: "dates", startDate: o.startDate, endDate: o.endDate })));
    await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetTitle: `${d.title} (날짜 지정 ${created.length}회)` });
    await notifyAssignees(created[0], created.length);
    return json({ id: String(created[0]._id), count: created.length }, 201);
  }

  // 반복 — repeatUntil까지 오커런스 생성 (기본 3개월, 최대 60개). N일마다(d3)·N주마다(w2)도 같은 방식
  const until = repeatUntil ? new Date(repeatUntil) : addInterval(start, "monthly", 3);
  if (isNaN(until.getTime()) || until < start) {
    return json({ error: "반복 종료일이 시작일보다 빠를 수 없습니다." }, 400);
  }
  const untilEnd = new Date(until.getTime() + 86_400_000); // 종료일 그날까지 포함
  const duration = end.getTime() - start.getTime();
  const recurrenceId = new mongoose.Types.ObjectId();
  const docs: any[] = [];
  // 상한을 넘는 나머지 회차는 크론이 repeatFreq/repeatUntil을 보고 이어서 생성
  for (let i = 0; docs.length < RECUR_BATCH_CAP; i++) {
    const s = addInterval(start, repeat, i);
    if (s >= untilEnd) break;
    docs.push({ ...base, recurrenceId, repeatFreq: repeat, repeatUntil: untilEnd, startDate: s, endDate: new Date(s.getTime() + duration) });
  }
  const created = await Task.insertMany(docs);
  await logActivity({
    actorId: user.id, actorName: user.name, action: "create",
    targetTitle: `${d.title} (반복 ${created.length}회)`,
  });
  await notifyAssignees(created[0], created.length);
  return json({ id: String(created[0]._id), count: created.length }, 201);
}

/** 공동 촬영 — 협력 과 과장·부과장에게 "우리 과에도 촬영 가능 여부를 물을 수 있어요" */
async function notifyPartnerAsk(task: any, fromTeamId: string, actorId: string) {
  const others = (task.teamIds ?? []).map(String).filter((t: string) => t !== fromTeamId);
  if (others.length === 0) return;
  const leads: any[] = await User.find({ status: "active", teamId: { $in: others }, role: { $in: ["leader", "vice_leader"] } }).select("_id").lean();
  const from = (await getDeptById(fromTeamId))?.name ?? "다른 과";
  await notify(leads.map((u) => String(u._id)).filter((id) => id !== actorId), {
    type: "rsvp",
    title: `📸 ${from}가 공동 촬영 가능 여부를 물었어요 — ${task.title}`,
    body: "우리 과에도 물어보려면 일정 상세에서 [우리 과에 묻기]를 눌러 주세요.",
    link: `/calendar?task=${String(task._id)}`,
  });
}
