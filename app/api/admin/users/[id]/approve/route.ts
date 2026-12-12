import { enableChatMenu } from "@/lib/telegram";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canApproveUsers, canApproveInto, canGrantRole } from "@/lib/permissions";
import { approveSchema } from "@/lib/validations";
import { logActivity } from "@/lib/activity";
import { notify } from "@/lib/notify";
import { ROLE_LABEL } from "@/lib/permissions";
import { getDeptById, getDepts, orgTeamFor } from "@/lib/dept";

// POST /api/admin/users/:id/approve — 승인 + 팀·역할 배정 (설계 5.3)
export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canApproveUsers(user)) return json({ error: "승인 권한이 없습니다." }, 403);

  const body = await req.json().catch(() => null);
  const parsed = approveSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const { role } = parsed.data;
  const isOrgRole = ["admin", "manager", "deputy", "secretary"].includes(role);

  // 부과장·과원은 과장(자기 과)·부장단도, 과장 이상(과장·부장단·시스템 관리자)은 시스템 관리자만 승인
  if (!canGrantRole(user, role)) {
    return json({ error: "과장 이상 직급은 시스템 관리자만 승인할 수 있어요." }, 403);
  }

  await connectDB();
  const target: any = await User.findById(params.id);
  if (!target) return json({ error: "사용자를 찾을 수 없습니다." }, 404);
  if (target.status !== "pending") return json({ error: "승인 대기 상태가 아닙니다." }, 400);

  // 소속 과 — 승인 화면에서 고른 과 → 신청한 과 → (과가 하나뿐이면) 그 과. 활성 과만
  const depts = await getDepts();
  const teamId = isOrgRole ? await orgTeamFor(role) // 부장단 직급은 부장단 소속
    : (await getDeptById(parsed.data.teamId))?.id ?? (await getDeptById(target.teamId ? String(target.teamId) : null))?.id ?? (depts.length === 1 ? depts[0].id : null);
  if (!isOrgRole && !teamId) return json({ error: "소속 과를 골라주세요." }, 400);
  // 과장은 자기 과 신청자만, 자기 과로만 승인
  if (!canApproveInto(user, String(target.teamId ?? "")) || !canApproveInto(user, teamId)) {
    return json({ error: "다른 과 신청자는 승인할 수 없어요." }, 403);
  }

  target.role = role;
  target.teamId = teamId;
  target.status = "active";
  await target.save();
  if (target.telegramChatId) await enableChatMenu(String(target.telegramChatId)); // 미니 앱으로 가입한 사람 — 승인되면 메뉴를 켠다

  await logActivity({ actorId: user.id, actorName: user.name, action: "approve", targetType: "user", targetTitle: target.name });
  await notify([String(target._id)], {
    type: "approved",
    title: "가입이 승인되었어요",
    body: `${ROLE_LABEL[role] ?? role} 역할로 활동을 시작할 수 있어요.`,
    link: "/home",
  });
  return json({ approved: true });
}
