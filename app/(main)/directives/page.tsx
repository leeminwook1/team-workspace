import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { getDepts, visibleDepts } from "@/lib/dept";
import { authOptions } from "@/lib/auth";
import { canUseDirectives, canCreateDirective, isBoardRole, type SessionUser } from "@/lib/permissions";
import DirectiveBoard from "@/components/directives/DirectiveBoard";

export const dynamic = "force-dynamic";

export default async function DirectivesPage() {
  const session = await getServerSession(authOptions);
  const user = session!.user as SessionUser; // (main) 레이아웃에서 인증 보장
  if (!canUseDirectives(user)) redirect("/calendar");

  // TODO를 보낼 수 있는 과 — 과장은 자기 과, 관리자·부장단은 전체 (부장단은 그 과 과장에게)
  const depts = (await visibleDepts(user)).filter((d) => user.role === "admin" || isBoardRole(user.role) || d.id === user.teamId);

  return (
    <DirectiveBoard
      teams={depts.map((d) => ({ id: d.id, name: d.name, color: d.color }))}
      canCreate={canCreateDirective(user)}
      board={isBoardRole(user.role)}
    />
  );
}
