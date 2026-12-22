import { connectDB } from "@/lib/mongodb";
import { Meeting } from "@/models/Meeting";
import { requireActiveUser, json, limitWrites } from "@/lib/api";
import { canHostMeetings, guestsOf, suggestSlots, sendProposal, cleanPlaceUrl } from "@/lib/meetings";

export const maxDuration = 60;

// POST /api/meetings/bulk { durationMin?, place?, guestIds? } — 아직 잡힌 면담이 없는 사람들에게 후보 시간을 한꺼번에 보낸다
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canHostMeetings(user)) return json({ error: "면담은 과장·부과장·부장단이 잡을 수 있어요." }, 403);
  const limited = await limitWrites(`meeting-bulk:${user.id}`, 3, 10 * 60_000);
  if (limited) return limited;

  const body = await req.json().catch(() => ({}));
  const durationMin = Math.min(240, Math.max(15, Number(body?.durationMin) || 60));
  const place = typeof body?.place === "string" ? body.place.trim().slice(0, 120) : "";
  const placeUrl = cleanPlaceUrl(body?.placeUrl);
  await connectDB();
  let guests = await guestsOf(user);
  if (Array.isArray(body?.guestIds) && body.guestIds.length) guests = guests.filter((g) => body.guestIds.includes(g.id));
  // 부장단은 대상이 전 과라서 '전체에게'를 막는다 — 고른 사람에게만
  else if (["manager", "deputy", "secretary"].includes(user.role)) return json({ error: "면담할 사람을 골라 주세요." }, 400);

  // 이미 진행 중(후보 보냄·확정 예정)인 면담이 있는 사람은 건너뛴다
  const active: any[] = await Meeting.find({
    hostId: user.id, guestId: { $in: guests.map((g) => g.id) },
    $or: [{ status: "proposed" }, { status: "confirmed", startAt: { $gte: new Date() } }],
  }).select("guestId").lean();
  const skip = new Set(active.map((m) => String(m.guestId)));

  const sent: string[] = [], noSlot: string[] = [];
  for (const g of guests) {
    if (skip.has(g.id)) continue;
    const slots = await suggestSlots(user.id, g.id, durationMin);
    if (slots.length === 0) { noSlot.push(g.name); continue; }
    const m = await Meeting.create({ teamId: g.teamId ?? user.teamId, hostId: user.id, byBoard: !["leader", "vice_leader"].includes(user.role), guestId: g.id, slots, durationMin, place, placeUrl });
    await sendProposal(m, { id: user.id, name: user.name ?? "" });
    sent.push(g.name);
  }
  return json({ sent, skipped: guests.filter((g) => skip.has(g.id)).map((g) => g.name), noSlot });
}
