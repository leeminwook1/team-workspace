import { Types } from "mongoose";
import { Directive } from "@/models/Directive";
import { Event } from "@/models/Event";
import { User } from "@/models/User";
import { milestoneDate } from "./eventTemplates";
import { boardTeamId } from "./dept";
import { notifyDirectiveAssignees } from "./directiveDone";
import { touchChanged } from "./changes";
import type { SessionUser } from "./permissions";

// 마일스톤 담당자 ↔ TODO — 행사 마일스톤에 담당자를 정하면 그 사람의 TODO로 들어간다.
//  · 담당자는 여러 명일 수 있다 — TODO 하나에 받는 사람이 여럿, 모두 끝내면 마일스톤 ✓
//  · 담당자 지정 → TODO 하나 생김(마감 = 마일스톤 날짜). 담당자를 바꾸면 TODO도 새 사람에게, 빼거나 마일스톤을 지우면 TODO도 지움(끝난 것은 남김)
//  · 마일스톤 이름·날짜를 바꾸면 TODO 제목·마감도 같이
//  · 완료는 양쪽이 같이 움직인다 — 마일스톤 ✓ → TODO 완료 / TODO 완료 → 마일스톤 ✓ (milestoneFromDirective)
//  · 내가 나를 담당자로 = 직접 할 일(self), 남을 지정 = 맡긴 일(완료하면 확인 대기 없이 바로 마일스톤 ✓)

const KST = 9 * 3600_000;
const todoTitle = (ev: any, m: any) => `◆ ${m.title} — ${ev.title}`.slice(0, 200);
/** TODO 마감은 날짜만 (UTC 자정) — 마일스톤 날짜의 한국 날짜로 */
function dueOf(ev: any, m: any): Date | null {
  const d = milestoneDate(m, ev.eventDate);
  if (!d) return null;
  const k = new Date(d.getTime() + KST);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()));
}

/** 행사 저장 뒤 — 마일스톤 담당자에 맞춰 TODO 만들기·고치기·지우기. removed = 이번 저장으로 사라진 마일스톤의 TODO id들.
 *  opts — only: 이 마일스톤만 맞춘다, quiet: 알림을 보내지 않는다 (인수인계는 한 통으로 따로 알린다)
 *  ev는 mongoose 문서 (directiveId를 적어 넣고 필요하면 다시 저장한다) */
