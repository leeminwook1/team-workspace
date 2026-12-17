import { json } from "@/lib/api";
import { isRetiredDeployment } from "@/lib/deployment";
import { syncContests, reportNewContests, SITE_LABEL } from "@/lib/contests";
import { syncExhibitions, EX_SITE_LABEL } from "@/lib/exhibitions";
import { syncClasses, CLASS_SITE_LABEL } from "@/lib/classes";
import { alertAdmins } from "@/lib/errorAlert";
import { esc } from "@/lib/telegram";

export const maxDuration = 300; // 전체 공모전 목록 + 새 공모전 상세

// GET /api/cron/contests — 매일 아침 (vercel.json crons, UTC 22시 = KST 7시대)
// 공모전 사이트에서 사진 공모전을, 서울시 문화행사 API에서 사진 전시를 모으고, 새로 생긴 것을 공모전 기능을 켠 과에 알린다.
// 사이트 하나라도 읽지 못하면(구조 변경·차단) 관리자에게 텔레그램으로 알린다.
export async function GET(req: Request) {
  if (isRetiredDeployment(req.headers.get("host"))) return json({ skipped: "retired deployment" });
  const secret = process.env.CRON_SECRET;
  if (secret) {
    if (req.headers.get("authorization") !== `Bearer ${secret}`) return json({ error: "unauthorized" }, 401);
  } else if (process.env.NODE_ENV === "production") {
    return json({ error: "CRON_SECRET이 설정되지 않았습니다." }, 401);
  }

  const sync = await syncContests();
  const ex = await syncExhibitions();
  const cl = await syncClasses();
  const failed = [
    ...sync.sites.filter((s) => s.error).map((s) => ({ name: SITE_LABEL[s.site] ?? s.site, error: s.error })),
    ...ex.sites.filter((s) => s.error).map((s) => ({ name: EX_SITE_LABEL[s.site] ?? s.site, error: s.error })),
    ...cl.sites.filter((s) => s.error).map((s) => ({ name: CLASS_SITE_LABEL[s.site] ?? s.site, error: s.error })),
  ];
  if (failed.length > 0) {
    await alertAdmins(
      "contest-sync",
      `⚠️ <b>공모전·전시·클래스 수집 문제</b>\n${failed.map((f) => `• ${esc(f.name)}: ${esc(f.error ?? "")}`).join("\n")}\n사이트 구조가 바뀌었으면 lib/contests.ts·lib/exhibitions.ts·lib/classes.ts 를 고쳐야 해요.`
    );
  }
  const report = await reportNewContests();
  return json({ ok: true, sites: sync.sites, added: sync.added.length, updated: sync.updated, exhibitions: { sites: ex.sites, added: ex.added.length }, classes: { sites: cl.sites, added: cl.added.length }, report });
}
