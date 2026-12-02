import { connectDB } from "@/lib/mongodb";
import { Exhibition } from "@/models/Exhibition";
import { Task } from "@/models/Task";
import { User } from "@/models/User";
import { badId, json, requireActiveUser, limitWrites } from "@/lib/api";
import { resolveDeptId, deptHas } from "@/lib/dept";
import { canCreateTask } from "@/lib/permissions";
import { rsvpTargetIds, sendRsvpRequest, defaultRsvpDeadline, applyResponse } from "@/lib/rsvp";
import { logActivity } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";

// POST /api/exhibitions/:id/outing — 전시 같이 가기
// { date: "YYYY-MM-DD", time: "HH:MM", who: "voters" | "all", teamId?(부장단) }
// → 모임 일정(장소 = 전시장) + 참석 확인. 대상: 가고 싶어요 누른 과원(기본) 또는 과 전체. 만든 사람은 '참석'으로
export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const limited = await limitWrites(`outing:${user.id}`, 5, 60_000);
  if (limited) return limited;
  const body = await req.json().catch(() => null);
  const date = typeof body?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : null;
  const time = typeof body?.time === "string" && /^\d{2}:\d{2}$/.test(body.time) ? body.time : "14:00";
  if (!date) return json({ error: "날짜를 골라주세요." }, 400);

  await connectDB();
  const teamId = await resolveDeptId(user, typeof body?.teamId === "string" ? body.teamId : null);
  if (!teamId) return json({ error: "어느 과 모임인지 골라주세요." }, 400);
  if (!(await deptHas(teamId, "contests"))) return json({ error: "공모전·전시 기능을 쓰지 않는 과예요." }, 403);
  if (!canCreateTask(user, teamId)) return json({ error: "일정을 만들 권한이 없어요." }, 403);

  const ex: any = await Exhibition.findById(params.id);
  if (!ex) return json({ error: "전시를 찾을 수 없어요." }, 404);
  const start = new Date(`${date}T${time}:00+09:00`);
  if (isNaN(start.getTime()) || start.getTime() < Date.now() - 3600_000) return json({ error: "지난 시간으로는 잡을 수 없어요." }, 400);
  if (ex.endDate && start > new Date(ex.endDate)) return json({ error: "전시가 끝난 뒤예요. 날짜를 다시 골라주세요." }, 400);
  const end = new Date(start.getTime() + 2 * 3600_000);

  const deptMembers = await rsvpTargetIds([teamId]);
  const voters = (ex.stars ?? []).map(String).filter((id: string) => deptMembers.includes(id));
  const targets = Array.from(new Set([...(body?.who === "all" ? deptMembers : voters), ...(deptMembers.includes(user.id) ? [user.id] : [])]));
  if (targets.length === 0) return json({ error: "함께 갈 사람이 없어요. '과 전체'로 보내 보세요." }, 400);

  const link = ex.homepage || ex.sources?.[0]?.url || "";
  const task: any = await Task.create({
    title: `🖼 전시 같이 가기 — ${ex.title}`.slice(0, 200),
    description: [ex.venue && `장소: ${ex.venue}${ex.address ? ` (${ex.address})` : ""}`, ex.fee && `관람료: ${ex.fee}`, ex.hours && `관람 시간: ${ex.hours}`, link && `전시 정보: ${link}`].filter(Boolean).join("\n"),
    teamIds: [teamId], assignees: [], createdBy: user.id,
    startDate: start, endDate: end, allDay: false, location: ex.venue || ex.address || "",
    origin: { kind: "exhibition", id: ex._id },
    rsvp: { on: true, deadline: defaultRsvpDeadline(start), targets, responses: [] },
  });
  if (targets.includes(user.id)) { applyResponse(task, user.id, "yes"); await task.save(); }

  ex.outings = [...(ex.outings ?? []), { teamId, taskId: task._id, date: start, createdBy: user.id }];
  await ex.save();
  await sendRsvpRequest(task, targets.filter((id) => id !== user.id));
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetTitle: `전시 같이 가기 — ${ex.title}` });
  await touchChanged("task");
  const names: any[] = await User.find({ _id: { $in: targets } }).select("name").lean();
  return json({ taskId: String(task._id), date: start.toISOString(), people: names.map((n) => n.name) }, 201);
}
