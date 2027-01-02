import { connectDB } from "@/lib/mongodb";
import { json, requireActiveUser } from "@/lib/api";
import { linkableTasks } from "@/lib/decks";

export const dynamic = "force-dynamic";

// GET ?team=&task=&scope= — 자료를 붙일 수 있는 모임 일정 (자기 과, 관리자는 고른 과). task로 온 일정은 모임이 아니어도 넣는다
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const q = new URL(req.url).searchParams, id = /^[0-9a-f]{24}$/i;
  const team = user.role === "admin" ? q.get("team") ?? "" : String(user.teamId ?? ""), task = q.get("task") ?? "", scope = q.get("scope");
  if (!id.test(team)) return json({ tasks: [] });
  return json({ tasks: await linkableTasks(team, user, scope === "heads" || scope === "leads" ? scope : "team", id.test(task) ? task : "") });
}
