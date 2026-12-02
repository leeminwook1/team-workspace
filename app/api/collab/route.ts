import { connectDB } from "@/lib/mongodb";
import { CollabRequest } from "@/models/CollabRequest";
import "@/models/User";
import { requireActiveUser, json, limitWrites } from "@/lib/api";
import { canViewAllTeams, isTeamRole } from "@/lib/permissions";
import { getDepts, getDeptById, resolveDeptId } from "@/lib/dept";
import { canRespondCollab, canCancelCollab, deptLeadIds } from "@/lib/collab";
import { notify } from "@/lib/notify";
import { logActivity } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";

function serialize(r: any, user: any, names: Map<string, string>) {
  return {
    id: String(r._id),
    from: { id: String(r.fromTeamId), name: names.get(String(r.fromTeamId)) ?? "?" },
    to: { id: String(r.toTeamId), name: names.get(String(r.toTeamId)) ?? "?" },
    title: r.title, description: r.description ?? "", location: r.location ?? "",
    startDate: r.startDate, endDate: r.endDate, allDay: !!r.allDay,
    status: r.status,
    requestedBy: r.requestedBy?.name ? { id: String(r.requestedBy._id), name: r.requestedBy.name } : null,
    respondedBy: r.respondedBy?.name ? { id: String(r.respondedBy._id), name: r.respondedBy.name } : null,
    responseNote: r.responseNote ?? "",
    taskId: r.taskId ? String(r.taskId) : null,
    createdAt: r.createdAt,
    canRespond: r.status === "pending" && canRespondCollab(user, String(r.toTeamId)),
    canCancel: ["pending", "accepted"].includes(r.status) && canCancelCollab(user, r),
    canDone: r.status === "accepted" && (canRespondCollab(user, String(r.toTeamId)) || canCancelCollab(user, r)),
  };
}

// GET /api/collab — 우리 과가 받은·보낸 협업 요청 (부장단·관리자는 전체). 최근 순 200건
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const q: any = canViewAllTeams(user) ? {} : user.teamId ? { $or: [{ fromTeamId: user.teamId }, { toTeamId: user.teamId }] } : { _id: null };
  const list: any[] = await CollabRequest.find(q).sort({ createdAt: -1 }).limit(200)
    .populate("requestedBy", "name").populate("respondedBy", "name").lean();
  const names = new Map((await getDepts()).map((d) => [d.id, d.name]));
  return json({ requests: list.map((r) => serialize(r, user, names)) });
}

// POST /api/collab — 다른 과에 협업 요청. 과원 누구나(자기 과에서), 부장단·관리자는 보내는 과를 고른다
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const limited = await limitWrites(`collab:${user.id}`, 10, 60_000);
  if (limited) return limited;

  const body = await req.json().catch(() => null);
  const title = typeof body?.title === "string" ? body.title.trim().slice(0, 120) : "";
  if (!title) return json({ error: "무엇을 요청하는지 제목을 적어주세요." }, 400);
  const start = new Date(body?.startDate), end = new Date(body?.endDate ?? body?.startDate);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) return json({ error: "날짜를 확인해주세요." }, 400);

  if (!canViewAllTeams(user) && !isTeamRole(user.role)) return json({ error: "요청을 보낼 권한이 없어요." }, 403);
  await connectDB();
  const fromTeamId = await resolveDeptId(user, typeof body?.fromTeamId === "string" ? body.fromTeamId : null);
  if (!fromTeamId) return json({ error: "어느 과에서 보내는 요청인지 골라주세요." }, 400);
  const to = await getDeptById(typeof body?.toTeamId === "string" ? body.toTeamId : null);
  if (!to) return json({ error: "요청할 과를 골라주세요." }, 400);
  if (to.id === fromTeamId) return json({ error: "같은 과에는 요청할 수 없어요. 달력에 바로 등록하세요." }, 400);
  const from = await getDeptById(fromTeamId);

  const r = await CollabRequest.create({
    fromTeamId, toTeamId: to.id, title,
    description: typeof body?.description === "string" ? body.description.slice(0, 2000) : "",
    location: typeof body?.location === "string" ? body.location.slice(0, 120) : "",
    startDate: start, endDate: end, allDay: body?.allDay !== false, requestedBy: user.id,
  });
  await notify((await deptLeadIds(to.id)).filter((id) => id !== user.id), {
    type: "collab",
    title: `🤝 ${from?.name ?? "다른 과"}에서 협업 요청이 왔어요`,
    body: `${title} — ${user.name ?? ""}`,
    link: "/collab",
  });
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetTitle: `협업 요청 ${from?.name ?? ""} → ${to.name}: ${title}` });
  await touchChanged("collab");
  return json({ id: String(r._id) }, 201);
}
