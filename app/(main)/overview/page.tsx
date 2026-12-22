import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { Directive } from "@/models/Directive";
import { Reservation } from "@/models/Reservation";
import { CollabRequest } from "@/models/CollabRequest";
import { User } from "@/models/User";
import { canViewAllTeams, type SessionUser } from "@/lib/permissions";
import { getDepts, visibleDepts } from "@/lib/dept";
import { weekStart } from "@/lib/weeklyReport";
import { pipeOf, pipeQuery } from "@/lib/pipelines";

export const dynamic = "force-dynamic";

const DAY = 86_400_000;

// 한눈 보기 — 부장단·관리자용. 과마다 이번 주 일정·부담·밀린 일·장비를 한 화면에
export default async function OverviewPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;
  if (!canViewAllTeams(user)) redirect("/home?denied=1");

  await connectDB();
  const now = new Date();
  const mon = weekStart(now), sun = new Date(mon.getTime() + 7 * DAY);
  const depts = await visibleDepts(user);

  const cards = await Promise.all(depts.map(async (d) => {
    const team = d.id;
    const [week, late, reportLate, unassigned, todo, collabIn, collabOut, unreturned, members] = await Promise.all([
      Task.find({ teamIds: team, startDate: { $lt: sun }, endDate: { $gte: mon } }).select("assignees teamIds pipeline teamPipes status").lean(),
      // 마감 지났는데 완료 안 된 일정 (보류 제외, 최근 30일)
      Task.countDocuments({ teamIds: team, status: { $nin: ["done", "hold"] }, endDate: { $lt: now, $gte: new Date(now.getTime() - 30 * DAY) } }),
      // 이 과 진행 기준 (공동 일정은 과마다 따로)
      Task.countDocuments(pipeQuery([team], { "steps.report": null, reportDue: { $lt: now } })),
      Task.find({ ...pipeQuery([team]), startDate: { $gte: now }, assignees: { $size: 0 } }).select("title startDate").sort({ startDate: 1 }).limit(3).lean(),
      Directive.countDocuments({ teamId: team, status: { $nin: ["done", "hold"] } }),
      CollabRequest.countDocuments({ toTeamId: team, status: "pending" }),
      CollabRequest.countDocuments({ fromTeamId: team, status: { $in: ["pending", "accepted"] } }),
      Reservation.countDocuments({ teamId: team, status: "booked", endAt: { $lt: now } }),
      User.find({ teamId: team, status: "active", role: { $in: ["leader", "vice_leader", "member"] } }).select("name").lean(),
    ]);
    // 이번 주 사람별 담당 수 (많은 순)
    const load = new Map<string, number>();
    for (const t of week as any[]) for (const a of t.assignees ?? []) load.set(String(a), (load.get(String(a)) ?? 0) + 1);
    const people = (members as any[]).map((m) => ({ name: m.name as string, n: load.get(String(m._id)) ?? 0 })).sort((a, b) => b.n - a.n);
    const avg = people.length ? people.reduce((s, p) => s + p.n, 0) / people.length : 0;
    return {
      dept: d,
      weekCount: week.length,
      shootCount: (week as any[]).filter((t) => pipeOf(t, team)?.on).length,
      done: (week as any[]).filter((t) => t.status === "done").length,
      late, reportLate, todo, collabIn, collabOut, unreturned,
      unassigned: (unassigned as any[]).map((t) => ({ id: String(t._id), title: t.title as string, start: t.startDate as Date })),
      people, avg,
    };
  }));

  const md = (d: Date) => { const k = new Date(d.getTime() + 9 * 3600_000); return `${k.getUTCMonth() + 1}/${k.getUTCDate()}`; };
  const alerts = (c: (typeof cards)[number]) => [
    c.late > 0 && { n: c.late, label: "마감 지난 일정", href: "/calendar" },
    c.reportLate > 0 && { n: c.reportLate, label: "보고 밀린 촬영", href: "/pipeline" },
    c.unassigned.length > 0 && { n: c.unassigned.length, label: "담당자 없는 촬영", href: `/calendar?task=${c.unassigned[0].id}` },
    c.unreturned > 0 && { n: c.unreturned, label: "반납 안 된 장비", href: "/resources" },
    c.collabIn > 0 && { n: c.collabIn, label: "답 안 한 협업 요청", href: "/collab" },
  ].filter(Boolean) as { n: number; label: string; href: string }[];

  return (
    <div className="ov-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">한눈 보기</h1>
          <p className="page-sub">과마다 이번 주({md(mon)}~{md(new Date(sun.getTime() - DAY))}) 일정·촬영·완료 수와 사람별 담당, 진행 중 TODO, 챙겨야 할 일을 모았어요.</p>
        </div>
      </div>
      <div className="ov-grid">
        {cards.map((c) => {
          const a = alerts(c);
          const max = Math.max(1, ...c.people.map((p) => p.n));
          return (
            <section key={c.dept.id} className="card ov-card">
              <h2 className="ov-title"><span className="dot" style={{ background: c.dept.color }} />{c.dept.name}<span className="ov-members">{c.people.length}명</span></h2>
              <div className="ov-stats">
                <div><b>{c.weekCount}</b><span>일정</span></div>
                {c.dept.features.pipeline && <div><b>{c.shootCount}</b><span>촬영</span></div>}
                <div><b>{c.done}</b><span>완료</span></div>
                <div><b>{c.todo}</b><span>TODO</span></div>
              </div>
              {a.length > 0 ? (
                <ul className="ov-alerts">
                  {a.map((x) => <li key={x.label}><Link href={x.href}>⚠ {x.label} <b>{x.n}</b></Link></li>)}
                </ul>
              ) : <p className="ov-ok">✅ 챙길 일 없음</p>}
              {c.unassigned.length > 0 && (
                <p className="ov-sub">담당자 없음: {c.unassigned.map((t) => `${t.title}(${md(new Date(t.start))})`).join(", ")}</p>
              )}
              <div className="ov-load">
                <div className="ov-load-head">이번 주 사람별 담당 <span>평균 {c.avg.toFixed(1)}건</span></div>
                {c.people.length === 0 ? <p className="ov-sub">과원이 없어요.</p> : c.people.map((p) => (
                  <div key={p.name} className={`ov-row${c.avg > 0 && p.n >= c.avg * 1.5 && p.n >= 2 ? " heavy" : ""}`}>
                    <span className="ov-name">{p.name}</span>
                    <span className="ov-bar"><i style={{ width: `${(p.n / max) * 100}%` }} /></span>
                    <span className="ov-n">{p.n}</span>
                  </div>
                ))}
              </div>
              {c.collabOut > 0 && <p className="ov-sub">다른 과에 보낸 협업 {c.collabOut}건 진행 중</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
