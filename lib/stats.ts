import { connectDB } from "./mongodb";
import { Task } from "@/models/Task";
import { Reservation } from "@/models/Reservation";
import { Resource } from "@/models/Resource";
import { Category } from "@/models/Category";
import { User } from "@/models/User";
import { Directive } from "@/models/Directive";
import { getDeptById } from "./dept";
import "@/models/ResourceCategory";
import { STEP_LABEL, SHOOT_CAT_QUERY } from "./pipeline";
import { pipeOf, pipeQuery, stepsOf } from "./pipelines";

// 과별 통계 — 모든 과: 일정 수·분류·담당 부담·TODO 완료·참석 확인 응답·장비 가동률 (그 과 일정·과원·장비 기준).
// 촬영 항목(촬영 건수·보고 소요·단계별 대기·사람별 촬영)은 촬영 통계(features.stats)나 촬영 진행을 켠 과만.
// "촬영" = 촬영 카테고리 일정 또는 촬영 진행 관리가 켜진 일정.

const DAY = 86_400_000;
const KST = 9 * 3600_000;

export type StatsRange = "3m" | "6m" | "12m";
export type PersonLoad = {
  id: string; name: string; count: number; hours: number; weekend: number; night: number;
  lastAt: Date | null; nextAt: Date | null;
};
export const RANGE_LABEL: Record<StatsRange, string> = { "3m": "최근 3개월", "6m": "최근 6개월", "12m": "최근 12개월" };

function kstMonthStart(y: number, m: number) {
  return new Date(Date.UTC(y, m, 1) - KST);
}

// 통계는 무거운 집계라 5분 동안 같은 결과를 다시 쓴다 (서버 인스턴스 메모리, 200명 부하 테스트에서 가장 느렸음)
const statsCache = new Map<string, { at: number; v: Awaited<ReturnType<typeof computeStatsRaw>> }>();
export async function computeStats(range: StatsRange, teamId: string) {
  const key = `${range}:${teamId}`;
  const hit = statsCache.get(key);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.v;
  const v = await computeStatsRaw(range, teamId);
  statsCache.set(key, { at: Date.now(), v });
  if (statsCache.size > 100) statsCache.delete(statsCache.keys().next().value as string);
  return v;
}

type Win = { months: number; y: number; m: number; from: Date; to: Date; now: Date };

async function computeStatsRaw(range: StatsRange, teamId: string) {
  await connectDB();
  const months = range === "3m" ? 3 : range === "6m" ? 6 : 12;
  const kst = new Date(Date.now() + KST);
  const y = kst.getUTCFullYear(), m = kst.getUTCMonth();
  const w: Win = { months, y, m, from: kstMonthStart(y, m - (months - 1)), to: kstMonthStart(y, m + 1), now: new Date() };
  const dept = await getDeptById(teamId);
  const withShoot = !!(dept?.features.stats || dept?.features.pipeline);
  const members = await membersOf(teamId);
  const [general, equip, shoot] = await Promise.all([
    generalStats(teamId, w, members),
    equipStats(teamId, w),
    withShoot ? shootStats(teamId, w, members) : Promise.resolve(null),
  ]);
  return { range, rangeLabel: RANGE_LABEL[range], from: w.from, to: w.to, general, equip, shoot };
}

/** 통계에 넣을 과 사람 — 과장·부과장·과원 (부장단 팀이면 부장단 직급) */
async function membersOf(teamId: string): Promise<{ _id: any; name: string }[]> {
  return User.find({ status: "active", teamId, role: { $in: ["leader", "vice_leader", "member", "manager", "deputy", "secretary"] } }).select("name").lean() as any;
}

function emptyMonths(w: Win) {
  return Array.from({ length: w.months }, (_, i) => {
    const d = new Date(Date.UTC(w.y, w.m - (w.months - 1) + i, 1));
    return { key: `${d.getUTCFullYear()}-${d.getUTCMonth()}`, label: `${d.getUTCMonth() + 1}월`, value: 0 };
  });
}
function countByMonth(w: Win, list: any[]) {
  const monthly = emptyMonths(w);
  for (const t of list) {
    const k = new Date(new Date(t.startDate).getTime() + KST);
    const slot = monthly.find((x) => x.key === `${k.getUTCFullYear()}-${k.getUTCMonth()}`);
    if (slot) slot.value += 1;
  }
  return monthly;
}

