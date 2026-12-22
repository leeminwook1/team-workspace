import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { canOpenResourceAdmin, type SessionUser } from "@/lib/permissions";
import { Resource } from "@/models/Resource";
import { ResourceCategory } from "@/models/ResourceCategory";
import { User } from "@/models/User";
import { getDepts } from "@/lib/dept";
import { ensureResourceCategories } from "@/lib/resourceCategories";
import ResourceManager from "@/components/admin/ResourceManager";

export const dynamic = "force-dynamic";

export default async function AdminResourcesPage() {
  const session = await getServerSession(authOptions);
  if (!session || !canOpenResourceAdmin(session.user as SessionUser)) redirect("/home?denied=1");
  const user = session.user as SessionUser;
  const isAdmin = user.role === "admin";

  await ensureResourceCategories();
  const depts = await getDepts();
  const [resources, categories, members] = await Promise.all([
    Resource.find()
      .populate("categoryId", "name color")
      .populate("managerId", "name")
      .sort({ name: 1 })
      .lean(),
    ResourceCategory.find().sort({ order: 1, name: 1 }).lean(),
    // 담당자 후보 — 관리자는 모든 과, 과장은 우리 과 사람만
    User.find({ status: "active", teamId: { $in: isAdmin ? depts.map((d) => d.id) : [user.teamId] } }).select("name teamId").sort({ name: 1 }).lean(),
  ]);

  return (
    <ResourceManager
      isAdmin={isAdmin}
      myTeamId={isAdmin ? null : user.teamId}
      depts={depts.map((d) => ({ id: d.id, name: d.name, color: d.color }))}
      initialCategories={categories.map((c: any) => ({ id: String(c._id), name: c.name, color: c.color || "#8b95a1", isActive: c.isActive }))}
      members={(members as any[]).map((m) => ({ id: String(m._id), name: m.name, teamId: m.teamId ? String(m.teamId) : null }))}
      initialResources={resources.map((r: any) => ({
        id: String(r._id),
        name: r.name,
        category: r.categoryId?.name ? { id: String(r.categoryId._id ?? r.categoryId), name: r.categoryId.name } : null,
        ownerTeamId: r.ownerTeamId ? String(r.ownerTeamId) : null,
        manager: r.managerId?.name ? { id: String(r.managerId._id), name: r.managerId.name } : null,
        isActive: r.isActive,
        status: r.status ?? "available",
      }))}
    />
  );
}
