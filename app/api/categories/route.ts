import { connectDB } from "@/lib/mongodb";
import { Category } from "@/models/Category";
import { requireActiveUser, json } from "@/lib/api";
import { canManageCategories, canManageCategory, isDeptHead } from "@/lib/permissions";
import { categorySchema } from "@/lib/validations";
import { ownOrSharedFilter } from "@/lib/scope";
import { getDeptById } from "@/lib/dept";
import { isShootCategory, guessShoot } from "@/lib/pipeline";
import { cleanSteps } from "@/lib/workSteps";

// GET /api/categories — 활성 카테고리 목록: 우리 과 분류 + 전체 공통 (부장단·관리자는 전부)
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const cats = await Category.find({ isActive: true, ...ownOrSharedFilter(user, "teamId") }).sort({ createdAt: 1 }).lean();
  return json({
    categories: cats.map((c: any) => ({ id: String(c._id), name: c.name, color: c.color, teamId: c.teamId ? String(c.teamId) : null, isShoot: isShootCategory(c.name, c.isShoot), steps: c.steps ?? [] })),
  });
}

// POST /api/categories — 카테고리 생성. admin·부장단: 아무 과·공통 / 과장·부과장: 자기 과 전용만
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageCategories(user)) return json({ error: "카테고리 등록 권한이 없습니다." }, 403);

  const body = await req.json().catch(() => null);
  const parsed = categorySchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  await connectDB();
  // 과장·부과장은 요청값과 무관하게 자기 과 분류로
  const requested = isDeptHead(user.role) ? user.teamId : parsed.data.teamId;
  const teamId = requested && (await getDeptById(requested)) ? requested : null;
  if (!canManageCategory(user, teamId)) return json({ error: "그 과에 카테고리를 만들 권한이 없습니다." }, 403);
  // 📸 촬영 분류 — 고르지 않았으면 이름으로 짐작 (촬영·중계·스케치·녹화)
  const isShoot = parsed.data.isShoot ?? guessShoot(parsed.data.name);
  const c = await Category.create({ ...parsed.data, isShoot, steps: cleanSteps(parsed.data.steps), teamId, createdBy: user.id });
  return json({ id: String(c._id) }, 201);
}
