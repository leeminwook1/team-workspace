import { Types } from "mongoose";
import { agendaLines } from "./meeting";
import { User } from "@/models/User";
import { Task } from "@/models/Task";
import { notify } from "./notify";
import { card } from "./tgCard";
import { getDepts } from "./dept";
import { esc, editTelegramMessage, sendTelegramWithId, telegramEnabled, type TgButton } from "./telegram";

// 모임 참석 확인 — 대상은 그 일정 과의 과원 전체(과장·부과장·과원). 응답: 참석·불참·미정.
// 텔레그램은 [참석][불참][미정] 버튼으로 바로 응답하고, 다시 눌러 바꿀 수 있다.

export type RsvpStatus = "yes" | "no" | "maybe";
export const RSVP_STATUSES: RsvpStatus[] = ["yes", "no", "maybe"];
export const RSVP_LABEL: Record<RsvpStatus, string> = { yes: "참석", no: "불참", maybe: "미정" };
// 촬영 가능 여부 (kind = shoot) — 담당자 없이 올린 촬영에 과원들이 가능·불가를 알려주고, 과장이 가능한 사람 중에서 담당자를 고른다
export type RsvpKind = "meeting" | "shoot";
export const KIND_LABEL: Record<RsvpKind, Record<RsvpStatus, string>> = {
  meeting: RSVP_LABEL,
  shoot: { yes: "가능", no: "불가", maybe: "미정" },
};
export const kindOf = (t: any): RsvpKind => (t?.rsvp?.kind === "shoot" ? "shoot" : "meeting");
const ASK: Record<RsvpKind, { emoji: string; ask: string; again: string }> = {
  meeting: { emoji: "🙋", ask: "참석 여부를 알려주세요", again: "아직 참석 여부를 안 알려주셨어요" },
  shoot: { emoji: "📸", ask: "촬영 가능한지 알려주세요", again: "아직 촬영 가능 여부를 안 알려주셨어요" },
};
export const RSVP_EMOJI: Record<RsvpStatus, string> = { yes: "✅", no: "❌", maybe: "🤔" };
const CODE: Record<string, RsvpStatus> = { y: "yes", n: "no", m: "maybe" };

/** 분류 이름에 "모임"이 들어가면 참석 확인 자동 켜기 */
export function isMeetingCategory(name?: string | null) {
  return !!name && name.includes("모임");
}

/** 참석 확인 대상 = 그 일정 과의 활성 과원 전체 (부장단·시스템 관리자 제외) */
export async function rsvpTargetIds(teamIds: string[]): Promise<string[]> {
  if (teamIds.length === 0) return [];
  const us: any[] = await User.find({ status: "active", teamId: { $in: teamIds }, role: { $in: ["leader", "vice_leader", "member"] } }).select("_id").lean();
  return us.map((u) => String(u._id));
}

// ── 과별로 따로 묻기 (split) ──
// 공동 촬영의 촬영 가능 여부는 과마다 따로 묻는다 — 올린 과에 먼저 묻고, 협력 과는 그 과 과장이 [우리 과에 묻기]
// 대상자 소속은 rsvp.teamOf { userId: teamId }, 물어본 과 askedTeams, 마감한 과 closedTeams.

/** 대상자 + 소속 과 */
export async function rsvpTargetsWithTeam(teamIds: string[]): Promise<{ id: string; teamId: string }[]> {
  if (teamIds.length === 0) return [];
  const us: any[] = await User.find({ status: "active", teamId: { $in: teamIds }, role: { $in: ["leader", "vice_leader", "member"] } }).select("_id teamId").lean();
  return us.map((u) => ({ id: String(u._id), teamId: String(u.teamId) }));
}
export /** 부장단·과장 모임 참석 대상 — 부장단 사람 + 고른 과의 과장(heads) / 과장·부과장(leads). 과별로 모아 보게 소속 과와 함께 */
async function headsTargets(audience: "heads" | "leads", teams: string[], boardTeam: string): Promise<{ id: string; teamId: string }[]> {
  const us: any[] = await User.find({
    status: "active",
    $or: [
      { role: { $in: ["manager", "deputy", "secretary"] } },
      { role: audience === "heads" ? "leader" : { $in: ["leader", "vice_leader"] }, teamId: { $in: teams } },
    ],
  }).select("_id teamId").lean();
  return us.map((u) => ({ id: String(u._id), teamId: u.teamId ? String(u.teamId) : boardTeam }));
}

