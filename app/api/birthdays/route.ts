import { connectDB } from "@/lib/mongodb";
import { MemberProfile } from "@/models/MemberProfile";
import { User } from "@/models/User";
import { requireActiveUser, json } from "@/lib/api";
import { canSeeBirthdays, canViewAllTeams } from "@/lib/permissions";
import { visibleDepts } from "@/lib/dept";
import { daysTo, nextBirthday, todayKst } from "@/lib/birthday";

export const dynamic = "force-dynamic";

// GET /api/birthdays — 과원 기본정보와 다가오는 생일. 부장단·관리자는 모든 과, 과장은 자기 과만
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canSeeBirthdays(user)) return json({ error: "부장단과 과장만 볼 수 있어요." }, 403);
  await connectDB();
  const all = canViewAllTeams(user);
  const depts = (await visibleDepts(user)).filter((d) => all || d.id === String(user.teamId));
  const users: any[] = await User.find({ status: "active", role: { $ne: "admin" }, teamId: { $in: depts.map((d) => d.id) } }).select("name role teamId").sort({ name: 1 }).lean();
  const profiles = new Map(((await MemberProfile.find({ userId: { $in: users.map((u) => u._id) } }).lean()) as any[]).map((p) => [String(p.userId), p]));
  const today = todayKst();
  const people = users.map((u) => {
    const p = profiles.get(String(u._id)), birth = p?.month && p?.day ? { month: p.month, day: p.day, year: p.year ?? null, lunar: !!p.lunar } : null;
    const on = birth && nextBirthday(birth, today), me = String(u._id) === user.id;
    const prep = on && !me ? (p.prep ?? []).find((x: any) => x.on === on) : null; // 내 생일 준비 상황은 보이지 않게
    return {
      id: String(u._id), name: u.name, role: u.role, teamId: String(u.teamId), me, birth, on, left: on ? daysTo(today, on) : null, quiet: !!p?.quiet,
      mbti: p?.mbti ?? "", personality: p?.personality ?? "", likes: p?.likes ?? "", dislikes: p?.dislikes ?? "", memo: me ? "" : p?.memo ?? "",
      done: prep?.done ?? [], note: prep?.note ?? "",
    };
  });
  return json({ today, depts: depts.map((d) => ({ id: d.id, name: d.name, color: d.color })), people });
}
