import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import type { SessionUser } from "@/lib/permissions";
import { featuresFor } from "@/lib/dept";
import RefBoard from "@/components/assignments/RefBoard";

export const dynamic = "force-dynamic";

export default async function RefsPage() {
  const session = await getServerSession(authOptions);
  if (!(await featuresFor(session!.user as SessionUser)).assignments) redirect("/home?denied=1");
  return <RefBoard />;
}
