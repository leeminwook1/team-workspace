import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { badId, json, requireActiveUser } from "@/lib/api";
import { canEditTaskAny, canSeeTeams } from "@/lib/permissions";
import { sanitizePhotos, removedPhotos, deletePhotos, blobEnabled } from "@/lib/assignmentPhotos";
import { logActivity } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";

// PUT /api/tasks/:id/highlights { photos: [{ pathname, caption }] } — 촬영 대표컷 (최대 12장)
// 담당자·만든 사람·과장·부과장·부장단. 사진 업로드는 /api/assignments/upload 를 그대로 쓴다
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!blobEnabled()) return json({ error: "사진 저장소가 연결되지 않았어요." }, 503);
  const body = await req.json().catch(() => null);

  await connectDB();
  const task: any = await Task.findById(params.id);
  const teamIds = (task?.teamIds ?? []).map(String);
  if (!task || !canSeeTeams(user, teamIds)) return json({ error: "일정을 찾을 수 없어요." }, 404);
  const mine = String(task.createdBy) === user.id || (task.assignees ?? []).some((a: any) => String(a) === user.id);
  if (!mine && !canEditTaskAny(user, teamIds)) return json({ error: "담당자·과장·부과장만 대표컷을 올릴 수 있어요." }, 403);

  const before = (task.highlights ?? []).map((h: any) => ({ pathname: h.pathname, caption: h.caption, by: h.by }));
  const clean = sanitizePhotos(body?.photos, user.id, before);
  if (!clean) return json({ error: "사진 목록이 올바르지 않아요 (최대 12장)." }, 400);
  const byOf = new Map(before.map((h: any) => [h.pathname, h.by]));
  task.highlights = clean.map((p) => ({ pathname: p.pathname, caption: p.caption ?? "", by: byOf.get(p.pathname) ?? user.id }));
  await task.save();
  await deletePhotos(removedPhotos(before, clean));
  if (clean.length > before.length) {
    await logActivity({ actorId: user.id, actorName: user.name, action: "update", targetTitle: task.title, targetType: "task", meta: { detail: `대표컷 ${clean.length}장` } });
  }
  await touchChanged("task");
  return json({ highlights: task.highlights.map((h: any) => ({ pathname: h.pathname, caption: h.caption })) });
}
