import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { Directive } from "@/models/Directive";
import { Event } from "@/models/Event";
import { User } from "@/models/User";
import { Team } from "@/models/Team";
import { Reservation } from "@/models/Reservation";
import { Comment } from "@/models/Comment";
import "@/models/Resource";
import { json } from "@/lib/api";
import { notify } from "@/lib/notify";
import { sendTelegram, telegramEnabled, esc } from "@/lib/telegram";
import { section } from "@/lib/tgCard";
import { addInterval, RECUR_BATCH_CAP } from "@/lib/recurrence";
import { Absence } from "@/models/Absence";
import { ABSENCE_LABEL, type AbsenceType } from "@/lib/absenceTypes";
import { isRetiredDeployment } from "@/lib/deployment";
import { sendShootBriefs } from "@/lib/shootBrief";
import { sendEventDayBriefs } from "@/lib/eventBrief";
import { sendAssignmentWeekReminders } from "@/lib/assignmentReminder";
import { rsvpSummary, sendRsvpRequest, openFor } from "@/lib/rsvp";
import { sendWeeklyReports } from "@/lib/weeklyReport";
import { anyPipeQuery, activePipes } from "@/lib/pipelines";
import { sendPollReminders } from "@/lib/datePolls";
import { getDepts } from "@/lib/dept";
import { DEFAULT_STEPS, STEP_LABEL } from "@/lib/pipeline";
import { CONFIRMED } from "@/lib/certainty";

// 여러 팀의 팀장·부팀장을 한 번의 쿼리로 조회 → teamId별 사용자 id 목록 (N+1 방지)
async function leadersByTeam(teamIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (teamIds.length === 0) return map;
  const leads: any[] = await User.find({
    teamId: { $in: teamIds }, role: { $in: ["leader", "vice_leader"] }, status: "active",
  }).select("_id teamId").lean();
  for (const l of leads) {
    const key = String(l.teamId);
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(String(l._id));
  }
  return map;
}