/** 사람별 부담 — 기간 안 일정(list)의 횟수·시간·주말·야간 + 마지막/다음(around, 기간과 무관하게 앞뒤로) */
function personLoad(members: { _id: any; name: string }[], list: any[], around: any[], now: Date): PersonLoad[] {
  const load = new Map<string, PersonLoad>();
  for (const u of members) load.set(String(u._id), { id: String(u._id), name: u.name, count: 0, hours: 0, weekend: 0, night: 0, lastAt: null, nextAt: null });
  for (const t of list) {
    const s0 = new Date(t.startDate), e0 = new Date(t.endDate);
    const ks = new Date(s0.getTime() + KST), ke = new Date(e0.getTime() + KST);
    // 종일은 하루 8시간으로 (종일은 UTC 자정 저장 — 날짜 차이 + 1일)
    const hours = t.allDay
      ? (Math.round((e0.getTime() - s0.getTime()) / DAY) + 1) * 8
      : Math.max(0, (e0.getTime() - s0.getTime()) / 3600_000);
    const dow = (t.allDay ? s0 : ks).getUTCDay();
    const weekend = dow === 0 || dow === 6;
    const night = !t.allDay && (ks.getUTCHours() < 7 || ke.getUTCHours() >= 21 || (ke.getUTCHours() === 0 && ke.getUTCMinutes() === 0 && e0 > s0));
    for (const a of t.assignees ?? []) {
      const p = load.get(String(a?._id ?? a));
      if (!p) continue;
      p.count += 1; p.hours += hours;
      if (weekend) p.weekend += 1;
      if (night) p.night += 1;
    }
  }
  for (const t of around) {
    const at = new Date(t.startDate);
    for (const a of t.assignees ?? []) {
      const p = load.get(String(a?._id ?? a));
      if (!p) continue;
      if (at <= now) { if (!p.lastAt || at > p.lastAt) p.lastAt = at; }
      else if (!p.nextAt || at < p.nextAt) p.nextAt = at;
    }
  }
  return Array.from(load.values()).map((p) => ({ ...p, hours: Math.round(p.hours * 10) / 10 }))
    .sort((a, b) => b.count - a.count || b.hours - a.hours || a.name.localeCompare(b.name, "ko"));
}
const avgOf = (rows: PersonLoad[]) => rows.length ? Math.round((rows.reduce((s, p) => s + p.count, 0) / rows.length) * 10) / 10 : 0;

// 확정 일정만 (미정·제안·보류는 빼고)
const CONFIRMED = { certainty: { $nin: ["tentative", "proposed"] }, status: { $ne: "hold" } };

export type PersonWork = {
  id: string; name: string;
  todo: number; todoDone: number; todoLate: number; // TODO 받은 수·완료·마감 지나 미완료
  rsvp: number; rsvpAnswered: number; rsvpYes: number; // 참석 확인 받은 수·답함·참석
};

