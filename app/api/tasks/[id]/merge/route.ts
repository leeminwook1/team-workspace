import { z } from "zod";
import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { badId, json, limitWrites, requireActiveUser } from "@/lib/api";
import { canEditTaskDoc, visibleTeamIds } from "@/lib/permissions";
import { certaintyScope } from "@/lib/certainty";
import { getDepts } from "@/lib/dept";
import { logActivity } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";
import { titlesSimilar } from "@/lib/similarTasks";
import { mergePlan, mergeTasks } from "@/lib/taskMerge";

const DAY = 86_400_000;
const mayEdit = (user: any, t: any) => canEditTaskDoc(user, (t.teamIds ?? []).map(String), t.createdBy ? String(t.createdBy) : null, !!t.allDepts);

// GET /api/tasks/:id/merge — 합칠 만한 일정 (앞뒤 하루 안, 내가 고칠 수 있는 것, 제목이 비슷한 것 먼저)
// keepThis·keepOther: 어느 쪽을 남길 수 있는지 — "merge"(하나로) / "link"(연결) / null(안 됨)
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const bad = badId(params.id); if (bad) return bad;
  const { user, error } = await requireActiveUser(); if (error) return error;
  await connectDB();
  const me: any = await Task.findById(params.id).lean();
  if (!me || !mayEdit(user, me)) return json({ error: "합칠 수 있는 일정이 아니에요." }, 404);
  const scope = visibleTeamIds(user);
  const list: any[] = await Task.find({
    _id: { $ne: me._id }, recurrenceId: null, startDate: { $lt: new Date(+new Date(me.endDate) + DAY) }, endDate: { $gt: new Date(+new Date(me.startDate) - DAY) },
    ...(scope === "all" ? {} : { $or: [{ teamIds: { $in: scope } }, { createdBy: user.id }] }), ...certaintyScope(user),
  }).sort({ startDate: 1 }).limit(200).lean();
  const names = new Map((await getDepts()).map((d) => [d.id, d]));
  const rows = [];
  for (const t of list) {
    const [a, b] = [await mergePlan(user, me, t), await mergePlan(user, t, me)];
    if ("error" in a && "error" in b) continue;
    rows.push({
      id: String(t._id), title: t.title, startDate: t.startDate, endDate: t.endDate, allDay: !!t.allDay, location: t.location ?? "", allDepts: !!t.allDepts,
      teams: (t.teamIds ?? []).map((x: any) => names.get(String(x))).filter(Boolean).map((d: any) => ({ id: d.id, name: d.name, color: d.color })),
      similar: titlesSimilar(me.title, t.title), keepThis: "mode" in a ? a.mode : null, keepOther: "mode" in b ? b.mode : null,
    });
  }
  rows.sort((x, y) => Number(y.similar) - Number(x.similar));
  return json({ rows: rows.slice(0, 40), recurring: !!me.recurrenceId });
}

// POST /api/tasks/:id/merge { withId } — withId 일정을 이 일정으로 합친다 (이 일정이 남는다)
const schema = z.object({ withId: z.string().regex(/^[0-9a-fA-F]{24}$/) });
export async function POST(req: Request, { params }: { params: { id: string } }) {
  const bad = badId(params.id); if (bad) return bad;
  const { user, error } = await requireActiveUser(); if (error) return error;
  const limited = await limitWrites(`merge:${user.id}`, 20, 60_000); if (limited) return limited;
  const d = schema.safeParse(await req.json().catch(() => null));
  if (!d.success) return json({ error: "합칠 일정을 골라 주세요." }, 400);
  await connectDB();
  const [keep, gone]: any[] = await Promise.all([Task.findById(params.id).lean(), Task.findById(d.data.withId).lean()]);
  if (!keep || !gone) return json({ error: "일정을 찾을 수 없어요." }, 404);
  const plan = await mergePlan(user, keep, gone);
  if ("error" in plan) return json({ error: plan.error }, plan.status);
  const r = await mergeTasks(user, keep, gone, plan.mode);
  if ("error" in r) return json({ error: r.error }, r.status);
  await logActivity({ actorId: user.id, actorName: user.name, action: "update", targetTitle: keep.title, meta: { detail: `「${gone.title}」 ${plan.mode === "link" ? "일정과 연결" : "일정을 합침"}` } });
  await touchChanged("task");
  return json({ id: String(keep._id), mode: plan.mode });
}
