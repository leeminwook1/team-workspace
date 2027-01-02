import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import { json, requireActiveUser } from "@/lib/api";
import { milestoneDate } from "@/lib/eventTemplates";
import { canSeeItem } from "@/lib/itemVisibility";
import { canViewAllTeams } from "@/lib/permissions";
import { getDepts } from "@/lib/dept";

export const dynamic = "force-dynamic";

// GET /api/events/milestones?from=&to= — 달력에 겹쳐 보여 줄 프로젝트 중간 일정(마일스톤). 일정을 새로 만들지 않고 보여 주기만 한다.
// 부장단·관리자는 전체, 과는 합류한 프로젝트에서 우리 과 것·담당 과가 없는 것·내가 담당인 것만. 종료·보류한 프로젝트는 뺀다
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser(); if (error) return error;
  const sp = new URL(req.url).searchParams, from = new Date(sp.get("from") ?? ""), to = new Date(sp.get("to") ?? "");
  if (isNaN(+from) || isNaN(+to) || to <= from || +to - +from > 400 * 86_400_000) return json({ error: "기간이 올바르지 않아요." }, 400);
  await connectDB();
  const all = canViewAllTeams(user), S = (x: any) => String(x?._id ?? x ?? "");
  if (!all && !user.teamId) return json({ rows: [] });
  const evs: any[] = await Event.find({ deletedAt: null, closedAt: null, onHold: { $ne: true }, "milestones.0": { $exists: true }, ...(all ? {} : { teamIds: user.teamId }) })
    .select("title eventDate color teamIds milestones").limit(500).lean();
  const depts = new Map((await getDepts()).map((d) => [d.id, d]));
  const rows = evs.flatMap((e) => (e.milestones ?? []).flatMap((m: any) => {
    const at = milestoneDate(m, e.eventDate), mine = [S(m.assigneeId), ...(m.assigneeIds ?? []).map(S)].includes(user.id), team = S(m.teamId);
    if (!at || !(mine || canSeeItem(user, m)) || !(all || mine || !team || team === user.teamId)) return [];
    const day = new Date(+at + 9 * 3600_000).toISOString().slice(0, 10), t = +new Date(`${day}T00:00:00+09:00`);
    if (t >= +to || t + 86_400_000 <= +from) return [];
    return [{
      id: S(m._id), eventId: S(e._id), event: e.title, title: m.title, day, time: m.time ?? "", round: m.round ?? "", mtype: m.mtype ?? "", done: !!m.done, mine,
      color: e.color || depts.get(S(e.teamIds?.[0]))?.color || "#7c5cff", teams: (team ? [team] : (e.teamIds ?? []).map(S)).filter(Boolean),
    }];
  })).sort((a, b) => a.day.localeCompare(b.day));
  return json({ rows });
}
