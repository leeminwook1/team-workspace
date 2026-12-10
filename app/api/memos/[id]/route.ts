import { connectDB } from "@/lib/mongodb";
import { Memo } from "@/models/Memo";
import { Task } from "@/models/Task";
import { Directive } from "@/models/Directive";
import { User } from "@/models/User";
import { json, requireActiveUser, badId } from "@/lib/api";
import { sendMemoAsk, sendMemoAnswer } from "@/lib/memos";
import { resolveDeptId } from "@/lib/dept";
import { canCreateDirective, isBoardRole, isDeptLead } from "@/lib/permissions";
import { notify } from "@/lib/notify";
import { touchChanged } from "@/lib/changes";

// PATCH /api/memos/:id
//  { resolve: true, resolution }  확인됨으로 닫기 (쓴 사람·받은 사람) — 받은 사람이 닫으면 쓴 사람에게 알림
//  { reopen: true }               다시 열기
//  { text, kind, askUserId, dueDate, visibility, notify }  고치기 (쓴 사람)
//  { convert: "task" | "todo" }   일정(미정)으로 / 할 일로 바꾸기 (쓴 사람) — 메모는 닫히고 연결이 남는다
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  if (!body) return json({ error: "잘못된 요청입니다." }, 400);
  await connectDB();
  const m: any = await Memo.findById(params.id);
  if (!m) return json({ error: "메모를 찾을 수 없어요." }, 404);
  const mine = String(m.createdBy) === user.id || user.role === "admin";
  const askedMe = !!m.askUserId && String(m.askUserId) === user.id;

  if (body.resolve) {
    if (!mine && !askedMe) return json({ error: "쓴 사람이나 받은 사람만 닫을 수 있어요." }, 403);
    m.status = "resolved"; m.resolution = String(body.resolution ?? "").slice(0, 1000); m.resolvedBy = user.id; m.resolvedAt = new Date();
    await m.save();
    if (askedMe && String(m.createdBy) !== user.id) await sendMemoAnswer(m, user.name ?? "");
    await touchChanged("memo");
    return json({ ok: true });
  }
  if (body.reopen) {
    if (!mine && !askedMe) return json({ error: "권한이 없어요." }, 403);
    m.status = "open"; m.resolvedAt = null; m.resolvedBy = null;
    await m.save(); await touchChanged("memo");
    return json({ ok: true });
  }
  if (!mine) return json({ error: "쓴 사람만 고칠 수 있어요." }, 403);

  if (body.convert === "task" || body.convert === "todo") {
    if (m.convertedTo) return json({ error: "이미 바꾼 메모예요." }, 409);
    const title = String(m.text).split("\n")[0].slice(0, 120);
    if (body.convert === "task") {
      // 일정으로 — 미정(점선·알림 없음)으로 만들어 두고, 달력에서 다듬어 확정한다
      const dept = await resolveDeptId(user, null);
      if (!dept) return json({ error: "어느 과 일정인지 정할 수 없어요. 달력에서 직접 등록해 주세요." }, 400);
      const day = m.dueDate ? new Date(m.dueDate) : new Date();
      const k = new Date(day.getTime() + 9 * 3600_000);
      const d0 = new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()));
      const t = await Task.create({ title, description: m.text, teamIds: [dept], startDate: d0, endDate: d0, allDay: true, certainty: "tentative", createdBy: user.id, assignees: [] });
      m.convertedTo = `task:${String(t._id)}`;
    } else {
      // 할 일로 — 받는 사람이 있고 지시할 수 있으면 그 사람에게 지시, 아니면 내 직접 할 일
      // TODO 보내기 규칙(POST /api/directives)과 같게 — 부장단 → 과장, 과장·부과장 → 우리 과 사람, 관리자 → 아무 과 사람
      const ask: any = m.askUserId ? await User.findOne({ _id: m.askUserId, status: "active" }).select("teamId role").lean() : null;
      const askable = !!ask?.teamId && (
        user.role === "admin" ? true
        : isBoardRole(user.role) ? ask.role === "leader"
        : isDeptLead(user.role) ? !!user.teamId && String(ask.teamId) === String(user.teamId)
        : false);
      const delegate = askable && canCreateDirective(user) && String(m.askUserId) !== user.id;
      const dept = await resolveDeptId(user, delegate ? String(ask.teamId) : null);
      if (!dept) return json({ error: "어느 과 할 일인지 정할 수 없어요." }, 400);
      const dir = await Directive.create({
        title, body: m.text, teamId: delegate ? ask.teamId : dept, dueDate: m.dueDate ?? null, createdBy: user.id,
        kind: delegate ? "delegate" : "self",
        assignments: [{ userId: delegate ? m.askUserId : user.id, note: "", done: false, ...(delegate ? {} : { readAt: new Date() }) }],
      });
      if (delegate) await notify([String(m.askUserId)], { type: "directive", title: `📝 새 TODO — ${title}`, body: `${user.name ?? ""}님이 보냈어요`, link: `/directives?q=${encodeURIComponent(title)}` });
      m.convertedTo = `todo:${String(dir._id)}`;
    }
    m.status = "resolved"; m.resolvedAt = new Date(); m.resolvedBy = user.id;
    await m.save(); await touchChanged("memo");
    return json({ ok: true, convertedTo: m.convertedTo });
  }

  const prevAsk = m.askUserId ? String(m.askUserId) : "";
  if (typeof body.text === "string" && body.text.trim()) m.text = body.text.trim().slice(0, 1000);
  if (["check", "discuss", "decide"].includes(body.kind)) m.kind = body.kind;
  if (["me", "leads", "all"].includes(body.visibility)) m.visibility = body.visibility;
  if (body.dueDate !== undefined) m.dueDate = body.dueDate ? new Date(body.dueDate) : null;
  if (body.askUserId !== undefined) {
    const id = typeof body.askUserId === "string" && /^[0-9a-f]{24}$/i.test(body.askUserId) ? body.askUserId : null;
    if (id && !(await User.exists({ _id: id, status: "active" }))) return json({ error: "받는 사람을 찾을 수 없어요." }, 400);
    m.askUserId = id;
  }
  await m.save();
  if (m.askUserId && String(m.askUserId) !== prevAsk && body.notify !== false && String(m.askUserId) !== user.id) await sendMemoAsk(m, user.name ?? "");
  await touchChanged("memo");
  return json({ ok: true });
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const m: any = await Memo.findById(params.id).select("createdBy").lean();
  if (!m) return json({ error: "메모를 찾을 수 없어요." }, 404);
  if (String(m.createdBy) !== user.id && user.role !== "admin") return json({ error: "쓴 사람만 지울 수 있어요." }, 403);
  await Memo.deleteOne({ _id: params.id });
  await touchChanged("memo");
  return json({ ok: true });
}
