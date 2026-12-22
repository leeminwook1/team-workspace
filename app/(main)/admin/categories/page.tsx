import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { canManageCategories, canViewAllTeams, type SessionUser } from "@/lib/permissions";
import { connectDB } from "@/lib/mongodb";
import { Category } from "@/models/Category";
import CategoryManager from "@/components/admin/CategoryManager";
import { isShootCategory } from "@/lib/pipeline";
import { getDepts } from "@/lib/dept";

export const dynamic = "force-dynamic";

// 분류 관리 — admin·부장단: 전체(공통 포함) / 과장·부과장: 자기 과 분류만 (공통은 읽기만)
export default async function AdminCategoriesPage() {
  const session = await getServerSession(authOptions);
  const user = session?.user as SessionUser | undefined;
  if (!user || !canManageCategories(user)) redirect("/home?denied=1");

  const orgWide = canViewAllTeams(user);
  await connectDB();
  const [cats, allDepts] = await Promise.all([
    Category.find(orgWide ? {} : { teamId: { $in: [user.teamId, null] } }).sort({ createdAt: 1 }).lean(),
    getDepts(),
  ]);
  const depts = orgWide ? allDepts : allDepts.filter((d) => d.id === user.teamId);

  return (
    <CategoryManager
      depts={depts.map((d) => ({ id: d.id, name: d.name, color: d.color }))}
      lockedDept={orgWide ? null : user.teamId}
      initial={cats.map((c: any) => ({ id: String(c._id), name: c.name, color: c.color, isActive: c.isActive, isShoot: isShootCategory(c.name, c.isShoot), steps: c.steps ?? [], teamId: c.teamId ? String(c.teamId) : null }))}
    />
  );
}
