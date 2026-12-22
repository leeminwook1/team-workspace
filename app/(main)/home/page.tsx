import { getDepts } from "@/lib/dept";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { Event } from "@/models/Event";
import { Directive } from "@/models/Directive";
import { pendingDirectiveQuery } from "@/lib/directives";
import { teamFilter, ownOrSharedFilter, noticeFilter } from "@/lib/scope";
import { Notice } from "@/models/Notice";
import { Reservation } from "@/models/Reservation";
import { User } from "@/models/User";
import "@/models/Team";
import { Resource } from "@/models/Resource";
import { Category } from "@/models/Category";
import StartCard, { type StartItem } from "@/components/home/StartCard";
import {
  visibleTeamIds, canUseDirectives, canApproveUsers, isDeptHead, type SessionUser,
} from "@/lib/permissions";
import { Icon } from "@/components/icons";
import HomeWidgets, { type WTask } from "@/components/home/HomeWidgets";
import AutoRefresh from "@/components/AutoRefresh";
import { DEFAULT_LAYOUT, BOARD_LAYOUT, type WidgetSlot } from "@/lib/widgets";
import { boardHomeData } from "@/lib/boardHome";
import { isBoardRole, isDeptLead } from "@/lib/permissions";
import { usesCheckups } from "@/lib/checkups";
import { Checkup } from "@/models/Checkup";
import { Meeting } from "@/models/Meeting";
import { WorkReport } from "@/models/WorkReport";
import { periodOf } from "@/lib/docs";
import { scrubEvent } from "@/lib/itemVisibility";
import { certaintyScope } from "@/lib/certainty";

export const dynamic = "force-dynamic";

// ── KST(한국시간) 기준 오늘 경계 (서버는 UTC로 돌기 때문에 명시 변환) ──
function kstToday() {
  const now = new Date();
  const kst = new Date(now.getTime() + 9 * 3600_000);
  const y = kst.getUTCFullYear(), m = kst.getUTCMonth(), d = kst.getUTCDate();
  const start = new Date(Date.UTC(y, m, d) - 9 * 3600_000); // KST 자정 = UTC-9h
  const end = new Date(start.getTime() + 24 * 3600_000);
  return { start, end, kst };
}

