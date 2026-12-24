import { Types } from "mongoose";
import { Minutes } from "@/models/Minutes";
import { Directive } from "@/models/Directive";
import { Task } from "@/models/Task";
import { User } from "@/models/User";
import { canCreateDirective, type SessionUser } from "./permissions";
import { canEditMinutes, canSeeMinutes, canSeeTaskForMinutes, seesAllDocs, visibleMinutesForTask } from "./docs";
import { agendaForMinutes } from "./meeting";
import { parseTodoLines } from "./minutesTodos";
import { isDue, MAX_LINES, type Carry, type CarryTodo, type Line, type LineKind, type Person } from "./minutesShared";
import { touchChanged } from "./changes";
import { logActivity } from "./activity";

// 회의록 한 줄 적기 — 웹과 텔레그램이 같은 규칙을 쓴다.
//  · 여럿이 동시에 적으므로 줄은 늘 $push·$pull·arrayFilters로만 고친다
//  · 회의록은 첫 줄을 적을 때 생긴다 (열어만 본 회의에 빈 회의록이 남지 않게)

type Fail = { error: string; status: number };
const HEX = /^[0-9a-f]{24}$/i;
const id = (x: any) => String(x?._id ?? x ?? "");

/** 줄을 적을 수 있나 — 고칠 수 있는 사람 + 그 과 사람 + 참석자 (볼 수 있으면 같이 적는다) */
export const canAddLine = (u: SessionUser, m: any) => canSeeMinutes(u, m);

/** 달력 일정 → 채운 초안. 볼 수 없으면 null */
export async function taskDraft(user: SessionUser, taskId: string) {
  if (!HEX.test(taskId)) return null;
  const t: any = await Task.findById(taskId).select("title startDate location teamIds assignees rsvp createdBy certainty deletedAt agenda recurrenceId").populate("assignees", "name").populate("createdBy", "name").lean();
  if (!t || t.deletedAt || !canSeeTaskForMinutes(user, t)) return null;
  // 참석자 — 참석 확인 '참석' + 올린 사람 + 담당자
  const yes = t.rsvp?.kind !== "shoot" ? (t.rsvp?.responses ?? []).filter((r: any) => r.status === "yes").map((r: any) => id(r.userId)) : [];
  const people = new Map<string, string>();
  for (const u of (yes.length ? await User.find({ _id: { $in: yes }, status: "active" }).select("name").lean() : []) as any[]) people.set(id(u), u.name);
  if (t.createdBy?.name) people.set(id(t.createdBy), t.createdBy.name);
  for (const a of t.assignees ?? []) if (a?.name) people.set(id(a), a.name);
  const teams = (t.teamIds ?? []).map(String);
  return {
    taskId: id(t), title: t.title as string, date: t.startDate as Date, location: (t.location ?? "") as string,
    teamId: (user.teamId && teams.includes(String(user.teamId)) ? String(user.teamId) : teams[0] ?? null) as string | null,
    attendees: Array.from(people.entries()).map(([pid, name]) => ({ id: pid, name })), agenda: agendaForMinutes(t.agenda), recurrenceId: t.recurrenceId ?? null,
  };
}

export const openKeyOf = (taskId: string, teamId: string | null) => `task:${taskId}:${teamId ?? "none"}`;

