import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { Reservation } from "@/models/Reservation";
import "@/models/Resource";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { tellTeamEquip } from "@/lib/equipNotice";

// POST /api/reservations/announce { ids } — 장비 여러 개를 한 번에 예약한 뒤 과원에게 한 통으로 알림
// 내가 방금(10분 안) 한 예약만, 한 번만 (남의 예약·같은 예약으로 알림을 반복해 보내지 못하게)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser(); if (error) return error;
  const slow = await limitWrites(`equipannounce:${user.id}`, 10, 60_000); if (slow) return slow;
  const body = await req.json().catch(() => null);
  const ids: string[] = Array.isArray(body?.ids) ? body.ids.filter((x: unknown) => typeof x === "string" && mongoose.isValidObjectId(x)).slice(0, 60) : [];
  await connectDB();
  const mine: any[] = ids.length ? await Reservation.find({ _id: { $in: ids }, reservedBy: user.id, status: "booked", untold: true, createdAt: { $gte: new Date(Date.now() - 600_000) } }).populate("resourceId", "name").lean() : [];
  if (mine.length === 0) return json({ sent: 0 });
  const took = await Reservation.updateMany({ _id: { $in: mine.map((r) => r._id) }, untold: true }, { $unset: { untold: 1 } });
  if (took.modifiedCount !== mine.length) return json({ sent: 0 }); // 동시에 두 번 불림
  await tellTeamEquip({ what: "borrow", teamId: mine[0].teamId, names: mine.map((r) => r.resourceId?.name ?? "장비"), win: mine[0], title: mine[0].note || undefined, by: user });
  return json({ sent: mine.length });
}
