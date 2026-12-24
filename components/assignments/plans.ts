// 제출물 ↔ 출사 계획 — 영상 만들기·발표 자료 만들기가 함께 쓴다
export type Person = { id: string; name: string };
export type Plan = { id: string; createdBy: Person; members: Person[]; startAt: string; place: string };
export const dayText = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric" });

/** 이 제출에 해당하는 출사 계획 — 올렸거나 같이 간 계획, 최근 것 먼저 */
export function plansFor(plans: Plan[] | null, s: { user: Person | null; members?: Person[] }) {
  const ids = new Set([s.user?.id, ...(s.members ?? []).map((m) => m.id)]);
  return (plans ?? []).filter((p) => ids.has(p.createdBy.id) || p.members.some((m) => ids.has(m.id))).sort((x, y) => y.startAt.localeCompare(x.startAt));
}
