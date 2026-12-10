import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { Types } from "mongoose";
import { Directive } from "@/models/Directive";
import "@/models/Team";
import "@/models/User";
import "@/models/Task";
import { requireActiveUser, json } from "@/lib/api";
import { canCreateDirective, canUseDirectives, isBoardRole } from "@/lib/permissions";
import { directiveCreateSchema } from "@/lib/validations";
import { logActivity } from "@/lib/activity";
import { notify } from "@/lib/notify";
import { resolveDeptId } from "@/lib/dept";
import { directiveScope } from "@/lib/directives";
import { filterValidAssignees } from "@/lib/assignees";
import { touchChanged } from "@/lib/changes";

function serialize(d: any) {
  return {
    id: String(d._id),
    title: d.title,
    body: d.body,
    team: d.teamId
      ? { id: String(d.teamId._id ?? d.teamId), name: d.teamId.name ?? "", color: d.teamId.color ?? "#8b95a1" }
      : null,
    createdBy: d.createdBy?.name
      ? { id: String(d.createdBy._id ?? d.createdBy), name: d.createdBy.name }
      : (d.createdBy ? { id: String(d.createdBy), name: "" } : null),
    dueDate: d.dueDate,
    priority: d.priority,
    status: d.status,
    assignments: (d.assignments ?? []).map((a: any) => ({
      id: String(a._id),
      user: a.userId?.name
        ? { id: String(a.userId._id ?? a.userId), name: a.userId.name }
        : (a.userId ? { id: String(a.userId), name: "" } : null),
      note: a.note ?? "",
      done: !!a.done,
      doneAt: a.doneAt ?? null,
      readAt: a.readAt ?? null,
      taskId: a.taskId ? String(a.taskId) : null,
      personal: !!a.personalId, // 받은 과원의 개인 일정으로 등록됨
    })),
    converted: !!d.convertedTaskId, // 지시 전체가 일정으로 등록됐는지
    convertedPersonal: !!d.convertedPersonalId, // 과장 개인 일정으로 등록됐는지
    createdAt: d.createdAt,
    kind: d.kind === "self" ? "self" : "delegate",
    reviewNote: d.reviewNote ?? "",
    readAt: d.readAt ?? null, // 팀장 열람 시각 (읽음 확인)
    doneAt: d.doneAt ?? null, // 완료 시각 (처리 소요 리포트)
  };
}

// GET /api/directives — TODO 목록 (과장·admin=전체, 과원=자기가 받은 것만)
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canUseDirectives(user)) return json({ directives: [] });

  await connectDB();
  const q: any = directiveScope(user);
  {
    // 읽음 확인 — 받은 사람이 목록을 열면 내 몫을 읽음 처리 (보낸 사람 화면에 표시)
    // 직급과 무관 — 부장단이 과장에게 보낸 TODO도 과장이 열면 읽음 (예전엔 과원만 처리돼 과장은 늘 '안 읽음')
    const r = await Directive.updateMany(
      { assignments: { $elemMatch: { userId: user.id, readAt: null } } },
      { $set: { "assignments.$[me].readAt": new Date() } },
      { arrayFilters: [{ "me.userId": new Types.ObjectId(user.id), "me.readAt": null }] }
    );
    if (r.modifiedCount) await touchChanged("directive");
  }

  const list = await Directive.find(q)
    .populate("teamId", "name color")
    .populate("createdBy", "name")
    .populate("assignments.userId", "name")
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();

  return json({ directives: list.map(serialize) });
}

