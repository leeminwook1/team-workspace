import { z } from "zod";
import { connectDB } from "@/lib/mongodb";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { editLine, removeLine } from "@/lib/minutesLines";
import { MAX_TEXT } from "@/lib/minutesShared";

const schema = z.object({
  kind: z.enum(["decision", "todo", "memo"]).optional(), text: z.string().max(MAX_TEXT).optional(),
  userId: z.string().regex(/^[0-9a-f]{24}$/i).nullable().optional(), due: z.string().max(10).optional(), done: z.boolean().optional(),
});
type P = { params: { id: string; lineId: string } };

export async function PATCH(req: Request, { params }: P) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: "다시 확인해 주세요." }, 400);
  await connectDB();
  const limited = await limitWrites(`minutes-line:${user.id}`, 90, 60_000);
  if (limited) return limited;
  const r = await editLine(user, params.id, params.lineId, p.data);
  return "error" in r ? json({ error: r.error }, r.status) : json(r);
}
export async function DELETE(_req: Request, { params }: P) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const r = await removeLine(user, params.id, params.lineId);
  return "error" in r ? json({ error: r.error }, r.status) : json(r);
}
