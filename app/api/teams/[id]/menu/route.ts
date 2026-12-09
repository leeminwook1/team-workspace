import { connectDB } from "@/lib/mongodb";
import { Team } from "@/models/Team";
import { badId, json, requireActiveUser } from "@/lib/api";
import { canManageTeams, isDeptHead } from "@/lib/permissions";
import { cleanHiddenNav } from "@/lib/nav";
import { invalidateDepts } from "@/lib/dept";

// PATCH /api/teams/:id/menu { hiddenNav: string[] } — 이 과에서 숨길 메뉴 (과 사람 모두에게 적용)
// 시스템 관리자, 또는 그 과 과장·부과장
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const mine = isDeptHead(user.role) && String(user.teamId) === params.id; // 과 설정은 과장만
  if (!canManageTeams(user) && !mine) return json({ error: "우리 과 과장만 메뉴를 바꿀 수 있어요." }, 403);

  const body = await req.json().catch(() => null);
  if (!Array.isArray(body?.hiddenNav)) return json({ error: "잘못된 요청입니다." }, 400);
  await connectDB();
  const r = await Team.updateOne({ _id: params.id }, { $set: { hiddenNav: cleanHiddenNav(body.hiddenNav) } });
  if (r.matchedCount === 0) return json({ error: "과를 찾을 수 없어요." }, 404);
  invalidateDepts();
  return json({ ok: true });
}
