import { connectDB } from "@/lib/mongodb";
import { requireActiveUser, json, limitWrites } from "@/lib/api";
import { findSimilarTasks } from "@/lib/similarTasks";
import { visibleTeamIds } from "@/lib/permissions";

// GET /api/tasks/similar?title=&from=&to=&team= — 등록 전 중복(유사 일정) 감지.
// 모든 과에서 찾는다 — 여러 과가 같은 행사를 각자 등록하는 걸 막고, 다른 과 일정이면 "우리 과도 합류"로 잇는다.
// 시간이 겹치고 제목이 비슷한 일정만, 3건까지 (제목·시간·과 이름만 돌려준다). mine = 이미 그 과가 들어 있는 일정
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  // 전체 일정 제목 스크래핑 방지 — 프런트는 400ms 디바운스라 정상 사용엔 충분히 넉넉
  const limited = await limitWrites(`similar:${user.id}`, 40, 60_000);
  if (limited) return limited;

  const url = new URL(req.url);
  const title = url.searchParams.get("title") ?? "";
  const from = new Date(url.searchParams.get("from") ?? "");
  const to = new Date(url.searchParams.get("to") ?? "");
  // 최소 2자 — 짧은 질의로 광범위 스캔·열거하는 것 차단
  // 기간은 등록하려는 일정 길이 정도(최대 31일) — 1년치를 훑어 다른 과 일정 번호·제목을 모으는 것 차단 (보안 점검 2026-12-15)
  if (title.trim().length < 2 || isNaN(from.getTime()) || isNaN(to.getTime()) || to <= from || to.getTime() - from.getTime() > 31 * 86_400_000) {
    return json({ similar: [] });
  }

  await connectDB();
  const scope = visibleTeamIds(user);
  const pick = url.searchParams.get("team") ?? (scope === "all" ? null : scope[0] ?? null); // 등록하려는 과
  const similar = await findSimilarTasks(title, from, to, 3, "all");
  return json({ similar: similar.map((s) => ({ ...s, mine: !!pick && s.teams.some((t) => t.id === pick) })) });
}
