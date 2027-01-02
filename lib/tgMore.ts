import { Directive } from "@/models/Directive";
import { Task } from "@/models/Task";
import { Memo } from "@/models/Memo";
import { Absence } from "@/models/Absence";
import { Event } from "@/models/Event";
import { Meeting } from "@/models/Meeting";
import { Notice } from "@/models/Notice";
import { WorkReport } from "@/models/WorkReport";
import { DocTemplate } from "@/models/DocTemplate";
import { User } from "@/models/User";
import { esc, sendTelegram, sendTelegramWithId, answerCallback, editTelegramMessage, type TgButton } from "./telegram";
import { card } from "./tgCard";
import { isBoardRole, canCreateDirective, type SessionUser } from "./permissions";
import { certaintyScope } from "./certainty";
import { rsvpButtons, rsvpMessageText, openFor, kindOf } from "./rsvp";
import { setMyDirectiveDone, notifyDirectiveAssignees } from "./directiveDone";
import { MEMO_KIND, sendMemoAsk, sendMemoAnswer } from "./memos";
import { ABSENCE_LABEL, type AbsenceType } from "./absenceTypes";
import { getDepts } from "./dept";
import { canSeeItem } from "./itemVisibility";
import { EVENT_STAGES } from "./eventTemplates";
import { whenLabel as meetingWhen } from "./meetings";
import { noticeFilter } from "./scope";
import { ensureTemplates, periodOf } from "./docs";
import { setDraft, clearDraft, type Draft } from "./tgDraft";
import { touchChanged } from "./changes";
import { logActivity } from "./activity";
import { parseDateToken, ymd } from "./telegramCommands";
import type { TgReply } from "./telegramCommands";

// 텔레그램 / 명령 2차 — 웹에서 하던 일을 휴대폰에서 바로
//  /할일 /지시(내용 없이 = 보낸 TODO 목록) /응답 /점검 /요청 /확인 /부재 /행사 /면담 /공지 /일보
//  버튼: td:<TODO id>:done (내 몫 완료) · mm:<메모 id>:ok|ans (확인됨 / 답하기 → 다음 메시지가 답)

const KST = 9 * 3600_000;
const DAY = 86_400_000;
const base = () => (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
const webBtn = (path: string, text = "🔗 웹에서 보기"): TgButton[][] => (base() ? [[{ text, url: `${base()}${path}` }]] : []);
const md = (d: Date | string, allDay = true) => { const x = allDay ? new Date(d) : new Date(new Date(d).getTime() + KST); return `${x.getUTCMonth() + 1}/${x.getUTCDate()}`; };
const todayKst = () => { const k = new Date(Date.now() + KST); return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - KST); };

/** @이름 → 사람. 같은 이름이 여럿이면 "@이름(과)"로 고르게 */
async function findPeople(names: string[]): Promise<{ users: any[] } | { error: string }> {
  const depts = await getDepts();
  const out: any[] = [];
  for (const raw of names) {
    const m = raw.match(/^(.+?)(?:\((.+)\))?$/);
    const name = (m?.[1] ?? raw).trim(), dept = m?.[2]?.trim();
    let us: any[] = await User.find({ name, status: "active" }).select("name role teamId").lean();
    if (dept) us = us.filter((u) => depts.find((d) => d.id === String(u.teamId))?.name.includes(dept));
    if (us.length === 0) return { error: `'${name}' 님을 찾지 못했어요. 이름을 확인해 주세요.` };
    if (us.length > 1) {
      const opts = us.map((u) => `@${u.name}(${depts.find((d) => d.id === String(u.teamId))?.name ?? "소속 없음"})`).join(" / ");
      return { error: `'${name}' 님이 여러 명이에요. 과를 붙여 주세요: ${opts}` };
    }
    out.push(us[0]);
  }
  return { users: out };
}
/** 인자에서 @이름 토큰과 날짜 하나를 떼어 낸다 */
function splitArgs(args: string) {
  const tokens = args.split(/\s+/).filter(Boolean);
  const names = tokens.filter((t) => t.startsWith("@") && t.length > 1).map((t) => t.slice(1));
  let rest = tokens.filter((t) => !(t.startsWith("@") && t.length > 1));
  let date: Date | null = null;
  for (let i = rest.length - 1; i >= 0; i--) {
    const r = parseDateToken(rest[i], new Date());
    if (r) { date = new Date(`${ymd(r.end)}T00:00:00Z`); rest = [...rest.slice(0, i), ...rest.slice(i + 1)]; break; }
  }
  return { names, date, text: rest.join(" ").trim() };
}

