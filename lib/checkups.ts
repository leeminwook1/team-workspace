import { Types } from "mongoose";
import { connectDB } from "./mongodb";
import { Checkup } from "@/models/Checkup";
import { CheckupTemplate } from "@/models/CheckupTemplate";
import { User } from "@/models/User";
import { PersonalEvent } from "@/models/PersonalEvent";
import "@/models/Team";
import { notify } from "./notify";
import { ROLE_LABEL, type Role, type SessionUser } from "./permissions";

// 점검 — 부장단이 1:1로 만나 점검 (매주 반복 · 점검 항목 체크 · 못 끝낸 ⚠ 항목은 다음 점검으로).
// 면담(lib/meetings.ts, 과장 → 과원)과는 따로 둔다.
//
// 누가 누구를 점검하나 — 사용자가 정한 그대로만:
//   부장 → 총교관·서무·과장 / 총교관 → 과장 (관리자는 시험용으로 모두)
// 누가 보나 (canSeeCheckup·canSeeNote 한 곳에서):
//   점검 항목·결과(✅/⚠·한 줄 메모) = 점검한 사람·받은 사람·관리자 — 받은 사람이 ⚠ 항목을 챙길 수 있게
//   비공개 메모 = 점검한 사람·관리자만

export const CHECKUP_PAIRS: Partial<Record<Role, Role[]>> = {
  manager: ["deputy", "secretary", "leader"],
  deputy: ["leader"],
  admin: ["manager", "deputy", "secretary", "leader"],
};
const KST = 9 * 3600_000;
const DAY = 86_400_000;
const oid = (v: any) => new Types.ObjectId(String(v));
const idOf = (v: any) => String(v?._id ?? v ?? "");

export function canHostCheckups(u: Pick<SessionUser, "role" | "status">) {
  return u.status === "active" && !!CHECKUP_PAIRS[u.role]?.length;
}
export function canHostGuest(u: SessionUser, guest: { _id?: any; id?: string; role: string; status?: string }) {
  if (!canHostCheckups(u) || idOf(guest._id ?? guest.id) === u.id) return false;
  if (guest.status && guest.status !== "active") return false;
  return (CHECKUP_PAIRS[u.role] ?? []).includes(guest.role as Role);
}
/** 점검 항목·결과를 보는 사람 — 점검한 사람·받은 사람·관리자 */
export function canSeeCheckup(u: SessionUser, c: any) {
  return u.role === "admin" || [idOf(c.hostId), idOf(c.guestId)].includes(u.id);
}
/** 비공개 메모 — 점검한 사람·관리자만 */
export function canSeeNote(u: SessionUser, c: any) {
  return u.role === "admin" || idOf(c.hostId) === u.id;
}
/** 고치기(항목 체크·시간·취소) — 점검한 사람·관리자 */
export function canManageCheckup(u: SessionUser, c: any) {
  return u.role === "admin" || idOf(c.hostId) === u.id;
}
/** 메뉴 — 점검하는 사람 + 점검받을 수 있는 사람(총교관·서무·과장) */
export function usesCheckups(u: Pick<SessionUser, "role" | "status">) {
  return canHostCheckups(u) || ["deputy", "secretary", "leader"].includes(u.role);
}

/** 이 사람이 점검할 수 있는 사람들 (직급·과 순) */
export async function guestsOf(u: SessionUser) {
  const roles = CHECKUP_PAIRS[u.role] ?? [];
  if (!canHostCheckups(u)) return [];
  const us: any[] = await User.find({ status: "active", role: { $in: roles }, _id: { $ne: u.id } })
    .select("name role teamId").populate("teamId", "name order").lean();
  const rank = (r: string) => roles.indexOf(r as Role);
  return us
    .sort((a, b) => rank(a.role) - rank(b.role) || (a.teamId?.order ?? 0) - (b.teamId?.order ?? 0) || a.name.localeCompare(b.name, "ko"))
    .map((x) => ({
      id: String(x._id), name: x.name, role: x.role, roleName: ROLE_LABEL[x.role as Role] ?? x.role,
      teamName: x.role === "leader" ? x.teamId?.name ?? "" : "",
      deptId: x.teamId?._id ? String(x.teamId._id) : "", deptName: x.teamId?.name ?? "",
    }));
}

