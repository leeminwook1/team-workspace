import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import type { SessionUser } from "@/lib/permissions";
import { featuresFor, isOrgUser, visibleDepts } from "@/lib/dept";
import AssignmentBoard from "@/components/assignments/AssignmentBoard";

export const dynamic = "force-dynamic";

// 과제 — 과장·부과장이 레퍼런스+컨셉으로 출제, 과원이 촬영해 제출, 모일 때 함께 점검 (과제 기능을 쓰는 과만)
export default async function AssignmentsPage() {
  const session = await getServerSession(authOptions);
  const user = session!.user as SessionUser; // (main) 레이아웃에서 인증 보장
  if (!(await featuresFor(user)).assignments) redirect("/home?denied=1");

  // 출제 가능한 과 — admin: 과제를 쓰는 전체 과 / 과장·부과장: 소속 과
  const depts = (await visibleDepts(user)).filter((d) => d.features.assignments);
  let manageTeams: { id: string; name: string; color: string }[] = [];
  if (user.role === "admin") {
    manageTeams = depts.map((d) => ({ id: d.id, name: d.name, color: d.color }));
  } else if (user.role === "leader" || user.role === "vice_leader") {
    manageTeams = depts.filter((d) => d.id === user.teamId).map((d) => ({ id: d.id, name: d.name, color: d.color }));
  }

  // 성장 기록 — 과원은 자기 것, 과장·관리자는 과원 것도 (부장단에게는 없음)
  const growth = user.role === "admin" || user.role === "leader" ? "team" : isOrgUser(user) ? null : "mine";
  return <AssignmentBoard manageTeams={manageTeams} growth={growth} />;
}
