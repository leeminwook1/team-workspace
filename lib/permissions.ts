// 직급 체계 — 부장단(부장·서무·총교관) → 과장·부과장 → 과원. 한 사이트에서 여러 과가 함께 쓴다(lib/dept.ts).
// - admin(시스템 관리자): 계정·설정 관리, 전체 권한
// - 부장단 = manager(부장)·secretary(서무)·deputy(총교관): 전체 과 조회·등록·수정, 전체 공지, 가입 승인 (삭제 ✕)
// - leader(과장)·vice_leader(부과장) = "과 책임자": 자기 과 일정 등록·수정·삭제, TODO·공지 작성(과원에게),
//   과원 개인일정 열람
// - leader(과장)만: 자기 과 가입 승인, 과 설정(메뉴·협력 과·진행 단계), 분류·장비 관리 — 부과장은 과장보다 한 단계 아래
// - member(과원): 일정 등록·장비 예약 + 본인이 만든 일정 수정·삭제 + 본인 담당 업무 상태 변경
// 아래의 "팀"은 곧 "과"다. inTeam = 그 과 소속.

export type Role = "admin" | "manager" | "deputy" | "secretary" | "leader" | "vice_leader" | "member";

export type SessionUser = {
  id: string;
  name?: string | null;
  role: Role;
  teamId: string | null;
  status: "pending" | "active" | "disabled";
};

export const BOARD_ROLES: Role[] = ["manager", "secretary", "deputy"]; // 부장단
const ORG_ROLES: Role[] = ["admin", ...BOARD_ROLES]; // 전체 조회
const ALL_TEAM_EDITORS: Role[] = ["admin", ...BOARD_ROLES]; // 전체 등록·수정
export const DEPT_LEADS: Role[] = ["leader", "vice_leader"]; // 과 책임자 (과장·부과장 — 같은 권한)
const APPROVERS: Role[] = ["admin", ...BOARD_ROLES, "leader"]; // 가입 승인 (과장 — 부과장 제외)
const TEAM_EDITORS: Role[] = DEPT_LEADS; // 소속 팀 등록·수정

export const ROLE_LABEL: Record<Role, string> = {
  admin: "시스템 관리자",
  manager: "부장",
  secretary: "서무",
  deputy: "총교관",
  leader: "과장",
  vice_leader: "부과장",
  member: "과원",
};
// 직급 표시 순서 (선택 목록·정렬용)
export const ROLE_ORDER: Role[] = ["manager", "secretary", "deputy", "leader", "vice_leader", "member", "admin"];
export function isBoardRole(role: Role) {
  return BOARD_ROLES.includes(role);
}
export function isTeamRole(role: Role) {
  return role === "leader" || role === "vice_leader" || role === "member";
}
/** 과 책임자(과장·부과장)인가 */
export function isDeptLead(role: Role | string | null | undefined) {
  return DEPT_LEADS.includes(role as Role);
}
/** 과장인가 — 가입 승인·과 설정·분류·장비 관리처럼 과장만 하는 일 */
export function isDeptHead(role: Role | string | null | undefined) {
  return role === "leader";
}

export function isActive(u: SessionUser) {
  return u.status === "active";
}
export function canViewAllTeams(u: SessionUser) {
  return ORG_ROLES.includes(u.role);
}
export function inTeam(u: SessionUser, teamId: string) {
  return u.teamId != null && String(u.teamId) === String(teamId);
}
/** 이 과(들)의 문서를 볼 수 있는가 — 부장단·admin은 전체, 그 외엔 소속 과가 하나라도 포함되면 */
export function canSeeTeams(u: SessionUser, teamIds: (string | null | undefined)[]) {
  if (!isActive(u)) return false;
  if (canViewAllTeams(u)) return true;
  const ids = teamIds.filter(Boolean).map(String);
  return ids.length === 0 || ids.some((t) => inTeam(u, t));
}
export function visibleTeamIds(u: SessionUser): string[] | "all" {
  if (canViewAllTeams(u)) return "all";
  return u.teamId ? [u.teamId] : [];
}