export default async function HomePage({ searchParams }: { searchParams?: { denied?: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser & { name: string };

  await connectDB();
  const { start, end, kst } = kstToday();

  const scope = visibleTeamIds(user);
  const noScope = scope !== "all" && scope.length === 0;
  const scoped = (q: any) => {
    if (scope !== "all") q.teamIds = { $in: scope.length ? scope : [] };
    return Object.assign(q, certaintyScope(user)); // 제안 일정은 부장단·과장만
  };

  // 이번 달(KST) 경계 — 미니 달력 + 진행 현황용
  const kY = kst.getUTCFullYear(), kM = kst.getUTCMonth();
  const monthStart = new Date(Date.UTC(kY, kM, 1) - 9 * 3600_000);
  const monthEnd = new Date(Date.UTC(kY, kM + 1, 1) - 9 * 3600_000);

  // 대시보드 쿼리는 상호 독립 — 병렬 실행으로 첫 로딩 단축
  const dirQ: any = pendingDirectiveQuery(user);
  const [todayTasks, eventsAll, pendingDirs, todayResv, pendingUsers, monthTasks, upcomingTasks, meDoc, myTasks, recentNotices] = (await Promise.all([
    // 1) 오늘 일정 (조회 범위 내)
    noScope ? [] : Task.find(scoped({ startDate: { $lt: end }, endDate: { $gt: start } }))
      .populate("teamIds", "name color").sort({ allDay: -1, startDate: 1 }).limit(6).lean(),
    // 2) 행사 — 진행 중 + 마감 임박 집계용 (삭제·종료된 행사 제외)
    noScope ? [] : Event.find({ deletedAt: null, closedAt: null, ...(teamFilter(user, "teamIds") ?? {}) }).sort({ eventDate: 1 }).limit(100).lean(),
    // 3) 대기 중 TODO (지시함 조회 규칙)
    canUseDirectives(user)
      ? Directive.find(dirQ).populate("teamId", "name color").sort({ dueDate: 1, createdAt: -1 }).limit(4).lean()
      : [],
    // 4) 오늘 자원 예약 (우리 과 예약 — 부장단·관리자는 전체)
    noScope ? [] : Reservation.find({ ...(teamFilter(user, "teamId") ?? {}), status: "booked", startAt: { $lt: end }, endAt: { $gt: start } })
      .populate("resourceId", "name").populate("teamId", "name color").sort({ startAt: 1 }).limit(6).lean(),
    // 5) 승인 대기 (승인권자만)
    canApproveUsers(user) ? User.countDocuments({ status: "pending", ...(isDeptHead(user.role) ? { teamId: user.teamId } : {}) }) : 0,
    // 6) 이번 달 업무 — 미니 달력 + 진행 현황
    noScope ? [] : Task.find(scoped({ startDate: { $lt: monthEnd }, endDate: { $gt: monthStart } }))
      .select("title startDate endDate allDay status priority location teamIds categoryId") // 미니 달력에 쓰는 것만 (참석 확인·진행 기록 등 큰 필드 제외)
      .populate("categoryId", "name color").sort({ startDate: 1 }).limit(300).lean(),
    // 7) 다가오는 일정 — 지금 이후 시작, 완료 제외
    noScope ? [] : Task.find(scoped({ startDate: { $gt: new Date() }, status: { $ne: "done" } }))
      .populate("teamIds", "name color").populate("categoryId", "name color").sort({ startDate: 1 }).limit(5).lean(),
    // 8) 내 위젯 배치
    User.findById(user.id).select("homeLayout homeLayoutV telegramChatId icalToken weeklyBusy guide").lean(),
    // 9) 내 담당 업무 — 미완료, 마감 임박순 (모든 역할)
    Task.find({ assignees: user.id, status: { $in: ["todo", "in_progress"] } })
      .populate("teamIds", "name color").populate("categoryId", "name color").sort({ endDate: 1 }).limit(6).lean(),
    // 10) 최근 공지 — 고정 우선 (위젯용, 읽음 처리는 공지 페이지에서만)
    Notice.find(noticeFilter(user)).populate("createdBy", "name").sort({ pinned: -1, createdAt: -1 }).limit(4).lean(),
  ])) as [any[], any[], any[], any[], number, any[], any[], any, any[], any[]];

  // 🔒·👔 할 일은 볼 수 있는 사람에게만 (진행률·마감 임박)
  const eventsRaw = (eventsAll as any[]).map((e) => scrubEvent(user, e));
  const upcoming = eventsRaw
    .filter((e) => !e.eventDate || new Date(e.eventDate) >= start)
    .slice(0, 3)
    .map((e) => {
      const total = (e.items ?? []).length;
      const done = (e.items ?? []).filter((i: any) => i.status === "done").length;
      return {
        id: String(e._id), title: e.title, eventDate: e.eventDate,
        total, done, pct: total ? Math.round((done / total) * 100) : 0,
      };
    });
  const soonLimit = new Date(start.getTime() + 7 * 24 * 3600_000);
  const dueSoon = eventsRaw
    .flatMap((e) => (e.items ?? [])
      .filter((i: any) => i.dueDate && i.status !== "done" && new Date(i.dueDate) < soonLimit)
      .map((i: any) => ({
        eventId: String(e._id), eventTitle: e.title, title: i.title,
        dueDate: i.dueDate, overdue: new Date(i.dueDate) < start,
      })))
    .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime())
    .slice(0, 5);

  // ── 위젯 데이터 ──
  const deptMap = new Map((await getDepts()).map((d) => [d.id, d]));
  const mapTask = (t: any): WTask => ({
    id: String(t._id),
    title: t.title,
    startDate: new Date(t.startDate).toISOString(),
    endDate: new Date(t.endDate).toISOString(),
    allDay: !!t.allDay,
    status: t.status,
    priority: t.priority,
    location: t.location ?? "",
    // 과는 populate된 것이면 그대로, id만 있으면 캐시(getDepts)에서
    teams: (t.teamIds ?? []).filter(Boolean).map((tm: any) => tm.name ? { id: String(tm._id), name: tm.name, color: tm.color } : { id: String(tm), name: deptMap.get(String(tm))?.name ?? "", color: deptMap.get(String(tm))?.color ?? "#8b95a1" }),
    category: t.categoryId ? { name: t.categoryId.name ?? "", color: t.categoryId.color ?? "#8b95a1" } : null,
  });

  // 내 위젯 배치 (없으면 기본 배치, 지시 권한 없으면 TODO 위젯 제외)
  const savedLayout: WidgetSlot[] | null = meDoc?.homeLayout?.length ? meDoc.homeLayout.map((w: any) => ({ id: w.id, size: w.size === 2 ? 2 : 1 })) : null;
  // 부장단은 기본이 부장 홈 (프로젝트 D-day 카드·점검 대기·확인 필요·이번 주 마일스톤·밀린 일)
  // 예전에 저장한 배치 — 숫자 요약·응답 카드가 위젯이 되기 전이라, 원래 자리(맨 위)에 붙여 준다
  if (savedLayout && (meDoc?.homeLayoutV ?? 0) < 2) {
    for (const id of ["rsvp", "stats"] as const) if (!savedLayout.some((w) => w.id === id)) savedLayout.unshift({ id, size: 2 });
  }
  const can = {
    todo: canUseDirectives(user),
    checkups: usesCheckups(user) || user.role === "admin",
    meetings: ["leader", "vice_leader", "member", "manager", "deputy", "secretary"].includes(user.role),
    weekreport: isDeptLead(user.role) || isBoardRole(user.role),
  };
  const layout = (savedLayout ?? (isBoardRole(user.role) ? BOARD_LAYOUT : DEFAULT_LAYOUT)).filter((w) => (can as Record<string, boolean>)[w.id] ?? true);
  // 부장 홈 위젯(프로젝트·점검·확인 필요·마일스톤·밀린 일)을 놓은 사람만 계산 — 70명이 동시에 열 때 쿼리 줄이기
  const BOARD_W = ["projects", "review", "memos", "weekms", "overdue"];
  const needBoard = layout.some((w) => BOARD_W.includes(w.id));
  // 행사 할 일 중 내 담당 — 내 담당 업무에 함께 (부장단도 행사 할 일 담당자가 될 수 있다). 부장 홈과 동시에
  const [board, myEvents] = await Promise.all([
    needBoard ? boardHomeData(user) : Promise.resolve({ projects: [], review: [], memos: [], weekMs: [], late: [] } as Awaited<ReturnType<typeof boardHomeData>>),
    Event.find({ deletedAt: null, closedAt: null, items: { $elemMatch: { assigneeId: user.id, status: { $ne: "done" } } } }).select("title eventDate items").lean() as Promise<any[]>,
  ]);
  const myEventItems: WTask[] = myEvents
    .flatMap((e) => (e.items ?? []).filter((it: any) => String(it.assigneeId) === user.id && it.status !== "done").map((it: any) => {
      const due = new Date(it.dueDate ?? e.eventDate ?? Date.now()).toISOString();
      return { id: `ev-${String(it._id)}`, title: it.title, startDate: due, endDate: due, allDay: true, status: it.status === "doing" ? "in_progress" : "todo", priority: "normal", location: "", teams: [], category: null, href: `/events/${String(e._id)}`, sub: e.title };
    }));
  const mytasksAll = [...myTasks.map(mapTask), ...myEventItems].sort((a, b) => a.endDate.localeCompare(b.endDate)).slice(0, 8);

  // 새 위젯(점검·면담·주간 보고) — 놓은 사람만 계산
  const has = (id: string) => layout.some((w) => w.id === id);
  const nowD = new Date();
  const [wCheckups, wMeetings, wReport] = await Promise.all([
    has("checkups") ? Checkup.find({ status: "scheduled", endAt: { $gte: nowD }, $or: [{ hostId: user.id }, { guestId: user.id }] }).populate("hostId", "name").populate("guestId", "name").sort({ startAt: 1 }).limit(5).lean() : [],
    has("meetings") ? Meeting.find({ status: { $in: ["proposed", "confirmed"] }, $or: [{ hostId: user.id }, { guestId: user.id }] }).populate("hostId", "name").populate("guestId", "name").sort({ startAt: 1, createdAt: -1 }).limit(8).lean() : [],
    has("weekreport") ? (async () => {
      const period = periodOf("weekly");
      const people: any[] = isBoardRole(user.role)
        ? await User.find({ role: "leader", status: "active" }).select("name teamId").populate("teamId", "name").lean()
        : await User.find({ teamId: user.teamId, status: "active", role: { $in: ["leader", "vice_leader", "member"] } }).select("name").lean();
      const sent = new Set((await WorkReport.find({ kind: "weekly", period, userId: { $in: people.map((p) => p._id) } }).select("userId").lean()).map((r: any) => String(r.userId)));
      const label = (p: any) => (isBoardRole(user.role) ? `${p.teamId?.name ?? ""} ${p.name}`.trim() : p.name);
      return { period, total: people.length, sent: people.filter((p) => sent.has(String(p._id))).length, missing: people.filter((p) => !sent.has(String(p._id))).map(label).slice(0, 12) };
    })() : null,
  ]) as [any[], any[], { period: string; total: number; sent: number; missing: string[] } | null];

  const widgetData = {
    stats: { today: todayTasks.length, due: dueSoon.length, dueOver: dueSoon.some((d) => d.overdue), todo: canUseDirectives(user) ? pendingDirs.length : null, resv: todayResv.length },
    checkups: wCheckups.map((c: any) => { const host = String(c.hostId?._id) === user.id; return { id: String(c._id), startAt: new Date(c.startAt).toISOString(), other: (host ? c.guestId?.name : c.hostId?.name) ?? "", host, place: c.place ?? "" }; }),
    meetings: wMeetings.filter((m: any) => m.status === "proposed" || (m.startAt && +new Date(m.endAt ?? m.startAt) >= +nowD)).slice(0, 5).map((m: any) => { const host = String(m.hostId?._id) === user.id; return { id: String(m._id), startAt: m.startAt ? new Date(m.startAt).toISOString() : null, other: (host ? m.guestId?.name : m.hostId?.name) ?? "", host, pending: m.status === "proposed", place: m.place ?? "" }; }),
    weekreport: wReport,
    monthTasks: monthTasks.map(mapTask),
    mytasks: mytasksAll,
    upcoming: upcomingTasks.map(mapTask),
    todo: pendingDirs.map((d: any) => ({
      id: String(d._id), title: d.title,
      dueDate: d.dueDate ? new Date(d.dueDate).toISOString() : null,
      teamColor: d.teamId?.color ?? null,
    })),
    reservations: todayResv.map((r: any) => ({
      id: String(r._id),
      start: new Date(r.startAt).toISOString(), end: new Date(r.endAt).toISOString(),
      resource: r.resourceId?.name ?? "자원", teamColor: r.teamId?.color ?? null,
    })),
    duesoon: dueSoon.map((d) => ({ ...d, dueDate: new Date(d.dueDate).toISOString() })),
    events: upcoming.map((e) => ({ id: e.id, title: e.title, total: e.total, pct: e.pct })),
    projects: board.projects, review: board.review, memos: board.memos, weekms: board.weekMs, overdue: board.late,
    notices: recentNotices.map((n: any) => ({
      id: String(n._id),
      title: n.title,
      pinned: !!n.pinned,
      org: !n.teamId, // 전체 공지
      isNew: !(n.readBy ?? []).some((id: any) => String(id) === user.id),
      author: n.createdBy?.name ?? "",
      createdAt: new Date(n.createdAt).toISOString(),
    })),
  };

  // 시작하기 체크리스트 — 과장·부과장·과원, 닫지 않았을 때만 (다 하면 카드가 알아서 안 보인다)
  const startList = await startItems(user, meDoc);

  const dateLabel = kst.toLocaleDateString("ko-KR", { timeZone: "UTC", month: "long", day: "numeric", weekday: "long" });
  const hour = kst.getUTCHours();
  const greet = hour < 6 ? "늦은 밤이에요" : hour < 12 ? "좋은 아침이에요" : hour < 18 ? "좋은 오후예요" : "좋은 저녁이에요";

  return (
    <div className="dash">
      <AutoRefresh />
      {searchParams?.denied && <p className="dash-denied" role="status">그 화면은 볼 수 있는 권한이 없어서 홈으로 왔어요.</p>}
      {/* 히어로 — 인사 (Toss 블루 그라디언트) */}
      <div className="dash-hero">
        <div>
          <p className="dash-date">{dateLabel}</p>
          <h1 className="dash-greet">{greet}, <b>{user.name}</b> 님</h1>
        </div>
        {pendingUsers > 0 && (
          <Link href="/admin/pending" className="dash-alert">
            가입 승인 대기 <b>{pendingUsers}명</b> →
          </Link>
        )}
      </div>

      {startList && <StartCard title={startList.title} items={startList.items} />}

      {/* 위젯 대시보드 — 추가·제거·순서·크기 커스터마이즈 (계정에 저장) */}
      <HomeWidgets initialLayout={layout} can={can} data={widgetData} />
    </div>
  );
}

/** 시작하기 체크리스트 — 실제로 했는지 데이터로 확인 (과장 6 · 부과장 3 · 과원 3). 닫았거나 해당 없으면 null */
async function startItems(user: SessionUser, me: any): Promise<{ title: string; items: StartItem[] } | null> {
  if (me?.guide?.startDone || !user.teamId) return null;
  const role = user.role;
  if (!["leader", "vice_leader", "member"].includes(role)) return null;
  const tg: StartItem = { key: "tg", label: "텔레그램 연결", desc: "일정·참석 확인 알림을 폰으로 받고, 봇으로 바로 일정도 올려요", href: "/settings", done: !!me?.telegramChatId };
  if (role === "member") {
    return {
      title: "시작하기",
      items: [
        tg,
        { key: "busy", label: "🔁 고정 일정 적기", desc: "회사·수업·알바처럼 매주 바쁜 시간 — 모임 날짜·면담 시간 고를 때 피해 가요", href: "/personal", done: (me?.weeklyBusy ?? []).length > 0 },
        { key: "ical", label: "폰 캘린더에 연결 (선택)", desc: "내 담당 일정을 구글·아이폰 캘린더에서 같이 봐요", href: "/settings", done: !!me?.icalToken },
      ],
    };
  }
  const teamId = user.teamId;
  const [hasMember, hasCat, hasRes, hasTask, pendingUsers] = await Promise.all([
    User.exists({ teamId, status: "active", _id: { $ne: user.id } }),
    role === "leader" ? Category.exists({ teamId, isActive: true }) : null,
    role === "leader" ? Resource.exists({ ownerTeamId: teamId }) : null,
    Task.exists({ teamIds: teamId }),
    User.countDocuments({ status: "pending", teamId }), // 우리 과로 가입 신청한 사람
  ]);
  const members: StartItem = {
    key: "members", label: "과원 가입 받기", href: "/admin/pending", done: !!hasMember && pendingUsers === 0,
    desc: pendingUsers > 0 ? `승인 대기 ${pendingUsers}명 — 눌러서 승인해요` : "과원에게 사이트 주소를 알려 주고, 가입 신청이 오면 승인해요",
  };
  const task: StartItem = { key: "task", label: "첫 일정 올리기", desc: "달력 → 일정 추가. 분류만 고르면 참석 확인·촬영 진행이 알아서 켜져요", href: "/calendar", done: !!hasTask };
  if (role === "vice_leader") return { title: "시작하기", items: [tg, members, task] };
  return {
    title: "과장 시작하기",
    items: [
      tg,
      members,
      { key: "cats", label: "우리 과 일정 분류 만들기", desc: "예: 정기 모임·촬영·회의 — 📸 촬영 분류도 여기서 정해요", href: "/admin/categories", done: !!hasCat },
      { key: "res", label: "우리 과 장비 등록", desc: "장비를 등록하면 일정에서 바로 예약돼요 (장비가 없으면 건너뛰어도 돼요)", href: "/admin/resources", done: !!hasRes },
      { key: "dept", label: "우리 과 설정 둘러보기", desc: "관리자 → 우리 과 — 촬영 진행 단계·안 쓰는 메뉴 숨기기", href: "/admin/dept", done: (me?.guide?.seen ?? []).includes("dept-visited") },
      task,
    ],
  };
}
