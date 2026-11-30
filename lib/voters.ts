import { User } from "@/models/User";

export type Voter = { id: string; name: string };

/** 여러 문서의 stars(체크한 사용자 id) → 문서별 [{id, name}] (체크한 순서, 탈퇴 등으로 없는 사용자는 뺀다) */
export async function votersOf(docs: { stars?: unknown[] }[]): Promise<Voter[][]> {
  const all = Array.from(new Set(docs.flatMap((d) => (d.stars ?? []).map(String))));
  const people: any[] = all.length ? await User.find({ _id: { $in: all } }).select("name").lean() : [];
  const byId = new Map(people.map((u) => [String(u._id), u.name as string]));
  return docs.map((d) => (d.stars ?? []).map(String).filter((id) => byId.has(id)).map((id) => ({ id, name: byId.get(id)! })));
}
