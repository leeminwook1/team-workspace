import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { canCreateNotice, canViewAllTeams, type SessionUser } from "@/lib/permissions";
import { getDepts, visibleDepts } from "@/lib/dept";
import NoticeBoard from "@/components/notices/NoticeBoard";

export const dynamic = "force-dynamic";

export default async function NoticesPage() {
  const session = await getServerSession(authOptions);
  const user = session!.user as SessionUser; // (main) 레이아웃에서 인증 보장

  const depts = (await visibleDepts(user)).map((d) => ({ id: d.id, name: d.name, color: d.color }));
  // 부장단·관리자는 대상(전체 또는 과)을 고른다. 과장은 항상 자기 과
  const isOrg = canViewAllTeams(user);
  // 탭 — 전체 공지 / 과 공지 (부장단·관리자는 과마다, 과원은 우리 과)
  const tabDepts = isOrg ? depts : depts.filter((d) => d.id === user.teamId);
  return <NoticeBoard canCreate={canCreateNotice(user)} targets={isOrg ? depts : null} tabDepts={tabDepts} />;
}
