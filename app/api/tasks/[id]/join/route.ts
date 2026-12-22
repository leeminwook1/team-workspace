import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { User } from "@/models/User";
import "@/models/Team";
import { requireActiveUser, json, limitWrites, badId } from "@/lib/api";
import { canCreateTaskInAll, canEditTask, canSeeTeams } from "@/lib/permissions";
import { boardTeamId } from "@/lib/dept";
import { logActivity } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";
import { notify } from "@/lib/notify";
import { z } from "zod";
import { titlesSimilar } from "@/lib/similarTasks";

const joinSchema = z.object({
  teamIds: z.array(z.string().min(1)).min(1, "추가할 팀을 선택하세요"),
  assignees: z.array(z.string()).optional().default([]),
  // 중복 감지에서 합류할 때 — 내가 등록하려던 제목·시간 (다른 과 일정은 이게 비슷하고 겹칠 때만 합류 가능)
  match: z.object({ title: z.string().max(200), from: z.string(), to: z.string() }).optional(),
});

// POST /api/tasks/:id/join — 기존 일정에 팀 참여 (중복 등록 대신 팀·담당자만 추가)
// 권한: 실제로 "추가하는 팀"에 대해 일정을 새로 만들 수 있는 사람이면 참여 가능.
// 담당자는 "관여된 팀(기존+추가)의 실제 소속 활성 사용자"만 허용 — 임의 사용자 주입·알림 스팸 차단.
export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const limited = await limitWrites(`join:${user.id}`, 30, 60_000);
  if (limited) return limited;

  const body = await req.json().catch(() => null);
  const parsed = joinSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);
  const d = parsed.data;

  await connectDB();
  const task: any = await Task.findById(params.id).lean(); // findById=findOne → deletedAt 소프트삭제 자동 제외
  if (!task) return json({ error: "일정을 찾을 수 없습니다." }, 404);

  const existingTeams: string[] = (task.teamIds ?? []).map(String);
  // 볼 수 없는 다른 과 일정 — 중복 감지로 찾은 경우(내가 등록하려던 일정과 제목이 비슷하고 시간이 겹칠 때)만 합류.
  // id만 알면 아무 일정에 우리 과를 붙여 열람·수정하던 구멍은 계속 막는다
  const outsider = !canSeeTeams(user, existingTeams);
  if (outsider) {
    // 합류하면 그 일정의 내용을 보고 고칠 수 있게 된다 — 부장단 일정·부장단/과장만 보는 일정·제안 일정은 밖에서 합류 불가,
    // 다른 과 일정에 우리 과를 붙이는 것은 과장·부과장·부장단만 (과원은 '연결해서 등록'으로 우리 과 일정을 따로 만든다) (보안 점검 2026-12-22)
    const board = await boardTeamId();
    if (task.audience || task.allDepts || task.certainty === "proposed" || (board && existingTeams.includes(String(board)))) return json({ error: "일정을 찾을 수 없습니다." }, 404);
    if (!d.teamIds.every((id) => canEditTask(user, id))) return json({ error: "다른 과 일정에 우리 과를 더하는 것은 과장·부과장만 할 수 있어요. 등록 화면의 '연결해서 등록'을 써 주세요." }, 403);
    const m = d.match;
    const from = m ? new Date(m.from) : null, to = m ? new Date(m.to) : null;
    const overlaps = !!from && !!to && !isNaN(from.getTime()) && !isNaN(to.getTime()) && new Date(task.startDate) < to && new Date(task.endDate) > from;
    if (!m || !overlaps || !titlesSimilar(m.title, task.title)) return json({ error: "일정을 찾을 수 없습니다." }, 404);
  }
  const existingTeamSet = new Set(existingTeams);
  const newTeams = d.teamIds.filter((id) => !existingTeamSet.has(id));
  // 추가하는 팀에 대해서만 등록 권한 검증 (이미 있는 팀은 통과 목적이 아님)
  if (newTeams.length > 0 && !canCreateTaskInAll(user, newTeams)) {
    return json({ error: "그 팀으로 일정에 참여할 권한이 없어요." }, 403);
  }

  // 담당자 후보 = 관여된 팀(기존+추가)의 활성 사용자만 (임의 userId·타 팀 사용자 주입 방지)
  const existingAssignees = new Set((task.assignees ?? []).map(String));
  const wantAssignees = d.assignees.filter((id) => !existingAssignees.has(id));
  let newAssignees: string[] = [];
  if (wantAssignees.length > 0) {
    // 밖에서 합류하는 사람은 자기가 더하는 과 사람만 담당자로 (남의 과 사람을 끼워 넣지 못하게)
    const allTeams = outsider ? newTeams : Array.from(new Set(existingTeams.concat(newTeams)));
    const valid: any[] = await User.find({
      _id: { $in: wantAssignees }, status: "active", teamId: { $in: allTeams },
    }).select("_id").lean();
    const validSet = new Set(valid.map((u) => String(u._id)));
    newAssignees = wantAssignees.filter((id) => validSet.has(id));
  }

  if (newTeams.length === 0 && newAssignees.length === 0) {
    return json({ error: "이미 이 일정에 참여 중이에요." }, 400);
  }

  // 원자 추가 — 동시 참여 시 lost update 방지 ($addToSet, 소프트삭제 재검사)
  const upd: any = {};
  if (newTeams.length > 0) upd.teamIds = { $each: newTeams };
  if (newAssignees.length > 0) upd.assignees = { $each: newAssignees };
  const r = await Task.updateOne({ _id: params.id, deletedAt: null }, { $addToSet: upd });
  if (r.matchedCount === 0) return json({ error: "일정을 찾을 수 없습니다." }, 404);

  await logActivity({ actorId: user.id, actorName: user.name, action: "update", targetTitle: `${task.title} (팀 참여)` });
  await touchChanged("task");

  // 일정 등록자 + 새 담당자에게 알림 (본인 제외)
  const targets = new Set<string>(newAssignees);
  if (task.createdBy) targets.add(String(task.createdBy));
  targets.delete(user.id);
  if (targets.size > 0) {
    await notify(Array.from(targets), {
      type: "task_assigned",
      title: "일정에 팀이 참여했어요",
      body: task.title,
      link: `/calendar?task=${task._id}`,
    });
  }

  return json({ id: String(task._id), addedTeams: newTeams.length, addedAssignees: newAssignees.length });
}
