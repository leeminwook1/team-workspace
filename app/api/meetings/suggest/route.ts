import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { requireActiveUser, json } from "@/lib/api";
import { canHostGuest, suggestSlots } from "@/lib/meetings";

// GET /api/meetings/suggest?guest=&duration= — 두 사람 모두 비는 후보 시간 (보내기 전에 미리 보기·고치기용)
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const sp = new URL(req.url).searchParams;
  await connectDB();
  const guest: any = await User.findById(sp.get("guest")).select("role teamId status").lean().catch(() => null);
  if (!guest || guest.status !== "active" || !canHostGuest(user, guest)) return json({ error: "면담할 수 없는 사람이에요." }, 403);
  const duration = Math.min(240, Math.max(15, Number(sp.get("duration")) || 60));
  const slots = await suggestSlots(user.id, String(guest._id), duration);
  return json({ slots: slots.map((s) => s.toISOString()) });
}