export function canCreateTask(u: SessionUser, teamId: string) {
  if (!isActive(u)) return false;
  if (ALL_TEAM_EDITORS.includes(u.role)) return true;
  // 팀원 포함 — 소속 팀이면 누구나 일정 등록 가능
  return isTeamRole(u.role) && inTeam(u, teamId);
}
// 수정: 전사 편집자·팀장·부팀장 (팀원은 본인이 만든 일정만 — canEditTaskDoc에서 처리)
export function canEditTask(u: SessionUser, teamId: string) {
  if (!isActive(u)) return false;
  if (ALL_TEAM_EDITORS.includes(u.role)) return true;
  return TEAM_EDITORS.includes(u.role) && inTeam(u, teamId);
}

export function canDeleteTask(u: SessionUser, teamId: string) {
  if (!isActive(u)) return false;
  if (u.role === "admin") return true;
  return isDeptLead(u.role) && inTeam(u, teamId); // 삭제는 과장·부과장·Admin
}
export function canChangeStatus(u: SessionUser, teamId: string, assigneeIds: string[]) {
  if (canEditTask(u, teamId)) return true;
  return u.role === "member" && inTeam(u, teamId) && assigneeIds.includes(u.id);
}

// ── 행사 관리 (칸반) ──
// 조회는 전체 활성 유저(공유 보드). 관리(등록·수정·단계이동)는 편집자 역할.
// 팀 멤버십과 무관 — 팀은 태깅일 뿐이라 교차팀/무팀 403 함정을 피한다.
const EVENT_MANAGERS: Role[] = ["admin", "manager", "deputy", "secretary", "leader", "vice_leader"];
export function canManageEvents(u: SessionUser) {
  return isActive(u) && EVENT_MANAGERS.includes(u.role);
}
/** 이 행사(참여 과 teamIds)를 관리할 수 있는가 — 부장단·admin은 전체, 과장·부과장은 자기 과 행사 */
export function canManageEventDoc(u: SessionUser, teamIds: string[]) {
  if (!canManageEvents(u)) return false;
  if (ALL_TEAM_EDITORS.includes(u.role)) return true;
  return teamIds.length === 0 || teamIds.some((t) => inTeam(u, t));
}
/**
 * 행사의 주인인가 — 부장단·관리자, 만든 사람, 주관 과(teamIds[0])의 과장·부과장.
 * 나중에 '합류'한 과는 자기 할 일·포지션·식순·문서는 고쳐도, 행사 삭제·종료·제목·날짜 같은 기본 정보는 못 바꾼다
 * (합류는 동의 없이 되므로 합류만으로 남의 행사를 지우거나 바꾸지 못하게).
 */
export function canOwnEvent(u: SessionUser, ev: { createdBy?: any; teamIds?: any[] }) {
  if (!isActive(u)) return false;
  if (u.role === "admin" || BOARD_ROLES.includes(u.role)) return true;
  if (ev.createdBy != null && String(ev.createdBy?._id ?? ev.createdBy) === String(u.id)) return true;
  const host = ev.teamIds?.[0];
  return isDeptLead(u.role) && host != null && inTeam(u, String(host?._id ?? host));
}
export function canDeleteEvent(u: SessionUser, ev: { createdBy?: any; teamIds?: any[] }) {
  return canOwnEvent(u, ev);
}

