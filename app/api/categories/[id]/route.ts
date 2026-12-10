import { connectDB } from "@/lib/mongodb";
import { Category } from "@/models/Category";
import { Task } from "@/models/Task";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canManageCategory } from "@/lib/permissions";
import { getDeptById } from "@/lib/dept";
import { cleanSteps } from "@/lib/workSteps";

// PATCH /api/categories/:id — 이름·색상·활성·쓰는 과·촬영 분류 수정
// admin·부장단: 모든 분류 / 과장·부과장: 자기 과 분류만 (다른 과·공통으로 옮길 수 없음)
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const body = await req.json().catch(() => null);
  if (!body) return json({ error: "잘못된 요청입니다." }, 400);

  await connectDB();
  const c: any = await Category.findById(params.id);
  if (!c) return json({ error: "카테고리를 찾을 수 없습니다." }, 404);
  if (!canManageCategory(user, c.teamId ? String(c.teamId) : null)) return json({ error: "이 카테고리를 수정할 권한이 없습니다." }, 403);

  if (typeof body.name === "string" && body.name.trim()) c.name = body.name.trim().slice(0, 30);
  if (typeof body.color === "string" && /^#[0-9a-fA-F]{6}$/.test(body.color)) c.color = body.color;
  if (typeof body.isActive === "boolean") c.isActive = body.isActive;
  if (typeof body.isShoot === "boolean") c.isShoot = body.isShoot; // 📸 촬영 분류
  if (body.steps !== undefined) c.steps = cleanSteps(body.steps); // 작업 단계
  if (body.teamId !== undefined) {
    // 과 전용 / 전체 공통 — 옮길 곳에도 권한이 있어야 한다
    const next = typeof body.teamId === "string" && (await getDeptById(body.teamId)) ? body.teamId : null;
    if (!canManageCategory(user, next)) return json({ error: "그 과로 옮길 권한이 없습니다." }, 403);
    c.teamId = next;
  }
  await c.save();

  return json({ id: String(c._id) });
}

// DELETE /api/categories/:id — 완전 삭제. 사용 중이던 업무는 '분류 없음'으로.
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const c: any = await Category.findById(params.id).lean();
  if (!c) return json({ error: "카테고리를 찾을 수 없습니다." }, 404);
  if (!canManageCategory(user, c.teamId ? String(c.teamId) : null)) return json({ error: "이 카테고리를 삭제할 권한이 없습니다." }, 403);

  const used = await Task.updateMany({ categoryId: params.id }, { $set: { categoryId: null } });
  await Category.deleteOne({ _id: params.id });
  return json({ deleted: true, clearedTasks: used.modifiedCount });
}
