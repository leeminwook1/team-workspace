import { Resource } from "@/models/Resource";
import { getDeptById } from "./dept";
import { ownerLeaders } from "./resourceAccess";
import { notify } from "./notify";

// 협력 과 — 따로 정하지 않고 실제 과끼리는 모두 협력 과 (부장단·테스트과 제외, lib/dept.ts getDepts). Team.partners 값은 더 쓰지 않는다
// · 공동 일정: 한 일정에 협력 과를 함께 붙인다 (teamIds = [주관 과, ...협력 과]) → 두 과 달력에 모두 보이고 양쪽 과장이 수정
// · 담당자: 붙은 과 사람을 함께 배치
// · 장비: 협력 과 장비는 일정 화면에서 바로 '대여 요청'(그 과 과장 승인) — 부장단·테스트과 장비는 자원 예약 화면에서

/** 이 과의 협력 과 id */
export async function partnersOf(deptId: string | null | undefined): Promise<string[]> {
  return (await getDeptById(deptId))?.partners ?? [];
}

/** 요청한 과 중 주관 과의 협력 과인 것만 (순서 유지·중복 제거) */
export async function validPartners(deptId: string, requested: unknown): Promise<string[]> {
  if (!Array.isArray(requested)) return [];
  const ok = new Set(await partnersOf(deptId));
  return Array.from(new Set(requested.map(String))).filter((id) => id !== deptId && ok.has(id));
}

/** 이 사용자의 과와 협력 관계인가 (담당자 후보 조회 등) */
export async function isPartnerOf(userTeamId: string | null | undefined, teamId: string): Promise<boolean> {
  if (!userTeamId) return false;
  return (await partnersOf(userTeamId)).includes(teamId);
}

/** 일정에서 협력 과 장비를 대여 요청했을 때 — 장비 주인 과의 과장에게 승인 요청 알림 (과별로 한 번) */
export async function notifyBorrowRequests(resourceIds: string[], taskTitle: string, actor: { id: string; name?: string | null }) {
  if (resourceIds.length === 0) return;
  const list: any[] = await Resource.find({ _id: { $in: resourceIds } }).select("name ownerTeamId").lean();
  const byTeam = new Map<string, string[]>();
  for (const r of list) {
    if (!r.ownerTeamId) continue;
    const k = String(r.ownerTeamId);
    byTeam.set(k, [...(byTeam.get(k) ?? []), r.name]);
  }
  for (const [teamId, names] of Array.from(byTeam.entries())) {
    const leaders = (await ownerLeaders(teamId)).filter((id) => id !== actor.id);
    await notify(leaders, {
      type: "reservation",
      title: `${actor.name ?? "협력 과"}님이 일정에 쓸 장비 대여를 요청했어요`,
      body: `${taskTitle}\n📦 ${names.join(", ")}`,
      link: "/resources?requests=1",
    });
  }
}

/**
 * 일정에 연동할 장비 나누기 — 주관 과 기준
 *  direct: 우리 과·공용 장비 (바로 예약)
 *  request: 협력 과 장비 (대여 요청 → 그 과 과장 승인)
 *  blocked: 그 밖의 다른 과 장비 이름 (자원 예약 화면에서 요청해야 함)
 */
export async function splitEquipment(resourceIds: string[], deptId: string): Promise<{ direct: string[]; request: string[]; blocked: string[] }> {
  if (resourceIds.length === 0) return { direct: [], request: [], blocked: [] };
  const partners = new Set(await partnersOf(deptId));
  const list: any[] = await Resource.find({ _id: { $in: resourceIds } }).select("name ownerTeamId").lean();
  const byId = new Map(list.map((r) => [String(r._id), r]));
  const out = { direct: [] as string[], request: [] as string[], blocked: [] as string[] };
  for (const rid of resourceIds) {
    const r = byId.get(rid);
    if (!r) continue;
    const owner = r.ownerTeamId ? String(r.ownerTeamId) : null;
    if (!owner || owner === deptId) out.direct.push(rid);
    else if (partners.has(owner)) out.request.push(rid);
    else out.blocked.push(r.name);
  }
  return out;
}
