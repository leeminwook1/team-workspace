import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Contest } from "@/models/Contest";
import { Exhibition } from "@/models/Exhibition";
import { Klass } from "@/models/Klass";
import { contestFieldsFor, isOrgUser } from "@/lib/dept";
import { FIELD_KEYS, exhibitFieldsOf } from "@/lib/fields";
import { canViewAllTeams, type SessionUser } from "@/lib/permissions";
import { Task } from "@/models/Task";
import { getDepts, visibleDepts } from "@/lib/dept";
import { votersOf } from "@/lib/voters";
import ExhibitionBoard, { type ExhibitionItem } from "@/components/contests/ExhibitionBoard";
import { ContestSwitch } from "@/components/contests/ContestSwitch";

export const dynamic = "force-dynamic";

// 서울 전시 — 공모전·전시 기능을 켠 과. 모은 전시를 모두 보여 주고 분야로 거른다 (알림만 과 관심 분야)
export default async function ExhibitionsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;
  const fields = await contestFieldsFor(user);
  if (fields.length === 0) redirect("/home?denied=1");

  await connectDB();
  const now = new Date();
  const live = { $or: [{ endDate: null }, { endDate: { $gte: now } }] };
  const [rows, contestCount, clCount]: [any[], number, number] = await Promise.all([
    Exhibition.find(live).sort({ endDate: 1 }).lean(),
    Contest.countDocuments(live),
    Klass.countDocuments({ ...live, $and: [{ $or: [{ applyEnd: null }, { applyEnd: { $gte: now } }] }] }),
  ]);

  const voters = await votersOf(rows, user);

  // 같이 가기 — 아직 안 지난 모임만, 우리 과(부장단은 전체). 일정이 지워졌으면 숨김
  const org = canViewAllTeams(user);
  const depts = (await visibleDepts(user)).filter((d) => d.features.contests);
  const deptName = new Map(depts.map((d) => [d.id, d.name]));
  const recent = (o: any) => new Date(o.date).getTime() >= now.getTime() - 3 * 3600_000 && (org || String(o.teamId) === user.teamId);
  const outingIds = rows.flatMap((e) => (e.outings ?? []).filter(recent).map((o: any) => o.taskId));
  const alive = new Set(outingIds.length ? ((await Task.find({ _id: { $in: outingIds } }).select("_id").lean()) as any[]).map((t) => String(t._id)) : []);
  const items: ExhibitionItem[] = rows.map((e, i) => ({
    id: String(e._id),
    title: e.title,
    subtitle: e.subtitle ?? "",
    venue: e.venue ?? "",
    address: e.address ?? "",
    gu: e.gu ?? "",
    start: e.startDate ? new Date(e.startDate).toISOString() : null,
    end: e.endDate ? new Date(e.endDate).toISOString() : null,
    fee: e.fee ?? "",
    free: e.free ?? null,
    hours: e.hours ?? "",
    summary: e.summary ?? "",
    image: e.image ?? "",
    homepage: e.homepage ?? "",
    sources: (e.sources ?? []).map((s: any) => ({ site: s.site, url: s.url })),
    firstSeenAt: new Date(e.firstSeenAt).toISOString(),
    voters: voters[i],
    starred: (e.stars ?? []).some((s: any) => String(s) === user.id),
    fields: Array.from(new Set([...(e.fields ?? []), ...exhibitFieldsOf({ title: e.title, venue: e.venue, artist: e.subtitle })])), // 저장된 분야 + 새로 생긴 분야
    lat: e.lat ?? null,
    lng: e.lng ?? null,
    outings: (e.outings ?? []).filter((o: any) => recent(o) && alive.has(String(o.taskId)))
      .map((o: any) => ({ taskId: String(o.taskId), date: new Date(o.date).toISOString(), teamName: org ? deptName.get(String(o.teamId)) ?? "" : "" })),
  }));

  return (
    <ExhibitionBoard
      items={items}
      fields={[...FIELD_KEYS]}
      myFields={isOrgUser(user) || fields.length >= FIELD_KEYS.length ? [] : fields}
      outingDepts={org ? depts.map((d) => ({ id: d.id, name: d.name })) : []}
      switcher={<ContestSwitch current="exhibitions" contests={contestCount} exhibitions={items.length} classes={clCount} />}
    />
  );
}
