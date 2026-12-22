import { Meeting } from "@/models/Meeting";
import { User } from "@/models/User";
import { PersonalEvent } from "@/models/PersonalEvent";
import { Absence } from "@/models/Absence";
import { Task } from "@/models/Task";
import { notify } from "./notify";
import { esc, sendTelegramWithId, editTelegramMessage, telegramEnabled, type TgButton } from "./telegram";
import { isActive, type SessionUser } from "./permissions";
import { weeklyBusyOf } from "./weeklyBusyDb";
import { card } from "./tgCard";

// 면담 — 과장은 부과장·과원을, 부과장은 과원을 만난다.
// 후보 시간을 보내면(텔레그램 버튼·웹) 상대가 고르고, 확정되면 두 사람 '내 캘린더'에 일정이 함께 들어간다.
// 메모는 면담한 사람과 그 과 과장만 본다. 과장은 부과장 → 과원 면담 날짜도 본다.

const KST = 9 * 3600_000;
const DAY = 86_400_000;

const BOARD = ["manager", "deputy", "secretary"]; // 부장단 — 모든 과의 과장·부과장·과원과 면담
const isBoard = (u: SessionUser) => BOARD.includes(u.role);

/** 면담을 잡을 수 있는 사람인가 (과장·부과장, 부장단) */
export function canHostMeetings(u: SessionUser) {
  return isActive(u) && (isBoard(u) || ((u.role === "leader" || u.role === "vice_leader") && !!u.teamId));
}

/** 이 사람이 면담할 사람들 — 과장: 부과장·과원 / 부과장: 과원 (같은 과, 활성) / 부장단: 모든 과의 과장·부과장·과원 */
export async function guestsOf(u: SessionUser): Promise<{ id: string; name: string; role: string; teamId?: string; teamName?: string }[]> {
  if (!canHostMeetings(u)) return [];
  if (isBoard(u)) {
    const us: any[] = await User.find({ status: "active", role: { $in: ["leader", "vice_leader", "member"] }, teamId: { $ne: null } })
      .select("name role teamId").populate("teamId", "name order").lean();
    const rank: Record<string, number> = { leader: 0, vice_leader: 1, member: 2 };
    return us
      .sort((a, b) => (a.teamId?.order ?? 0) - (b.teamId?.order ?? 0) || String(a.teamId?.name).localeCompare(String(b.teamId?.name), "ko") || rank[a.role] - rank[b.role] || a.name.localeCompare(b.name, "ko"))
      .map((x) => ({ id: String(x._id), name: x.name, role: x.role, teamId: x.teamId?._id ? String(x.teamId._id) : undefined, teamName: x.teamId?.name ?? "" }));
  }
  const roles = u.role === "leader" ? ["vice_leader", "member"] : ["member"];
  const us: any[] = await User.find({ teamId: u.teamId, status: "active", role: { $in: roles }, _id: { $ne: u.id } })
    .select("name role").sort({ role: -1, name: 1 }).lean();
  return us.map((x) => ({ id: String(x._id), name: x.name, role: x.role }));
}

/** 이 상대와 면담할 수 있나 */
export function canHostGuest(u: SessionUser, guest: { teamId: any; role: string; _id?: any; id?: string }) {
  if (!canHostMeetings(u)) return false;
  if (String(guest._id ?? guest.id) === u.id) return false;
  if (isBoard(u)) return ["leader", "vice_leader", "member"].includes(guest.role) && !!guest.teamId;
  if (String(guest.teamId) !== String(u.teamId)) return false;
  return u.role === "leader" ? ["vice_leader", "member"].includes(guest.role) : guest.role === "member";
}