// GET /api/cron/reminders — 오늘(KST) 마감 알림. vercel.json crons가 매일 UTC 0시(KST 9시)에 호출.
// Vercel은 CRON_SECRET 환경변수를 설정하면 Authorization: Bearer로 함께 보낸다.
export async function GET(req: Request) {
  // 옛 Vercel 프로젝트의 크론 — 같은 DB에 중복 알림을 보내지 않도록 즉시 종료
  if (isRetiredDeployment(req.headers.get("host"))) return json({ skipped: "retired deployment" });
  const secret = process.env.CRON_SECRET;
  if (secret) {
    if (req.headers.get("authorization") !== `Bearer ${secret}`) return json({ error: "unauthorized" }, 401);
  } else if (process.env.NODE_ENV === "production") {
    // 프로덕션에서 시크릿 없이 열어두지 않는다 (스팸 알림 방지)
    return json({ error: "CRON_SECRET이 설정되지 않았습니다." }, 401);
  }

  await connectDB();

  // KST 기준 오늘 [start, end)
  const kst = new Date(Date.now() + 9 * 3600_000);
  const start = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate()) - 9 * 3600_000);
  const end = new Date(start.getTime() + 86_400_000);

  // 0) 촬영 당일 아침 — 오늘 시작하는 촬영의 담당자에게 시간·장소·장비 안내
  const shoot = await sendShootBriefs(start, end);
  const shootSent = new Set(shoot.tasks);
  // 0-1) 행사 당일 아침 — 포지션 배정자에게 내 포지션·집합·촬영 주의
  const eventDay = await sendEventDayBriefs(start, end);
  // 0-2) 과제 마감 일주일 전 — 미제출 과원에게
  const asgWeek = await sendAssignmentWeekReminders(start, end);

  // 1) 오늘 마감(종료)인 미완료 업무 → 담당자에게 (텔레그램에는 [완료] 버튼)
  //    오늘 촬영 알림을 이미 받은 일정은 제외 (하루짜리 촬영이 두 번 오지 않게)
  const tasks: any[] = await Task.find({ ...CONFIRMED,  status: { $ne: "done" }, endDate: { $gte: start, $lt: end } })
    .select("title assignees")
    .lean();
  let taskNotified = 0;
  for (const t of tasks) {
    if (shootSent.has(String(t._id))) continue;
    const ids = (t.assignees ?? []).map(String);
    if (ids.length === 0) continue;
    await notify(ids, {
      type: "due",
      title: "오늘 마감인 업무가 있어요",
      body: t.title,
      link: `/calendar?task=${String(t._id)}`,
    }, { tgButtons: [[{ text: "✔ 완료 처리", data: `done:${String(t._id)}` }]] });
    taskNotified += ids.length;
  }

  // 2) 오늘 마감인 TODO → 아직 내 몫을 완료 안 한 과원에게
  const dirs: any[] = await Directive.find({ status: { $in: ["todo", "in_progress"] }, dueDate: { $gte: start, $lt: end } })
    .select("title assignments")
    .lean();
  let dirNotified = 0;
  for (const d of dirs) {
    const ids = (d.assignments ?? []).filter((a: any) => !a.done).map((a: any) => String(a.userId));
    if (ids.length === 0) continue;
    await notify(ids, { type: "due", title: "오늘 마감인 TODO가 있어요", body: d.title, link: `/directives?q=${encodeURIComponent(d.title)}` });
    dirNotified += ids.length;
  }

  // 3) 오늘 마감인 행사 할 일 → 담당자 (없으면 행사 담당자, 그것도 없으면 등록자)
  const events: any[] = await Event.find({ deletedAt: null, closedAt: null, items: { $elemMatch: { dueDate: { $gte: start, $lt: end }, status: { $ne: "done" } } } })
    .select("title items managerId createdBy")
    .lean();
  let eventNotified = 0;
  for (const ev of events) {
    // 수신자별로 할 일 제목을 묶어 1회 알림
    const byUser = new Map<string, string[]>();
    for (const it of ev.items ?? []) {
      if (!it.dueDate || it.status === "done") continue;
      const due = new Date(it.dueDate);
      if (due < start || due >= end) continue;
      const target = it.assigneeId ?? ev.managerId ?? ev.createdBy;
      if (!target) continue;
      const key = String(target);
      if (!byUser.has(key)) byUser.set(key, []);
      byUser.get(key)!.push(it.title);
    }
    for (const [uid, titles] of Array.from(byUser.entries())) {
      await notify([uid], {
        type: "due",
        title: "오늘 마감인 행사 할 일이 있어요",
        body: `${ev.title} — ${titles.slice(0, 3).join(", ")}${titles.length > 3 ? ` 외 ${titles.length - 3}건` : ""}`,
        link: `/events/${String(ev._id)}`,
      });
      eventNotified += 1;
    }
  }

  // 4) 지연 업무 — 마감(종료)이 지났는데 완료가 아닌 업무 (보류 제외, 최근 14일 내 마감분만)
  const lateFloor = new Date(start.getTime() - 14 * 86_400_000);
  const lateTasks: any[] = await Task.find({ ...CONFIRMED, 
    status: { $in: ["todo", "in_progress"] },
    endDate: { $gte: lateFloor, $lt: start },
  })
    .select("title assignees teamIds endDate")
    .sort({ endDate: 1 })
    .lean();

  // 4-1) 담당자에게 — 본인 지연 업무를 묶어 1회 알림 (수신설정 '지연'으로 별도 제어)
  const lateByUser = new Map<string, string[]>();
  for (const t of lateTasks) {
    for (const uid of (t.assignees ?? []).map(String)) {
      if (!lateByUser.has(uid)) lateByUser.set(uid, []);
      lateByUser.get(uid)!.push(t.title);
    }
  }
  let lateUserNotified = 0;
  for (const [uid, titles] of Array.from(lateByUser.entries())) {
    await notify([uid], {
      type: "late",
      title: `⚠ 마감이 지난 업무가 ${titles.length}건 있어요`,
      body: `${titles.slice(0, 3).join(", ")}${titles.length > 3 ? ` 외 ${titles.length - 3}건` : ""}`,
      link: "/calendar",
    });
    lateUserNotified += 1;
  }

  // 4-2) 팀장·부팀장에게 — 팀 지연 현황 요약 (본인 담당 건은 4-1로 이미 받으므로 제외하지 않고 요약으로 제공)
  const lateByTeam = new Map<string, string[]>();
  for (const t of lateTasks) {
    for (const tid of (t.teamIds ?? []).map(String)) {
      if (!lateByTeam.has(tid)) lateByTeam.set(tid, []);
      lateByTeam.get(tid)!.push(t.title);
    }
  }
  const lateLeadsByTeam = await leadersByTeam(Array.from(lateByTeam.keys()));
  let lateLeadNotified = 0;
  for (const [tid, titles] of Array.from(lateByTeam.entries())) {
    const ids = lateLeadsByTeam.get(tid) ?? [];
    if (ids.length === 0) continue;
    await notify(ids, {
      type: "late",
      title: `⚠ 우리 팀 지연 업무 ${titles.length}건`,
      body: `${titles.slice(0, 3).join(", ")}${titles.length > 3 ? ` 외 ${titles.length - 3}건` : ""}`,
      link: "/team",
    });
    lateLeadNotified += ids.length;
  }

  // 5) 미반납 장비 — 종료가 지났는데 반납 안 된 예약 → 예약자에게 [반납 처리] 버튼과 함께 (최근 7일분)
  const overdueResv: any[] = await Reservation.find({
    status: "booked",
    endAt: { $gte: new Date(start.getTime() - 7 * 86_400_000), $lt: new Date(Date.now() - 10 * 60_000) },
  })
    .populate("resourceId", "name")
    .select("resourceId reservedBy endAt")
    .sort({ endAt: 1 })
    .lean();
  const resvByUser = new Map<string, { name: string; rid: string }[]>();
  for (const r of overdueResv) {
    const uid = String(r.reservedBy);
    if (!resvByUser.has(uid)) resvByUser.set(uid, []);
    resvByUser.get(uid)!.push({ name: r.resourceId?.name ?? "장비", rid: String(r._id) });
  }
  let overdueResvNotified = 0;
  for (const [uid, items] of Array.from(resvByUser.entries())) {
    await notify([uid], {
      type: "reservation",
      title: `📦 미반납 장비가 ${items.length}건 있어요`,
      body: items.slice(0, 5).map((i) => i.name).join(", ") + (items.length > 5 ? ` 외 ${items.length - 5}건` : ""),
      link: "/resources",
    }, { tgButtons: items.slice(0, 5).map((i) => [{ text: `✅ ${i.name} 반납 처리`, data: `ret:${i.rid}` }]) });
    overdueResvNotified += 1;
  }

  // 5-1) 내일 수령 예약 사전 알림 — 예약자에게 (당일 아침에 미리 준비)
  const tomorrowResv: any[] = await Reservation.find({
    status: "booked",
    startAt: { $gte: end, $lt: new Date(end.getTime() + 86_400_000) },
  }).populate("resourceId", "name").select("resourceId reservedBy startAt").sort({ startAt: 1 }).lean();
  const pickupByUser = new Map<string, string[]>();
  for (const r of tomorrowResv) {
    const uid = String(r.reservedBy);
    if (!pickupByUser.has(uid)) pickupByUser.set(uid, []);
    pickupByUser.get(uid)!.push(r.resourceId?.name ?? "장비");
  }
  let pickupNotified = 0;
  for (const [uid, names] of Array.from(pickupByUser.entries())) {
    await notify([uid], {
      type: "reservation",
      title: `📦 내일 수령할 장비 예약이 ${names.length}건 있어요`,
      body: names.slice(0, 5).join(", ") + (names.length > 5 ? ` 외 ${names.length - 5}건` : ""),
      link: "/resources",
    });
    pickupNotified += 1;
  }

  // 6) 팀 그룹방 아침 브리핑 — 그룹 챗 ID를 등록한 팀에 오늘 일정·장비 대여 요약
  let briefed = 0;
  if (telegramEnabled()) {
    const teams: any[] = await Team.find({ isActive: true, telegramChatId: { $nin: ["", null] } })
      .select("name telegramChatId")
      .lean();
    const kstDay = new Date(Date.now() + 9 * 3600_000).getUTCDay();
    const kstDow = ["일", "월", "화", "수", "목", "금", "토"][kstDay];
    const isMonday = kstDay === 1;
    const weekEnd = new Date(start.getTime() + 7 * 86_400_000); // 월~일
    const fmtT = (d: Date) =>
      new Date(d).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false });
    const dowOf = (d: Date) => ["일", "월", "화", "수", "목", "금", "토"][new Date(new Date(d).getTime() + 9 * 3600_000).getUTCDay()];
    for (const team of teams) {
      // 팀별 읽기 쿼리는 서로 독립 — 병렬로 묶어 라운드트립 단축 (전송만 순차: 텔레그램 rate limit 보호)
      const [dayTasks, dayResv, weekTasks, dayAbs]: any[][] = await Promise.all([
        Task.find({ ...CONFIRMED,  teamIds: team._id, startDate: { $lt: end }, endDate: { $gt: start } })
          .sort({ allDay: -1, startDate: 1 }).limit(12).select("title allDay startDate status rsvp").lean(),
        Reservation.find({ teamId: team._id, status: "booked", startAt: { $lt: end }, endAt: { $gt: start } })
          .populate("resourceId", "name").populate("reservedBy", "name").sort({ startAt: 1 }).limit(12).lean(),
        isMonday
          ? Task.find({ ...CONFIRMED,  teamIds: team._id, startDate: { $lt: weekEnd }, endDate: { $gt: end } })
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
      const empty = dayTasks.length === 0 && dayResv.length === 0 && dayAbs.length === 0 && !weekSection;

      const taskLines = dayTasks.map((t) => {
        const r = rsvpSummary(t.rsvp, undefined, undefined, String(team._id ?? team.id)); // 과별 묻기면 이 과 몫
        const rsvpPart = !r ? "" : r.allYes ? `\n      👥 전원 참석 (${r.total}명)` : `\n      👥 참석 ${r.yes} · 불참 ${r.no}${r.maybe ? ` · 미정 ${r.maybe}` : ""} · 미응답 ${r.none}`;
        return `${t.allDay ? "종일" : fmtT(t.startDate)}  ${esc(t.title)}${t.status === "done" ? " ✔" : ""}${rsvpPart}`;
      });
      const resvLines = dayResv.map((r) =>
        `${esc(r.resourceId?.name ?? "?")}  ${fmtT(r.startAt)}~${fmtT(r.endAt)}${r.reservedBy?.name ? ` · ${esc(r.reservedBy.name)}` : ""}`);
      // 카드 모양 — 머리(브리핑·날짜) + 묶음별 인용 블록 (lib/tgCard.ts)
      const text = [
        `☀️ ${isMonday ? "주간" : "오늘"} 브리핑 · ${kst.getUTCMonth() + 1}/${kst.getUTCDate()} (${kstDow})\n<b>${esc(team.name)}</b>`,
        section(`🏖 부재 ${dayAbs.length}명`, dayAbs.map((a) => `${esc(a.userId?.name ?? "?")} · ${ABSENCE_LABEL[a.type as AbsenceType] ?? a.type}`)),
        section(`📅 오늘 일정 ${dayTasks.length}건`, taskLines),
        section(`📦 장비 대여 ${dayResv.length}건`, resvLines),
        weekSection,
        empty ? "오늘은 예정된 일정·장비 대여·부재가 없어요." : "",
      ].filter(Boolean).join("\n\n");
      if (await sendTelegram(team.telegramChatId, text, { html: true })) briefed += 1;
    }
  }

  // 6-0) 월요일 — 주간 촬영 보고 (지난주 촬영 + 이번 주 예정) → 과장·부과장
  const weeklySent = new Date(Date.now() + 9 * 3600_000).getUTCDay() === 1 ? await sendWeeklyReports() : 0;

  // 6-1) 모임 참석 확인 — 오늘이 응답 마감인데 아직 답하지 않은 사람에게 재알림 (하루 1번)
  const rsvpDue: any[] = await Task.find({ ...CONFIRMED, 
    "rsvp.on": true, "rsvp.deadline": { $gte: start, $lt: end },
    $or: [{ "rsvp.remindedAt": null }, { "rsvp.remindedAt": { $lt: start } }],
  }).select("title startDate allDay location rsvp").lean();
  let rsvpReminded = 0;
  for (const t of rsvpDue) {
    const answered = new Set((t.rsvp.responses ?? []).map((r: any) => String(r.userId)));
    // 과별 묻기(공동 촬영)면 묻는 중인 과 사람만
    const pending = (t.rsvp.targets ?? []).map(String).filter((id: string) => !answered.has(id) && openFor(t.rsvp, id));
    await sendRsvpRequest(t, pending, { reminder: true });
    await Task.updateOne({ _id: t._id }, { $set: { "rsvp.remindedAt": new Date() } });
    rsvpReminded += pending.length;
  }

  // 7) 소프트 삭제된 행사·업무 완전 삭제 (30일 경과분) + 고아 댓글·오래된 취소 예약 정리
  const softCut = new Date(Date.now() - 30 * 86_400_000);
  // 완전 삭제하는 행사의 자료 파일도 저장소에서 지운다 (원본 + 썸네일)
  const gone: any[] = await Event.find({ deletedAt: { $lt: softCut }, "files.pathname": { $nin: ["", null] } }).select("files.pathname").lean();
  const paths = gone.flatMap((e) => (e.files ?? []).map((f: any) => f.pathname).filter(Boolean));
  if (paths.length && process.env.BLOB_READ_WRITE_TOKEN) {
    const { del } = await import("@vercel/blob");
    await del([...paths, ...paths.map((p: string) => `thumbs/${p.replace(/\.(png|webp|jpe?g)$/i, "")}.jpg`)]).catch(() => {});
  }
  const purge = await Event.deleteMany({ deletedAt: { $lt: softCut } });
  // 업무 완전삭제 전에 id를 모아 댓글까지 함께 정리 (고아 댓글 방지)
  const toPurge: any[] = await Task.find({ deletedAt: { $ne: null, $lt: softCut } }).select("_id").lean();
  const purgeIds = toPurge.map((t) => t._id);
  const purgeTasks = purgeIds.length > 0
    ? await Task.deleteMany({ _id: { $in: purgeIds } })
    : { deletedCount: 0 };
  let purgedComments = 0;
  if (purgeIds.length > 0) {
    purgedComments = (await Comment.deleteMany({ taskId: { $in: purgeIds } })).deletedCount ?? 0;
  }
  // 취소된 예약 90일 경과분 정리 (반납 완료는 이력·통계용으로 보존)
  const purgedResv = (await Reservation.deleteMany({
    status: "cancelled", updatedAt: { $lt: new Date(Date.now() - 90 * 86_400_000) },
  })).deletedCount ?? 0;

  // 8) 반복 일정 롤링 연장 — 한 번에 60개 상한으로 잘렸던 시리즈를 이어서 생성
  let recurExtended = 0;
  const horizon = new Date(Date.now() + 90 * 86_400_000); // 90일 앞까지만 미리 생성
  const seriesIds: any[] = await Task.distinct("recurrenceId", {
    recurrenceId: { $ne: null }, repeatFreq: { $ne: null }, repeatUntil: { $gt: new Date() }, deletedAt: null,
  });
  for (const rid of seriesIds) {
    // 삭제분 포함 전체 회차 조회 (deletedAt 조건을 넣어 pre-hook의 자동 deletedAt:null 필터를 우회)
    const all: any[] = await Task.find({ recurrenceId: rid, deletedAt: { $exists: true } })
      .sort({ startDate: -1 }).lean();
    if (all.length === 0) continue;
    const template = all.find((t) => !t.deletedAt); // 필드 복사·규칙은 살아있는 회차 기준
    if (!template?.repeatFreq || !template.repeatUntil) continue;
    const anchor = all[0]; // 삭제 포함 가장 늦은 회차 — 이 뒤부터 생성해야 삭제한 뒷 회차를 되살리지 않음
    const existing = new Set(all.map((t) => new Date(t.startDate).getTime())); // 이미 존재(삭제 포함)한 시작일
    const untilEnd = new Date(template.repeatUntil);
    const duration = new Date(template.endDate).getTime() - new Date(template.startDate).getTime();
    const docs: any[] = [];
    for (let i = 1; docs.length < RECUR_BATCH_CAP; i++) {
      const s = addInterval(new Date(anchor.startDate), template.repeatFreq, i);
      if (s >= untilEnd || s > horizon) break;
      if (existing.has(s.getTime())) continue; // 이미 있던(삭제 포함) 회차는 재생성 안 함
      docs.push({
        title: template.title, description: template.description, teamIds: template.teamIds, categoryId: template.categoryId,
        assignees: template.assignees, createdBy: template.createdBy, allDay: template.allDay, priority: template.priority,
        tags: template.tags, location: template.location,
        recurrenceId: rid, repeatFreq: template.repeatFreq, repeatUntil: template.repeatUntil,
        startDate: s, endDate: new Date(s.getTime() + duration),
      });
    }
    if (docs.length > 0) {
      await Task.insertMany(docs);
      recurExtended += docs.length;
    }
  }

  // 촬영 진행 — 오늘 보고 마감 / 어제 마감인데 보고 안 됨 → 담당자(없으면 등록자)
  const yStart = new Date(start.getTime() - 86_400_000);
  // (공동 일정은 과마다 진행이 따로 — 그 과 담당자에게, 그 과 단계로)
  const dueRange = { $gte: yStart, $lt: end };
  const pl: any[] = await Task.find(anyPipeQuery({ "steps.report": null, reportDue: dueRange }))
    .select("title assignees createdBy teamIds pipeline teamPipes").lean();
  const sel: any[] = await Task.find(anyPipeQuery({ "steps.select": null, selectDue: dueRange }))
    .select("title assignees createdBy teamIds pipeline teamPipes").lean();
  const pipeDepts = await getDepts();
  const assigneeTeam = new Map<string, string>(
    ((await User.find({ _id: { $in: Array.from(new Set([...pl, ...sel].flatMap((t) => (t.assignees ?? []).map(String)))) } }).select("teamId").lean()) as any[])
      .map((u) => [String(u._id), u.teamId ? String(u.teamId) : ""])
  );
  /** 이 과 진행의 알림 대상 — 그 과 담당자 (공동 일정이 아니면 담당자 전원), 없으면 등록자 */
  const pipeRecipients = (t: any, teamId: string, joint: boolean) => {
    const all = (t.assignees ?? []).map(String);
    const mine = joint ? all.filter((a: string) => assigneeTeam.get(a) === teamId) : all;
    return (mine.length ? mine : [t.createdBy]).filter(Boolean).map(String);
  };
  const inRange = (d: any) => d && new Date(d) >= yStart && new Date(d) < end;

  let reportNotified = 0;
  for (const t of pl) {
    const pipes = activePipes(t);
    for (const { teamId, pipe } of pipes) {
      if (pipe.steps?.report || !inRange(pipe.reportDue)) continue;
      const overdue = new Date(pipe.reportDue) < start;
      const keys = pipeDepts.find((d) => d.id === teamId)?.pipelineSteps ?? DEFAULT_STEPS;
      const nextLabel = STEP_LABEL[keys.find((k) => !pipe.steps?.[k]) ?? "report"];
      const to = pipeRecipients(t, teamId, pipes.length > 1);
      const deptTag = pipes.length > 1 ? `[${pipeDepts.find((d) => d.id === teamId)?.name ?? ""}] ` : "";
      await notify(to, {
        type: overdue ? "late" : "due",
        title: overdue ? "📸 보고 마감이 지났어요" : "📸 오늘 보고 마감인 촬영이 있어요",
        body: `${deptTag}${t.title} — 다음 단계: ${nextLabel}`,
        link: "/pipeline",
      });
      reportNotified += to.length;
    }
  }

  // 셀렉 마감 — 오늘 마감 / 어제 마감인데 셀렉 안 됨 → 그 과 담당자(없으면 등록자)
  let selectNotified = 0;
  for (const t of sel) {
    const pipes = activePipes(t);
    for (const { teamId, pipe } of pipes) {
      if (pipe.steps?.select || !inRange(pipe.selectDue)) continue;
      const overdue = new Date(pipe.selectDue) < start;
      const to = pipeRecipients(t, teamId, pipes.length > 1);
      await notify(to, {
        type: overdue ? "late" : "due",
        title: overdue ? "🗂 셀렉 마감이 지났어요" : "🗂 오늘 셀렉 마감인 촬영이 있어요",
        body: t.title,
        link: "/pipeline",
      });
      selectNotified += to.length;
    }
  }

  // 공모전 출품 마감 3일 전 — 담당자(없으면 만든 사람). 당일은 위 "오늘 마감" 알림이 간다
  const d3 = await Task.find({ ...CONFIRMED, 
    "origin.kind": "contest", status: { $ne: "done" },
    endDate: { $gte: new Date(start.getTime() + 3 * 86_400_000), $lt: new Date(end.getTime() + 3 * 86_400_000) },
  }).select("title assignees createdBy").lean();
  let entryNotified = 0;
  for (const t of d3 as any[]) {
    const to = (t.assignees?.length ? t.assignees : [t.createdBy]).filter(Boolean).map(String);
    await notify(to, { type: "due", title: "📮 공모전 출품 마감 3일 전이에요", body: t.title.replace(/^📮 출품 — /, ""), link: `/calendar?task=${String(t._id)}` });
    entryNotified += to.length;
  }

  // 모임 날짜 정하기 — 오늘이 응답 마감이면 아직 안 알려 준 사람에게 다시
  const pollReminded = await sendPollReminders();

  return json({
    pollReminded,
    contestEntryD3: d3.length, entryNotified,
    shootTasks: shoot.tasks.length, shootNotified: shoot.notified, rsvpReminded, weeklySent,
    eventDayEvents: eventDay.events, eventDayNotified: eventDay.notified,
    assignmentWeek: asgWeek.assignments, assignmentWeekNotified: asgWeek.notified,
    selectDue: sel.length, selectNotified,
    reportDue: pl.length, reportNotified,
    tasksDue: tasks.length, taskNotified, directivesDue: dirs.length, dirNotified,
    eventItemsDue: events.length, eventNotified,
    lateTasks: lateTasks.length, lateUserNotified, lateLeadNotified,
    overdueReservations: overdueResv.length, overdueResvNotified,
    tomorrowPickups: tomorrowResv.length, pickupNotified, teamBriefings: briefed,
    purgedEvents: purge.deletedCount, purgedTasks: purgeTasks.deletedCount,
    purgedComments, purgedResv, recurExtended,
  });
}
