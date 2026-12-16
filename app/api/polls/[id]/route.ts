import { connectDB } from "@/lib/mongodb";
import { DatePoll } from "@/models/DatePoll";
import { User } from "@/models/User";
import { requireActiveUser, json, badId } from "@/lib/api";
import { touchChanged } from "@/lib/changes";
import { notify } from "@/lib/notify";
import { cleanPlaceUrl } from "@/lib/meetings";
import {
  canSeePoll, canManagePoll, setPick, decidePoll, refreshPollMessages, sendPollRequests, answered, replaceCandidates,
} from "@/lib/datePolls";

// PATCH /api/polls/:id — { action, ... }
//  pick { idx, v: "y"|"n"|"m" }  내 응답 (같은 걸 다시 누르면 지움)
//  decide { idx }                이 날로 정하기 → 과 달력에 모임 + 참석 확인 (만든 사람·과장·부과장)
//  remind                        아직 안 알려 준 사람에게 다시 묻기
//  edit { title?, location?, locationUrl?, note?, deadline? }  고치기 (진행 중일 때만 · 후보 날짜는 못 바꿈)
//  cancel                        취소
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  await connectDB();
  const p: any = await DatePoll.findById(params.id);
  if (!p || !canSeePoll(user, p)) return json({ error: "찾을 수 없어요." }, 404);
  const idx = Number(body?.idx);
  const validIdx = Number.isInteger(idx) && idx >= 0 && idx < (p.candidates?.length ?? 0);

  if (body?.action === "pick") {
    if (p.status !== "open") return json({ error: "이미 정해졌거나 취소됐어요." }, 409);
    if (!validIdx || !["y", "n", "m"].includes(body.v)) return json({ error: "잘못된 요청이에요." }, 400);
    if (String(user.teamId) !== String(p.teamId) && !(p.targets ?? []).some((t: any) => String(t) === user.id)) {
      return json({ error: "우리 과 모임이 아니에요." }, 403);
    }
    await setPick(p, user.id, idx, body.v);
    await refreshPollMessages(p, user.id);
    await touchChanged("poll");
    return json({ ok: true });
  }

  if (!canManagePoll(user, p)) return json({ error: "만든 사람이나 과장·부과장만 할 수 있어요." }, 403);
  if (body?.action === "decide") {
    if (p.status !== "open") return json({ error: "이미 정해졌거나 취소됐어요." }, 409);
    if (!validIdx) return json({ error: "날짜를 골라 주세요." }, 400);
    // 동시에 두 번 눌러도 한 번만
    const claim = await DatePoll.updateOne({ _id: p._id, status: "open" }, { $set: { status: "decided" } });
    if (claim.modifiedCount === 0) return json({ error: "이미 정해졌어요." }, 409);
    p.status = "open"; // decidePoll 안에서 다시 decided로 저장
    const task = await decidePoll(p, idx, user);
    return json({ ok: true, taskId: String(task._id) });
  }
  if (body?.action === "remind") {
    if (p.status !== "open") return json({ error: "진행 중인 날짜 정하기가 아니에요." }, 409);
    const pending = (p.targets ?? []).map(String).filter((t: string) => !answered(p, t) && t !== user.id);
    const creator: any = await User.findById(p.createdBy).select("name").lean();
    await sendPollRequests(p, pending, creator?.name ?? "", true);
    return json({ ok: true, sent: pending.length });
  }
  if (body?.action === "edit") {
    if (p.status !== "open") return json({ error: "진행 중인 날짜 정하기만 고칠 수 있어요." }, 409);
    let changed: { added: number; removed: number } | null = null;
    if (Array.isArray(body.candidates)) {
      const r = await replaceCandidates(p, body.candidates);
      if (typeof r === "string") return json({ error: r }, 400);
      changed = r;
    }
    if (typeof body.title === "string") {
      const t = body.title.trim().slice(0, 120);
      if (!t) return json({ error: "모임 이름을 적어 주세요." }, 400);
      p.title = t;
    }
    if (typeof body.location === "string") p.location = body.location.trim().slice(0, 120);
    if (typeof body.locationUrl === "string") p.locationUrl = cleanPlaceUrl(body.locationUrl);
    if (typeof body.note === "string") p.note = body.note.trim().slice(0, 500);
    if ("deadline" in (body ?? {})) {
      const d = body.deadline ? new Date(body.deadline) : null;
      if (d && isNaN(d.getTime())) return json({ error: "마감 날짜가 올바르지 않아요." }, 400);
      if (d && (!p.deadline || +d !== +p.deadline)) p.remindedAt = null; // 마감이 바뀌면 마감 날 아침 알림 다시
      p.deadline = d;
    }
    await p.save();
    await refreshPollMessages(p);
    if (changed && (changed.added || changed.removed)) {
      // 이미 응답한 사람에게 — 새 후보에도 답해 달라고 (텔레그램 메시지 버튼은 위에서 새 후보로 바뀜)
      const told = (p.responses ?? []).map((r: any) => String(r.userId)).filter((id: string) => id !== user.id);
      if (told.length) await notify(told, { type: "poll", title: `📅 ${p.title} 후보 날짜가 바뀌었어요`, body: changed.added ? "새로 들어간 날짜에도 되는지 알려 주세요." : "빠진 날짜가 있어요. 남은 날짜를 확인해 주세요.", link: `/polls?id=${p._id}` });
    }
    await touchChanged("poll");
    return json({ ok: true, changed });
  }
  if (body?.action === "cancel") {
    if (p.status !== "open") return json({ error: "진행 중인 날짜 정하기가 아니에요." }, 409);
    p.status = "cancelled";
    await p.save();
    await refreshPollMessages(p);
    const told = (p.responses ?? []).map((r: any) => String(r.userId)).filter((id: string) => id !== user.id);
    await notify(told, { type: "poll", title: `📅 ${p.title} 날짜 정하기가 취소됐어요`, body: "", link: `/polls?id=${p._id}` });
    await touchChanged("poll");
    return json({ ok: true });
  }
  return json({ error: "알 수 없는 동작이에요." }, 400);
}

// DELETE /api/polls/:id — 지우기 (만든 사람·과장·부과장)
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const p: any = await DatePoll.findById(params.id);
  if (!p || !canManagePoll(user, p)) return json({ error: "찾을 수 없어요." }, 404);
  if (p.status === "open") { p.status = "cancelled"; await refreshPollMessages(p); }
  await DatePoll.deleteOne({ _id: p._id });
  await touchChanged("poll");
  return json({ deleted: true });
}