// ── /할일 — 내가 받은 TODO, 번호 버튼으로 완료 ──
async function todoListText(user: SessionUser): Promise<{ text: string; buttons: TgButton[][] }> {
  const list: any[] = await Directive.find({ status: { $in: ["todo", "in_progress", "review"] }, assignments: { $elemMatch: { userId: user.id, done: false } } })
    .populate("createdBy", "name").sort({ dueDate: 1, createdAt: -1 }).limit(10).lean();
  if (list.length === 0) return { text: "받은 TODO가 없어요. 🎉", buttons: webBtn("/directives") };
  const today = todayKst().getTime();
  const lines = list.map((d, i) => {
    const late = d.dueDate && new Date(d.dueDate).getTime() < today;
    const note = (d.assignments ?? []).find((a: any) => String(a.userId) === user.id)?.note;
    return `${i + 1}. ${late ? "⚠ " : ""}${esc(d.title)}${d.dueDate ? ` <i>(${md(d.dueDate)}까지)</i>` : ""}${note ? `\n    👉 ${esc(note)}` : ""}${d.createdBy?.name && String(d.createdBy._id) !== user.id ? ` · ${esc(d.createdBy.name)}` : ""}`;
  });
  const buttons: TgButton[][] = [];
  for (let i = 0; i < list.length; i += 4) buttons.push(list.slice(i, i + 4).map((d, j) => ({ text: `✅ ${i + j + 1}`, data: `td:${String(d._id)}:done` })));
  return { text: `📝 <b>받은 TODO ${list.length}건</b>\n${lines.join("\n")}\n\n번호 버튼을 누르면 내 몫이 완료돼요.`, buttons: [...buttons, ...webBtn("/directives")] };
}
async function todoList(user: SessionUser): Promise<TgReply> {
  const r = await todoListText(user);
  return { text: r.text, html: true, buttons: r.buttons };
}

