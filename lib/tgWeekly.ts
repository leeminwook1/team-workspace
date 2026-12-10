import { User } from "@/models/User";
import { PersonalEvent } from "@/models/PersonalEvent";
import { Task } from "@/models/Task";
import { esc, sendTelegram, answerCallback, editTelegramMessage, telegramEnabled, type TgButton } from "./telegram";
import { getDraft, setDraft, clearDraft } from "./tgDraft";
import { cleanWeeklyBusy, daysLabel, expandWeekly, type WeeklyBusy } from "./weeklyBusy";
import type { TgReply } from "./telegramCommands";
import type { SessionUser } from "./permissions";
import { CONFIRMED } from "./certainty";

// 1) 일요일 저녁 "다음 주 일정 확인" — 다음 주(월~일) 내 개인 일정·담당 일정·고정 일정을 모아 보내고,
//    빠진 일정은 한 줄로 답장하면 "그냥 쓰기"(lib/tgQuick)로 바로 등록된다.
// 2) "매주 화 목 19-22 알바" 처럼 매주/고정으로 시작하는 문장 → 고정 일정 추가 (콜백 wb:ok / wb:x)

const KST = 9 * 3600_000;
const DAY = 86_400_000;
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
const pad = (n: number) => String(n).padStart(2, "0");

/** 일요일 18~22시(KST) 실행분에서 — 사람마다 한 주 한 번. 보낸 사람 수 */
export async function sendWeeklyChecks(now = new Date()) {
  if (!telegramEnabled()) return 0;
  const k = new Date(now.getTime() + KST);
  if (k.getUTCDay() !== 0 || k.getUTCHours() < 18 || k.getUTCHours() > 22) return 0;
  const key = `${k.getUTCFullYear()}-${pad(k.getUTCMonth() + 1)}-${pad(k.getUTCDate())}`;
  const from = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + 1) - KST); // 다음 월요일 0시 (KST)
  const to = new Date(from.getTime() + 7 * DAY);

  const users: any[] = await User.find({
    status: "active", telegramChatId: { $ne: "" }, "notifyPrefs.plan": { $ne: false }, weeklyCheckSent: { $ne: key },
  }).select("name telegramChatId weeklyBusy").lean();
  let count = 0;
  for (const u of users) {
    // 보낸 표시 먼저 — 겹쳐 불려도 한 번만
    const claim = await User.updateOne({ _id: u._id, weeklyCheckSent: { $ne: key } }, { $set: { weeklyCheckSent: key } });
    if (claim.modifiedCount === 0) continue;
    const text = await weekText(String(u._id), u.weeklyBusy ?? [], from, to);
    const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
    const buttons: TgButton[][] = base ? [[{ text: "📅 개인 일정 열기", url: `${base}/personal` }]] : [];
    if (await sendTelegram(u.telegramChatId, text, { html: true, buttons })) count += 1;
  }
  return count;
}

