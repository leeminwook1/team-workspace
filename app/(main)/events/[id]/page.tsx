import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import { Team } from "@/models/Team";
import { authOptions } from "@/lib/auth";
import { canManageEventDoc, canManageEvents, isBoardRole, type SessionUser } from "@/lib/permissions";
import { getDepts } from "@/lib/dept";
import { LazyEventKanban as EventKanban } from "@/components/LazyLoad";

export const dynamic = "force-dynamic";

export default async function EventDetailPage({ params }: { params: { id: string } }) {
  // 잘못된 id로 접근 시 CastError 500 페이지 대신 목록으로
  if (!/^[0-9a-fA-F]{24}$/.test(params.id)) redirect("/events");

  const session = await getServerSession(authOptions);
  const user = session!.user as SessionUser;

  await connectDB();
  // 행사 존재 확인 + 팀 목록 — 독립 쿼리라 병렬로 (수정 모달에서 팀 추가용 전체 활성 팀 전달)
  const [ev, allTeams] = await Promise.all([
    Event.findById(params.id).lean() as Promise<any>,
    Team.find({ isActive: true, ...(user.role === "admin" ? {} : { $or: [{ isTest: { $ne: true } }, { _id: user.teamId ?? null }] }) }).sort({ order: 1, createdAt: 1 }).lean(),
  ]);
  if (!ev) redirect("/events");
  const teamIds = (ev.teamIds ?? []).map(String);
  // 행사는 모든 과가 함께 본다 — 수정은 합류한 과·부장단만 (canManage)
  // 행사 과의 기능 — 포지션 배치를 쓰는 과만
  // 여러 과가 합류한 행사면 보는 사람 과 기준 (없으면 처음 합류한 과)
  const depts = await getDepts();
  const dept = depts.find((d) => d.id === String(user.teamId) && teamIds.includes(d.id)) ?? depts.find((d) => d.id === teamIds[0]) ?? depts.find((d) => teamIds.includes(d.id));

  return (
    <EventKanban
      eventId={params.id}
      allTeams={allTeams.map((t: any) => ({ id: String(t._id), name: t.name, color: t.color }))}
      canManage={canManageEventDoc(user, teamIds)}
      positionsEnabled={dept ? dept.features.eventPositions : true}
      deptId={dept?.id ?? null}
      canJoin={canManageEvents(user)}
      myTeamId={user.teamId ? String(user.teamId) : null}
      pickTeam={user.role === "admin" || isBoardRole(user.role)}
    />
  );
}
