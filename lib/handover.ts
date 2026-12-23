import { Types } from "mongoose";
import { Task } from "@/models/Task";
import { Directive } from "@/models/Directive";
import { Event } from "@/models/Event";
import { Reservation } from "@/models/Reservation";
import { Resource } from "@/models/Resource";
import { User } from "@/models/User";
import "@/models/Team";
import { canCreateDirective, canEditTaskDoc, canManageDirective, canManageEventDoc, canManageEvents, canManageResourceOf, canOwnEvent, canReserve, isBoardRole, isDeptLead, type Role, type SessionUser } from "./permissions";
import { hiddenProposed } from "./certainty";
import { canSeeItem } from "./itemVisibility";
import { directiveScope } from "./directives";
import { sendReviewRequest } from "./directiveReview";
import { pipeQuery } from "./pipelines";
import { milestoneDate } from "./eventTemplates";
import { syncMilestoneTodos } from "./milestoneTodo";
import { boardTeamId, visibleDepts } from "./dept";
import { touchChanged } from "./changes";

// 인수인계 — 한 사람이 맡은 남은 일을 같은 과의 다른 사람에게 한 번에 넘긴다.
//  · 목록(collect)과 넘기기(apply)가 같은 함수로 모은다 — 화면이 보낸 key는 고르는 데만 쓰고, 권한은 여기서 다시 본다
//  · 넘기는 것: 담당 일정(연동 장비 예약 포함)·받은 TODO·맡긴 TODO의 확인·행사(할 일·마일스톤·포지션·총괄·확인)·장비 예약·장비 담당
//  · 넘기지 않는 것: 끝난 일, 개인 일정, '직접 할 일'(본인만 보는 TODO), 참석 확인 응답, 면담·점검, 과제

export type HandoverKind = "task" | "todo" | "sent" | "event" | "reservation" | "resource";
export type HandoverItem = {
  key: string;
  kind: HandoverKind;
  title: string;
  sub: string; // 역할·상태 (예: 할 일, 총괄 책임자)
  date: string | null; // 언제 (일정 시작·마감·행사일)
  group?: string; // 묶음 이름 (행사 제목)
  link?: string;
  leadOnly?: boolean; // 받는 사람이 과장·부과장·부장단이어야 하는 일
};
type Row = HandoverItem & { run: (to: string) => Promise<boolean> };

/** 인수인계를 할 수 있는 사람 — 과장·부과장(우리 과), 부장단·관리자 */
export function canHandover(u: SessionUser) {
  return u.status === "active" && (u.role === "admin" || isBoardRole(u.role) || isDeptLead(u.role));
}
/** 이 과의 인수인계를 할 수 있나 */
export async function canHandoverIn(u: SessionUser, teamId: string) {
  if (!canHandover(u)) return false;
  if (isDeptLead(u.role)) return String(u.teamId) === teamId;
  return (await visibleDepts(u)).some((d) => d.id === teamId);
}
/** 맡긴 일의 확인·행사 총괄을 받을 수 있는 직급 */
export const canTakeLead = (role: string) => canManageEvents({ id: "", role: role as Role, teamId: null, status: "active" });

const id = (x: any) => (x == null ? "" : String(x._id ?? x));
const iso = (d: any) => (d ? new Date(d).toISOString() : null);
/** 배열에서 from을 to로 — to가 이미 있으면 from만 뺀다 */
const swap = (list: any[], from: string, to: string) => {
  const ids = (list ?? []).map(id);
  return ids.includes(to) ? ids.filter((x) => x !== from) : ids.map((x) => (x === from ? to : x));
};
const msPeople = (m: any): string[] => ((m.assigneeIds ?? []).length ? m.assigneeIds : m.assigneeId ? [m.assigneeId] : []).map(id);

