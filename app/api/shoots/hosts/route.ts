import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { json, requireActiveUser } from "@/lib/api";
import { teamFilter } from "@/lib/scope";

// GET /api/shoots/hosts — 우리 과가 전에 적은 주최 (많이 쓴 순, 입력할 때 골라 넣는 목록)
export async function GET() {
  const { user, error } = await requireActiveUser(); if (error) return error;
  await connectDB();
  const scope = teamFilter(user);
  if (!scope) return json({ hosts: [] });
  const list: any[] = await Task.find({ ...scope, deletedAt: null, "shoot.host": { $nin: ["", null] } }).select("shoot.host").sort({ startDate: -1 }).limit(500).lean();
  const n = new Map<string, number>();
  for (const t of list) n.set(t.shoot.host, (n.get(t.shoot.host) ?? 0) + 1);
  return json({ hosts: Array.from(n.entries()).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([h]) => h) });
}
