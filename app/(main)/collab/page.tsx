import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { canViewAllTeams, type SessionUser } from "@/lib/permissions";
import { getDepts, visibleDepts } from "@/lib/dept";
import CollabBoard from "@/components/collab/CollabBoard";

export const dynamic = "force-dynamic";

// 협업 요청 — 다른 과에 일을 부탁하고(포스터·마이크 지원 등), 받은 과가 수락하면 두 과 달력에 일정이 생긴다
export default async function CollabPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;
  const depts = (await visibleDepts(user)).map((d) => ({ id: d.id, name: d.name, color: d.color }));
  return <CollabBoard depts={depts} myTeamId={user.teamId} isOrg={canViewAllTeams(user)} />;
}
