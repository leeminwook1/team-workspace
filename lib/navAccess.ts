import { featuresFor, getDeptById } from "./dept";
import { canApproveUsers, canManageTeams, canSeeBirthdays, canUseDirectives, canViewAllTeams, type SessionUser } from "./permissions";
import { NAV_DEFS, type NavDef } from "./nav";
import { usesCheckups } from "./checkups";

/** 이 사용자가 쓸 수 있는 메뉴 (권한·과 기능 기준, 숨김 설정 전) */
export async function availableNav(user: SessionUser): Promise<NavDef[]> {
  const features = await featuresFor(user);
  const lead = canViewAllTeams(user) || user.role === "leader" || user.role === "vice_leader";
  const ok: Record<string, boolean> = {
    "/pipeline": features.pipeline,
    "/shoots": features.pipeline, // 촬영 진행을 쓰는 과(사진과)만
    "/assignments": features.assignments,
    "/editor": features.pipeline || features.assignments, // 사진 편집(PixelForge) — 촬영·과제를 쓰는 과
    "/video": features.pipeline || features.assignments, // 영상 편집(편집대) — 촬영·과제를 쓰는 과
    "/stats": lead, // 모든 과 (촬영 항목은 촬영 쓰는 과만 화면 안에서)
    "/team": lead,
    "/handover": lead, // 인수인계 — 과장·부과장·부장단·관리자 (lib/handover.ts canHandover)
    "/directives": canUseDirectives(user),
    "/polls": !!user.teamId && ["leader", "vice_leader", "member"].includes(user.role), // 모임 날짜 — 과에 속한 사람
    "/meetings": ["leader", "vice_leader", "member", "manager", "deputy", "secretary"].includes(user.role), // 면담 — 과장·부과장·부장단은 잡고, 과원은 받은 면담 시간 고르기·확인
    "/contests": features.contests,
    "/checkups": usesCheckups(user) || user.role === "admin", // 부장단 1:1 점검 — 부장단·과장 (과원 X)
    "/birthdays": canSeeBirthdays(user), // 생일관리 — 부장단·과장·관리자 (부과장·과원 X)
    "/admin": canApproveUsers(user) || canManageTeams(user),
  };
  return NAV_DEFS.filter((d) => ok[d.href] ?? true);
}

/** 내 메뉴를 따로 숨길 수 있는 사람 — 부장단·과장·부과장 (과원 메뉴는 과장이 과 전체로) */
export function canHideOwnMenu(user: Pick<SessionUser, "role">) {
  return ["admin", "manager", "deputy", "secretary", "leader", "vice_leader"].includes(user.role);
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
    "/pipeline": !!f?.pipeline,
    "/shoots": !!f?.pipeline,
    "/assignments": !!f?.assignments,
    "/editor": !!f?.pipeline || !!f?.assignments,
    "/contests": !!f?.contests,
    "/birthdays": false, // 과원에게는 없는 메뉴라 과 메뉴 설정에도 이름을 보이지 않는다
  };
  return NAV_DEFS.filter((n) => ok[n.href] ?? true);
}