// ── TODO (지시) ──
// 과장·부과장이 과원에게, 부장단은 과장에게 내린다. 발신: 과장·부과장·부장단·admin. 수신: TODO에 지정된 사람.
// 부장단이 보낸 TODO는 보낸 부장단과 받은 과장이 본다 (과장은 받아서 과원에게 나눠 줄 수 있다).
const DIRECTIVE_SENDERS: Role[] = ["admin", ...BOARD_ROLES, ...DEPT_LEADS];
export function canCreateDirective(u: SessionUser) {
  return isActive(u) && DIRECTIVE_SENDERS.includes(u.role);
}
// 지시를 관리하는 사람(과장·부과장)인가 — 상태 변경·배분·일정 등록
export function isDirectiveLeader(u: SessionUser, teamId: string) {
  return isActive(u) && isDeptLead(u.role) && inTeam(u, teamId);
}
// 이 TODO를 볼 수 있는가 (admin은 전체, 과장·부과장은 자기 과 것, 과원은 자기가 지정된 것만)
export function canViewDirective(u: SessionUser, teamId: string, assigneeIds: string[]) {
  if (!isActive(u)) return false;
  if (u.role === "admin") return true;
  if (isDirectiveLeader(u, teamId)) return true;
  return assigneeIds.includes(String(u.id));
}
// 상태 변경·과원 재배분·일정 등록 (과장 또는 admin, 부장단은 자기가 보낸 TODO)
export function canManageDirective(u: SessionUser, teamId: string, createdById?: string | null) {
  if (!isActive(u)) return false;
  if (u.role === "admin") return true;
  if (BOARD_ROLES.includes(u.role) && createdById != null && String(createdById) === String(u.id)) return true;
  return isDirectiveLeader(u, teamId);
}
// TODO 삭제·본문 수정 (발신자 본인 또는 admin)
export function canEditDirective(u: SessionUser, createdById: string) {
  if (!isActive(u)) return false;
  return u.role === "admin" || String(u.id) === String(createdById);
}
// TODO 메뉴 노출 대상 (발신 가능하거나 과 소속 — 과원은 받은 TODO만 본다)
export function canUseDirectives(u: SessionUser) {
  return isActive(u) && (DIRECTIVE_SENDERS.includes(u.role) || isTeamRole(u.role));
}

// ── 과제 (레퍼런스 촬영 과제) ──
// 출제·마감·피드백: admin 또는 그 팀의 팀장·부팀장. 열람: 그 팀 소속 + 전사 역할. 제출: 그 팀 소속.
export function canManageAssignments(u: SessionUser, teamId: string) {
  if (!isActive(u)) return false;
  if (u.role === "admin") return true;
  return (u.role === "leader" || u.role === "vice_leader") && inTeam(u, teamId);
}
export function canViewAssignment(u: SessionUser, teamId: string) {
  return isActive(u) && (canViewAllTeams(u) || inTeam(u, teamId));
}
// 성장 기록: 본인 + 자기 과 과장 + 관리자. 부과장·부장단·다른 과원은 볼 수 없다 (과원끼리 비교되지 않게)
export function canSeeTeamGrowth(u: SessionUser, teamId: string) {
  return isActive(u) && (u.role === "admin" || (u.role === "leader" && inTeam(u, teamId)));
}
export function canSeeGrowth(u: SessionUser, target: { id: string; teamId: string | null }) {
  return isActive(u) && (u.id === target.id || (!!target.teamId && canSeeTeamGrowth(u, target.teamId)));
}
export function canSubmitAssignment(u: SessionUser, teamId: string) {
  return isActive(u) && isTeamRole(u.role) && inTeam(u, teamId);
}

// ── 개인 캘린더 ──
// 본인 + 과장·부과장(자기 과원 것) + admin + (부장단은 과장·총교관·서무 것) 열람. 수정은 본인만.
// 부장 개인 일정은 본인과 관리자만 본다 (다른 부장단은 못 봄, 2026-12-14 요청). 관리자는 전부
export function canViewPersonalCalendar(viewer: SessionUser, target: { id: string; teamId: string | null; role?: Role }) {
  if (!isActive(viewer)) return false;
  if (String(viewer.id) === String(target.id)) return true;
  if (viewer.role === "admin") return true;
  if (target.role === "manager") return false;
  // 부장단 → 과장 개인 캘린더, 부장단 안에서는 총교관·서무 것 (부과장·과원은 과장이 본다)
  if (BOARD_ROLES.includes(viewer.role) && (target.role === "leader" || target.role === "deputy" || target.role === "secretary")) return true;
  return isDeptLead(viewer.role) && viewer.teamId != null && target.teamId != null
    && String(viewer.teamId) === String(target.teamId);
}

