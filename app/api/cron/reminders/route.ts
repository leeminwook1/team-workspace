import { connectDB } from "@/lib/mongodb";
import { json } from "@/lib/api";
import { isRetiredDeployment } from "@/lib/deployment";
import { claimDailyRun, runDailyJobs } from "@/lib/dailyJobs";

export const maxDuration = 300;

// GET /api/cron/reminders — 하루 한 번 아침 알림 묶음 (lib/dailyJobs). vercel.json crons가 매일 UTC 0시(KST 9시대 아무 때)에 호출.
// 9시 정각 실행은 /api/cron/frequent(cron-job.org)가 먼저 하고, 여기선 그게 빠진 날만 돈다 (하루 한 번 표시).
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
  if (!(await claimDailyRun())) return json({ ok: true, skipped: "already ran today (or before 9 KST)" });
  return json(await runDailyJobs());
}
