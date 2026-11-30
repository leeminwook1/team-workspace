import { connectDB } from "@/lib/mongodb";
import { Category } from "@/models/Category";
import { requireActiveUser, json } from "@/lib/api";
import { canManageCategories, canViewAllTeams } from "@/lib/permissions";

// GET /api/admin/categories — 비활성 포함 (관리 화면). admin·부장단: 전체 / 과장·부과장: 자기 과 + 공통
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageCategories(user)) return json({ error: "권한이 없습니다." }, 403);

  await connectDB();
  const cats = await Category.find(canViewAllTeams(user) ? {} : { teamId: { $in: [user.teamId, null] } }).sort({ createdAt: 1 }).lean();
  return json({
    categories: cats.map((c: any) => ({ id: String(c._id), name: c.name, color: c.color, isActive: c.isActive, teamId: c.teamId ? String(c.teamId) : null })),
  });
}
