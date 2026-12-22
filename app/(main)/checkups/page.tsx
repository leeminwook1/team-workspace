import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import type { SessionUser } from "@/lib/permissions";
import { usesCheckups } from "@/lib/checkups";
import CheckupBoard from "@/components/checkups/CheckupBoard";

export const dynamic = "force-dynamic";

// 점검 — 부장단 1:1 점검 (부장 → 총교관·서무·과장, 총교관 → 과장). 점검받는 사람도 여기서 항목·결과를 본다
export default async function CheckupsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;
  if (!usesCheckups(user) && user.role !== "admin") redirect("/home?denied=1");
  return <CheckupBoard />;
}