/** 적을 회의록 — 있으면 그것, 없으면 만든다. taskId(달력 일정) 또는 startKey(일정 없이 시작, 화면이 정한 번호) */
export async function ensureMinutes(user: SessionUser, p: { taskId?: string | null; startKey?: string; title?: string }): Promise<{ id: string } | Fail> {
  let doc: any, openKey = "";
  if (p.taskId) {
    const d = await taskDraft(user, p.taskId);
    if (!d) return { error: "볼 수 없는 일정이에요.", status: 404 };
    const had: any = await visibleMinutesForTask(user, d.taskId);
    if (had) return { id: id(had) };
    openKey = openKeyOf(d.taskId, d.teamId);
    doc = { title: d.title.slice(0, 120), date: d.date, location: d.location.slice(0, 120), teamId: d.teamId, taskId: d.taskId, attendeeIds: d.attendees.map((a) => a.id), sections: d.agenda ? [{ title: "안건", body: d.agenda }] : [] };
  } else {
    if (!/^[\w-]{8,60}$/.test(p.startKey ?? "")) return { error: "새로고침한 뒤 다시 적어 주세요.", status: 400 };
    openKey = `new:${user.id}:${p.startKey}`;
    doc = { title: (p.title ?? "").trim().slice(0, 120) || newTitle(), date: new Date(), teamId: user.teamId ? String(user.teamId) : null, attendeeIds: [user.id], sections: [] };
  }
  for (const key of [openKey, `${openKey}:${user.id}`]) {
    const had: any = await Minutes.findOne({ openKey: key }).select("teamId attendeeIds createdBy").lean();
    if (had && canSeeMinutes(user, had)) return { id: id(had) };
    if (had) continue; // 같은 일정에 내가 볼 수 없는 회의록이 있다 — 따로 만든다
    try {
      const m = await Minutes.create({ ...doc, openKey: key, createdBy: user.id });
      await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "minutes", targetTitle: m.title });
      return { id: id(m) };
    } catch (e: any) {
      if (e?.code !== 11000) throw e;
      const now: any = await Minutes.findOne({ openKey: key }).select("teamId attendeeIds createdBy").lean(); // 같은 순간 다른 사람이 만들었다
      if (now && canSeeMinutes(user, now)) return { id: id(now) };
    }
  }
  return { error: "회의록을 만들지 못했어요. 잠시 뒤 다시 해 주세요.", status: 409 };
}
/** 같은 회의에 이미 회의록이 있을 때 — 양식으로 적은 칸을 버리지 않고 그 회의록에 덧붙인다 */
export async function mergeSections(minutesId: string, sections: { title: string; body?: string }[], userId: string) {
  const m: any = await Minutes.findById(minutesId).select("sections").lean();
  const had = new Set((m?.sections ?? []).map((s: any) => `${s.title}\n${(s.body ?? "").trim()}`));
  const add = sections.filter((s) => s.body?.trim() && !had.has(`${s.title}\n${s.body.trim()}`));
  if (add.length) await Minutes.updateOne({ _id: minutesId }, { $push: { sections: { $each: add } }, $addToSet: { attendeeIds: userId }, $inc: { rev: 1 } });
}

/** 참석자 고치기 — 바뀐 사람만 더하고 뺀다 (그사이 줄을 적어 참석자가 된 사람이 빠지지 않게). from = 화면이 처음 본 참석자 */
export async function applyAttendees(minutesId: any, next: string[], from?: string[]) {
  const ok = (await User.find({ _id: { $in: next }, status: "active" }).select("_id").lean() as any[]).map((u) => u._id);
  if (!from) { await Minutes.updateOne({ _id: minutesId }, { $set: { attendeeIds: ok } }); return; }
  const add = ok.filter((x) => !from.includes(String(x))), drop = from.filter((x) => !next.includes(x));
  if (add.length) await Minutes.updateOne({ _id: minutesId }, { $addToSet: { attendeeIds: { $each: add } } });
  if (drop.length) await Minutes.updateOne({ _id: minutesId }, { $pull: { attendeeIds: { $in: drop } } });
}
export const newTitle = (at = new Date()) => { const k = new Date(at.getTime() + 9 * 3600_000); return `${k.getUTCMonth() + 1}월 ${k.getUTCDate()}일 회의`; };

/** 줄에 적힌 "@이름 12/15"에서 담당·기한 읽기 — 같은 이름이 둘이면 고르지 않는다 */
async function readTodo(m: any, text: string): Promise<{ text: string; userId: string | null; due: string }> {
  const us: any[] = await User.find({ status: "active", $or: [{ _id: { $in: m.attendeeIds ?? [] } }, ...(m.teamId ? [{ teamId: m.teamId }] : [])] }).select("name").lean();
  const count = new Map<string, number>();
  for (const u of us) count.set(u.name, (count.get(u.name) ?? 0) + 1);
  const [t] = parseTodoLines(text, us.filter((u) => count.get(u.name) === 1).map((u) => ({ id: id(u), name: u.name })));
  return t ? { text: t.title, userId: t.userId, due: t.due ?? "" } : { text, userId: null, due: "" };
}

