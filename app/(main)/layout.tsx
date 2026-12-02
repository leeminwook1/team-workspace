import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import Link from "next/link";
import { connectDB } from "@/lib/mongodb";
import { Directive } from "@/models/Directive";
import { pendingDirectiveQuery } from "@/lib/directives";
import { Notice } from "@/models/Notice";
import { User } from "@/models/User";
import { canApproveUsers, canManageTeams, canUseDirectives, canViewAllTeams, ROLE_LABEL, type SessionUser } from "@/lib/permissions";
import LogoutButton from "@/components/LogoutButton";
import NavLinks, { BottomNav, type NavItem } from "@/components/NavLinks";
import ThemeToggle from "@/components/ThemeToggle";
import GlobalSearch from "@/components/GlobalSearch";
import NotificationBell from "@/components/NotificationBell";
import ErrorReporter from "@/components/ErrorReporter";
import { InstallBanner } from "@/components/PwaSupport";
import { pendingCollabCount } from "@/lib/collab";
import { Icon } from "@/components/icons";
import { featuresFor, getDeptById, APP_NAME } from "@/lib/dept";
import { ownOrSharedFilter } from "@/lib/scope";

export const dynamic = "force-dynamic";

// 대기 중인 TODO 개수 — 사이드바 뱃지용 (과원은 내 몫 미완료). 실패해도 화면을 막지 않는다.
async function pendingDirectiveCount(user: SessionUser): Promise<number> {
  if (!canUseDirectives(user)) return 0;
  try {
    await connectDB();
    return await Directive.countDocuments(pendingDirectiveQuery(user));
  } catch {
    return 0;
  }
}

// 안 읽은 공지 개수 — 사이드바 뱃지용. 마지막 열람 이후 올라온 공지만. 실패해도 화면을 막지 않는다.
async function unreadNoticeCount(user: SessionUser): Promise<number> {
  try {
    await connectDB();
    const me: any = await User.findById(user.id).select("lastNoticeReadAt").lean();
    const since = me?.lastNoticeReadAt ?? new Date(0);
    return await Notice.countDocuments({ createdAt: { $gt: since }, ...ownOrSharedFilter(user, "teamId") });
  } catch {
    return 0;
  }
}

export default async function MainLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  if (session.user.status !== "active") redirect("/pending");

  const user = session.user as SessionUser & { name: string };
  const showAdmin = canApproveUsers(user) || canManageTeams(user);
  const [todoBadge, noticeBadge, features, myDept, collabBadge] = await Promise.all([
    pendingDirectiveCount(user),
    unreadNoticeCount(user),
    featuresFor(user),
    getDeptById(user.teamId),
    pendingCollabCount(user).catch(() => 0),
  ]);
  // 브랜드 — 소속 과 이름 (부장단·관리자는 앱 이름)
  const brandName = myDept?.name ?? APP_NAME;
  const brand = (
    <>
      <img className="glyph glyph-img" src="/chq-icon.svg" alt="" />
      <span className="word">{brandName.endsWith("과") && brandName.length > 1 ? <>{brandName.slice(0, -1)}<b>과</b></> : brandName}</span>
    </>
  );

  const showTeamBoard = canViewAllTeams(user) || user.role === "leader" || user.role === "vice_leader";
  const navItems: NavItem[] = [
    { href: "/home", label: "홈", icon: "home" },
    ...(canViewAllTeams(user) ? [{ href: "/overview", label: "한눈 보기", icon: "grid" as const }] : []),
    { href: "/calendar", label: "달력", icon: "calendar" },
    { href: "/personal", label: "내 캘린더", icon: "userLine" },
    ...(features.pipeline ? [{ href: "/pipeline", label: "촬영 진행", icon: "check" as const }] : []),
    ...(features.pipeline ? [{ href: "/archive", label: "촬영 아카이브", icon: "images" as const }] : []),
    { href: "/collab", label: "협업 요청", icon: "link", badge: collabBadge },
    ...(showTeamBoard ? [{ href: "/team", label: "과원 현황", icon: "users" as const }] : []),
    { href: "/resources", label: "자원 예약", icon: "resources" },
    { href: "/events", label: "행사 관리", icon: "board" },
    ...(features.assignments ? [{ href: "/assignments", label: "과제", icon: "camera" as const }] : []),
    ...(showTeamBoard && features.stats ? [{ href: "/stats", label: "통계", icon: "chart" as const }] : []),
    ...(features.contests ? [{ href: "/contests", label: "공모전·전시", icon: "trophy" as const }] : []),
    ...(canUseDirectives(user) ? [{ href: "/directives", label: "TODO", icon: "inbox" as const, badge: todoBadge }] : []),
    { href: "/notices", label: "공지사항", icon: "megaphone", badge: noticeBadge },
    { href: "/feedback", label: "피드백", icon: "chat" },
    ...(showAdmin ? [{ href: "/admin", label: "관리자", icon: "admin" as const }] : []),
  ];

  const roleLabel = ROLE_LABEL[user.role] ?? "과원";

  return (
    <div className="shell">
      {/* ── 데스크톱 사이드바 ── */}
      <aside className="side">
        <div className="side-brand-row">
          <Link href="/home" className="brand" aria-label="홈으로">
            {brand}
          </Link>
          <div className="side-brand-actions">
            <ThemeToggle />
            <NotificationBell />
          </div>
        </div>
        <GlobalSearch />
        <NavLinks items={navItems} />
        <div className="side-foot">
          <Link href="/help" className="side-help">📖 사용 안내</Link>
          <div className="side-user-row">
            <Link href="/settings" className="side-user" title="내 계정 · 설정">
              <span className="avatar avatar-set" aria-hidden>
                {user.name.slice(0, 1)}
                <span className="avatar-gear"><Icon name="gear" size={9} strokeWidth={2.4} /></span>
              </span>
              <div className="side-user-info">
                <div className="side-user-name">{user.name}</div>
                <div className="side-user-role">{roleLabel}</div>
              </div>
            </Link>
            <LogoutButton small />
          </div>
        </div>
      </aside>

      {/* ── 모바일 상단바 ── */}
      <header className="topbar-m">
        <Link href="/home" className="brand" aria-label="홈으로">
          {brand}
        </Link>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <GlobalSearch compact />
          <NotificationBell />
          <Link href="/settings" className="avatar avatar-set" aria-label="내 계정 설정" style={{ textDecoration: "none" }}>
            {user.name.slice(0, 1)}
            <span className="avatar-gear" aria-hidden><Icon name="gear" size={9} strokeWidth={2.4} /></span>
          </Link>
          <ThemeToggle />
          <LogoutButton small />
        </div>
      </header>

      <main className="main">{children}</main>
      <ErrorReporter />

      {/* ── 모바일 하단 탭바 ── */}
      <BottomNav items={navItems} />
      <InstallBanner />
    </div>
  );
}
