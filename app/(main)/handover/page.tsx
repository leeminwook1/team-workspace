import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { pickDept } from "@/lib/dept";
import { canHandover } from "@/lib/handover";
import { canViewAllTeams, type SessionUser } from "@/lib/permissions";
import HandoverBoard from "@/components/handover/HandoverBoard";

export const dynamic = "force-dynamic";

// 인수인계 — 과장·부과장(우리 과)·부장단·관리자(과 선택). ?from= 이면 그 사람을 골라 둔 채로 연다
export default async function HandoverPage({ searchParams }: { searchParams: { team?: string; from?: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;
  if (!canHandover(user)) redirect("/home?denied=1");
  const { depts, current } = await pickDept(user, searchParams.team);
  if (!current) redirect("/home?denied=1");
  return (
    <HandoverBoard
      key={current.id}
      teamId={current.id}
      teams={canViewAllTeams(user) ? depts.map((d) => ({ id: d.id, name: d.name, color: d.color })) : []}
      initialFrom={searchParams.from ?? ""}
    />
  );
}
