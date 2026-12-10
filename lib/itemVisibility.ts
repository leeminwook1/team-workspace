import { isBoardRole, isDeptLead, type SessionUser } from "./permissions";

// 항목별 공개 범위 — 행사 할 일·마일스톤 (메모는 lib/memos.ts)
//  · all(기본): 그 행사를 볼 수 있는 모두
//  · leads: 과장까지 — 부장단·과장·부과장·관리자 + 만든 사람·맡긴 사람·담당자
//  · me: 나만 — 만든 사람·맡긴 사람·담당자·관리자
export type Visibility = "all" | "leads" | "me";
export const VIS_LABEL: Record<Visibility, string> = { all: "👀 전체", leads: "👔 과장까지", me: "🔒 나만" };

export function canSeeItem(u: SessionUser, it: { visibility?: string | null; createdBy?: any; ownerId?: any; assigneeId?: any }) {
  const v = it.visibility ?? "all";
  if (v === "all" || u.role === "admin") return true;
  const mine = [it.createdBy, it.ownerId, it.assigneeId].some((x) => x && String(x?._id ?? x) === u.id);
  if (mine) return true;
  return v === "leads" && (isBoardRole(u.role) || isDeptLead(u.role));
}
export const cleanVis = (v: unknown): Visibility => (v === "leads" || v === "me" ? v : "all");

/** 행사 문서에서 이 사람이 못 보는 할 일·마일스톤을 뺀 사본 — 홈·간트·검색처럼 행사를 통째로 읽는 곳에서 */
export function scrubEvent<T extends { items?: any[]; milestones?: any[] }>(u: SessionUser, e: T): T {
  return { ...e, items: (e.items ?? []).filter((it) => canSeeItem(u, it)), milestones: (e.milestones ?? []).filter((m) => canSeeItem(u, m)) };
}
