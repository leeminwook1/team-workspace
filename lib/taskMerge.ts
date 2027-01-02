import { Types } from "mongoose";
import { Task } from "@/models/Task";
import { Reservation } from "@/models/Reservation";
import { Comment } from "@/models/Comment";
import { Minutes } from "@/models/Minutes";
import { Deck } from "@/models/Deck";
import { DatePoll } from "@/models/DatePoll";
import { Directive } from "@/models/Directive";
import { ShootPlan } from "@/models/ShootPlan";
import { CollabRequest } from "@/models/CollabRequest";
import { Contest } from "@/models/Contest";
import { Exhibition } from "@/models/Exhibition";
import { canDeleteTaskDoc, canEditTaskDoc, canViewAllTeams, type SessionUser } from "./permissions";
import { boardTeamId } from "./dept";
import { isConfirmed } from "./certainty";
import { isOver, spanText, watchersOf } from "./changeNotice";
import { notify } from "./notify";
import { refreshRsvpMessages } from "./rsvp";

// 일정 하나로 합치기 — 같은 일정이 두 번 올라왔을 때
//  merge: 남길 일정에 담당자·과·내용·댓글·회의록·장비·참석 응답을 모두 옮기고, 합쳐진 일정은 휴지통으로 (30일)
//  link : 부장단의 🏢 전체 과 일정 + 과 일정 — 합치면 과장이 자기 과 담당자·장비를 못 고치게 되므로, 지우지 않고
//         같은 일정으로 연결한다 (부장단 달력엔 하나로, 과 달력엔 과 일정만 — [우리 과 일정으로 가져오기]와 같은 모양)

const S = (x: any) => String(x?._id ?? x ?? "");
const ids = (a: any[] | undefined) => (a ?? []).map(S);
const union = (a: any[] | undefined, b: any[] | undefined) => Array.from(new Set([...ids(a), ...ids(b)])).map((x) => new Types.ObjectId(x));
const editable = (u: SessionUser, t: any) => canEditTaskDoc(u, ids(t.teamIds), t.createdBy ? S(t.createdBy) : null, !!t.allDepts);
const asked = (t: any) => !!(t.rsvp?.on || t.rsvp?.responses?.length || t.audience);

export type MergeMode = "merge" | "link";
/** 둘을 합칠 수 있나 — 남길 것(keep)·합쳐질 것(gone)과 방식. 안 되면 error */
export async function mergePlan(user: SessionUser, keep: any, gone: any): Promise<{ mode: MergeMode } | { error: string; status: number }> {
  const no = (error: string, status = 400) => ({ error, status });
  if (S(keep._id) === S(gone._id)) return no("같은 일정이에요.");
  if (!editable(user, keep) || !editable(user, gone)) return no("두 일정을 모두 고칠 수 있는 사람만 합칠 수 있어요.", 403);
  if (keep.recurrenceId || gone.recurrenceId) return no("반복 일정은 합칠 수 없어요.");
  if ((keep.audience || "") !== (gone.audience || "")) return no("부장단·과장만 보는 일정은 다른 일정과 합칠 수 없어요. 과원에게 보이게 돼요.");
  if ((keep.certainty === "proposed") !== (gone.certainty === "proposed")) return no("제안 일정은 먼저 확정한 뒤에 합쳐 주세요.");
  if (keep.linkGroup && S(keep.linkGroup) === S(gone.linkGroup)) return no("이미 같은 일정으로 연결돼 있어요.");
  if (gone.allDepts && !keep.allDepts) return no("전체 과 일정 쪽을 남겨 주세요.");
  if (keep.allDepts && !gone.allDepts && ids(gone.teamIds)[0] !== (await boardTeamId())) {
    if (keep.linkGroup && await Task.exists({ linkGroup: keep.linkGroup, allDepts: { $ne: true }, "teamIds.0": new Types.ObjectId(ids(gone.teamIds)[0]), deletedAt: null }))
      return no("그 과가 이미 이 일정을 가져갔어요. 가져간 과 일정과 합쳐 주세요.");
    return { mode: "link" };
  }
  if (!canViewAllTeams(user) && !canDeleteTaskDoc(user, ids(gone.teamIds), gone.createdBy ? S(gone.createdBy) : null, !!gone.allDepts)) return no("합쳐져 없어질 일정을 지울 수 있는 사람만 합칠 수 있어요. 남길 일정을 바꿔 보세요.", 403);
  if (asked(keep) && asked(gone) && ((keep.rsvp?.kind ?? "meeting") !== (gone.rsvp?.kind ?? "meeting") || !!keep.rsvp?.split !== !!gone.rsvp?.split))
    return no("두 일정이 참석을 묻는 방식이 달라 합칠 수 없어요.");
  // 글이 잘려 사라지지 않게 — 일정 글 한도(2,000자)를 넘으면 합치지 않는다 (lib/validations.ts)
  const f = mergedFields(keep, gone);
  if (f.description.length > 2000 || f.agenda.length > 2000) return no("두 일정의 상세 내용(안건)을 합치면 2,000자가 넘어요. 한쪽을 줄인 뒤 합쳐 주세요.");
  return { mode: "merge" };
}

