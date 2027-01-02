import { BOARD_TEAM_NAME } from "./dept";
import { Task } from "@/models/Task";
import { Team } from "@/models/Team";
import { Reservation } from "@/models/Reservation";
import { Absence } from "@/models/Absence";
import "@/models/Resource";
import "@/models/User";
import { sendTelegram, telegramEnabled, esc } from "./telegram";
import { section } from "./tgCard";
import { ABSENCE_LABEL, type AbsenceType } from "./absenceTypes";
import { rsvpSummary } from "./rsvp";
import { CONFIRMED } from "./certainty";
import { Deck } from "@/models/Deck";
import { aliveDecks } from "./decks";

// 과 그룹방 아침 브리핑 — 오늘 일정·장비 대여·부재 요약 (월요일은 이번 주 일정까지).
// 9시 정각에 맞추려고 여러 곳에서 부른다: GitHub Actions 8:57·9:07 실행(/api/cron/frequent), Vercel 하루 1번 크론(/api/cron/reminders, 9시대 아무 때).
// 과마다 보낸 날(briefedOn)을 먼저 원자적으로 표시하고 보내서, 몇 번 불려도 하루 한 번만 간다. KST 9시 전에는 보내지 않는다.
export const BRIEF_HOUR = 9;

const kstNow = () => new Date(Date.now() + 9 * 3600_000);
const kstDateKey = (k: Date) => `${k.getUTCFullYear()}-${String(k.getUTCMonth() + 1).padStart(2, "0")}-${String(k.getUTCDate()).padStart(2, "0")}`;

/** 9시 조금 전에 불렸으면 9시까지 기다린다 (최대 waitMaxMs). 9시가 지났으면 바로. 너무 이르면 false */
export async function waitForBriefTime(waitMaxMs = 4 * 60_000): Promise<boolean> {
  const k = kstNow();
  const target = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate(), BRIEF_HOUR);
  const gap = target - k.getTime();
  if (gap <= 0) return true;
  if (gap > waitMaxMs) return false;
  await new Promise((r) => setTimeout(r, gap + 1000));
  return true;
}