/** 이 사람의 소속 과 (과별 묻기에서) */
export const teamOfUser = (rsvp: any, userId: string): string | null => (rsvp?.teamOf ? rsvp.teamOf[userId] ?? null : null);
/** 이 과에 지금 묻는 중인가 */
export function teamOpen(rsvp: any, teamId: string | null) {
  if (!rsvp?.split) return !!rsvp?.on;
  if (!teamId) return false;
  const has = (arr: any[] | undefined) => (arr ?? []).some((x: any) => String(x) === teamId);
  return has(rsvp.askedTeams) && !has(rsvp.closedTeams);
}
/** 이 사람이 지금 응답할 수 있나 (과별 묻기면 그 과가 열려 있어야) */
export const openFor = (rsvp: any, userId: string) => (rsvp?.split ? teamOpen(rsvp, teamOfUser(rsvp, userId)) : !!rsvp?.on);
/** 과별 묻기 — 한 과 몫만 남긴 rsvp (현황·명단·메시지용). teamId가 없으면 그대로 */
export function scopeRsvp(rsvp: any, teamId: string | null) {
  if (!rsvp?.split || !teamId) return rsvp;
  const mine = (uid: any) => teamOfUser(rsvp, String(uid)) === teamId;
  return {
    ...(typeof rsvp.toObject === "function" ? rsvp.toObject() : rsvp),
    on: teamOpen(rsvp, teamId),
    targets: (rsvp.targets ?? []).filter(mine),
    responses: (rsvp.responses ?? []).filter((r: any) => mine(r.userId)),
  };
}
/** 전체 on = 열린 과가 하나라도 있으면 (과별 묻기) */
export function syncSplitOn(task: any) {
  if (!task.rsvp?.split) return;
  task.rsvp.on = (task.rsvp.askedTeams ?? []).some((t: any) => teamOpen(task.rsvp, String(t)));
}

/** 응답 마감 기본값 — 모임 전날 (KST 23:59) */
export function defaultRsvpDeadline(start: Date) {
  const KST = 9 * 3600_000;
  const k = new Date(new Date(start).getTime() + KST);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() - 1, 23, 59) - KST);
}

export function rsvpButtons(taskId: string, kind: RsvpKind = "meeting"): TgButton[][] {
  const L = KIND_LABEL[kind];
  return [[
    { text: `✅ ${L.yes}`, data: `rsvp:${taskId}:y` },
    { text: `❌ ${L.no}`, data: `rsvp:${taskId}:n` },
    { text: `🤔 ${L.maybe}`, data: `rsvp:${taskId}:m` },
  ]];
}
export function parseRsvpCode(c: string | undefined): RsvpStatus | null {
  return (c && CODE[c]) || null;
}

const KST = 9 * 3600_000;
function whenText(t: any) {
  const k = new Date(new Date(t.startDate).getTime() + KST);
  const wd = ["일", "월", "화", "수", "목", "금", "토"][k.getUTCDay()];
  const date = `${k.getUTCMonth() + 1}/${k.getUTCDate()}(${wd})`;
  return t.allDay ? date : `${date} ${String(k.getUTCHours()).padStart(2, "0")}:${String(k.getUTCMinutes()).padStart(2, "0")}`;
}

