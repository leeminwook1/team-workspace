import { connectDB } from "@/lib/mongodb";
import { Minutes } from "@/models/Minutes";
import { User } from "@/models/User";
import { Task } from "@/models/Task";
import "@/models/Team";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { minutesSchema, seesAllDocs, serializeMinutes, canSeeTaskForMinutes, visibleMinutesForTask } from "@/lib/docs";
import { mergeSections, openKeyOf } from "@/lib/minutesLines";
import { getDeptById } from "@/lib/dept";
import { logActivity } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";

// GET /api/minutes?team=&q= — 볼 수 있는 회의록 (부장단·관리자 전체 / 그 외 우리 과·내가 참석·내가 쓴 것)
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const sp = new URL(req.url).searchParams;
  const and: any[] = [{ deletedAt: null }];
  if (!seesAllDocs(user)) {
    and.push({ $or: [{ createdBy: user.id }, { attendeeIds: user.id }, ...(user.teamId ? [{ teamId: user.teamId }] : [])] });
  }
  const team = sp.get("team");
  if (team === "none") and.push({ teamId: null });
  else if (team && /^[0-9a-f]{24}$/i.test(team)) and.push({ teamId: team });
  const q = (sp.get("q") ?? "").trim().slice(0, 40);
  if (q) {
    const rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    and.push({ $or: [{ title: rx }, { "sections.body": rx }, { "lines.text": rx }] });
  }
  const list = await Minutes.find({ $and: and }).populate("teamId", "name color").populate("attendeeIds", "name").populate("createdBy", "name").sort({ date: -1, createdAt: -1 }).limit(200).lean();
  return json({ minutes: list.map((m) => serializeMinutes(m, user, true)) });
}

// POST /api/minutes — 회의록 작성. 과원은 우리 과, 부장단·관리자는 고른 과 또는 과 밖(부장단 회의)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const limited = await limitWrites(`minutes:${user.id}`, 20, 60_000);
  if (limited) return limited;
  const parsed = minutesSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);
  const d = parsed.data;
  await connectDB();
  let teamId: string | null = user.teamId ? String(user.teamId) : null;
  if (seesAllDocs(user)) teamId = d.teamId && (await getDeptById(d.teamId)) ? d.teamId : null;
  const valid = await User.find({ _id: { $in: d.attendeeIds }, status: "active" }).select("_id").lean();
  // 달력 일정에서 쓴 회의록 — 그 일정에 이미 회의록이 있으면 새로 만들지 않고 그걸 연다
  let taskId: string | null = null;
  if (d.taskId) {
    // 내가 볼 수 있는 회의록이 이미 있으면 그걸 열고, 볼 수 없는 일정이면 연결하지 않는다
    const dup: any = await visibleMinutesForTask(user, d.taskId);
    if (dup) { await mergeSections(String(dup._id), d.sections, user.id); await touchChanged("minutes"); return json({ id: String(dup._id), existing: true }, 200); }
    const t: any = await Task.findOne({ _id: d.taskId, deletedAt: null }).select("teamIds assignees rsvp createdBy certainty").lean();
    if (t && canSeeTaskForMinutes(user, t)) taskId = d.taskId;
  }
  const { rev: _rev, attendeesFrom: _from, ...rest } = d;
  let m: any;
  try {
    m = await Minutes.create({ ...rest, taskId, ...(taskId ? { openKey: openKeyOf(taskId, teamId) } : {}), date: new Date(d.date), teamId, attendeeIds: valid.map((v: any) => v._id), createdBy: user.id });
  } catch (e: any) {
    if (e?.code !== 11000) throw e;
    // 같은 순간 다른 사람이 같은 일정에 먼저 만들었다 — 볼 수 있으면 거기에 덧붙이고, 아니면 알려 준다
    const now: any = await visibleMinutesForTask(user, taskId);
    if (now) { await mergeSections(String(now._id), d.sections, user.id); await touchChanged("minutes"); return json({ id: String(now._id), existing: true }, 200); }
    return json({ error: "그사이 다른 분이 이 회의의 회의록을 만들었어요. 적은 내용은 이 기기에 남아 있으니, 달력에서 그 회의록을 열어 옮겨 주세요." }, 409);
  }
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "minutes", targetTitle: m.title });
  await touchChanged("minutes");
  return json({ id: String(m._id) }, 201);
}
