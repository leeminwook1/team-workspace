import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { canManageTeams, type SessionUser } from "@/lib/permissions";
import { connectDB } from "@/lib/mongodb";
import { Team } from "@/models/Team";
import { User } from "@/models/User";
import { normalizeFields } from "@/lib/fields";
import { cleanHiddenNav } from "@/lib/nav";
import { normalizeFeatures } from "@/lib/dept";
import { normalizeSteps } from "@/lib/pipeline";
import TeamManager from "@/components/admin/TeamManager";

export const dynamic = "force-dynamic";

// 과 관리 — 과 추가·이름·색상·활성, 과별 기능(촬영 진행·과제·행사 포지션·촬영 통계), 단체방 브리핑
export default async function AdminDeptPage() {
  const session = await getServerSession(authOptions);
  if (!session || !canManageTeams(session.user as SessionUser)) redirect("/home?denied=1");

  await connectDB();
  const [teams, counts] = await Promise.all([
    Team.find().sort({ isActive: -1, order: 1, createdAt: 1 }).lean(),
    User.aggregate([{ $match: { status: "active", teamId: { $ne: null } } }, { $group: { _id: "$teamId", n: { $sum: 1 } } }]),
  ]);
  const countBy = new Map(counts.map((c: any) => [String(c._id), c.n]));

  return (
    <TeamManager
      initialTeams={teams.map((t: any) => ({
        id: String(t._id), name: t.name, slug: t.slug, color: t.color, isActive: !!t.isActive,
        telegramChatId: t.telegramChatId ?? "", features: normalizeFeatures(t.features), contestFields: normalizeFields(t.contestFields, t.name), hiddenNav: cleanHiddenNav(t.hiddenNav), members: countBy.get(String(t._id)) ?? 0,
        partners: (t.partners ?? []).map(String),
        pipelineSteps: normalizeSteps(t.pipelineSteps, t.name),
      }))}
    />
  );
}