// ── /지시 (내용 없이) — 내가 보낸 TODO 진행 상황: 받은 사람별 완료·읽음, 마감 지남, 확인 대기는 버튼으로 ──
export async function todoSentList(user: SessionUser): Promise<{ text: string; html: true; buttons: TgButton[][] }> {
  const q = { createdBy: user.id, kind: { $ne: "self" }, status: { $in: ["todo", "in_progress", "review"] } };
  const [list, total]: [any[], number] = await Promise.all([
    Directive.find(q).populate("assignments.userId", "name").sort({ createdAt: -1 }).limit(50).lean(),
    Directive.countDocuments(q),
  ]);
  if (list.length === 0) return { text: "진행 중인 보낸 TODO가 없어요. 👍\n보내려면 /지시 할 일 @이름 [날짜]", html: true, buttons: webBtn("/directives") };
  const today = todayKst().getTime();
  // 확인 대기 먼저 → 마감 빠른 순(마감 없는 건 뒤) → 최근 보낸 순
  const due = (d: any) => (d.dueDate ? new Date(d.dueDate).getTime() : Infinity);
  const shown = [...list].sort((a, b) => Number(b.status === "review") - Number(a.status === "review") || due(a) - due(b) || +new Date(b.createdAt) - +new Date(a.createdAt)).slice(0, 10);
  const lines = shown.map((d, i) => {
    const late = d.dueDate && new Date(d.dueDate).getTime() < today;
    const daysLate = late ? Math.round((today - new Date(d.dueDate).getTime()) / DAY) : 0;
    const as: any[] = d.assignments ?? [];
    const doneN = as.filter((a) => a.done).length;
    const people = as.map((a) => `${a.done ? "✅" : "⏳"}${esc(a.userId?.name ?? "(탈퇴)")}${!a.done && !a.readAt ? "<i>(안 읽음)</i>" : ""}`).join(" ");
    const head = `${i + 1}. ${d.status === "review" ? "🔎 " : late ? "⚠ " : ""}<b>${esc(d.title)}</b>`;
    const meta = [
      d.dueDate ? `${md(d.dueDate)}까지${late ? ` · ${Math.max(1, daysLate)}일 지남` : new Date(d.dueDate).getTime() - today < DAY ? " · 오늘 마감" : ""}` : "",
      as.length ? `${doneN}/${as.length} 완료` : "",
      d.status === "review" ? "확인 대기" : "",
    ].filter(Boolean).join(" · ");
    return `${head}${meta ? ` <i>(${meta})</i>` : ""}${people ? `\n    ${people}` : ""}`;
  });
  const buttons: TgButton[][] = shown.map((d, i) => ({ d, i })).filter(({ d }) => d.status === "review")
    .map(({ d, i }) => [{ text: `✅ ${i + 1} 확인 완료`, data: `dr:${String(d._id)}:okl` }, { text: `↩ ${i + 1} 다시 요청`, data: `dr:${String(d._id)}:nol` }]); // l = 목록에서 — 누른 뒤 목록을 새로
  const more = total > shown.length ? `\n…외 ${total - shown.length}건은 웹에서 봐요.` : "";
  return {
    text: `📤 <b>내가 보낸 TODO ${total}건</b> (진행 중)\n${lines.join("\n")}${more}\n\n✅ 완료 · ⏳ 아직 · 🔎 다 끝나서 내 확인 대기 · ⚠ 마감 지남`,
    html: true,
    buttons: [...buttons, ...webBtn("/directives")],
  };
}

// ── /지시 제목 @이름 [@이름] [날짜] — TODO 보내기 (내용 없이 /지시 = 보낸 TODO 목록) ──
async function todoSend(user: SessionUser, args: string): Promise<TgReply> {
  if (!canCreateDirective(user)) return "TODO는 과장·부과장·부장단이 보낼 수 있어요. 받은 TODO는 /할일";
  if (!args.trim()) return todoSentList(user);
  const { names, date, text } = splitArgs(args);
  if (!text || names.length === 0) return "사용법: /지시 할 일 @이름 [@이름] [날짜]\n예) /지시 연말 행사 사진 정리 @이민욱 @강준혁 12/20\n보낸 TODO 보기: /지시 (내용 없이)";
  const found = await findPeople(names);
  if ("error" in found) return found.error;
  const board = isBoardRole(user.role), admin = user.role === "admin";
  // 받는 사람 규칙 — 웹과 같게: 부장단은 과장에게, 과장·부과장은 우리 과 사람에게
  const bad = found.users.filter((u) => String(u._id) === user.id
    || (board && u.role !== "leader")
    || (!board && !admin && String(u.teamId) !== String(user.teamId)));
  if (bad.length) return board ? `부장단은 과장에게 보낼 수 있어요: ${bad.map((u) => u.name).join(", ")}` : `우리 과 사람에게만 보낼 수 있어요: ${bad.map((u) => u.name).join(", ")}`;
  // 과마다 하나씩
  const byTeam = new Map<string, any[]>();
  for (const u of found.users) { const t = String(u.teamId ?? ""); if (!t) return `${u.name} 님은 소속 과가 없어요.`; byTeam.set(t, [...(byTeam.get(t) ?? []), u]); }
  for (const [teamId, us] of Array.from(byTeam.entries())) {
    const assignments = us.map((u) => ({ userId: String(u._id), note: "", done: false }));
    const c = await Directive.create({ title: text.slice(0, 200), body: "", teamId, priority: "normal", dueDate: date, createdBy: user.id, assignments });
    await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "directive", targetTitle: c.title });
    await notifyDirectiveAssignees(user, c, assignments, "");
  }
  await touchChanged("directive");
  return { text: `📝 TODO를 보냈어요 — <b>${esc(text)}</b>\n받는 사람: ${esc(found.users.map((u) => u.name).join(", "))}${date ? `\n⏰ ${md(date)}까지` : ""}\n완료하면 '점검 대기'로 알려 드려요.`, html: true };
}

