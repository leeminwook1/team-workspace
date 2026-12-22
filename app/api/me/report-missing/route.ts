import { json, requireActiveUser } from "@/lib/api";
import { isBoardRole } from "@/lib/permissions";
import { weeklyReportMissing } from "@/lib/reportRemind";

export const dynamic = "force-dynamic";

// GET /api/me/report-missing — 이번 주 주간 보고를 아직 안 낸 사람 (금요일 아침 알림과 같은 대상)
// 부장단·관리자는 전체, 과장은 우리 과만
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const all = isBoardRole(user.role) || user.role === "admin";
  if (!all && user.role !== "leader") return json({ error: "과장·부장단만 볼 수 있어요." }, 403);
  const r = await weeklyReportMissing();
  const teams = all ? r.teams : r.teams.filter((t) => t.teamId === String(user.teamId));
  return json({ period: r.period, teams: teams.map((t) => ({ teamId: t.teamId, total: t.total, missing: t.missing.map((m) => m.name) })) });
}
