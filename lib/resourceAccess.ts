import { Resource } from "@/models/Resource";
import { visibleTeamIds, type SessionUser } from "./permissions";

// 장비 소속 — ownerTeamId가 있으면 그 과 장비, null이면 공용(모든 과가 예약).
// 과원은 자기 과 장비 + 공용만 보고 예약한다. 부장단·관리자는 전부 본다(예약은 일정 과 기준).

/** 이 사용자가 볼 수 있는 장비 조건 */
export function resourceScope(user: SessionUser): Record<string, any> {
  const scope = visibleTeamIds(user);
  if (scope === "all") return {};
  return { ownerTeamId: { $in: [...scope, null] } };
}

/** 이 과가 예약할 수 없는(다른 과 전용) 장비 이름 — 비어 있으면 모두 가능 */
export async function foreignResources(resourceIds: string[], deptId: string): Promise<string[]> {
  if (resourceIds.length === 0) return [];
  const list: any[] = await Resource.find({
    _id: { $in: resourceIds },
    ownerTeamId: { $nin: [deptId, null] },
  }).select("name").lean();
  return list.map((r) => r.name);
}
export function foreignMessage(names: string[]) {
  return `다른 과 전용 장비라 예약할 수 없어요: ${names.join(", ")}`;
}
