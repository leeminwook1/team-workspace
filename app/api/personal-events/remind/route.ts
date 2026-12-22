import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { PeRemind } from "@/models/PeRemind";
import { PersonalEvent } from "@/models/PersonalEvent";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { notify } from "@/lib/notify";
import { logActivity } from "@/lib/activity";

// POST /api/personal-events/remind { userIds?: string[], period?: string, message?: string }
// 과장이 우리 과 부과장·과원에게 "개인 일정을 등록해 주세요" 알림을 보낸다 (앱 알림 + 텔레그램).
// userIds를 안 주면 우리 과 부과장·과원 모두. 다른 과 사람·과장·부장단은 넣어도 걸러진다.
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (user.role !== "leader" || !user.teamId) return json({ error: "과장만 보낼 수 있어요." }, 403);
  const limited = await limitWrites(`peremind:${user.id}`, 5, 60_000);
  if (limited) return limited;
  const b = await req.json().catch(() => null);
  const period = typeof b?.period === "string" ? b.period.trim().slice(0, 30) : "";
  const message = typeof b?.message === "string" ? b.message.trim().slice(0, 300) : "";
  const picked: string[] | null = Array.isArray(b?.userIds) ? b.userIds.filter((x: unknown): x is string => typeof x === "string" && /^[0-9a-f]{24}$/i.test(x)).slice(0, 200) : null;
  await connectDB();
  const q: any = { teamId: user.teamId, status: "active", role: { $in: ["vice_leader", "member"] }, _id: { $ne: user.id } };
  if (picked) q._id = { $in: picked, $ne: user.id };
  const targets: any[] = await User.find(q).select("_id").lean();
  if (targets.length === 0) return json({ error: "받을 사람을 골라 주세요." }, 400);
  await notify(targets.map((t) => t._id), {
    type: "info",
    title: `📅 개인 일정을 등록해 주세요 — ${user.name ?? ""} 과장`,
    body: [
      period ? `${period} 개인 일정을 내 캘린더에 올려 주세요.` : "개인 일정을 내 캘린더에 올려 주세요.",
      message,
      "일정 담당자를 정하고 면담·모임 날짜를 잡을 때 참고해요.",
    ].filter(Boolean).join("\n"),
    link: "/personal",
  });
  await PeRemind.create({ teamId: user.teamId, byId: user.id, period, userIds: targets.map((t) => t._id) });
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "user", targetTitle: `개인 일정 등록 요청 ${targets.length}명` });
  return json({ sent: targets.length });
}

// GET /api/personal-events/remind — 가장 최근 요청(2주 안)과 그 뒤 누가 개인 일정을 올렸는지 (과장·부과장)
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!["leader", "vice_leader"].includes(user.role) || !user.teamId) return json({ last: null });
  await connectDB();
  const last: any = await PeRemind.findOne({ teamId: user.teamId, createdAt: { $gte: new Date(Date.now() - 14 * 86_400_000) } }).sort({ createdAt: -1 }).lean();
  if (!last) return json({ last: null });
  const people: any[] = await User.find({ _id: { $in: last.userIds }, status: "active", teamId: user.teamId }).select("name").sort({ name: 1 }).lean();
  const added: any[] = await PersonalEvent.aggregate([
    { $match: { userId: { $in: people.map((p) => p._id) }, createdAt: { $gte: last.createdAt } } },
    { $group: { _id: "$userId", n: { $sum: 1 } } },
  ]);
  const nOf = new Map(added.map((a) => [String(a._id), a.n]));
  return json({ last: { at: last.createdAt, period: last.period ?? "", people: people.map((p) => ({ id: String(p._id), name: p.name, added: nOf.get(String(p._id)) ?? 0 })) } });
}
