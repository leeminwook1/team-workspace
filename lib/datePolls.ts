import { DatePoll } from "@/models/DatePoll";
import { Task } from "@/models/Task";
import { User } from "@/models/User";
import { notify } from "./notify";
import { esc, sendTelegramWithId, editTelegramMessage, telegramEnabled, type TgButton } from "./telegram";
import { busyRanges } from "./meetings";
import { rsvpTargetIds, sendRsvpRequest, defaultRsvpDeadline } from "./rsvp";
import { touchChanged } from "./changes";
import { logActivity } from "./activity";
import { isActive, isDeptLead, type SessionUser } from "./permissions";
import { card } from "./tgCard";

// 모임 날짜 정하기 — 후보 날짜 → 과원들이 가능·불가(텔레그램 버튼·웹) → 정하면 과 달력에 모임 + 참석 확인
// 그 시간에 개인 일정·부재·담당 일정이 있는 사람은 '불가(일정 있음)'로 미리 표시한다 (직접 바꿀 수 있음)

const KST = 9 * 3600_000;
const DAY = 86_400_000;
export type Pick = "y" | "n" | "m" | "";
export const PICK_LABEL: Record<Exclude<Pick, "">, string> = { y: "가능", n: "불가", m: "미정" };

/** 후보 표시 — 12/12(토) 19:00 / 12/13(일) 종일 */
export function candLabel(c: { start: Date | string; allDay?: boolean }) {
  const k = new Date(new Date(c.start).getTime() + KST);
  const d = `${k.getUTCMonth() + 1}/${k.getUTCDate()}(${"일월화수목금토"[k.getUTCDay()]})`;
  return c.allDay ? `${d} 종일` : `${d} ${String(k.getUTCHours()).padStart(2, "0")}:${String(k.getUTCMinutes()).padStart(2, "0")}`;
}
/** 후보 시간 구간 */
export function candRange(c: { start: Date | string; allDay?: boolean }, durationMin: number): [Date, Date] {
  const s = new Date(c.start);
  if (!c.allDay) return [s, new Date(s.getTime() + durationMin * 60_000)];
  const k = new Date(s.getTime() + KST);
  const day = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - KST;
  return [new Date(day), new Date(day + DAY)];
}

/** 만들 수 있나 — 과에 속한 사람 누구나 (부장단·관리자는 과 없이 못 만든다) */
export function canCreatePoll(u: SessionUser) {
  return isActive(u) && !!u.teamId && ["leader", "vice_leader", "member"].includes(u.role);
}
/** 정하기·마감·취소 — 만든 사람, 그 과 과장·부과장, 관리자 */
export function canManagePoll(u: SessionUser, p: any) {
  if (!isActive(u)) return false;
  if (u.role === "admin" || String(p.createdBy?._id ?? p.createdBy) === u.id) return true;
  return isDeptLead(u.role) && String(u.teamId) === String(p.teamId);
}
/** 보기 — 그 과 사람·묻는 대상·관리자 */
export function canSeePoll(u: SessionUser, p: any) {
  if (!isActive(u)) return false;
  if (u.role === "admin") return true;
  if (String(u.teamId) === String(p.teamId)) return true;
  return (p.targets ?? []).some((t: any) => String(t?._id ?? t) === u.id);
}

/** 대상자마다 일정이 있는 후보 번호 — 만들 때 계산 */
export async function computeBusy(targets: string[], candidates: { start: Date; allDay: boolean }[], durationMin: number) {
  if (candidates.length === 0) return [];
  const ranges = candidates.map((c) => candRange(c, durationMin));
  const from = new Date(Math.min(...ranges.map((r) => +r[0]))), to = new Date(Math.max(...ranges.map((r) => +r[1])));
  const out: { userId: string; idx: number[] }[] = [];
  for (const uid of targets) {
    const busy = await busyRanges([uid], from, to);
    // 하루 종일 후보는 고정 일정(평일 근무 등)으로 막지 않는다 — 그날 저녁엔 될 수도 있으니
    const idx = ranges.map(([s, e], i) => (busy.some(([a, b, w]) => !(w && candidates[i].allDay) && a < +e && b > +s) ? i : -1)).filter((i) => i >= 0);
    if (idx.length) out.push({ userId: uid, idx });
  }
  return out;
}

