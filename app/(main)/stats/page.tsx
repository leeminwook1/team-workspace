import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { BOARD_ROLES, type SessionUser } from "@/lib/permissions";
import { computeStats, RANGE_LABEL, type StatsRange } from "@/lib/stats";
import { MonthlyBars, HBars, LoadTable, WorkTable } from "@/components/stats/Charts";
import { pickDept } from "@/lib/dept";
import { DeptTabs } from "@/components/DeptTabs";

export const dynamic = "force-dynamic";

// 통계 — 과장·부과장·부장단·관리자. 모든 과 공통 통계 + 촬영 쓰는 과는 촬영 통계까지
export default async function StatsPage({ searchParams }: { searchParams: { range?: string; team?: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;
  const allowed = user.role === "admin" || user.role === "leader" || user.role === "vice_leader" || BOARD_ROLES.includes(user.role);
  if (!allowed) redirect("/home");

  const range: StatsRange = (["3m", "6m", "12m"] as const).includes(searchParams.range as any) ? (searchParams.range as StatsRange) : "6m";
  const { depts, current } = await pickDept(user, searchParams.team);
  if (!current) redirect("/home"); // 소속 과가 없는 사람
  const s = await computeStats(range, current.id);
  const q = (r: string, t: string | null) => `/stats?range=${r}${t ? `&team=${t}` : ""}`;
  const g = s.general, gt = g.totals, eq = s.equip, sh = s.shoot;

  const tile = (label: string, value: string, sub?: string, tone?: "warn") => (
    <div className={`st-tile${tone ? ` ${tone}` : ""}`}>
      <span className="st-tile-label">{label}</span>
      <b className="st-tile-val">{value}</b>
      {sub && <span className="st-tile-sub">{sub}</span>}
    </div>
  );
  const taskSub = [gt.allDepts ? `전체 과 일정 ${gt.allDepts}건` : "", gt.repeat ? `반복 ${gt.repeat}건` : ""].filter(Boolean).join(" · ");

  return (
    <div className="st-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">통계</h1>
          <p className="page-sub">
            {current.name}의 일정·담당·TODO·참석 확인·장비 사용을 한눈에 봐요. 확정 일정만 세요 (미정·제안·보류는 빼요).
            {sh && " 아래쪽에 촬영 통계도 있어요."}
          </p>
        </div>
        <div className="seg" role="tablist" aria-label="기간">
          {(Object.keys(RANGE_LABEL) as StatsRange[]).map((r) => (
            <Link key={r} href={q(r, depts.length > 1 ? current.id : null)} className={`seg-link${r === range ? " on" : ""}`}>{RANGE_LABEL[r]}</Link>
          ))}
        </div>
      </div>
      <DeptTabs depts={depts} current={current.id} href={(t) => q(range, t)} />

      <div className="st-tiles">
        {tile("일정", `${gt.tasks}건`, taskSub || s.rangeLabel)}
        {tile("담당자 없는 일정", gt.unassignedPct === null ? "—" : `${gt.unassignedPct}%`, `${gt.unassigned}건 · 과 전체 일정으로 등록`)}
        {tile("TODO 완료", gt.todoDonePct === null ? "—" : `${gt.todoDonePct}%`,
          gt.todo ? (gt.todoLate ? `마감 지났는데 미완료 ${gt.todoLate}건` : `${gt.todo}건 중${gt.todoTurn !== null ? ` · 평균 ${gt.todoTurn}일 만에 완료` : ""}`) : "보낸 TODO 없음",
          gt.todoLate ? "warn" : undefined)}
        {tile("참석 확인 응답", gt.rsvpPct === null ? "—" : `${gt.rsvpPct}%`, gt.rsvpMeetings ? `지난 모임 ${gt.rsvpMeetings}건 기준` : "참석 확인한 모임 없음")}
      </div>

      <div className="st-grid">
        <section className="card st-card">
          <h2 className="st-title">월별 일정 <span className="st-title-sub">{s.rangeLabel} · 시작일 기준</span></h2>
          <MonthlyBars data={g.monthly} unit="건" />
        </section>

        <section className="card st-card">
          <h2 className="st-title">분류별 일정 <span className="st-title-sub">{s.rangeLabel}</span></h2>
          <HBars rows={g.byCategory} unit="건" empty="일정이 없어요." />
          {g.byCategory.some((c) => c.label === "분류 없음") && (
            <p className="st-foot">분류를 붙이면 어떤 일이 많은지 보여요. <Link href="/admin/categories">분류 관리 →</Link></p>
          )}
        </section>

        <section className="card st-card st-wide">
          <h2 className="st-title">사람별 담당 <span className="st-title-sub">{s.rangeLabel} · 담당자로 지정된 일정 · 1인 평균 {g.avgCount}회</span></h2>
          <LoadTable rows={g.personLoad} avg={g.avgCount} noun="일정" />
          <p className="st-foot">
            시간은 종일 일정을 하루 8시간으로 계산해요 · 주말 = 토·일 시작 · 야간 = 21시 이후 끝나거나 7시 전 시작 ·
            <b> 많음</b> = 평균의 1.5배 이상 · <b>N주째 없음</b> = 마지막 담당 후 3주 이상
            {gt.unassigned > 0 && ` · 담당자 없이 등록된 일정 ${gt.unassigned}건은 빠져 있어요.`}
          </p>
        </section>

        <section className="card st-card st-wide">
          <h2 className="st-title">사람별 TODO · 참석 확인 <span className="st-title-sub">{s.rangeLabel} · TODO는 보낸 날, 참석 확인은 이미 지난 모임 기준</span></h2>
          <WorkTable rows={g.people} />
          <p className="st-foot">
            <b>TODO 밀림</b> = 마감 지났는데 미완료 2건 이상 · <b>답 자주 안 함</b> = 참석 확인 3번 이상 중 절반 넘게 답 안 함 ·
            <Link href="/directives"> TODO 보기 →</Link>
          </p>
        </section>

        {eq.util.length > 0 && (
          <section className="card st-card st-wide">
            <h2 className="st-title">장비 가동률 <span className="st-title-sub">{s.rangeLabel} · 대여 {eq.rentals}건 · 평균 {eq.avgUtil}% · 실제로 빌려간 시간 비율 (일찍 반납하면 반납 시각까지)</span></h2>
            <div className="st-util">
              <HBars
                rows={eq.util.slice(0, Math.ceil(eq.util.length / 2)).map((u) => ({ label: u.label, sub: u.sub, value: u.value, note: `${u.count}회 · ${u.days}일` }))}
                unit="%" max={100} empty="등록된 장비가 없어요."
              />
              <HBars
                rows={eq.util.slice(Math.ceil(eq.util.length / 2)).map((u) => ({ label: u.label, sub: u.sub, value: u.value, note: `${u.count}회 · ${u.days}일` }))}
                unit="%" max={100} empty=""
              />
            </div>
          </section>
        )}
      </div>

      {sh && (
        <>
          <h2 className="st-section">📸 촬영</h2>
          <p className="page-sub" style={{ margin: "-4px 0 12px" }}>📸 촬영 분류이거나 촬영 진행 관리가 켜진 일정이 기준이에요.</p>
          <div className="st-tiles">
            {tile("촬영", `${sh.totals.shoots}건`, s.rangeLabel)}
            {tile("평균 보고 소요", sh.totals.avgTurn === null ? "—" : `${sh.totals.avgTurn}일`, sh.totals.reportedCount ? `촬영 끝 → 보고, ${sh.totals.reportedCount}건 기준` : "보고 완료된 촬영 없음")}
            {tile("보고 지연", `${sh.totals.late}건`, sh.totals.late ? "마감이 지났는데 보고 전" : "지연 없음", sh.totals.late ? "warn" : undefined)}
            {tile("장비 대여", `${eq.rentals}건`, `평균 가동률 ${eq.avgUtil}%`)}
          </div>
          <div className="st-grid">
            <section className="card st-card">
              <h2 className="st-title">월별 촬영 건수 <span className="st-title-sub">{s.rangeLabel} · 촬영 시작일 기준</span></h2>
              <MonthlyBars data={sh.monthly} unit="건" />
            </section>

            <section className="card st-card">
              <h2 className="st-title">단계별 밀린 촬영 <span className="st-title-sub">지금 기준</span></h2>
              <HBars rows={sh.stageWait} unit="건" empty="진행 중인 촬영이 없어요." />
              <p className="st-foot"><Link href="/pipeline">촬영 진행 보드에서 처리하기 →</Link></p>
            </section>

            <section className="card st-card st-wide">
              <h2 className="st-title">사람별 촬영 부담 <span className="st-title-sub">{s.rangeLabel} · 담당자 기준 · 1인 평균 {sh.avgCount}회</span></h2>
              <LoadTable rows={sh.personLoad} avg={sh.avgCount} noun="촬영" />
              {sh.unassigned > 0 && <p className="st-foot">담당자 없이 등록된 촬영 {sh.unassigned}건은 빠져 있어요.</p>}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
