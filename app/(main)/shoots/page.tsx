import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { User } from "@/models/User";
import { BOARD_ROLES, type SessionUser } from "@/lib/permissions";
import { DeptTabs } from "@/components/DeptTabs";
import { DEFAULT_STEPS as STEP_KEYS, STEP_LABEL } from "@/lib/pipeline";
import { pipeOf } from "@/lib/pipelines";
import { PERIODS, crewOf, shootQuery } from "@/lib/shootList";

export const dynamic = "force-dynamic";

const PER_PAGE = 50;
const WD = ["일", "월", "화", "수", "목", "금", "토"];

/** KST 날짜·시간 표시 — 종일은 날짜만 (종일 일정은 UTC 자정 저장) */
function when(t: any) {
  const s = new Date(t.startDate);
  const k = t.allDay ? s : new Date(s.getTime() + 9 * 3600_000);
  const d = `${k.getUTCFullYear()}.${k.getUTCMonth() + 1}.${k.getUTCDate()} (${WD[k.getUTCDay()]})`;
  if (t.allDay) return { d, time: "종일" };
  const e = new Date(new Date(t.endDate).getTime() + 9 * 3600_000);
  const hm = (x: Date) => `${String(x.getUTCHours()).padStart(2, "0")}:${String(x.getUTCMinutes()).padStart(2, "0")}`;
  return { d, time: `${hm(k)}–${hm(e)}` };
}

