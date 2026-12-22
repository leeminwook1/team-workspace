import { json, requireActiveUser } from "@/lib/api";
import { isBoardRole } from "@/lib/permissions";
import { buildBoardWeekly } from "@/lib/boardWeekly";

export const dynamic = "force-dynamic";

// GET /api/me/board-weekly — 부장단 주간 요약 미리 보기 (월요일 아침 알림과 같은 내용)
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!isBoardRole(user.role) && user.role !== "admin") return json({ error: "부장단만 볼 수 있어요." }, 403);
  const w = await buildBoardWeekly();
  return json({ title: w.title, lines: w.lines });
}
