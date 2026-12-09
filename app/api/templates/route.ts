import { z } from "zod";
import { connectDB } from "@/lib/mongodb";
import { DocTemplate } from "@/models/DocTemplate";
import { json, requireActiveUser } from "@/lib/api";
import { ensureTemplates, canManageTemplates, DOC_KINDS, sectionsSchema, serializeTemplate } from "@/lib/docs";

const createSchema = z.object({ kind: z.enum(["minutes", "daily", "weekly", "monthly"]), name: z.string().trim().min(1, "양식 이름을 적어 주세요").max(60), sections: sectionsSchema });


// GET /api/templates?kind= — 양식 목록 (누구나: 회의록·보고를 쓸 때 고른다)
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  await ensureTemplates();
  const kind = new URL(req.url).searchParams.get("kind");
  const list = await DocTemplate.find(kind && (DOC_KINDS as string[]).includes(kind) ? { kind } : {}).sort({ kind: 1, order: 1, createdAt: 1 }).lean();
  return json({ templates: list.map(serializeTemplate), canManage: canManageTemplates(user) });
}

// POST /api/templates — 양식 추가 (부장단·관리자)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageTemplates(user)) return json({ error: "양식은 부장단·관리자만 고칠 수 있어요." }, 403);
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);
  await connectDB();
  const n = await DocTemplate.countDocuments({ kind: parsed.data.kind });
  if (n >= 20) return json({ error: "양식이 너무 많아요." }, 400);
  const t = await DocTemplate.create({ ...parsed.data, order: n, isDefault: n === 0, updatedBy: user.id });
  return json({ template: serializeTemplate(t) }, 201);
}
