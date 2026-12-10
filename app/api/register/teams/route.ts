import { connectDB } from "@/lib/mongodb";
import { Team } from "@/models/Team";
import { json } from "@/lib/api";

// 로그인 정보를 읽지 않는 GET이라 Next가 배포 시점 결과를 고정(정적)해 버린다 → 새로 만든 과가 안 보이던 원인. 매번 DB에서 읽게 한다
export const dynamic = "force-dynamic";

// GET /api/register/teams — 가입 신청 폼용 활성 팀 목록 (비로그인 접근 허용, 이름·색상만 노출)
export async function GET() {
  await connectDB();
  // 부장단은 과 목록에서 빼고 가입 화면의 '부장단' 버튼으로 (직급 부장·총교관·서무)
  const teams = await Team.find({ isActive: true, isTest: { $ne: true }, name: { $ne: "부장단" } }).select("name color").sort({ order: 1, createdAt: 1 }).lean();
  return json({
    teams: teams.map((t: any) => ({ id: String(t._id), name: t.name, color: t.color })),
  });
}
