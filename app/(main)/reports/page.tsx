import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getDepts, visibleDepts } from "@/lib/dept";
import { seesAllDocs } from "@/lib/docs";
import { isDeptLead, type SessionUser } from "@/lib/permissions";
import ReportBoard from "@/components/docs/ReportBoard";

export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  const user = (await getServerSession(authOptions))!.user as SessionUser;
  const all = seesAllDocs(user);
  const teams = all ? (await visibleDepts(user)).map((d) => ({ id: d.id, name: d.name, color: d.color })) : [];
  const myTeam = user.teamId ? (await getDepts()).find((d) => d.id === String(user.teamId))?.name ?? "" : "";
  return <ReportBoard canReview={all || isDeptLead(user.role)} seesAll={all} teams={teams} myTeam={myTeam} />;
}
