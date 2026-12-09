import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { canManageTemplates } from "@/lib/docs";
import type { SessionUser } from "@/lib/permissions";
import TemplateManager from "@/components/admin/TemplateManager";

export const dynamic = "force-dynamic";

export default async function TemplatesPage() {
  const user = (await getServerSession(authOptions))!.user as SessionUser;
  if (!canManageTemplates(user)) redirect("/admin");
  return <TemplateManager />;
}
