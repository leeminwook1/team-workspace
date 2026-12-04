import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { featuresFor } from "@/lib/dept";
import { syncContests } from "@/lib/contests";
import { syncExhibitions } from "@/lib/exhibitions";
import { syncClasses } from "@/lib/classes";

export const maxDuration = 120;

// POST /api/contests/sync — 지금 공모전 사이트·전시 정보 다시 확인 (관리자·과장·부과장)
// 알림은 보내지 않는다 — 새로 찾은 공모전·전시는 다음 날 아침 보고에 포함된다.
export async function POST() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!["admin", "leader", "vice_leader"].includes(user.role) || !(await featuresFor(user)).contests) {
    return json({ error: "권한이 없어요." }, 403);
  }
  const limited = await limitWrites("contest-sync", 3, 10 * 60_000); // 사이트 부담 — 전체 10분에 3번
  if (limited) return limited;
  const [r, ex, cl] = await Promise.all([syncContests(), syncExhibitions(), syncClasses()]);
  return json({ added: r.added.length, exAdded: ex.added.length, clAdded: cl.added.length, sites: [...r.sites, ...ex.sites, ...cl.sites] });
}
