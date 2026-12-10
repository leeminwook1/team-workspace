// 직급별 화면 자동 점검 — 테스트 계정(과원·부과장·과장·부장단)으로 로그인해 메뉴 화면을 PC·모바일로 열고
// ① 화면 밖으로 넘치는 요소 ② 화면 오류(스크립트 에러) ③ 서버 오류(5xx) ④ 로그인 화면으로 튕김 을 찾는다.
//
// 실행 (개발 서버를 켠 상태에서):
//   CHQ_TEST_EMAILS=<과원,부과장,과장,부장단 이메일> CHQ_TEST_PW=<테스트 계정 비밀번호> node scripts/role-check.cjs [주소=http://localhost:3000]
// 필요: npm i -D playwright-core, 이 PC의 Chrome (CHROME_PATH로 바꿀 수 있음)
// 스크린샷은 scripts/.role-check/ 에 저장 (git에 올리지 않음). 비밀번호는 코드에 넣지 않는다 (공개 저장소).

const path = require("path");
const fs = require("fs");
let chromium;
try { ({ chromium } = require("playwright-core")); } catch { console.error("playwright-core가 없어요: npm i -D playwright-core"); process.exit(1); }

const BASE = process.argv[2] || "http://localhost:3000";
const PW = process.env.CHQ_TEST_PW;
if (!PW) { console.error("CHQ_TEST_PW 환경변수에 테스트 계정 비밀번호를 넣어 주세요."); process.exit(1); }
if ((process.env.CHQ_TEST_EMAILS ?? "").split(",").filter((x) => x.trim()).length !== 4) { console.error("CHQ_TEST_EMAILS 환경변수에 과원,부과장,과장,부장단 이메일 4개를 쉼표로 넣어 주세요."); process.exit(1); }
const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const OUT = path.join(__dirname, ".role-check");
fs.mkdirSync(OUT, { recursive: true });

const ACCOUNTS = [
  // 로그인 아이디는 저장소에 두지 않는다 — CHQ_TEST_EMAILS="과원,부과장,과장,부장단" (쉼표로 4개)
  ...(process.env.CHQ_TEST_EMAILS ?? "").split(",").map((x) => x.trim()).filter(Boolean)
    .map((email, i) => [["member", "vice", "leader", "board"][i], email]).filter(([k]) => k),
];
const PAGES = ["/home", "/calendar", "/personal", "/polls", "/team", "/events", "/resources", "/pipeline", "/shoots", "/assignments", "/stats",
  "/directives", "/meetings", "/minutes", "/reports", "/notices", "/feedback", "/contests", "/collab", "/settings", "/help", "/admin"];
const VIEWS = [["pc", 1440, 900], ["m", 390, 844]];

async function login(page, email) {
  await page.goto(BASE + "/login", { waitUntil: "load", timeout: 300000 });
  await page.waitForTimeout(12000); // 첫 컴파일·하이드레이션
  await page.locator("form input").nth(0).fill(email);
  await page.locator("form input").nth(1).fill(PW);
  await page.locator("form button.btn-primary").click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(3000);
  return !page.url().includes("/login");
}

async function check(page) {
  return page.evaluate(() => {
    const W = window.innerWidth;
    const inScroller = (el) => { for (let x = el.parentElement; x && x !== document.body; x = x.parentElement) { const o = getComputedStyle(x).overflowX; if (o === "auto" || o === "scroll") return true; } return false; };
    const over = [];
    for (const el of Array.from(document.querySelectorAll("main *, header *, aside *"))) {
      const rc = el.getBoundingClientRect();
      if (!rc.width || !rc.height || getComputedStyle(el).position === "fixed") continue;
      const pr = el.parentElement && el.parentElement.getBoundingClientRect();
      if (rc.right > W + 1 && !inScroller(el) && !(pr && pr.right > W + 1)) over.push(`${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 2).join(".")}`);
      if (over.length > 4) break;
    }
    const loadErr = !!document.querySelector(".load-error, [data-load-error]");
    return { over, loadErr };
  });
}

(async () => {
  const browser = await chromium.launch({ executablePath: CHROME });
  const problems = [];
  for (const [label, email] of ACCOUNTS) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    if (!(await login(page, email))) { problems.push(`${label}: 로그인 실패`); await ctx.close(); continue; }
    await page.evaluate(() => { try { localStorage.setItem("pwa-install-dismissed", String(Date.now())); } catch {} });
    for (const [v, w, h] of VIEWS) {
      await page.setViewportSize({ width: w, height: h });
      for (const p of PAGES) {
        const errs = [], server = [];
        const onErr = (e) => errs.push(String(e).slice(0, 120));
        // 사진 저장소(Vercel Blob)는 로컬에 키가 없어 503 — 운영 문제 아님, 건너뜀
        const onRes = (r) => { if (r.status() >= 500 && !(r.status() === 503 && r.url().includes("/api/assignments/photo"))) server.push(`${r.status()} ${new URL(r.url()).pathname}`); };
        page.on("pageerror", onErr); page.on("response", onRes);
        try {
          await page.goto(BASE + p, { waitUntil: "load", timeout: 180000 });
          await page.waitForTimeout(3500);
          // 권한에 따라 다른 화면으로 넘어가는 중일 수 있다 (/admin → /calendar 등) — 넘어간 뒤 다시 본다
          const r = await check(page).catch(async () => { await page.waitForLoadState("load"); await page.waitForTimeout(2500); return check(page); });
          const landed = new URL(page.url()).pathname;
          const issues = [];
          if (landed.startsWith("/login")) issues.push("로그인으로 튕김");
          if (r.over.length) issues.push(`넘침 ${r.over.join(" | ")}`);
          if (r.loadErr) issues.push("불러오기 오류 표시");
          if (errs.length) issues.push(`화면 오류 ${errs.join(" | ")}`);
          if (server.length) issues.push(`서버 오류 ${server.join(", ")}`);
          await page.screenshot({ path: path.join(OUT, `${label}_${v}${p.replace(/\//g, "_")}.png`) });
          console.log(`${label.padEnd(6)} ${v.padEnd(2)} ${p.padEnd(13)} ${landed !== p ? `→ ${landed} ` : ""}${issues.length ? "⚠ " + issues.join(" / ") : "ok"}`);
          if (issues.length) problems.push(`${label} ${v} ${p}: ${issues.join(" / ")}`);
        } catch (e) {
          problems.push(`${label} ${v} ${p}: 실패 ${String(e).slice(0, 80)}`);
        }
        page.off("pageerror", onErr); page.off("response", onRes);
      }
    }
    await ctx.close();
  }
  await browser.close();
  console.log(`\n문제 ${problems.length}건`);
  for (const x of problems) console.log(" - " + x);
  process.exit(problems.length ? 2 : 0);
})();
