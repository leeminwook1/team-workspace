import { certaintyScope } from "./certainty";
import { Task } from "@/models/Task";
import { Meeting } from "@/models/Meeting";
import "@/models/Category";
import "@/models/User";
import { isDeptLead, type SessionUser } from "./permissions";
import type { ReportKind } from "./docs";

// 업무 보고 자동 채우기 — 달력 일정으로 "한 일"·"할 일" 칸을 미리 채운다 (보고 쓰는 사람이 고쳐서 제출)
//  · 과장·부과장: 우리 과 일정 전체 / 과원·부장단: 내가 담당했거나 올린 일정
//  · 이번 기간 = 한 일(완료 ✔·보류 표시), 다음 기간 = 할 일
//  · 확정된 면담도 함께 (과장·부과장은 면담한 것, 과원은 면담받은 것)

const KST = 9 * 3600_000;
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const DOW = "일월화수목금토";

/** 기간 키 → [시작, 끝) (KST 자정 기준 UTC 시각) */
function rangeOf(kind: ReportKind, period: string, next = false): [Date, Date] {
  if (kind === "monthly") {
    const [y, m] = period.split("-").map(Number);
    const mm = m - 1 + (next ? 1 : 0);
    return [new Date(Date.UTC(y, mm, 1) - KST), new Date(Date.UTC(y, mm + 1, 1) - KST)];
  }
  const len = kind === "weekly" ? 7 : 1;
  const s = Date.parse(`${period}T00:00:00Z`) - KST + (next ? len * DAY : 0);
  return [new Date(s), new Date(s + len * DAY)];
}

/** 일정 한 줄 — 일간은 시간, 주간·월간은 날짜 */
function line(t: any, kind: ReportKind) {
  const s = new Date(t.startDate);
  // 종일 일정은 UTC 자정에 날짜만 저장 / 시간 일정은 한국 시간으로
  const d = t.allDay ? s : new Date(s.getTime() + KST);
  const date = `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${DOW[d.getUTCDay()]})`;
  const hm = (x: Date) => { const k = new Date(x.getTime() + KST); return `${pad(k.getUTCHours())}:${pad(k.getUTCMinutes())}`; };
  const time = t.allDay ? "" : `${hm(s)}–${hm(new Date(t.endDate))}`;
  const when = kind === "daily" ? time : kind === "weekly" ? `${date}${time ? ` ${time}` : ""}` : date;
  const mark = t.status === "done" ? " ✔" : t.status === "hold" ? " (보류)" : "";
  const cat = t.categoryId?.name ? `[${t.categoryId.name}] ` : "";
  const where = t.location ? ` · ${t.location}` : "";
  return `· ${when ? `${when} ` : ""}${cat}${t.title}${where}${mark}`;
}

async function collect(user: SessionUser, from: Date, to: Date) {
  const lead = isDeptLead(user.role) && !!user.teamId;
  const who = lead ? { teamIds: user.teamId } : { $or: [{ assignees: user.id }, { createdBy: user.id }] };
  const [tasks, meetings]: any[][] = await Promise.all([
    // 달력과 같게 — 제안 일정은 부장단·과장만, 지운 일정은 빼고
    Task.find({ ...who, ...certaintyScope(user), deletedAt: null, startDate: { $lt: to }, endDate: { $gte: from } })
      .select("title startDate endDate allDay status location categoryId").populate("categoryId", "name").sort({ startDate: 1 }).limit(120).lean(),
    Meeting.find({ status: { $in: ["confirmed", "done"] }, startAt: { $gte: from, $lt: to }, $or: [{ hostId: user.id }, { guestId: user.id }] })
      .select("hostId guestId startAt").populate("hostId", "name").populate("guestId", "name").sort({ startAt: 1 }).lean(),
  ]);
  return { tasks, meetings };
}

function block(kind: ReportKind, user: SessionUser, data: { tasks: any[]; meetings: any[] }, future: boolean) {
  const lines: string[] = [];
  // 월간은 분류별 건수를 맨 위에 (예: 촬영 12건 · 회의 4건)
  if (kind === "monthly" && data.tasks.length > 0) {
    const byCat = new Map<string, number>();
    for (const t of data.tasks) byCat.set(t.categoryId?.name ?? "기타", (byCat.get(t.categoryId?.name ?? "기타") ?? 0) + 1);
    lines.push(`${Array.from(byCat.entries()).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}건`).join(" · ")}${future ? " 예정" : ""}`);
  }
  for (const t of data.tasks) lines.push(future ? line({ ...t, status: "" }, kind) : line(t, kind));
  if (data.meetings.length) {
    const names = data.meetings.map((m) => (String(m.hostId?._id) === user.id ? m.guestId?.name : m.hostId?.name)).filter(Boolean);
    lines.push(`· 면담 ${data.meetings.length}건 (${names.join(", ")})`);
  }
  return lines.join("\n");
}

/** 이번 기간(한 일)·다음 기간(할 일) 글 */
export async function reportAutofill(user: SessionUser, kind: ReportKind, period: string) {
  const [a, b] = rangeOf(kind, period);
  const [c, d] = rangeOf(kind, period, true);
  const [now, next] = await Promise.all([collect(user, a, b), collect(user, c, d)]);
  return { done: block(kind, user, now, false), next: block(kind, user, next, true), counts: { done: now.tasks.length, next: next.tasks.length } };
}