// ── /응답 — 아직 답 안 한 참석 확인·촬영 가능 여부를 하나씩 버튼과 함께 ──
async function rsvpPending(user: SessionUser, chatId: string): Promise<TgReply> {
  const list: any[] = await Task.find({ ...certaintyScope(user), certainty: { $nin: ["tentative", "proposed"] }, "rsvp.on": true, "rsvp.targets": user.id, startDate: { $gte: todayKst() } })
    .sort({ startDate: 1 }).limit(30).lean();
  const todo = list.filter((t) => openFor(t.rsvp, user.id) && !(t.rsvp?.responses ?? []).some((r: any) => String(r.userId) === user.id)).slice(0, 5);
  if (todo.length === 0) return "답할 참석 확인이 없어요. 👍";
  for (const t of todo) {
    const mid = await sendTelegramWithId(chatId, rsvpMessageText(t, user.id), { html: true, buttons: rsvpButtons(String(t._id), kindOf(t)) });
    if (mid) await Task.updateOne({ _id: t._id }, { $push: { "rsvp.tgMessages": { userId: user.id, chatId, messageId: mid } } });
  }
  return `🙋 위 ${todo.length}건에 답해 주세요.${list.length > todo.length ? " (더 있으면 답한 뒤 /응답 을 다시)" : ""}`;
}

// ── /점검 — 내가 맡긴 일 중 확인할 것 (TODO는 버튼으로, 행사 할 일은 링크) ──
async function reviewList(user: SessionUser, chatId: string): Promise<TgReply> {
  const dirs: any[] = await Directive.find({ createdBy: user.id, status: "review" }).sort({ updatedAt: -1 }).limit(5).lean();
  const evs: any[] = await Event.find({ deletedAt: null, closedAt: null, items: { $elemMatch: { ownerId: user.id, status: "review" } } }).select("title items").lean();
  const items = evs.flatMap((e) => (e.items ?? []).filter((it: any) => String(it.ownerId) === user.id && it.status === "review").map((it: any) => ({ e, it })));
  if (dirs.length === 0 && items.length === 0) return "점검할 것이 없어요. 👍";
  for (const d of dirs) {
    await sendTelegram(chatId, card({ head: "🔎 점검 대기 · TODO", title: esc(d.title), lines: ["확인하면 완료돼요. 다시 해야 하면 [↩ 다시 요청]."] }), {
      html: true,
      buttons: [[{ text: "✅ 확인 완료", data: `dr:${String(d._id)}:ok` }, { text: "↩ 다시 요청", data: `dr:${String(d._id)}:no` }]],
    });
  }
  if (items.length) {
    const lines = items.slice(0, 10).map(({ e, it }) => `· ${esc(it.title)} <i>— ${esc(e.title)}</i>`);
    await sendTelegram(chatId, `🔎 <b>점검 대기 · 프로젝트 할 일 ${items.length}건</b>\n${lines.join("\n")}\n프로젝트 화면에서 확인·다시 요청해요.`, { html: true, buttons: webBtn("/events", "🔗 프로젝트 열기") });
  }
  return `🔎 점검할 것 ${dirs.length + items.length}건을 보냈어요.`;
}

