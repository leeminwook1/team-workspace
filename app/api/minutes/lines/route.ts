import { z } from "zod";
import { connectDB } from "@/lib/mongodb";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { addLines, ensureMinutes } from "@/lib/minutesLines";
import { MAX_PASTE, MAX_TEXT } from "@/lib/minutesShared";

const hex = z.string().regex(/^[0-9a-f]{24}$/i);
const schema = z.object({
  id: hex.optional(), task: hex.optional(), startKey: z.string().max(60).optional(), title: z.string().max(120).optional(),
  lines: z.array(z.object({
    kind: z.enum(["decision", "todo", "memo"]), text: z.string().trim().min(1).max(MAX_TEXT, `한 줄은 ${MAX_TEXT}자까지 적을 수 있어요.`),
    key: z.string().regex(/^[\w-]{8,60}$/), userId: hex.nullable().optional(), due: z.string().max(10).optional(),
  })).min(1).max(MAX_PASTE),
});

// POST /api/minutes/lines — 한 줄(또는 붙여넣은 여러 줄) 적기. 회의록이 아직 없으면 이때 만든다
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: p.error.issues[0].message }, 400);
  await connectDB();
  const limited = await limitWrites(`minutes-line:${user.id}`, 90, 60_000);
  if (limited) return limited;
  const d = p.data;
  let id = d.id;
  if (!id) {
    const m = await ensureMinutes(user, { taskId: d.task, startKey: d.startKey, title: d.title });
    if ("error" in m) return json({ error: m.error }, m.status);
    id = m.id;
  }
  const r = await addLines(user, id, d.lines);
  return "error" in r ? json({ error: r.error, id }, r.status) : json({ id, ids: r.ids }, 201);
}