/** 텔레그램 메시지 본문 — 모임 정보 + 응답 인원수 + 받는 사람의 내 응답 */
export function rsvpMessageText(t0: any, forUserId: string, opts?: { reminder?: boolean; teamName?: string }) {
  // 과별 묻기 — 받는 사람 과 몫만 (현황·마감)
  // (등록 직후엔 mongoose 문서라 펼치면 제목 등이 빠진다 — 일반 객체로 바꿔서 펼친다)
  const plain = typeof t0?.toObject === "function" ? t0.toObject() : t0;
  const t = plain?.rsvp?.split ? { ...plain, rsvp: scopeRsvp(plain.rsvp, teamOfUser(plain.rsvp, forUserId)) } : plain;
  const kind = kindOf(t);
  const A = ASK[kind], L = KIND_LABEL[kind];
  const label = `${opts?.teamName ? `${opts.teamName} ` : ""}${kind === "shoot" ? "촬영 가능 여부" : "참석 확인"}`;
  const head = !t.rsvp?.on ? `${A.emoji} ${label} · 마감됨` : opts?.reminder ? `${A.emoji} ${A.again}` : `${A.emoji} ${label}`;

  // 현황은 인원수만 — 이름 명단은 웹 일정(달력·상세)에서 확인
  const targets: string[] = (t.rsvp?.targets ?? []).map(String);
  const resp = new Map<string, any>((t.rsvp?.responses ?? []).filter((r: any) => targets.includes(String(r.userId))).map((r: any) => [String(r.userId), r]));
  const cnt = (s: RsvpStatus) => Array.from(resp.values()).filter((r: any) => r.status === s).length;
  const maybe = cnt("maybe");
  const status = kind === "meeting" && targets.length > 0 && cnt("yes") === targets.length
    ? `🎉 <b>전원 참석</b> (${targets.length}명)`
    : `✅ ${L.yes} ${cnt("yes")} · ❌ ${L.no} ${cnt("no")}${maybe ? ` · 🤔 ${L.maybe} ${maybe}` : ""} · ⏳ 미응답 ${targets.length - resp.size}`;
  const mine = resp.get(forUserId)?.status as RsvpStatus | undefined;

  return card({
    head,
    title: esc(t.title),
    info: [
      `🗓 ${whenText(t)}`,
      t.location ? `📍 ${esc(t.location)}` : null,
      t.rsvp?.deadline && t.rsvp?.on ? `⏰ ${whenText({ startDate: t.rsvp.deadline, allDay: true })}까지 알려주세요` : null,
      kind === "meeting" && agendaLines(t.agenda).length ? `📋 안건\n${agendaLines(t.agenda).map((l) => `  · ${esc(l)}`).join("\n")}` : null,
    ],
    lines: [
      status,
      t.rsvp?.on ? (mine ? `➡️ 내 응답: <b>${RSVP_EMOJI[mine]} ${L[mine]}</b>` : `➡️ 아래 버튼으로 ${kind === "shoot" ? "가능 여부를" : "참석 여부를"} 알려주세요`) : null,
      kind === "shoot" && (t.assignees ?? []).length && !t.rsvp?.split ? "📌 담당자가 정해졌어요" : null,
    ],
    foot: [t.rsvp?.on && mine ? "바꾸려면 다른 버튼을 누르세요" : null],
  });
}

function rsvpTgButtons(taskId: string, kind: RsvpKind = "meeting"): TgButton[][] {
  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
  return [...rsvpButtons(taskId, kind), ...(base ? [[{ text: "🔗 웹에서 보기", url: `${base}/calendar?task=${taskId}` }]] : [])];
}


