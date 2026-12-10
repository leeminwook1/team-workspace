import { z } from "zod";
import { connectDB } from "@/lib/mongodb";
import { Memo } from "@/models/Memo";
import { User } from "@/models/User";
import "@/models/Event";
import { json, requireActiveUser, limitWrites } from "@/lib/api";
import { serializeMemo, memoScope, sendMemoAsk } from "@/lib/memos";
import { touchChanged } from "@/lib/changes";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  kind: z.enum(["check", "discuss", "decide"]).optional().default("check"),
  text: z.string().trim().min(1, "내용을 적어 주세요").max(1000),
  askUserId: z.string().regex(/^[0-9a-f]{24}$/i).nullable().optional(),
  eventId: z.string().regex(/^[0-9a-f]{24}$/i).nullable().optional(),
  dueDate: z.string().nullable().optional(),
  visibility: z.enum(["me", "leads", "all"]).optional().default("me"),
  notify: z.boolean().optional().default(true), // 받는 사람에게 알리기
});

// GET /api/memos — 내가 쓴 메모 + 나에게 온 확인 요청 (+ 공개 범위로 보이는 것)
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const list = await Memo.find(memoScope(user)).populate("askUserId", "name").populate("createdBy", "name").populate("eventId", "title").sort({ status: 1, dueDate: 1, createdAt: -1 }).limit(300).lean();
  return json({ memos: list.map((m) => serializeMemo(m, user)) });
}

// POST /api/memos — 메모 만들기 (받는 사람이 있으면 기본으로 알림)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const limited = await limitWrites(`memo:${user.id}`, 40, 60_000);
  if (limited) return limited;
  const parsed = createSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);
  const d = parsed.data;
  await connectDB();
  const ask = d.askUserId ? await User.findOne({ _id: d.askUserId, status: "active" }).select("_id").lean() : null;
  const m = await Memo.create({
    kind: d.kind, text: d.text, askUserId: ask ? d.askUserId : null, createdBy: user.id,
    eventId: d.eventId || null, dueDate: d.dueDate ? new Date(d.dueDate) : null, visibility: d.visibility,
  });
  if (ask && d.notify && d.askUserId !== user.id) await sendMemoAsk(m, user.name ?? "");
  await touchChanged("memo");
  return json({ id: String(m._id) }, 201);
}
