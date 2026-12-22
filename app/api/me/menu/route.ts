import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { json, requireActiveUser } from "@/lib/api";
import { cleanHiddenNav, NAV_DEFS } from "@/lib/nav";
import { canHideOwnMenu } from "@/lib/navAccess";

// PATCH /api/me/menu { hidden: string[] } — 내가 숨길 메뉴 (부장단·과장·부과장, 나에게만). 홈처럼 고정 메뉴는 못 숨긴다
export async function PATCH(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canHideOwnMenu(user)) return json({ error: "과원 메뉴는 과장이 과 전체로 정해요." }, 403);
  const body = await req.json().catch(() => null);
  if (!Array.isArray(body?.hidden)) return json({ error: "잘못된 요청입니다." }, 400);
  const fixed = new Set(NAV_DEFS.filter((d) => d.fixed).map((d) => d.href));
  const hidden = cleanHiddenNav(body.hidden).filter((h) => !fixed.has(h));
  await connectDB();
  await User.updateOne({ _id: user.id }, hidden.length ? { $set: { myHiddenNav: hidden } } : { $unset: { myHiddenNav: 1 } });
  return json({ ok: true, hidden });
}