/** 참석 확인 요청 (처음 켤 때·재알림) — 앱 알림 + 텔레그램(현황이 담긴 메시지, 이후 고쳐 쓰기용으로 번호 저장) */
export async function sendRsvpRequest(t: any, userIds: string[], opts?: { reminder?: boolean }) {
  if (userIds.length === 0) return;
  const deadline = t.rsvp?.deadline ? `\n⏰ ${whenText({ startDate: t.rsvp.deadline, allDay: true })}까지 알려주세요` : "";
  const A = ASK[kindOf(t)];
  await notify(userIds, {
    type: "rsvp",
    title: `${A.emoji} ${opts?.reminder ? A.again : A.ask} — ${t.title}${t.rsvp?.split ? " (우리 과)" : ""}`,
    body: `🗓 ${whenText(t)}${t.location ? ` · 📍 ${t.location}` : ""}${deadline}${kindOf(t) === "meeting" && agendaLines(t.agenda).length ? `\n📋 ${agendaLines(t.agenda).join(" · ")}` : ""}`,
    link: `/calendar?task=${String(t._id)}`,
  }, { skipTelegram: true });

  if (!telegramEnabled()) return;
  const linked: any[] = await User.find({ _id: { $in: userIds }, status: "active", telegramChatId: { $nin: ["", null] } }).select("telegramChatId").lean();
  if (linked.length === 0) return;
  const sent: { userId: string; chatId: string; messageId: number }[] = [];
  const names = t.rsvp?.split ? await teamNames() : null;
  await Promise.allSettled(linked.map(async (u) => {
    const uid = String(u._id);
    const teamName = names?.get(teamOfUser(t.rsvp, uid) ?? "");
    const mid = await sendTelegramWithId(u.telegramChatId, rsvpMessageText(t, uid, { ...opts, teamName }), { html: true, buttons: rsvpTgButtons(String(t._id), kindOf(t)) });
    if (mid) sent.push({ userId: uid, chatId: u.telegramChatId, messageId: mid });
  }));
  if (sent.length) await Task.updateOne({ _id: t._id }, { $push: { "rsvp.tgMessages": { $each: sent } } });
}

// ── 과 단체방 현황 카드 ──
// 응답 마감일 아침(미응답자 재알림과 같은 때) 과 단체방에 인원수 현황 + [참석][불참][미정] 버튼을 올린다.
// 누가 답했는지 이름은 보이지 않고(웹에서 확인), 버튼은 누른 사람 계정으로 기록된다 (telegramCommands rsvp 콜백).

/** 단체방 카드 본문 — 그 과 몫 인원수만 (받는 사람별 '내 응답' 없음) */
/** 과별로 나눠 보여 줄 카드인가 — 부장단·과장 모임(audience)은 과별 묻기여도 부장단 단체방 하나에 전체 인원수로 */
const groupSplit = (t: any) => !!t.rsvp?.split && !t.audience;

export function rsvpGroupText(t: any, teamId: string, teamName?: string) {
  const rsvp = groupSplit(t) ? scopeRsvp(t.rsvp, teamId) : t.rsvp;
  const open = groupSplit(t) ? teamOpen(t.rsvp, teamId) : !!t.rsvp?.on;
  const kind = kindOf(t);
  const A = ASK[kind], L = KIND_LABEL[kind];
  const label = `${teamName ? `${teamName} ` : ""}${kind === "shoot" ? "촬영 가능 여부" : "참석 확인"}`;
  const targets: string[] = (rsvp?.targets ?? []).map(String);
  const resp = (rsvp?.responses ?? []).filter((r: any) => targets.includes(String(r.userId)));
  const cnt = (st: RsvpStatus) => resp.filter((r: any) => r.status === st).length;
  const none = targets.length - resp.length;
  const maybe = cnt("maybe");
  const status = kind === "meeting" && targets.length > 0 && cnt("yes") === targets.length
    ? `🎉 <b>전원 참석</b> (${targets.length}명)`
    : `✅ ${L.yes} ${cnt("yes")} · ❌ ${L.no} ${cnt("no")}${maybe ? ` · 🤔 ${L.maybe} ${maybe}` : ""} · ⏳ 미응답 ${none}`;
  return card({
    head: open ? `${A.emoji} ${label}` : `${A.emoji} ${label} · 마감됨`,
    title: esc(t.title),
    info: [
      `🗓 ${whenText(t)}`,
      t.location ? `📍 ${esc(t.location)}` : null,
      open && t.rsvp?.deadline ? `⏰ ${whenText({ startDate: t.rsvp.deadline, allDay: true })}까지` : null,
    ],
    lines: [
      status,
      open && none > 0 ? `아직 <b>${none}명</b>이 안 알려줬어요. 아래 버튼으로 바로 답할 수 있어요. (이미 답했으면 그대로 두면 돼요)` : null,
    ],
    foot: [open ? "누른 사람 계정으로 기록돼요 · 누가 답했는지는 웹 일정에서" : null],
  });
}

