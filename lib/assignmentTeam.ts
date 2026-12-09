import { User } from "@/models/User";
import { ShootPlan } from "@/models/ShootPlan";

// 과제 같이 하기 — 한 제출물을 여러 명이 함께 낸 것으로 친다.
// 제출한 사람(userId)이 과원을 초대(partners: pending) → 초대받은 사람이 수락(accepted)하면 그 사람도 제출 완료.

/** 이 과제에서 내 몫인 제출물 (내가 냈거나, 같이 하기를 수락한 것) */
export function mySubmissionQuery(assignmentId: unknown, userId: string) {
  return {
    assignmentId,
    $or: [{ userId }, { partners: { $elemMatch: { userId, status: "accepted" } } }],
  };
}

/** 이 제출물로 제출 완료인 사람들 (제출자 + 수락한 사람) */
export function submitterIds(s: any): string[] {
  return [
    String(s.userId?._id ?? s.userId),
    ...(s.partners ?? []).filter((p: any) => p.status === "accepted").map((p: any) => String(p.userId?._id ?? p.userId)),
  ];
}

/** 과제를 내야 하는 사람 — 과 활성 부과장·과원. 과장·출제자는 내도 되고 안 내도 됨 */
export const SUBMIT_ROLES = ["vice_leader", "member"];
export async function expectedSubmitters(teamId: unknown, createdBy: unknown): Promise<{ id: string; name: string }[]> {
  const us: any[] = await User.find({ status: "active", teamId, role: { $in: SUBMIT_ROLES } })
    .select("name").sort({ name: 1 }).lean();
  return us.filter((u) => String(u._id) !== String(createdBy)).map((u) => ({ id: String(u._id), name: u.name }));
}

export const MAX_PARTNERS = 5;

/** 출사 계획을 먼저 — 이 과제에 내가 올렸거나 같이 가는 사람으로 태그된 출사 계획이 있나 */
export async function hasShootPlan(assignmentId: unknown, userId: string) {
  return !!(await ShootPlan.exists({ assignmentId, $or: [{ createdBy: userId }, { members: userId }] }));
}
export const NEED_PLAN = "출사 계획을 먼저 올려 주세요. 같이 가는 사람으로 태그된 계획이 있어도 돼요.";
