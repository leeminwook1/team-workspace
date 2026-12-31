import { connectDB } from "@/lib/mongodb";
import { json } from "@/lib/api";
import { isRetiredDeployment } from "@/lib/deployment";
import { sendEveningBriefs, sendWrapPrompts } from "@/lib/timedNotices";
import { sendMeetingReminders } from "@/lib/meetings";
import { sendCheckupReminders } from "@/lib/checkups";
import { sendWeeklyChecks } from "@/lib/tgWeekly";
import { sendMinutesPrompts, sendMeetingDayGuides } from "@/lib/minutesPrompt";
import { autoCompletePastTasks } from "@/lib/autoDone";
import { sendTeamBriefs, waitForBriefTime } from "@/lib/teamBrief";
import { sendAnnouncements } from "@/lib/announce";
import { purgeDecks } from "@/lib/decks";
import { purgeSns, sendSnsReminders } from "@/lib/sns";
import { claimDailyRun, runDailyJobs } from "@/lib/dailyJobs";
import { flushTeamNotices } from "@/lib/assignNotice";
import { remindQuickDrafts } from "@/lib/tgQuick";

export const maxDuration = 300; // 8:57 실행분이 9시까지 기다릴 수 있게

// GET /api/cron/frequent — 30분마다 (cron-job.org가 호출, GitHub Actions cron-frequent.yml은 예비).
//  · 9시 실행분: 과 그룹방 아침 브리핑 + 하루 한 번 아침 알림 묶음(lib/dailyJobs) — Vercel 하루 1번 크론은 빠진 날만
// Vercel 무료 요금제 크론은 하루 1번뿐이라 시간 맞춤 알림은 외부에서 부른다. Authorization: Bearer <CRON_SECRET> 필수.
//  · 오전 촬영 전날 저녁 안내 (19~22시 사이 실행분)
//  · 촬영 끝나고 30분 뒤 진행 버튼·장비 반납 체크리스트
//  · 밤(KST 0~6시) 지난 일정 자동 완료 (lib/autoDone.ts)
// 각 알림은 일정에 보낸 표시를 남겨, 늦거나 겹쳐 불려도 한 번만 간다.
export async function GET(req: Request) {
  if (isRetiredDeployment(req.headers.get("host"))) return json({ skipped: "retired deployment" });
  const secret = process.env.CRON_SECRET;
  if (secret) {
    if (req.headers.get("authorization") !== `Bearer ${secret}`) return json({ error: "unauthorized" }, 401);
  } else if (process.env.NODE_ENV === "production") {
    return json({ error: "CRON_SECRET이 설정되지 않았습니다." }, 401); // 외부에서 불리는 경로 — 시크릿 없이 열지 않는다
  }
  await connectDB();
  // 과 그룹방 아침 브리핑 — 8:57 실행분은 9시까지 기다렸다가 보낸다 (하루 한 번, lib/teamBrief)
  const nineOk = await waitForBriefTime();
  const morning = nineOk ? await sendTeamBriefs() : 0;
  // 하루 한 번 아침 알림 묶음 (오늘 마감·촬영 당일·예약·주간 보고 등) — 9시 실행분이 돌리고 하루 한 번만 (lib/dailyJobs)
  const daily = nineOk && (await claimDailyRun())
    ? await runDailyJobs().catch((e) => ({ error: String(e?.message ?? e) })) // 실패해도 아래 30분 알림은 계속
    : null;
  const eve = await sendEveningBriefs();
  const wrap = await sendWrapPrompts();
  const meet = await sendMeetingReminders(); // 면담 전날·1시간 전
  const checkups = await sendCheckupReminders().catch(() => 0); // 부장단 점검 1시간 전
  const week = await sendWeeklyChecks(); // 일요일 저녁 — 다음 주 내 일정 확인
  const minutesAsk = await sendMinutesPrompts(); // 회의 끝나고 30분 뒤 — 회의록 쓰기
  const minutesGuide = await sendMeetingDayGuides(); // 회의 당일 시작 무렵 — 회의록은 여기서 (안건 포함)
  const autoDone = await autoCompletePastTasks(); // 밤(KST 0~6시) — 어제까지 끝난 확정 일정 자동 완료
  const announce = await sendAnnouncements().catch((e) => ({ error: String(e?.message ?? e) })); // 새 기능 안내 — 사람마다 한 번
  const decks = await purgeDecks().catch((e) => ({ error: String(e?.message ?? e) })); // 기한 지난 발표 자료 지우기
  const snsToday = await sendSnsReminders().catch((e) => ({ error: String(e?.message ?? e) })); // 오늘 올리기로 한 SNS 게시물 — 올릴 사람에게
  const sns = await purgeSns().catch((e) => ({ error: String(e?.message ?? e) })); // 올렸거나 7일 동안 두기만 한 SNS 사진 파일 지우기
  const teamNotices = await flushTeamNotices().catch((e) => ({ error: String(e?.message ?? e) })); // 모아 둔 '새 일정' 알림 — 이어서 올린 것·밤에 올린 것을 한 통으로
  const quickReminders = await remindQuickDrafts().catch((e) => ({ error: String(e?.message ?? e) })); // 텔레그램에 쓰고 버튼을 안 눌러 등록되지 않은 글 — 한 번 다시 알림
  return json({ ok: true, teamNotices, quickReminders, announce, decks, sns, snsToday, teamBriefings: morning, daily, autoDone, eveningBriefs: eve, wrapPrompts: wrap, meetingReminders: meet, checkupReminders: checkups, weeklyChecks: week, minutesPrompts: minutesAsk, minutesGuides: minutesGuide });
}
