import { getServerSession } from "next-auth";
import { getDepts, visibleDepts } from "@/lib/dept";
import { authOptions } from "@/lib/auth";
import { canManageEvents, canViewAllTeams, type SessionUser } from "@/lib/permissions";
import EventList from "@/components/events/EventList";

export const dynamic = "force-dynamic";

export default async function EventsPage() {
  const session = await getServerSession(authOptions);
  const user = session!.user as SessionUser; // (main) 레이아웃에서 인증 보장

  // 행사를 만들 수 있는 과 — 부장단·관리자는 전체, 과장·부과장은 자기 과
  const all = await visibleDepts(user);
  const teams = canViewAllTeams(user) ? all : all.filter((d) => d.id === user.teamId);

  return (
    <EventList
      teams={teams.map((d) => ({ id: d.id, name: d.name, color: d.color }))}
      multiDept={all.length > 1}
      canManage={canManageEvents(user)}
      allTeams={all.map((d) => ({ id: d.id, name: d.name, color: d.color }))}
    />
  );
}