// ── 공지사항 ──
// 조회: 자기 과 공지 + 전체 공지 + 내가 올린 공지 (admin만 전부 — 부장단도 다른 과 공지는 안 봄). 작성: 과장·부과장(자기 과) · 부장단·admin(아무 과 또는 전체).
// 수정·삭제: 작성자 본인 또는 admin.
export function canCreateNotice(u: SessionUser) {
  return isActive(u) && (ALL_TEAM_EDITORS.includes(u.role) || isDeptLead(u.role));
}
/** 이 대상(teamId, null=전체)으로 공지를 올릴 수 있는가 */
export function canPostNoticeTo(u: SessionUser, teamId: string | null) {
  if (!isActive(u)) return false;
  if (ALL_TEAM_EDITORS.includes(u.role)) return true;
  return isDeptLead(u.role) && teamId != null && inTeam(u, teamId);
}
/** 이 공지를 볼 수 있는가 */
export function canSeeNotice(u: SessionUser, teamId: string | null, createdById?: string | null) {
  if (!isActive(u)) return false;
  if (teamId == null || u.role === "admin") return true;
  if (createdById != null && String(createdById) === String(u.id)) return true;
  return inTeam(u, teamId);
}
export function canEditNotice(u: SessionUser, createdById: string) {
  return isActive(u) && (u.role === "admin" || String(u.id) === String(createdById));
}

// ── 피드백 게시판 ──
// 작성·댓글·공감: 전체 활성 사용자. 상태 변경(접수→진행중→반영): admin. 삭제·본문 수정: 작성자 또는 admin.
export function canManageFeedback(u: SessionUser) {
  return isActive(u) && u.role === "admin";
}
export function canEditFeedback(u: SessionUser, createdById: string) {
  return isActive(u) && (u.role === "admin" || String(u.id) === String(createdById));
}

export function canApproveUsers(u: SessionUser) {
  return isActive(u) && APPROVERS.includes(u.role); // admin·부장단·과장·부과장
}
/**
 * 승인하면서 줄 수 있는 직급 — 부과장·과원은 승인 권한자 누구나(과장은 자기 과),
 * 과장 이상(과장·부장단·시스템 관리자)은 시스템 관리자만
 */
export const LEAD_GRANTABLE: Role[] = ["member", "vice_leader"];
export function canGrantRole(u: SessionUser, role: string) {
  if (!canApproveUsers(u)) return false;
  return u.role === "admin" || LEAD_GRANTABLE.includes(role as Role);
}
/** 이 과로 신청한 사람을 승인할 수 있는가 — 과장·부과장은 자기 과만 */
export function canApproveInto(u: SessionUser, teamId: string | null) {
  if (!canApproveUsers(u)) return false;
  if (!isDeptHead(u.role)) return true; // 관리자·부장단
  return teamId != null && inTeam(u, teamId);
}

// ── 생일관리·과원 기본정보 ──
// 부장단·관리자는 모든 과, 과장은 자기 과만. 부과장·과원은 볼 수 없다 (2026-12-23 요청: "부장단, 과장까지만")
export function canSeeBirthdays(u: SessionUser) {
  return isActive(u) && (ORG_ROLES.includes(u.role) || (u.role === "leader" && !!u.teamId));
}
export function canSeeBirthdayOf(u: SessionUser, teamId: string | null) {
  return canSeeBirthdays(u) && (ORG_ROLES.includes(u.role) || (teamId != null && inTeam(u, teamId)));
}

// ── 분류(카테고리) 관리 ──
// admin·부장단: 모든 분류(전체 공통 포함). 과장: 자기 과 전용 분류만 추가·수정·삭제.
export function canManageCategories(u: SessionUser) {
  return isActive(u) && (ALL_TEAM_EDITORS.includes(u.role) || (isDeptHead(u.role) && u.teamId != null));
}
/** 이 분류(teamId, null=전체 공통)를 관리할 수 있는가 */
export function canManageCategory(u: SessionUser, teamId: string | null) {
  if (!canManageCategories(u)) return false;
  if (ALL_TEAM_EDITORS.includes(u.role)) return true;
  return teamId != null && inTeam(u, teamId);
}

// 부재·휴가 등록/삭제 — 본인 / admin·부장단 / 과장·부과장
export function canManageAbsence(u: SessionUser, target: { id: string; teamId: string | null }) {
  if (!isActive(u)) return false;
  if (String(u.id) === String(target.id)) return true;
  if (ALL_TEAM_EDITORS.includes(u.role)) return true;
  return isDeptLead(u.role) && u.teamId != null && target.teamId != null
    && String(u.teamId) === String(target.teamId);
}

