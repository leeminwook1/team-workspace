import { connectDB } from "@/lib/mongodb";
import { Minutes } from "@/models/Minutes";
import { User } from "@/models/User";
import { Directive } from "@/models/Directive";
import "@/models/Team";
import { badId, json, requireActiveUser } from "@/lib/api";
import { canEditMinutes, canSeeMinutes, minutesSchema, seesAllDocs, serializeMinutes } from "@/lib/docs";
import { carryOver, lineState } from "@/lib/minutesLines";
import { getDeptById } from "@/lib/dept";
import { touchChanged } from "@/lib/changes";

async function load(id: string) {
  return Minutes.findOne({ _id: id, deletedAt: null }).populate("teamId", "name color").populate("attendeeIds", "name").populate("createdBy", "name").lean() as Promise<any>;
}

export async function GET(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const m = await load(params.id);
  if (!m || !canSeeMinutes(user, { teamId: m.teamId?._id, attendeeIds: m.attendeeIds, createdBy: m.createdBy?._id })) return json({ error: "회의록을 찾을 수 없어요." }, 404);
  // TODO로 보낸 할 일 — 받은 사람이 완료했는지
  const dids = (m.todos ?? []).map((t: any) => t.directiveId).filter(Boolean);
  const ds: any[] = dids.length ? await Directive.find({ _id: { $in: dids } }).select("status assignments").lean() : [];
  const byId = new Map(ds.map((d) => [String(d._id), d]));
  const names = new Map(((await User.find({ _id: { $in: (m.todos ?? []).map((t: any) => t.userId).filter(Boolean) } }).select("name").lean()) as any[]).map((u) => [String(u._id), u.name]));
  const todos = (m.todos ?? []).map((t: any) => {
    const d: any = byId.get(String(t.directiveId));
    const a = d?.assignments?.find((x: any) => String(x.userId) === String(t.userId));
    return { title: t.title, userName: names.get(String(t.userId)) ?? "", directiveId: String(t.directiveId), done: !!(a?.done || d?.status === "done"), gone: !d };
  });
  const carry = new URL(req.url).searchParams.has("carry")
    ? await carryOver(user, { id: String(m._id), title: m.title, date: m.date, createdAt: m.createdAt, teamId: m.teamId ? String(m.teamId._id ?? m.teamId) : null, taskId: m.taskId ? String(m.taskId) : null }) : undefined;
  return json({ minutes: { ...serializeMinutes(m, user), todos, ...(await lineState(m, user)) }, carry });
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const parsed = minutesSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);
  await connectDB();
  const m: any = await Minutes.findOne({ _id: params.id, deletedAt: null });
  if (!m || !canEditMinutes(user, m)) return json({ error: "고칠 수 없는 회의록이에요." }, 403);
  const d = parsed.data;
  const valid = await User.find({ _id: { $in: d.attendeeIds }, status: "active" }).select("_id").lean();
  const set: any = { title: d.title, date: new Date(d.date), location: d.location, guests: d.guests, sections: d.sections, attendeeIds: valid.map((v: any) => v._id) };
  if (seesAllDocs(user) && d.teamId !== undefined) set.teamId = d.teamId && (await getDeptById(d.teamId)) ? d.teamId : null;
  // 다른 사람이 그사이 고쳤으면 덮어쓰지 않는다
  const r = await Minutes.updateOne({ _id: m._id, ...(d.rev !== undefined ? { rev: d.rev ? d.rev : { $in: [0, null] } } : {}) }, { $set: set, $inc: { rev: 1 } });
  if (!r.matchedCount) return json({ error: "그사이 다른 분이 이 회의록을 고쳤어요. 적은 내용은 이 기기에 남아 있으니, 새로 열어 확인한 뒤 옮겨 주세요." }, 409);
  await touchChanged("minutes");
  return json({ ok: true });
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const m: any = await Minutes.findOne({ _id: params.id, deletedAt: null });
  if (!m || !canEditMinutes(user, m)) return json({ error: "지울 수 없는 회의록이에요." }, 403);
  await Minutes.updateOne({ _id: m._id }, { $set: { deletedAt: new Date() }, $unset: { openKey: 1 } });
  await touchChanged("minutes");
  return json({ ok: true });
}
