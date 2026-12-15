import { connectDB } from "@/lib/mongodb";
import { DatePoll } from "@/models/DatePoll";
import { User } from "@/models/User";
import { requireActiveUser, json, limitWrites } from "@/lib/api";
import { rsvpTargetIds } from "@/lib/rsvp";
import { cleanPlaceUrl } from "@/lib/meetings";
import { touchChanged } from "@/lib/changes";
import {
  canCreatePoll, canManagePoll, computeBusy, picksOf, tally, answered, sendPollRequests, candLabel,
} from "@/lib/datePolls";

function serialize(p: any, user: any, names: Map<string, string>) {
  const targets = (p.targets ?? []).map(String);
  return {
    id: String(p._id),
    title: p.title, location: p.location ?? "", locationUrl: p.locationUrl ?? "", note: p.note ?? "", durationMin: p.durationMin ?? 120,
    candidates: (p.candidates ?? []).map((c: any) => ({ start: new Date(c.start).toISOString(), allDay: !!c.allDay, label: candLabel(c) })),
    status: p.status, decidedIdx: p.decidedIdx ?? null, taskId: p.taskId ? String(p.taskId) : null,
    deadline: p.deadline ? new Date(p.deadline).toISOString() : null,
    createdBy: { id: String(p.createdBy?._id ?? p.createdBy), name: p.createdBy?.name ?? "" },
    createdAt: p.createdAt,
    tally: tally(p),
    // 사람 × 날짜 표 — 이름순
    people: targets.map((id: string) => ({
      id, name: names.get(id) ?? "?", picks: picksOf(p, id), answered: answered(p, id),
      busy: (p.busy ?? []).find((b: any) => String(b.userId) === id)?.idx ?? [],
    })).sort((a: any, b: any) => a.name.localeCompare(b.name, "ko")),
    mine: targets.includes(user.id) ? picksOf(p, user.id) : null,
    canManage: canManagePoll(user, p),
  };
}

// GET /api/polls — 우리 과 날짜 정하기 (진행 중 + 최근 60일)
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const since = new Date(Date.now() - 60 * 86_400_000);
  const or: any[] = [{ targets: user.id }];
  if (user.teamId) or.push({ teamId: user.teamId });
  if (user.role === "admin") or.push({});
  const list: any[] = await DatePoll.find({ $or: or, $and: [{ $or: [{ status: "open" }, { updatedAt: { $gte: since } }] }] })
    .populate("createdBy", "name").sort({ status: 1, createdAt: -1 }).limit(50).lean();
  const ids = Array.from(new Set(list.flatMap((p) => (p.targets ?? []).map(String))));
  const names = new Map(((await User.find({ _id: { $in: ids } }).select("name").lean()) as any[]).map((u) => [String(u._id), u.name]));
  const canCreate = canCreatePoll(user);
  // 만들 때 "우리 과 N명에게 물어봐요" 안내용
  const teamSize = canCreate ? (await rsvpTargetIds([String(user.teamId)])).length : 0;
  return json({ canCreate, teamSize, meId: user.id, polls: list.map((p) => serialize(p, user, names)) });
}

// POST /api/polls — { title, candidates: [{ start, allDay }], durationMin?, location?, note?, deadline? }
// 묻는 사람 = 우리 과 과원 전체 (과장·부과장 포함)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canCreatePoll(user)) return json({ error: "과에 속한 사람만 만들 수 있어요." }, 403);
  const limited = await limitWrites(`poll:${user.id}`, 10, 60_000);
  if (limited) return limited;

  const body = await req.json().catch(() => null);
  const title = typeof body?.title === "string" ? body.title.trim().slice(0, 120) : "";
  if (!title) return json({ error: "모임 이름을 적어 주세요." }, 400);
  const candidates = (Array.isArray(body?.candidates) ? body.candidates : [])
    .map((c: any) => ({ start: new Date(c?.start), allDay: !!c?.allDay }))
    .filter((c: any) => !isNaN(c.start.getTime()) && c.start.getTime() > Date.now() - 86_400_000)
    .sort((a: any, b: any) => a.start.getTime() - b.start.getTime())
    .filter((c: any, i: number, arr: any[]) => i === 0 || c.start.getTime() !== arr[i - 1].start.getTime()) // 같은 시각 두 번은 하나로
    .slice(0, 10);
  if (candidates.length < 2) return json({ error: "후보 날짜를 2개 이상 넣어 주세요." }, 400);
  const durationMin = Math.min(720, Math.max(15, Number(body?.durationMin) || 120));
  const deadline = body?.deadline ? new Date(body.deadline) : null;
  if (deadline && !isNaN(deadline.getTime()) && deadline.getTime() < Date.now()) return json({ error: "응답 마감이 이미 지났어요." }, 400);

  await connectDB();
  const targets = await rsvpTargetIds([String(user.teamId)]);
  const busy = await computeBusy(targets, candidates, durationMin);
  const p: any = await DatePoll.create({
    teamId: user.teamId, createdBy: user.id, title,
    location: typeof body?.location === "string" ? body.location.trim().slice(0, 120) : "",
    locationUrl: cleanPlaceUrl(body?.locationUrl),
    note: typeof body?.note === "string" ? body.note.trim().slice(0, 500) : "",
    durationMin, candidates, targets, busy,
    deadline: deadline && !isNaN(deadline.getTime()) ? deadline : null,
  });
  await sendPollRequests(p, targets.filter((t) => t !== user.id), user.name ?? "");
  await touchChanged("poll");
  return json({ id: String(p._id) }, 201);
}