/** 단체방이 연결된 과에 현황 카드 올리기 — 과별 묻기면 묻는 중인 과만. 보낸 메시지 번호는 고쳐 쓰기용으로 저장 */
export async function sendRsvpGroupCards(t: any): Promise<number> {
  if (!telegramEnabled() || !t?.rsvp) return 0;
  // 부장단·과장 모임은 일정 과(부장단)에만 — 과 단체방에는 과원도 있어 올리지 않는다
  const split = groupSplit(t);
  const teamIds: string[] = (split ? (t.rsvp.askedTeams ?? []) : (t.teamIds ?? [])).map(String)
    .filter((id: string) => (split ? teamOpen(t.rsvp, id) : !!t.rsvp.on));
  if (teamIds.length === 0) return 0;
  const depts = new Map((await getDepts()).map((d) => [d.id, d]));
  const posted = new Set((t.rsvp.groupMessages ?? []).map((m: any) => String(m.teamId)));
  const sent: { teamId: string; chatId: string; messageId: number }[] = [];
  for (const id of teamIds) {
    const d = depts.get(id);
    if (!d?.telegramChatId || posted.has(id)) continue;
    // 과별 묻기면 그 과 대상자가 있어야
    const scoped = split ? scopeRsvp(t.rsvp, id) : t.rsvp;
    if (!(scoped?.targets ?? []).length) continue;
    const mid = await sendTelegramWithId(d.telegramChatId, rsvpGroupText(t, id, split ? d.name : undefined), { html: true, silent: true, buttons: rsvpTgButtons(String(t._id), kindOf(t)) });
    if (mid) sent.push({ teamId: id, chatId: d.telegramChatId, messageId: mid });
  }
  if (sent.length) await Task.updateOne({ _id: t._id }, { $push: { "rsvp.groupMessages": { $each: sent } } });
  return sent.length;
}

/**
 * 응답·마감·끄기 후 — 보낸 텔레그램 메시지를 최신 현황으로 고쳐 쓴다 (각자 '내 응답' 포함)
 * opts.byUser — 그 사람이 응답한 경우. 과별 묻기(공동 촬영·전체 과 일정)는 메시지에 받는 사람 과 몫만 보이므로
 *   응답한 사람의 과 메시지만 고친다 (전체 과 일정에서 한 명 응답에 전원 메시지를 고쳐 쓰지 않게)
 */
