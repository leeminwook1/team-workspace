import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getDepts, visibleDepts } from "@/lib/dept";
import { seesAllDocs } from "@/lib/docs";
import type { SessionUser } from "@/lib/permissions";
import MinutesBoard from "@/components/docs/MinutesBoard";

export const dynamic = "force-dynamic";

export default async function MinutesPage() {
  const user = (await getServerSession(authOptions))!.user as SessionUser;
  const all = seesAllDocs(user);
  const teams = all ? (await visibleDepts(user)).map((d) => ({ id: d.id, name: d.name, color: d.color })) : [];
  return <MinutesBoard teams={teams} seesAll={all} />;
}
