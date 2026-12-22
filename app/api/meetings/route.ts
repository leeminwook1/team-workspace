import { connectDB } from "@/lib/mongodb";
import { Meeting } from "@/models/Meeting";
import { User } from "@/models/User";
import { requireActiveUser, json, limitWrites } from "@/lib/api";
import { canHostMeetings, canHostGuest, canSeeNote, canManageMeeting, guestsOf, suggestSlots, sendProposal, confirmMeeting, cleanPlaceUrl } from "@/lib/meetings";

const ROLE_NAME: Record<string, string> = { leader: "과장", vice_leader: "부과장", member: "과원" };

function serialize(m: any, user: any) {
  const host = m.hostId, guest = m.guestId;
  return {
    id: String(m._id),
    host: { id: String(host?._id ?? host), name: host?.name ?? "", role: host?.role ?? "" },
    guest: { id: String(guest?._id ?? guest), name: guest?.name ?? "", role: guest?.role ?? "" },
    status: m.status,
    slots: (m.slots ?? []).map((s: Date) => new Date(s).toISOString()),
    durationMin: m.durationMin ?? 60,
    place: m.place ?? "",
    placeUrl: m.placeUrl ?? "",
    startAt: m.startAt ? new Date(m.startAt).toISOString() : null,
    endAt: m.endAt ? new Date(m.endAt).toISOString() : null,
    wantsOther: !!m.wantsOther,
    otherNote: m.otherNote ?? "",
    note: canSeeNote(user, m) ? m.note ?? "" : null, // 면담받은 사람에게는 메모를 보내지 않는다
    doneAt: m.doneAt ? new Date(m.doneAt).toISOString() : null,
    // 확인 — 웹에서 봤는지 / 누가 시간을 정했는지 / 정한 시간을 상대가 확인했는지
    seenAt: m.seenAt ? new Date(m.seenAt).toISOString() : null,
    confirmedBy: m.confirmedBy ?? null,
    confirmedAt: m.confirmedAt ? new Date(m.confirmedAt).toISOString() : null,
    ackAt: m.ackAt ? new Date(m.ackAt).toISOString() : null,
    dayOkAt: m.dayOkAt ? new Date(m.dayOkAt).toISOString() : null, // 당일 "변동 없어요"
    dayChangeAt: m.dayChangeAt ? new Date(m.dayChangeAt).toISOString() : null, // 당일 "바꿔야 해요"
    canManage: canManageMeeting(user, m),
    isGuest: String(guest?._id ?? guest) === user.id,
    createdAt: m.createdAt,
  };
}

// GET /api/meetings — 면담 현황
//  · 과장·부과장: 내가 면담할 사람 + 내 면담 (과장은 우리 과 부과장 → 과원 면담도)
//  · 누구나: 내가 받은 면담 (시간 고르기)
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();

  const or: any[] = [{ guestId: user.id }, { hostId: user.id }];
  if (user.role === "leader" && user.teamId) or.push({ teamId: user.teamId }); // 과장은 우리 과 면담 전부
  if (user.role === "admin") or.push({});
  const since = new Date(Date.now() - 365 * 86_400_000);
  // 면담받는 사람이 이 화면을 열면 '확인함' 표시 (면담 잡은 사람 화면에 👀)
  await Meeting.updateMany({ guestId: user.id, status: { $in: ["proposed", "confirmed"] }, seenAt: null }, { $set: { seenAt: new Date() } });
  const list: any[] = await Meeting.find({ $or: or, $and: [{ $or: [{ status: { $in: ["proposed", "confirmed"] } }, { updatedAt: { $gte: since } }] }] })
    .populate("hostId", "name role").populate("guestId", "name role")
    .sort({ startAt: -1, createdAt: -1 }).limit(500).lean();

  const guests = await guestsOf(user);
  // 과장 — 부과장들 (부과장 → 과원 면담을 함께 본다)
  const vices: any[] = user.role === "leader" && user.teamId
    ? await User.find({ teamId: user.teamId, status: "active", role: "vice_leader" }).select("name").lean() : [];
  const members: any[] = user.role === "leader" && user.teamId
    ? await User.find({ teamId: user.teamId, status: "active", role: "member" }).select("name").sort({ name: 1 }).lean() : [];

  return json({
    canHost: canHostMeetings(user),
    isLeader: user.role === "leader",
    isBoard: ["manager", "deputy", "secretary"].includes(user.role), // 부장단 — 모든 과 사람과 면담
    meId: user.id,
    guests: guests.map((g) => ({ ...g, roleName: ROLE_NAME[g.role] ?? "" })),
    vices: vices.map((v) => ({ id: String(v._id), name: v.name })),
    members: members.map((v) => ({ id: String(v._id), name: v.name })),
    meetings: list.map((m) => serialize(m, user)),
  });
}