/** 내 양식 전체 — 공통 항목 + 과별 더하는 항목 { 과 id: 항목[] } */
export async function templateFull(hostId: string): Promise<{ items: string[]; byTeam: Record<string, string[]> }> {
  const t: any = await CheckupTemplate.findOne({ hostId: oid(hostId) }).lean();
  const byTeam: Record<string, string[]> = {};
  for (const x of t?.byTeam ?? []) if (x?.teamId && (x.items ?? []).length) byTeam[String(x.teamId)] = x.items;
  return { items: (t?.items ?? []) as string[], byTeam };
}
/** 새 점검에 채울 항목 — 공통 + 받는 사람 과의 항목 (겹치면 한 번) */
export async function templateOf(hostId: string, teamId?: any): Promise<string[]> {
  const t = await templateFull(hostId);
  const extra = teamId ? t.byTeam[idOf(teamId)] ?? [] : [];
  return Array.from(new Set([...t.items, ...extra]));
}
export function cleanItems(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return Array.from(new Set(v.map((x) => String(x ?? "").trim().slice(0, 100)).filter(Boolean))).slice(0, 30);
}

const pad = (n: number) => String(n).padStart(2, "0");
export function whenLabel(start: Date | string, durationMin?: number) {
  const k = new Date(new Date(start).getTime() + KST);
  const base = `${k.getUTCMonth() + 1}/${k.getUTCDate()}(${"일월화수목금토"[k.getUTCDay()]}) ${pad(k.getUTCHours())}:${pad(k.getUTCMinutes())}`;
  if (!durationMin) return base;
  const e = new Date(k.getTime() + durationMin * 60_000);
  return `${base}–${pad(e.getUTCHours())}:${pad(e.getUTCMinutes())}`;
}
/** "2026-12-20" + "19:00" (KST) → Date */
export function kstDate(date: string, time: string): Date | null {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date), t = /^(\d{2}):(\d{2})$/.exec(time);
  if (!d || !t) return null;
  const v = new Date(Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]) - KST);
  return isNaN(v.getTime()) ? null : v;
}

/** 두 사람 내 캘린더 일정 다시 만들기 (예정·완료만) */
export async function syncPersonalEvents(c: any) {
  if (c.personalEventIds?.length) await PersonalEvent.deleteMany({ _id: { $in: c.personalEventIds } });
  c.personalEventIds = [];
  if (c.status === "cancelled") return;
  const [host, guest]: any[] = await Promise.all([
    User.findById(c.hostId).select("name").lean(), User.findById(c.guestId).select("name").lean(),
  ]);
  const created = await PersonalEvent.insertMany([
    { userId: c.hostId, title: `📋 점검 — ${guest?.name ?? ""}`, location: c.place ?? "", memo: "점검 화면에서 관리해요", startDate: c.startAt, endDate: c.endAt, allDay: false, checkupId: c._id },
    { userId: c.guestId, title: `📋 점검 — ${host?.name ?? ""}`, location: c.place ?? "", memo: "점검 항목은 점검 화면에서 봐요", startDate: c.startAt, endDate: c.endAt, allDay: false, checkupId: c._id },
  ]);
  c.personalEventIds = created.map((e: any) => e._id);
}

/** 이 두 사람의 지난 점검에서 아직 ⚠인 항목 (가장 최근 완료 점검 기준) */
async function openIssues(hostId: any, guestId: any, before?: Date) {
  const last: any = await Checkup.findOne({
    hostId: oid(hostId), guestId: oid(guestId), status: "done", ...(before ? { startAt: { $lt: before } } : {}),
  }).sort({ startAt: -1 }).select("items").lean();
  return (last?.items ?? []).filter((i: any) => i.state === "issue");
}
/** 새 점검 항목 — 내 점검 항목 + 지난번 ⚠ 항목(메모 그대로, 상태는 다시 확인) */
function buildItems(template: string[], issues: any[]) {
  const out: any[] = issues.map((i) => ({ text: i.text, state: "", memo: i.memo ? `지난번: ${String(i.memo).replace(/^(지난번: )+/, "")}`.slice(0, 300) : "", carried: true }));
  for (const t of template) if (!out.some((x) => x.text === t)) out.push({ text: t, state: "", memo: "", carried: false });
  return out;
}

