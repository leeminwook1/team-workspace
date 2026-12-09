import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import "@/models/Team";
import { json, requireActiveUser } from "@/lib/api";

// GET /api/events/timeline?year=2026 — 연간 행사 흐름 (1~12월 간트차트)
// 그 해에 걸치는 행사(준비 기간 포함)와 세부 행사. 모든 과가 같은 흐름을 본다.
// 막대: 준비(prepStart, 없으면 가장 이른 할 일 마감) → 행사(eventDate ~ endDate)
export async function GET(req: Request) {
  const { error } = await requireActiveUser();
  if (error) return error;
  const y = Number(new URL(req.url).searchParams.get("year")) || new Date(Date.now() + 9 * 3600_000).getUTCFullYear();
  if (y < 2000 || y > 2100) return json({ error: "연도가 올바르지 않아요." }, 400);
  const from = new Date(`${y}-01-01T00:00:00+09:00`), to = new Date(`${y + 1}-01-01T00:00:00+09:00`);

  await connectDB();
  // 행사일이 그해이거나, 준비가 그해에 걸치거나, 여러 날 행사가 그해에 걸치는 것
  const list: any[] = await Event.find({
    deletedAt: null,
    eventDate: { $ne: null },
    $or: [
      { eventDate: { $gte: from, $lt: to } },
      { endDate: { $gte: from }, eventDate: { $lt: to } },
      { prepStart: { $lt: to }, eventDate: { $gte: from } },
    ],
  }).populate("teamIds", "name color").select("title eventDate endDate prepStart teamIds parentId items.status items.dueDate closedAt").sort({ eventDate: 1 }).limit(500).lean();

  const rows = list.map((e) => {
    const dues = (e.items ?? []).map((it: any) => it.dueDate).filter(Boolean).map((d: any) => new Date(d).getTime());
    const firstDue = dues.length ? Math.min(...dues) : null;
    const prep = e.prepStart ? new Date(e.prepStart) : firstDue && firstDue < new Date(e.eventDate).getTime() ? new Date(firstDue) : null;
    const items = e.items ?? [];
    return {
      id: String(e._id), title: e.title, parentId: e.parentId ? String(e.parentId) : null,
      start: e.eventDate, end: e.endDate ?? e.eventDate, prep,
      prepAuto: !e.prepStart && !!prep, // 할 일 마감으로 잡은 준비 시작
      teams: (e.teamIds ?? []).filter(Boolean).map((t: any) => ({ id: String(t._id), name: t.name, color: t.color })),
      done: items.filter((i: any) => i.status === "done").length, total: items.length,
      closed: !!e.closedAt,
    };
  });
  // 세부 행사만 그해에 있고 큰 행사가 빠진 경우 — 큰 행사를 함께 불러 묶는다
  const ids = new Set(rows.map((r) => r.id));
  const missingParents = Array.from(new Set(rows.filter((r) => r.parentId && !ids.has(r.parentId)).map((r) => r.parentId!)));
  const parents: any[] = missingParents.length ? await Event.find({ _id: { $in: missingParents }, deletedAt: null }).populate("teamIds", "name color").select("title eventDate endDate teamIds closedAt").lean() : [];
  for (const p of parents) rows.push({ id: String(p._id), title: p.title, parentId: null, start: p.eventDate, end: p.endDate ?? p.eventDate, prep: null, prepAuto: false, teams: (p.teamIds ?? []).map((t: any) => ({ id: String(t._id), name: t.name, color: t.color })), done: 0, total: 0, closed: !!p.closedAt });
  return json({ year: y, rows });
}
