import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import "@/models/Team";
import "@/models/User";
import { requireActiveUser, json } from "@/lib/api";
import { canManageEvents } from "@/lib/permissions";
import { teamFilter } from "@/lib/scope";
import { eventCreateSchema } from "@/lib/validations";
import { logActivity } from "@/lib/activity";
import { resolveDeptId, PICK_DEPT_MSG } from "@/lib/dept";

// 목록용 요약 (투두 진행률 포함, items 본문은 제외)
function serializeSummary(e: any, meId: string) {
  const items = e.items ?? [];
  const myPositions = (e.positions ?? []).filter((p: any) => (p.userIds ?? []).some((u: any) => String(u) === meId)).map((p: any) => p.name);
  return {
    id: String(e._id),
    title: e.title,
    stageless: true,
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
  };
}

// GET /api/events?team= — 행사 목록 (자기 과 행사, 부장단·관리자는 전체 + 과 선택)
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const scope = teamFilter(user, "teamIds", new URL(req.url).searchParams.get("team"));
  if (!scope) return json({ events: [] });
  const list = await Event.find({ deletedAt: null, ...scope })
    .populate("teamIds", "name color")
    .sort({ createdAt: -1 })
    .limit(300)
    .lean();

  return json({ events: list.map((e) => serializeSummary(e, user.id)) });
}

// POST /api/events — 행사 등록 (편집자 역할)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageEvents(user)) return json({ error: "행사를 등록할 권한이 없습니다." }, 403);

  const body = await req.json().catch(() => null);
  const parsed = eventCreateSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const d = parsed.data;
  await connectDB();
  const deptId = await resolveDeptId(user, d.teamIds?.[0]); // 과원은 자기 과, 부장단은 고른 과
  if (!deptId) return json({ error: PICK_DEPT_MSG.replace("일정", "행사") }, 400);
  const created = await Event.create({
    title: d.title,
    description: d.description,
    teamIds: [deptId],
    eventDate: d.eventDate ? new Date(d.eventDate) : null,
    location: d.location,
    meetTime: d.meetTime,
    meetPlace: d.meetPlace,
    ...(d.brief ? { brief: d.brief } : {}),
    items: [],
    createdBy: user.id,
  });
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "event", targetTitle: created.title });
  return json({ id: String(created._id) }, 201);
}