/** 참석 확인 합치기 — 둘 다 답했으면 나중에 한 답 */
function joinRsvp(a: any, b: any) {
  const last = new Map<string, any>();
  for (const r of [...(b.responses ?? []), ...(a.responses ?? [])]) { const k = S(r.userId), had = last.get(k); if (!had || +new Date(r.at ?? 0) >= +new Date(had.at ?? 0)) last.set(k, r); }
  const open = (r: any, x: string) => ids(r.askedTeams).includes(x) && !ids(r.closedTeams).includes(x);
  return {
    ...a, on: !!(a.on || b.on), deadline: a.deadline ?? b.deadline ?? null, remindedAt: a.remindedAt ?? b.remindedAt ?? null,
    targets: union(a.targets, b.targets), responses: Array.from(last.values()),
    askedTeams: union(a.askedTeams, b.askedTeams), closedTeams: union(a.closedTeams, b.closedTeams).filter((x) => !open(a, String(x)) && !open(b, String(x))),
    ...(a.teamOf || b.teamOf ? { teamOf: { ...(b.teamOf ?? {}), ...(a.teamOf ?? {}) } } : {}),
    tgMessages: [...(a.tgMessages ?? []), ...(b.tgMessages ?? [])], groupMessages: [...(a.groupMessages ?? []), ...(b.groupMessages ?? [])],
  };
}
const fillPipe = (a: any, b: any) => {
  const steps = { ...(a.steps ?? {}) }, stepBy = { ...(a.stepBy ?? {}) };
  for (const k of Object.keys(b.steps ?? {})) if (!steps[k] && b.steps[k]) { steps[k] = b.steps[k]; stepBy[k] = b.stepBy?.[k] ?? null; }
  return { ...a, on: !!(a.on || b.on), steps, stepBy, reportDue: a.reportDue ?? b.reportDue ?? null, selectDue: a.selectDue ?? b.selectDue ?? null };
};
const addText = (a: string, b: string, from: string) => {
  const x = (a ?? "").trim(), y = (b ?? "").trim();
  return !y || x.includes(y) ? x : !x ? y : `${x}\n\n— 「${from}」에서 합침 —\n${y}`;
};

/** 남길 일정에 적을 값 */
export function mergedFields(a: any, b: any) {
  const set: any = {
    teamIds: union(a.teamIds, b.teamIds), assignees: union(a.assignees, b.assignees),
    description: addText(a.description, b.description, b.title), agenda: addText(a.agenda, b.agenda, b.title),
    location: a.location || b.location || "", categoryId: a.categoryId ?? b.categoryId ?? null, tags: Array.from(new Set([...(a.tags ?? []), ...(b.tags ?? [])])),
  };
  const rank = ["low", "normal", "high", "urgent"];
  if (rank.indexOf(b.priority) > rank.indexOf(a.priority)) set.priority = b.priority;
  if (b.program?.length) { const had = new Set((a.program ?? []).map((p: any) => `${p.time}|${p.title}`)); set.program = [...(a.program ?? []), ...b.program.filter((p: any) => !had.has(`${p.time}|${p.title}`))]; }
  if (b.shoot) { const x = a.shoot ?? {}, y = b.shoot; set.shoot = { host: x.host || y.host || "", summary: x.summary || y.summary || "", format: x.format || y.format || "", editor: x.editor || y.editor || "", hidden: !!(x.hidden || y.hidden) }; }
  if (!a.work?.length && b.work?.length) set.work = b.work;
  if (!a.origin?.kind && b.origin?.kind) set.origin = b.origin;
  if (asked(b)) set.rsvp = asked(a) ? joinRsvp(a.rsvp, b.rsvp) : b.rsvp;
  // 촬영 진행 — 과마다 하나씩. 같은 과 것은 빈 단계만 채운다
  const main = ids(a.teamIds)[0], pipes = new Map<string, any>((a.teamPipes ?? []).map((p: any) => [S(p.teamId), p]));
  let first = a.pipeline;
  const theirs = [...(b.pipeline?.on ? [{ ...b.pipeline, teamId: ids(b.teamIds)[0] }] : []), ...(b.teamPipes ?? [])];
  for (const p of theirs) {
    const id = S(p.teamId);
    if (id === main) { const { teamId: _t, ...rest } = p; first = first?.on ? fillPipe(first, rest) : rest; }
    else pipes.set(id, pipes.has(id) ? fillPipe(pipes.get(id), p) : { ...p, teamId: new Types.ObjectId(id) });
  }
  if (theirs.length) { set.pipeline = first; set.teamPipes = Array.from(pipes.values()); }
  return set;
}

