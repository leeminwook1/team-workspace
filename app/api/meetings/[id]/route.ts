import { connectDB } from "@/lib/mongodb";
import { Meeting } from "@/models/Meeting";
import { User } from "@/models/User";
import { requireActiveUser, json, badId } from "@/lib/api";
import { notify } from "@/lib/notify";
import {
  canSeeMeeting, canManageMeeting, confirmMeeting, pickProblem, cancelMeeting, resyncMeeting, sendProposal, refreshProposalMessages, whenLabel, cleanPlaceUrl, ackMeeting,
} from "@/lib/meetings";

// PATCH /api/meetings/:id — { action, ... }
//  면담받은 사람: pick { index } 후보 중 고르기 / other { note? } 다른 시간 원해요
//  면담한 사람(·과장): set { startAt } 시각 바로 정하기 / propose { slots[] } 후보 다시 보내기 /
//                      edit { place?, durationMin? } / done { note? } 면담 끝 / note { note } 메모만 / cancel
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  const action = body?.action;
  await connectDB();
  const m: any = await Meeting.findById(params.id);
  if (!m || !canSeeMeeting(user, m)) return json({ error: "면담을 찾을 수 없어요." }, 404);
  const isGuest = String(m.guestId) === user.id;
  const manage = canManageMeeting(user, m);

  // 👍 확인했어요 — 면담 잡은 사람이 정한 시간을 상대가 확인
  if (action === "ack") {
    if (!isGuest) return json({ error: "면담받는 분만 확인할 수 있어요." }, 403);
    if (m.status !== "confirmed") return json({ error: "취소됐거나 바뀐 면담이에요." }, 409);
    await ackMeeting(m, user);
    return json({ ok: true });
  }

  if (action === "pick" || action === "other") {
    if (!isGuest) return json({ error: "면담받는 분만 고를 수 있어요." }, 403);
    if (m.status !== "proposed") return json({ error: "이미 정해졌거나 취소된 면담이에요." }, 409);
    if (action === "pick") {
      const slot = m.slots?.[Number(body.index)];
      if (!slot) return json({ error: "후보 시간을 골라 주세요." }, 400);
      const problem = await pickProblem(m, new Date(slot));
      if (problem) return json({ error: problem }, 409);
      await confirmMeeting(m, new Date(slot), user);
    } else {
      m.wantsOther = true;
      m.otherNote = typeof body.note === "string" ? body.note.trim().slice(0, 200) : "";
      await m.save();
      await notify([String(m.hostId)], {
        type: "meeting", title: `🙋 ${user.name ?? ""} 님이 다른 면담 시간을 원해요`,
        body: m.otherNote || "면담 화면에서 다른 후보를 보내거나 시간을 정해 주세요.", link: "/meetings",
      });
      await refreshProposalMessages(m);
    }
    return json({ ok: true });
  }

  if (!manage) return json({ error: "면담한 분이나 과장만 바꿀 수 있어요." }, 403);

  if (action === "set") {
    const d = new Date(body.startAt);
    if (isNaN(d.getTime())) return json({ error: "시각을 골라 주세요." }, 400);
    if (typeof body.place === "string") m.place = body.place.trim().slice(0, 120);
    if (body.placeUrl !== undefined) m.placeUrl = cleanPlaceUrl(body.placeUrl);
    if (body.durationMin) m.durationMin = Math.min(240, Math.max(15, Number(body.durationMin) || 60)); // 다시 잡으며 시간 길이를 바꾼 경우
    await confirmMeeting(m, d, user);
    return json({ ok: true });
  }
  if (action === "propose") {
    const slots: Date[] = (Array.isArray(body.slots) ? body.slots : []).map((s: string) => new Date(s))
      .filter((d: Date) => !isNaN(d.getTime()) && d.getTime() > Date.now()).slice(0, 5).sort((a: Date, b: Date) => a.getTime() - b.getTime());
    if (slots.length === 0) return json({ error: "후보 시간을 하나 이상 골라 주세요." }, 400);
    m.slots = slots; m.status = "proposed"; m.wantsOther = false; m.otherNote = ""; m.startAt = null; m.endAt = null;
    m.seenAt = null; m.confirmedBy = null; m.confirmedAt = null; m.ackAt = null; // 새 후보 — 확인 표시 처음부터
    if (typeof body.place === "string") m.place = body.place.trim().slice(0, 120);
    if (body.placeUrl !== undefined) m.placeUrl = cleanPlaceUrl(body.placeUrl);
    if (body.durationMin) m.durationMin = Math.min(240, Math.max(15, Number(body.durationMin) || 60)); // 다시 잡으며 시간 길이를 바꾼 경우
    await resyncMeeting(m); // 이전에 확정된 일정이 있었으면 내 캘린더에서 뺀다
    const host: any = await User.findById(m.hostId).select("name").lean();
    await sendProposal(m, { id: String(m.hostId), name: host?.name ?? "" });
    return json({ ok: true });
  }
  if (action === "edit") {
    if (typeof body.place === "string") m.place = body.place.trim().slice(0, 120);
    if (body.placeUrl !== undefined) m.placeUrl = cleanPlaceUrl(body.placeUrl);
    if (body.durationMin) m.durationMin = Math.min(240, Math.max(15, Number(body.durationMin) || 60));
    await resyncMeeting(m);
    if (m.status === "confirmed") {
      await notify([String(m.guestId), String(m.hostId)].filter((id) => id !== user.id), {
        type: "meeting", title: "🗣 면담 정보가 바뀌었어요", body: `${m.startAt ? whenLabel(m.startAt, m.durationMin) : ""}${m.place ? ` · 📍 ${m.place}` : ""}`, link: "/meetings",
      });
    }
    return json({ ok: true });
  }
  if (action === "done" || action === "note") {
    if (typeof body.note === "string") m.note = body.note.slice(0, 2000);
    if (action === "done") {
      m.status = "done";
      m.doneAt = new Date();
      if (!m.startAt) { m.startAt = new Date(); m.endAt = new Date(Date.now() + (m.durationMin ?? 60) * 60_000); }
    }
    await m.save();
    return json({ ok: true });
  }
  if (action === "cancel") {
    if (m.status === "done") return json({ error: "끝난 면담은 취소할 수 없어요." }, 409);
    await cancelMeeting(m, user);
    return json({ ok: true });
  }
  return json({ error: "알 수 없는 동작이에요." }, 400);
}

// DELETE /api/meetings/:id — 기록 지우기 (면담한 분·과장)
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const m: any = await Meeting.findById(params.id);
  if (!m || !canManageMeeting(user, m)) return json({ error: "면담을 찾을 수 없어요." }, 404);
  if (m.status === "confirmed" || m.status === "proposed") await cancelMeeting(m, user);
  else if (m.personalEventIds?.length) { m.status = "cancelled"; await resyncMeeting(m); } // 끝난 면담 — 두 사람 내 캘린더 일정도 지운다
  await Meeting.deleteOne({ _id: m._id });
  return json({ deleted: true });
}
