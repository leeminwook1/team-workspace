import { z } from "zod";
import { connectDB } from "@/lib/mongodb";
import { DocTemplate } from "@/models/DocTemplate";
import { badId, json, requireActiveUser } from "@/lib/api";
import { canManageTemplates, sectionsSchema, serializeTemplate } from "@/lib/docs";

const patchSchema = z.object({ name: z.string().trim().min(1).max(60).optional(), sections: sectionsSchema.optional(), isDefault: z.literal(true).optional() });

// PATCH /api/templates/:id — 이름·항목 수정, 기본 양식 지정 (부장단·관리자)
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageTemplates(user)) return json({ error: "양식은 부장단·관리자만 고칠 수 있어요." }, 403);
  const parsed = patchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);
  await connectDB();
  const t: any = await DocTemplate.findById(params.id);
  if (!t) return json({ error: "양식을 찾을 수 없어요." }, 404);
  const d = parsed.data;
  if (d.name) t.name = d.name;
  if (d.sections) t.sections = d.sections;
  if (d.isDefault) {
    await DocTemplate.updateMany({ kind: t.kind, _id: { $ne: t._id } }, { $set: { isDefault: false } });
    t.isDefault = true;
  }
  t.updatedBy = user.id;
  await t.save();
  return json({ template: serializeTemplate(t) });
}

// DELETE /api/templates/:id — 마지막 하나는 지울 수 없다 (이미 쓴 문서는 영향 없음)
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageTemplates(user)) return json({ error: "양식은 부장단·관리자만 고칠 수 있어요." }, 403);
  await connectDB();
  const t: any = await DocTemplate.findById(params.id).lean();
  if (!t) return json({ error: "양식을 찾을 수 없어요." }, 404);
  if ((await DocTemplate.countDocuments({ kind: t.kind })) <= 1) return json({ error: "마지막 양식은 지울 수 없어요. 내용을 고쳐 쓰세요." }, 409);
  await DocTemplate.deleteOne({ _id: t._id });
  if (t.isDefault) {
    const next: any = await DocTemplate.findOne({ kind: t.kind }).sort({ order: 1 });
    if (next) { next.isDefault = true; await next.save(); }
  }
  return json({ ok: true });
}
