import { Resource } from "@/models/Resource";
import { User } from "@/models/User";
import { type SessionUser } from "./permissions";

// 장비 소속 — ownerTeamId가 있으면 그 과 장비, null이면 공용.
// 장비는 모든 과에 다 보인다. 우리 과·공용 장비는 바로 예약하고,
// 다른 과 장비는 대여 요청(pending)을 보내 그 과 과장이 승인하면 대여된다.
// 장비 추가·수정·삭제는 그 과 과장(공용은 시스템 관리자)만 — lib/permissions canManageResourceOf

/** 이 사용자가 볼 수 있는 장비 조건 — 모두 본다 */
export function resourceScope(_user: SessionUser): Record<string, any> {
  return {};
}

/** 이 과가 바로 예약할 수 없는(다른 과 소속) 장비 이름 — 비어 있으면 모두 바로 예약 가능 */
export async function foreignResources(resourceIds: string[], deptId: string): Promise<string[]> {
  if (resourceIds.length === 0) return [];
  const list: any[] = await Resource.find({
    _id: { $in: resourceIds },
    ownerTeamId: { $nin: [deptId, null] },
  }).select("name").lean();
  return list.map((r) => r.name);
}
/** 일정·텔레그램에서 다른 과 장비를 고른 경우 — 대여 요청은 자원 예약 화면에서 */
export function foreignMessage(names: string[]) {
  return `다른 과 장비는 자원 예약 화면에서 대여 요청을 보내 그 과 과장 승인을 받아야 해요: ${names.join(", ")}`;
}

/** 대여 요청을 승인할 사람 — 장비 소속 과의 과장 */
export async function ownerLeaders(ownerTeamId: string): Promise<string[]> {
  const xs: any[] = await User.find({ teamId: ownerTeamId, role: "leader", status: "active" }).select("_id").lean();
  return xs.map((u) => String(u._id));
}

/** 예약 한 건의 최대 기간 — 웹·텔레그램 공통 (한 장비를 무기한 잡아 두지 못하게) */
export const MAX_RESERVATION_DAYS = 31;
export function tooLongReservation(startAt: Date, endAt: Date) {
  return endAt.getTime() - startAt.getTime() > MAX_RESERVATION_DAYS * 86_400_000;
}
