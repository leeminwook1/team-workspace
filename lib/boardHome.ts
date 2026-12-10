import { Event } from "@/models/Event";
import { Directive } from "@/models/Directive";
import { Memo } from "@/models/Memo";
import { Task } from "@/models/Task";
import "@/models/Team";
import { CONFIRMED } from "./certainty";
import { EVENT_STAGES, EVENT_TEMPLATES, milestoneDate, type EventType } from "./eventTemplates";
import type { SessionUser } from "./permissions";
import { scrubEvent } from "./itemVisibility";

// 부장 홈 위젯 데이터 — 프로젝트 D-day 카드 · 점검 대기 · 확인 필요 · 이번 주 마일스톤 · 밀린 일
// (모든 사람이 위젯을 추가해 쓸 수 있고, 부장단은 기본 배치에 들어 있다)

const DAY = 86_400_000;
const KST = 9 * 3600_000;
const kstMidnight = (d = new Date()) => { const k = new Date(d.getTime() + KST); return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - KST); };

export type WProject = {
  id: string; title: string; eventDate: string | null; emoji: string; color: string | null; stage: string; ongoing: boolean; hold: boolean;
  pct: number; total: number; late: number;
  teams: { name: string; color: string; done: number; total: number }[];
  nextMs: { title: string; date: string; time: string } | null;
};
export type WReview = { id: string; title: string; sub: string; href: string; at: string };
export type WMemo = { id: string; text: string; kind: string; who: string; toMe: boolean; dueDate: string | null };
export type WMilestone = { title: string; date: string; time: string; round: string; eventId: string; eventTitle: string; done: boolean; color: string | null };
export type WLate = { title: string; sub: string; href: string; due: string };