// 촬영 목록 — 지금까지 한·앞으로 할 촬영을 날짜·제목·촬영자로 찾아본다.
// "촬영" = 이름에 '촬영'이 들어간 분류의 일정 또는 촬영 진행 관리가 켜진 일정 (통계와 같은 기준)
export default async function ShootsPage({ searchParams }: { searchParams: { q?: string; who?: string; period?: string; team?: string; page?: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;

  await connectDB();
  const c = await shootQuery(user, searchParams);
  if (!c) redirect("/home?denied=1");
  const { isOrg, depts, stepsBy, deptIds, team, q, who, period, page, now, filter } = c;

  const [total, rows] = await Promise.all([
    Task.countDocuments(filter),
    Task.find(filter)
      .sort(period === "upcoming" ? { startDate: 1 } : { startDate: -1 })
      .skip((page - 1) * PER_PAGE)
      .limit(PER_PAGE)
      .select("title startDate endDate allDay location assignees teamIds pipeline teamPipes status shoot")
      .populate("assignees", "name teamId")
      .lean() as Promise<any[]>,
  ]);

  // 촬영자 고르기 — 볼 수 있는 과의 활성 구성원
  // 촬영자 고르기 — 촬영 과 사람 + 부장단
  const peopleQ: any = { status: "active", $or: [{ role: { $in: ["leader", "vice_leader", "member"] }, teamId: { $in: team ? [team] : isOrg ? deptIds : [String(user.teamId)] } }, { role: { $in: BOARD_ROLES } }] };
  const people: any[] = await User.find(peopleQ).select("name").sort({ name: 1 }).lean();
  const crewIds = await crewOf(deptIds);
  const deptName = new Map(depts.map((d) => [d.id, d]));

  const qs = (over: Record<string, string | number | null>) => {
    const p = new URLSearchParams();
    const cur: Record<string, string | number | null> = { q, who, period: period === "past" ? null : period, team, page: null, ...over };
    for (const [k, v] of Object.entries(cur)) if (v !== null && v !== "" && v !== undefined) p.set(k, String(v));
    const s = p.toString();
    return `/shoots${s ? `?${s}` : ""}`;
  };
  const pages = Math.ceil(total / PER_PAGE);

  return (
    <div className="shoots">
      <div className="page-head">
        <div>
          <h1 className="page-title">촬영 목록</h1>
          <p className="page-sub">{depts.length === 1 ? depts[0].name : "촬영 과"}의 지금까지 한 촬영과 앞으로 할 촬영을 날짜·제목·촬영자로 찾아봐요. 제목을 누르면 달력 상세가 열려요. 주최·주요설명 같은 기록은 <b>일정 등록·수정</b>에서 적어요.</p>
        </div>
        {total > 0 && <a className="btn btn-line btn-sm" href={qs({}).replace("/shoots", "/api/shoots/export")} download>📥 엑셀 받기 ({total.toLocaleString()}건)</a>}
      </div>

      {isOrg && <DeptTabs depts={depts} current={team} href={(t) => qs({ team: t })} all />}

      <form className="sh-filters" action="/shoots" method="get">
        {team && <input type="hidden" name="team" value={team} />}
        <input className="ct-search" type="search" name="q" defaultValue={q} placeholder="제목·장소·촬영자 검색" aria-label="촬영 검색" />
        <select className="ct-sort" name="who" defaultValue={who} aria-label="촬영자">
          <option value="">모든 촬영자</option>
          {people.map((u) => <option key={String(u._id)} value={String(u._id)}>{u.name}</option>)}
        </select>
        <select className="ct-sort" name="period" defaultValue={period} aria-label="기간">
          {Object.entries(PERIODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="btn btn-primary btn-sm" type="submit">검색</button>
        {(q || who || period !== "past") && <Link className="btn btn-line btn-sm" href={qs({ q: null, who: null, period: null })}>초기화</Link>}
      </form>

      <p className="sh-count">촬영 <b>{total.toLocaleString()}</b>건{pages > 1 ? ` · ${page}/${pages}쪽` : ""}</p>

      {rows.length === 0 ? (
        <p className="muted-note">{q || who || period !== "past" ? "조건에 맞는 촬영이 없어요." : "아직 등록된 촬영이 없어요."}</p>
      ) : (
        <div className="sh-table" role="table" aria-label="촬영 목록">
          <div className="sh-row sh-head" role="row">
            <span role="columnheader">날짜</span>
            <span role="columnheader">제목</span>
            <span role="columnheader">촬영자</span>
            <span role="columnheader">장소 · 주최</span>
          </div>
          {rows.map((t) => {
            const w = when(t);
            const future = new Date(t.endDate) >= now;
            // 진행 단계 — 보고 있는 과의 진행 (공동 일정은 과마다 따로), 없으면 주관 과
            const viewTeam = team ?? (isOrg ? null : String(user.teamId));
            const vp = (viewTeam && pipeOf(t, viewTeam)) || t.pipeline;
            const vKeys = stepsBy.get(viewTeam && pipeOf(t, viewTeam) ? viewTeam : String(t.teamIds?.[0] ?? "")) ?? STEP_KEYS;
            const step = vp?.on ? vKeys.find((k) => !vp.steps?.[k]) ?? null : undefined;
            // 같은 과가 두 번 붙은 일정도 한 번만 (과 표시 중복·React key 중복)
            const teams = Array.from(new Set<string>((t.teamIds ?? []).map((id: any) => String(id)))).map((id) => deptName.get(id)).filter(Boolean);
            return (
              <div className="sh-row" role="row" key={String(t._id)}>
                <span className="sh-date" role="cell">
                  <b>{w.d}</b>
                  <em>{w.time}</em>
                </span>
                <span className="sh-title" role="cell">
                  <Link href={`/calendar?task=${String(t._id)}`} className="sh-title-link">{t.title}</Link>
                  {t.shoot?.summary && <span className="sh-loc">{t.shoot.summary}</span>}
                  <span className="sh-tags">
                    {t.shoot?.hidden && <span className="sh-tag">🚫 노출불가</span>}
                    {future && <span className="sh-tag up">예정</span>}
                    {!future && step && <span className="sh-tag">{STEP_LABEL[step]} 대기</span>}
                    {!future && step === null && <span className="sh-tag done">보고 완료</span>}
                    {isOrg && !team && teams.map((d: any) => <span key={d.id} className="sh-tag"><span className="dot" style={{ background: d.color }} />{d.name}</span>)}
                  </span>
                </span>
                <span className="sh-who" role="cell">
                  {(t.assignees ?? []).filter((u: any) => crewIds.has(String(u._id))).length === 0 ? <span className="sh-none">담당 없음</span>
                    : (t.assignees as any[]).filter((u) => crewIds.has(String(u._id))).map((u) => (
                      <Link key={String(u._id)} className="sh-person" href={qs({ who: String(u._id), page: null })}>{u.name}</Link>
                    ))}
                </span>
                <span className="sh-loc" role="cell">{[t.location, t.shoot?.host].filter(Boolean).join(" · ") || "—"}</span>
              </div>
            );
          })}
        </div>
      )}

      {pages > 1 && (
        <div className="sh-pager">
          {page > 1 && <Link className="btn btn-line btn-sm" href={qs({ page: page - 1 })}>← 이전</Link>}
          {page < pages && <Link className="btn btn-line btn-sm" href={qs({ page: page + 1 })}>다음 →</Link>}
        </div>
      )}
    </div>
  );
}
