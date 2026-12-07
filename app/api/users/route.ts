import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { requireActiveUser, json } from "@/lib/api";
import { BOARD_ROLES, canViewAllTeams, inTeam } from "@/lib/permissions";
import { isPartnerOf } from "@/lib/partners";

// GET /api/users?team= — 특정 팀의 활성 팀원 (담당자 지정용)
// GET /api/users        — 전체 활성 사용자 (행사 담당자 등, 팀 무관 지정용)
// GET /api/users?board=1 — 부장단 (일정 담당자 추가용)
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const sp = new URL(req.url).searchParams;
  const team = sp.get("team");
  await connectDB();

  // 부장단 (일정 담당자로 넣을 때)
  if (sp.get("board")) {
    const users = await User.find({ status: "active", role: { $in: BOARD_ROLES } }).select("name role").sort({ name: 1 }).lean();
    return json({ users: users.map((u: any) => ({ id: String(u._id), name: u.name, role: u.role })) });
  }

  if (team) {
    // 그 팀을 볼 수 있는 사람만 (전사 역할·그 팀 소속·협력 과 — 공동 일정 담당자 배치용)
    if (!canViewAllTeams(user) && !inTeam(user, team) && !(await isPartnerOf(user.teamId, team))) {
      return json({ error: "이 팀을 조회할 권한이 없습니다." }, 403);
    }
    const users = await User.find({ status: "active", teamId: team }).select("name role").sort({ name: 1 }).lean();
    return json({ users: users.map((u: any) => ({ id: String(u._id), name: u.name, role: u.role })) });
  }

  // 전체 활성 사용자 (이름 목록 — 담당자 선택용)
  const users = await User.find({ status: "active" }).select("name role").sort({ name: 1 }).lean();
  return json({ users: users.map((u: any) => ({ id: String(u._id), name: u.name, role: u.role })) });
}