// ── /요청 — 나에게 온 확인·논의·결정 요청, 버튼으로 확인됨 / 답하기 ──
async function memoInbox(user: SessionUser, chatId: string): Promise<TgReply> {
  const list: any[] = await Memo.find({ askUserId: user.id, status: "open" }).populate("createdBy", "name").sort({ dueDate: 1, createdAt: -1 }).limit(5).lean();
  if (list.length === 0) return "나에게 온 요청이 없어요. 👍 (보내려면 /확인 내용 @이름)";
  for (const m of list) {
    const k = MEMO_KIND[m.kind] ?? MEMO_KIND.check;
    await sendTelegram(chatId, card({
      head: `${k.emoji} ${k.label} 요청 · ${esc(m.createdBy?.name ?? "")}`,
      title: esc(String(m.text).slice(0, 300)),
      info: [m.dueDate ? `⏰ ${md(m.dueDate)}까지` : null],
    }), { html: true, buttons: [[{ text: "✅ 확인됨", data: `mm:${String(m._id)}:ok` }, { text: "✍️ 답하기", data: `mm:${String(m._id)}:ans` }]] });
  }
  return `💬 요청 ${list.length}건이에요. [✍️ 답하기]를 누르면 다음에 보내는 글이 답이 돼요.`;
}

// ── /확인 내용 @이름 [날짜] — 확인 요청 보내기 (이름 없으면 내 메모) ──
async function memoAsk(user: SessionUser, args: string): Promise<TgReply> {
  const { names, date, text } = splitArgs(args);
  if (!text) return "사용법: /확인 내용 @이름 [날짜]\n예) /확인 대관 시간 다시 확인 부탁해요 @김철수 12/18\n이름 없이 쓰면 나만 보는 메모로 남아요.";
  let ask: any = null;
  if (names.length) {
    const found = await findPeople(names.slice(0, 1));
    if ("error" in found) return found.error;
    ask = found.users[0];
    if (String(ask._id) === user.id) ask = null;
  }
  const m = await Memo.create({ kind: "check", text: text.slice(0, 1000), askUserId: ask?._id ?? null, createdBy: user.id, dueDate: date, visibility: "me" });
  if (ask) await sendMemoAsk(m, user.name ?? "");
  return ask ? `🔍 ${ask.name} 님에게 확인을 요청했어요.${date ? ` (${md(date)}까지)` : ""} 답이 오면 알려 드려요.` : "📌 확인 필요 메모로 남겼어요. (웹 → 확인 필요)";
}

// 버튼 — mm:<id>:ok / mm:<id>:ans
export async function handleMemoCallback(p: { user: SessionUser; chatId: string; messageId: number; callbackId: string; data: string }) {
  const [, id, act] = p.data.split(":");
  const m: any = await Memo.findById(id).catch(() => null);
  if (!m) { await answerCallback(p.callbackId, "지워진 요청이에요."); return; }
  if (String(m.askUserId) !== p.user.id) { await answerCallback(p.callbackId, "받은 사람만 답할 수 있어요."); return; }
  if (m.status !== "open") { await answerCallback(p.callbackId, "이미 확인된 요청이에요."); return; }
  if (act === "ans") {
    await setDraft(p.user.id, { kind: "memoAnswer", memoId: String(m._id), at: new Date() } as Draft);
    await answerCallback(p.callbackId, "답을 이 대화에 보내 주세요.");
    await sendTelegram(p.chatId, `✍️ <b>${esc(String(m.text).slice(0, 60))}</b>\n답을 이 대화에 보내 주세요. (30분 안에)`, { html: true });
    return;
  }
  await resolveMemo(m, p.user, "");
  await answerCallback(p.callbackId, "확인됨으로 닫았어요. 보낸 분께 알려 드렸어요.");
  await editTelegramMessage(p.chatId, p.messageId, `✅ 확인됨 — ${String(m.text).slice(0, 80)}`).catch(() => {});
}
async function resolveMemo(m: any, user: SessionUser, resolution: string) {
  m.status = "resolved"; m.resolution = resolution.slice(0, 1000); m.resolvedBy = user.id; m.resolvedAt = new Date();
  await m.save();
  if (String(m.createdBy) !== user.id) await sendMemoAnswer(m, user.name ?? "");
}
/** [✍️ 답하기] 뒤 보낸 글 */
export async function handleMemoAnswerText(user: SessionUser, draft: { memoId: string }, text: string): Promise<TgReply> {
  await clearDraft(user.id);
  const m: any = await Memo.findById(draft.memoId).catch(() => null);
  if (!m || String(m.askUserId) !== user.id || m.status !== "open") return "이미 닫혔거나 지워진 요청이에요.";
  await resolveMemo(m, user, text.trim());
  return "✅ 답을 남기고 확인됨으로 닫았어요. 보낸 분께 알려 드렸어요.";
}

