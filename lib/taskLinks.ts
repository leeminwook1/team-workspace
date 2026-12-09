import { Types } from "mongoose";
import { Task } from "@/models/Task";
import "@/models/Team";
import { titlesSimilar } from "@/lib/similarTasks";
import { visibleTeamIds, type SessionUser } from "@/lib/permissions";
import { notify } from "@/lib/notify";

// 연결된 같은 일정 — 과마다 따로 등록한 같은 행사·촬영을 linkGroup으로 묶는다.
// (한 일정에 여러 과를 넣는 '공동 일정'과 달리, 카테고리·담당자·포지션·장비·촬영 진행은 과마다 따로)

export type TaskLink = { id: string; title: string; teams: { id: string; name: string; color: string }[]; canOpen: boolean };

/** 이 일정들과 연결된 다른 과 일정 — taskId → 연결 목록 (자기 자신 제외). 볼 수 없는 과 일정은 제목 없이 과 이름만 */
export async function linksFor(tasks: { _id: any; linkGroup?: any }[], user: SessionUser): Promise<Map<string, TaskLink[]>> {
  const groups = Array.from(new Set(tasks.map((t) => (t.linkGroup ? String(t.linkGroup) : "")).filter(Boolean)));
  const out = new Map<string, TaskLink[]>();
  if (groups.length === 0) return out;
  const members: any[] = await Task.find({ linkGroup: { $in: groups.map((g) => new Types.ObjectId(g)) } })
    .populate("teamIds", "name color").select("title teamIds linkGroup startDate").sort({ startDate: 1 }).lean();
  const scope = visibleTeamIds(user);
  const byGroup = new Map<string, any[]>();
  for (const m of members) byGroup.set(String(m.linkGroup), [...(byGroup.get(String(m.linkGroup)) ?? []), m]);
  for (const t of tasks) {
    if (!t.linkGroup) continue;
    const others = (byGroup.get(String(t.linkGroup)) ?? []).filter((m) => String(m._id) !== String(t._id));
    if (others.length === 0) continue;
    out.set(String(t._id), others.map((m) => {
      const teams = (m.teamIds ?? []).filter(Boolean).map((tm: any) => ({ id: String(tm._id ?? tm), name: tm.name ?? "", color: tm.color ?? "#8b95a1" }));
      const canOpen = scope === "all" || teams.some((tm: any) => scope.includes(tm.id));
      return { id: String(m._id), title: canOpen ? m.title : "", teams, canOpen };
    }));
  }
  return out;
}

/**
 * 연결해서 등록 — 내가 등록하려는 일정이 그 일정과 정말 같은 일정인지(제목이 비슷하고 시간이 겹치는지) 확인하고 묶음 id를 돌려준다.
 * id만 알면 아무 일정에나 연결해 다른 과 일정 정보를 엿보는 것을 막는다.
 */
export async function resolveLink(linkTo: string, mine: { title: string; start: Date; end: Date; teamId: string }): Promise<{ group: Types.ObjectId; target: any } | { error: string }> {
  const target: any = await Task.findById(linkTo).select("title startDate endDate teamIds linkGroup createdBy").lean();
  if (!target) return { error: "연결할 일정을 찾을 수 없어요." };
  if ((target.teamIds ?? []).some((t: any) => String(t) === mine.teamId)) return { error: "이미 우리 과 일정이에요. 그 일정을 열어 고치세요." };
  const overlaps = new Date(target.startDate) <= mine.end && new Date(target.endDate) >= mine.start;
  if (!overlaps || !titlesSimilar(mine.title, target.title)) return { error: "제목이나 시간이 달라 같은 일정으로 연결할 수 없어요." };
  const group = target.linkGroup ? new Types.ObjectId(String(target.linkGroup)) : new Types.ObjectId(String(target._id));
  if (!target.linkGroup) await Task.updateOne({ _id: target._id }, { $set: { linkGroup: group } });
  return { group, target };
}

/** 연결됐다고 상대 일정 등록자에게 알림 */
export async function notifyLinked(target: any, newTaskTitle: string, teamName: string, byUserId: string) {
  if (!target?.createdBy || String(target.createdBy) === byUserId) return;
  await notify([String(target.createdBy)], {
    type: "task_assigned",
    title: `🔗 ${teamName}도 같은 일정을 등록했어요`,
    body: newTaskTitle,
    link: `/calendar?task=${target._id}`,
  });
}