// POST /api/directives — TODO 내리기 (과장·부과장 → 과원, 부장단 → 과장)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canCreateDirective(user)) return json({ error: "TODO는 과장·부과장·부장단만 내릴 수 있어요." }, 403);

  const body = await req.json().catch(() => null);
  const parsed = directiveCreateSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const d = parsed.data;
  await connectDB();

  // 직접 할 일 — 받는 사람은 나, 내 소속 과(부장단은 부장단)로. 완료하면 바로 완료 (점검 없음)
  if (d.kind === "self") {
    const deptId = await resolveDeptId(user, d.teamId ?? user.teamId);
    if (!deptId) return json({ error: "어느 과 할 일인지 정할 수 없어요." }, 400);
    const c = await Directive.create({ title: d.title, body: d.body, teamId: deptId, priority: d.priority, dueDate: d.dueDate ? new Date(d.dueDate) : null, createdBy: user.id, kind: "self", assignments: [{ userId: user.id, note: "", done: false, readAt: new Date() }] });
    await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "directive", targetTitle: d.title });
    return json({ id: String(c._id) }, 201);
  }
  if (d.assignments.length === 0) return json({ error: "받을 사람을 1명 이상 골라주세요." }, 400);

  // 부장단 → 과장: 과를 따로 고르지 않아도 받는 과장의 과로. 여러 과 과장을 고르면 과마다 하나씩 만든다
  if (isBoardRole(user.role) && !d.teamId) {
    const heads: any[] = await User.find({ _id: { $in: d.assignments.map((a) => a.userId).filter((x) => /^[0-9a-f]{24}$/i.test(x)) }, role: "leader", status: "active", teamId: { $ne: null } }).select("_id teamId").lean();
    if (heads.length === 0) return json({ error: "부장단은 과장에게 TODO를 보낼 수 있어요. 과장을 골라주세요." }, 400);
    const byTeam = new Map<string, string[]>();
    for (const h of heads) byTeam.set(String(h.teamId), [...(byTeam.get(String(h.teamId)) ?? []), String(h._id)]);
    const ids: string[] = [];
    for (const [teamId, users] of Array.from(byTeam.entries())) {
      const assignments = users.map((u) => ({ userId: u, note: d.assignments.find((a) => a.userId === u)?.note ?? "", done: false }));
      const c = await Directive.create({ title: d.title, body: d.body, teamId, priority: d.priority, dueDate: d.dueDate ? new Date(d.dueDate) : null, createdBy: user.id, assignments });
      ids.push(String(c._id));
      await notifyAssignees(user, c, assignments, d.body);
    }
    await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "directive", targetTitle: d.title });
    return json({ id: ids[0], ids }, 201);
  }

  // 과장은 자기 과, 관리자·부장단은 고른 과
  const deptId = await resolveDeptId(user, d.teamId);
  if (!deptId) return json({ error: "어느 과에 보낼지 골라주세요." }, 400);

  // 받는 사람은 과의 활성 소속자만 (임의 userId 주입 차단)
  let valid = new Set(await filterValidAssignees(d.assignments.map((a) => a.userId), [deptId]));
  // 부장단은 그 과 과장에게만
  if (isBoardRole(user.role)) {
    const heads: any[] = await User.find({ _id: { $in: Array.from(valid) }, role: "leader" }).select("_id").lean();
    valid = new Set(heads.map((h) => String(h._id)));
    if (valid.size === 0) return json({ error: "부장단은 과장에게 TODO를 보낼 수 있어요. 과장을 골라주세요." }, 400);
  }
  const seen = new Set<string>();
  const assignments = d.assignments
    .filter((a) => valid.has(a.userId) && !seen.has(a.userId) && seen.add(a.userId))
    .map((a) => ({ userId: a.userId, note: a.note ?? "", done: false }));
  if (assignments.length === 0) return json({ error: "받을 과원을 1명 이상 골라주세요." }, 400);

  const created = await Directive.create({
    title: d.title,
    body: d.body,
    teamId: deptId,
    priority: d.priority,
    dueDate: d.dueDate ? new Date(d.dueDate) : null,
    createdBy: user.id,
    assignments,
  });
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "directive", targetTitle: created.title });

  await notifyAssignees(user, created, assignments, d.body);
  return json({ id: String(created._id) }, 201);
}

// 받는 사람에게 알림 (각자 담당 내용 포함)
async function notifyAssignees(user: { id: string; name?: string | null; role: any }, created: any, assignments: { userId: string; note: string }[], body: string) {
  const due = created.dueDate
    ? `\n⏰ ${new Date(created.dueDate).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric" })}까지`
    : "";
  for (const a of assignments) {
    if (a.userId === user.id) continue;
    await notify([a.userId], {
      type: "directive",
      title: `📝 새 TODO — ${created.title}`,
      body: `${user.name ?? (isBoardRole(user.role) ? "부장단" : "과장")}님이 보냈어요${a.note ? `\n👉 ${a.note}` : ""}${body ? `\n${body.slice(0, 200)}` : ""}${due}`,
      link: `/directives?q=${encodeURIComponent(created.title)}`,
    });
  }
}
