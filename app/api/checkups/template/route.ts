import { connectDB } from "@/lib/mongodb";
import { CheckupTemplate } from "@/models/CheckupTemplate";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { canHostCheckups, cleanItems } from "@/lib/checkups";

// PUT /api/checkups/template — 내 점검 항목 저장 { items: string[] } (점검하는 사람마다 따로)
export async function PUT(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canHostCheckups(user)) return json({ error: "점검을 잡을 수 있는 직급이 아니에요." }, 403);
  const limited = await limitWrites(`checkuptpl:${user.id}`, 30, 60_000);
  if (limited) return limited;
  const b = await req.json().catch(() => null);
  const items = cleanItems(b?.items);
  await connectDB();
  await CheckupTemplate.updateOne({ hostId: user.id }, { $set: { items } }, { upsert: true });
  return json({ items });
}