/** 면담 일정 보기 — 면담한 사람·받은 사람·그 과 과장·관리자 */
export function canSeeMeeting(u: SessionUser, m: any) {
  if (!isActive(u)) return false;
  if (u.role === "admin") return true;
  if ([String(m.hostId?._id ?? m.hostId), String(m.guestId?._id ?? m.guestId)].includes(u.id)) return true;
  return u.role === "leader" && String(u.teamId) === String(m.teamId);
}
/** 면담 메모 보기 — 면담한 사람·그 과 과장·관리자 (면담받은 사람은 못 봄) */
export function canSeeNote(u: SessionUser, m: any) {
  if (!isActive(u)) return false;
  if (u.role === "admin") return true;
  if (String(m.hostId?._id ?? m.hostId) === u.id) return true;
  // 면담받은 사람은 과장이어도 못 본다 — 부장단이 과장을 면담하면 면담이 그 과 소속이 돼 본인 메모를 보던 문제 (보안 점검 2026-12-15)
  if (String(m.guestId?._id ?? m.guestId) === u.id) return false;
  // 부장단이 과원·부과장을 면담한 메모는 그 과 과장에게 안 보인다 (과장 이야기가 적힐 수 있다) (보안 점검 2026-12-22)
  if (m.byBoard) return false;
  return u.role === "leader" && String(u.teamId) === String(m.teamId);
}
/** 면담 고치기(시간 정하기·취소·메모) — 면담한 사람, 그 과 과장, 관리자 */
export function canManageMeeting(u: SessionUser, m: any) {
  return canSeeNote(u, m);
}

