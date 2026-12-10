import { connectDB } from "@/lib/mongodb";
import { Minutes } from "@/models/Minutes";
import { Task } from "@/models/Task";
import "@/models/User";
import { badId, json, requireActiveUser } from "@/lib/api";
import { canSeeTeams } from "@/lib/permissions";

export const dynamic = "force-dynamic";

// GET /api/minutes/prefill?task= — 달력 일정에서 회의록 쓰기
//  · 이미 쓴 회의록이 있으면 { existing: id }
//  · 없으면 제목·날짜·장소·과·참석자(참석 확인 '참석' + 담당자)를 채운 초안
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("task") ?? "";
  { const bad = badId(id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const t: any = await Task.findById(id).select("title startDate location teamIds assignees rsvp createdBy").populate("assignees", "name").lean();
  if (!t) return json({ error: "일정을 찾을 수 없어요." }, 404);
  const isTarget = (t.rsvp?.targets ?? []).some((x: any) => String(x) === user.id) || (t.assignees ?? []).some((a: any) => String(a._id) === user.id);
  if (!isTarget && !canSeeTeams(user, (t.teamIds ?? []).map(String))) return json({ error: "볼 수 없는 일정이에요." }, 403);

  const existing: any = await Minutes.findOne({ taskId: t._id, deletedAt: null }).select("_id").lean();
  if (existing) return json({ existing: String(existing._id) });

  // 참석자 — 참석 확인에서 '참석' 응답한 사람 + 담당자 (중복 없이)
  const yesIds = (t.rsvp?.kind !== "shoot" ? (t.rsvp?.responses ?? []).filter((r: any) => r.status === "yes").map((r: any) => String(r.userId)) : []);
  const { User } = await import("@/models/User");
  const yesUsers: any[] = yesIds.length ? await User.find({ _id: { $in: yesIds }, status: "active" }).select("name").lean() : [];
  const people = new Map<string, string>();
  for (const u of yesUsers) people.set(String(u._id), u.name);
  for (const a of t.assignees ?? []) if (a?.name) people.set(String(a._id), a.name);

  return json({
    draft: {
      title: t.title,
      date: t.startDate,
      location: t.location ?? "",
      teamId: t.teamIds?.[0] ? String(t.teamIds[0]) : null,
      attendees: Array.from(people.entries()).map(([pid, name]) => ({ id: pid, name })),
      taskId: String(t._id),
    },
  });
}