export type NewLine = { kind: LineKind; text: string; key: string; userId?: string | null; due?: string };
/** 줄 더하기 — 같은 key는 한 번만. 돌려주는 ids = 새로 들어간 줄 */
export async function addLines(user: SessionUser, minutesId: string, lines: NewLine[], opts?: { read?: boolean }): Promise<{ ids: string[]; dup: number } | Fail> {
  const m: any = HEX.test(minutesId) ? await Minutes.findOne({ _id: minutesId, deletedAt: null }).select("teamId attendeeIds createdBy finishedAt").lean() : null;
  if (!m || !canSeeMinutes(user, m)) return { error: "회의록을 찾을 수 없어요.", status: 404 };
  if (!canAddLine(user, m)) return { error: "이 회의록에 적을 수 없어요.", status: 403 };
  const ids: string[] = [];
  let dup = 0;
  for (const l of lines) {
    let kind = l.kind, text = l.text.trim(), userId: string | null = l.userId && HEX.test(l.userId) ? l.userId : null, due = isDue(l.due) ? l.due : "";
    if (!text) continue;
    if (!userId && (kind === "todo" || opts?.read)) {
      const t = await readTodo(m, text);
      if (t.userId) { kind = "todo"; text = t.text; userId = t.userId; due = due || t.due; }
    } else if (userId && !(await User.exists({ _id: userId, status: "active" }))) userId = null;
    const _id = new Types.ObjectId();
    const r = await Minutes.updateOne(
      { _id: m._id, deletedAt: null, "lines.key": { $ne: l.key }, [`lines.${MAX_LINES - 1}`]: { $exists: false } },
      {
        $push: { lines: { _id, kind, text, userId: kind === "todo" ? userId : null, due: kind === "todo" ? due : "", by: user.id, at: new Date(), key: l.key } },
        ...(m.finishedAt ? {} : { $addToSet: { attendeeIds: user.id } }), // 회의 중에 적은 사람은 참석자
      }
    );
    if (r.modifiedCount) { ids.push(String(_id)); continue; }
    if (await Minutes.exists({ _id: m._id, "lines.key": l.key })) { dup += 1; continue; }
    if (ids.length) await touchChanged("minutes");
    return { error: (await Minutes.exists({ _id: m._id, deletedAt: null })) ? `한 회의록에는 ${MAX_LINES}줄까지 적을 수 있어요.` : "지워진 회의록이에요.", status: 400 };
  }
  if (ids.length) await touchChanged("minutes");
  return { ids, dup };
}

/** 줄 고치기 — 내 줄이거나 고칠 수 있는 사람. 완료 표시는 같이 적는 사람·담당 누구나 */
export async function editLine(user: SessionUser, minutesId: string, lineId: string, p: { kind?: LineKind; text?: string; userId?: string | null; due?: string; done?: boolean }): Promise<{ ok: true } | Fail> {
  const m: any = HEX.test(minutesId) && HEX.test(lineId) ? await Minutes.findOne({ _id: minutesId, deletedAt: null }).select("teamId attendeeIds createdBy lines").lean() : null;
  const l = m?.lines?.find((x: any) => id(x) === lineId);
  const isMine = l && id(l.userId) === user.id;
  if (!l || (!canSeeMinutes(user, m) && !isMine)) return { error: "지워진 줄이에요.", status: 404 };
  const set: Record<string, any> = {};
  if (p.done !== undefined) {
    if (l.directiveId) return { error: "TODO로 보낸 할 일은 할 일 메뉴에서 완료해 주세요.", status: 400 };
    set["lines.$[l].done"] = p.done;
  }
  if (p.kind !== undefined || p.text !== undefined || p.userId !== undefined || p.due !== undefined) {
    if (id(l.by) !== user.id && !canEditMinutes(user, m)) return { error: "다른 사람이 적은 줄은 과장·부과장이나 회의록을 만든 사람만 고칠 수 있어요.", status: 403 };
    if (l.directiveId) return { error: "이미 TODO로 보낸 할 일이라 고칠 수 없어요.", status: 400 };
    const kind = p.kind ?? l.kind;
    if (p.text !== undefined) { if (!p.text.trim()) return { error: "내용을 적어 주세요.", status: 400 }; set["lines.$[l].text"] = p.text.trim(); }
    if (p.kind !== undefined) set["lines.$[l].kind"] = kind;
    if (kind !== "todo") { set["lines.$[l].userId"] = null; set["lines.$[l].due"] = ""; set["lines.$[l].done"] = false; }
    else {
      if (p.userId !== undefined) set["lines.$[l].userId"] = p.userId && HEX.test(p.userId) && (await User.exists({ _id: p.userId, status: "active" })) ? p.userId : null;
      if (p.due !== undefined) set["lines.$[l].due"] = isDue(p.due) ? p.due : "";
    }
  }
  if (!Object.keys(set).length) return { ok: true };
  // 그사이 TODO로 보내졌으면 고치지 않는다
  const r = await Minutes.updateOne({ _id: m._id, deletedAt: null, lines: { $elemMatch: { _id: l._id, directiveId: null } } }, { $set: set }, { arrayFilters: [{ "l._id": l._id }] });
  if (!r.matchedCount) return { error: "그사이 바뀐 줄이에요. 다시 확인해 주세요.", status: 409 };
  await touchChanged("minutes");
  return { ok: true };
}

