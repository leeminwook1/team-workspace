import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { pickDept } from "@/lib/dept";
import { canViewAllTeams, type SessionUser } from "@/lib/permissions";
import { LazyTeamBoard as TeamBoard } from "@/components/LazyLoad";
import AutoRefresh from "@/components/AutoRefresh";

export const dynamic = "force-dynamic";

// 과원 일정 — 과장·부과장(자기 과)·부장단·admin(과 선택). 과원 개인일정 겹쳐보기·부재 관리
export default async function TeamPage({ searchParams }: { searchParams: { team?: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser & { name: string };

  const isOrg = canViewAllTeams(user);
  const isLead = user.role === "leader" || user.role === "vice_leader";
  if (!isOrg && !isLead) redirect("/home");

  const { depts, current: dept } = await pickDept(user, searchParams.team);
  if (!dept) redirect("/home");
  const teamId = dept.id;

  return (
    <>
      <AutoRefresh />
      <TeamBoard
        teamName={dept.name}
        teamColor={dept.color}
        teamId={teamId}
        teams={isOrg ? depts.map((d) => ({ id: d.id, name: d.name, color: d.color })) : []}
      />
    </>
  );
}
