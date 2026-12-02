import { User } from "@/models/User";
import { CollabRequest } from "@/models/CollabRequest";
import { canViewAllTeams, isDeptLead, inTeam, isActive, type SessionUser } from "./permissions";

// 과 사이 협업 요청 — 권한·직렬화 공용

/** 받은 요청에 답할 수 있는가 (수락·거절) — 받은 과 과장·부과장, 부장단·관리자 */
export function canRespondCollab(u: SessionUser, toTeamId: string) {
  if (!isActive(u)) return false;
  if (canViewAllTeams(u)) return true;
  return isDeptLead(u.role) && inTeam(u, toTeamId);
}
/** 요청을 볼 수 있는가 — 보낸 과·받은 과 소속, 부장단·관리자 */
export function canSeeCollab(u: SessionUser, r: { fromTeamId: any; toTeamId: any }) {
  if (!isActive(u)) return false;
  if (canViewAllTeams(u)) return true;
  return inTeam(u, String(r.fromTeamId)) || inTeam(u, String(r.toTeamId));
}
/** 요청 취소 — 요청한 사람, 보낸 과 과장·부과장, 부장단·관리자 */
export function canCancelCollab(u: SessionUser, r: { fromTeamId: any; requestedBy: any }) {
  if (!isActive(u)) return false;
  if (canViewAllTeams(u) || String(r.requestedBy) === u.id) return true;
  return isDeptLead(u.role) && inTeam(u, String(r.fromTeamId));
}

/** 받은 과에서 아직 답하지 않은 요청 수 — 메뉴 배지 (과장·부과장·부장단·관리자) */
export async function pendingCollabCount(u: SessionUser): Promise<number> {
  if (canViewAllTeams(u)) return CollabRequest.countDocuments({ status: "pending" });
  if (!isDeptLead(u.role) || !u.teamId) return 0;
  return CollabRequest.countDocuments({ status: "pending", toTeamId: u.teamId });
}

/** 그 과의 과장·부과장 id (알림 대상) */
export async function deptLeadIds(teamId: string): Promise<string[]> {
  const us: any[] = await User.find({ status: "active", teamId, role: { $in: ["leader", "vice_leader"] } }).select("_id").lean();
  return us.map((x) => String(x._id));
}

export const COLLAB_STATUS_LABEL: Record<string, string> = {
  pending: "답변 대기", accepted: "수락됨", declined: "거절됨", done: "완료", cancelled: "취소됨",
};