/** 모든 과 공통 — 일정·분류·담당 부담·TODO·참석 확인 */
async function generalStats(teamId: string, w: Win, members: { _id: any; name: string }[]) {
  const { from, to, now } = w;
  const tasks: any[] = await Task.find({ teamIds: teamId, startDate: { $lt: to }, endDate: { $gte: from }, ...CONFIRMED })
    .select("startDate endDate allDay assignees categoryId allDepts recurrenceId rsvp.on rsvp.targets rsvp.responses.userId rsvp.responses.status")
    .lean();
  const monthly = countByMonth(w, tasks);

  // 분류별 — 이 과에서 쓰는 분류 이름으로 (없으면 "분류 없음")
  const catIds = Array.from(new Set(tasks.map((t) => t.categoryId && String(t.categoryId)).filter(Boolean)));
  const cats: any[] = catIds.length ? await Category.find({ _id: { $in: catIds } }).select("name").lean() : [];
  const catName = new Map(cats.map((c) => [String(c._id), c.name as string]));
  const byCat = new Map<string, number>();
  for (const t of tasks) {
    const n = (t.categoryId && catName.get(String(t.categoryId))) || "분류 없음";
    byCat.set(n, (byCat.get(n) ?? 0) + 1);
  }
  const byCategory = Array.from(byCat.entries()).map(([label, value]) => ({ label, value }))
    .sort((a, b) => (a.label === "분류 없음" ? 1 : 0) - (b.label === "분류 없음" ? 1 : 0) || b.value - a.value);

  // 사람별 담당 부담 — 마지막/다음 담당은 기간과 무관하게 앞 180일·뒤 120일에서
  const around: any[] = await Task.find({
    teamIds: teamId, ...CONFIRMED, "assignees.0": { $exists: true },
    startDate: { $gte: new Date(now.getTime() - 180 * DAY), $lt: new Date(now.getTime() + 120 * DAY) },
  }).select("startDate assignees").lean();
  const load = personLoad(members, tasks, around, now);
  const unassigned = tasks.filter((t) => !(t.assignees ?? []).length).length;

  // 사람별 TODO·참석 확인
  const work = new Map<string, PersonWork>();
  for (const u of members) work.set(String(u._id), { id: String(u._id), name: u.name, todo: 0, todoDone: 0, todoLate: 0, rsvp: 0, rsvpAnswered: 0, rsvpYes: 0 });

  // TODO — 기간 안에 보낸 것 (직접 할 일 self 는 빼고)
  const dirs: any[] = await Directive.find({ teamId, kind: { $ne: "self" }, createdAt: { $gte: from, $lt: to } })
    .select("status dueDate createdAt doneAt assignments.userId assignments.done assignments.doneAt").lean();
  let todoAll = 0, todoDone = 0, todoLate = 0, turnSum = 0, turnN = 0;
  for (const d of dirs) {
    const closed = d.status === "done" || d.status === "review";
    const overdue = !!d.dueDate && new Date(d.dueDate) < now && d.status !== "hold";
    for (const a of d.assignments ?? []) {
      const done = !!a.done || closed;
      todoAll += 1;
      if (done) {
        todoDone += 1;
        const at = a.doneAt ?? d.doneAt;
        if (at) { turnSum += Math.max(0, new Date(at).getTime() - new Date(d.createdAt).getTime()) / DAY; turnN += 1; }
      } else if (overdue) todoLate += 1;
      const p = work.get(String(a.userId));
      if (!p) continue;
      p.todo += 1;
      if (done) p.todoDone += 1; else if (overdue) p.todoLate += 1;
    }
  }

  // 참석 확인 — 기간 안에 이미 시작한 모임의 응답 (대상자 중 이 과 사람만)
  let rsvpAll = 0, rsvpAnswered = 0, rsvpMeetings = 0;
  for (const t of tasks) {
    if (!t.rsvp?.on || new Date(t.startDate) > now) continue;
    const resp = new Map<string, string>((t.rsvp.responses ?? []).map((r: any) => [String(r.userId), r.status]));
    let counted = false;
    for (const uid of (t.rsvp.targets ?? []).map(String)) {
      const p = work.get(uid);
      if (!p) continue;
      counted = true;
      p.rsvp += 1; rsvpAll += 1;
      const st = resp.get(uid);
      if (st) { p.rsvpAnswered += 1; rsvpAnswered += 1; }
      if (st === "yes") p.rsvpYes += 1;
    }
    if (counted) rsvpMeetings += 1;
  }
  const missed = (p: PersonWork) => p.rsvp - p.rsvpAnswered;
  const people = Array.from(work.values())
    .sort((a, b) => b.todoLate - a.todoLate || missed(b) - missed(a) || b.todo - a.todo || a.name.localeCompare(b.name, "ko"));

  const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : null);
  return {
    totals: {
      tasks: tasks.length,
      allDepts: tasks.filter((t) => t.allDepts).length,
      repeat: tasks.filter((t) => t.recurrenceId).length,
      unassigned, unassignedPct: pct(unassigned, tasks.length),
      todo: todoAll, todoDonePct: pct(todoDone, todoAll), todoLate, todoTurn: turnN ? Math.round((turnSum / turnN) * 10) / 10 : null,
      rsvpMeetings, rsvpPct: pct(rsvpAnswered, rsvpAll),
    },
    monthly, byCategory,
    personLoad: load, avgCount: avgOf(load),
    people,
  };
}