export async function sendTeamBriefs(): Promise<number> {
  if (!telegramEnabled()) return 0;
  const kst = kstNow();
  if (kst.getUTCHours() < BRIEF_HOUR || kst.getUTCHours() >= 12) return 0; // 아침에만 (늦은 실행이 오후에 보내지 않게)
  const today = kstDateKey(kst);
  const start = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) - 9 * 3600_000);
  const end = new Date(start.getTime() + 86_400_000);

  const teams: any[] = await Team.find({ isActive: true, telegramChatId: { $nin: ["", null] }, briefedOn: { $ne: today } })
    .select("name telegramChatId")
    .lean();
  const kstDay = kst.getUTCDay();
  const kstDow = ["일", "월", "화", "수", "목", "금", "토"][kstDay];
  const isMonday = kstDay === 1;
  const weekEnd = new Date(start.getTime() + 7 * 86_400_000); // 월~일
  const fmtT = (d: Date) =>
    new Date(d).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false });
  const dowOf = (d: Date) => ["일", "월", "화", "수", "목", "금", "토"][new Date(new Date(d).getTime() + 9 * 3600_000).getUTCDay()];

  let briefed = 0;
  for (const team of teams) {
    // 먼저 "오늘 보냄"으로 표시 — 동시에 불린 다른 크론이 같은 과에 또 보내지 않게
    const claimed = await Team.updateOne({ _id: team._id, briefedOn: { $ne: today } }, { $set: { briefedOn: today } });
    if (claimed.modifiedCount === 0) continue;

    // 팀별 읽기 쿼리는 서로 독립 — 병렬로 묶어 라운드트립 단축 (전송만 순차: 텔레그램 rate limit 보호)
    const [dayTasks, dayResv, weekTasks, dayAbs]: any[][] = await Promise.all([
      Task.find({ ...CONFIRMED, teamIds: team._id, startDate: { $lt: end }, endDate: { $gt: start } })
        .sort({ allDay: -1, startDate: 1 }).limit(12).select("title allDay startDate status rsvp").lean(),
      Reservation.find({ teamId: team._id, status: "booked", startAt: { $lt: end }, endAt: { $gt: start } })
        .populate("resourceId", "name").populate("reservedBy", "name").sort({ startAt: 1 }).limit(12).lean(),
      isMonday
        ? Task.find({ ...CONFIRMED, teamIds: team._id, startDate: { $lt: weekEnd }, endDate: { $gt: end } })
            .sort({ startDate: 1 }).limit(20).select("title allDay startDate").lean()
        : Promise.resolve([] as any[]),
      Absence.find({ teamId: team._id, startDate: { $lt: end }, endDate: { $gte: start } })
        .populate("userId", "name").limit(12).lean(),
    ]);

    // 월요일 주간 섹션 — 오늘 이후 요일별 일정
    let weekSection = "";
    if (isMonday && weekTasks.length > 0) {
      weekSection = section(`🗓 이번 주 일정 ${weekTasks.length}건`, weekTasks.map((t) =>
        `${dowOf(t.startDate)} ${t.allDay ? "종일" : fmtT(t.startDate)}  ${esc(t.title)}`));
    }

    // 일정이 없는 날도 짧게 보낸다 — 안 오면 등록이 잘못된 건지 알 수 없어서
    const empty = dayTasks.length === 0 && dayResv.length === 0 && !weekSection;

    // 오늘 모임에 붙여 둔 우리 과 발표 자료 (과장단 자료는 부장단 방에만)
    const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
    const decks: any[] = base && dayTasks.length ? await Deck.find({ ...aliveDecks(), ...(team.name === BOARD_TEAM_NAME ? { $and: [{ $or: [{ teamId: team._id }, { scope: { $in: ["heads", "leads"] } }] }] } : { teamId: team._id, scope: { $nin: ["heads", "leads"] } }), taskId: { $in: dayTasks.map((t) => t._id) } }).select("title taskId").sort({ createdAt: 1 }).limit(10).lean() : [];

    const taskLines = dayTasks.map((t) => {
      const r = rsvpSummary(t.rsvp, undefined, undefined, String(team._id)); // 과별 묻기면 이 과 몫
      const rsvpPart = !r ? "" : r.allYes ? `\n      👥 전원 참석 (${r.total}명)` : `\n      👥 참석 ${r.yes} · 불참 ${r.no}${r.maybe ? ` · 미정 ${r.maybe}` : ""} · 미응답 ${r.none}`;
      return `${t.allDay ? "종일" : fmtT(t.startDate)}  ${esc(t.title)}${t.status === "done" ? " ✔" : ""}${rsvpPart}${decks.filter((d) => String(d.taskId) === String(t._id)).map((d) => `\n      📽️ <a href="${base}/decks/${String(d._id)}">${esc(d.title)}</a>`).join("")}`;
    });
    const resvLines = dayResv.map((r) =>
      `${esc(r.resourceId?.name ?? "?")}  ${fmtT(r.startAt)}~${fmtT(r.endAt)}${r.reservedBy?.name ? ` · ${esc(r.reservedBy.name)}` : ""}`);
    // 카드 모양 — 머리(브리핑·날짜) + 묶음별 인용 블록 (lib/tgCard.ts)
    const text = [
      `☀️ ${isMonday ? "주간" : "오늘"} 브리핑 · ${kst.getUTCMonth() + 1}/${kst.getUTCDate()} (${kstDow})\n<b>${esc(team.name)}</b>`,
      section(`📅 오늘 일정 ${dayTasks.length}건`, taskLines),
      section(`📦 장비 대여 ${dayResv.length}건`, resvLines),
      weekSection,
      empty ? "오늘은 예정된 일정·장비 대여가 없어요." : "",
    ].filter(Boolean).join("\n\n");
    if (await sendTelegram(team.telegramChatId, text, { html: true })) briefed += 1;
    else await Team.updateOne({ _id: team._id }, { $set: { briefedOn: "" } }); // 보내기 실패 — 다음 실행에서 다시
  }
  return briefed;
}
