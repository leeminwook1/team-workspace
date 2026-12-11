import type { SessionUser } from "./permissions";

// 일정 확정도 — 확정(confirmed) / 미정(tentative) / 제안(proposed)
//  · 미정·제안은 달력에 점선·흐리게 보이고, 담당·참석 확인·브리핑·리마인더 같은 알림이 가지 않는다
//  · 제안은 부장단·과장(·관리자)만 본다 — 과원 화면·알림에서 빠진다
//  · 확정으로 바꾸는 순간 미뤄 둔 알림(담당 배정·참석 확인)이 나간다

export type Certainty = "confirmed" | "tentative" | "proposed";
export const CERTAINTY_LABEL: Record<Certainty, string> = { confirmed: "확정", tentative: "미정", proposed: "제안" };

/** 알림·리마인더·브리핑용 — 확정된 일정만 (예전 일정은 값이 없으니 확정으로 본다) */
export const CONFIRMED = { certainty: { $nin: ["tentative", "proposed"] } };

/** 제안 일정을 볼 수 있는 사람 — 부장단·과장·관리자 */
export function seesProposed(u: Pick<SessionUser, "role">) {
  return ["admin", "manager", "deputy", "secretary", "leader"].includes(u.role);
}
/** 목록 조회용 — 과원 등은 제안 일정을 빼고 */
export function certaintyScope(u: Pick<SessionUser, "role">): Record<string, any> {
  return seesProposed(u) ? {} : { certainty: { $ne: "proposed" } };
}
export const isConfirmed = (t: { certainty?: string | null }) => !t.certainty || t.certainty === "confirmed";
/** 입력 정리 — 제안은 볼 수 있는 사람만 고를 수 있다 (그 외는 미정으로) */
export function cleanCertainty(v: unknown, u: Pick<SessionUser, "role">): Certainty {
  if (v === "proposed") return seesProposed(u) ? "proposed" : "tentative";
  return v === "tentative" ? "tentative" : "confirmed";
}

/** 이 사람에게 숨겨야 하는 제안 일정인가 — 제안은 부장단·과장·관리자 + 올린 사람·담당자만 (댓글·참석 확인 등 일정 하위 API 공통) */
export function hiddenProposed(u: Pick<SessionUser, "role" | "id">, t: { certainty?: string | null; createdBy?: any; assignees?: any[] }) {
  if (t.certainty !== "proposed" || seesProposed(u)) return false;
  if (t.createdBy != null && String(t.createdBy?._id ?? t.createdBy) === u.id) return false;
  return !(t.assignees ?? []).some((a: any) => String(a?._id ?? a) === u.id);
}
