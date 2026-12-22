import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Contest } from "@/models/Contest";
import { Exhibition } from "@/models/Exhibition";
import { Klass } from "@/models/Klass";
import { ContestSwitch } from "@/components/contests/ContestSwitch";
import { contestFieldsFor, isOrgUser } from "@/lib/dept";
import { FIELD_KEYS, contestFieldsOf } from "@/lib/fields";
import { canViewAllTeams, type SessionUser } from "@/lib/permissions";
import { Task } from "@/models/Task";
import { getDepts, visibleDepts } from "@/lib/dept";
import { votersOf } from "@/lib/voters";
import ContestBoard, { type ContestItem } from "@/components/contests/ContestBoard";

export const dynamic = "force-dynamic";

// 공모전 — 공모전·전시 기능을 켠 과. 모은 공모전을 모두 보여 주고 분야·서울로 거른다 (알림만 과 관심 분야)
export default async function ContestsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;
  const fields = await contestFieldsFor(user);
  if (fields.length === 0) redirect("/home?denied=1"); // 기능을 쓰지 않는 과

  await connectDB();
  const now = Date.now();
  const mine = {}; // 분야 상관없이 전부
  // 접수 중·예정 + 마감 30일 이내 (지난 공모전 보기)
  const [rows, lastSync, exCount, clCount]: [any[], any, number, number] = await Promise.all([
    Contest.find({ ...mine, $or: [{ endDate: null }, { endDate: { $gte: new Date(now - 30 * 86_400_000) } }] }).sort({ endDate: 1 }).lean(),
    Contest.findOne(mine).sort({ firstSeenAt: -1 }).select("firstSeenAt").lean(),
    Exhibition.countDocuments({ ...mine, $or: [{ endDate: null }, { endDate: { $gte: new Date(now) } }] }),
    Klass.countDocuments({ ...mine, $and: [{ $or: [{ endDate: null }, { endDate: { $gte: new Date(now) } }] }, { $or: [{ applyEnd: null }, { applyEnd: { $gte: new Date(now) } }] }] }),
  ]);
  const openCount = rows.filter((c) => !c.endDate || new Date(c.endDate).getTime() >= now).length;

  const voters = await votersOf(rows, user);

  // 출품 — 과원은 우리 과 것만, 부장단·관리자는 모든 과. 일정이 지워졌으면 출품 기록도 없는 것으로
  const org = canViewAllTeams(user);
  const depts = (await visibleDepts(user)).filter((d) => d.features.contests);
  const deptName = new Map(depts.map((d) => [d.id, d.name]));
  const entryTaskIds = rows.flatMap((c) => (c.entries ?? []).filter((e: any) => e.taskId && (org || String(e.teamId) === user.teamId)).map((e: any) => e.taskId));
  const entryTasks: any[] = entryTaskIds.length ? await Task.find({ _id: { $in: entryTaskIds } }).select("assignees endDate status").populate("assignees", "name").lean() : [];
  const taskById = new Map(entryTasks.map((t) => [String(t._id), t]));

  const items: ContestItem[] = rows.map((c, i) => ({
    id: String(c._id),
    title: c.title,
    host: c.host ?? "",
    target: c.target ?? "",
    region: c.region ?? "",
    seoul: !!c.seoul,
    fields: Array.from(new Set([...(c.fields ?? []), ...contestFieldsOf(c.title)])), // 저장된 분야 + 새로 생긴 분야(다음 수집 전에도)
    start: c.startDate ? new Date(c.startDate).toISOString() : null,
    end: c.endDate ? new Date(c.endDate).toISOString() : null,
    prize: c.prize ?? "",
    summary: c.summary ?? "",
    image: c.image ?? "",
    homepage: c.homepage ?? "",
    sources: (c.sources ?? []).map((s: any) => ({ site: s.site, url: s.url })),
    firstSeenAt: new Date(c.firstSeenAt).toISOString(),
    voters: voters[i],
    starred: (c.stars ?? []).some((s: any) => String(s) === user.id),
    entries: (c.entries ?? [])
      .filter((e: any) => (org || String(e.teamId) === user.teamId) && e.taskId && taskById.has(String(e.taskId)))
      .map((e: any) => {
        const t = taskById.get(String(e.taskId));
        return {
          teamId: String(e.teamId), teamName: deptName.get(String(e.teamId)) ?? "", taskId: String(e.taskId),
          result: e.result ?? "", note: e.resultNote ?? "",
          assignees: (t.assignees ?? []).map((a: any) => a?.name).filter(Boolean),
          deadline: t.endDate ? new Date(t.endDate).toISOString() : null,
        };
      }),
  }));

  return (
    <ContestBoard
      switcher={<ContestSwitch current="contests" contests={openCount} exhibitions={exCount} classes={clCount} />}
      items={items}
      fields={[...FIELD_KEYS]}
      myFields={isOrgUser(user) || fields.length >= FIELD_KEYS.length ? [] : fields}
      canSync={["admin", "leader", "vice_leader"].includes(user.role)}
      entryDepts={org ? depts.map((d) => ({ id: d.id, name: d.name })) : []}
      myTeamId={user.teamId}
      lastFound={lastSync?.firstSeenAt ? new Date(lastSync.firstSeenAt).toISOString() : null}
    />
  );
}
