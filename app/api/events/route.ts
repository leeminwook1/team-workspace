import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import "@/models/Team";
import "@/models/User";
import { requireActiveUser, json } from "@/lib/api";
import { canManageEvents, canManageEventDoc } from "@/lib/permissions";
import { titlesSimilar } from "@/lib/similarTasks";
import { eventCreateSchema } from "@/lib/validations";
import { logActivity } from "@/lib/activity";
import { resolveDeptId, PICK_DEPT_MSG } from "@/lib/dept";
import { EVENT_TEMPLATES, isEventType } from "@/lib/eventTemplates";

// 목록용 요약 (투두 진행률 포함, items 본문은 제외)
function serializeSummary(e: any, meId: string, childCount = 0, myTeam: string | null = null) {
  const items = e.items ?? [];
  const myPositions = (e.positions ?? []).filter((p: any) => (p.userIds ?? []).some((u: any) => String(u) === meId)).map((p: any) => p.name);
  return {
    id: String(e._id),
    title: e.title,
    type: e.type ?? "",
    stage: e.stage ?? "plan",
    color: e.color ?? "", ongoing: !!e.ongoing, onHold: !!e.onHold,
    milestonesTotal: (e.milestones ?? []).length,
    milestonesDone: (e.milestones ?? []).filter((m: any) => m.done).length,
    teams: (e.teamIds ?? []).filter(Boolean).map((tm: any) => ({ id: String(tm._id ?? tm), name: tm.name ?? "", color: tm.color ?? "#8b95a1" })),
    eventDate: e.eventDate,
    location: e.location,
    meetTime: e.meetTime ?? "",
    positionsTotal: (e.positions ?? []).length,
    myPositions,
    itemsTotal: items.length,
    itemsDone: items.filter((it: any) => it.status === "done").length,
    createdAt: e.createdAt,
    closedAt: e.closedAt ?? null,
    parentId: e.parentId ? String(e.parentId) : null,
    childCount, // 세부 행사 수
    joined: !!myTeam && (e.teamIds ?? []).some((tm: any) => String(tm._id ?? tm) === myTeam), // 우리 과가 합류했나
  };
}

/** KST 날짜 (같은 날 행사인지 비교) */
const kstDay = (d: Date | string | null | undefined) => (d ? new Date(new Date(d).getTime() + 9 * 3600_000).toISOString().slice(0, 10) : "");

// GET /api/events?team=&parent= — 행사 목록. 모든 과가 같은 목록을 본다 (같은 행사를 과마다 따로 만들지 않게).
//  · 기본: 큰 행사(세부 행사 제외) + 세부 행사 수 / parent=id: 그 행사의 세부 행사 / team=id: 그 과가 합류한 행사만
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const sp = new URL(req.url).searchParams;
  const parent = sp.get("parent");
  const team = sp.get("team");
  const q: any = { deletedAt: null, parentId: parent && /^[0-9a-f]{24}$/i.test(parent) ? parent : null };
  if (team && /^[0-9a-f]{24}$/i.test(team)) q.teamIds = team;
  const list = await Event.find(q)
    .populate("teamIds", "name color")
    .sort(parent ? { eventDate: 1, createdAt: 1 } : { createdAt: -1 })
    .limit(300)
    .lean();
  const counts = await Event.aggregate([
    { $match: { deletedAt: null, parentId: { $in: list.map((e: any) => e._id) } } },
    { $group: { _id: "$parentId", n: { $sum: 1 } } },
  ]);
  const countBy = new Map(counts.map((c: any) => [String(c._id), c.n as number]));
  const myTeam = user.teamId ? String(user.teamId) : null;
  return json({ events: list.map((e: any) => serializeSummary(e, user.id, countBy.get(String(e._id)) ?? 0, myTeam)) });
}

// POST /api/events — 행사 등록 (편집자 역할)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageEvents(user)) return json({ error: "프로젝트를 등록할 권한이 없습니다." }, 403);

  const body = await req.json().catch(() => null);
  const parsed = eventCreateSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const d = parsed.data;
  await connectDB();
  const deptId = await resolveDeptId(user, d.teamIds?.[0]); // 과원은 자기 과, 부장단은 고른 과
  if (!deptId) return json({ error: PICK_DEPT_MSG.replace("일정", "프로젝트") }, 400);

  // 세부 행사 — 큰 행사를 관리할 수 있어야 (합류한 과·부장단)
  let parent: any = null;
  if (d.parentId) {
    parent = await Event.findOne({ _id: d.parentId, deletedAt: null }).select("teamIds parentId").lean();
    if (!parent) return json({ error: "큰 프로젝트를 찾을 수 없어요." }, 404);
    if (parent.parentId) return json({ error: "세부 프로젝트 안에 또 세부 프로젝트를 만들 수는 없어요." }, 400);
    if (!canManageEventDoc(user, (parent.teamIds ?? []).map(String))) return json({ error: "이 프로젝트에 합류한 과만 세부 프로젝트를 만들 수 있어요." }, 403);
  }

  // 중복 방지 — 같은 날(같은 큰 행사 안) 비슷한 이름의 행사가 있으면 새로 만들지 않고 합류를 권한다
  if (!d.force) {
    const day = kstDay(d.eventDate ?? null);
    const near: any[] = await Event.find({ deletedAt: null, parentId: parent ? parent._id : null }).populate("teamIds", "name color").select("title eventDate teamIds").limit(500).lean();
    const dup = near.filter((e) => titlesSimilar(d.title, e.title) && (!day || !e.eventDate || kstDay(e.eventDate) === day)).slice(0, 3);
    if (dup.length) {
      return json({
        error: "비슷한 프로젝트가 이미 있어요.",
        duplicates: dup.map((e) => ({
          id: String(e._id), title: e.title, eventDate: e.eventDate,
          teams: (e.teamIds ?? []).map((t: any) => ({ id: String(t._id), name: t.name, color: t.color })),
          joined: (e.teamIds ?? []).some((t: any) => String(t._id) === deptId),
        })),
      }, 409);
    }
  }

  const created = await Event.create({
    parentId: parent ? parent._id : null,
    title: d.title,
    description: d.description,
    teamIds: [deptId],
    eventDate: d.eventDate ? new Date(d.eventDate) : null,
    endDate: d.endDate && d.eventDate && d.endDate > d.eventDate ? new Date(d.endDate) : null,
    prepStart: d.prepStart && (!d.eventDate || d.prepStart < d.eventDate) ? new Date(d.prepStart) : null,
    location: d.location,
    meetTime: d.meetTime,
    meetPlace: d.meetPlace,
    ...(d.brief ? { brief: d.brief } : {}),
    // 행사 유형 템플릿 — 마일스톤(행사일 기준)과 기본 할 일(만든 과)을 깐다
    type: d.type ?? "",
    color: d.color ?? "",
    ongoing: !!d.ongoing,
    managerId: user.id, // 총괄 책임자 — 처음엔 만든 사람
    milestones: isEventType(d.type) ? EVENT_TEMPLATES[d.type].milestones.map(([title, offset]) => ({ title, offset })) : [],
    items: isEventType(d.type) ? EVENT_TEMPLATES[d.type].items.map((title) => ({ title, status: "todo", teamId: deptId })) : [],
    createdBy: user.id,
  });
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "event", targetTitle: created.title });
  return json({ id: String(created._id) }, 201);
}
