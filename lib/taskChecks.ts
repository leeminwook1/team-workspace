import { findSimilarTasks } from "./similarTasks";
import { timeInText } from "./timeText";

// 일정 등록 점검 — 화면·여러 개 등록·AI(브라우저에서 API 직접 호출) 모두 같은 서버를 지나므로 여기서 거른다.
// 막는 게 아니라 "확인 요청" — 사람이 보고 그래도 등록하면 confirm에 code를 넣어 다시 보낸다.
//  · time : 종일인데 제목에 시각(15시, 19:00)이 있다 → 시간을 넣어야 함
//  · past : 오늘보다 7일 넘게 지난 날짜 (연도 실수 — 2027년 1월을 2026-01로)
//  · far  : 1년 넘게 뒤
//  · dup  : 같은 때 제목이 비슷한 일정이 이미 있다 (과 무관) — 과마다 복사 등록 방지

export type TaskIssueCode = "time" | "past" | "far" | "dup";
export type TaskIssue = { code: TaskIssueCode; message: string };
export const ISSUE_CODES: TaskIssueCode[] = ["time", "past", "far", "dup"];

export { timeInText };

const kstDay = (d: Date) => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
const fmtDay = (d: Date) => d.toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric", weekday: "short" });

export async function taskIssues(i: { title: string; start: Date; end: Date; allDay: boolean; linkTo?: string | null; skipDup?: boolean }): Promise<TaskIssue[]> {
  const out: TaskIssue[] = [];
  if (i.allDay) {
    const t = timeInText(i.title);
    if (t) out.push({ code: "time", message: `제목에 시각(${t})이 있는데 종일 일정이에요. 시작·끝 시간을 넣어 주세요.` });
  }
  const today = new Date(`${kstDay(new Date())}T00:00:00+09:00`).getTime();
  const days = Math.round((i.start.getTime() - today) / 86400_000);
  if (days < -7) out.push({ code: "past", message: `${fmtDay(i.start)} — ${-days}일 전, 이미 지난 날짜예요. 연도·날짜를 확인해 주세요.` });
  if (days > 366) out.push({ code: "far", message: `${fmtDay(i.start)} — 1년 넘게 뒤예요. 연도를 확인해 주세요.` });
  if (!i.skipDup && !i.linkTo) {
    // 종일은 그날 하루 전체로 (종일 일정은 00:00Z에 저장)
    const from = i.allDay ? new Date(`${kstDay(i.start)}T00:00:00+09:00`) : i.start;
    const to = i.allDay ? new Date(`${kstDay(i.end)}T23:59:59+09:00`) : (i.end > i.start ? i.end : new Date(i.start.getTime() + 60_000));
    const sim = await findSimilarTasks(i.title, from, to, 3, "all");
    if (sim.length) out.push({ code: "dup", message: `같은 때 비슷한 일정이 이미 있어요: ${sim.map((s) => `「${s.title}」(${s.teams.map((t) => t.name).slice(0, 3).join("·")}${s.teams.length > 3 ? ` 외 ${s.teams.length - 3}` : ""})`).join(", ")}. 같은 일정이면 새로 만들지 말고 그 일정을 쓰세요.` });
  }
  return out;
}
