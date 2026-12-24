import { connectDB } from "@/lib/mongodb";
import { Types } from "mongoose";
import { Directive } from "@/models/Directive";
import "@/models/Team";
import "@/models/User";
import "@/models/Task";
import { requireActiveUser, json } from "@/lib/api";
import { canCreateDirective, canUseDirectives } from "@/lib/permissions";
import { directiveCreateSchema } from "@/lib/validations";
import { directiveScope } from "@/lib/directives";
import { touchChanged } from "@/lib/changes";
import { createDirective } from "@/lib/directiveCreate";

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

  // 아직 안 끝난 것은 (오래돼도) 빠짐없이, 완료는 최근 것만 — 예전엔 최근 200개를 섞어 보내
  // 끝난 TODO가 화면을 채우고 오래된 미완료가 잘려 나갔다
  const find = (cond: any, limit: number, sort: any) => Directive.find(cond)
    .populate("teamId", "name color")
    .populate("createdBy", "name")
    .populate("assignments.userId", "name")
    .sort(sort)
    .limit(limit)
    .lean();
  const [open, done] = await Promise.all([
    find({ $and: [q, { status: { $ne: "done" } }] }, 500, { createdAt: -1 }),
    find({ $and: [q, { status: "done" }] }, 60, { doneAt: -1, createdAt: -1 }),
  ]);
  const doneTotal = done.length < 60 ? done.length : await Directive.countDocuments({ $and: [q, { status: "done" }] });

  return json({ directives: [...open, ...done].map(serialize), doneTotal });
}

// POST /api/directives — TODO 내리기 (과장·부과장 → 과원, 부장단 → 과장)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  // 직접 할 일(나만 보는 TODO)은 과원도 적는다. 남에게 내리는 것은 과장·부과장·부장단만
  if (body?.kind !== "self" && !canCreateDirective(user)) return json({ error: "TODO는 과장·부과장·부장단만 내릴 수 있어요." }, 403);
  const parsed = directiveCreateSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  const d = parsed.data;
  await connectDB();

  const r = await createDirective(user, d);
  if ("error" in r) return json({ error: r.error }, r.status);
  return json(r, 201);
}

