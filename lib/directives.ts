import { isDeptLead, isBoardRole, type SessionUser } from "./permissions";

// TODO 조회 범위 — admin은 전체, 과장·부과장은 자기 과 TODO(+ 자기가 받은 것), 과원은 자기가 지정된 TODO만
export function directiveScope(user: SessionUser): Record<string, any> {
  if (user.role === "admin") return {};
  if (isBoardRole(user.role)) return { createdBy: user.id }; // 부장단 — 내가 과장에게 보낸 TODO
  const mine = { assignments: { $elemMatch: { userId: user.id } } };
  if (isDeptLead(user.role) && user.teamId) return { $or: [{ teamId: user.teamId }, mine] };
  return mine;
}

// 대기 중인 TODO — 과장: 우리 과에서 완료·보류가 아닌 것 / 과원: 내 몫을 아직 완료 안 한 것
export function pendingDirectiveQuery(user: SessionUser): Record<string, any> {
  const open = { status: { $in: ["todo", "in_progress"] } };
  if (user.role === "admin") return open;
  if (isBoardRole(user.role)) return { ...open, createdBy: user.id };
  if (isDeptLead(user.role) && user.teamId) return { ...open, teamId: user.teamId };
  return { ...open, assignments: { $elemMatch: { userId: user.id, done: false } } };
}
