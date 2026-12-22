import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import "@/models/Team";
import { json, requireActiveUser } from "@/lib/api";
import { milestoneDate } from "@/lib/eventTemplates";
import { canSeeItem } from "@/lib/itemVisibility";

export const dynamic = "force-dynamic";

// GET /api/events/timeline?from=&to= (또는 ?year=2026) — 행사 간트
// 그 기간에 걸치는 행사(준비 기간 포함)·세부 행사 + 상시·보류 프로젝트(날짜 없어도). 마일스톤(시간·회차·유형) 포함. 종료한 행사는 빼고.
// 막대: 준비(prepStart, 없으면 가장 이른 할 일 마감) → 행사(eventDate ~ endDate)
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const sp = new URL(req.url).searchParams;
  let from: Date, to: Date;
  if (sp.get("from") && sp.get("to")) {
    from = new Date(sp.get("from")!); to = new Date(sp.get("to")!);
    if (isNaN(+from) || isNaN(+to) || to <= from || +to - +from > 400 * 86_400_000) return json({ error: "기간이 올바르지 않아요." }, 400);
  } else {
    const y = Number(sp.get("year")) || new Date(Date.now() + 9 * 3600_000).getUTCFullYear();
    if (y < 2000 || y > 2100) return json({ error: "연도가 올바르지 않아요." }, 400);
    from = new Date(`${y}-01-01T00:00:00+09:00`); to = new Date(`${y + 1}-01-01T00:00:00+09:00`);
  }

  await connectDB();
  const sel = "title eventDate endDate prepStart teamIds parentId items.status items.dueDate closedAt color ongoing onHold milestones";
  const [dated, undated]: any[][] = await Promise.all([
    Event.find({
      deletedAt: null, closedAt: null, eventDate: { $ne: null }, // 종료한 행사는 간트에서 뺀다
      $or: [
        { eventDate: { $gte: from, $lt: to } },
        { endDate: { $gte: from }, eventDate: { $lt: to } },
        { prepStart: { $lt: to }, eventDate: { $gte: from } },
        // 준비 기간을 할 일 마감·마일스톤으로 잡는 행사 — 기간 뒤 1년 안의 행사는 일단 불러 아래에서 실제 막대로 거른다
        // (2주 보기에서 준비 중인 행사가 "행사가 없어요"로 빠지던 것, QA 12/11)
        { eventDate: { $gte: to, $lt: new Date(+to + 365 * 86_400_000) } },
      ],
    }).populate("teamIds", "name color").select(sel).sort({ eventDate: 1 }).limit(500).lean(),
    // 상시·보류 — 날짜가 없어도 간트 아래쪽에 따로 보인다 (종료된 것 제외)
    Event.find({ deletedAt: null, closedAt: null, parentId: null, eventDate: null, $or: [{ ongoing: true }, { onHold: true }] })
      .populate("teamIds", "name color").select(sel).limit(100).lean(),
  ]);

  const rowOf = (e: any) => {
    const dues = (e.items ?? []).map((it: any) => it.dueDate).filter(Boolean).map((d: any) => new Date(d).getTime());
    const firstDue = dues.length ? Math.min(...dues) : null;
    const prep = e.prepStart ? new Date(e.prepStart) : e.eventDate && firstDue && firstDue < new Date(e.eventDate).getTime() ? new Date(firstDue) : null;
    const items = e.items ?? [];
    return {
      id: String(e._id), title: e.title, parentId: e.parentId ? String(e.parentId) : null,
      start: e.eventDate ?? null, end: e.endDate ?? e.eventDate ?? null, prep,
      prepAuto: !e.prepStart && !!prep, // 할 일 마감으로 잡은 준비 시작
      teams: (e.teamIds ?? []).filter(Boolean).map((t: any) => ({ id: String(t._id), name: t.name, color: t.color })),
      done: items.filter((i: any) => i.status === "done").length, total: items.length,
      closed: !!e.closedAt, color: e.color || "", ongoing: !!e.ongoing, onHold: !!e.onHold,
      milestones: (e.milestones ?? []).filter((m: any) => canSeeItem(user, m)).map((m: any) => ({ title: m.title, date: milestoneDate(m, e.eventDate)?.toISOString() ?? null, time: m.time ?? "", round: m.round ?? "", mtype: m.mtype ?? "", done: !!m.done }))
        .filter((m: any) => m.date),
    };
  };
  // 기간과 실제로 겹치는 것만 — 준비 시작·마일스톤 ~ 행사 끝
  const overlaps = (r: ReturnType<typeof rowOf>) => {
    if (!r.start) return true; // 상시·보류
    const ts = [r.prep, r.start, r.end, ...r.milestones.map((m: any) => m.date)].filter(Boolean).map((d: any) => new Date(d).getTime());
    return Math.min(...ts) < +to && Math.max(...ts) >= +from;
  };
  const rows = [...dated, ...undated].map(rowOf).filter(overlaps);
  // 세부 행사만 그 기간에 있고 큰 행사가 빠진 경우 — 큰 행사를 함께 불러 묶는다
  const ids = new Set(rows.map((r) => r.id));
  const missingParents = Array.from(new Set(rows.filter((r) => r.parentId && !ids.has(r.parentId)).map((r) => r.parentId!)));
  const parents: any[] = missingParents.length ? await Event.find({ _id: { $in: missingParents }, deletedAt: null }).populate("teamIds", "name color").select(sel).lean() : [];
  for (const p of parents) rows.push({ ...rowOf(p), parentId: null });
  return json({ from, to, rows });
}
