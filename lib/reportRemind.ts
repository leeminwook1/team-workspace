import { connectDB } from "./mongodb";
import { User } from "@/models/User";
import { WorkReport } from "@/models/WorkReport";
import { periodOf } from "./docs";
import { notify } from "./notify";

// 주간 보고 미제출 알림 — 금요일 아침 한 번 (lib/dailyJobs).
//  · 이번 주 주간 보고를 아직 안 낸 사람에게 "아직 안 냈어요"
//  · 과장에게는 우리 과에서 누가 아직인지 한 줄 요약
// 주간 보고를 실제로 쓰는 과만 — 최근 5주 안에 주간 보고가 한 건이라도 올라온 과 (안 쓰는 과에 알림이 가지 않게)
const DAY = 86_400_000;

export async function weeklyReportMissing() {
  await connectDB();
  const period = periodOf("weekly");
  const teamIds = await WorkReport.distinct("teamId", { kind: "weekly", createdAt: { $gte: new Date(Date.now() - 35 * DAY) } });
  if (teamIds.length === 0) return { period, teams: [] as { teamId: string; leaders: string[]; missing: { id: string; name: string }[]; total: number }[] };
  const people: any[] = await User.find({ teamId: { $in: teamIds }, status: "active", role: { $in: ["leader", "vice_leader", "member"] } }).select("name role teamId").lean();
  const sent = new Set((await WorkReport.find({ kind: "weekly", period, userId: { $in: people.map((p) => p._id) } }).select("userId").lean()).map((r: any) => String(r.userId)));
  const by = new Map<string, { teamId: string; leaders: string[]; missing: { id: string; name: string }[]; total: number }>();
  for (const p of people) {
    const k = String(p.teamId);
    if (!by.has(k)) by.set(k, { teamId: k, leaders: [], missing: [], total: 0 });
    const t = by.get(k)!;
    t.total += 1;
    if (p.role === "leader") t.leaders.push(String(p._id));
    if (!sent.has(String(p._id))) t.missing.push({ id: String(p._id), name: p.name });
  }
  return { period, teams: Array.from(by.values()) };
}

export async function sendWeeklyReportReminders() {
  const { period, teams } = await weeklyReportMissing();
  const mon = new Date(`${period}T00:00:00Z`);
  const md = (d: Date) => `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  const range = `${md(mon)}~${md(new Date(mon.getTime() + 6 * DAY))}`;
  let n = 0;
  for (const t of teams) {
    if (t.missing.length === 0) continue;
    await notify(t.missing.map((m) => m.id), {
      type: "info", title: "📝 이번 주 주간 보고를 아직 안 냈어요",
      body: `${range} 주 보고예요. 업무 보고 → 주간에서 쓰면 돼요.`, link: "/reports",
    });
    n += t.missing.length;
    // 과장에게 — 과원 중 아직인 사람 (본인만 안 낸 경우는 위 알림으로 충분)
    const others = t.missing.filter((m) => !t.leaders.includes(m.id));
    if (others.length > 0 && t.leaders.length > 0) {
      await notify(t.leaders, {
        type: "info", title: `📝 주간 보고 — ${t.total - t.missing.length}/${t.total}명 냈어요`,
        body: `아직: ${others.slice(0, 12).map((m) => m.name).join(", ")}${others.length > 12 ? ` 외 ${others.length - 12}명` : ""}`, link: "/reports",
      });
    }
  }
  return n;
}
