import { Task } from "@/models/Task";
import { User } from "@/models/User";
import { TeamNoticeQueue } from "@/models/TeamNoticeQueue";
import { notify } from "./notify";
import { WIDE_LEADS } from "./assignNotice";

// 일정 변경·취소 알림 — 날짜·시간·장소가 바뀌거나 지워지면 그 일정을 챙기는 사람 모두에게 한 번씩
//  · 담당자 / 올린 사람 / 일정이 들어 있는 과의 과장·부과장 / 참석 확인을 받은 사람(불참이라고 한 사람은 빼고)
//  · 담당자도 참석 확인도 없는 과 일정은 과원 전체 — 올릴 때 '새 일정' 알림을 모두 받았으므로
//  · 부장단·과장 모임은 물어본 사람에게만, 전체 과 일정은 과장·부과장까지만 (과원은 과장이 가져온 일정으로 본다)
//  · 바꾼 본인은 빼고, 이미 끝난 일정을 정리한 것은 알리지 않는다

const ids = (a: any[] | undefined) => (a ?? []).map((x: any) => String(x?._id ?? x));
type Span = { startDate: Date | string; endDate: Date | string; allDay?: boolean };
/** 끝난 일정인가 — 종일은 그날이 지나야 */
export const isOver = (t: Span) => new Date(t.endDate).getTime() + (t.allDay ? 15 * 3600_000 : 0) < Date.now();

const f = (d: Date | string, o: Intl.DateTimeFormatOptions) => new Date(d).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", hour12: false, ...o });
const day = (d: Date | string) => f(d, { month: "long", day: "numeric", weekday: "short" });
const time = (d: Date | string) => f(d, { hour: "2-digit", minute: "2-digit" });
export function spanText(t: Span) {
  const a = day(t.startDate), b = day(t.endDate);
  if (t.allDay) return a === b ? `${a} 종일` : `${a} ~ ${b}`;
  return a === b ? `${a} ${time(t.startDate)}~${time(t.endDate)}` : `${a} ${time(t.startDate)} ~ ${b} ${time(t.endDate)}`;
}

/** 이 일정을 챙기는 사람 (assignees = 담당자, others = 그 밖) */
export async function watchersOf(t: any): Promise<{ assignees: string[]; others: string[] }> {
  const assignees = ids(t.assignees), others = new Set<string>();
  if (t.createdBy) others.add(String(t.createdBy._id ?? t.createdBy));
  const said = new Map<string, string>((t.rsvp?.responses ?? []).map((r: any) => [String(r.userId), r.status]));
  const asked = t.rsvp?.on || said.size || t.audience ? ids(t.rsvp?.targets).filter((u) => said.get(u) !== "no") : [];
  asked.forEach((u) => others.add(u));
  if (!t.audience) {
    let teams = ids(t.teamIds);
    if (t.allDepts && t.linkGroup) { // 가져간 과에는 notifyAdoptersOfChange가 따로 알린다
      const copies: any[] = await Task.find({ linkGroup: t.linkGroup, allDepts: { $ne: true } }).select("teamIds").lean();
      const took = new Set(copies.map((c) => String(c.teamIds?.[0] ?? "")));
      teams = teams.filter((x) => !took.has(x));
    }
    const everyone = !t.allDepts && !assignees.length && !asked.length;
    const us: any[] = await User.find({ status: "active", teamId: { $in: teams }, ...(everyone ? {} : { role: { $in: WIDE_LEADS } }) }).select("_id").lean();
    us.forEach((u) => others.add(String(u._id)));
  }
  assignees.forEach((u) => others.delete(u));
  return { assignees, others: Array.from(others) };
}

type By = { id: string; name?: string | null };
async function send(t: any, by: By, skip: string[], head: { mine: string; rest: string }, lines: string[], link: string) {
  const w = await watchersOf(t), out = new Set([by.id, ...skip]);
  // 아직 '새 일정' 알림을 기다리는 일정이면 — 곧 바뀐 내용으로 처음 알림이 가니 담당자에게만
  const waiting = await TeamNoticeQueue.exists({ taskId: t._id, sent: false });
  const mine = w.assignees.filter((u) => !out.has(u)), rest = waiting ? [] : w.others.filter((u) => !out.has(u));
  const body = [t.title, ...lines, by.name ? `👤 ${by.name} 님` : ""].filter(Boolean).join("\n");
  if (mine.length) await notify(mine, { type: "change", title: head.mine, body, link });
  if (rest.length) await notify(rest, { type: "change", title: head.rest, body, link });
  return mine.length + rest.length;
}

/** 날짜·시간·장소가 바뀌었으면 알린다 (안 바뀌었으면 0). before = 고치기 전 값 */
export async function notifyTaskChanged(t: any, before: Span & { location?: string }, by: By, opts?: { skip?: string[] }): Promise<number> {
  const moved = +new Date(before.startDate) !== +new Date(t.startDate) || +new Date(before.endDate) !== +new Date(t.endDate) || !!before.allDay !== !!t.allDay;
  const place = (before.location ?? "") !== (t.location ?? "");
  if ((!moved && !place) || (isOver(t) && isOver(before))) return 0;
  const what = moved && place ? "시간·장소가" : moved ? "일정이" : "장소가";
  return send(t, by, opts?.skip ?? [], { mine: `담당 업무 ${what} 변경됐어요`, rest: `${moved && !place ? "일정 시간이" : `일정 ${what}`} 바뀌었어요` }, [
    moved ? `🕑 ${spanText(before)}\n→ ${spanText(t)}` : `🕑 ${spanText(t)}`,
    place ? `📍 ${before.location || "장소 없음"} → ${t.location || "장소 없음"}` : t.location ? `📍 ${t.location}` : "",
  ], `/calendar?task=${String(t._id)}`);
}

/** 일정이 지워졌을 때 */
export async function notifyTaskRemoved(t: any, by: By): Promise<number> {
  if (isOver(t)) return 0;
  return send(t, by, [], { mine: "담당 업무가 삭제됐어요", rest: "일정이 취소됐어요" }, [`🕑 ${spanText(t)}`], "/calendar");
}