/** from이 맡은 남은 일 — 내가 바꿀 수 있는 것만. locked = 맡고 있지만 내 권한으로는 못 바꾸는 일정·행사 수 */
async function collect(user: SessionUser, teamId: string, from: string): Promise<{ rows: Row[]; locked: number }> {
  const oid = new Types.ObjectId(from);
  const kst = new Date(Date.now() + 9 * 3600_000);
  const today = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) - 9 * 3600_000);
  const board = (await boardTeamId()) === teamId;
  /** 받는 사람(이 과 사람)이 들어갈 수 있는 문서인가 — 과를 옮긴 사람의 예전 과 일은 여기서 넘기지 않는다 */
  const fits = (teamIds: any[]) => board || teamIds.length === 0 || teamIds.map(String).includes(teamId);
  const rows: Row[] = [];
  let locked = 0;

  const [tasks, dirs, sent, events, resv, resources] = await Promise.all([
    // 안 끝난 일정 + 일정은 지났어도 보고까지 안 끝난 촬영. 과제 출사(본인 과제)는 뺀다
    Task.find({ assignees: oid, "origin.kind": { $ne: "assignment" }, $or: [{ status: { $ne: "done" } }, pipeQuery([teamId], { "steps.report": null })] })
      .select("title teamIds assignees createdBy allDepts certainty startDate endDate status recurrenceId pipeline.on teamPipes").sort({ startDate: 1 }).lean() as Promise<any[]>,
    Directive.find({ $and: [directiveScope(user), { status: { $ne: "done" }, kind: { $ne: "self" }, "milestone.msId": null, assignments: { $elemMatch: { userId: oid, done: false } } }] })
      .select("title teamId createdBy dueDate status").sort({ dueDate: 1 }).lean() as Promise<any[]>,
    Directive.find({ $and: [directiveScope(user), { status: { $ne: "done" }, kind: { $ne: "self" }, "milestone.msId": null, createdBy: oid }] })
      .select("title teamId createdBy dueDate status").sort({ dueDate: 1 }).lean() as Promise<any[]>,
    Event.find({ deletedAt: null, closedAt: null, $or: [{ managerId: oid }, { "items.assigneeId": oid }, { "items.ownerId": oid }, { "positions.userIds": oid }, { "milestones.assigneeId": oid }, { "milestones.assigneeIds": oid }] })
      .select("title teamIds createdBy managerId eventDate endDate items milestones positions").sort({ eventDate: 1 }).lean() as Promise<any[]>,
    Reservation.find({ reservedBy: oid, status: { $in: ["booked", "pending"] } }).populate("resourceId", "name")
      .select("resourceId teamId relatedTaskId startAt endAt status").sort({ startAt: 1 }).lean() as Promise<any[]>,
    Resource.find({ managerId: oid, isActive: { $ne: false } }).select("name ownerTeamId").sort({ name: 1 }).lean() as Promise<any[]>,
  ]);

  /* ── 담당 일정 — 반복 일정은 한 줄로 묶는다 ── */
  const mine = new Set<string>(); // 목록에 나온 일정 (연동 예약을 따로 보이지 않게)
  const bundles = new Map<string, any[]>();
  for (const t of tasks) {
    if (hiddenProposed(user, t)) continue;
    if (!fits(t.teamIds ?? []) || !canEditTaskDoc(user, (t.teamIds ?? []).map(String), t.createdBy ? String(t.createdBy) : null, !!t.allDepts)) { locked += 1; continue; }
    mine.add(id(t));
    const k = t.recurrenceId ? `series:${t.recurrenceId}` : id(t);
    bundles.set(k, [...(bundles.get(k) ?? []), t]);
  }
  for (const [k, list] of Array.from(bundles)) {
    const t = list.find((x) => new Date(x.endDate) >= today) ?? list[list.length - 1];
    const ids = list.map((x) => x._id);
    const past = new Date(t.endDate) < today;
    const pipe = !!t.pipeline?.on || (t.teamPipes ?? []).some((p: any) => p.on);
    rows.push({
      key: `task:${k}`, kind: "task", title: t.title, date: iso(t.startDate), link: `/calendar?task=${id(t)}`,
      sub: [list.length > 1 ? `반복 일정 ${list.length}회` : "", past ? (pipe ? "촬영 끝 · 진행 남음" : "지난 일정 · 완료 전") : "", (t.assignees ?? []).length > 1 ? `함께 ${(t.assignees ?? []).length - 1}명` : ""].filter(Boolean).join(" · "),
      run: async (to) => {
        const t2 = new Types.ObjectId(to);
        // 한 번에 하나씩 원자적으로 — 그 사이 담당자가 바뀐 일정은 건너뛴다
        const a = await Task.updateMany({ _id: { $in: ids }, assignees: { $all: [oid], $ne: t2 }, deletedAt: null }, { $set: { "assignees.$[me]": t2 } }, { arrayFilters: [{ me: oid }] });
        const b = await Task.updateMany({ _id: { $in: ids }, assignees: { $all: [oid, t2] }, deletedAt: null }, { $pull: { assignees: oid } });
        const n = a.modifiedCount + b.modifiedCount;
        if (n) await Reservation.updateMany({ relatedTaskId: { $in: ids }, reservedBy: oid, status: { $in: ["booked", "pending"] } }, { $set: { reservedBy: t2 } });
        return n > 0;
      },
    });
  }

  /* ── 받은 TODO ── */
  for (const d of dirs) {
    if (!fits([d.teamId]) || !canManageDirective(user, id(d.teamId), id(d.createdBy))) { locked += 1; continue; }
    rows.push({
      key: `todo:${id(d)}`, kind: "todo", title: d.title, sub: "", date: iso(d.dueDate), link: `/directives?q=${encodeURIComponent(d.title)}`,
      run: async (to) => {
        const doc: any = await Directive.findById(d._id);
        const cur = (doc?.assignments ?? []).find((a: any) => id(a.userId) === from && !a.done);
        if (!cur || doc.status === "done") return false;
        const has = doc.assignments.some((a: any) => id(a.userId) === to);
        // 받는 사람이 이미 이 TODO를 받았으면 넘기는 사람 몫만 뺀다. 아니면 담당 내용·연결된 일정은 이어받고 읽음은 새로
        doc.assignments = [
          ...doc.assignments.filter((a: any) => a !== cur),
          ...(has ? [] : [{ userId: to, note: cur.note ?? "", taskId: cur.taskId ?? null }]),
        ];
        // 남은 사람이 모두 끝냈으면 완료 체크했을 때와 같게 — 맡긴 사람이 확인할 차례
        const all = has && doc.assignments.every((a: any) => a.done);
        if (all && doc.status !== "review") doc.status = "review";
        await doc.save();
        if (all) await sendReviewRequest(doc, user.name ?? "");
        return true;
      },
    });
  }

  /* ── 맡긴 TODO — 다 됐는지 확인하는 사람 ── */
  for (const d of sent) {
    if (!fits([d.teamId]) || !canManageDirective(user, id(d.teamId), id(d.createdBy))) { locked += 1; continue; }
    rows.push({
      key: `sent:${id(d)}`, kind: "sent", title: d.title, sub: d.status === "review" ? "점검 대기" : "", date: iso(d.dueDate), leadOnly: true, link: `/directives?q=${encodeURIComponent(d.title)}`,
      run: async (to) => (await Directive.updateOne({ _id: d._id, createdBy: oid, status: { $ne: "done" } }, { $set: { createdBy: to } })).modifiedCount > 0,
    });
  }

  /* ── 행사 ── */
  const msDirs = events.flatMap((e) => (e.milestones ?? []).filter((m: any) => m.directiveId && msPeople(m).includes(from)).map((m: any) => m.directiveId));
  const doneMine = new Set<string>( // 여러 명이 맡은 마일스톤 — 이 사람 몫은 이미 끝냈다
    ((await Directive.find({ _id: { $in: msDirs }, assignments: { $elemMatch: { userId: oid, done: true } } }).select("_id").lean()) as any[]).map(id),
  );
  const allTeams = user.role === "admin" || isBoardRole(user.role);
  for (const e of events) {
    const teams = (e.teamIds ?? []).map(String), eid = id(e);
    const over = e.eventDate && new Date(e.endDate ?? e.eventDate) < today;
    const add = (key: string, sub: string, title: string, date: any, run: (ev: any, to: string) => boolean | Promise<boolean>, leadOnly = false) => rows.push({
      key: `event:${eid}:${key}`, kind: "event", title, sub, date: iso(date), group: e.title, link: `/events/${eid}`, leadOnly,
      run: async (to) => {
        const ev: any = await Event.findOne({ _id: e._id, deletedAt: null });
        if (!ev || !(await run(ev, to))) return false;
        ev.editedBy = user.id; // 이 행사를 열어 둔 사람이 옛 담당자로 덮어쓰지 않게 (동시 편집 막기)
        await ev.save();
        return true;
      },
    });
    const has = id(e.managerId) === from
      || (e.items ?? []).some((it: any) => it.status !== "done" && (id(it.assigneeId) === from || (it.status === "review" && id(it.ownerId) === from)))
      || (e.milestones ?? []).some((m: any) => !m.done && msPeople(m).includes(from))
      || (!over && (e.positions ?? []).some((p: any) => (p.userIds ?? []).map(id).includes(from)));
    if (!has) continue;
    if (!fits(teams) || !canManageEventDoc(user, teams)) { locked += 1; continue; }

    if (id(e.managerId) === from && canOwnEvent(user, e)) {
      add("mgr", "총괄 책임자", "총괄 책임자", e.eventDate, (ev, to) => { if (id(ev.managerId) !== from) return false; ev.managerId = to; return true; }, true);
    }
    for (const it of e.items ?? []) {
      if (it.status === "done" || !canSeeItem(user, it)) continue;
      // 할 일은 과마다 따로 — 과장·부과장은 우리 과 것만
      if (!allTeams && (it.teamId ? id(it.teamId) : teams[0]) !== String(user.teamId)) continue;
      const iid = id(it);
      if (id(it.assigneeId) === from && it.status !== "review") {
        add(`item:${iid}`, "할 일", it.title, it.dueDate, (ev, to) => { const x = ev.items.id(iid); if (!x || id(x.assigneeId) !== from) return false; x.assigneeId = to; return true; });
      }
      if (id(it.ownerId) === from) {
        add(`own:${iid}`, it.status === "review" ? "맡긴 할 일 · 점검 대기" : "맡긴 할 일 확인", it.title, it.dueDate, (ev, to) => { const x = ev.items.id(iid); if (!x || id(x.ownerId) !== from) return false; x.ownerId = to; return true; }, true);
      }
    }
    for (const m of e.milestones ?? []) {
      if (m.done || !msPeople(m).includes(from) || !canSeeItem(user, m) || (m.directiveId && doneMine.has(id(m.directiveId)))) continue;
      const mid = id(m);
      add(`ms:${mid}`, "마일스톤", m.title, milestoneDate(m, e.eventDate), async (ev, to) => {
        const x = ev.milestones.id(mid);
        if (!x || x.done || !msPeople(x).includes(from)) return false;
        x.assigneeIds = swap(msPeople(x), from, to);
        x.assigneeId = x.assigneeIds[0] ?? null;
        await syncMilestoneTodos(ev, user, [], { only: [mid], quiet: true }); // 담당 TODO도 새 사람에게 (알림은 인수인계 한 통으로)
        return true;
      });
    }
    if (!over) for (const p of e.positions ?? []) {
      if (!(p.userIds ?? []).map(id).includes(from)) continue;
      const pid = id(p);
      add(`pos:${pid}`, "포지션", p.name, e.eventDate, (ev, to) => { const x = ev.positions.id(pid); if (!x || !x.userIds.map(id).includes(from)) return false; x.userIds = swap(x.userIds, from, to); return true; });
    }
  }

  /* ── 장비 예약 (위 일정에 붙은 예약은 일정과 같이 넘어간다) ── */
  for (const r of resv) {
    if (r.relatedTaskId && mine.has(id(r.relatedTaskId))) continue;
    if (!fits([r.teamId]) || !canReserve(user, id(r.teamId))) { locked += 1; continue; }
    const out = new Date(r.endAt) < new Date();
    rows.push({
      key: `reservation:${id(r)}`, kind: "reservation", title: r.resourceId?.name ?? "장비", date: iso(r.startAt), link: "/resources",
      sub: r.status === "pending" ? "승인 대기" : out ? "아직 반납 전" : "",
      run: async (to) => (await Reservation.updateOne({ _id: r._id, reservedBy: oid, status: { $in: ["booked", "pending"] } }, { $set: { reservedBy: to } })).modifiedCount > 0,
    });
  }

  /* ── 장비 담당 ── */
  for (const r of resources) {
    if (!canManageResourceOf(user, r.ownerTeamId ? String(r.ownerTeamId) : null)) { locked += 1; continue; }
    rows.push({
      key: `resource:${id(r)}`, kind: "resource", title: r.name, sub: "장비 담당자", date: null, link: "/resources",
      run: async (to) => (await Resource.updateOne({ _id: r._id, managerId: oid }, { $set: { managerId: to } })).modifiedCount > 0,
    });
  }
  return { rows, locked };
}

