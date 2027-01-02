import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import { badId, json, requireActiveUser } from "@/lib/api";
import { canManageEvents, isBoardRole } from "@/lib/permissions";
import { resolveDeptId, getDeptById } from "@/lib/dept";
import { logActivity } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";

// POST /api/events/:id/join { teamId? } — 우리 과도 이 행사에 합류 (같은 행사를 과마다 따로 만들지 않게)
// DELETE /api/events/:id/join?team= — 합류 취소 (마지막 남은 과는 빠질 수 없음)
// 과장·부과장은 자기 과, 부장단·관리자는 고른 과
async function load(id: string) {
  return Event.findOne({ _id: id, deletedAt: null });
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageEvents(user)) return json({ error: "과장·부과장·부장단만 합류시킬 수 있어요." }, 403);
  const body = await req.json().catch(() => ({}));
  await connectDB();
  const deptId = await resolveDeptId(user, typeof body?.teamId === "string" ? body.teamId : null);
  if (!deptId) return json({ error: "합류할 과를 골라주세요." }, 400);
  const ev: any = await load(params.id);
  if (!ev) return json({ error: "프로젝트를 찾을 수 없어요." }, 404);
  if ((ev.teamIds ?? []).some((t: any) => String(t) === deptId)) return json({ error: "이미 합류한 과예요." }, 409);
  await Event.updateOne({ _id: ev._id }, { $addToSet: { teamIds: deptId } });
  const dept = await getDeptById(deptId);
  await logActivity({ actorId: user.id, actorName: user.name, action: "update", targetType: "event", targetTitle: ev.title, meta: { detail: `${dept?.name ?? ""} 합류` } });
  await touchChanged("event");
  return json({ ok: true });
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canManageEvents(user)) return json({ error: "권한이 없어요." }, 403);
  await connectDB();
  const team = new URL(req.url).searchParams.get("team");
  const deptId = isBoardRole(user.role) || user.role === "admin" ? team : user.teamId ? String(user.teamId) : null;
  if (!deptId) return json({ error: "빠질 과를 골라주세요." }, 400);
  const ev: any = await load(params.id);
  if (!ev) return json({ error: "프로젝트를 찾을 수 없어요." }, 404);
  const teams = (ev.teamIds ?? []).map(String);
  if (!teams.includes(deptId)) return json({ error: "합류하지 않은 과예요." }, 400);
  if (teams.length <= 1) return json({ error: "마지막 남은 과는 빠질 수 없어요. 프로젝트를 삭제하세요." }, 409);
  await Event.updateOne({ _id: ev._id }, { $pull: { teamIds: deptId } });
  await touchChanged("event");
  return json({ ok: true });
}