export async function refreshRsvpMessages(taskId: string, extra?: { chatId: string; messageId: number; userId: string } | null, opts?: { byUser?: string }) {
  if (!telegramEnabled()) return;
  const t: any = await Task.findById(taskId).lean();
  if (!t) return;
  await refreshGroupCards(t, opts?.byUser);
  let msgs: { userId: string; chatId: string; messageId: number }[] = (t.rsvp?.tgMessages ?? [])
    .map((m: any) => ({ userId: String(m.userId), chatId: m.chatId, messageId: m.messageId }));
  if (opts?.byUser && t.rsvp?.split) {
    const team = teamOfUser(t.rsvp, opts.byUser);
    if (team) msgs = msgs.filter((m) => teamOfUser(t.rsvp, m.userId) === team);
  }
  // 이 기능 이전에 보낸 메시지(번호 미저장)를 눌렀다면 그 메시지도 함께 갱신
  if (extra && !msgs.some((m) => m.chatId === extra.chatId && m.messageId === extra.messageId)) msgs.push(extra);
  if (msgs.length === 0) return;
  const names = t.rsvp?.split ? await teamNames() : null;
  // 텔레그램 속도 제한(초당 약 30건) — 10개씩 나눠 보낸다
  for (let i = 0; i < msgs.length; i += 10) {
    await Promise.allSettled(msgs.slice(i, i + 10).map((m) => {
      const open = openFor(t.rsvp, m.userId); // 끈 뒤에는 버튼 제거 (과별이면 그 과 기준)
      const teamName = names?.get(teamOfUser(t.rsvp, m.userId) ?? "");
      return editTelegramMessage(m.chatId, m.messageId, rsvpMessageText(t, m.userId, { teamName }), { html: true, buttons: open ? rsvpTgButtons(String(t._id), kindOf(t)) : undefined });
    }));
  }
}

/** 응답 저장 — 여럿이 동시에 눌러도 서로의 답을 지우거나 오류가 나지 않게, 문서를 통째로 저장하지 않고 내 답만 DB에서 바로 고친다.
 *  대상이 아니던 과원이 응답하면 대상에 추가. 저장된 일정을 돌려준다 (그사이 지워졌으면 null) */
export async function saveResponse(task: any, userId: string, status: RsvpStatus, reason?: string, userTeamId?: string | null): Promise<any> {
  const me = new Types.ObjectId(userId), list = { $ifNull: ["$rsvp.responses", []] }, targets = { $ifNull: ["$rsvp.targets", []] };
  // 적은 말은 $literal로 — "$"로 시작해도 식으로 읽히지 않게
  const text = status === "yes" ? { $literal: "" } : reason !== undefined ? { $literal: reason.trim().slice(0, 200) } : { $ifNull: ["$$r.reason", ""] };
  const mine = { userId: me, status, at: "$$NOW" }, first = { ...mine, reason: status !== "yes" && reason !== undefined ? text : { $literal: "" } };
  await Task.updateOne({ _id: task._id }, [{ $set: {
    "rsvp.responses": { $cond: [{ $in: [me, { $ifNull: ["$rsvp.responses.userId", []] }] },
      { $map: { input: list, as: "r", in: { $cond: [{ $eq: ["$$r.userId", me] }, { $mergeObjects: ["$$r", { ...mine, reason: text }] }, "$$r"] } } },
      { $concatArrays: [list, [first]] }] },
    "rsvp.targets": { $cond: [{ $in: [me, targets] }, targets, { $concatArrays: [targets, [me]] }] },
    ...(task.rsvp?.split && userTeamId && !teamOfUser(task.rsvp, userId) ? { [`rsvp.teamOf.${userId}`]: { $literal: userTeamId } } : {}),
    updatedAt: "$$NOW",
    __v: { $add: [{ $ifNull: ["$__v", 0] }, 1] }, // 예전 내용을 들고 있던 저장(마감 변경 등)이 이 답을 덮어쓰지 못하게
  } }]);
  return Task.findById(task._id);
}

/** 응답 기록 (있으면 덮어씀) — 방금 만든 일정처럼 혼자 다루는 문서에만. 여럿이 답하는 곳은 saveResponse */
export function applyResponse(task: any, userId: string, status: RsvpStatus, reason?: string, userTeamId?: string | null) {
  if (!task.rsvp.targets.some((x: any) => String(x) === userId)) task.rsvp.targets.push(userId);
  if (task.rsvp.split && userTeamId && !teamOfUser(task.rsvp, userId)) {
    task.rsvp.teamOf = { ...(task.rsvp.teamOf ?? {}), [userId]: userTeamId };
    task.markModified("rsvp.teamOf");
  }
  const r = task.rsvp.responses.find((x: any) => String(x.userId) === userId);
  const clean = status === "yes" ? "" : (reason ?? r?.reason ?? "").trim().slice(0, 200);
  if (r) { r.status = status; r.reason = clean; r.at = new Date(); }
  else task.rsvp.responses.push({ userId, status, reason: clean, at: new Date() });
  // 응답·대상만 저장 — 동시에 기록되는 텔레그램 메시지 번호(tgMessages)를 덮어쓰지 않게
  task.markModified("rsvp.responses");
  task.markModified("rsvp.targets");
}

