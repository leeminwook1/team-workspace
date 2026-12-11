import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { Event } from "@/models/Event";
import { scrubEvent } from "@/lib/itemVisibility";
import { Directive } from "@/models/Directive";
import { directiveScope } from "@/lib/directives";
import { teamFilter } from "@/lib/scope";
import { resourceScope } from "@/lib/resourceAccess";
import { Resource } from "@/models/Resource";
import "@/models/Team";
import "@/models/ResourceCategory";
import { requireActiveUser, json } from "@/lib/api";
import { visibleTeamIds, canUseDirectives } from "@/lib/permissions";
import { certaintyScope } from "@/lib/certainty";

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// GET /api/search?q= — 업무·행사·TODO 통합 검색 (각 5건, 권한 범위 내)
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
  // 최소 2자 — 1자 질의로 컬렉션 광범위 스캔·열거하는 것 차단
  if (q.length < 2) return json({ tasks: [], events: [], directives: [], resources: [] });
  const rx = new RegExp(escapeRegex(q), "i");

  await connectDB();

  // 업무 — 조회 범위(역할) 적용
  const scope = visibleTeamIds(user);
  const taskQ: any = { $or: [{ title: rx }, { location: rx }] };
  if (scope !== "all") {
    if (scope.length === 0) taskQ.teamIds = { $in: [] };
    else taskQ.teamIds = { $in: scope };
  }
  // 일정은 오늘에 가까운 순 — 먼 미래부터 5건이라 이번 주 일정이 안 나오던 것 (QA 12/11). 후보를 넉넉히 받아 거리순으로
  // 오늘 이후 가까운 순 8건 + 이전 가까운 순 8건을 따로 받아 합친다 (먼 미래 반복 일정이 많아도 가까운 일정이 빠지지 않게)
  const now = Date.now();
  const tq = { ...taskQ, ...certaintyScope(user) };
  const [after, before] = await Promise.all([
    Task.find({ ...tq, startDate: { $gte: new Date(now) } }).populate("teamIds", "name color").sort({ startDate: 1 }).limit(8).lean(),
    Task.find({ ...tq, startDate: { $lt: new Date(now) } }).populate("teamIds", "name color").sort({ startDate: -1 }).limit(8).lean(),
  ]);
  const tasks = ([...after, ...before] as any[])
    .sort((a, b) => Math.abs(new Date(a.startDate).getTime() - now) - Math.abs(new Date(b.startDate).getTime() - now))
    .slice(0, 8);

  // 행사 — 볼 수 있는 과의 행사 (행사 안 할 일 제목까지 검색)
  const evScope = teamFilter(user, "teamIds");
  const events = !evScope ? [] : await Event.find({
    deletedAt: null,
    ...evScope,
    $or: [{ title: rx }, { location: rx }, { description: rx }, { "items.title": rx }],
  })
    .populate("teamIds", "name color")
    .sort({ createdAt: -1 })
    .limit(5)
    .lean();

  // 장비(자원) — 이름 검색
  const resources = await Resource.find({ isActive: true, name: rx, ...resourceScope(user) })
    .populate("categoryId", "name color")
    .limit(5)
    .lean();

  // TODO — 지시함 조회 규칙과 동일
  let directives: any[] = [];
  if (canUseDirectives(user)) {
    const dirQ: any = { $and: [{ $or: [{ title: rx }, { body: rx }] }, directiveScope(user)] };
    directives = await Directive.find(dirQ)
      .populate("teamId", "name color")
      .sort({ createdAt: -1 })
      .limit(5)
      .lean();
  }

  const team = (t: any) => (t?.name ? { name: t.name, color: t.color ?? "#8b95a1" } : null);
  return json({
    tasks: tasks.map((t: any) => ({
      id: String(t._id), title: t.title,
      date: t.startDate, allDay: !!t.allDay,
      teams: (t.teamIds ?? []).filter(Boolean).map(team).filter(Boolean),
    })),
    // 🔒·👔 할 일은 볼 수 있는 사람에게만 — 못 보는 할 일 제목으로만 걸린 행사는 결과에서 뺀다
    events: events.map((e: any) => scrubEvent(user, e))
      .filter((e: any) => [e.title, e.location, e.description].some((x) => rx.test(x ?? "")) || (e.items ?? []).some((i: any) => rx.test(i.title ?? "")))
      .map((e: any) => ({
      id: String(e._id), title: e.title, eventDate: e.eventDate,
      teams: (e.teamIds ?? []).filter(Boolean).map(team).filter(Boolean),
      itemsTotal: (e.items ?? []).length,
      // 검색어와 맞은 할 일 제목 (행사 제목이 아니라 내부 투두로 걸렸을 때 표시)
      matchedItems: (e.items ?? []).filter((i: any) => rx.test(i.title ?? "")).slice(0, 2).map((i: any) => i.title),
    })),
    resources: (resources as any[]).map((r: any) => ({
      id: String(r._id), name: r.name,
      category: r.categoryId?.name ? { name: r.categoryId.name, color: r.categoryId.color ?? "#8b95a1" } : null,
    })),
    directives: directives.map((d: any) => ({
      id: String(d._id), title: d.title, status: d.status, dueDate: d.dueDate,
      team: team(d.teamId),
    })),
  });
}
