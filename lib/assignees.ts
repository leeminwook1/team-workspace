import { User } from "@/models/User";
import { BOARD_ROLES } from "./permissions";

// 담당자 후보를 "관여 팀의 활성 소속자"만 남기도록 필터한다.
// 임의 userId·타 팀 사용자 주입(알림/텔레그램 스팸)을 차단 — join 라우트와 동일한 정책.
// candidates 중 유효한 것만, 입력 순서를 보존해 반환한다.
export async function filterValidAssignees(candidates: string[], teamIds: string[], opts?: { board?: boolean }): Promise<string[]> {
  const want = Array.from(new Set((candidates ?? []).map(String))).filter(Boolean);
  if (want.length === 0) return [];
  const teams = Array.from(new Set((teamIds ?? []).map(String))).filter(Boolean);
  if (teams.length === 0) return [];
  // opts.board — 달력 일정은 부장단(소속 과 없음)도 담당자로 넣을 수 있다
  const valid: any[] = await User.find({
    _id: { $in: want },
    status: "active",
    $or: [{ teamId: { $in: teams } }, ...(opts?.board ? [{ role: { $in: BOARD_ROLES } }] : [])],
  })
    .select("_id")
    .lean();
  const ok = new Set(valid.map((u) => String(u._id)));
  return want.filter((id) => ok.has(id));
}
