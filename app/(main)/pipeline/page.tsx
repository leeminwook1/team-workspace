import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import type { SessionUser } from "@/lib/permissions";
import { pickDept } from "@/lib/dept";
import PipelineBoard from "@/components/pipeline/PipelineBoard";

export const dynamic = "force-dynamic";

// 촬영 진행 — 촬영 → 백업 → 셀렉 → 보정 → 보고 단계별 보드 (촬영 진행을 쓰는 과만)
export default async function PipelinePage() {
  const session = await getServerSession(authOptions);
  const user = session!.user as SessionUser;
  const { depts, isOrg } = await pickDept(user, null, "pipeline");
  if (depts.length === 0) redirect("/home?denied=1");
  // 부장단·관리자는 여러 과를 볼 수 있어 과 선택을 넘긴다
  return <PipelineBoard depts={isOrg ? depts.map((d) => ({ id: d.id, name: d.name, color: d.color })) : []} />;
}