export async function removeLine(user: SessionUser, minutesId: string, lineId: string): Promise<{ ok: true } | Fail> {
  const m: any = HEX.test(minutesId) && HEX.test(lineId) ? await Minutes.findOne({ _id: minutesId, deletedAt: null }).select("teamId attendeeIds createdBy lines").lean() : null;
  if (!m || !canSeeMinutes(user, m)) return { error: "회의록을 찾을 수 없어요.", status: 404 };
  const l = m.lines.find((x: any) => id(x) === lineId);
  if (!l) return { ok: true };
  if (id(l.by) !== user.id && !canEditMinutes(user, m)) return { error: "다른 사람이 적은 줄은 과장·부과장이나 회의록을 만든 사람만 지울 수 있어요.", status: 403 };
  await Minutes.updateOne({ _id: m._id }, { $pull: { lines: { _id: l._id } } });
  await touchChanged("minutes");
  return { ok: true };
}

/** 보낸 TODO의 완료 여부 */
async function directiveMap(ids: any[]) {
  const l = ids.filter(Boolean);
  const ds: any[] = l.length ? await Directive.find({ _id: { $in: l } }).select("status assignments").lean() : [];
  return new Map(ds.map((d) => [id(d), d]));
}
const isDone = (d: any, userId: any) => !!(d?.status === "done" || d?.assignments?.find((a: any) => id(a.userId) === id(userId))?.done);

export async function serializeLines(m: any, user: SessionUser): Promise<Line[]> {
  const lines: any[] = m.lines ?? [];
  const [ds, us] = await Promise.all([
    directiveMap(lines.map((l) => l.directiveId)),
    User.find({ _id: { $in: lines.flatMap((l) => [l.userId, l.by]).filter(Boolean) } }).select("name").lean() as Promise<any[]>,
  ]);
  const names = new Map(us.map((u) => [id(u), u.name as string]));
  const who = (x: any): Person | null => (x ? { id: id(x), name: names.get(id(x)) ?? "" } : null);
  return lines.map((l) => {
    const d = l.directiveId ? ds.get(id(l.directiveId)) : null;
    return { id: id(l), kind: l.kind, text: l.text, user: who(l.userId), due: l.due ?? "", done: l.directiveId ? isDone(d, l.userId) : !!l.done, sent: !!l.directiveId, gone: !!l.directiveId && !d, by: who(l.by), at: l.at, mine: id(l.by) === user.id, key: l.key ?? "" };
  });
}

const plain = (s: string) => s.replace(/[\d\s./\-()월일주차년제회]/g, "");
const isDecision = (t: string) => /결정|정한/.test(t);
const bodyLines = (s: string) => s.split("\n").map((l) => l.replace(/^\s*(?:[·•\-*]|\d+[.)])\s*/, "").trim()).filter(Boolean);
/** 양식으로 쓴 회의록의 '결정 사항' 칸까지 모은 정한 것 */
export const decisionsOf = (m: any): string[] => [
  ...(m.sections ?? []).filter((s: any) => isDecision(s.title)).flatMap((s: any) => bodyLines(s.body ?? "")),
  ...(m.lines ?? []).filter((l: any) => l.kind === "decision").map((l: any) => l.text),
];

