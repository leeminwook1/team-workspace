import { connectDB } from "./mongodb";
import { Task } from "@/models/Task";
import { Reservation } from "@/models/Reservation";
import { Resource } from "@/models/Resource";
import { Category } from "@/models/Category";
import { User } from "@/models/User";
import "@/models/ResourceCategory";
import { STEP_LABEL, SHOOT_CAT_QUERY } from "./pipeline";
import { pipeOf, pipeQuery, stepsOf } from "./pipelines";

// 과별 촬영 통계 — 촬영 건수·사람별 촬영·장비 가동률·진행 단계 (그 과 일정·과원·장비 기준).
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

async function computeStatsRaw(range: StatsRange, teamId: string) {
  await connectDB();
  const months = range === "3m" ? 3 : range === "6m" ? 6 : 12;
  const kst = new Date(Date.now() + KST);
  const y = kst.getUTCFullYear(), m = kst.getUTCMonth();
  const from = kstMonthStart(y, m - (months - 1));
  const to = kstMonthStart(y, m + 1);
  const now = new Date();

  const shootCats = (await Category.find(SHOOT_CAT_QUERY).select("_id").lean()).map((c: any) => c._id);
  const shoots: any[] = await Task.find({
    teamIds: teamId,
    startDate: { $lt: to }, endDate: { $gte: from },
    $or: [{ categoryId: { $in: shootCats } }, { "pipeline.on": true }, { "teamPipes.on": true }],
  }).select("title startDate endDate allDay assignees teamIds pipeline teamPipes status").populate("assignees", "name").lean();

  // 월별 촬영 건수 (시작일 기준, KST)
  const monthly = Array.from({ length: months }, (_, i) => {
    const d = new Date(Date.UTC(y, m - (months - 1) + i, 1));
    return { key: `${d.getUTCFullYear()}-${d.getUTCMonth()}`, label: `${d.getUTCMonth() + 1}월`, value: 0 };
  });
  for (const t of shoots) {
    const k = new Date(new Date(t.startDate).getTime() + KST);
    const slot = monthly.find((x) => x.key === `${k.getUTCFullYear()}-${k.getUTCMonth()}`);
    if (slot) slot.value += 1;
  }

  // 사람별 촬영 횟수 (담당자 기준) — 0회인 과원도 보이게 활성 과원 전원 포함
  const people = new Map<string, { label: string; value: number }>();
  const members: any[] = await User.find({ status: "active", teamId, role: { $in: ["leader", "vice_leader", "member"] } }).select("name").lean();
  for (const u of members) people.set(String(u._id), { label: u.name, value: 0 });
  for (const t of shoots) {
    for (const a of t.assignees ?? []) {
      if (!a?._id) continue;
      const p = people.get(String(a._id)) ?? { label: a.name, value: 0 };
      p.value += 1;
      people.set(String(a._id), p);
    }
  }
  const byPerson = Array.from(people.values()).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label, "ko"));

  // 사람별 부담 균형 — 횟수·시간·주말·야간 + 마지막/다음 촬영 (배정 쏠림 확인용)
  const load = new Map<string, PersonLoad>();
  for (const u of members) load.set(String(u._id), { id: String(u._id), name: u.name, count: 0, hours: 0, weekend: 0, night: 0, lastAt: null, nextAt: null });
  for (const t of shoots) {
    const s0 = new Date(t.startDate), e0 = new Date(t.endDate);
    const ks = new Date(s0.getTime() + KST), ke = new Date(e0.getTime() + KST);
    // 종일 촬영은 하루 8시간으로 (종일은 UTC 자정 저장 — 날짜 차이 + 1일)
    const hours = t.allDay
      ? (Math.round((e0.getTime() - s0.getTime()) / DAY) + 1) * 8
      : Math.max(0, (e0.getTime() - s0.getTime()) / 3600_000);
    const dow = (t.allDay ? s0 : ks).getUTCDay();
    const weekend = dow === 0 || dow === 6;
    const night = !t.allDay && (ks.getUTCHours() < 7 || ke.getUTCHours() >= 21 || (ke.getUTCHours() === 0 && ke.getUTCMinutes() === 0 && e0 > s0));
    for (const a of t.assignees ?? []) {
      const p = a?._id && load.get(String(a._id));
      if (!p) continue;
      p.count += 1; p.hours += hours;
      if (weekend) p.weekend += 1;
      if (night) p.night += 1;
    }
  }
  // 마지막 촬영(지금까지, 최근 180일) · 다음 촬영(예정) — 기간과 무관하게 따로 찾는다
  const around: any[] = await Task.find({
    teamIds: teamId, status: { $ne: "hold" },
    startDate: { $gte: new Date(now.getTime() - 180 * DAY), $lt: new Date(now.getTime() + 120 * DAY) },
    $or: [{ categoryId: { $in: shootCats } }, { "pipeline.on": true }],
  }).select("startDate assignees").lean();
  for (const t of around) {
    const at = new Date(t.startDate);
    for (const a of t.assignees ?? []) {
      const p = load.get(String(a));
      if (!p) continue;
      if (at <= now) { if (!p.lastAt || at > p.lastAt) p.lastAt = at; }
      else if (!p.nextAt || at < p.nextAt) p.nextAt = at;
    }
  }
  const people2 = Array.from(load.values()).map((p) => ({ ...p, hours: Math.round(p.hours * 10) / 10 }))
    .sort((a, b) => b.count - a.count || b.hours - a.hours || a.name.localeCompare(b.name, "ko"));
  const avgCount = people2.length ? people2.reduce((s, p) => s + p.count, 0) / people2.length : 0;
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

  return {
    range, rangeLabel: RANGE_LABEL[range], from, to,
    totals: {
      shoots: shoots.length,
      avgTurn: avgTurn === null ? null : Math.round(avgTurn * 10) / 10,
      reportedCount: reported.length,
      late,
      rentals: resv.length,
      avgUtil,
    },
    monthly, byPerson, unassigned, stageWait, util,
    personLoad: people2, avgCount: Math.round(avgCount * 10) / 10,
  };
}
