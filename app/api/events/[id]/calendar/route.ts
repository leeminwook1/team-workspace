import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import { Task } from "@/models/Task";
import { PersonalEvent } from "@/models/PersonalEvent";
import { badId, json, requireActiveUser } from "@/lib/api";
import { canCreateTaskInAll, isTeamRole } from "@/lib/permissions";
import { resolveDeptId } from "@/lib/dept";
import { logActivity } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";

// POST /api/events/:id/calendar { target: "team" | "personal", teamId? } — 행사를 달력에 올리기
//  · team: 우리 과 달력에 우리 과 일정으로 — 다른 과가 이미 올렸으면 그 일정과 연결 (부장단 달력엔 하나로)
//  · personal: 내 캘린더에 개인 일정으로
// 행사일이 없으면 올릴 수 없다. 집합 시간이 있으면 그 시각부터 2시간, 없으면 하루 종일.
export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => ({}));
  const target = body?.target === "personal" ? "personal" : "team";

  await connectDB();
  const ev: any = await Event.findOne({ _id: params.id, deletedAt: null }).lean();
  if (!ev) return json({ error: "프로젝트를 찾을 수 없어요." }, 404);
  if (!ev.eventDate) return json({ error: "행사일을 먼저 정해 주세요." }, 400);

  // 시간 — 행사일(KST 날짜) + 집합 시간
  const day = new Date(new Date(ev.eventDate).getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  const timed = /^\d{2}:\d{2}$/.test(ev.meetTime ?? "");
  const start = timed ? new Date(`${day}T${ev.meetTime}:00+09:00`) : new Date(`${day}T00:00:00Z`);
  const end = timed ? new Date(start.getTime() + 2 * 3600_000) : start;
  const title = ev.parentId ? `[행사] ${ev.title}` : `[행사] ${ev.title}`;
  const description = [ev.description, `프로젝트 화면: /events/${ev._id}`].filter(Boolean).join("\n\n").slice(0, 2000);

  if (target === "personal") {
    const dup = await PersonalEvent.findOne({ userId: user.id, title, startDate: start }).lean();
    if (dup) return json({ error: "이미 내 캘린더에 있어요." }, 409);
    await PersonalEvent.create({ userId: user.id, title: title.slice(0, 120), memo: description.slice(0, 1000), location: ev.location ?? "", startDate: start, endDate: end, allDay: !timed });
    await touchChanged("personal");
    return json({ ok: true, target });
  }

  // 과 달력 — 과원은 자기 과, 부장단·관리자는 고른 과
  if (!isTeamRole(user.role) && user.role !== "admin" && !["manager", "deputy", "secretary"].includes(user.role)) return json({ error: "권한이 없어요." }, 403);
  const deptId = await resolveDeptId(user, typeof body?.teamId === "string" ? body.teamId : (ev.teamIds?.[0] ? String(ev.teamIds[0]) : null));
  if (!deptId) return json({ error: "어느 과 달력에 올릴지 골라주세요." }, 400);
  if (!canCreateTaskInAll(user, [deptId])) return json({ error: "그 과 달력에 올릴 권한이 없어요." }, 403);

  // 과마다 자기 일정을 만들고(카테고리·담당자·포지션은 과마다), 같은 행사의 다른 과 일정과 연결(linkGroup)한다
  const linked: any[] = await Task.find({ "origin.kind": "event", "origin.id": ev._id }).select("teamIds linkGroup").lean();
  if (linked.some((x) => (x.teamIds ?? []).some((tm: any) => String(tm) === deptId))) return json({ error: "이미 우리 과 달력에 있어요." }, 409);
  let group: any = linked.find((x) => x.linkGroup)?.linkGroup ?? linked[0]?._id ?? null;
  if (group) await Task.updateMany({ "origin.kind": "event", "origin.id": ev._id, linkGroup: null }, { $set: { linkGroup: group } });
  const t = await Task.create({
    title, description, teamIds: [deptId], assignees: [], createdBy: user.id,
    startDate: start, endDate: end, allDay: !timed, location: ev.location ?? "",
    origin: { kind: "event", id: ev._id },
    linkGroup: group,
  });
  if (!group) await Task.updateOne({ _id: t._id }, { $set: { linkGroup: t._id } }); // 첫 과 — 다음 과가 이어 붙는다
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetTitle: t.title, meta: { detail: "프로젝트에서 달력에 올림" } });
  await touchChanged("task");
  return json({ ok: true, target, taskId: String(t._id), linked: !!group }, 201);
}
