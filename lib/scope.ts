import { visibleTeamIds, type SessionUser } from "./permissions";

/**
 * 과 범위 조회 필터 — 부장단·관리자는 전체(pick이 있으면 그 과만), 과원은 소속 과만.
 * 볼 수 있는 과가 없으면 null (호출한 쪽에서 빈 결과를 돌려준다).
 * field: 문서의 과 필드 (teamIds 배열이든 teamId 단일이든 같은 식으로 매치)
 */
export function teamFilter(user: SessionUser, field = "teamIds", pick?: string | null): Record<string, any> | null {
  const scope = visibleTeamIds(user);
  if (scope === "all") return pick ? { [field]: pick } : {};
  if (scope.length === 0) return null;
  return { [field]: pick && scope.includes(pick) ? pick : { $in: scope } };
}

/** 과 전용 또는 공용(null) 항목 — 분류·장비·세트·공지처럼 "공통 + 우리 과" 를 보여줄 때 */
export function ownOrSharedFilter(user: SessionUser, field: string, pick?: string | null): Record<string, any> {
  const scope = visibleTeamIds(user);
  if (scope === "all") return pick ? { [field]: { $in: [pick, null] } } : {};
  return { [field]: { $in: [...scope, null] } };
}

/**
 * 공지 조회 범위 — 누구나 우리 과 공지 + 전체 공지 (+ 내가 올린 공지).
 * 부장단도 다른 과 공지는 보지 않는다 (부장단 소속 공지·전체 공지만). 시스템 관리자만 전부.
 */
export function noticeFilter(user: SessionUser): Record<string, any> {
  if (user.role === "admin") return {};
  return { $or: [{ teamId: { $in: [...(user.teamId ? [user.teamId] : []), null] } }, { createdBy: user.id }] };
}
