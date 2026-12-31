import { Category } from "@/models/Category";
import { User } from "@/models/User";
import { esc, answerCallback, editTelegramMessage, sendTelegram, type TgButton } from "./telegram";
import { findLinkedUser } from "./tgUser";
import { parseQuickEntry, type QuickParsed } from "./quickEntry";
import { createTaskCore, createPersonalCore, createMany, type TgReply } from "./telegramCommands";
import { getDraft, setDraft, clearDraft } from "./tgDraft";
import type { SessionUser } from "./permissions";
import { featuresFor, deptByName, getDepts, BOARD_TEAM_NAME } from "./dept";
import { ownOrSharedFilter } from "./scope";
import { SHOOT_CAT_QUERY } from "./pipeline";
import { handleWeeklyText } from "./tgWeekly";

// "그냥 쓰기" 등록 — 1:1 대화방에 / 없이 "내일 오후 3시~5시 촬영 연습" 처럼 보내면
// 웹 한 줄 입력과 같은 해석기(lib/quickEntry)로 읽고 [개인 일정] [📸 촬영] [일정] 중 고르게 한다.
// 줄을 바꿔 여러 개를 보내면 한 번에 (최대 30건). 버튼을 안 누르고 두면 10분 뒤 한 번 다시 알려 주고, 하루 동안 버튼이 살아 있다.
// 콜백: qa:p 개인 / qa:s:<categoryId> 촬영(카테고리) / qa:t 일반 일정 / qa:x 취소

const KST = 9 * 3600_000;
const DOW = ["일", "월", "화", "수", "목", "금", "토"];

/** 서버 시간대와 무관하게 KST 기준으로 해석 — 해석기는 로컬 시각 getter만 쓰므로 KST 벽시계를 로컬 Date로 만들어 넘긴다 */
export function parseKst(text: string): QuickParsed {
  const k = new Date(Date.now() + KST);
  const nowLocal = new Date(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate(), k.getUTCHours(), k.getUTCMinutes());
  const today = `${k.getUTCFullYear()}-${String(k.getUTCMonth() + 1).padStart(2, "0")}-${String(k.getUTCDate()).padStart(2, "0")}`;
  return parseQuickEntry(text, today, nowLocal);
}

/** "2026-11-20" + "15:00" (KST) → UTC Date */
function kstInstant(day: string, time = "00:00") {
  const [y, m, d] = day.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh, mm) - KST);
}

function toDates(p: QuickParsed) {
  if (p.allDay) return { startDate: new Date(p.startDate), endDate: new Date(p.endDate), allDay: true }; // 종일 = UTC 자정 저장 규칙
  return { startDate: kstInstant(p.startDate, p.startTime), endDate: kstInstant(p.startDate, p.endTime), allDay: false };
}

