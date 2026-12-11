import { Task } from "@/models/Task";
import { Event } from "@/models/Event";
import { Directive } from "@/models/Directive";
import { Absence } from "@/models/Absence";
import { User } from "@/models/User";
import "@/models/Category";
import { CONFIRMED } from "./certainty";
import { getDeptById } from "./dept";
import { ABSENCE_LABEL, type AbsenceType } from "./absenceTypes";

// 과 업무현황 양식지 — 과장이 점검받는 주간 양식 그대로 채운다 (제목 기준일은 261205처럼)
//   제목: 사진팀 업무현황 양식지 (261205 기준)   ← 연도 두 자리 + 기준일(토)
//   1 업무사항 — 🔸 지난주 진행사항(일~토) / 🔸 금주 진행예정사항(행사·분류별 묶음)
//   2 업무분장 — 과원별 맡은 일(행사 할 일·TODO, 마감일)
//   3 과장님 FB · 4 인원 특이사항(부재 일정)
// 주간 보고 기간 키는 월요일이지만, 이 양식은 "일~토"로 끊는다:
//   지난주 = 그 월요일 8일 전(일) ~ 2일 전(토), 금주 = 1일 전(일) ~ 5일 후(토), 기준일 = 2일 전(토)

import { formRange, formTitle } from "./reportFormText";

const KST = 9 * 3600_000;
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");

const md = (d: Date | string, allDay = false) => {
  const x = allDay ? new Date(d) : new Date(new Date(d).getTime() + KST);
  return `${pad(x.getUTCMonth() + 1)}/${pad(x.getUTCDate())}`;
};
const mdShort = (d: Date | string) => { const x = new Date(new Date(d).getTime() + KST); return `${x.getUTCMonth() + 1}/${pad(x.getUTCDate())}`; };

async function teamTasks(teamId: string, from: Date, to: Date, onlyUser: string | null) {
  const who = onlyUser ? { $or: [{ assignees: onlyUser }, { createdBy: onlyUser }] } : {};
  return Task.find({ ...CONFIRMED, ...who, teamIds: teamId, deletedAt: null, startDate: { $lt: to }, endDate: { $gte: from } })
    .select("title startDate endDate allDay status categoryId origin").populate("categoryId", "name").sort({ startDate: 1 }).limit(150).lean() as Promise<any[]>;
}

