import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { canManagePartners, isDeptHead, type SessionUser } from "@/lib/permissions";
import { getDepts, BOARD_TEAM_NAME } from "@/lib/dept";
import BoardPartnerSettings from "@/components/BoardPartnerSettings";
import DeptWorkSettings from "@/components/DeptWorkSettings";

export const dynamic = "force-dynamic";

// 관리자 → 협력 과 — 과장: 우리 과와 협력할 과 / 부장단·관리자: 모든 과끼리 묶고 풀기 (양쪽 저장)
export default async function AdminPartnersPage() {
  const session = await getServerSession(authOptions);
  const user = session?.user as SessionUser | undefined;
  if (!user || !canManagePartners(user)) redirect("/admin");

  const depts = (await getDepts()).filter((d) => d.name !== BOARD_TEAM_NAME && !d.isTest);
  if (isDeptHead(user.role)) {
    const mine = (await getDepts()).find((d) => d.id === user.teamId);
    if (!mine) redirect("/calendar");
    return (
      <DeptWorkSettings show="partners"
        teamId={mine.id} teamName={mine.name}
        others={depts.filter((d) => d.id !== mine.id).map((d) => ({ id: d.id, name: d.name, color: d.color }))}
        initialPartners={mine.partners} hasPipeline={false} initialSteps={[]}
      />
    );
  }
  return <BoardPartnerSettings depts={depts.map((d) => ({ id: d.id, name: d.name, color: d.color, partners: d.partners }))} />;
}