// ── 장비(자원) ──
// 장비는 소속 과가 관리한다 — 그 과 과장이 추가·수정·삭제, 공용(소속 없음)은 시스템 관리자만.
// 다른 과 장비 대여 요청도 그 과 과장이 승인한다.
export function canManageResourceOf(u: SessionUser, ownerTeamId: string | null | undefined) {
  if (!isActive(u)) return false;
  if (u.role === "admin") return true;
  return u.role === "leader" && ownerTeamId != null && inTeam(u, String(ownerTeamId));
}
/** 자원 관리 화면을 열 수 있는가 — 관리자, 소속 과가 있는 과장 */
/** 관리자 → 우리 과 (과에 대한 설정 — 촬영 진행 단계·우리 과 메뉴) — 그 과 과장만 (저장 API와 같은 기준) */
export function canManageDept(u: SessionUser) {
  return isActive(u) && isDeptHead(u.role) && !!u.teamId;
}
export function canOpenResourceAdmin(u: SessionUser) {
  return isActive(u) && (u.role === "admin" || (u.role === "leader" && !!u.teamId));
}

export function canManageTeams(u: SessionUser) {
  return isActive(u) && u.role === "admin"; // 시스템 관리 = 시스템 관리자만
}
export function canReserve(u: SessionUser, teamId: string) {
  return canCreateTask(u, teamId);
}
// 장비 반납 처리 — 예약자 본인, admin·부장단, 그 예약 과의 과장·부과장, 또는 그 장비 담당자
export function canMarkReturned(u: SessionUser, reservedById: string, resourceManagerId?: string | null, reservationTeamId?: string | null) {
  if (!isActive(u)) return false;
  if (ALL_TEAM_EDITORS.includes(u.role)) return true;
  if (isDeptLead(u.role) && (reservationTeamId == null || inTeam(u, reservationTeamId))) return true;
  if (String(reservedById) === String(u.id)) return true;
  return resourceManagerId != null && String(resourceManagerId) === String(u.id);
}

// ── 다중 팀 업무(협업) 기준 헬퍼 ──
export function canCreateTaskInAll(u: SessionUser, teamIds: string[]) {
  return teamIds.length > 0 && teamIds.every((id) => canCreateTask(u, id));
}
export function canEditTaskAny(u: SessionUser, teamIds: string[]) {
  return teamIds.some((id) => canEditTask(u, id));
}
export function canDeleteTaskAny(u: SessionUser, teamIds: string[]) {
  return teamIds.some((id) => canDeleteTask(u, id));
}
// 문서 단위 수정·삭제 — 역할 권한 또는 본인이 만든 일정 (팀원의 자기 일정 관리)
// allDepts(🏢 전체 과 일정) — 모든 과가 teamIds에 들어 있어도 과장·부과장은 못 고친다: 부장단·관리자·올린 사람만
const isCreator = (u: SessionUser, createdById: string | null) => isActive(u) && createdById != null && String(createdById) === String(u.id);
export function canEditTaskDoc(u: SessionUser, teamIds: string[], createdById: string | null, allDepts = false) {
  if (allDepts) return (isActive(u) && ORG_ROLES.includes(u.role)) || isCreator(u, createdById);
  return canEditTaskAny(u, teamIds) || isCreator(u, createdById);
}
export function canDeleteTaskDoc(u: SessionUser, teamIds: string[], createdById: string | null, allDepts = false) {
  if (allDepts) return (isActive(u) && ORG_ROLES.includes(u.role)) || isCreator(u, createdById);
  // 삭제는 주관 과(teamIds[0])만 — 합류한 과는 함께 고칠 수는 있어도 지우지는 못한다 (보안 점검 2026-12-15)
  return canDeleteTaskAny(u, teamIds.slice(0, 1)) || isCreator(u, createdById);
}
export function canChangeStatusAny(u: SessionUser, teamIds: string[], assigneeIds: string[]) {
  return teamIds.some((id) => canChangeStatus(u, id, assigneeIds));
}