export async function boardHomeData(user: SessionUser) {
  const today = kstMidnight();
  const dow = (new Date(today.getTime() + KST).getUTCDay() + 6) % 7; // 월=0
  const weekStart = new Date(today.getTime() - dow * DAY), weekEnd = new Date(weekStart.getTime() + 7 * DAY);

  const [eventsRaw, reviewDirs, memos, lateTasks, lateDirs, delegatedLate]: any[][] = await Promise.all([
    Event.find({ deletedAt: null, closedAt: null, parentId: null }).populate("teamIds", "name color").lean(),
    Directive.find({ createdBy: user.id, status: "review" }).select("title updatedAt").sort({ updatedAt: -1 }).limit(10).lean(),
    Memo.find({ status: "open", $or: [{ askUserId: user.id }, { createdBy: user.id }] }).populate("askUserId", "name").populate("createdBy", "name").sort({ dueDate: 1, createdAt: -1 }).limit(30).lean(),
    Task.find({ ...CONFIRMED, assignees: user.id, status: { $in: ["todo", "in_progress"] }, endDate: { $lt: today } }).select("title endDate").sort({ endDate: 1 }).limit(10).lean(),
    Directive.find({ "assignments.userId": user.id, status: { $in: ["todo", "in_progress"] }, dueDate: { $lt: today } }).select("title dueDate assignments").limit(10).lean(),
    Directive.find({ createdBy: user.id, kind: { $ne: "self" }, status: { $in: ["todo", "in_progress"] }, dueDate: { $lt: today } }).select("title dueDate").limit(10).lean(),
  ]);

  // 🔒·👔 할 일·마일스톤은 볼 수 있는 사람에게만 (카드 수·지연·다음 마일스톤·이번 주 마일스톤 모두)
  const events = eventsRaw.map((e: any) => scrubEvent(user, e));

  // ── 프로젝트 카드 — 행사일 가까운 순, 상시·보류·날짜 없는 것은 뒤로
  const projects: WProject[] = events.map((e: any) => {
    const items = e.items ?? [];
    const done = items.filter((i: any) => i.status === "done").length;
    const late = items.filter((i: any) => i.status !== "done" && i.dueDate && new Date(i.dueDate) < today).length;
    const teams = (e.teamIds ?? []).filter((t: any) => t?.name).map((t: any) => {
      const mine = items.filter((i: any) => String(i.teamId ?? e.teamIds[0]?._id) === String(t._id));
      return { name: t.name, color: t.color, done: mine.filter((i: any) => i.status === "done").length, total: mine.length };
    });
    const ms = (e.milestones ?? []).map((m: any) => ({ m, d: milestoneDate(m, e.eventDate) }))
      .filter((x: any) => !x.m.done && x.d && x.d >= today).sort((a: any, b: any) => a.d - b.d)[0];
    return {
      id: String(e._id), title: e.title, eventDate: e.eventDate ? new Date(e.eventDate).toISOString() : null,
      emoji: e.type && e.type in EVENT_TEMPLATES ? EVENT_TEMPLATES[e.type as EventType].emoji : "", color: e.color || null,
      stage: EVENT_STAGES.find((s) => s.key === (e.stage ?? "plan"))?.label ?? "기획", ongoing: !!e.ongoing, hold: e.stage === "hold" || !!e.onHold,
      pct: items.length ? Math.round((done / items.length) * 100) : 0, total: items.length, late, teams,
      nextMs: ms ? { title: ms.m.title, date: ms.d.toISOString(), time: ms.m.time ?? "" } : null,
    };
  }).filter((p) => !p.eventDate || new Date(p.eventDate).getTime() >= today.getTime() - 7 * DAY) // 지난 지 일주일 넘은 건 뺀다 (종료 전이라도)
    .sort((a, b) => (a.hold ? 1 : 0) - (b.hold ? 1 : 0) || (a.eventDate ?? "9999").localeCompare(b.eventDate ?? "9999"))
    .slice(0, 8);

  // ── 점검 대기 — 내가 지시한 TODO + 내가 맡긴 행사 할 일
  const review: WReview[] = [
    ...reviewDirs.map((d: any) => ({ id: `d${d._id}`, title: d.title, sub: "TODO", href: `/directives?q=${encodeURIComponent(d.title)}`, at: new Date(d.updatedAt).toISOString() })),
    ...events.flatMap((e: any) => (e.items ?? []).filter((i: any) => i.status === "review" && String(i.ownerId) === user.id)
      .map((i: any) => ({ id: `e${i._id}`, title: i.title, sub: `🎯 ${e.title}`, href: `/events/${e._id}`, at: new Date(e.updatedAt).toISOString() }))),
  ];

  // ── 확인 필요 — 나에게 온 것 먼저, 그다음 내가 물어볼 것
  const memoList: WMemo[] = memos.map((m: any) => ({
    id: String(m._id), text: m.text, kind: m.kind,
    toMe: String(m.askUserId?._id ?? m.askUserId) === user.id && String(m.createdBy?._id) !== user.id,
    who: String(m.askUserId?._id ?? "") === user.id ? (m.createdBy?.name ?? "") : (m.askUserId?.name ?? "나 혼자"),
    dueDate: m.dueDate ? new Date(m.dueDate).toISOString() : null,
  })).sort((a: WMemo, b: WMemo) => (b.toMe ? 1 : 0) - (a.toMe ? 1 : 0)).slice(0, 8);

  // ── 이번 주 마일스톤 (월~일)
  const weekMs: WMilestone[] = events.flatMap((e: any) => (e.milestones ?? []).map((m: any) => ({ m, d: milestoneDate(m, e.eventDate) }))
    .filter((x: any) => x.d && x.d >= weekStart && x.d < weekEnd)
    .map((x: any) => ({ title: x.m.title, date: x.d.toISOString(), time: x.m.time ?? "", round: x.m.round ?? "", eventId: String(e._id), eventTitle: e.title, done: !!x.m.done, color: e.color || null })))
    .sort((a: WMilestone, b: WMilestone) => a.date.localeCompare(b.date));

  // ── 밀린 일 — 내가 맡은 일정·TODO·행사 할 일 + 내가 지시했는데 마감 지난 것
  const late: WLate[] = [
    ...lateTasks.map((t: any) => ({ title: t.title, sub: "일정", href: `/calendar?task=${t._id}`, due: new Date(t.endDate).toISOString() })),
    ...lateDirs.filter((d: any) => (d.assignments ?? []).some((a: any) => String(a.userId) === user.id && !a.done))
      .map((d: any) => ({ title: d.title, sub: "받은 TODO", href: `/directives?q=${encodeURIComponent(d.title)}`, due: new Date(d.dueDate).toISOString() })),
    ...delegatedLate.map((d: any) => ({ title: d.title, sub: "지시한 TODO", href: `/directives?q=${encodeURIComponent(d.title)}`, due: new Date(d.dueDate).toISOString() })),
    ...events.flatMap((e: any) => (e.items ?? []).filter((i: any) => i.status !== "done" && i.dueDate && new Date(i.dueDate) < today && (String(i.assigneeId) === user.id || String(i.ownerId) === user.id))
      .map((i: any) => ({ title: i.title, sub: `🎯 ${e.title}`, href: `/events/${e._id}`, due: new Date(i.dueDate).toISOString() }))),
  ].sort((a, b) => a.due.localeCompare(b.due)).slice(0, 10);

  return { projects, review, memos: memoList, weekMs, late };
}