// ── /부재 종류 날짜[-날짜] [메모] — 내 연차·출장 등록 ──
const ABS_WORDS: [RegExp, AbsenceType][] = [[/^오전\s*반차$/, "half_am"], [/^오후\s*반차$/, "half_pm"], [/^(연차|휴가|월차)$/, "vacation"], [/^출장$/, "business"], [/^(교육|행사|훈련)$/, "training"], [/^(기타|개인)$/, "etc"]];
async function absenceAdd(user: SessionUser, args: string): Promise<TgReply> {
  const tokens = args.split(/\s+/).filter(Boolean);
  const usage = "사용법: /부재 종류 날짜[-날짜] [메모]\n종류: 연차·오전반차·오후반차·출장·교육·기타\n예) /부재 연차 12/24-12/26 가족 여행";
  if (tokens.length < 2) return usage;
  let type: AbsenceType | null = null, ti = -1;
  for (let i = 0; i < Math.min(2, tokens.length) && !type; i++) {
    const joined = i === 0 && tokens[1] && /반차/.test(tokens[1]) ? `${tokens[0]}${tokens[1]}` : tokens[i];
    for (const [re, t] of ABS_WORDS) if (re.test(joined)) { type = t; ti = joined === tokens[i] ? i : 1; break; }
  }
  if (!type) return usage;
  const after = tokens.slice(ti + 1);
  const range = after.length ? parseDateToken(after[0], new Date()) : null;
  if (!range) return usage;
  const half = type === "half_am" || type === "half_pm";
  const start = ymd(range.start), end = half ? start : ymd(range.end);
  if (end < start) return "끝나는 날이 시작보다 빨라요.";
  const dup = await Absence.findOne({ userId: user.id, startDate: { $lte: new Date(end) }, endDate: { $gte: new Date(start) } }).lean();
  if (dup) return "그 기간에 이미 등록된 부재가 있어요. (웹 → 달력 위 🏖 부재에서 확인)";
  const note = after.slice(1).join(" ").slice(0, 200);
  await Absence.create({ userId: user.id, teamId: user.teamId ?? null, type, startDate: new Date(start), endDate: new Date(end), note, createdBy: user.id });
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "absence", targetTitle: `${user.name} ${ABSENCE_LABEL[type]} (${start}~${end})` });
  const s = start.slice(5).replace("-", "/").replace(/^0/, ""), e = end.slice(5).replace("-", "/").replace(/^0/, "");
  return `🏖 ${ABSENCE_LABEL[type]} 등록했어요 — ${s}${end !== start ? `~${e}` : ""}${note ? ` (${note})` : ""}\n담당자 배정·아침 브리핑·업무현황 양식지에 반영돼요.`;
}

