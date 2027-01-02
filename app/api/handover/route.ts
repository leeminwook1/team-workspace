import { z } from "zod";
import { connectDB } from "@/lib/mongodb";
import { requireActiveUser, json, limitWrites } from "@/lib/api";
import { applyHandover, canHandoverIn, handoverList, handoverPeople, type HandoverKind } from "@/lib/handover";
import { logActivity } from "@/lib/activity";
import { notify } from "@/lib/notify";

export const maxDuration = 60;

const oid = z.string().regex(/^[0-9a-f]{24}$/i);
const KIND: Record<HandoverKind, string> = { task: "일정", todo: "TODO", sent: "맡긴 TODO 확인", event: "프로젝트", reservation: "장비 예약", resource: "장비 담당" };

// GET /api/handover?team=&from= — 그 과 사람, from이 있으면 그 사람이 맡은 남은 일
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const sp = new URL(req.url).searchParams;
  const team = oid.safeParse(sp.get("team")), from = sp.get("from");
  if (!team.success || (from && !oid.safeParse(from).success)) return json({ error: "잘못된 요청입니다." }, 400);
  await connectDB();
  if (!(await canHandoverIn(user, team.data))) return json({ error: "인수인계는 과장·부과장(우리 과)과 부장단이 할 수 있어요." }, 403);
  const people = await handoverPeople(team.data);
  if (!from) return json({ people });
  if (!people.some((p) => p.id === from)) return json({ error: "이 과 사람이 아니에요." }, 404);
  return json({ people, ...(await handoverList(user, team.data, from)) });
}

const schema = z.object({ team: oid, from: oid, to: oid, keys: z.array(z.string().max(120)).min(1, "넘길 일을 골라 주세요.").max(1000), note: z.string().trim().max(500).optional().default("") });

// POST /api/handover — 고른 일을 넘기고, 받는 사람(과 넘긴 사람)에게 알림 한 통
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);
  const d = parsed.data;
  await connectDB();
  if (!(await canHandoverIn(user, d.team))) return json({ error: "인수인계는 과장·부과장(우리 과)과 부장단이 할 수 있어요." }, 403);
  const limited = await limitWrites(`handover:${user.id}`, 20, 60_000);
  if (limited) return limited;
  if (d.from === d.to) return json({ error: "넘기는 사람과 받는 사람이 같아요." }, 400);
  const people = await handoverPeople(d.team);
  const from = people.find((p) => p.id === d.from), to = people.find((p) => p.id === d.to);
  if (!from || !to || !to.active) return json({ error: "같은 과의 활성 계정에게만 넘길 수 있어요." }, 400);

  const r = await applyHandover(user, d.team, d.from, to, d.keys);
  if (r.moved.length) {
    const by = new Map<string, number>();
    for (const m of r.moved) by.set(KIND[m.kind], (by.get(KIND[m.kind]) ?? 0) + 1);
    const sum = Array.from(by, ([k, n]) => `${k} ${n}건`).join(" · ");
    const names = r.moved.slice(0, 5).map((m) => `• ${m.group ? `${m.group} — ` : ""}${m.title}`).join("\n") + (r.moved.length > 5 ? `\n외 ${r.moved.length - 5}건` : "");
    const body = `${sum}\n${names}${d.note ? `\n💬 ${d.note}` : ""}`;
    if (to.id !== user.id) await notify([to.id], { type: "handover", title: `🤝 ${from.name}님의 일을 이어받았어요`, body, link: "/home" });
    if (from.active && from.id !== user.id) await notify([from.id], { type: "handover", title: `🤝 맡은 일을 ${to.name}님에게 넘겼어요`, body, link: "/home" });
    await logActivity({ actorId: user.id, actorName: user.name, action: "update", targetType: "user", targetTitle: `${from.name} → ${to.name}`, meta: { detail: `인수인계 — ${sum}` } });
  }
  return json({ moved: r.moved.length, failed: r.failed.map((f) => ({ key: f.key, title: f.title })), gone: r.gone });
}
