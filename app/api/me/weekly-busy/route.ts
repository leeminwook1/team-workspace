import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { requireActiveUser, json } from "@/lib/api";
import { canViewPersonalCalendar } from "@/lib/permissions";
import { cleanWeeklyBusy } from "@/lib/weeklyBusy";

export const dynamic = "force-dynamic";

// GET /api/me/weekly-busy?userId= — 고정 일정(매주 반복) 보기. 다른 사람 것은 개인 캘린더를 볼 수 있을 때만
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const uid = new URL(req.url).searchParams.get("userId") || user.id;
  if (!/^[0-9a-fA-F]{24}$/.test(uid)) return json({ weeklyBusy: [] });

  await connectDB();
  const u: any = await User.findById(uid).select("teamId role weeklyBusy").lean();
  if (!u) return json({ weeklyBusy: [] });
  if (uid !== user.id && !canViewPersonalCalendar(user, { id: uid, teamId: u.teamId ? String(u.teamId) : null, role: u.role })) {
    return json({ weeklyBusy: [] });
  }
  return json({ weeklyBusy: cleanWeeklyBusy(u.weeklyBusy ?? []) });
}

// PUT /api/me/weekly-busy — 내 고정 일정 저장 { weeklyBusy: [{ label, days, start, end }] }
export async function PUT(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  if (!Array.isArray(body?.weeklyBusy)) return json({ error: "잘못된 요청입니다." }, 400);
  const weeklyBusy = cleanWeeklyBusy(body.weeklyBusy);
  await connectDB();
  await User.updateOne({ _id: user.id }, { $set: { weeklyBusy } });
  return json({ weeklyBusy });
}