/** 화면용 목록 */
export async function handoverList(user: SessionUser, teamId: string, from: string) {
  const { rows, locked } = await collect(user, teamId, from);
  return { items: rows.map(({ run: _run, ...it }) => it), locked };
}

/** 고른 것만 넘긴다. 하나가 실패해도 나머지는 계속하고, 무엇이 안 됐는지 돌려준다 */
export async function applyHandover(user: SessionUser, teamId: string, from: string, to: { id: string; role: string }, keys: string[]) {
  const want = new Set(keys);
  const rows = (await collect(user, teamId, from)).rows.filter((r) => want.has(r.key));
  const lead = canTakeLead(to.role) && canCreateDirective({ id: to.id, role: to.role as Role, teamId, status: "active" });
  const moved: HandoverItem[] = [], failed: HandoverItem[] = [];
  for (const { run, ...it } of rows) { // 같은 행사를 여러 번 고치므로 차례로
    let ok = false;
    if (!it.leadOnly || lead) {
      try { ok = await run(to.id); } catch (e) { console.error("[handover]", it.key, e); }
    }
    (ok ? moved : failed).push(it);
  }
  const kinds = new Set(moved.map((m) => m.kind));
  if (kinds.has("task")) { await touchChanged("task"); await touchChanged("reservation"); }
  if (kinds.has("todo") || kinds.has("sent") || kinds.has("event")) await touchChanged("directive");
  if (kinds.has("event")) await touchChanged("event");
  if (kinds.has("reservation")) await touchChanged("reservation");
  if (kinds.has("resource")) await touchChanged("resource");
  return { moved, failed, gone: keys.length - rows.length };
}

/** 그 과 사람 — 넘기는 쪽은 비활성 계정도 (그만둔 뒤에도 넘길 수 있게) */
export async function handoverPeople(teamId: string) {
  const us: any[] = await User.find({ teamId, status: { $in: ["active", "disabled"] } }).select("name role status").sort({ name: 1 }).lean();
  const rank: Record<string, number> = { manager: 0, secretary: 1, deputy: 2, leader: 3, vice_leader: 4, member: 5 };
  return us.sort((a, b) => (rank[a.role] ?? 9) - (rank[b.role] ?? 9)).map((u) => ({ id: String(u._id), name: u.name as string, role: u.role as string, active: u.status === "active", lead: canTakeLead(u.role) }));
}
