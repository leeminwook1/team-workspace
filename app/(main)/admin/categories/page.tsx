import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { canManageTeams, type SessionUser } from "@/lib/permissions";
import { connectDB } from "@/lib/mongodb";
import { Category } from "@/models/Category";
import CategoryManager from "@/components/admin/CategoryManager";
import { getDepts } from "@/lib/dept";

export const dynamic = "force-dynamic";

export default async function AdminCategoriesPage() {
  const session = await getServerSession(authOptions);
  if (!session || !canManageTeams(session.user as SessionUser)) redirect("/calendar");

  await connectDB();
  const [cats, depts] = await Promise.all([Category.find().sort({ createdAt: 1 }).lean(), getDepts()]);

  return (
    <CategoryManager
      depts={depts.map((d) => ({ id: d.id, name: d.name, color: d.color }))}
      initial={cats.map((c: any) => ({ id: String(c._id), name: c.name, color: c.color, isActive: c.isActive, teamId: c.teamId ? String(c.teamId) : null }))}
    />
  );
}
