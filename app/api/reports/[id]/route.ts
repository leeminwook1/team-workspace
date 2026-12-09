import { connectDB } from "@/lib/mongodb";
import { WorkReport } from "@/models/WorkReport";
import { badId, json, requireActiveUser } from "@/lib/api";
import { touchChanged } from "@/lib/changes";

// DELETE /api/reports/:id — 내 보고 지우기 (본인만)
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const r = await WorkReport.deleteOne({ _id: params.id, userId: user.id });
  if (r.deletedCount === 0) return json({ error: "지울 수 없어요." }, 404);
  await touchChanged("report");
  return json({ ok: true });
}
