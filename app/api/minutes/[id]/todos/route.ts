import { connectDB } from "@/lib/mongodb";
import { Minutes } from "@/models/Minutes";
import { Directive } from "@/models/Directive";
import { badId, json, requireActiveUser } from "@/lib/api";
import { canEditMinutes } from "@/lib/docs";
import { touchChanged } from "@/lib/changes";

// POST /api/minutes/:id/todos { todos: [{ title, userId, directiveId }] } — 할 일 칸에서 TODO로 보낸 것을 회의록에 연결
// (TODO 만들기는 /api/directives가 하고, 여기서는 연결만 — 회의록 화면에 완료 여부 표시)
export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  const list = Array.isArray(body?.todos) ? body.todos.slice(0, 40) : [];
  await connectDB();
  const m: any = await Minutes.findOne({ _id: params.id, deletedAt: null });
  if (!m || !canEditMinutes(user, m)) return json({ error: "고칠 수 없는 회의록이에요." }, 403);
  // 실제로 있는, 내가 만든 TODO만 연결
  const ids = list.map((t: any) => String(t?.directiveId ?? "")).filter((x: string) => /^[0-9a-f]{24}$/i.test(x));
  const mine: any[] = await Directive.find({ _id: { $in: ids }, createdBy: user.id }).select("_id").lean();
  const ok = new Set(mine.map((d) => String(d._id)));
  for (const t of list) {
    const did = String(t?.directiveId ?? "");
    if (!ok.has(did) || (m.todos ?? []).some((x: any) => String(x.directiveId) === did)) continue;
    m.todos.push({ title: String(t.title ?? "").slice(0, 200), userId: /^[0-9a-f]{24}$/i.test(String(t.userId)) ? t.userId : null, directiveId: did });
  }
  await m.save();
  await touchChanged("minutes");
  return json({ ok: true });
}
