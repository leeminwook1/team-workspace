import { connectDB } from "@/lib/mongodb";
import { badId, json, limitWrites, requireActiveUser } from "@/lib/api";
import { finishMinutes } from "@/lib/minutesFinish";

export const maxDuration = 60;

// POST /api/minutes/:id/finish { todos, summary, seen } — 회의 마치기 (할 일 → TODO, 참석자에게 요약)
//  seen = 화면이 본 마지막 요약 발송 시각. 그사이 누가 보냈으면 다시 보내지 않는다
export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const b = await req.json().catch(() => ({}));
  await connectDB();
  const limited = await limitWrites(`minutes-finish:${user.id}`, 10, 600_000);
  if (limited) return limited;
  const r = await finishMinutes(user, params.id, { todos: b?.todos === true, summary: b?.summary === true, seen: typeof b?.seen === "string" ? b.seen : null });
  return "error" in r ? json({ error: r.error }, r.status) : json(r);
}
