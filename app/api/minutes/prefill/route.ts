import { connectDB } from "@/lib/mongodb";
import { badId, json, requireActiveUser } from "@/lib/api";
import { visibleMinutesForTask } from "@/lib/docs";
import { carryOver, newTitle, taskDraft } from "@/lib/minutesLines";

export const dynamic = "force-dynamic";

// GET /api/minutes/prefill?task= — 달력 일정에서 회의록 쓰기 / ?new=1 — 일정 없이 바로
//  · 이미 쓴 회의록이 있으면 { existing: id }
//  · 없으면 제목·날짜·장소·과·참석자·안건을 채운 초안과 지난 회의에서 이어진 것
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams, id = sp.get("task") ?? "";
  if (!sp.has("new")) { const bad = badId(id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  if (sp.has("new")) {
    const teamId = user.teamId ? String(user.teamId) : null, date = new Date(), title = newTitle();
    return json({ draft: { title, date, location: "", teamId, attendees: [{ id: user.id, name: user.name }], taskId: null, agenda: "" }, carry: await carryOver(user, { title, date, teamId }) });
  }
  const t = await taskDraft(user, id);
  if (!t) return json({ error: "볼 수 없는 일정이에요." }, 404);
  const existing: any = await visibleMinutesForTask(user, t.taskId);
  if (existing) return json({ existing: String(existing._id) });
  const { recurrenceId, ...draft } = t;
  return json({ draft, carry: await carryOver(user, { title: t.title, date: t.date, teamId: t.teamId, taskId: t.taskId }) });
}
