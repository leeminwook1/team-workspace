import { connectDB } from "@/lib/mongodb";
import { Reservation } from "@/models/Reservation";
import { Resource } from "@/models/Resource";
import "@/models/User";
import "@/models/Team";
import { json, requireActiveUser } from "@/lib/api";

// GET /api/reservations/requests — 장비 대여 요청
//  · incoming: 우리 과 장비로 들어온 승인 대기 요청 (과장·관리자만 — 승인할 수 있는 것)
//  · mine: 내가 보낸 요청 (대기 중 + 최근 14일 안에 승인·거절된 것)
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();

  let incoming: any[] = [];
  if (user.role === "admin" || (user.role === "leader" && user.teamId)) {
    const ownQ = user.role === "admin" ? { ownerTeamId: { $ne: null } } : { ownerTeamId: user.teamId };
    const ids = ((await Resource.find(ownQ).select("_id").lean()) as any[]).map((r) => r._id);
    incoming = await Reservation.find({ status: "pending", resourceId: { $in: ids } })
      .populate("resourceId", "name").populate("reservedBy", "name").populate("teamId", "name color")
      .sort({ startAt: 1 }).limit(100).lean();
  }
  const mine: any[] = await Reservation.find({
    reservedBy: user.id,
    $or: [{ status: "pending" }, { status: { $in: ["rejected"] }, decidedAt: { $gte: new Date(Date.now() - 14 * 86_400_000) } }],
  }).populate("resourceId", "name ownerTeamId").populate("decidedBy", "name").sort({ startAt: 1 }).limit(50).lean();

  const row = (r: any) => ({
    id: String(r._id),
    resource: r.resourceId ? { id: String(r.resourceId._id), name: r.resourceId.name } : null,
    by: r.reservedBy?.name ? { id: String(r.reservedBy._id), name: r.reservedBy.name } : null,
    team: r.teamId?.name ? { id: String(r.teamId._id), name: r.teamId.name, color: r.teamId.color } : null,
    startAt: r.startAt, endAt: r.endAt, note: r.note ?? "", status: r.status,
    decidedBy: r.decidedBy?.name ?? null,
  });
  return json({ incoming: incoming.map(row), mine: mine.map(row) });
}
