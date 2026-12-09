import { connectDB } from "@/lib/mongodb";
import { Team } from "@/models/Team";
import { badId, json, requireActiveUser } from "@/lib/api";
import { canManageTeams, isDeptHead } from "@/lib/permissions";
import { invalidateDepts, getDeptById } from "@/lib/dept";
import { setPartners } from "@/lib/partners";
import { normalizeSteps } from "@/lib/pipeline";
import { notify } from "@/lib/notify";
import { User } from "@/models/User";
import { logActivity } from "@/lib/activity";

// PATCH /api/teams/:id/work { partners?, pipelineSteps? } — 우리 과 협업 설정 (시스템 관리자, 또는 그 과 과장·부과장)
//  partners: 협력 과 (양쪽에 함께 저장 — 새로 묶인 과의 과장·부과장에게 알림)
//  pipelineSteps: 촬영 진행 단계 (촬영 진행을 쓰는 과)
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const mine = isDeptHead(user.role) && String(user.teamId) === params.id; // 과 설정은 과장만
  if (!canManageTeams(user) && !mine) return json({ error: "우리 과 과장만 바꿀 수 있어요." }, 403);

  const body = await req.json().catch(() => null);
  if (!body) return json({ error: "잘못된 요청입니다." }, 400);
  await connectDB();
  const team: any = await Team.findById(params.id).select("name features").lean();
  if (!team) return json({ error: "과를 찾을 수 없어요." }, 404);

  if (Array.isArray(body.pipelineSteps)) {
    await Team.updateOne({ _id: params.id }, { $set: { pipelineSteps: normalizeSteps(body.pipelineSteps, team.name) } });
    invalidateDepts();
  }
  if (Array.isArray(body.partners)) {
    const { added, removed } = await setPartners(params.id, body.partners);
    // 상대 과 과장·부과장에게 알림 — 일정·장비를 같이 쓰게 됐어요
    for (const id of added) {
      const leads: any[] = await User.find({ teamId: id, status: "active", role: { $in: ["leader", "vice_leader"] } }).select("_id").lean();
      await notify(leads.map((u) => String(u._id)).filter((u) => u !== user.id), {
        type: "collab",
        title: `🤝 ${team.name}과 협력 과로 묶였어요`,
        body: `${user.name ?? ""} 님이 설정했어요. 일정 등록에서 「${team.name}와 같이」로 공동 일정을 만들고, 장비를 바로 대여 요청할 수 있어요.`,
        link: "/settings",
      });
    }
    if (added.length || removed.length) {
      const names = async (ids: string[]) => (await Promise.all(ids.map(async (i) => (await getDeptById(i))?.name ?? ""))).filter(Boolean).join(", ");
      await logActivity({
        actorId: user.id, actorName: user.name, action: "update", targetTitle: `${team.name} 협력 과`,
        meta: { detail: [added.length && `추가: ${await names(added)}`, removed.length && `해제: ${await names(removed)}`].filter(Boolean).join(" · ") },
      });
    }
  }
  const d = await getDeptById(params.id);
  return json({ partners: d?.partners ?? [], pipelineSteps: d?.pipelineSteps ?? [] });
}