/** 다음 주 목록 — 날마다 개인 일정·담당 일정·고정 일정 */
async function weekText(userId: string, weekly: WeeklyBusy[], from: Date, to: Date) {
  const [pes, tasks]: any[][] = await Promise.all([
    PersonalEvent.find({ userId, startDate: { $lt: to }, endDate: { $gte: new Date(from.getTime() - DAY) } }).select("title startDate endDate allDay").sort({ startDate: 1 }).lean(),
    Task.find({ ...CONFIRMED,  assignees: userId, startDate: { $lt: to }, endDate: { $gte: new Date(from.getTime() - DAY) }, status: { $ne: "done" } }).select("title startDate endDate allDay").sort({ startDate: 1 }).lean(),
  ]);
  const days: string[][] = Array.from({ length: 7 }, () => []);
  const hm = (d: Date) => { const x = new Date(+d + KST); return `${pad(x.getUTCHours())}:${pad(x.getUTCMinutes())}`; };
  // 종일 = UTC 자정 저장(날짜만 의미) / 시간 지정 = KST 기준 그날
  const put = (x: any, mark: string) => {
    for (let i = 0; i < 7; i++) {
      const dayStart = +from + i * DAY;
      let on: boolean;
      if (x.allDay) {
        const dayUtc = dayStart + KST; // 그 날짜의 UTC 자정
        on = +new Date(x.startDate) <= dayUtc && dayUtc <= +new Date(x.endDate);
      } else {
        on = +new Date(x.startDate) < dayStart + DAY && +new Date(x.endDate) > dayStart;
      }
      if (on) days[i].push(`${mark}${x.allDay ? "종일" : `${hm(x.startDate)}–${hm(x.endDate)}`} ${esc(x.title)}`);
    }
  };
  for (const p of pes) put(p, "🔒 ");
  for (const t of tasks) put(t, "👤 ");
  for (const w of expandWeekly(weekly, from, to)) {
    const i = Math.floor((+w.start - +from) / DAY);
    if (i >= 0 && i < 7) days[i].push(`🔁 ${hm(w.start)}–${hm(w.end)} ${esc(w.label || "고정 일정")}`);
  }

  const md = (i: number) => { const d = new Date(+from + i * DAY + KST); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${DOW[d.getUTCDay()]})`; };
  const lines = [`🗓 <b>다음 주 내 일정</b> · ${md(0)} ~ ${md(6)}`, ""];
  const empty: string[] = [];
  days.forEach((list, i) => {
    if (list.length === 0) { empty.push(DOW[(i + 1) % 7]); return; }
    lines.push(`<b>${md(i)}</b>`, ...list.map((s) => `  ${s}`));
  });
  if (empty.length === 7) lines.push("아직 등록된 일정이 없어요.");
  else if (empty.length) lines.push("", `비어 있는 날: ${empty.join("·")}`);
  lines.push(
    "",
    "빠진 일정이 있으면 한 줄로 답장해 주세요.",
    "예) <code>화요일 19-22 알바</code>",
    "매주 같은 시간이면 앞에 '매주': <code>매주 화 목 19-22 알바</code>",
    "",
    "🔒 개인 일정 · 👤 담당 일정 · 🔁 고정 일정 (면담·모임 날짜 추천 때 피해요)",
  );
  return lines.join("\n");
}

// ── "매주 …" 한 줄 → 고정 일정 ──

/** "매주 평일 9-18 회사" / "고정 화 목 오후 7시~10시 알바" → 패턴 (못 읽으면 null) */
export function parseWeeklyLine(raw: string): WeeklyBusy | null {
  let s = raw.trim().replace(/^(매주|고정)\s*/, "");
  const days = new Set<number>();
  for (;;) {
    const m = s.match(/^(평일|주말|매일|[월화수목금토일](?:요일)?)[\s,·/]*/);
    if (!m) break;
    const t = m[1];
    if (t === "평일") [1, 2, 3, 4, 5].forEach((d) => days.add(d));
    else if (t === "주말") [0, 6].forEach((d) => days.add(d));
    else if (t === "매일") [0, 1, 2, 3, 4, 5, 6].forEach((d) => days.add(d));
    else days.add(DOW.indexOf(t[0]));
    s = s.slice(m[0].length);
  }
  if (days.size === 0) return null;
  const T = "(오전|오후)?\\s*(\\d{1,2})(?::(\\d{2})|\\s*시(?:\\s*(반|\\d{1,2})\\s*분?)?)?";
  const m = s.match(new RegExp(`${T}\\s*[-~]\\s*${T}`));
  if (!m) return null;
  const toH = (ap: string | undefined, h: string, mm: string | undefined, half: string | undefined) => {
    let H = Number(h);
    if (ap === "오후" && H < 12) H += 12;
    if (ap === "오전" && H === 12) H = 0;
    const M = mm ? Number(mm) : half === "반" ? 30 : half ? Number(half) : 0;
    return { H, M, ap };
  };
  const a = toH(m[1], m[2], m[3], m[4]);
  const b = toH(m[5] ?? m[1], m[6], m[7], m[8]);
  if (!a.ap && a.H >= 1 && a.H <= 7) a.H += 12; // 오전/오후 없이 1~7시는 오후로 (웹 한 줄 입력과 같은 규칙)
  if (!m[5] && !a.ap && b.H < a.H && b.H + 12 > a.H && b.H + 12 < 24) b.H += 12; // "7-10" → 19–22
  if (a.H > 23 || b.H > 24 || a.M > 59 || b.M > 59) return null;
  if (b.H === 24) b.H = 0;
  const start = `${pad(a.H)}:${pad(a.M)}`, end = `${pad(b.H)}:${pad(b.M)}`;
  const label = (s.slice(0, m.index) + " " + s.slice(m.index! + m[0].length)).replace(/\s+/g, " ").trim().slice(0, 40);
  return cleanWeeklyBusy([{ label, days: Array.from(days), start, end }])[0] ?? null;
}

const patText = (w: WeeklyBusy) => `${daysLabel(w.days)} ${w.start}–${w.end}${w.end < w.start ? " (다음 날)" : ""}${w.label ? ` ${esc(w.label)}` : ""}`;

/** 1:1 대화방 "매주 …" 문장 */
export async function handleWeeklyText(user: SessionUser, text: string): Promise<TgReply> {
  const w = parseWeeklyLine(text);
  if (!w) return "🔁 고정 일정은 요일과 시간을 같이 적어주세요.\n예) 매주 화 목 19-22 알바 / 매주 평일 9-18 회사";
  await setDraft(user.id, { kind: "weekly", pattern: w, at: new Date() });
  return {
    text: `🔁 고정 일정으로 추가할까요?\n<b>${patText(w)}</b>\n\n매주 이 시간은 면담 시간 추천·모임 날짜에서 '일정 있음'으로 봐요. (달력에 하나하나 만들지 않아요)`,
    html: true,
    buttons: [[{ text: "✅ 추가", data: "wb:ok" }, { text: "취소", data: "wb:x" }]],
  };
}

/** wb:ok / wb:x */
export async function handleWeeklyCallback(p: { user: SessionUser; chatId: string; messageId: number; callbackId: string; data: string }) {
  const kind = p.data.split(":")[1];
  const draft = await getDraft(p.user.id);
  await clearDraft(p.user.id);
  if (kind !== "ok") {
    await answerCallback(p.callbackId);
    await editTelegramMessage(p.chatId, p.messageId, "↩ 추가하지 않았어요.");
    return;
  }
  if (!draft || draft.kind !== "weekly") {
    await answerCallback(p.callbackId, "시간이 지나 대기가 끝났어요. 다시 보내주세요.");
    await editTelegramMessage(p.chatId, p.messageId, "⌛ 대기 시간이 지났어요. 문장을 다시 보내주세요.");
    return;
  }
  const u: any = await User.findById(p.user.id).select("weeklyBusy").lean();
  const list = cleanWeeklyBusy(u?.weeklyBusy ?? []);
  if (list.length >= 10) {
    await answerCallback(p.callbackId, "고정 일정은 10개까지예요.");
    await editTelegramMessage(p.chatId, p.messageId, "❌ 고정 일정은 10개까지예요. 웹 '개인 일정'에서 정리해 주세요.");
    return;
  }
  const next = cleanWeeklyBusy([...list, draft.pattern]);
  await User.updateOne({ _id: p.user.id }, { $set: { weeklyBusy: next } });
  await answerCallback(p.callbackId, "추가했어요");
  await editTelegramMessage(
    p.chatId, p.messageId,
    `✅ 고정 일정 추가: <b>${patText(draft.pattern)}</b>\n\n지금 고정 일정\n${next.map((w) => `· ${patText(w)}`).join("\n")}\n\n고치거나 지우려면 웹 '개인 일정' → 🔁 고정 일정`,
    { html: true },
  );
}
