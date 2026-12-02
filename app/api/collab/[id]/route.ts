import { connectDB } from "@/lib/mongodb";
import { CollabRequest } from "@/models/CollabRequest";
import { Task } from "@/models/Task";
import { requireActiveUser, json, badId } from "@/lib/api";
import { getDeptById } from "@/lib/dept";
import { canRespondCollab, canCancelCollab, canSeeCollab, deptLeadIds } from "@/lib/collab";
import { filterValidAssignees } from "@/lib/assignees";
import { notify } from "@/lib/notify";
import { logActivity } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";

// PATCH /api/collab/:id — { action: "accept" | "decline" | "cancel" | "done", note?, assignees? }
//  accept  받은 과 과장·부과장 — 두 과 달력에 함께 보이는 일정 생성 (담당자는 받은 과 사람)
//  decline 받은 과 과장·부과장 — 사유(note) 함께
//  cancel  요청한 사람·보낸 과 과장·부과장 — 수락 뒤 취소면 만든 일정도 휴지통으로
//  done    양쪽 과장·부과장 — 요청 완료 (일정도 완료)
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  const action = body?.action;
  const note = typeof body?.note === "string" ? body.note.trim().slice(0, 500) : "";

  await connectDB();
  const r: any = await CollabRequest.findById(params.id);
  if (!r || !canSeeCollab(user, r)) return json({ error: "요청을 찾을 수 없어요." }, 404);
  const [from, to] = await Promise.all([getDeptById(String(r.fromTeamId)), getDeptById(String(r.toTeamId))]);
  const label = `${from?.name ?? "?"} → ${to?.name ?? "?"}: ${r.title}`;

  if (action === "accept" || action === "decline") {
    if (!canRespondCollab(user, String(r.toTeamId))) return json({ error: "받은 과 과장·부과장만 답할 수 있어요." }, 403);
    // 동시에 두 사람이 눌러도 한 번만 처리
    const claimed = await CollabRequest.updateOne(
      { _id: r._id, status: "pending" },
      { $set: { status: action === "accept" ? "accepted" : "declined", respondedBy: user.id, respondedAt: new Date(), responseNote: note } },
    );
    if (claimed.modifiedCount === 0) return json({ error: "이미 처리된 요청이에요." }, 409);

    let taskId: string | null = null;
    if (action === "accept") {
      const assignees = await filterValidAssignees(Array.isArray(body?.assignees) ? body.assignees : [], [String(r.toTeamId)]);
      const task = await Task.create({
        title: `🤝 ${r.title}`,
        description: [`${from?.name ?? ""} → ${to?.name ?? ""} 협업 요청`, r.description, note ? `전달: ${note}` : ""].filter(Boolean).join("\n\n"),
        teamIds: [r.toTeamId, r.fromTeamId], // 두 과 달력에 함께
        assignees, createdBy: user.id,
        startDate: r.startDate, endDate: r.endDate, allDay: r.allDay, location: r.location,
        origin: { kind: "collab", id: r._id },
      });
      taskId = String(task._id);
      await CollabRequest.updateOne({ _id: r._id }, { $set: { taskId: task._id } });
      if (assignees.length) {
        await notify(assignees.filter((id) => id !== user.id), {
          type: "task_assigned", title: "🤝 협업 일정에 담당자로 지정됐어요", body: `${r.title} (${from?.name ?? ""} 요청)`, link: `/calendar?task=${taskId}`,
        });
      }
    }
    await notify([String(r.requestedBy)].filter((id) => id !== user.id), {
      type: "collab",
      title: action === "accept" ? `✅ ${to?.name ?? ""}에서 협업 요청을 수락했어요` : `❌ ${to?.name ?? ""}에서 협업 요청을 거절했어요`,
      body: `${r.title}${note ? ` — ${note}` : ""}`,
      link: action === "accept" && taskId ? `/calendar?task=${taskId}` : "/collab",
    });
    await logActivity({ actorId: user.id, actorName: user.name, action: "status", targetTitle: `협업 요청 ${action === "accept" ? "수락" : "거절"} — ${label}` });
    await touchChanged("collab");
    if (taskId) await touchChanged("task");
    return json({ ok: true, taskId });
  }

  if (action === "cancel") {
    if (!canCancelCollab(user, r)) return json({ error: "요청을 취소할 권한이 없어요." }, 403);
    if (!["pending", "accepted"].includes(r.status)) return json({ error: "이미 끝난 요청이에요." }, 409);
    const wasAccepted = r.status === "accepted";
    r.status = "cancelled";
    if (note) r.responseNote = note;
    await r.save();
    if (wasAccepted && r.taskId) {
      await Task.updateOne({ _id: r.taskId }, { $set: { deletedAt: new Date() } }); // 휴지통 (30일 내 복구 가능)
      await touchChanged("task");
    }
    // 받은 과에 알림 (이미 수락했거나 답을 기다리던 쪽)
    await notify((await deptLeadIds(String(r.toTeamId))).filter((id) => id !== user.id), {
      type: "collab", title: `↩ ${from?.name ?? ""}에서 협업 요청을 취소했어요`, body: r.title, link: "/collab",
    });
    await logActivity({ actorId: user.id, actorName: user.name, action: "status", targetTitle: `협업 요청 취소 — ${label}` });
    await touchChanged("collab");
    return json({ ok: true });
  }

  if (action === "done") {
    if (r.status !== "accepted") return json({ error: "수락된 요청만 완료할 수 있어요." }, 409);
    if (!canRespondCollab(user, String(r.toTeamId)) && !canCancelCollab(user, r)) return json({ error: "완료 처리 권한이 없어요." }, 403);
    r.status = "done";
    await r.save();
    if (r.taskId) await Task.updateOne({ _id: r.taskId, status: { $ne: "done" } }, { $set: { status: "done" } });
    const other = canRespondCollab(user, String(r.toTeamId)) ? [String(r.requestedBy)] : await deptLeadIds(String(r.toTeamId));
    await notify(other.filter((id) => id !== user.id), { type: "collab", title: `🎉 협업 완료 — ${r.title}`, body: `${user.name ?? ""} 님이 완료 처리`, link: "/collab" });
    await logActivity({ actorId: user.id, actorName: user.name, action: "status", targetTitle: `협업 완료 — ${label}` });
    await touchChanged("collab");
    await touchChanged("task");
    return json({ ok: true });
  }

  return json({ error: "알 수 없는 동작이에요." }, 400);
}
