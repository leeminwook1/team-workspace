import { connectDB } from "@/lib/mongodb";
import { MemberProfile } from "@/models/MemberProfile";
import { requireActiveUser, json, limitWrites } from "@/lib/api";
import { birthError } from "@/lib/birthday";
import { touchChanged } from "@/lib/changes";

// PUT /api/me/birthday — 내 생일만 저장 { birth: {month, day, year?, lunar} | null, quiet }. 과장이 적은 다른 정보는 여기서 보이지도 바뀌지도 않는다
export async function PUT(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  { const no = await limitWrites(`my-birthday:${user.id}`, 20, 10 * 60 * 1000); if (no) return no; }
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return json({ error: "잘못된 요청입니다." }, 400);
  const birth = b.birth ? { month: b.birth.month, day: b.birth.day, year: b.birth.year ?? null, lunar: b.birth.lunar === true } : { month: null, day: null, year: null, lunar: false };
  if (b.birth) { const why = birthError(birth); if (why) return json({ error: why }, 400); }
  await MemberProfile.updateOne({ userId: user.id }, { $set: { ...birth, quiet: b.quiet === true, updatedBy: user.id } }, { upsert: true });
  await touchChanged("user");
  return json({ saved: true });
}