/** 일정에 딸린 것을 모두 옮긴다 */
async function moveAll(from: any, to: any) {
  const f = { taskId: from }, t = { $set: { taskId: to } };
  // 장비 — 같은 장비를 남길 일정에서도 잡아 뒀으면 합쳐진 쪽 예약은 취소
  const held = (await Reservation.find({ relatedTaskId: to, status: { $in: ["booked", "pending"] } }).select("resourceId").lean() as any[]).map((r) => r.resourceId);
  await Reservation.updateMany({ relatedTaskId: from, status: { $in: ["booked", "pending"] }, resourceId: { $in: held } }, { $set: { status: "cancelled" } });
  await Reservation.updateMany({ relatedTaskId: from }, { $set: { relatedTaskId: to } });
  for (const m of await Minutes.find({ taskId: from }).select("openKey").lean() as any[]) {
    const key = typeof m.openKey === "string" ? m.openKey.replace(String(from), String(to)) : "";
    const free = key && !(await Minutes.exists({ openKey: key }));
    await Minutes.updateOne({ _id: m._id }, free ? { $set: { taskId: to, openKey: key } } : { $set: { taskId: to }, $unset: { openKey: 1 } });
  }
  await Promise.all([
    Comment.updateMany(f, t), Deck.updateMany(f, t), DatePoll.updateMany(f, t), ShootPlan.updateMany(f, t), CollabRequest.updateMany(f, t),
    Directive.updateMany({ convertedTaskId: from }, { $set: { convertedTaskId: to } }),
    Directive.updateMany({ "assignments.taskId": from }, { $set: { "assignments.$[x].taskId": to } }, { arrayFilters: [{ "x.taskId": from }] }),
    Contest.updateMany({ "entries.taskId": from }, { $set: { "entries.$[x].taskId": to } }, { arrayFilters: [{ "x.taskId": from }] }),
    Exhibition.updateMany({ "outings.taskId": from }, { $set: { "outings.$[x].taskId": to } }, { arrayFilters: [{ "x.taskId": from }] }),
  ]);
}

/** 합치기 (mergePlan을 통과한 것만) — keep·gone은 lean 문서 */
export async function mergeTasks(user: SessionUser, keep: any, gone: any, mode: MergeMode): Promise<{ ok: true } | { error: string; status: number }> {
  const group = keep.linkGroup ?? gone.linkGroup ?? (mode === "link" ? keep._id : null);
  const people = async (t: any) => { const w = await watchersOf(t); return [...w.assignees, ...w.others]; };
  if (mode === "link") {
    await Task.updateMany({ _id: { $in: [keep._id, gone._id] } }, { $set: { linkGroup: group } });
    if (gone.linkGroup) await Task.updateMany({ linkGroup: gone.linkGroup }, { $set: { linkGroup: group } });
    if (isConfirmed(gone) && !isOver(gone)) await notify((await people(gone)).filter((u) => u !== user.id), {
      type: "change", title: "부장단 일정과 연결됐어요", link: `/calendar?task=${gone._id}`,
      body: `${gone.title}\n🔗 부장단 일정 「${keep.title}」과 같은 일정이에요. 담당자·장비는 지금처럼 우리 과 일정에서 정해요.\n👤 ${user.name ?? ""} 님`,
    });
    return { ok: true };
  }
  const tell = Array.from(new Set([...await people(gone), ...await people(keep)])).filter((u) => u !== user.id);
  // 먼저 합쳐질 쪽을 차지한다 — 둘이 동시에 눌러도 한 번만
  const took = await Task.updateOne({ _id: gone._id, deletedAt: null }, { $set: { deletedAt: new Date(), mergedInto: keep._id, mergedBy: new Types.ObjectId(user.id) } });
  if (!took.modifiedCount) return { error: "그 사이 다른 사람이 정리한 일정이에요.", status: 409 };
  const r = await Task.updateOne({ _id: keep._id, deletedAt: null, updatedAt: keep.updatedAt }, { $set: { ...mergedFields(keep, gone), ...(group ? { linkGroup: group } : {}) } }).catch((e) => { console.error("[merge]", e); return null; });
  if (!r?.modifiedCount) {
    await Task.updateOne({ _id: gone._id }, { $set: { deletedAt: null }, $unset: { mergedInto: 1, mergedBy: 1 } });
    return { error: "그 사이 일정이 바뀌었어요. 다시 열어서 합쳐 주세요.", status: 409 };
  }
  await moveAll(gone._id, keep._id);
  if (keep.linkGroup && gone.linkGroup) await Task.updateMany({ linkGroup: gone.linkGroup }, { $set: { linkGroup: keep.linkGroup } });
  if (asked(gone) || asked(keep)) await refreshRsvpMessages(String(keep._id)).catch(() => null); // 보낸 참석 버튼이 남긴 일정을 가리키게
  if (isConfirmed(keep) && !(isOver(keep) && isOver(gone))) await notify(tell, {
    type: "change", title: "같은 일정 두 개를 하나로 합쳤어요", link: `/calendar?task=${keep._id}`,
    body: `${keep.title}\n🕑 ${spanText(keep)}${keep.location || gone.location ? `\n📍 ${keep.location || gone.location}` : ""}\n🔗 「${gone.title}」(${spanText(gone)})은 이 일정으로 합쳐졌어요\n👤 ${user.name ?? ""} 님`,
  });
  return { ok: true };
}
