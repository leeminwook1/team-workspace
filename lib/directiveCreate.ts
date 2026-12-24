import type { z } from "zod";
import { User } from "@/models/User";
import { Directive } from "@/models/Directive";
import { isBoardRole, type SessionUser } from "./permissions";
import type { directiveCreateSchema } from "./validations";
import { logActivity } from "./activity";
import { resolveDeptId } from "./dept";
import { filterValidAssignees } from "./assignees";
import { notifyDirectiveAssignees } from "./directiveDone";

/** TODO 만들기 — 웹(app/api/directives)과 회의록(lib/minutesFinish)이 같은 규칙을 쓴다. 보낼 수 있는 직급인지는 부르는 쪽이 먼저 본다.
 *  opts.silent = 받는 사람 알림을 보내지 않음(회의 요약에 같이 담길 때) · opts.id = 미리 정한 번호 */
export async function createDirective(user: SessionUser, d: z.infer<typeof directiveCreateSchema>, opts?: { silent?: boolean; id?: any }): Promise<{ id: string; ids?: string[] } | { error: string; status: number }> {
  const own = opts?.id ? { _id: opts.id } : {};
  // 직접 할 일 — 받는 사람은 나, 내 소속 과(부장단은 부장단)로. 완료하면 바로 완료 (점검 없음)
  if (d.kind === "self") {
    const deptId = await resolveDeptId(user, d.teamId ?? user.teamId);
    if (!deptId) return { error: "어느 과 할 일인지 정할 수 없어요.", status: 400 };
    const c = await Directive.create({ ...own, title: d.title, body: d.body, teamId: deptId, priority: d.priority, dueDate: d.dueDate ? new Date(d.dueDate) : null, createdBy: user.id, kind: "self", assignments: [{ userId: user.id, note: "", done: false, readAt: new Date() }] });
    await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "directive", targetTitle: d.title });
    return { id: String(c._id) };
  }
  if (d.assignments.length === 0) return { error: "받을 사람을 1명 이상 골라주세요.", status: 400 };

  // 부장단 → 과장: 과를 따로 고르지 않아도 받는 과장의 과로. 여러 과 과장을 고르면 과마다 하나씩 만든다
  if (isBoardRole(user.role) && !d.teamId) {
    const heads: any[] = await User.find({ _id: { $in: d.assignments.map((a) => a.userId).filter((x) => /^[0-9a-f]{24}$/i.test(x)) }, role: "leader", status: "active", teamId: { $ne: null } }).select("_id teamId").lean();
    if (heads.length === 0) return { error: "부장단은 과장에게 TODO를 보낼 수 있어요. 과장을 골라주세요.", status: 400 };
    const byTeam = new Map<string, string[]>();
    for (const h of heads) byTeam.set(String(h.teamId), [...(byTeam.get(String(h.teamId)) ?? []), String(h._id)]);
    const ids: string[] = [];
    for (const [teamId, users] of Array.from(byTeam.entries())) {
      const assignments = users.map((u) => ({ userId: u, note: d.assignments.find((a) => a.userId === u)?.note ?? "", done: false }));
      const c = await Directive.create({ ...(ids.length ? {} : own), title: d.title, body: d.body, teamId, priority: d.priority, dueDate: d.dueDate ? new Date(d.dueDate) : null, createdBy: user.id, assignments });
      ids.push(String(c._id));
      if (!opts?.silent) await notifyDirectiveAssignees(user, c, assignments, d.body);
    }
    await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "directive", targetTitle: d.title });
    return { id: ids[0], ids };
  }

  // 과장은 자기 과, 관리자·부장단은 고른 과
  const deptId = await resolveDeptId(user, d.teamId);
  if (!deptId) return { error: "어느 과에 보낼지 골라주세요.", status: 400 };

  // 받는 사람은 과의 활성 소속자만 (임의 userId 주입 차단)
  let valid = new Set(await filterValidAssignees(d.assignments.map((a) => a.userId), [deptId]));
  // 부장단은 그 과 과장에게만
  if (isBoardRole(user.role)) {
    const heads: any[] = await User.find({ _id: { $in: Array.from(valid) }, role: "leader" }).select("_id").lean();
    valid = new Set(heads.map((h) => String(h._id)));
    if (valid.size === 0) return { error: "부장단은 과장에게 TODO를 보낼 수 있어요. 과장을 골라주세요.", status: 400 };
  }
  const seen = new Set<string>();
  const assignments = d.assignments
    .filter((a) => valid.has(a.userId) && !seen.has(a.userId) && seen.add(a.userId))
    .map((a) => ({ userId: a.userId, note: a.note ?? "", done: false }));
  if (assignments.length === 0) return { error: "받을 과원을 1명 이상 골라주세요.", status: 400 };

  const created = await Directive.create({
    ...own,
    title: d.title,
    body: d.body,
    teamId: deptId,
    priority: d.priority,
    dueDate: d.dueDate ? new Date(d.dueDate) : null,
    createdBy: user.id,
    assignments,
  });
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "directive", targetTitle: created.title });

  if (!opts?.silent) await notifyDirectiveAssignees(user, created, assignments, d.body);
  return { id: String(created._id) };
}