/** 이 사람의 응답 (없으면 일정 있는 후보는 'n'으로 미리 채운 기본값) */
export function picksOf(p: any, userId: string): Pick[] {
  const r = (p.responses ?? []).find((x: any) => String(x.userId) === userId);
  if (r) return (p.candidates ?? []).map((_: any, i: number) => (r.picks?.[i] ?? "") as Pick);
  const busy = new Set<number>((p.busy ?? []).find((b: any) => String(b.userId) === userId)?.idx ?? []);
  return (p.candidates ?? []).map((_: any, i: number) => (busy.has(i) ? "n" : "") as Pick);
}
/** 후보별 가능 인원 */
export function tally(p: any) {
  const targets = (p.targets ?? []).map(String);
  return (p.candidates ?? []).map((_: any, i: number) => {
    let y = 0, n = 0, m = 0;
    for (const t of targets) {
      const v = picksOf(p, t)[i];
      if (v === "y") y++; else if (v === "n") n++; else if (v === "m") m++;
    }
    return { y, n, m, none: targets.length - y - n - m };
  });
}
/** 응답했나 (한 후보라도 직접 고름 — 다 지우면 다시 '아직') */
export const answered = (p: any, userId: string) =>
  (p.responses ?? []).some((x: any) => String(x.userId) === userId && (x.picks ?? []).some((v: any) => v === "y" || v === "n" || v === "m"));

// ── 텔레그램 ──
function pollText(p: any, userId: string, creatorName: string) {
  const picks = picksOf(p, userId);
  const busy = new Set<number>((p.busy ?? []).find((b: any) => String(b.userId) === userId)?.idx ?? []);
  const t = tally(p);
  const mark = (v: Pick) => (v === "y" ? "✅" : v === "n" ? "❌" : v === "m" ? "🤔" : "⬜");
  // 카드 모양 — 머리(상태) + 모임 이름 + 장소·메모 인용 + 후보 날짜 (lib/tgCard.ts)
  const head = p.status === "decided" ? `📅 모임 날짜 · <b>${candLabel(p.candidates[p.decidedIdx])}</b>로 정해졌어요!`
    : p.status === "cancelled" ? "📅 모임 날짜 · 취소됐어요"
    : `📅 모임 날짜 정하기 · ${esc(creatorName)}`;
  return card({
    head,
    title: esc(p.title),
    info: [
      p.locationUrl ? `📍 <a href="${esc(p.locationUrl)}">${esc(p.location || "장소 보기")}</a>` : p.location ? `📍 ${esc(p.location)}` : null,
      p.note ? esc(p.note) : null,
    ],
    lines: [(p.candidates ?? []).map((c: any, i: number) =>
      `${mark(picks[i])} ${candLabel(c)}${busy.has(i) ? " <i>(내 일정 있음)</i>" : ""} · 가능 <b>${t[i].y}</b>명`).join("\n")],
    foot: [p.status === "open" ? "날짜마다 ✅·❌를 눌러 주세요. 다시 누르면 바뀌어요." : null],
  });
}
function pollButtons(p: any, userId: string): TgButton[][] | undefined {
  const placeBtn: TgButton[][] = p.locationUrl ? [[{ text: `📍 ${p.location ? `${p.location} ` : ""}장소 보기`.slice(0, 60), url: p.locationUrl }]] : [];
  if (p.status !== "open") return p.status === "decided" && placeBtn.length ? placeBtn : undefined;
  const id = String(p._id);
  const picks = picksOf(p, userId);
  const rows: TgButton[][] = (p.candidates ?? []).map((c: any, i: number) => [
    { text: `${picks[i] === "y" ? "✅" : "가능"} ${candLabel(c)}`, data: `dp:${id}:${i}:y` },
    { text: picks[i] === "n" ? "❌ 불가" : "불가", data: `dp:${id}:${i}:n` },
  ]);
  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
  rows.push(...placeBtn);
  if (base) rows.push([{ text: "🔗 웹에서 보기", url: `${base}/polls?id=${id}` }]);
  return rows;
}

/** 묻기 — 대상자에게 앱 알림 + 텔레그램(날짜별 버튼) */
export async function sendPollRequests(p: any, userIds: string[], creatorName: string, reminder = false) {
  if (userIds.length === 0) return;
  await notify(userIds, {
    type: "poll",
    title: `${reminder ? "⏰ 아직 안 알려 주셨어요 — " : "📅 "}${p.title} 날짜 정하기`,
    body: (p.candidates ?? []).map((c: any) => `· ${candLabel(c)}`).join("\n"),
    link: `/polls?id=${p._id}`,
  }, { skipTelegram: true });
  if (!telegramEnabled()) return;
  const users: any[] = await User.find({ _id: { $in: userIds }, status: "active", telegramChatId: { $nin: ["", null] } }).select("telegramChatId").lean();
  const sent: { userId: string; chatId: string; messageId: number }[] = [];
  await Promise.allSettled(users.map(async (u) => {
    const uid = String(u._id);
    const mid = await sendTelegramWithId(u.telegramChatId, pollText(p, uid, creatorName), { html: true, buttons: pollButtons(p, uid) });
    if (mid) sent.push({ userId: uid, chatId: u.telegramChatId, messageId: mid });
  }));
  if (sent.length) await DatePoll.updateOne({ _id: p._id }, { $push: { tgMessages: { $each: sent } } });
}