/** 목록·달력용 요약 */
export function rsvpSummary(rsvp0: any, meId?: string, nameById?: Map<string, string>, teamId?: string | null) {
  // 과별 묻기 — 지정한 과, 없으면 내 과 몫 (대상이 아니면 전체)
  const rsvp = rsvp0?.split ? scopeRsvp(rsvp0, teamId ?? (meId ? teamOfUser(rsvp0, meId) : null)) : rsvp0;
  // 꺼진(마감된) 참석 확인도 응답이 하나라도 있으면 요약을 돌려준다 — 받은 응답을 숨기지 않게
  if (!rsvp?.on && !(rsvp?.responses ?? []).length) return null;
  const targets = (rsvp.targets ?? []).map(String);
  const resp = (rsvp.responses ?? []).filter((r: any) => targets.includes(String(r.userId)));
  const count = (s: RsvpStatus) => resp.filter((r: any) => r.status === s).length;
  const mine = meId ? resp.find((r: any) => String(r.userId) === meId)?.status ?? null : null;
  const yes = count("yes");
  return {
    on: !!rsvp.on,
    kind: (rsvp.kind === "shoot" ? "shoot" : "meeting") as RsvpKind,
    deadline: rsvp.deadline ?? null,
    total: targets.length,
    yes, no: count("no"), maybe: count("maybe"),
    allYes: rsvp.kind !== "shoot" && targets.length > 0 && yes === targets.length, // 전원 참석 (모임만)
    none: targets.length - resp.length,
    isTarget: !!meId && targets.includes(meId),
    split: !!rsvp0?.split,
    mine: mine as RsvpStatus | null,
    // 참석 응답한 사람 이름 (응답 순) — 달력 칸 표시용, 이름 맵을 넘긴 경우만
    yesNames: nameById
      ? resp.filter((r: any) => r.status === "yes").sort((a: any, b: any) => new Date(a.at).getTime() - new Date(b.at).getTime())
          .map((r: any) => nameById.get(String(r.userId))).filter(Boolean) as string[]
      : undefined,
  };
}

async function teamNames() {
  return new Map((await getDepts()).map((d) => [d.id, d.name]));
}

/** 단체방 현황 카드 고쳐 쓰기 — 과별 묻기면 응답한 사람 과 카드만 */
async function refreshGroupCards(t: any, byUser?: string) {
  let gm: { teamId: string; chatId: string; messageId: number }[] = (t.rsvp?.groupMessages ?? [])
    .map((m: any) => ({ teamId: String(m.teamId), chatId: m.chatId, messageId: m.messageId }));
  if (byUser && groupSplit(t)) {
    const team = teamOfUser(t.rsvp, byUser);
    if (team) gm = gm.filter((m) => m.teamId === team);
  }
  if (gm.length === 0) return;
  const names = groupSplit(t) ? await teamNames() : null;
  await Promise.allSettled(gm.map((m) => {
    const open = groupSplit(t) ? teamOpen(t.rsvp, m.teamId) : !!t.rsvp?.on;
    return editTelegramMessage(m.chatId, m.messageId, rsvpGroupText(t, m.teamId, names?.get(m.teamId)), { html: true, buttons: open ? rsvpTgButtons(String(t._id), kindOf(t)) : undefined });
  }));
}