function label(p: QuickParsed) {
  const md = (s: string) => { const d = new Date(`${s}T00:00:00Z`); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${DOW[d.getUTCDay()]})`; };
  const date = p.startDate === p.endDate ? md(p.startDate) : `${md(p.startDate)}~${md(p.endDate)}`;
  return `${date} ${p.allDay ? "종일" : `${p.startTime}–${p.endTime}`}`;
}

/** 촬영 분류 버튼 — 우리 과 + 공통 분류 중 "촬영" (촬영 진행을 쓰지 않는 과는 없음) */
async function shootCategories(user: SessionUser) {
  if (!(await featuresFor(user)).pipeline) return [];
  const cats: any[] = await Category.find({ $and: [SHOOT_CAT_QUERY, ownOrSharedFilter(user, "teamId")], isActive: true }).select("name").sort({ order: 1, name: 1 }).limit(3).lean();
  return cats.map((c) => ({ id: String(c._id), name: c.name as string }));
}

/** "@사진과"처럼 과 이름과 맞는 @단어는 과 지정으로 떼어낸다 (부장단·관리자용). 나머지 @단어는 장소로 남김.
 *  @전체 · 여러 @과 · !참석 · !과장 · !부과장 도 함께 (부장단 — 여러 과에 일정 하나로 / 누구나 — 참석 확인) */
async function splitDept(text: string): Promise<{ text: string; dept: { id: string; name: string } | null; depts: { id: string; name: string }[]; all: boolean; rsvp: boolean; audience: "" | "heads" | "leads" }> {
  const depts: { id: string; name: string }[] = [];
  let all = false, rsvp = false, audience: "" | "heads" | "leads" = "";
  const kept: string[] = [];
  const words = text.split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) { const w = words[i];
    if (/^@(전체|전체과|모든과)$/.test(w)) { all = true; continue; }
    if (i > 0 && w === "!참석") { rsvp = true; continue; } // 첫 단어 !…는 "!제목"일 수 있어 옵션으로 안 봄
    if (i > 0 && w === "!과장") { audience = "heads"; rsvp = true; continue; }
    if (i > 0 && w === "!부과장") { audience = "leads"; rsvp = true; continue; }
    if (i > 0 && w === "!과장만") { audience = "heads"; continue; } // 참석 확인 없이 과장만 보는 일정
    if (i > 0 && w === "!부과장만") { audience = "leads"; continue; }
    if (w.startsWith("@")) { const d = await deptByName(w.slice(1)); if (d) { if (!depts.some((x) => x.id === d.id)) depts.push({ id: d.id, name: d.name }); continue; } }
    kept.push(w);
  }
  return { text: kept.join(" "), dept: depts[0] ?? null, depts, all, rsvp, audience };
}

type Scope = Awaited<ReturnType<typeof splitDept>>;
type Line = { raw: string; scope: Scope; p: QuickParsed; bad: string };
const MANY_MAX = 30;

/** 한 줄 읽기 — bad가 비어 있으면 등록할 수 있는 줄 */
async function readLine(raw: string): Promise<Line> {
  const scope = await splitDept(raw);
  const p = parseKst(scope.text);
  const bad = !p.dateFound && p.allDay ? "날짜나 시간이 없어요" : !p.title ? "제목이 없어요" : !p.allDay && p.endTime <= p.startTime ? "끝나는 시각이 시작보다 빨라요" : "";
  return { raw, scope, p, bad };
}
const scopeLine = (s: Scope) => s.audience ? `👔 부장단·${s.audience === "heads" ? "과장" : "과장·부과장"} 모임` : s.all ? "🏢 전체 과" : s.depts.length > 1 ? `🏢 ${esc(s.depts.map((d) => d.name).join("·"))}` : s.dept ? `🏢 ${esc(s.dept.name)}` : "";

/** 등록 전 확인 메시지 — 한 줄이면 자세히, 여러 줄이면 목록으로. 등록할 줄이 없으면 안내 글 */
async function quickPrompt(user: SessionUser, rawText: string, remind = false): Promise<TgReply> {
  const raws = rawText.split("\n").map((l) => l.trim()).filter(Boolean);
  if (raws.length > MANY_MAX) return `❌ 한 번에 최대 ${MANY_MAX}건까지 등록할 수 있어요. (보낸 건수: ${raws.length}건)\n나눠서 보내주세요.`;
  const lines = await Promise.all(raws.map(readLine));
  const good = lines.filter((l) => !l.bad);
  if (lines.length === 1 && !good.length) {
    const { p } = lines[0];
    // 날짜도 시간도 없는 말(인사 등)은 등록 제안을 하지 않는다
    if (!p.dateFound && p.allDay) return "✍️ 일정을 등록하려면 날짜나 시간을 같이 적어주세요.\n예) 내일 오후 3시~5시 촬영 연습\n여러 개는 줄을 바꿔 한 번에 보내도 돼요.\n\n명령어 안내는 /도움말";
    if (!p.title) return "🤔 무엇을 등록할지 제목도 같이 적어주세요.\n예) 내일 오후 3시~5시 촬영 연습\n\n명령어 안내는 /도움말";
    return "❌ 종료 시각이 시작보다 빨라요. 다시 적어주세요.";
  }
  if (!good.length) return "✍️ 날짜나 시간을 알아본 줄이 없어요. 줄마다 날짜를 같이 적어 주세요.\n예)\n1/5 개강 브리핑\n1/8 14-16 리허설\n\n명령어 안내는 /도움말";

  const cats = await shootCategories(user);
  const shootRow: TgButton[] = cats.map((c) => ({ text: `📸 ${c.name.length > 12 ? c.name.slice(0, 12) + "…" : c.name}`, data: `qa:s:${c.id}` }));
  // 부장단·관리자는 과가 여럿이면 과를 정해야 과 일정을 만들 수 있다
  // 직급으로 판단 — 부장단도 '부장단' 소속(teamId)이 생겼으므로 teamId로 보면 안 된다
  const orgUser = ["admin", "manager", "deputy", "secretary"].includes(user.role);
  const depts = (await getDepts()).filter((d) => d.name !== BOARD_TEAM_NAME);
  // 부장단이 과를 안 적었으면 — [👔 부장단만] [🏢 전체 과] 중에서 고르게 (기본값을 정하지 않고 매번 고름)
  const askScope = orgUser && depts.length > 1 && good.every((l) => !l.scope.dept && !l.scope.all && !l.scope.audience);
  const many = lines.length > 1;
  const buttons: TgButton[][] = [
    askScope
      ? [{ text: "🔒 개인 일정", data: "qa:p" }]
      : [{ text: "🔒 개인 일정", data: "qa:p" }, { text: "📅 과 일정", data: "qa:t" }],
    ...(askScope ? [[{ text: "👔 부장단만", data: "qa:t" }, { text: "🏢 전체 과", data: "qa:a" }]] : []),
    ...(shootRow.length ? [shootRow] : []),
    [{ text: "취소", data: "qa:x" }],
  ];
  const deptHint = askScope
    ? `\n\n💡 <b>👔 부장단만</b>은 부장단 달력에만, <b>🏢 전체 과</b>는 모든 과 달력에 올라가고 각 과 과장·부과장에게 알림이 가요(과원은 과장이 우리 과로 가져오면). 몇 과만이면 <b>@${esc(depts[0].name)} @${esc(depts[1]?.name ?? depts[0].name)}</b>, 참석 확인은 <b>!참석</b> (부장단·과장만 <b>!과장</b>)을 붙여 다시 보내요.`
    : "";
  const top = remind ? "⏰ <b>아까 보낸 글이 아직 등록되지 않았어요</b>" : "📝 <b>아직 등록 전이에요</b>";
  const ask = `👇 어디에 올릴지 눌러야 등록돼요.${shootRow.length ? " 📸 촬영은 촬영 후 진행 버튼이 와요." : ""}`;
  if (!many) {
    const { p, scope } = good[0];
    const note = p.dateFound ? "" : "\n(날짜를 안 적어서 오늘로 잡았어요)";
    return {
      text: `${top}\n\n<b>${esc(p.title)}</b>\n📅 ${label(p)}${p.location ? `\n📍 ${esc(p.location)}` : ""}${scopeLine(scope) ? `\n${scopeLine(scope)}` : ""}${scope.rsvp ? "\n🙋 참석 확인" : ""}${note}\n\n${ask}${deptHint}`,
      html: true, buttons,
    };
  }
  const rows = lines.map((l, i) => l.bad
    ? `${i + 1}. ⚠️ ${l.bad} — <i>${esc(l.raw.slice(0, 40))}</i>`
    : `${i + 1}. <b>${esc(l.p.title)}</b> · ${label(l.p)}${l.p.location ? ` · 📍${esc(l.p.location)}` : ""}${scopeLine(l.scope) ? ` · ${scopeLine(l.scope)}` : ""}${l.scope.rsvp ? " · 🙋" : ""}`);
  const badN = lines.length - good.length;
  return {
    text: `${top} — ${good.length}건\n\n${rows.join("\n")}${badN ? `\n\n⚠️ 표시 ${badN}줄은 빼고 등록해요. 고쳐서 따로 보내 주세요.` : ""}\n\n${ask}${deptHint}`,
    html: true, buttons,
  };
}

/** 1:1 대화방의 / 없는 문장 — 줄을 바꿔 여러 개를 보내면 한 번에 */
export async function handleQuickText(user: SessionUser, rawText: string): Promise<TgReply> {
  if (/^(매주|고정)\s/.test(rawText.trim())) return handleWeeklyText(user, rawText); // 매주 반복 → 고정 일정
  const r = await quickPrompt(user, rawText);
  // 과 지정까지 원문 그대로 보관 (버튼 누를 때 다시 해석) — 하루 동안, 안 누르면 한 번 다시 알려 준다
  if (typeof r !== "string" && r.buttons) await setDraft(user.id, { kind: "text", text: rawText, at: new Date() });
  return r;
}

/** 버튼을 안 눌러 등록되지 않은 글 — 10분 넘게 그대로면 한 번 다시 알려 준다 (30분마다, 밤에는 쉬고 아침에) */
export async function remindQuickDrafts(now = new Date()): Promise<number> {
  const h = new Date(now.getTime() + KST).getUTCHours();
  if (h >= 22 || h < 7) return 0;
  const waiting: any[] = await User.find({
    status: "active", telegramChatId: { $nin: [null, ""] }, "tgDraft.kind": "text", "tgDraft.reminded": { $ne: true },
    "tgDraft.at": { $lte: new Date(now.getTime() - 10 * 60_000), $gte: new Date(now.getTime() - 20 * 3600_000) },
  }).select("telegramChatId tgDraft").limit(50).lean();
  let sent = 0;
  for (const u of waiting) {
    // 먼저 표시 — 겹쳐 불려도 한 번만
    const got = await User.updateOne({ _id: u._id, "tgDraft.kind": "text", "tgDraft.at": u.tgDraft.at, "tgDraft.reminded": { $ne: true } }, { $set: { "tgDraft.reminded": true } });
    if (!got.modifiedCount) continue;
    const linked = await findLinkedUser(String(u.telegramChatId));
    if (!linked || linked.user.id !== String(u._id)) continue;
    const r = await quickPrompt(linked.user, String(u.tgDraft.text ?? ""), true);
    if (typeof r === "string" || !r.buttons) continue;
    if (await sendTelegram(String(u.telegramChatId), r.text, { html: true, buttons: r.buttons })) sent++;
  }
  return sent;
}

/** qa:… */
export async function handleQuickCallback(p: { user: SessionUser; chatId: string; messageId: number; callbackId: string; data: string }) {
  const [, kind, catId] = p.data.split(":");
  if (kind === "x") {
    await clearDraft(p.user.id);
    await answerCallback(p.callbackId);
    await editTelegramMessage(p.chatId, p.messageId, "↩ 등록하지 않았어요.");
    return;
  }
  const draft = await getDraft(p.user.id);
  if (!draft || draft.kind !== "text") {
    await answerCallback(p.callbackId, "시간이 지나 등록 대기가 끝났어요. 다시 보내주세요.");
    await editTelegramMessage(p.chatId, p.messageId, "⌛ 등록 대기 시간이 지났어요. 문장을 다시 보내주세요.");
    return;
  }
  await clearDraft(p.user.id); // 두 번 눌러도 한 번만 등록
  await answerCallback(p.callbackId);

  let cat: { id: string; name: string } | null = null;
  if (kind === "s") cat = (await shootCategories(p.user)).find((x) => x.id === catId) ?? null;
  const one = async (raw: string): Promise<TgReply> => {
    const l = await readLine(raw);
    if (l.bad) return `❌ ${l.bad}`;
    const d = toDates(l.p);
    if (kind === "p") return createPersonalCore(p.user, { title: l.p.title, ...d, location: l.p.location });
    const s = l.scope;
    return createTaskCore(p.user, { title: l.p.title, ...d, location: l.p.location, categoryId: cat?.id ?? null, catLabel: cat?.name ?? "", pipelineOn: kind === "s", teamName: s.dept?.name,
      wideAll: s.all || kind === "a", teamNames: s.depts.map((x) => x.name), rsvpOn: s.rsvp, audience: s.audience }); // qa:a = 🏢 전체 과 버튼
  };
  const raws = draft.text.split("\n").map((l) => l.trim()).filter(Boolean);
  let reply: TgReply;
  if (raws.length > 1) {
    const good: string[] = [];
    for (const r of raws) if (!(await readLine(r)).bad) good.push(r); // 못 읽은 줄은 미리 알렸으니 빼고
    reply = await createMany(p.user, good.join("\n"), one);
  } else reply = await one(raws[0] ?? "");
  const r = typeof reply === "string" ? { text: reply } : reply;
  await editTelegramMessage(p.chatId, p.messageId, r.text, { html: typeof reply !== "string" && reply.html, buttons: typeof reply !== "string" ? reply.buttons : undefined });
}
