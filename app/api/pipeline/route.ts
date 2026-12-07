import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import "@/models/User";
import "@/models/Category";
import { requireActiveUser, json } from "@/lib/api";
import { canEditTaskDoc, canChangeStatusAny, visibleTeamIds } from "@/lib/permissions";
import { serializePipeline, nextStep } from "@/lib/pipeline";
import { deptIdsWith, getDepts } from "@/lib/dept";
import { pipeQuery, activePipes } from "@/lib/pipelines";

// GET /api/pipeline?team= — 촬영 진행 보드. 진행 중 전부 + 보고 끝난 것은 최근 14일분 (촬영 진행을 쓰는 과만)
// 과마다 진행이 따로라 공동 일정은 과마다 한 장씩 (부장단 '전체 과' 보기에서는 두 장)
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const scope = visibleTeamIds(user);
  const enabled = await deptIdsWith("pipeline");
  const pick = new URL(req.url).searchParams.get("team");
  let ids = scope === "all" ? enabled : enabled.filter((id) => scope.includes(id));
  if (pick) ids = ids.filter((id) => id === pick);
  if (ids.length === 0) return json({ items: [] });

  // 이 과들에서 진행이 켜진 일정 — 보고 안 끝났거나 최근 14일 안에 끝난 것 (진행별 세부 거르기는 아래에서)
  const recent = new Date(Date.now() - 14 * 86_400_000);
  const list: any[] = await Task.find({ $and: [pipeQuery(ids), { $or: [{ status: { $ne: "done" } }, { updatedAt: { $gte: recent } }] }] }) // 오래전에 끝난 일정은 건너뛴다
    .populate("assignees", "name")
    .populate("categoryId", "name color")
    .sort({ startDate: 1 })
    .limit(300)
    .lean();

  const depts = await getDepts();
  const want = new Set(ids);
  const items: any[] = [];
  for (const t of list) {
    const teamIds = (t.teamIds ?? []).map(String);
    const assigneeIds = (t.assignees ?? []).map((a: any) => String(a._id ?? a));
    const canStep = canEditTaskDoc(user, teamIds, t.createdBy ? String(t.createdBy) : null) || canChangeStatusAny(user, teamIds, assigneeIds);
    const joint = activePipes(t).length > 1;
    for (const { teamId, pipe } of activePipes(t)) {
      if (!want.has(teamId)) continue;
      // 보고 끝난 지 14일 지난 진행은 빼기 (공동 일정의 다른 과 진행 때문에 같이 올라온 것)
      if (pipe.steps?.report && new Date(pipe.steps.report) < recent) continue;
      const d = depts.find((x) => x.id === teamId);
      const keys = d?.pipelineSteps;
      const pipeline = serializePipeline(pipe, keys, { id: teamId, name: d?.name ?? "" })!;
      items.push({
        id: String(t._id),
        key: `${t._id}:${teamId}`,
        teamId,
        teamName: d?.name ?? "",
        joint, // 공동 일정 (다른 과 진행도 있음)
        title: t.title,
        startDate: t.startDate,
        endDate: t.endDate,
        allDay: t.allDay,
        location: t.location ?? "",
        category: t.categoryId ? { name: t.categoryId.name, color: t.categoryId.color } : null,
        assignees: (t.assignees ?? []).map((a: any) => ({ id: String(a._id), name: a.name })),
        pipeline,
        next: nextStep(pipeline),
        canStep,
      });
    }
  }
  return json({ items });
}
