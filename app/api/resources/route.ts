import { connectDB } from "@/lib/mongodb";
import { Resource } from "@/models/Resource";
import "@/models/ResourceCategory";
import "@/models/Team";
import { User } from "@/models/User";
import mongoose from "mongoose";
import { requireActiveUser, json } from "@/lib/api";
import { canManageResourceOf, canOpenResourceAdmin } from "@/lib/permissions";
import { resourceSchema } from "@/lib/validations";
import { ensureResourceCategories } from "@/lib/resourceCategories";
import { resourceScope } from "@/lib/resourceAccess";
import { getDeptById } from "@/lib/dept";
import { partnersOf } from "@/lib/partners";

// GET /api/resources?team= — 장비 목록: 우리 과 장비 + 공용 (부장단·관리자는 전부, team을 주면 그 과 + 공용)
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await ensureResourceCategories();
  const sp = new URL(req.url).searchParams;
  const team = sp.get("team");
  const scope = resourceScope(user);
  const q: any = { isActive: true, ...scope };
  // partners=1 — 협력 과 장비도 함께 (일정 등록에서 대여 요청용)
  const extra = team && sp.get("partners") ? await partnersOf(team) : [];
  if (team && !("ownerTeamId" in scope)) q.ownerTeamId = { $in: [team, null, ...extra] };
  const resources = await Resource.find(q)
    .populate("categoryId", "name color order")
    .populate("ownerTeamId", "name color")
    .populate("managerId", "name")
    .sort({ name: 1 })
    .lean();
  return json({
    resources: resources.map((r: any) => ({
      id: String(r._id),
      name: r.name,
      category: r.categoryId?.name
        ? { id: String(r.categoryId._id ?? r.categoryId), name: r.categoryId.name, color: r.categoryId.color || "#8b95a1", order: r.categoryId.order ?? 0 }
        : null,
      ownerTeam: r.ownerTeamId?.name ? { id: String(r.ownerTeamId._id), name: r.ownerTeamId.name, color: r.ownerTeamId.color } : null,
      manager: r.managerId?.name ? { id: String(r.managerId._id), name: r.managerId.name } : null,
      status: r.status ?? "available",
    })),
  });
}

// POST /api/resources — 자원 등록 (관리자: 아무 과·공용, 과장: 우리 과 장비로)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canOpenResourceAdmin(user)) return json({ error: "자원 등록 권한이 없습니다." }, 403);

  const body = await req.json().catch(() => null);
  const parsed = resourceSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  await connectDB();
  const d = parsed.data;
  // 관리 과 — 활성 과만, 없으면 공용
  const owner = user.role === "admin"
    ? (d.ownerTeamId && (await getDeptById(d.ownerTeamId)) ? d.ownerTeamId : null)
    : String(user.teamId); // 과장은 우리 과 장비만
  if (!canManageResourceOf(user, owner)) return json({ error: "자원 등록 권한이 없습니다." }, 403);
  // 담당자 — 과장은 우리 과 사람만 (수정과 같게. 다른 과 사람이 반납 처리 권한을 얻던 문제)
  const mgr = (d as any).managerId;
  if (mgr && user.role !== "admin") {
    const m: any = mongoose.isValidObjectId(mgr) ? await User.findById(mgr).select("teamId").lean() : null;
    if (!m || String(m.teamId) !== String(owner)) return json({ error: "담당자는 우리 과 사람만 지정할 수 있어요." }, 400);
  }
  const r = await Resource.create({ ...d, ownerTeamId: owner });
  return json({ id: String(r._id) }, 201);
}
