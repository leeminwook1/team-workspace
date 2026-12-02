import { featuresFor, getDeptById } from "./dept";
import { canApproveUsers, canManageTeams, canUseDirectives, canViewAllTeams, type SessionUser } from "./permissions";
import { NAV_DEFS, type NavDef } from "./nav";

/** 이 사용자가 쓸 수 있는 메뉴 (권한·과 기능 기준, 숨김 설정 전) */
export async function availableNav(user: SessionUser): Promise<NavDef[]> {
  const features = await featuresFor(user);
  const lead = canViewAllTeams(user) || user.role === "leader" || user.role === "vice_leader";
  const ok: Record<string, boolean> = {
    "/overview": canViewAllTeams(user),
    "/pipeline": features.pipeline,
    "/shoots": features.pipeline || features.stats, // 촬영을 관리하는 과
    "/assignments": features.assignments,
    "/stats": lead && features.stats,
    "/team": lead,
    "/directives": canUseDirectives(user),
    "/contests": features.contests,
    "/admin": canApproveUsers(user) || canManageTeams(user),
  };
  return NAV_DEFS.filter((d) => ok[d.href] ?? true);
}

/** 소속 과에서 숨긴 메뉴 (부장단·관리자처럼 소속 과가 없으면 없음) */
export async function hiddenNavOf(user: Pick<SessionUser, "teamId">): Promise<string[]> {
  return (await getDeptById(user.teamId))?.hiddenNav ?? [];
}

/** 과 메뉴 설정 화면에 보일 메뉴 — 그 과에서 쓸 수 있는 것 (과 기능 기준, 역할과 무관한 메뉴는 모두) */
export async function deptNavChoices(teamId: string): Promise<NavDef[]> {
  const d = await getDeptById(teamId);
  const f = d?.features;
  const ok: Record<string, boolean> = {
    "/overview": false, // 부장단·관리자 전용 — 과 설정 대상 아님
    "/pipeline": !!f?.pipeline,
    "/shoots": !!(f?.pipeline || f?.stats),
    "/assignments": !!f?.assignments,
    "/stats": !!f?.stats,
    "/contests": !!f?.contests,
  };
  return NAV_DEFS.filter((n) => ok[n.href] ?? true);
}
