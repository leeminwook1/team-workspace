import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { connectDB } from "@/lib/mongodb";
import { Team } from "@/models/Team";
import { Category } from "@/models/Category";
import { authOptions } from "@/lib/auth";
import { canViewAllTeams, isDeptLead, type SessionUser } from "@/lib/permissions";
import { ownOrSharedFilter } from "@/lib/scope";
import { hideTest } from "@/lib/dept";
import { isShootCategory } from "@/lib/pipeline";
import BulkTasks from "@/components/calendar/BulkTasks";

export const dynamic = "force-dynamic";

// 여러 일정 한 번에 등록 — AI·문서에서 정리한 목록을 붙여 넣고 미리 보기에서 점검·수정한 뒤 등록 (부장단·관리자·과장·부과장)
export default async function BulkTasksPage() {
  const session = await getServerSession(authOptions);
  const user = session?.user as SessionUser | undefined;
  const org = !!user && canViewAllTeams(user);
  if (!user || (!org && !(isDeptLead(user.role) && user.teamId))) redirect("/home?denied=1");

  await connectDB();
  const [all, cats] = await Promise.all([
    Team.find({ isActive: true }).sort({ order: 1, createdAt: 1 }).lean(),
    Category.find({ isActive: true, ...ownOrSharedFilter(user, "teamId") }).sort({ createdAt: 1 }).lean(),
  ]);
  const depts = (org ? hideTest(all.map((t: any) => ({ ...t, id: String(t._id) })), user) : all.filter((t: any) => String(t._id) === user.teamId))
    .map((t: any) => ({ id: String(t._id), name: t.name as string, color: t.color as string }));
  return (
    <BulkTasks
      org={org}
      myTeamId={user.teamId ? String(user.teamId) : null}
      depts={depts}
      categories={cats.map((c: any) => ({ id: String(c._id), name: c.name, teamId: c.teamId ? String(c.teamId) : null, isShoot: isShootCategory(c.name, c.isShoot) }))}
    />
  );
}
