import { connectDB } from "@/lib/mongodb";
import { Team } from "@/models/Team";
import { badId, json, requireActiveUser } from "@/lib/api";
import { canManageTeams, isDeptHead } from "@/lib/permissions";
import { invalidateDepts, getDeptById } from "@/lib/dept";
import { normalizeSteps } from "@/lib/pipeline";

// PATCH /api/teams/:id/work { pipelineSteps } — 촬영 진행 단계 (시스템 관리자·그 과 과장)
// 협력 과는 따로 정하지 않는다 — 실제 과끼리는 모두 협력 과 (lib/dept.ts getDepts)
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const mine = isDeptHead(user.role) && String(user.teamId) === params.id; // 과 설정은 과장만
  if (!canManageTeams(user) && !mine) return json({ error: "우리 과 과장만 바꿀 수 있어요." }, 403);

  const body = await req.json().catch(() => null);
  if (!body) return json({ error: "잘못된 요청입니다." }, 400);
  await connectDB();
  const team: any = await Team.findById(params.id).select("name").lean();
  if (!team) return json({ error: "과를 찾을 수 없어요." }, 404);

  if (Array.isArray(body.pipelineSteps)) {
    await Team.updateOne({ _id: params.id }, { $set: { pipelineSteps: normalizeSteps(body.pipelineSteps, team.name) } });
    invalidateDepts();
  }
  const d = await getDeptById(params.id);
  return json({ partners: d?.partners ?? [], pipelineSteps: d?.pipelineSteps ?? [] });
}