// ── /행사 — 진행 중 행사 D-day·단계·진행·내 할 일 ──
async function eventList(user: SessionUser): Promise<TgReply> {
  const today = todayKst();
  const list: any[] = await Event.find({ deletedAt: null, closedAt: null, parentId: null, $or: [{ eventDate: { $gte: today } }, { eventDate: null, ongoing: true }] })
    .select("title eventDate stage teamIds items ongoing onHold").sort({ eventDate: 1 }).limit(30).lean();
  const mine = (e: any) => (e.teamIds ?? []).some((t: any) => String(t) === String(user.teamId));
  const shown = (isBoardRole(user.role) || user.role === "admin" ? list : [...list.filter(mine), ...list.filter((e) => !mine(e))]).slice(0, 8);
  if (shown.length === 0) return "진행 중인 프로젝트가 없어요.";
  const lines = shown.map((e) => {
    const dd = e.eventDate ? Math.round((new Date(e.eventDate).getTime() - today.getTime()) / DAY) : null;
    const items = (e.items ?? []).filter((it: any) => canSeeItem(user, it));
    const done = items.filter((it: any) => it.status === "done").length;
    const my = items.filter((it: any) => String(it.assigneeId) === user.id && it.status !== "done").length;
    const stage = EVENT_STAGES.find((s) => s.key === e.stage)?.label;
    return `· <b>${dd === null ? "상시" : dd === 0 ? "D-day" : `D-${dd}`}</b> ${esc(e.title)}${e.onHold ? " ⏸" : ""}\n    ${stage ? `${stage} · ` : ""}진행 ${done}/${items.length}${my ? ` · <b>내 할 일 ${my}</b>` : ""}${e.eventDate ? ` · ${md(e.eventDate, false)}` : ""}`;
  });
  return { text: `🎪 <b>진행 중 프로젝트</b>\n${lines.join("\n")}`, html: true, buttons: webBtn("/events", "🔗 프로젝트 열기") };
}

// ── /면담 — 내 면담 (잡는 중·확정) ──
async function meetingList(user: SessionUser): Promise<TgReply> {
  const list: any[] = await Meeting.find({ $or: [{ hostId: user.id }, { guestId: user.id }], status: { $in: ["proposed", "confirmed"] }, $and: [{ $or: [{ status: "proposed" }, { startAt: { $gte: new Date(Date.now() - 2 * 3600_000) } }] }] })
    .populate("hostId", "name").populate("guestId", "name").sort({ startAt: 1 }).limit(10).lean();
  if (list.length === 0) return "잡힌 면담이 없어요.";
  const lines = list.map((m) => {
    const host = String(m.hostId?._id) === user.id;
    const other = host ? m.guestId?.name : m.hostId?.name;
    const when = m.status === "confirmed" && m.startAt ? meetingWhen(m.startAt, m.durationMin) : "시간 정하는 중";
    return `· ${m.status === "confirmed" ? "🗓" : "⏳"} ${esc(when)} — ${esc(other ?? "")}${host ? " (내가 잡음)" : ""}${m.place ? ` · 📍 ${esc(m.place)}` : ""}`;
  });
  return { text: `🗣 <b>내 면담 ${list.length}건</b>\n${lines.join("\n")}`, html: true, buttons: webBtn("/meetings", "🔗 면담 화면 열기") };
}

// ── /공지 — 최근 공지 5개 ──
async function noticeList(user: SessionUser): Promise<TgReply> {
  const list: any[] = await Notice.find(noticeFilter(user)).populate("createdBy", "name").sort({ pinned: -1, createdAt: -1 }).limit(5).lean();
  if (list.length === 0) return "공지가 없어요.";
  const lines = list.map((n) => `· ${n.pinned ? "📌 " : ""}<b>${esc(n.title)}</b> <i>${md(n.createdAt, false)} ${esc(n.createdBy?.name ?? "")}</i>${n.body ? `\n    ${esc(String(n.body).replace(/\s+/g, " ").slice(0, 80))}${String(n.body).length > 80 ? "…" : ""}` : ""}`);
  return { text: `📢 <b>최근 공지</b>\n${lines.join("\n")}`, html: true, buttons: webBtn("/notices", "🔗 공지 전체 보기") };
}

