import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { requireActiveUser, json } from "@/lib/api";
import { BOARD_ROLES, canViewAllTeams, inTeam } from "@/lib/permissions";
import { isPartnerOf } from "@/lib/partners";
import { getDepts } from "@/lib/dept";

// GET /api/users?team= — 특정 팀의 활성 팀원 (담당자 지정용)
// GET /api/users        — 전체 활성 사용자 (행사 담당자 등, 팀 무관 지정용)
// GET /api/users?board=1 — 부장단 (일정 담당자 추가용)
// GET /api/users?heads=1 — 모든 과의 과장 (부장단이 여러 과 과장에게 TODO 보낼 때, 과 이름 포함)
// 목록에는 과 이름(team)도 함께 — 동명이인 구분용
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const sp = new URL(req.url).searchParams;
  const team = sp.get("team");
  await connectDB();

  const depts = await getDepts();
  const deptName = new Map(depts.map((d) => [d.id, d]));
  const ser = (u: any) => ({ id: String(u._id), name: u.name, role: u.role, team: u.teamId ? deptName.get(String(u.teamId))?.name ?? "" : "", teamId: u.teamId ? String(u.teamId) : null });

  if (sp.get("heads")) {
    if (!canViewAllTeams(user)) return json({ error: "권한이 없습니다." }, 403);
    const live = new Set(depts.filter((d) => !d.isTest).map((d) => d.id));
    const users = await User.find({ status: "active", role: "leader", teamId: { $ne: null } }).select("name role teamId").sort({ name: 1 }).lean();
    const order = new Map(depts.map((d, i) => [d.id, i]));
    return json({ users: users.filter((u: any) => live.has(String(u.teamId))).map(ser).sort((a: any, b: any) => (order.get(a.teamId) ?? 99) - (order.get(b.teamId) ?? 99)) });
  }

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
  const users = await User.find({ status: "active" }).select("name role teamId").sort({ name: 1 }).lean();
  return json({ users: users.map(ser) });
}