/** 보낸 텔레그램 메시지를 지금 상태로 — onlyUser를 주면 그 사람 것만 (응답할 때) */
export async function refreshPollMessages(p: any, onlyUser?: string) {
  if (!telegramEnabled()) return;
  const creator: any = await User.findById(p.createdBy).select("name").lean();
  const msgs = (p.tgMessages ?? []).filter((m: any) => !onlyUser || String(m.userId) === onlyUser);
  await Promise.allSettled(msgs.map((m: any) =>
    editTelegramMessage(m.chatId, m.messageId, pollText(p, String(m.userId), creator?.name ?? ""), { html: true, buttons: pollButtons(p, String(m.userId)) })
  ));
}

/** 응답 기록 — 한 후보 (p는 mongoose 문서)
 *  여러 날짜를 빠르게 눌러도(웹·텔레그램 동시) 서로 덮어쓰지 않게 그 칸만 원자적으로 바꾼다. 끝나면 p를 최신으로 맞춘다. */
export async function setPick(p: any, userId: string, idx: number, v: Pick) {
  const at = new Date();
  const key = `picks.${idx}`;
  // 같은 걸 다시 누르면 지움
  const cleared = await DatePoll.updateOne(
    { _id: p._id, responses: { $elemMatch: { userId, [key]: v } } },
    { $set: { [`responses.$.${key}`]: "", "responses.$.at": at } }
  );
  if (cleared.modifiedCount === 0) {
    const set = await DatePoll.updateOne(
      { _id: p._id, "responses.userId": userId },
      { $set: { [`responses.$.${key}`]: v, "responses.$.at": at } }
    );
    if (set.matchedCount === 0) {
      // 처음 응답 — 일정 있어 미리 '불가'로 채운 값에서 시작
      const first = picksOf(p, userId);
      first[idx] = first[idx] === v ? "" : v; // 일정 있어 미리 불가였던 칸에 불가를 누르면 지움 (예전과 같게)
      const pushed = await DatePoll.updateOne(
        { _id: p._id, "responses.userId": { $ne: userId } },
        { $push: { responses: { userId, picks: first, at } } }
      );
      if (pushed.modifiedCount === 0) { // 그 사이 다른 요청이 먼저 만들었으면 그 칸만
        await DatePoll.updateOne({ _id: p._id, "responses.userId": userId }, { $set: { [`responses.$.${key}`]: v, "responses.$.at": at } });
      }
    }
  }
  await DatePoll.updateOne({ _id: p._id }, { $addToSet: { targets: userId } }); // 대상이 아니던 과원도 응답하면 넣는다
  const fresh: any = await DatePoll.findById(p._id).select("responses targets").lean();
  if (fresh) { p.responses = fresh.responses; p.targets = fresh.targets; }
}