/** 양식지 칸 내용 — 과장·부과장은 과 전체, 과원(onlyUser)은 모든 칸을 내 것만 (지난주·금주·업무분장·인원 특이사항) */
export async function formAutofill(teamId: string, period: string, onlyUser: string | null = null) {
  const r = formRange(period);
  const dept = await getDeptById(teamId);
  const [last, cur, events, members, todos, absences] = await Promise.all([
    teamTasks(teamId, r.lastFrom, r.lastTo, onlyUser),
    teamTasks(teamId, r.thisFrom, r.thisTo, onlyUser),
    // 우리 과가 합류한 진행 중 행사 (끝나지 않은 것)
    Event.find({ deletedAt: null, closedAt: null, teamIds: teamId }).select("title items eventDate").lean() as Promise<any[]>,
    User.find({ status: "active", teamId }).select("name role").lean() as Promise<any[]>,
    // TODO — 과원은 TODO 화면처럼 내가 받은 것만 (다른 사람이 받은 TODO는 안 보임)
    Directive.find({ teamId, status: { $nin: ["done"] }, kind: { $ne: "self" }, ...(onlyUser ? { "assignments.userId": onlyUser } : {}) }).select("title dueDate status assignments").lean() as Promise<any[]>,
    Absence.find({ teamId, startDate: { $lt: new Date(r.thisTo.getTime() + 21 * DAY) }, endDate: { $gte: r.lastFrom } }).populate("userId", "name").sort({ startDate: 1 }).lean() as Promise<any[]>,
  ]);
  const evTitle = new Map(events.map((e) => [String(e._id), e.title as string]));

  // 🔸 지난주 — 날짜순 한 줄씩
  const lastText = last.map((t) => `- ${md(t.startDate, t.allDay)} ${t.title}${t.status === "hold" ? " (보류)" : ""}`).join("\n");

  // 🔸 금주 — 행사별, 그다음 분류별로 묶고 번호
  const groups = new Map<string, string[]>();
  const push = (g: string, l: string) => { if (!groups.has(g)) groups.set(g, []); if (!groups.get(g)!.includes(l)) groups.get(g)!.push(l); };
  for (const t of cur) {
    const ev = t.origin?.kind === "event" && t.origin.id ? evTitle.get(String(t.origin.id)) : null;
    push(ev ?? t.categoryId?.name ?? "기타", `- ${md(t.startDate, t.allDay)} ${t.title}`);
  }
  // 행사 할 일 — 우리 과 것 중 안 끝난 일 (마감 있으면 "~까지")
  for (const e of events) {
    for (const it of e.items ?? []) {
      if (String(it.teamId ?? "") !== teamId || it.status === "done" || (it.visibility && it.visibility !== "all")) continue;
      if (onlyUser && String(it.assigneeId ?? "") !== onlyUser) continue; // 과원은 내가 맡은 할 일만
      if (it.dueDate && new Date(it.dueDate) > new Date(r.thisTo.getTime() + 21 * DAY)) continue; // 3주 넘게 남은 건 빼기
      if (!it.dueDate && it.status === "todo") continue; // 마감 없고 아직 시작 안 한 건 빼기 (템플릿으로 깔린 할 일)
      push(e.title, `- ${it.title}${it.dueDate ? ` ${mdShort(it.dueDate)}까지` : ""}${it.status === "review" ? " (점검 대기)" : it.status === "hold" ? " (보류)" : ""}`);
    }
  }
  // 행사 묶음 먼저(행사일 순), 그다음 분류
  const evOrder = new Map(events.map((e) => [e.title as string, e.eventDate ? new Date(e.eventDate).getTime() : Infinity]));
  const keys = Array.from(groups.keys()).sort((a, b) => (evOrder.get(a) ?? 9e15) - (evOrder.get(b) ?? 9e15));
  const thisText = keys.map((k, i) => `${i + 1}. ${k}\n${groups.get(k)!.join("\n")}`).join("\n");

  // 업무분장 — 과장 → 부과장 → 과원, 사람마다 맡은 일
  const rank: Record<string, number> = { leader: 0, vice_leader: 1, member: 2 };
  const people = members.filter((m) => m.role in rank && (!onlyUser || String(m._id) === onlyUser)).sort((a, b) => rank[a.role] - rank[b.role] || a.name.localeCompare(b.name, "ko"));
  const jobs = new Map<string, string[]>(people.map((m) => [String(m._id), []]));
  for (const e of events) for (const it of e.items ?? []) {
    if (it.status === "done" || !it.assigneeId || (it.visibility && it.visibility !== "all")) continue;
    jobs.get(String(it.assigneeId))?.push(`- ${it.title}${it.dueDate ? `(${mdShort(it.dueDate)})` : ""}`);
  }
  for (const d of todos) for (const a of d.assignments ?? []) {
    if (a.done || (onlyUser && String(a.userId) !== onlyUser)) continue;
    jobs.get(String(a.userId))?.push(`- ${a.note?.trim() ? `${d.title} — ${a.note.trim()}` : d.title}${d.dueDate ? `(${mdShort(d.dueDate)})` : ""}`);
  }
  const rolesText = people.map((m, i) => `${i + 1}) ${m.name}\n${(jobs.get(String(m._id)) ?? []).join("\n") || "- "}`).join("\n");

  // 인원 특이사항 — 연차·출장 등 (지난주부터 3주 뒤까지)
  const peopleText = absences.filter((a) => !onlyUser || String(a.userId?._id ?? a.userId) === onlyUser).map((a) => {
    const same = md(a.startDate, true) === md(a.endDate, true);
    return `- ${a.userId?.name ?? ""} ${ABSENCE_LABEL[a.type as AbsenceType] ?? a.type} ${md(a.startDate, true)}${same ? "" : `~${md(a.endDate, true)}`}${a.note ? ` (${a.note})` : ""}`;
  }).join("\n");

  return {
    title: formTitle(dept?.name ?? "", period),
    last: lastText, this: thisText, roles: rolesText, people: peopleText,
    counts: { last: last.length, this: cur.length },
  };
}