export async function syncMilestoneTodos(ev: any, user: SessionUser, removed: string[] = [], opts: { only?: string[]; quiet?: boolean } = {}) {
  let dirty = false, touched = false;
  // 지워진 마일스톤의 TODO — 아직 안 끝난 것만 지운다
  if (removed.length) {
    const r = await Directive.deleteMany({ _id: { $in: removed }, status: { $ne: "done" } });
    await Directive.updateMany({ _id: { $in: removed } }, { $unset: { milestone: 1 } });
    if (r.deletedCount) touched = true;
  }
  const ms: any[] = (ev.milestones ?? []).filter((m: any) => !opts.only || opts.only.includes(String(m._id)));
  const idsOf = (m: any): string[] => Array.from(new Set<string>(((m.assigneeIds ?? []).length ? m.assigneeIds : m.assigneeId ? [m.assigneeId] : []).map((x: any) => String(x))));
  const need = ms.filter((m) => idsOf(m).length || m.directiveId);
  if (need.length === 0) { if (touched) await touchChanged("directive"); return; }
  const dirs: any[] = await Directive.find({ _id: { $in: need.map((m) => m.directiveId).filter(Boolean) } });
  const byId = new Map(dirs.map((d) => [String(d._id), d]));
  const people: any[] = await User.find({ _id: { $in: need.flatMap(idsOf) } }).select("teamId").lean();
  const teamOf = new Map(people.map((p) => [String(p._id), p.teamId ? String(p.teamId) : ""]));
  const board = await boardTeamId();

  for (const m of ms) {
    const want = idsOf(m);
    const dir = m.directiveId ? byId.get(String(m.directiveId)) : null;
    if (want.length === 0) {
      // 담당자를 모두 뺐다 — TODO도 뺀다 (끝난 것은 기록으로 남기고 연결만 끊음)
      if (m.directiveId) {
        if (dir && dir.status !== "done") await Directive.deleteOne({ _id: dir._id });
        else if (dir) await Directive.updateOne({ _id: dir._id }, { $unset: { milestone: 1 } });
        m.directiveId = null; dirty = true; touched = true;
      }
      continue;
    }
    const teamId = m.teamId ? String(m.teamId) : teamOf.get(want[0]) || (board ? String(board) : "") || String(ev.teamIds?.[0] ?? "");
    if (!teamId) continue;
    const title = todoTitle(ev, m), due = dueOf(ev, m), self = want.length === 1 && want[0] === user.id;
    const now = new Date();
    const mk = (u: string) => ({ userId: u, note: "", done: !!m.done, doneAt: m.done ? now : null, ...(u === user.id ? { readAt: now } : {}) });
    // 직접 할 일 ↔ 맡긴 일이 바뀌면(나 혼자 ↔ 다른 사람 포함) 새로 만든다 — 보이는 범위가 달라서
    if (!dir || (dir.kind === "self") !== self) {
      if (dir) await Directive.deleteOne({ _id: dir._id });
      const created = await Directive.create({
        title, body: `프로젝트 「${ev.title}」 마일스톤이에요. ${want.length > 1 ? "담당자가 모두 끝내면" : "끝내면"} 프로젝트 화면의 마일스톤도 완료로 바뀌어요.`,
        teamId, createdBy: user.id, dueDate: due, kind: self ? "self" : "delegate",
        status: m.done ? "done" : "todo", doneAt: m.done ? now : null,
        assignments: want.map(mk),
        milestone: { eventId: ev._id, msId: m._id },
      });
      m.directiveId = created._id; dirty = true; touched = true;
      const tell = want.filter((u) => u !== user.id);
      if (!m.done && tell.length && !opts.quiet) await notifyDirectiveAssignees(user, created, tell.map((u) => ({ userId: u, note: "" })), `프로젝트 「${ev.title}」 마일스톤`);
      continue;
    }
    // 있던 TODO — 담당자·제목·마감·완료를 마일스톤에 맞춘다
    let ch = false;
    const cur: string[] = (dir.assignments ?? []).map((a: any) => String(a.userId));
    const added = want.filter((u) => !cur.includes(u));
    if (added.length || cur.some((u) => !want.includes(u))) {
      dir.assignments = [...(dir.assignments ?? []).filter((a: any) => want.includes(String(a.userId))), ...added.map(mk)];
      ch = true;
    }
    if (dir.title !== title) { dir.title = title; ch = true; }
    if ((dir.dueDate ? +dir.dueDate : 0) !== (due ? +due : 0)) { dir.dueDate = due; ch = true; }
    const as: any[] = dir.assignments ?? [];
    const allDone = as.length > 0 && as.every((a) => a.done);
    if (m.done && dir.status !== "done") { for (const a of as) { a.done = true; a.doneAt = a.doneAt ?? now; } dir.status = "done"; dir.doneAt = now; ch = true; }
    else if (!m.done && allDone) { for (const a of as) { a.done = false; a.doneAt = null; } dir.status = "todo"; dir.doneAt = null; ch = true; } // 마일스톤 ✓를 풀었다
    else if (!m.done && (dir.status === "done" || dir.status === "review")) { dir.status = "in_progress"; dir.doneAt = null; ch = true; } // 새 담당자가 더해져 아직 안 끝남
    if (ch) { await dir.save(); touched = true; }
    const tell = added.filter((u) => u !== user.id);
    if (!m.done && tell.length && !opts.quiet) await notifyDirectiveAssignees(user, dir, tell.map((u) => ({ userId: u, note: "" })), `프로젝트 「${ev.title}」 마일스톤`);
  }
  if (dirty) { ev.markModified("milestones"); await ev.save(); }
  if (touched) await touchChanged("directive");
}

/** TODO 쪽에서 완료·취소 → 마일스톤 ✓도 같이. 받은 사람이 완료하면 바로 ✓ (확인 대기를 기다리지 않는다) */
export async function milestoneFromDirective(dir: any) {
  const link = dir?.milestone;
  if (!link?.eventId || !link?.msId) return;
  const as: any[] = dir.assignments ?? [];
  const done = dir.status === "done" || (as.length > 0 && as.every((a) => a.done));
  const r = await Event.updateOne(
    { _id: link.eventId, milestones: { $elemMatch: { _id: link.msId, done: !done } } },
    { $set: { "milestones.$.done": done, "milestones.$.doneAt": done ? new Date() : null } },
  );
  if (r.modifiedCount) await touchChanged("event");
}

/** TODO를 지우면 — 마일스톤의 담당자·연결을 비운다 (다음 저장 때 TODO가 다시 생기지 않게) */
export async function unlinkMilestone(dir: any) {
  const link = dir?.milestone;
  if (!link?.eventId || !link?.msId) return;
  await Event.updateOne(
    { _id: link.eventId, "milestones._id": new Types.ObjectId(String(link.msId)) },
    { $set: { "milestones.$.assigneeId": null, "milestones.$.assigneeIds": [], "milestones.$.directiveId": null } },
  );
  await touchChanged("event");
}
