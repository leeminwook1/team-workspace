import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { requireActiveUser, json } from "@/lib/api";
import { GUIDE_IDS } from "@/lib/guides";

// PATCH /api/me/guide — 처음 쓰는 사람 안내 (lib/guides.ts)
//  { seen: "<안내 id>" } 본 안내 저장 · { startDone: true } 홈 시작하기 카드 닫기
//  { off: true|false } 안내 모두 끄기·켜기 · { reset: true } 처음부터 다시 (본 것·닫은 것 지우고 켜기)
export async function PATCH(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") return json({ error: "잘못된 요청입니다." }, 400);

  await connectDB();
  if (body.reset === true) {
    await User.updateOne({ _id: user.id }, { $set: { "guide.seen": [], "guide.startDone": false, "guide.off": false } });
    return json({ ok: true });
  }
  const set: Record<string, boolean> = {};
  if (typeof body.off === "boolean") set["guide.off"] = body.off;
  if (body.startDone === true) set["guide.startDone"] = true;
  const seen = typeof body.seen === "string" && GUIDE_IDS.includes(body.seen) ? body.seen : null;
  if (!seen && Object.keys(set).length === 0) return json({ error: "잘못된 요청입니다." }, 400);
  await User.updateOne({ _id: user.id }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(seen ? { $addToSet: { "guide.seen": seen } } : {}) });
  return json({ ok: true });
}