/** 점검 잡기 — weeks회(매주 같은 시간). 받은 사람에게 알림 한 번 */
export async function createCheckups(host: SessionUser, guestId: string, start: Date, durationMin: number, place: string, weeks: number) {
  await connectDB();
  const guest: any = await User.findById(guestId).select("name role status teamId").lean();
  if (!guest || !canHostGuest(host, guest)) return { error: "점검할 수 없는 사람이에요.", status: 403 as const };
  if (start.getTime() < Date.now() - 60 * 60_000) return { error: "이미 지난 시간이에요.", status: 400 as const };
  const n = Math.min(26, Math.max(1, Math.floor(weeks || 1)));
  const template = await templateOf(host.id, guest.teamId);
  const issues = await openIssues(host.id, guestId);
  const seriesId = n > 1 ? new Types.ObjectId() : null;
  const made: any[] = [];
  for (let i = 0; i < n; i++) {
    const s = new Date(start.getTime() + i * 7 * DAY);
    const c = new Checkup({
      hostId: host.id, guestId, startAt: s, endAt: new Date(s.getTime() + durationMin * 60_000), durationMin, place, seriesId,
      items: buildItems(template, i === 0 ? issues : []), // 지난 ⚠ 항목은 첫 회차에만
    });
    await syncPersonalEvents(c);
    await c.save();
    made.push(c);
  }
  await notify([guestId], {
    type: "checkup",
    title: `📋 ${host.name} 님이 점검을 잡았어요`,
    body: [
      n > 1 ? `🔁 매주 ${"일월화수목금토"[new Date(start.getTime() + KST).getUTCDay()]}요일 ${whenLabel(start, durationMin).split(" ")[1]} · ${n}회 (${whenLabel(start).split("(")[0]}부터)` : `🗓 ${whenLabel(start, durationMin)}`,
      place ? `📍 ${place}` : "",
      made[0].items.length ? `점검 항목 ${made[0].items.length}개 — 미리 봐 두세요` : "",
    ].filter(Boolean).join("\n"),
    link: "/checkups",
  });
  return { ids: made.map((c) => String(c._id)) };
}

/** 완료하면 — ⚠ 항목을 다음 예정 점검(같은 두 사람)으로 넘긴다. 다음 점검이 없으면 false */
export async function carryOver(c: any): Promise<boolean> {
  const issues = (c.items ?? []).filter((i: any) => i.state === "issue");
  const next: any = await Checkup.findOne({ hostId: c.hostId, guestId: c.guestId, status: "scheduled", startAt: { $gt: c.startAt } }).sort({ startAt: 1 });
  if (!next) return false;
  if (issues.length === 0) return true;
  const rest = (next.items ?? []).filter((x: any) => !issues.some((i: any) => i.text === x.text));
  next.items = [...buildItems([], issues), ...rest];
  await next.save();
  return true;
}

/** 다음 점검 시각 — 한 주 뒤 같은 요일·시간. 늦게 결과를 적어 그 날짜가 이미 지났으면 앞으로 올 같은 요일·시간 */
export function nextWeekStart(startAt: Date | string, now = Date.now()) {
  let t = new Date(startAt).getTime() + 7 * DAY;
  while (t < now) t += 7 * DAY;
  return new Date(t);
}

