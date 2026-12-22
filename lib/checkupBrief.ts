import { connectDB } from "./mongodb";
import { Task } from "@/models/Task";
import { Directive } from "@/models/Directive";
import { Absence } from "@/models/Absence";
import { WorkReport } from "@/models/WorkReport";
import { User } from "@/models/User";
import "@/models/Team";
import { periodOf } from "./docs";
import { hiddenAllDeptsFor } from "./taskAdopt";
import { ABSENCE_LABEL, type AbsenceType } from "./absenceTypes";

// 점검 자료 — 점검을 열면 받는 사람의 주간 업무 보고와 그 과의 사이트 자료를 함께 보여 준다
//  · 주간 보고 = 업무 보고(/reports)의 주간 보고. 점검 날이 속한 주 → 없으면 그 전 주
//  · 사이트 자료 = 받는 사람 과의 지난 7일 일정(완료 ✔)·다음 7일 일정(담당 미정)·진행 중 TODO(마감 지남)·다음 7일 부재
//  · 보는 사람은 점검과 같게 — 점검한 사람·받은 사람·관리자 (API에서 canSeeCheckup)

const KST = 9 * 3600_000;
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const DOW = "일월화수목금토";
const CONFIRMED = { certainty: { $nin: ["tentative", "proposed"] } };
const LIST_MAX = 20;

function dayLabel(t: { startDate: Date; allDay?: boolean }) {
  const s = new Date(t.startDate);
  const d = t.allDay ? s : new Date(s.getTime() + KST); // 종일은 UTC 자정에 날짜만
  const date = `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${DOW[d.getUTCDay()]})`;
  return t.allDay ? date : `${date} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
const weekLabel = (period: string) => { const [, m, d] = period.split("-").map(Number); return `${m}/${d} 주`; };

export type BriefTask = { when: string; title: string; done: boolean; hold: boolean; people: number }; // people -1 = 담당이 필요 없는 일정
export type CheckupBrief = {
  deptName: string;
  report: { period: string; label: string; which: "this" | "last"; sections: { title: string; body: string }[]; updatedAt: string } | null;
  reportPeriod: string; // 점검 날이 속한 주 (보고를 쓰러 갈 때)
  past: { from: string; to: string; total: number; done: number; list: BriefTask[] };
  next: { total: number; unassigned: number; list: BriefTask[] };
  todo: { open: number; late: number; review: number };
  absences: { name: string; type: string; when: string }[];
};

export async function checkupBrief(c: { guestId: any; startAt: Date }): Promise<CheckupBrief> {
  await connectDB();
  const guest: any = await User.findById(c.guestId).select("name teamId").populate("teamId", "name").lean();
  const teamId = guest?.teamId?._id ?? guest?.teamId ?? null;
  const at = new Date(c.startAt);
  const thisP = periodOf("weekly", at), lastP = periodOf("weekly", new Date(at.getTime() - 7 * DAY));

  const reports: any[] = guest ? await WorkReport.find({ userId: guest._id, kind: "weekly", period: { $in: [thisP, lastP] } }).select("period sections updatedAt").lean() : [];
  const rep = reports.find((r) => r.period === thisP) ?? reports.find((r) => r.period === lastP) ?? null;
  const report = rep && (rep.sections ?? []).some((s: any) => (s.body ?? "").trim())
    ? { period: rep.period, label: weekLabel(rep.period), which: (rep.period === thisP ? "this" : "last") as "this" | "last", sections: (rep.sections ?? []).map((s: any) => ({ title: s.title, body: s.body ?? "" })), updatedAt: rep.updatedAt }
    : null;

  const empty: CheckupBrief = {
    deptName: guest?.teamId?.name ?? "", report, reportPeriod: thisP,
    past: { from: "", to: "", total: 0, done: 0, list: [] }, next: { total: 0, unassigned: 0, list: [] },
    todo: { open: 0, late: 0, review: 0 }, absences: [],
  };
  if (!teamId) return empty;

  const pFrom = new Date(at.getTime() - 7 * DAY), nTo = new Date(at.getTime() + 7 * DAY);
  const sel = "title startDate endDate allDay status assignees allDepts linkGroup rsvp.on";
  const [past0, next0, dirs, abs]: any[][] = await Promise.all([
    Task.find({ teamIds: teamId, ...CONFIRMED, startDate: { $gte: pFrom, $lt: at } }).select(sel).sort({ startDate: 1 }).lean(),
    Task.find({ teamIds: teamId, ...CONFIRMED, startDate: { $gte: at, $lt: nTo } }).select(sel).sort({ startDate: 1 }).lean(),
    Directive.find({ teamId, kind: { $ne: "self" }, status: { $in: ["todo", "in_progress", "review"] } }).select("status dueDate").lean(),
    Absence.find({ teamId, startDate: { $lt: nTo }, endDate: { $gte: new Date(at.getTime() - DAY) } }).select("userId type startDate endDate").populate("userId", "name").sort({ startDate: 1 }).lean(),
  ]);
  // 우리 과로 가져온 전체 과 일정은 가져온 것 하나만 (부장단 원본은 빼고)
  const dup = await hiddenAllDeptsFor([...past0, ...next0], String(teamId));
  const past = past0.filter((t) => !dup.has(String(t._id))), next = next0.filter((t) => !dup.has(String(t._id)));
  // 담당 미정 — 담당을 정해야 하는 일정만 (참석 확인 모임·아직 안 가져온 전체 과 일정은 담당이 없는 게 보통)
  const needsPeople = (t: any) => !t.allDepts && !t.rsvp?.on;
  const row = (t: any): BriefTask => ({ when: dayLabel(t), title: t.title, done: t.status === "done", hold: t.status === "hold", people: needsPeople(t) ? (t.assignees ?? []).length : -1 });
  const kn = new Date(Date.now() + KST);
  const now = Date.UTC(kn.getUTCFullYear(), kn.getUTCMonth(), kn.getUTCDate()) - KST; // 한국 시간 오늘 0시 — 오늘 마감은 아직 안 지난 것
  const md = (d: Date) => { const k = new Date(new Date(d).getTime() + KST); return `${k.getUTCMonth() + 1}/${k.getUTCDate()}`; };
  // 부재는 날짜만 저장 (UTC 자정)
  const dmd = (d: Date) => { const k = new Date(d); return `${k.getUTCMonth() + 1}/${k.getUTCDate()}`; };

  return {
    ...empty,
    past: { from: md(pFrom), to: md(new Date(at.getTime() - DAY)), total: past.length, done: past.filter((t) => t.status === "done").length, list: past.slice(-LIST_MAX).map(row) },
    next: { total: next.length, unassigned: next.filter((t) => needsPeople(t) && !(t.assignees ?? []).length).length, list: next.slice(0, LIST_MAX).map(row) },
    todo: {
      open: dirs.filter((d) => d.status !== "review").length,
      review: dirs.filter((d) => d.status === "review").length,
      late: dirs.filter((d) => d.status !== "review" && d.dueDate && new Date(d.dueDate).getTime() < now).length,
    },
    absences: abs.filter((a) => a.userId?.name).map((a) => {
      const s = dmd(a.startDate), e = dmd(a.endDate);
      return { name: a.userId.name, type: ABSENCE_LABEL[a.type as AbsenceType] ?? "부재", when: s === e ? s : `${s}~${e}` };
    }),
  };
}
