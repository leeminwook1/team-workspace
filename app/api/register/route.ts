import bcrypt from "bcryptjs";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { registerSchema } from "@/lib/validations";
import { json } from "@/lib/api";
import { rateLimit, clientIp } from "@/lib/rateLimit";
import { getDeptById, getDepts, orgTeamFor, BOARD_TEAM_NAME } from "@/lib/dept";

// 설계 5.3 — 자유가입 + 관리자 승인제: 가입 즉시 status "pending"
// 신청자가 희망 팀·역할을 함께 제출하면 승인 화면에 미리 선택되어 표시된다.
export async function POST(req: Request) {
  // 스팸 가입 방어 — IP당 1시간에 5회
  const rl = await rateLimit(`register:${clientIp(req.headers)}`, 5, 60 * 60 * 1000);
  if (!rl.ok) {
    return json({ error: "가입 신청이 너무 많습니다. 잠시 후 다시 시도해주세요." }, 429);
  }

  const body = await req.json().catch(() => null);
  const parsed = registerSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: parsed.error.issues[0].message }, 400);
  }
  const { name, email, password, teamId, role } = parsed.data;

  await connectDB();
  const exists = await User.findOne({ email: email.toLowerCase() }).lean();
  if (exists) return json({ error: "이미 가입 신청된 이메일입니다." }, 409);

  // 희망 과 — 활성 과만. 과가 하나뿐이면 그 과로 (희망 과·직급은 승인 화면에 미리 선택됨)
  // 부장단(부장·총교관·서무) 신청은 소속 과 없이
  const board = ["manager", "deputy", "secretary"].includes(role);
  const depts = (await getDepts()).filter((d) => d.name !== BOARD_TEAM_NAME);
  const picked = await getDeptById(teamId);
  const validTeamId = board ? await orgTeamFor(role) : (picked && picked.name !== BOARD_TEAM_NAME ? picked.id : null) ?? (depts.length === 1 ? depts[0].id : null);
  if (!board && !validTeamId) return json({ error: "소속 과를 골라주세요." }, 400);

  const passwordHash = await bcrypt.hash(password, 10);
  await User.create({ name, email, passwordHash, status: "pending", role, teamId: validTeamId });

  return json({ message: "가입 신청 완료. 관리자 승인 후 이용할 수 있습니다." }, 201);
}