/** 다음 주 같은 시간으로 한 번 더 — 내 점검 항목 + 이번 ⚠ 항목 */
export async function nextWeek(c: any, actor: SessionUser) {
  const start = nextWeekStart(c.startAt);
  const exists = await Checkup.findOne({ hostId: c.hostId, guestId: c.guestId, status: "scheduled", startAt: { $gte: new Date(start.getTime() - DAY), $lt: new Date(start.getTime() + DAY) } }).select("_id").lean();
  if (exists) return { error: "다음 주에 이미 잡힌 점검이 있어요.", status: 409 as const };
  const g: any = await User.findById(c.guestId).select("teamId").lean();
  const template = await templateOf(idOf(c.hostId), g?.teamId);
  const n = new Checkup({
    hostId: c.hostId, guestId: c.guestId, startAt: start, endAt: new Date(start.getTime() + c.durationMin * 60_000),
    durationMin: c.durationMin, place: c.place, seriesId: c.seriesId,
    items: buildItems(template, (c.items ?? []).filter((i: any) => i.state === "issue")),
  });
  await syncPersonalEvents(n);
  await n.save();
  await notify([idOf(c.guestId)], { type: "checkup", title: `📋 다음 점검 — ${actor.name}`, body: `🗓 ${whenLabel(start, c.durationMin)}${c.place ? `\n📍 ${c.place}` : ""}`, link: "/checkups" });
  return { id: String(n._id) };
}

type CkTodo = { id: string; title: string; dueDate: Date | null; status: string };
export function serializeCheckup(c: any, u: SessionUser, todos: CkTodo[] = []) {
  const person = (p: any) => ({
    id: idOf(p), name: p?.name ?? "(탈퇴)", role: p?.role ?? "", roleName: ROLE_LABEL[p?.role as Role] ?? "",
    teamName: p?.role === "leader" ? p?.teamId?.name ?? "" : "",
    deptId: p?.teamId?._id ? String(p.teamId._id) : "", deptName: p?.teamId?.name ?? "",
  });
  return {
    id: String(c._id), host: person(c.hostId), guest: person(c.guestId), status: c.status,
    startAt: c.startAt, endAt: c.endAt, durationMin: c.durationMin, place: c.place ?? "", seriesId: c.seriesId ? String(c.seriesId) : null,
    items: (c.items ?? []).map((i: any) => ({ text: i.text, state: i.state ?? "", memo: i.memo ?? "", carried: !!i.carried })),
    note: canSeeNote(u, c) ? c.note ?? "" : null,
    feedback: c.feedback ?? "", todos,
    doneAt: c.doneAt, canManage: canManageCheckup(u, c), isGuest: idOf(c.guestId) === u.id,
  };
}

/** 알림 — 전날 저녁(받은 사람에게 항목과 함께) · 1시간 전(두 사람). 30분마다 크론 */
export async function sendCheckupReminders(now = new Date()) {
  await connectDB();
  let sent = 0;
  const soon: any[] = await Checkup.find({ status: "scheduled", remindedHourAt: null, startAt: { $gt: now, $lte: new Date(now.getTime() + 90 * 60_000) } })
    .populate("hostId", "name").populate("guestId", "name").lean();
  for (const c of soon) {
    const claim = await Checkup.updateOne({ _id: c._id, remindedHourAt: null }, { $set: { remindedHourAt: now } });
    if (claim.modifiedCount === 0) continue;
    const issues = (c.items ?? []).filter((i: any) => i.carried).length;
    for (const [me, other, guestSide] of [[c.hostId, c.guestId, false], [c.guestId, c.hostId, true]] as const) {
      if (!me?._id) continue;
      await notify([String(me._id)], {
        type: "checkup",
        title: `📋 곧 점검 — ${other?.name ?? ""}`,
        body: [
          `🗓 ${whenLabel(c.startAt, c.durationMin)}${c.place ? ` · 📍 ${c.place}` : ""}`,
          (c.items ?? []).length ? `점검 항목 ${(c.items ?? []).length}개${issues ? ` · 지난번 ⚠ ${issues}개` : ""}${guestSide ? " — 미리 봐 두세요" : ""}` : "",
        ].filter(Boolean).join("\n"),
        link: "/checkups",
      });
      sent++;
    }
  }
  return sent;
}
