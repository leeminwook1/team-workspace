import { connectDB } from "@/lib/mongodb";
import { Checkup } from "@/models/Checkup";
import { Directive } from "@/models/Directive";
import { User } from "@/models/User";
import { badId, json, limitWrites, requireActiveUser } from "@/lib/api";
import { canManageCheckup } from "@/lib/checkups";
import { getDepts, resolveDeptId } from "@/lib/dept";
import { notifyDirectiveAssignees } from "@/lib/directiveDone";
import { logActivity } from "@/lib/activity";

const KST = 9 * 3600_000;

// POST /api/checkups/:id/todos { title, dueDate?: "YYYY-MM-DD" } — 점검한 사람이 받은 사람에게 TODO 내리기
// 받은 사람 TODO 메뉴로 들어가고(점검 대기 흐름 그대로), 점검 카드에 진행 상태가 보인다.
export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const limited = await limitWrites(`checkuptodo:${user.id}`, 30, 60_000);
  if (limited) return limited;
  const b = await req.json().catch(() => null);
  const title = String(b?.title ?? "").trim().slice(0, 200);
  if (!title) return json({ error: "할 일을 적어 주세요." }, 400);
  const due = String(b?.dueDate ?? "");
  if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) return json({ error: "마감 날짜가 이상해요." }, 400);
  await connectDB();
  const c: any = await Checkup.findById(params.id).lean();
  if (!c || c.status === "cancelled") return json({ error: "점검을 찾을 수 없어요." }, 404);
  if (!canManageCheckup(user, c)) return json({ error: "점검한 사람만 TODO를 내릴 수 있어요." }, 403);
  const guest: any = await User.findById(c.guestId).select("name status teamId").lean();
  if (!guest || guest.status !== "active") return json({ error: "받을 사람이 없어요." }, 400);
  // 받는 사람의 과(부장단이면 부장단)로
  const depts = await getDepts();
  const teamId = guest.teamId && depts.some((d) => d.id === String(guest.teamId)) ? String(guest.teamId) : await resolveDeptId(user);
  if (!teamId) return json({ error: "어느 과 TODO인지 정할 수 없어요." }, 400);
  const d0 = new Date(new Date(c.startAt).getTime() + KST);
  const assignments = [{ userId: String(guest._id), note: "", done: false }];
  const created = await Directive.create({
    title, body: `📋 ${d0.getUTCMonth() + 1}/${d0.getUTCDate()} 점검에서`, teamId, priority: "normal",
    dueDate: due ? new Date(`${due}T00:00:00Z`) : null, createdBy: user.id, assignments, checkupId: c._id,
  });
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "directive", targetTitle: title });
  await notifyDirectiveAssignees(user, created, assignments, created.body);
  return json({ id: String(created._id) }, 201);
}