// POST /api/meetings — 면담 잡기 { guestId, slots?: ISO[], durationMin?, place?, placeUrl? } (slots가 없으면 비는 시간 추천해서 보냄)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canHostMeetings(user)) return json({ error: "면담은 과장·부과장·부장단이 잡을 수 있어요." }, 403);
  const limited = await limitWrites(`meeting:${user.id}`, 40, 60_000);
  if (limited) return limited;

  const body = await req.json().catch(() => null);
  await connectDB();
  const guest: any = await User.findById(body?.guestId).select("name role teamId status").lean();
  if (!guest || guest.status !== "active" || !canHostGuest(user, guest)) return json({ error: "면담할 수 없는 사람이에요." }, 403);

  const durationMin = Math.min(240, Math.max(15, Number(body?.durationMin) || 60));
  const place = typeof body?.place === "string" ? body.place.trim().slice(0, 120) : "";
  const placeUrl = cleanPlaceUrl(body?.placeUrl);
  let slots: Date[] = Array.isArray(body?.slots)
    ? body.slots.map((s: string) => new Date(s)).filter((d: Date) => !isNaN(d.getTime()) && d.getTime() > Date.now()).slice(0, 5)
    : [];
  // 바로 확정인데 고른 시간이 지났으면 — 다른 시간으로 몰래 정하지 않게 막는다
  if (slots.length === 0 && body?.confirm === true) return json({ error: "지난 시간으로는 정할 수 없어요. 시간을 다시 골라 주세요." }, 400);
  if (slots.length === 0) slots = await suggestSlots(user.id, String(guest._id), durationMin);
  if (slots.length === 0) return json({ error: "2주 안에 두 사람이 모두 비는 시간을 못 찾았어요. 시간을 직접 골라 주세요." }, 409);
  slots.sort((a, b) => a.getTime() - b.getTime());

  // 아직 진행 중인 면담이 있으면 그 면담에 새 후보를 보낸다 (중복으로 쌓이지 않게)
  let m: any = await Meeting.findOne({ hostId: user.id, guestId: guest._id, status: "proposed" });
  if (m) {
    m.slots = slots; m.durationMin = durationMin; m.place = place; m.placeUrl = placeUrl; m.wantsOther = false; m.otherNote = ""; m.seenAt = null;
    await m.save();
  } else {
    m = await Meeting.create({ teamId: guest.teamId, hostId: user.id, byBoard: !["leader", "vice_leader"].includes(user.role), guestId: guest._id, slots, durationMin, place, placeUrl }); // 면담받는 사람의 과 (부장단 면담도 그 과로)
  }
  // confirm: true — 묻지 않고 첫 후보 시각으로 바로 정한다 (이미 말로 정한 경우)
  if (body?.confirm === true) {
    await confirmMeeting(m, slots[0], user);
    return json({ id: String(m._id), confirmed: true }, 201);
  }
  await sendProposal(m, { id: user.id, name: user.name ?? "" });
  return json({ id: String(m._id), slots: slots.map((s) => s.toISOString()) }, 201);
}