/** 장소 링크 정리 — http(s) 주소만 (없거나 이상하면 빈 값) */
export function cleanPlaceUrl(v: unknown): string {
  if (typeof v !== "string") return "";
  let u = v.trim().slice(0, 500);
  if (!u) return "";
  if (!/^https?:\/\//i.test(u)) u = `https://${u}`; // naver.me/… 처럼 앞을 빼고 붙여 넣은 경우
  try { const x = new URL(u); return x.protocol === "http:" || x.protocol === "https:" ? x.toString() : ""; } catch { return ""; }
}
/** 알림 본문의 장소 줄 */
const placeLine = (m: any) => (m.place || m.placeUrl ? `📍 ${m.place || "장소"}${m.placeUrl ? ` ${m.placeUrl}` : ""}` : "");

// ── 시간 ──
const kst = (d: Date) => new Date(d.getTime() + KST);
export function whenLabel(d: Date | string, durationMin?: number) {
  const k = kst(new Date(d));
  const wd = "일월화수목금토"[k.getUTCDay()];
  const hm = (x: Date) => `${String(x.getUTCHours()).padStart(2, "0")}:${String(x.getUTCMinutes()).padStart(2, "0")}`;
  const base = `${k.getUTCMonth() + 1}/${k.getUTCDate()}(${wd}) ${hm(k)}`;
  return durationMin ? `${base}–${hm(new Date(k.getTime() + durationMin * 60_000))}` : base;
}

/** 두 사람이 [s, e) 동안 바쁜가 — 개인 일정·부재·담당 일정·다른 면담·고정 일정 (세 번째 값 1 = 고정 일정) */
export async function busyRanges(userIds: string[], from: Date, to: Date) {
  const [pes, abs, tasks, mts, weekly] = await Promise.all([
    PersonalEvent.find({ userId: { $in: userIds }, startDate: { $lt: to }, endDate: { $gt: from } }).select("startDate endDate allDay").lean(),
    Absence.find({ userId: { $in: userIds }, startDate: { $lte: to }, endDate: { $gte: new Date(from.getTime() - DAY) } }).select("startDate endDate").lean(),
    Task.find({ assignees: { $in: userIds }, startDate: { $lt: to }, endDate: { $gt: from }, status: { $ne: "done" } }).select("startDate endDate allDay").lean(),
    Meeting.find({ status: "confirmed", $or: [{ hostId: { $in: userIds } }, { guestId: { $in: userIds } }], startAt: { $lt: to }, endAt: { $gt: from } }).select("startAt endAt").lean() as Promise<any[]>,
    weeklyBusyOf(userIds, from, to),
  ]);
  const r: [number, number, 1?][] = [];
  const dayRange = (s: Date, e: Date) => {
    // 종일 일정·부재 — KST 그날 0시 ~ 마지막 날 24시
    const ks = kst(new Date(s)), ke = kst(new Date(e));
    const a = Date.UTC(ks.getUTCFullYear(), ks.getUTCMonth(), ks.getUTCDate()) - KST;
    const b = Date.UTC(ke.getUTCFullYear(), ke.getUTCMonth(), ke.getUTCDate()) - KST + DAY;
    return [a, b] as [number, number];
  };
  for (const p of pes) r.push(p.allDay ? dayRange(p.startDate, p.endDate) : [+new Date(p.startDate), +new Date(p.endDate)]);
  for (const a of abs) r.push(dayRange(a.startDate, a.endDate));
  for (const t of tasks) r.push(t.allDay ? dayRange(t.startDate, t.endDate) : [+new Date(t.startDate), +new Date(t.endDate)]);
  for (const m of mts) r.push([+new Date(m.startAt), +new Date(m.endAt)]);
  for (const list of Array.from(weekly.values())) for (const w of list) r.push([+w.start, +w.end, 1]);
  return r;
}

/**
 * 후보 시간 추천 — 내일부터 2주 안에서 두 사람 모두 비는 시간 (서로 다른 날로 최대 count개)
 * 평일 저녁 19·20시, 주말 오후 14·16시를 먼저 본다
 */
export async function suggestSlots(hostId: string, guestId: string, durationMin = 60, count = 3): Promise<Date[]> {
  const now = new Date();
  const k = kst(now);
  const todayStart = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - KST;
  const from = new Date(todayStart + DAY), to = new Date(todayStart + 15 * DAY);
  const busy = await busyRanges([hostId, guestId], from, to);
  const out: Date[] = [];
  for (let d = 1; d <= 14 && out.length < count; d++) {
    const dayStart = todayStart + d * DAY;
    const wd = new Date(dayStart + KST).getUTCDay();
    const hours = wd === 0 || wd === 6 ? [14, 16] : [19, 20];
    for (const h of hours) {
      const s = dayStart + h * 3600_000, e = s + durationMin * 60_000;
      if (busy.some(([a, b]) => a < e && b > s)) continue;
      out.push(new Date(s));
      break; // 하루에 하나
    }
  }
  return out;
}

// ── 텔레그램 ──
function proposalText(m: any, hostName: string, guestName: string) {
  void guestName;
  // 카드 모양 — 머리(면담) + 누가 + 장소·시간 인용 + 상태 (lib/tgCard.ts)
  return card({
    head: "🗣 면담",
    title: `${esc(hostName)} 님이 면담을 잡으려고 해요`,
    info: [
      m.placeUrl ? `📍 <a href="${esc(m.placeUrl)}">${esc(m.place || "장소 보기")}</a>` : m.place ? `📍 ${esc(m.place)}` : null,
      `⏱ ${m.durationMin}분`,
    ],
    lines: [
      m.status === "confirmed" && m.startAt
        ? `✅ <b>${whenLabel(m.startAt, m.durationMin)}</b>로 정해졌어요. 내 캘린더에 넣어 뒀어요.${
            m.confirmedBy === "host" ? (m.ackAt ? "\n👍 확인했어요." : "\n아래 「👍 확인했어요」를 눌러 주세요.") : ""}`
        : m.status === "cancelled" ? "❌ 면담이 취소됐어요."
        : m.wantsOther ? `🙋 다른 시간을 요청했어요${m.otherNote ? ` — ${esc(m.otherNote)}` : ""}. ${esc(hostName)} 님이 다시 정할 거예요.`
        : "가능한 시간을 눌러 주세요 👇",
    ],
  });
}
function proposalButtons(m: any): TgButton[][] | undefined {
  // 장소 링크 — 지도·카페 페이지 바로 열기
  const placeBtn: TgButton[][] = m.placeUrl ? [[{ text: `📍 ${m.place ? `${m.place} ` : ""}장소 보기`.slice(0, 60), url: m.placeUrl }]] : [];
  const id = String(m._id);
  if (m.status === "confirmed") {
    // 면담 잡은 사람이 시간을 바로 정한 경우 — 상대가 '확인했어요'를 누르면 알림이 간다
    const ack: TgButton[][] = m.confirmedBy === "host" && !m.ackAt ? [[{ text: "👍 확인했어요", data: `mt:${id}:ok` }]] : [];
    const rows = [...ack, ...placeBtn];
    return rows.length ? rows : undefined;
  }
  if (m.status !== "proposed" || m.wantsOther) return undefined;
  const rows: TgButton[][] = (m.slots ?? []).map((s: Date, i: number) => [{ text: `✅ ${whenLabel(s)}`, data: `mt:${id}:${i}` }]);
  rows.push([{ text: "🙋 다른 시간 원해요", data: `mt:${id}:x` }]);
  rows.push(...placeBtn);
  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
  if (base) rows.push([{ text: "🔗 웹에서 보기", url: `${base}/meetings` }]);
  return rows;
}

/** 후보 시간 보내기 — 상대에게 앱 알림 + 텔레그램(버튼) */
export async function sendProposal(m: any, host: { id: string; name: string }) {
  const guest: any = await User.findById(m.guestId).select("name telegramChatId").lean();
  if (!guest) return;
  await notify([String(m.guestId)], {
    type: "meeting",
    title: `🗣 ${host.name} 님이 면담 시간을 물어봐요`,
    body: (m.slots ?? []).map((s: Date) => `· ${whenLabel(s)}`).join("\n") + (placeLine(m) ? `\n${placeLine(m)}` : ""),
    link: "/meetings",
  }, { skipTelegram: true });
  if (!telegramEnabled() || !guest.telegramChatId) return;
  const mid = await sendTelegramWithId(guest.telegramChatId, proposalText(m, host.name, guest.name), { html: true, buttons: proposalButtons(m) });
  if (mid) await Meeting.updateOne({ _id: m._id }, { $push: { tgMessages: { chatId: guest.telegramChatId, messageId: mid } } });
}

/** 보낸 텔레그램 메시지를 지금 상태로 고쳐 쓰기 (확정·취소·다른 시간 요청 뒤) */
export async function refreshProposalMessages(m: any) {
  if (!telegramEnabled() || !(m.tgMessages ?? []).length) return;
  const [host, guest]: any[] = await Promise.all([
    User.findById(m.hostId).select("name").lean(), User.findById(m.guestId).select("name").lean(),
  ]);
  const text = proposalText(m, host?.name ?? "", guest?.name ?? "");
  await Promise.allSettled((m.tgMessages ?? []).map((t: any) => editTelegramMessage(t.chatId, t.messageId, text, { html: true, buttons: proposalButtons(m) })));
}

// ── 확정·취소 ──
/** 내 캘린더 일정 다시 만들기 (확정 시각 기준) */
async function syncPersonalEvents(m: any) {
  if (m.personalEventIds?.length) await PersonalEvent.deleteMany({ _id: { $in: m.personalEventIds } });
  m.personalEventIds = [];
  if (m.status !== "confirmed" && m.status !== "done") return;
  if (!m.startAt) return;
  const [host, guest]: any[] = await Promise.all([
    User.findById(m.hostId).select("name").lean(), User.findById(m.guestId).select("name").lean(),
  ]);
  const created = await PersonalEvent.insertMany([
    { userId: m.hostId, title: `🗣 면담 — ${guest?.name ?? ""}`, location: m.place ?? "", memo: [m.placeUrl && `장소 링크: ${m.placeUrl}`, "면담 화면에서 관리해요"].filter(Boolean).join("\n"), startDate: m.startAt, endDate: m.endAt, allDay: false, meetingId: m._id },
    { userId: m.guestId, title: `🗣 면담 — ${host?.name ?? ""}`, location: m.place ?? "", memo: [m.placeUrl && `장소 링크: ${m.placeUrl}`, "면담 일정 (시간 변경은 면담을 잡은 분께)"].filter(Boolean).join("\n"), startDate: m.startAt, endDate: m.endAt, allDay: false, meetingId: m._id },
  ]);
  m.personalEventIds = created.map((e: any) => e._id);
}

/** 면담받는 사람이 후보를 고를 때 막을 이유 — 지난 시간, 두 사람 중 누구든 그 시간에 정해진 다른 면담이 있음. 없으면 null */
export async function pickProblem(m: any, start: Date): Promise<string | null> {
  if (start.getTime() <= Date.now()) return "이미 지난 시간이에요. 다른 후보를 골라 주세요.";
  const end = new Date(start.getTime() + (m.durationMin ?? 60) * 60_000);
  const people = [m.hostId, m.guestId].filter(Boolean);
  const other: any = await Meeting.findOne({
    _id: { $ne: m._id }, status: "confirmed", startAt: { $lt: end }, endAt: { $gt: start },
    $or: [{ hostId: { $in: people } }, { guestId: { $in: people } }],
  }).select("startAt endAt durationMin").lean();
  return other ? `그 시간엔 이미 다른 면담(${whenLabel(other.startAt, other.durationMin)})이 있어요. 다른 후보를 골라 주세요.` : null;
}

/** 시각 확정 — 두 사람 내 캘린더에 넣고 알림 (m은 mongoose 문서) */
export async function confirmMeeting(m: any, start: Date, actor: SessionUser) {
  const byGuest = String(m.guestId) === actor.id;
  m.status = "confirmed";
  m.startAt = start;
  m.dayCheckAt = null; m.dayOkAt = null; m.dayChangeAt = null; // 시간이 바뀌면 당일 확인도 처음부터
  m.endAt = new Date(start.getTime() + (m.durationMin ?? 60) * 60_000);
  m.wantsOther = false;
  m.remindedDayAt = null;
  m.remindedHourAt = null;
  // 상대가 직접 골랐으면 확인한 것, 면담 잡은 사람이 정했으면 상대의 '확인했어요'를 기다린다
  m.confirmedBy = byGuest ? "guest" : "host";
  m.confirmedAt = new Date();
  m.ackAt = byGuest ? new Date() : null;
  if (!byGuest) m.seenAt = null; // 새로 정한 시간 — 상대가 다시 봐야 '👀 봤음'
  await syncPersonalEvents(m);
  await m.save();
  const title = `🗣 면담 시간이 정해졌어요 — ${whenLabel(m.startAt, m.durationMin)}`;
  const body = `${placeLine(m) ? `${placeLine(m)}\n` : ""}내 캘린더에 넣어 뒀어요.`;
  if (byGuest) {
    // 상대가 골랐다 → 면담 잡은 사람에게 알림
    await notify([String(m.hostId)], { type: "meeting", title: `✅ 면담 시간을 골랐어요 — ${whenLabel(m.startAt, m.durationMin)}`, body, link: "/meetings" });
  } else {
    // 면담 잡은 사람이 정했다 → 상대에게 앱 알림 + 텔레그램 '👍 확인했어요' 버튼
    await notify([String(m.guestId)], { type: "meeting", title, body: `${body}\n면담 화면이나 텔레그램에서 '확인했어요'를 눌러 주세요.`, link: "/meetings" }, { skipTelegram: true });
    if (!(m.tgMessages ?? []).length && telegramEnabled()) {
      const [host, guest]: any[] = await Promise.all([
        User.findById(m.hostId).select("name").lean(), User.findById(m.guestId).select("name telegramChatId").lean(),
      ]);
      if (guest?.telegramChatId) {
        const mid = await sendTelegramWithId(guest.telegramChatId, proposalText(m, host?.name ?? "", guest.name), { html: true, buttons: proposalButtons(m) });
        if (mid) await Meeting.updateOne({ _id: m._id }, { $push: { tgMessages: { chatId: guest.telegramChatId, messageId: mid } } });
        return;
      }
    }
  }
  await refreshProposalMessages(m);
}

/** 상대가 '👍 확인했어요' — 면담 잡은 사람에게 알림 */
export async function ackMeeting(m: any, actor: SessionUser) {
  if (m.ackAt) return false;
  m.ackAt = new Date();
  await m.save();
  await notify([String(m.hostId)], {
    type: "meeting",
    title: `👍 ${actor.name ?? ""} 님이 면담 일정을 확인했어요`,
    body: m.startAt ? `${whenLabel(m.startAt, m.durationMin)}${placeLine(m) ? ` · ${placeLine(m)}` : ""}` : "",
    link: "/meetings",
  });
  await refreshProposalMessages(m);
  return true;
}

/** 취소 — 내 캘린더 일정도 지운다 */
export async function cancelMeeting(m: any, actor: SessionUser) {
  m.status = "cancelled";
  await syncPersonalEvents(m);
  await m.save();
  const others = [String(m.hostId), String(m.guestId)].filter((id) => id !== actor.id);
  await notify(others, { type: "meeting", title: "🗣 면담이 취소됐어요", body: m.startAt ? whenLabel(m.startAt) : "", link: "/meetings" });
  await refreshProposalMessages(m);
}

/**
 * 면담 알림 — 30분마다 크론에서
 *  · 전날 (전날 18시 이후 실행분에서, 내일 면담) → 두 사람에게
 *  · 1시간 전 (시작 90분 안으로 들어온 면담) → 두 사람에게
 */
export async function sendMeetingReminders(now = new Date()) {
  const k = kst(now);
  const todayStart = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - KST;
  let sent = 0;
  // 전날 — 저녁에 한 번
  if (k.getUTCHours() >= 18) {
    const list: any[] = await Meeting.find({
      status: "confirmed", remindedDayAt: null,
      startAt: { $gte: new Date(todayStart + DAY), $lt: new Date(todayStart + 2 * DAY) },
    }).populate("hostId", "name").populate("guestId", "name").lean();
    for (const m of list) {
      const claim = await Meeting.updateOne({ _id: m._id, remindedDayAt: null }, { $set: { remindedDayAt: now } });
      if (claim.modifiedCount === 0) continue;
      for (const [me, other] of [[m.hostId, m.guestId], [m.guestId, m.hostId]]) {
        if (!me?._id) continue; // 지워진 계정
        await notify([String(me._id)], { type: "meeting", title: `🗣 내일 면담 — ${other?.name ?? ""}`, body: `${whenLabel(m.startAt, m.durationMin)}${placeLine(m) ? ` · ${placeLine(m)}` : ""}`, link: "/meetings" });
        sent++;
      }
    }
  }
  // 당일 아침 (8시 이후 첫 실행) — 면담받는 사람에게 "오늘 일정 변동 없나요?" 버튼. 누르면 면담하는 사람에게 알린다
  if (k.getUTCHours() >= 8) {
    const today: any[] = await Meeting.find({
      status: "confirmed", dayCheckAt: null,
      startAt: { $gt: now, $lt: new Date(todayStart + DAY) },
      $or: [{ confirmedAt: { $lt: new Date(todayStart) } }, { confirmedAt: null }], // 오늘 잡은 면담은 묻지 않는다
    }).populate("hostId", "name").populate("guestId", "name telegramChatId").lean();
    for (const m of today) {
      const claim = await Meeting.updateOne({ _id: m._id, dayCheckAt: null }, { $set: { dayCheckAt: now } });
      if (claim.modifiedCount === 0 || !m.guestId?._id) continue; // 면담받는 사람 계정이 지워졌으면 건너뜀
      const when = `${whenLabel(m.startAt, m.durationMin)}${placeLine(m) ? ` · ${placeLine(m)}` : ""}`;
      // 버튼에 면담 시각(분)을 넣어 둔다 — 나중에 시간이 바뀌면 예전 버튼은 받지 않는다
      const stamp = Math.floor(new Date(m.startAt).getTime() / 60_000);
      const buttons: TgButton[][] = [[{ text: "✅ 변동 없어요", data: `mt:${String(m._id)}:day:${stamp}` }, { text: "🔁 바꿔야 해요", data: `mt:${String(m._id)}:chg:${stamp}` }]];
      await notify([String(m.guestId._id)], { type: "meeting", title: `🗣 오늘 면담 — ${m.hostId?.name ?? ""}`, body: `${when}\n일정 변동이 없는지 확인해 주세요.`, link: "/meetings" }, { skipTelegram: true });
      if (telegramEnabled() && m.guestId?.telegramChatId) {
        await sendTelegramWithId(m.guestId.telegramChatId, card({
          head: "🗣 오늘 면담 — 일정 확인",
          title: esc(`${m.hostId?.name ?? ""} 님과 면담`),
          info: [`🗓 ${esc(when)}`],
          lines: ["오늘 일정 그대로 괜찮은지 알려 주세요. 누르면 면담하는 분께 바로 알려 드려요."],
        }), { html: true, buttons });
      }
      sent++;
    }
  }
  // 1시간 전
  const soon: any[] = await Meeting.find({
    status: "confirmed", remindedHourAt: null,
    startAt: { $gt: now, $lte: new Date(now.getTime() + 90 * 60_000) },
  }).populate("hostId", "name").populate("guestId", "name").lean();
  for (const m of soon) {
    const claim = await Meeting.updateOne({ _id: m._id, remindedHourAt: null }, { $set: { remindedHourAt: now } });
    if (claim.modifiedCount === 0) continue;
    for (const [me, other] of [[m.hostId, m.guestId], [m.guestId, m.hostId]]) {
      if (!me?._id) continue; // 지워진 계정
      await notify([String(me._id)], { type: "meeting", title: `🗣 곧 면담 — ${other?.name ?? ""}`, body: `${whenLabel(m.startAt, m.durationMin)}${placeLine(m) ? ` · ${placeLine(m)}` : ""}`, link: "/meetings" });
      sent++;
    }
  }
  return sent;
}

/** 장소·시간 길이 바뀌면 내 캘린더도 */
export async function resyncMeeting(m: any) {
  if (m.startAt) m.endAt = new Date(new Date(m.startAt).getTime() + (m.durationMin ?? 60) * 60_000);
  await syncPersonalEvents(m);
  await m.save();
}

/** 당일 확인 — 면담받는 사람이 "변동 없어요"(ok) / "바꿔야 해요"(change)를 누름 → 면담하는 사람에게 알림 */
export async function dayCheckMeeting(m: any, actor: SessionUser, ok: boolean) {
  const first = ok ? !m.dayOkAt : !m.dayChangeAt;
  if (ok) { m.dayOkAt = new Date(); m.dayChangeAt = null; } else { m.dayChangeAt = new Date(); m.dayOkAt = null; }
  await m.save();
  if (!first) return false;
  const when = m.startAt ? `${whenLabel(m.startAt, m.durationMin)}${placeLine(m) ? ` · ${placeLine(m)}` : ""}` : "";
  await notify([String(m.hostId)], ok
    ? { type: "meeting", title: `✅ ${actor.name ?? ""} 님이 오늘 면담 일정 변동 없다고 확인했어요`, body: when, link: "/meetings" }
    : { type: "meeting", title: `🔁 ${actor.name ?? ""} 님이 오늘 면담 일정을 바꿔야 한대요`, body: `${when}\n연락해서 시간을 다시 정해 주세요 (면담 화면에서 다른 후보 보내기).`, link: "/meetings" });
  return true;
}