/** 날짜 정하기 — 과 달력에 모임 일정 + 참석 확인 (가능 → 참석, 불가 → 불참으로 미리 채움) */
export async function decidePoll(p: any, idx: number, actor: SessionUser) {
  const c = p.candidates[idx];
  const [start, end] = candRange(c, p.durationMin ?? 120);
  const targets: string[] = (p.targets ?? []).map(String);
  const responses = targets
    .map((t) => ({ t, v: picksOf(p, t)[idx] }))
    .filter((x) => x.v === "y" || x.v === "n" || x.v === "m")
    .map((x) => ({ userId: x.t, status: x.v === "y" ? "yes" : x.v === "n" ? "no" : "maybe", reason: x.v === "n" ? "날짜 정하기에서 불가" : "", at: new Date() }));
  const allDayEnd = c.allDay ? start : end; // 종일 일정은 같은 날 (끝날 포함 규칙)
  const task: any = await Task.create({
    title: p.title, description: [p.note, p.locationUrl && `장소 링크: ${p.locationUrl}`].filter(Boolean).join("\n"), teamIds: [p.teamId], createdBy: actor.id, assignees: [],
    startDate: start, endDate: allDayEnd, allDay: !!c.allDay, location: p.location ?? "",
    rsvp: { on: true, kind: "meeting", targets: Array.from(new Set([...targets, ...(await rsvpTargetIds([String(p.teamId)]))])), deadline: defaultRsvpDeadline(start), responses },
  });
  p.status = "decided";
  p.decidedIdx = idx;
  p.taskId = task._id;
  await p.save();
  // 아직 답 안 한 사람에게 참석 확인 (가능·불가를 이미 고른 사람은 채워져 있음)
  const pending = (task.rsvp.targets ?? []).map(String).filter((id: string) => !responses.some((r) => r.userId === id));
  await sendRsvpRequest(task, pending);
  // 가능·불가를 고른 사람에게는 정해졌다고만
  const told = responses.map((r) => r.userId).filter((id) => id !== actor.id);
  await notify(told, { type: "poll", title: `📅 ${p.title} — ${candLabel(c)}로 정해졌어요`, body: p.location || p.locationUrl ? `📍 ${p.location || "장소"}${p.locationUrl ? ` ${p.locationUrl}` : ""}` : "과 달력에 모임 일정이 생겼어요.", link: `/calendar?task=${task._id}` });
  await refreshPollMessages(p);
  await logActivity({ actorId: actor.id, actorName: actor.name, action: "create", targetTitle: `${p.title} (날짜 정하기 → ${candLabel(c)})` });
  await touchChanged("task");
  await touchChanged("poll");
  return task;
}

/** 응답 마감 아침 — 아직 안 알려 준 사람에게 다시 (매일 아침 크론) */
export async function sendPollReminders(now = new Date()) {
  const k = new Date(now.getTime() + KST);
  const todayStart = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - KST;
  const list: any[] = await DatePoll.find({ status: "open", remindedAt: null, deadline: { $gte: new Date(todayStart), $lt: new Date(todayStart + DAY) } });
  let n = 0;
  for (const p of list) {
    const pending = (p.targets ?? []).map(String).filter((t: string) => !answered(p, t));
    p.remindedAt = now;
    await p.save();
    const creator: any = await User.findById(p.createdBy).select("name").lean();
    await sendPollRequests(p, pending, creator?.name ?? "", true);
    n += pending.length;
  }
  return n;
}

/**
 * 후보 날짜 바꾸기 — 남은 후보의 응답은 그대로 옮기고, 뺀 후보의 응답은 지운다. 새 후보는 빈칸('아직')에서 시작.
 * 일정 있어 자동 '불가'(busy)는 새 후보 목록으로 다시 계산. 문제가 있으면 오류 문구, 아니면 더하고 뺀 개수
 */
export async function replaceCandidates(p: any, raw: unknown): Promise<string | { added: number; removed: number }> {
  if (!Array.isArray(raw)) return "후보 날짜가 올바르지 않아요.";
  const keyOf = (c: { start: Date | string; allDay?: boolean }) => `${+new Date(c.start)}|${c.allDay ? 1 : 0}`;
  const oldIdx = new Map<string, number>((p.candidates ?? []).map((c: any, i: number) => [keyOf(c), i]));
  const cands = raw
    .map((c: any) => ({ start: new Date(c?.start), allDay: !!c?.allDay }))
    .filter((c) => !isNaN(c.start.getTime()))
    // 원래 있던 후보는 그대로 두고, 새로 넣는 후보만 지난 날짜를 막는다
    .filter((c) => oldIdx.has(keyOf(c)) || c.start.getTime() > (c.allDay ? Date.now() - 86_400_000 : Date.now()))
    .sort((a, b) => a.start.getTime() - b.start.getTime())
    .filter((c, i, arr) => i === 0 || c.start.getTime() !== arr[i - 1].start.getTime())
    .slice(0, 10);
  if (cands.length < 2) return "후보 날짜를 2개 이상 남겨 주세요.";
  const map = cands.map((c) => oldIdx.get(keyOf(c)) ?? -1);
  const added = map.filter((i) => i < 0).length;
  const removed = (p.candidates ?? []).length - (map.length - added);
  if (!added && !removed) return { added: 0, removed: 0 };
  p.responses = (p.responses ?? [])
    .map((r: any) => ({ userId: r.userId, at: r.at, picks: map.map((i) => (i >= 0 ? r.picks?.[i] ?? "" : "")) }))
    .filter((r: any) => r.picks.some((x: string) => x)); // 남은 응답이 없으면 다시 '아직'
  p.candidates = cands;
  p.busy = await computeBusy((p.targets ?? []).map(String), cands, p.durationMin ?? 120);
  p.markModified("responses");
  return { added, removed };
}
