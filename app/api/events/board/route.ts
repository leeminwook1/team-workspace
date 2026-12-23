import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import "@/models/Team";
import "@/models/User";
import { requireActiveUser, json } from "@/lib/api";
import { canSeeItem } from "@/lib/itemVisibility";
import { milestoneDate } from "@/lib/eventTemplates";

const id = (x: any) => (x ? String(x._id ?? x) : null);

// GET /api/events/board — 한눈에 보기: 종료 안 한 행사 전부를 속 내용까지 한 번에 (보기 전용)
// 행사 상세와 같이 모두가 보되, 공개 범위가 있는 할 일·마일스톤은 볼 수 있는 사람에게만. 문서·자료는 개수만
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  // 지난 행사는 두 달까지만 (종료를 안 누른 오래된 행사가 판을 채우지 않게)
  const since = new Date(Date.now() - 60 * 86_400_000);
  const list: any[] = await Event.find({ deletedAt: null, closedAt: null, $or: [{ eventDate: null }, { eventDate: { $gte: since } }, { endDate: { $gte: since } }] })
    .select("title type stage color ongoing onHold parentId teamIds eventDate endDate location meetTime meetPlace managerId createdBy items milestones positions program docs._id files._id")
    .populate("teamIds", "name color")
    .populate("items.assigneeId", "name")
    .populate("milestones.assigneeId", "name")
    .populate("milestones.assigneeIds", "name")
    .populate("positions.userIds", "name")
    .populate("managerId", "name")
    .populate("createdBy", "name")
    .sort({ eventDate: 1, createdAt: 1 })
    .limit(200)
    .lean();
  const people = (l: any[]) => (l ?? []).filter((u) => u?.name).map((u) => ({ id: id(u)!, name: u.name as string }));
  return json({
    events: list.map((e) => {
      const first = id(e.teamIds?.[0]);
      const items = (e.items ?? []).filter((it: any) => canSeeItem(user, it));
      const done: Record<string, number> = {}; // 과별 끝난 할 일 수 — 끝난 것은 내용 없이 수만
      for (const it of items) if (it.status === "done") { const t = id(it.teamId) ?? first ?? ""; done[t] = (done[t] ?? 0) + 1; }
      return {
        id: id(e), title: e.title, type: e.type ?? "", stage: e.stage ?? "plan", color: e.color ?? "", ongoing: !!e.ongoing, onHold: !!e.onHold, parentId: id(e.parentId),
        teams: (e.teamIds ?? []).filter((t: any) => t?.name).map((t: any) => ({ id: id(t), name: t.name, color: t.color ?? "#8b95a1" })),
        eventDate: e.eventDate ?? null, endDate: e.endDate ?? null, location: e.location ?? "", meetTime: e.meetTime ?? "", meetPlace: e.meetPlace ?? "",
        manager: e.managerId?.name ?? e.createdBy?.name ?? "",
        itemsTotal: items.length, itemsDone: items.filter((it: any) => it.status === "done").length, doneBy: done,
        items: items.filter((it: any) => it.status !== "done").map((it: any) => ({ id: id(it), title: it.title, status: it.status, teamId: id(it.teamId) ?? first ?? "", who: it.assigneeId?.name ? { id: id(it.assigneeId), name: it.assigneeId.name } : null, due: it.dueDate ?? null })),
        milestones: (e.milestones ?? []).filter((m: any) => canSeeItem(user, m))
          .map((m: any) => ({ id: id(m), title: m.title, done: !!m.done, date: milestoneDate(m, e.eventDate)?.toISOString() ?? null, who: people((m.assigneeIds ?? []).length ? m.assigneeIds : [m.assigneeId]) }))
          .sort((a: any, b: any) => (a.date ?? "9").localeCompare(b.date ?? "9")),
        positions: (e.positions ?? []).map((p: any) => ({ id: id(p), name: p.name, who: people(p.userIds) })),
        program: (e.program ?? []).map((p: any) => ({ id: id(p), time: p.time ?? "", title: p.title, must: !!p.must })),
        docs: (e.docs ?? []).length, files: (e.files ?? []).length,
      };
    }),
  });
}