/** 장비 가동률 — 그 과 장비 + 공용 장비 */
async function equipStats(teamId: string, w: Win) {
  const { from, to, now } = w;
  // 장비 가동률 — 기간 안에서 예약(반납 포함)이 잡혀 있던 시간 비율. 겹치는 예약은 합쳐서 계산
  const span = Math.min(to.getTime(), now.getTime()) - from.getTime();
  const resv: any[] = await Reservation.find({ teamId, status: { $in: ["booked", "returned"] }, startAt: { $lt: to }, endAt: { $gt: from } })
    .select("resourceId startAt endAt returnedAt").lean();
  const intervals = new Map<string, [number, number][]>();
  for (const r of resv) {
    const s = Math.max(new Date(r.startAt).getTime(), from.getTime());
    // 일찍 반납했으면 반납 시각까지만 사용한 것으로 본다
    const endRaw = r.returnedAt ? Math.min(new Date(r.returnedAt).getTime(), new Date(r.endAt).getTime()) : new Date(r.endAt).getTime();
    const e = Math.min(endRaw, now.getTime(), to.getTime());
    if (e <= s) continue;
    const k = String(r.resourceId);
    if (!intervals.has(k)) intervals.set(k, []);
    intervals.get(k)!.push([s, e]);
  }
  const resources: any[] = await Resource.find({ isActive: true, ownerTeamId: { $in: [teamId, null] } }).select("name categoryId").populate("categoryId", "name").lean();
  const util = resources.map((res) => {
    const list = (intervals.get(String(res._id)) ?? []).sort((a, b) => a[0] - b[0]);
    let used = 0, cs = -1, ce = -1;
    for (const [s, e] of list) {
      if (s > ce) { if (ce > cs) used += ce - cs; cs = s; ce = e; } else ce = Math.max(ce, e);
    }
    if (ce > cs) used += ce - cs;
    const count = list.length;
    return {
      label: res.name,
      sub: res.categoryId?.name ?? "",
      value: span > 0 ? Math.round((used / span) * 1000) / 10 : 0, // %
      days: Math.round((used / DAY) * 10) / 10,
      count,
    };
  }).sort((a, b) => b.value - a.value || b.count - a.count);
  const avgUtil = util.length ? Math.round((util.reduce((a, b) => a + b.value, 0) / util.length) * 10) / 10 : 0;

  return { rentals: resv.length, avgUtil, util };
}

/** 촬영 통계 — 촬영 통계나 촬영 진행을 켠 과만 */
async function shootStats(teamId: string, w: Win, members: { _id: any; name: string }[]) {
  const { from, to, now } = w;
  const shootCats = (await Category.find(SHOOT_CAT_QUERY).select("_id").lean()).map((c: any) => c._id);
  const shoots: any[] = await Task.find({
    teamIds: teamId,
    startDate: { $lt: to }, endDate: { $gte: from },
    $or: [{ categoryId: { $in: shootCats } }, { "pipeline.on": true }, { "teamPipes.on": true }],
  }).select("title startDate endDate allDay assignees teamIds pipeline teamPipes status").lean();

  // 월별 촬영 건수 (시작일 기준, KST)
  const monthly = countByMonth(w, shoots);

  // 사람별 촬영 부담 — 횟수·시간·주말·야간 + 마지막/다음 촬영 (배정 쏠림 확인용)
  const shootAround = (await Task.find({
    teamIds: teamId, status: { $ne: "hold" },
    startDate: { $gte: new Date(now.getTime() - 180 * DAY), $lt: new Date(now.getTime() + 120 * DAY) },
    $or: [{ categoryId: { $in: shootCats } }, { "pipeline.on": true }],
  }).select("startDate assignees").lean()) as any[];
  const people2 = personLoad(members, shoots, shootAround, now);
  const unassigned = shoots.filter((t) => !(t.assignees ?? []).length).length;

  // 진행 단계 — 보고 소요일(촬영 종료 → 보고), 지연, 단계별 대기
  // (공동 일정은 과마다 진행이 따로 — 이 과의 진행만 본다)
  const keys = await stepsOf(teamId);
  const reportAt = (t: any) => pipeOf(t, teamId)?.on ? pipeOf(t, teamId).steps?.report : null;
  const reported = shoots.filter((t) => reportAt(t));
  const turnDays = reported.map((t) => Math.max(0, (new Date(reportAt(t)).getTime() - new Date(t.endDate).getTime()) / DAY));
  const avgTurn = turnDays.length ? turnDays.reduce((a, b) => a + b, 0) / turnDays.length : null;
  const openPipes: any[] = (await Task.find(pipeQuery([teamId], { "steps.report": null })).select("teamIds pipeline teamPipes").lean())
    .map((t: any) => pipeOf(t, teamId)).filter((p: any) => p?.on && !p.steps?.report);
  const late = openPipes.filter((p) => p.reportDue && new Date(p.reportDue) < now).length;
  const stageWait = keys.map((k) => ({
    label: `${STEP_LABEL[k]} 대기`,
    value: openPipes.filter((p) => keys.find((s) => !p.steps?.[s]) === k).length,
  }));

  return {
    totals: {
      shoots: shoots.length,
      avgTurn: avgTurn === null ? null : Math.round(avgTurn * 10) / 10,
      reportedCount: reported.length,
      late,
    },
    monthly, unassigned, stageWait,
    personLoad: people2, avgCount: avgOf(people2),
  };
}
