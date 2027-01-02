import { Task } from "@/models/Task";
import { Category } from "@/models/Category";
import { Minutes } from "@/models/Minutes";
import { User } from "@/models/User";
import { telegramEnabled, esc, type TgButton } from "./telegram";
import { card } from "./tgCard";
import { CONFIRMED } from "./certainty";
import { agendaLines } from "./meeting";
import { finishCard, sendMinutesMsg } from "./tgMinutes";
import { Deck } from "@/models/Deck";
import type { SessionUser } from "./permissions";
import { aliveDecks, canSeeDeck } from "./decks";

// 회의가 끝나고 30분 뒤 — 일정을 올린 사람에게 "회의록 쓰실래요?" (30분마다 크론, 한 번만)
// 대상: 분류 이름에 "회의"가 들어간 시간 지정 일정, 아직 그 일정으로 쓴 회의록이 없을 때
export async function sendMinutesPrompts(now = new Date()) {
  if (!telegramEnabled()) return 0;
  const cats: any[] = await Category.find({ name: /회의/ }).select("_id").lean();
  if (cats.length === 0) return 0;
  const tasks: any[] = await Task.find({ ...CONFIRMED, deletedAt: null,
    categoryId: { $in: cats.map((c) => c._id) },
    allDay: false,
    endDate: { $gte: new Date(now.getTime() - 3 * 3600_000), $lt: new Date(now.getTime() - 30 * 60_000) },
    "notice.minutesAt": null,
  }).select("title startDate createdBy").lean();
  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
  let count = 0;
  for (const t of tasks) {
    // 보낸 표시 먼저 — 겹쳐 불려도 한 번만
    const claim = await Task.updateOne({ _id: t._id, "notice.minutesAt": null }, { $set: { "notice.minutesAt": new Date() } });
    if (claim.modifiedCount === 0) continue;
    const wrote: any[] = await Minutes.find({ taskId: t._id, deletedAt: null }).lean();
    if (wrote.length) {
      // 적기는 했는데 아직 마치지 않았으면 — 만든 사람에게 "정리해서 보낼까요?"
      for (const m of wrote) {
        if (m.finishedAt || !(m.lines ?? []).length) continue;
        const w: any = await User.findById(m.createdBy).select("telegramChatId status").lean();
        if (!w?.telegramChatId || w.status !== "active") continue;
        const c = finishCard(m);
        if (await sendMinutesMsg(w.telegramChatId, c.text, c.buttons, { minutesId: String(m._id) })) count += 1;
      }
      continue;
    }
    const u: any = await User.findById(t.createdBy).select("telegramChatId status").lean();
    if (!u?.telegramChatId || u.status !== "active") continue;
    const buttons: TgButton[][] = base ? [[{ text: "✍️ 여기에 적기", data: `mn:t:${String(t._id)}` }, { text: "📝 화면에서 쓰기", url: `${base}/minutes?task=${String(t._id)}` }]] : [];
    const text = card({
      head: "📝 회의록 쓰실래요?",
      title: esc(t.title),
      lines: ["이 메시지에 <b>답장</b>으로 적어 보내면 회의록이 돼요. 여러 줄도 괜찮아요.", "", "<code>결정: 다음 모임은 1월 10일</code>\n<code>할 일: 포스터 시안 @홍길동 1/5</code>"],
    });
    if (await sendMinutesMsg(u.telegramChatId, text, buttons, { taskId: String(t._id) })) count += 1;
  }
  return count;
}

// 회의 당일 — 시작 무렵(시작 30분 전 ~ 시작 30분 뒤, 30분마다 크론) 올린 사람·담당자에게 "회의록은 여기서 바로"
//  · 종일 회의는 그날 아침 9시 뒤 첫 크론에. 안건이 있으면 같이 보이고, 회의록 '안건' 칸에도 미리 채워진다
export async function sendMeetingDayGuides(now = new Date()) {
  if (!telegramEnabled()) return 0;
  const cats: any[] = await Category.find({ name: /회의|모임/ }).select("_id").lean();
  if (cats.length === 0) return 0;
  const kst = new Date(now.getTime() + 9 * 3600_000);
  const dayStart = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate())); // 종일 일정은 UTC 자정에 날짜
  const tasks: any[] = await Task.find({
    ...CONFIRMED, deletedAt: null,
    categoryId: { $in: cats.map((c) => c._id) },
    "notice.meetingAt": null,
    $or: [
      { allDay: false, startDate: { $gte: new Date(now.getTime() - 30 * 60_000), $lt: new Date(now.getTime() + 30 * 60_000) } },
      ...(kst.getUTCHours() >= 9 ? [{ allDay: true, startDate: { $gte: dayStart, $lt: new Date(dayStart.getTime() + 86_400_000) } }] : []),
    ],
  }).select("title startDate allDay location agenda createdBy assignees").lean();
  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
  let count = 0;
  for (const t of tasks) {
    const claim = await Task.updateOne({ _id: t._id, "notice.meetingAt": null }, { $set: { "notice.meetingAt": new Date() } });
    if (claim.modifiedCount === 0) continue;
    if (await Minutes.exists({ taskId: t._id, deletedAt: null })) continue; // 이미 누가 쓰기 시작
    const ids = Array.from(new Set([String(t.createdBy), ...(t.assignees ?? []).map(String)]));
    const us: any[] = await User.find({ _id: { $in: ids }, status: "active", telegramChatId: { $nin: ["", null] } }).select("telegramChatId teamId role status").lean();
    if (us.length === 0) continue;
    const agenda = agendaLines(t.agenda);
    const hm = new Date(new Date(t.startDate).getTime() + 9 * 3600_000);
    const when = t.allDay ? "오늘" : `오늘 ${String(hm.getUTCHours()).padStart(2, "0")}:${String(hm.getUTCMinutes()).padStart(2, "0")}`;
    const text = card({
      head: "📝 오늘 회의 — 회의록은 여기서",
      title: esc(t.title),
      info: [`🗓 ${when}`, t.location ? `📍 ${esc(t.location)}` : null],
      lines: [
        agenda.length ? `📋 안건\n${agenda.map((l) => `  · ${esc(l)}`).join("\n")}` : null,
        "회의하면서 한 줄씩 적어 두세요. 참석한 분들과 같이 적을 수 있고, 마치면 정한 것과 맡은 일이 각자에게 가요.",
      ],
    });
    const buttons: TgButton[][] = base ? [[{ text: "📝 회의록 열기", url: `${base}/minutes?task=${String(t._id)}` }, { text: "✍️ 여기에 적기", data: `mn:t:${String(t._id)}` }]] : [];
    // 붙여 둔 발표 자료 — 볼 수 있는 사람에게만
    const decks: any[] = base ? await Deck.find({ ...aliveDecks(), taskId: t._id }).select("title teamId scope createdBy").sort({ createdAt: 1 }).lean() : [];
    for (const u of us) {
      const mine = decks.filter((d) => canSeeDeck({ id: String(u._id), role: u.role, status: u.status, teamId: u.teamId ? String(u.teamId) : null } as SessionUser, d)).slice(0, 3);
      if (await sendMinutesMsg(u.telegramChatId, text, [...buttons, ...mine.map((d) => [{ text: `📽️ ${String(d.title).slice(0, 30)}`, url: `${base}/decks/${String(d._id)}` }])], { taskId: String(t._id) })) count += 1;
    }
  }
  return count;
}