/** 지난 회의 이어받기 — 같은 반복 일정 > 제목이 같은 회의 > 우리 과의 바로 앞 회의. 볼 수 있는 것만.
 *  정한 것은 바로 앞 회의에서, 안 끝난 할 일은 최근 다섯 번에서 모은다 */
export async function carryOver(user: SessionUser, cur: { id?: string; title: string; date: Date; createdAt?: Date; teamId: string | null; taskId?: string | null }): Promise<Carry> {
  const date = new Date(cur.date), from = new Date(date.getTime() - 120 * 86400_000);
  const prev: any[] = (await Minutes.find({
    deletedAt: null, teamId: cur.teamId, date: { $gte: from, $lte: date }, ...(cur.id ? { _id: { $ne: cur.id } } : {}),
    ...(cur.createdAt ? { createdAt: { $lt: cur.createdAt } } : {}),
  }).sort({ date: -1, createdAt: -1 }).limit(40).lean() as any[]).filter((m) => canSeeMinutes(user, m) && (!cur.taskId || id(m.taskId) !== cur.taskId));
  if (!prev.length) return null;
  let group: any[] = [];
  const t: any = cur.taskId ? await Task.findById(cur.taskId).select("recurrenceId").lean() : null;
  if (t?.recurrenceId) {
    const same = new Set((await Task.find({ recurrenceId: t.recurrenceId, _id: { $in: prev.map((m) => m.taskId).filter(Boolean) } }).select("_id").lean() as any[]).map(id));
    group = prev.filter((m) => same.has(id(m.taskId)));
  }
  if (!group.length) group = prev.filter((m) => plain(m.title) === plain(cur.title));
  if (!group.length) group = prev;
  group = group.slice(0, 5);
  const todos: CarryTodo[] = [];
  const ds = await directiveMap(group.flatMap((m) => [...(m.lines ?? []), ...(m.todos ?? [])].map((x: any) => x.directiveId)));
  const names = new Map((await User.find({ _id: { $in: group.flatMap((m) => [...(m.lines ?? []), ...(m.todos ?? [])].map((x: any) => x.userId)).filter(Boolean) } }).select("name").lean() as any[]).map((u) => [id(u), u.name]));
  const md = (d: Date) => { const k = new Date(new Date(d).getTime() + 9 * 3600_000); return `${k.getUTCMonth() + 1}/${k.getUTCDate()}`; };
  for (const m of group) {
    for (const l of m.lines ?? []) {
      if (l.kind !== "todo" || (l.directiveId ? !ds.has(id(l.directiveId)) || isDone(ds.get(id(l.directiveId)), l.userId) : l.done)) continue;
      todos.push({ minutesId: id(m), lineId: id(l), text: l.text, user: names.get(id(l.userId)) ?? "", due: l.due ?? "", from: md(m.date), canCheck: !l.directiveId });
    }
    for (const x of m.todos ?? []) { // 양식 회의록에서 보낸 TODO
      const d = ds.get(id(x.directiveId));
      if (d && !isDone(d, x.userId)) todos.push({ minutesId: id(m), lineId: null, text: x.title, user: names.get(id(x.userId)) ?? "", due: "", from: md(m.date), canCheck: false });
    }
  }
  const last = group[0], decisions = decisionsOf(last).slice(0, 20);
  return decisions.length || todos.length ? { id: id(last), title: last.title, date: new Date(last.date).toISOString(), decisions, todos: todos.slice(0, 30) } : null;
}

/** 화면에 주는 권한·상태 */
export async function lineState(m: any, user: SessionUser) {
  const lines = await serializeLines(m, user);
  const last = m.summaryAt ? new Date(m.summaryAt).getTime() : 0;
  return {
    lines, finishedAt: m.finishedAt ?? null, summaryAt: m.summaryAt ?? null, rev: m.rev ?? 0,
    since: last ? lines.filter((l) => new Date(l.at).getTime() > last).length : 0, // 요약 보낸 뒤 더해진 줄
    canAdd: canAddLine(user, m), canSend: canEditMinutes(user, m) && canCreateDirective(user), org: seesAllDocs(user),
  };
}
