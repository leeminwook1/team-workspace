import { enableChatMenu, disableChatMenu } from "@/lib/telegram";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { MemberProfile } from "@/models/MemberProfile";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canApproveInto, canApproveUsers, canManageTeams } from "@/lib/permissions";
import { userUpdateSchema } from "@/lib/validations";
import { logActivity } from "@/lib/activity";
import { getDeptById, orgTeamFor } from "@/lib/dept";

// PATCH /api/admin/users/:id — 활성 사용자의 팀·역할·전사역할·활성상태 변경 (설계 7장: 권한변경=Admin)
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageTeams(user)) return json({ error: "권한 변경은 시스템 관리자만 가능합니다." }, 403);

  const body = await req.json().catch(() => null);
  const parsed = userUpdateSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);
  const d = parsed.data;

  await connectDB();
  const target: any = await User.findById(params.id);
  if (!target) return json({ error: "사용자를 찾을 수 없습니다." }, 404);
  if (target.status === "pending") {
    return json({ error: "승인 대기 사용자는 가입 승인 화면에서 처리하세요." }, 400);
  }
  if (String(target._id) === user.id && d.status === "disabled") {
    return json({ error: "본인 계정은 비활성화할 수 없습니다." }, 400);
  }

  if (d.role !== undefined || d.teamId !== undefined) {
    const role = d.role ?? target.role;
    const isOrgRole = ["admin", "manager", "deputy", "secretary"].includes(role);
    if (isOrgRole) {
      target.role = role;
      target.teamId = await orgTeamFor(role); // 부장단 직급은 부장단 소속, 관리자는 없음
    } else {
      // 과장·부과장·과원 — 소속 과 필요 (바꾸지 않으면 기존 과 유지)
      const tid = (await getDeptById(d.teamId ?? (target.teamId ? String(target.teamId) : null)))?.id;
      if (!tid) return json({ error: "소속 과를 골라주세요." }, 400);
      target.role = role;
      target.teamId = tid;
    }
  }
  const wasActive = target.status === "active";
  if (d.status) target.status = d.status;

  await target.save();
  // 비활성으로 바꾸면 텔레그램 메뉴를 끄고, 다시 켜면 켠다
  if (target.telegramChatId && wasActive !== (target.status === "active")) {
    if (target.status === "active") await enableChatMenu(String(target.telegramChatId)); else await disableChatMenu(String(target.telegramChatId));
  }
  await logActivity({
    actorId: user.id, actorName: user.name, action: "update", targetType: "user",
    targetTitle: target.name, meta: { detail: "역할·팀·상태 변경" },
  });
  return json({ updated: true });
}

// DELETE /api/admin/users/:id — 사용자 삭제
// pending 거절: 과장·부과장·admin / 활성·비활성 계정 삭제: admin만, 본인 불가
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const target: any = await User.findById(params.id).lean();
  if (!target) return json({ error: "사용자를 찾을 수 없습니다." }, 404);

  if (target.status === "pending") {
    // 과장·부과장은 자기 과로 신청한 사람만 거절할 수 있다 (승인 규칙과 같게)
    if (!canApproveInto(user, target.teamId ? String(target.teamId) : null)) return json({ error: "권한이 없습니다." }, 403);
  } else {
    if (!canManageTeams(user)) return json({ error: "계정 삭제는 시스템 관리자만 가능합니다." }, 403);
    if (String(target._id) === user.id) return json({ error: "본인 계정은 삭제할 수 없습니다." }, 400);
  }

  await User.deleteOne({ _id: params.id });
  await MemberProfile.deleteOne({ userId: params.id }); // 생일·기본정보도 남기지 않는다
  if (target.telegramChatId) await disableChatMenu(String(target.telegramChatId));
  await logActivity({
    actorId: user.id, actorName: user.name, action: "delete", targetType: "user",
    targetTitle: target.name, meta: { detail: target.status === "pending" ? "가입 거절" : "계정 삭제" },
  });
  return json({ deleted: true });
}