// ── /일보 내용 — 오늘 일간 보고 첫 칸(오늘 한 일)에 적기 (이미 쓴 게 있으면 이어 붙임) ──
async function dailyReport(user: SessionUser, args: string): Promise<TgReply> {
  const text = args.trim();
  if (!text) return "사용법: /일보 오늘 한 일\n줄을 바꿔 여러 줄로 써도 돼요. 오늘 일간 보고의 첫 칸에 들어가요(이미 썼으면 이어 붙여요).";
  await ensureTemplates();
  const tpl: any = (await DocTemplate.findOne({ kind: "daily", isDefault: true }).lean()) ?? (await DocTemplate.findOne({ kind: "daily" }).sort({ order: 1 }).lean());
  const titles: string[] = (tpl?.sections ?? []).map((s: any) => s.title);
  if (titles.length === 0) return "일간 보고 양식이 없어요. 관리자 → 양식 관리에서 만들어 주세요.";
  const period = periodOf("daily");
  const ex: any = await WorkReport.findOne({ userId: user.id, kind: "daily", period });
  const sections = titles.map((t) => ({ title: t, body: ex?.sections?.find((s: any) => s.title === t)?.body ?? "" }));
  sections[0].body = sections[0].body.trim() ? `${sections[0].body.trim()}\n${text}` : text;
  if (ex) { ex.sections = sections; await ex.save(); }
  else await WorkReport.create({ kind: "daily", period, userId: user.id, teamId: user.teamId ?? null, role: user.role, sections });
  await touchChanged("report");
  return `🗒 오늘(${period.slice(5).replace("-", "/")}) 일간 보고 '${titles[0]}'에 적었어요.${titles.length > 1 ? ` 다른 칸(${titles.slice(1).join("·")})은 웹에서 채워요.` : ""}`;
}

// ── 버튼: td:<id>:done — 목록에서 내 몫 완료 후 목록을 다시 그린다
//         td:<id>:ok — 마감 다음 날 "끝났어요?" 알림에서 완료 → 그 메시지만 '완료했어요'로 바꾼다 ──
export async function handleTodoCallback(p: { user: SessionUser; chatId: string; messageId: number; callbackId: string; data: string }) {
  const [, id, act] = p.data.split(":");
  const dir: any = await Directive.findById(id).catch(() => null);
  if (!dir) { await answerCallback(p.callbackId, "지워진 TODO예요."); return; }
  if (!(dir.assignments ?? []).some((a: any) => String(a.userId) === p.user.id)) { await answerCallback(p.callbackId, "내가 받은 TODO가 아니에요."); return; }
  const changed = await setMyDirectiveDone(dir, p.user, true);
  await answerCallback(p.callbackId, changed ? (dir.status === "review" ? "완료! 보낸 분께 점검을 요청했어요." : "완료했어요!") : "이미 완료한 TODO예요.");
  if (act === "ok") {
    await editTelegramMessage(p.chatId, p.messageId, `✅ <b>완료했어요</b> — ${esc(dir.title)}`, { html: true }).catch(() => {});
    return;
  }
  const r = await todoListText(p.user);
  await editTelegramMessage(p.chatId, p.messageId, r.text, { html: true, buttons: r.buttons }).catch(() => {});
}

/** telegramCommands의 switch에서 — 처리했으면 답, 아니면 null */
export async function handleMoreCommand(cmd: string, user: SessionUser, args: string, chatId: string): Promise<TgReply | null> {
  switch (cmd) {
    case "/할일": case "/todo": return todoList(user);
    case "/지시": case "/assign": return todoSend(user, args);
    case "/응답": case "/rsvp": return rsvpPending(user, chatId);
    case "/참석현황": case "/rsvpstatus": return (await import("./tgRsvpAdmin")).listRsvpStatus(user);
    case "/점검": case "/review": return reviewList(user, chatId);
    case "/요청": case "/requests": return memoInbox(user, chatId);
    case "/확인": case "/ask": return memoAsk(user, args);
    case "/부재": case "/absence": return "부재 등록은 없어졌어요. 쉬는 날·출장은 개인 일정에 적어 주세요. (/내일정 또는 웹 → 내 캘린더)";
    case "/프로젝트": case "/행사": case "/events": return eventList(user);
    case "/면담": case "/meetings": return meetingList(user);
    case "/공지": case "/notices": return noticeList(user);
    case "/일보": case "/daily": return dailyReport(user, args);
    default: return null;
  }
}



