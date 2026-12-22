import { connectDB } from "@/lib/mongodb";
import { Checkup } from "@/models/Checkup";
import { Directive } from "@/models/Directive";
import "@/models/User";
import "@/models/Team";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { canHostCheckups, createCheckups, guestsOf, kstDate, serializeCheckup, templateFull, usesCheckups } from "@/lib/checkups";
import { getDepts } from "@/lib/dept";
import { logActivity } from "@/lib/activity";

// GET /api/checkups — 내가 하는·받는 점검 (예정 전부 + 지난 120일). 관리자는 전체
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!usesCheckups(user) && user.role !== "admin") return json({ error: "점검을 쓰지 않는 직급이에요." }, 403);
  await connectDB();
  const since = new Date(Date.now() - 120 * 86_400_000);
  const mine = user.role === "admin" ? {} : { $or: [{ hostId: user.id }, { guestId: user.id }] };
  const list: any[] = await Checkup.find({ ...mine, status: { $ne: "cancelled" }, startAt: { $gte: since } })
    .populate({ path: "hostId", select: "name role teamId", populate: { path: "teamId", select: "name" } })
    .populate({ path: "guestId", select: "name role teamId", populate: { path: "teamId", select: "name" } })
    .sort({ startAt: 1 }).limit(500).lean();
  // 점검에서 내린 TODO
  const dirs: any[] = list.length ? await Directive.find({ checkupId: { $in: list.map((c) => c._id) } }).select("title dueDate status checkupId").sort({ createdAt: 1 }).lean() : [];
  const todosOf = new Map<string, any[]>();
  for (const d of dirs) todosOf.set(String(d.checkupId), [...(todosOf.get(String(d.checkupId)) ?? []), { id: String(d._id), title: d.title, dueDate: d.dueDate, status: d.status }]);
  const canHost = canHostCheckups(user);
  const guests = canHost ? await guestsOf(user) : [];
  // 양식의 과 목록 — 내가 점검하는 사람들의 과 (과 순서대로)
  const deptIds = new Set(guests.map((g) => g.deptId).filter(Boolean));
  return json({
    meId: user.id, canHost, guests,
    template: canHost ? await templateFull(user.id) : { items: [], byTeam: {} },
    depts: canHost ? (await getDepts()).filter((d) => deptIds.has(d.id)).map((d) => ({ id: d.id, name: d.name, color: d.color })) : [],
    checkups: list.map((c) => serializeCheckup(c, user, todosOf.get(String(c._id)) ?? [])),
  });
}

// POST /api/checkups — 점검 잡기 { guestId, date: "YYYY-MM-DD", time: "HH:mm", durationMin, place, weeks }
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canHostCheckups(user)) return json({ error: "점검을 잡을 수 있는 직급이 아니에요." }, 403);
  const limited = await limitWrites(`checkup:${user.id}`, 20, 60_000);
  if (limited) return limited;
  const b = await req.json().catch(() => null);
  if (!b || typeof b.guestId !== "string" || !/^[0-9a-f]{24}$/i.test(b.guestId)) return json({ error: "점검할 사람을 골라 주세요." }, 400);
  const start = kstDate(String(b.date ?? ""), String(b.time ?? ""));
  if (!start) return json({ error: "날짜와 시간을 골라 주세요." }, 400);
  const dur = Math.min(240, Math.max(10, Math.round(Number(b.durationMin) || 30)));
  const place = String(b.place ?? "").trim().slice(0, 120);
  const weeks = Math.min(26, Math.max(1, Math.round(Number(b.weeks) || 1)));
  const r = await createCheckups(user, b.guestId, start, dur, place, weeks);
  if ("error" in r) return json({ error: r.error }, r.status);
  await logActivity({ actorId: user.id, actorName: user.name ?? "", action: "create", targetType: "checkup", targetTitle: `점검 ${weeks > 1 ? `(매주 ${weeks}회)` : ""}`.trim() });
  return json({ ids: r.ids }, 201);
}
