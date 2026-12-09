import { User } from "@/models/User";
import { expandWeekly } from "./weeklyBusy";

/** 여러 사람의 고정 일정 구간 — userId → 구간들 */
export async function weeklyBusyOf(userIds: string[], from: Date, to: Date): Promise<Map<string, { start: Date; end: Date; label: string }[]>> {
  const us: any[] = await User.find({ _id: { $in: userIds }, "weeklyBusy.0": { $exists: true } }).select("weeklyBusy").lean();
  return new Map(us.map((u) => [String(u._id), expandWeekly(u.weeklyBusy ?? [], from, to)]));
}
