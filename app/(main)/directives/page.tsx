import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { getDepts, visibleDepts, BOARD_TEAM_NAME } from "@/lib/dept";
import { authOptions } from "@/lib/auth";
import { canUseDirectives, canCreateDirective, isBoardRole, type SessionUser } from "@/lib/permissions";
import DirectiveBoard from "@/components/directives/DirectiveBoard";

export const dynamic = "force-dynamic";

export default async function DirectivesPage() {
  const session = await getServerSession(authOptions);
  const user = session!.user as SessionUser; // (main) 레이아웃에서 인증 보장
  if (!canUseDirectives(user)) redirect("/home?denied=1");

  // TODO를 보낼 수 있는 과 — 과장은 자기 과, 관리자·부장단은 전체 (부장단은 그 과 과장에게)
  // 부장단은 과장에게 보내므로 '부장단' 팀은 빼고 (부장단 본인 할 일은 '직접 할 일'로)
  const depts = (await visibleDepts(user))
    .filter((d) => user.role === "admin" || isBoardRole(user.role) || d.id === user.teamId)
    .filter((d) => !(isBoardRole(user.role) && d.name === BOARD_TEAM_NAME));

  return (
    <DirectiveBoard
      teams={depts.map((d) => ({ id: d.id, name: d.name, color: d.color }))}
      canCreate={canCreateDirective(user)}
      board={isBoardRole(user.role)}
    />
  );
}
