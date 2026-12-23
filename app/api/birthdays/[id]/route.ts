import { connectDB } from "@/lib/mongodb";
import { MemberProfile } from "@/models/MemberProfile";
import { User } from "@/models/User";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canSeeBirthdayOf, canSeeBirthdays, type SessionUser } from "@/lib/permissions";
import { birthError, PREP_KEYS } from "@/lib/birthday";
import { getDeptById } from "@/lib/dept";
import { touchChanged } from "@/lib/changes";

async function guard(user: SessionUser, id: string) {
  if (!canSeeBirthdays(user)) return json({ error: "부장단과 과장만 쓸 수 있어요." }, 403);
  await connectDB();
  const t: any = await User.findOne({ _id: id, status: "active", role: { $ne: "admin" } }).select("teamId").lean();
  const dept = t && (await getDeptById(t.teamId ? String(t.teamId) : null));
  // 다른 과 사람인지도 알려주지 않는다. 테스트과는 관리자와 그 과만
  if (!t || !canSeeBirthdayOf(user, t.teamId ? String(t.teamId) : null) || (dept?.isTest && user.role !== "admin" && String(user.teamId) !== dept.id)) return json({ error: "사람을 찾을 수 없어요." }, 404);
  return null;
}
const text = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");

// PUT /api/birthdays/:userId — 기본정보 저장 (부장단·그 과 과장). 활동 로그에는 남기지 않는다(개인 정보)
export async function PUT(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  { const no = await guard(user, params.id); if (no) return no; }
  const b = await req.json().catch(() => null);
  if (!b || typeof b !== "object") return json({ error: "잘못된 요청입니다." }, 400);
  let birth: Record<string, unknown> = { month: null, day: null, year: null, lunar: false };
  if (b.birth) {
    birth = { month: b.birth.month, day: b.birth.day, year: b.birth.year ?? null, lunar: b.birth.lunar === true };
    const why = birthError(birth as any);
    if (why) return json({ error: why }, 400);
  }
  const mbti = text(b.mbti, 4).toUpperCase();
  if (mbti && !/^[EI][SN][TF][JP]$/.test(mbti)) return json({ error: "MBTI는 ENFP처럼 네 글자로 적어 주세요." }, 400);
  const self = params.id === user.id;
  await MemberProfile.updateOne({ userId: params.id }, { $set: {
    ...birth, quiet: b.quiet === true, mbti, personality: text(b.personality, 300), likes: text(b.likes, 300), dislikes: text(b.dislikes, 300),
    ...(self ? {} : { memo: text(b.memo, 500) }), updatedBy: user.id,
  } }, { upsert: true });
  await touchChanged("user");
  return json({ saved: true });
}

// PATCH /api/birthdays/:userId — 생일 준비 체크 { on, key, done } 또는 메모 { on, note }
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  { const no = await guard(user, params.id); if (no) return no; }
  if (params.id === user.id) return json({ error: "내 생일 준비는 다른 분이 챙겨요." }, 403);
  const b = await req.json().catch(() => null);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b?.on ?? "") || (b.key !== undefined ? !PREP_KEYS.includes(b.key) : typeof b.note !== "string")) return json({ error: "잘못된 요청입니다." }, 400);
  // 여럿이 동시에 눌러도 서로 덮어쓰지 않게 항목 하나만 바꾼다
  await MemberProfile.updateOne({ userId: params.id, "prep.on": { $ne: b.on } }, { $push: { prep: { $each: [{ on: b.on, done: [], note: "" }], $slice: -10 } } });
  const r = await MemberProfile.updateOne({ userId: params.id, "prep.on": b.on }, b.key !== undefined
    ? { [b.done ? "$addToSet" : "$pull"]: { "prep.$.done": b.key } } : { $set: { "prep.$.note": text(b.note, 300) } });
  if (!r.matchedCount) return json({ error: "생일을 먼저 적어 주세요." }, 404);
  await touchChanged("user");
  return json({ saved: true });
}
