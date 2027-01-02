import { connectDB } from "./mongodb";
import { User } from "@/models/User";
import { Event } from "@/models/Event";
import { Directive } from "@/models/Directive";
import { WorkReport } from "@/models/WorkReport";
import { Checkup } from "@/models/Checkup";
import { getDepts } from "./dept";
import { milestoneDate } from "./eventTemplates";
import { weekStart } from "./weeklyReport";
import { notify } from "./notify";

// 부장단 주간 요약 — 월요일 아침 한 번 (lib/dailyJobs). 이번 주 마일스톤·다가오는 행사·밀린 TODO가 많은 과·
// 지난주 과장 주간 보고 제출 현황·이번 주 내 점검을 한 알림으로.
const KST = 9 * 3600_000, DAY = 86_400_000;
const md = (d: Date) => { const x = new Date(d.getTime() + KST); return `${x.getUTCMonth() + 1}/${x.getUTCDate()}`; };
const dow = (d: Date) => "일월화수목금토"[new Date(d.getTime() + KST).getUTCDay()];
const ymd = (d: Date) => new Date(d.getTime() + KST).toISOString().slice(0, 10);

export async function buildBoardWeekly(now = new Date()) {
  await connectDB();
  const from = weekStart(now), to = new Date(from.getTime() + 7 * DAY);
  const depts = await getDepts();
  const nameOf = new Map(depts.map((d) => [d.id, d.name]));

  // 이번 주 마일스톤 (안 끝난 것) · 2주 안 행사
  const evs: any[] = await Event.find({ deletedAt: null, closedAt: null }).select("title eventDate milestones onHold").lean();
  const ms: { at: Date; text: string }[] = [];
  const soon: { at: Date; text: string }[] = [];
  for (const ev of evs) {
    if (ev.onHold) continue;
    if (ev.eventDate && +ev.eventDate >= +from && +ev.eventDate < +from + 14 * DAY) soon.push({ at: ev.eventDate, text: `${md(ev.eventDate)}(${dow(ev.eventDate)}) ${ev.title}` });
    for (const m of ev.milestones ?? []) {
      if (m.done || m.visibility === "me") continue;
      const d = milestoneDate(m, ev.eventDate);
      if (d && +d >= +from && +d < +to) ms.push({ at: d, text: `${md(d)}(${dow(d)}) ${m.title} — ${ev.title}` });
    }
  }
  ms.sort((a, b) => +a.at - +b.at); soon.sort((a, b) => +a.at - +b.at);

  // 마감 지난 TODO — 과별 (직접 할 일 제외)
  const today = new Date(`${ymd(now)}T00:00:00Z`);
  const late: any[] = await Directive.aggregate([
    { $match: { kind: { $ne: "self" }, status: { $in: ["todo", "in_progress"] }, dueDate: { $ne: null, $lt: today } } },
    { $group: { _id: "$teamId", n: { $sum: 1 } } }, { $sort: { n: -1 } },
  ]);
  const lateRows = late.map((l) => ({ name: nameOf.get(String(l._id)) ?? "", n: l.n })).filter((l) => l.name);

  // 지난주 과장 주간 보고
  const lastPeriod = ymd(new Date(from.getTime() - 7 * DAY));
  const heads: any[] = await User.find({ role: "leader", status: "active", teamId: { $in: depts.map((d) => d.id) } }).select("teamId").lean();
  const sent = new Set((await WorkReport.find({ kind: "weekly", period: lastPeriod, userId: { $in: heads.map((h) => h._id) } }).select("userId").lean()).map((r: any) => String(r.userId)));
  const missing = heads.filter((h) => !sent.has(String(h._id))).map((h) => nameOf.get(String(h.teamId)) ?? "").filter(Boolean);

  const lines: string[] = [];
  lines.push(`◆ 이번 주 마일스톤 ${ms.length}건`);
  for (const m of ms.slice(0, 8)) lines.push(`  · ${m.text}`);
  if (ms.length > 8) lines.push(`  · 외 ${ms.length - 8}건`);
  if (soon.length) { lines.push(`🗓 2주 안 프로젝트 ${soon.length}건`); for (const s of soon.slice(0, 5)) lines.push(`  · ${s.text}`); }
  lines.push(lateRows.length ? `⏰ 마감 지난 TODO — ${lateRows.slice(0, 5).map((l) => `${l.name} ${l.n}`).join(" · ")}` : "⏰ 마감 지난 TODO 없음");
  lines.push(`📄 지난주 과장 주간 보고 ${heads.length - missing.length}/${heads.length}${missing.length ? ` — 안 낸 과: ${missing.slice(0, 8).join(", ")}` : ""}`);
  return { from, to, lines, title: `📊 이번 주 문화부 한눈에 (${md(from)}~${md(new Date(to.getTime() - DAY))})` };
}

/** 부장단(부장·총교관·서무)에게 보내기 — 사람마다 이번 주 내 점검을 덧붙인다 */
export async function sendBoardWeekly(now = new Date()) {
  const base = await buildBoardWeekly(now);
  const board: any[] = await User.find({ role: { $in: ["manager", "deputy", "secretary"] }, status: "active" }).select("_id").lean();
  for (const u of board) {
    const cks: any[] = await Checkup.find({ status: "scheduled", startAt: { $gte: base.from, $lt: base.to }, $or: [{ hostId: u._id }, { guestId: u._id }] })
      .populate("hostId", "name").populate("guestId", "name").sort({ startAt: 1 }).lean();
    const mine = cks.length
      ? [`📋 이번 주 내 점검 ${cks.length}건`, ...cks.slice(0, 6).map((c) => `  · ${md(c.startAt)}(${dow(c.startAt)}) ${String(c.hostId?._id) === String(u._id) ? c.guestId?.name ?? "" : `${c.hostId?.name ?? ""} (받음)`}`)]
      : [];
    await notify([u._id], { type: "info", title: base.title, body: [...base.lines, ...mine].join("\n"), link: "/home" });
  }
  return board.length;
}
