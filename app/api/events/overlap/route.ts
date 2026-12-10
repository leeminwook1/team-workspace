import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import "@/models/Team";
import { json, requireActiveUser } from "@/lib/api";

export const dynamic = "force-dynamic";

// GET /api/events/overlap?date=YYYY-MM-DD&end=YYYY-MM-DD&exclude=<id> — 같은 날(기간이 겹치는) 다른 행사
// 행사를 만들거나 날짜를 바꿀 때 "12/19에 ○○ 행사가 있어요" 경고용 (막지는 않는다). 종료된 행사·세부 행사 제외
export async function GET(req: Request) {
  const { error } = await requireActiveUser();
  if (error) return error;
  const sp = new URL(req.url).searchParams;
  const d = sp.get("date") ?? "", e = sp.get("end") || d;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^\d{4}-\d{2}-\d{2}$/.test(e)) return json({ overlaps: [] });
  const from = new Date(`${d}T00:00:00+09:00`), to = new Date(new Date(`${e}T00:00:00+09:00`).getTime() + 86_400_000);
  const ex = sp.get("exclude");
  await connectDB();
  const list: any[] = await Event.find({
    deletedAt: null, closedAt: null, parentId: null, eventDate: { $ne: null, $lt: to },
    $or: [{ endDate: { $gte: from } }, { endDate: null, eventDate: { $gte: from } }],
    ...(ex && /^[0-9a-f]{24}$/i.test(ex) ? { _id: { $ne: ex } } : {}),
  }).populate("teamIds", "name").select("title eventDate endDate teamIds").limit(10).lean();
  return json({
    overlaps: list.map((x) => ({ id: String(x._id), title: x.title, eventDate: x.eventDate, endDate: x.endDate ?? null, teams: (x.teamIds ?? []).map((t: any) => t?.name).filter(Boolean) })),
  });
}
