import { User } from "@/models/User";
import { canViewAllTeams, type SessionUser } from "./permissions";

export type Voter = { id: string; name: string };

/**
 * 여러 문서의 stars(체크한 사용자 id) → 문서별 [{id, name}] (체크한 순서).
 * 과원에게는 우리 과 사람과 부장단(소속 과 없음)만 보이고, 부장단·관리자에게는 모두 보인다.
 */
export async function votersOf(docs: { stars?: unknown[] }[], viewer: Pick<SessionUser, "role" | "teamId">): Promise<Voter[][]> {
  const all = Array.from(new Set(docs.flatMap((d) => (d.stars ?? []).map(String))));
  const people: any[] = all.length ? await User.find({ _id: { $in: all } }).select("name teamId").lean() : [];
  const seeAll = canViewAllTeams(viewer as SessionUser);
  const visible = people.filter((u) => seeAll || !u.teamId || String(u.teamId) === String(viewer.teamId));
  const byId = new Map(visible.map((u) => [String(u._id), u.name as string]));
  return docs.map((d) => (d.stars ?? []).map(String).filter((id) => byId.has(id)).map((id) => ({ id, name: byId.get(id)! })));
}
