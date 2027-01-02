import { Types } from "mongoose";
import { Task } from "@/models/Task";
import { Category } from "@/models/Category";
import { User } from "@/models/User";
import { isDeptLead, type SessionUser } from "./permissions";
import { deptHas, getDeptById } from "./dept";
import { isShootCategory, defaultReportDue } from "./pipeline";
import { notify } from "./notify";
import { notifyTeamNewTasks } from "./assignNotice";

// 우리 과 일정으로 가져오기 — 부장단이 올린 🏢 전체 과·여러 과 일정(allDepts)을 그 과가
// 자기 과 일정으로 하나 만들어 같은 일정으로 연결(linkGroup)한다. 어느 과든 (음향과가 방송 볼 때 등)
//  · 우리 과 일정: 담당자는 과에서 배치·장비 예약·분류도 과에서 — 부장단 일정은 그대로 두고 우리 과 것만 고친다
//  · 촬영 진행을 쓰는 과(사진과·영상과…)는 촬영 분류·촬영 진행을 켜서 — 촬영 목록·통계·진행이 그대로 동작
//  · 가져온 과 달력에서는 부장단 일정을 숨기고 우리 과 일정 하나만 (lib: hiddenAllDeptsFor)
//  · 부장단 일정에 참석 확인이 켜져 있으면 가져온 일정 상세에서 응답 (parentOf)

const oid = (v: any) => new Types.ObjectId(String(v));

/** 이 사용자가 이 전체 과 일정을 가져올 수 있는 과 (없으면 null) — 일정에 들어 있는 과의 과장·부과장 */
export async function adoptTeamFor(user: SessionUser, task: any): Promise<string | null> {
  if (!task?.allDepts || !isDeptLead(user.role) || !user.teamId) return null;
  if (!(task.teamIds ?? []).some((t: any) => String(t._id ?? t) === user.teamId)) return null;
  return user.teamId;
}

/** 이 묶음에서 이 과가 이미 가져온 일정 id */
export async function adoptedCopy(linkGroup: any, teamId: string): Promise<string | null> {
  if (!linkGroup) return null;
  const c: any = await Task.findOne({ linkGroup: oid(linkGroup), allDepts: { $ne: true }, "teamIds.0": oid(teamId) }).select("_id").lean();
  return c ? String(c._id) : null;
}

/** 가져오기 — 새 일정 id. 이미 가져왔으면 그 일정 id */
export async function adoptTask(user: SessionUser, source: any): Promise<{ id: string; created: boolean } | { error: string; status: number }> {
  const teamId = await adoptTeamFor(user, source);
  if (!teamId) return { error: "이 일정에 들어 있는 과의 과장·부과장만 가져올 수 있어요.", status: 403 };
  let group = source.linkGroup;
  if (!group) {
    group = new Types.ObjectId(String(source._id));
    await Task.updateOne({ _id: source._id }, { $set: { linkGroup: group } });
  }
  const exist = await adoptedCopy(group, teamId);
  if (exist) return { id: exist, created: false };
  // 촬영 과 — 우리 과 촬영 분류(과 전용 먼저, 없으면 공통) + 촬영 진행. 다른 과는 부장단 일정의 분류를 그대로 (과에서 바꿈)
  const shootDept = await deptHas(teamId, "pipeline");
  let cat: any = null;
  if (shootDept) {
    const cats: any[] = await Category.find({ isActive: true, teamId: { $in: [oid(teamId), null] } }).select("name isShoot teamId").sort({ createdAt: 1 }).lean();
    const shoot = cats.filter((c) => isShootCategory(c.name, c.isShoot));
    cat = shoot.find((c) => String(c.teamId) === teamId) ?? shoot[0] ?? null;
  } else if (source.categoryId) {
    const c: any = await Category.findById(source.categoryId).select("teamId isActive").lean();
    if (c?.isActive && (!c.teamId || String(c.teamId) === teamId)) cat = c; // 공통 분류·우리 과 분류만
  }
  const t = await Task.create({
    title: source.title, description: source.description ?? "", location: source.location ?? "",
    startDate: source.startDate, endDate: source.endDate, allDay: source.allDay,
    teamIds: [teamId], categoryId: cat?._id ?? null, assignees: [], createdBy: user.id,
    certainty: source.certainty ?? "confirmed", priority: source.priority ?? "normal",
    ...(shootDept ? { pipeline: { on: true, reportDue: defaultReportDue(new Date(source.endDate)) } } : {}),
    ...(shootDept && source.shoot ? { shoot: source.shoot } : {}), // 부장단이 적어 둔 주최·설명
    linkGroup: group,
  });
  // 과원 알림 — 전체 과 일정은 과장·부과장만 받았으니, 우리 과로 가져온 지금 과원에게 (가져온 사람 제외)
  const dept = await getDeptById(teamId);
  await notifyTeamNewTasks([t.toObject()], user, {
    byLine: `📥 ${user.name ?? "과장"} 님이 ${dept?.name ?? "우리 과"} 일정으로 가져왔어요 · 부장단이 올린 일정`,
  });
  return { id: String(t._id), created: true };
}

/** 과원 달력 — 우리 과가 가져온 전체 과 일정은 숨긴다 (우리 과 일정 하나만 보이게). 숨길 일정 id */
export async function hiddenAllDeptsFor(tasks: any[], teamId: string | null | undefined): Promise<Set<string>> {
  const out = new Set<string>();
  if (!teamId) return out;
  const groups = tasks.filter((t) => t.allDepts && t.linkGroup).map((t) => String(t.linkGroup));
  if (groups.length === 0) return out;
  const copies: any[] = await Task.find({ linkGroup: { $in: groups.map(oid) }, allDepts: { $ne: true }, "teamIds.0": oid(teamId) }).select("linkGroup").lean();
  const adopted = new Set(copies.map((c) => String(c.linkGroup)));
  for (const t of tasks) if (t.allDepts && t.linkGroup && adopted.has(String(t.linkGroup))) out.add(String(t._id));
  return out;
}

/** 가져온 일정 → 원래 부장단 일정 (참석 확인·날짜 맞추기용). 없으면 null */
export async function parentOf(task: any): Promise<any | null> {
  if (!task?.linkGroup || task.allDepts) return null;
  return Task.findOne({ linkGroup: oid(task.linkGroup), allDepts: true }).select("title startDate endDate allDay location rsvp.on rsvp.split rsvp.askedTeams rsvp.closedTeams").lean();
}

/** 부장단 일정의 날짜·시간·장소가 바뀌면 가져온 과에 알림 (가져온 일정 상세에서 [부장단 일정에 맞추기]) */
export async function notifyAdoptersOfChange(source: any, byUserId: string, what: string) {
  if (!source?.linkGroup) return;
  const copies: any[] = await Task.find({ linkGroup: oid(source.linkGroup), allDepts: { $ne: true } }).select("teamIds assignees").lean();
  for (const c of copies) {
    const team = String(c.teamIds?.[0] ?? "");
    const leads: any[] = await User.find({ teamId: team, status: "active", role: { $in: ["leader", "vice_leader"] } }).select("_id").lean();
    const to = Array.from(new Set([...leads.map((u) => String(u._id)), ...(c.assignees ?? []).map(String)])).filter((u) => u !== byUserId);
    const dept = await getDeptById(team);
    await notify(to, {
      type: "task_updated",
      title: `🔁 부장단 일정이 바뀌었어요 — ${source.title}`,
      body: `${what}\n${dept?.name ?? "우리 과"} 일정을 열어 [부장단 일정에 맞추기]로 맞출 수 있어요.`,
      link: `/calendar?task=${c._id}`,
    });
  }
}
