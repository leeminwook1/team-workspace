import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { BOARD_ROLES, canApproveUsers, isDeptLead, type SessionUser } from "@/lib/permissions";
import ApprovalList from "@/components/admin/ApprovalList";
import { getDepts } from "@/lib/dept";

export const dynamic = "force-dynamic";

export default async function AdminPendingPage() {
  const session = await getServerSession(authOptions);
  if (!session || !canApproveUsers(session.user as SessionUser)) redirect("/calendar");

  const user = session.user as SessionUser;
  const depts = (await getDepts()).map((d) => ({ id: d.id, name: d.name, color: d.color }));
  return (
    <ApprovalList
      isAdmin={user.role === "admin"}
      isBoard={BOARD_ROLES.includes(user.role)}
      depts={depts}
      canPickDept={!isDeptLead(user.role)} // 과장·부과장은 자기 과 신청자만 보이고 과를 바꿀 수 없다
    />
  );
}
