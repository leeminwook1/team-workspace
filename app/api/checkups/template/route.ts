import { Types } from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { CheckupTemplate } from "@/models/CheckupTemplate";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { canHostCheckups, cleanItems } from "@/lib/checkups";
import { getDepts } from "@/lib/dept";

// PUT /api/checkups/template — 내 점검 항목 양식 저장 (점검하는 사람마다 따로)
//  { items: string[] }                    공통 — 모든 점검에
//  { byTeam?: { [과 id]: string[] } }      과별로 더하는 항목 — 그 과 사람을 점검할 때만
export async function PUT(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canHostCheckups(user)) return json({ error: "점검을 잡을 수 있는 직급이 아니에요." }, 403);
  const limited = await limitWrites(`checkuptpl:${user.id}`, 30, 60_000);
  if (limited) return limited;
  const b = await req.json().catch(() => null);
  const items = cleanItems(b?.items);
  const valid = new Set((await getDepts()).map((d) => d.id));
  const byTeam = Object.entries(b?.byTeam && typeof b.byTeam === "object" ? b.byTeam : {})
    .filter(([id]) => valid.has(id))
    .map(([id, v]) => ({ teamId: new Types.ObjectId(id), items: cleanItems(v) }))
    .filter((x) => x.items.length);
  await connectDB();
  // 화면에는 지금 점검할 사람이 있는 과만 나온다 — 요청에 없는 과(과장 공석 등)의 항목은 지우지 않고 그대로
  const sent = new Set(Object.keys(b?.byTeam && typeof b.byTeam === "object" ? b.byTeam : {}));
  const old: any = await CheckupTemplate.findOne({ hostId: user.id }).select("byTeam").lean();
  for (const x of old?.byTeam ?? []) if (x?.teamId && !sent.has(String(x.teamId)) && (x.items ?? []).length) byTeam.push({ teamId: x.teamId, items: x.items });
  await CheckupTemplate.updateOne({ hostId: user.id }, { $set: { items, byTeam } }, { upsert: true });
  return json({ items, byTeam: Object.fromEntries(byTeam.map((x) => [String(x.teamId), x.items])) });
}
