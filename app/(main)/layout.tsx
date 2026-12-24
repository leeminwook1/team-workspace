import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import Link from "next/link";
import { connectDB } from "@/lib/mongodb";
import { Directive } from "@/models/Directive";
import { pendingDirectiveQuery } from "@/lib/directives";
import { Notice } from "@/models/Notice";
import { User } from "@/models/User";
import { canUseDirectives, ROLE_LABEL, type SessionUser } from "@/lib/permissions";
import LogoutButton from "@/components/LogoutButton";
import NavLinks, { BottomNav, type NavItem } from "@/components/NavLinks";
import ThemeToggle from "@/components/ThemeToggle";
import GlobalSearch from "@/components/GlobalSearch";
import UserMenu from "@/components/UserMenu";
import PageSubToggle from "@/components/PageSubToggle";
import SessionTimer from "@/components/SessionTimer";
import TgOpenWeb from "@/components/TgOpenWeb";
import HubTabs from "@/components/HubTabs";
import TgBroken from "@/components/TgBroken";
import { failOf } from "@/lib/tgHealth";
import NotificationBell from "@/components/NotificationBell";
import ErrorReporter from "@/components/ErrorReporter";
import { InstallBanner } from "@/components/PwaSupport";
import { pendingCollabCount } from "@/lib/collab";
import { availableNav, canHideOwnMenu, hiddenNavOf } from "@/lib/navAccess";
import { mergeNav, NAV_GROUP_LABEL } from "@/lib/nav";
import { Icon } from "@/components/icons";
import { getDeptById, APP_NAME } from "@/lib/dept";
import { noticeFilter } from "@/lib/scope";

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
    return await Notice.countDocuments({ createdAt: { $gt: since }, ...noticeFilter(user) });
  } catch {
    return 0;
  }
}

export default async function MainLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  if (session.user.status !== "active") redirect("/pending");

  const user = session.user as SessionUser & { name: string };
  const [todoBadge, noticeBadge, myDept, collabBadge, meNav] = await Promise.all([
    pendingDirectiveCount(user),
    unreadNoticeCount(user),
    getDeptById(user.teamId),
    pendingCollabCount(user).catch(() => 0),
    User.findById(user.id).select("mobileNav myHiddenNav mustChangePassword guide telegramChatId tgFail").lean().catch(() => null) as Promise<any>,
  ]);
  // 브랜드 — 소속 과 이름 (부장단·관리자는 앱 이름)
  const brandName = myDept?.name ?? APP_NAME;
  const brand = (
    <>
      <img className="glyph glyph-img" src="/chq-icon.svg" alt="" />
      <span className="word">{brandName.endsWith("과") && brandName.length > 1 ? <>{brandName.slice(0, -1)}<b>과</b></> : brandName}</span>
    </>
  );

  // 메뉴 — 권한·과 기능으로 쓸 수 있는 것 중 우리 과가 숨기지 않은 것 (lib/nav.ts, 과 관리·관리자 → 우리 과)
  const [navDefs, deptHidden] = await Promise.all([availableNav(user), hiddenNavOf(user)]);
  // + 내가 숨긴 메뉴 (부장단·과장·부과장 — 설정 → 내 메뉴)
  const hiddenNav = [...deptHidden, ...(canHideOwnMenu(user) ? meNav?.myHiddenNav ?? [] : [])];
  const badges: Record<string, number> = { "/directives": todoBadge, "/notices": noticeBadge, "/collab": collabBadge };
  const navItems: NavItem[] = mergeNav(navDefs
    .filter((d) => d.fixed || !hiddenNav.includes(d.href))
    .map((d) => ({ href: d.href, label: d.label, icon: d.icon, group: NAV_GROUP_LABEL[d.group], badge: badges[d.href], desc: d.desc, external: d.external, foot: d.group === "foot" })));

  const tgFail = failOf(meNav);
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
        <SessionTimer />
        <GlobalSearch />
        <NavLinks items={navItems} />
        <div className="side-foot">
          <div className="side-help-row">
            <Link href="/help" className="side-help" data-tip="help-link">📖 사용 안내</Link>
            {navItems.some((i) => i.foot) && <Link href="/feedback" className="side-help">💡 피드백</Link>}
          </div>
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
          <SessionTimer compact warnOnly />
          <GlobalSearch compact />
          <NotificationBell />
          <UserMenu name={user.name} role={roleLabel} />
        </div>
      </header>

      <main className="main">
        <TgOpenWeb />
        {tgFail && <TgBroken kind={tgFail.kind} />}
        {meNav?.mustChangePassword && (
          <Link href="/settings" className="banner-warn" style={{ display: "block", margin: "0 0 12px", padding: "10px 14px", borderRadius: 12, background: "var(--warn-bg, #fff4e5)", color: "var(--warn-fg, #b25e00)", fontWeight: 600, textDecoration: "none" }}>
            🔑 임시 비밀번호로 로그인했어요. 내 계정에서 새 비밀번호로 바꿔 주세요 →
          </Link>
        )}
        <HubTabs items={navItems} />
        {children}
      </main>
      <ErrorReporter />
      <PageSubToggle />

      {/* ── 모바일 하단 탭바 ── */}
      <BottomNav items={navItems} mine={meNav?.mobileNav ?? []} />
      <InstallBanner seen={(meNav?.guide?.seen ?? []).includes("install-banner")} />
    </div>
  );
}
