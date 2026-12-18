import { connectDB } from "./mongodb";
import { Team } from "@/models/Team";
import type { SessionUser } from "./permissions";
import { normalizeFields, type FieldKey } from "./fields";
import { cleanHiddenNav } from "./nav";
import { normalizeSteps, type StepKey } from "./pipeline";

// 과(=Team) — 한 사이트에서 여러 과가 함께 쓴다.
// - 과장·부과장·과원은 소속 과 하나(User.teamId)만 보고 등록한다.
// - 부장단·시스템 관리자는 전체 과를 보고, 등록할 때 과를 고른다.
// - 과마다 사진과 맞춤 기능(촬영 진행·과제·행사 포지션·촬영 통계·사진 공모전)을 켜고 끈다.

export const ORG_NAME = "문화부"; // 과들을 묶는 상위 조직 이름 (화면 문구용)
export const APP_NAME = "HCH"; // 한글로는 허브

export type DeptFeatures = { pipeline: boolean; assignments: boolean; eventPositions: boolean; stats: boolean; contests: boolean };
export const FEATURE_KEYS = ["pipeline", "assignments", "eventPositions", "stats", "contests"] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];
export const FEATURE_LABEL: Record<FeatureKey, { label: string; desc: string }> = {
  pipeline: { label: "촬영 진행", desc: "촬영 → 백업 → 셀렉 → 보정 → 보고 단계 관리" },
  assignments: { label: "과제·베스트 컷", desc: "레퍼런스 촬영 과제 출제·제출·베스트 컷" },
  eventPositions: { label: "행사 포지션", desc: "행사 당일 서는 위치(중앙·상수·하수…) 배치" },
  stats: { label: "촬영 통계", desc: "통계 화면에 촬영 건수·보고 소요·사람별 촬영 부담도 보기 (일반 통계는 모든 과)" },
  contests: { label: "공모전·전시", desc: "과 관심 분야(사진·영상·디자인·음악)의 공모전·서울 전시·클래스(강좌·체험) 모아 보기 · 새로 생기면 아침 알림" },
};
const ALL_OFF: DeptFeatures = { pipeline: false, assignments: false, eventPositions: false, stats: false, contests: false };

export type Dept = { id: string; name: string; color: string; features: DeptFeatures; telegramChatId: string; contestFields: FieldKey[]; hiddenNav: string[]; partners: string[]; pipelineSteps: StepKey[]; isTest: boolean };

/** features 필드가 없는 과 = 기본 기능만 (사진과는 scripts/migrate-multi-dept.ts 로 명시적으로 켠다) */
export function normalizeFeatures(f: any): DeptFeatures {
  if (!f || typeof f !== "object") return { ...ALL_OFF };
  return { pipeline: !!f.pipeline, assignments: !!f.assignments, eventPositions: !!f.eventPositions, stats: !!f.stats, contests: !!f.contests };
}

let cache: { at: number; list: Dept[] } | null = null;
const TTL = 30_000;

/** 활성 과 목록 (표시 순서) — 30초 캐시. 과 설정을 바꾸면 invalidateDepts() */
export async function getDepts(): Promise<Dept[]> {
  if (cache && Date.now() - cache.at < TTL) return cache.list;
  await connectDB();
  const ts: any[] = await Team.find({ isActive: true }).sort({ order: 1, createdAt: 1 }).lean();
  const list = ts.map((t) => ({
    id: String(t._id), name: t.name, color: t.color, features: normalizeFeatures(t.features), telegramChatId: t.telegramChatId ?? "",
    contestFields: normalizeFields(t.contestFields, t.name),
    hiddenNav: cleanHiddenNav(t.hiddenNav),
    partners: (t.partners ?? []).map(String) as string[],
    pipelineSteps: normalizeSteps(t.pipelineSteps, t.name),
    isTest: !!t.isTest,
  }));
  // 협력 과 — 따로 정하지 않고 실제 과끼리는 모두 협력 과 (부장단·테스트과 제외).
  // 공동 일정·담당자·장비 대여 요청을 어느 과와도 할 수 있다 (화면에서는 접어 두고 필요할 때 펼친다)
  const real = (d: Dept) => !d.isTest && d.name !== BOARD_TEAM_NAME;
  const realIds = list.filter(real).map((d) => d.id);
  for (const d of list) d.partners = real(d) ? realIds.filter((p) => p !== d.id) : [];
  cache = { at: Date.now(), list };
  return list;
}
/**
 * 화면 목록용 과 — 테스트과는 관리자와 그 과 사람에게만 보인다.
 * (일정 저장·권한 판단 같은 내부 처리는 getDepts 전체를 그대로 쓴다)
 */
export async function visibleDepts(user: Pick<SessionUser, "role" | "teamId">): Promise<Dept[]> {
  return hideTest(await getDepts(), user);
}
export function hideTest<T extends { id: string; isTest?: boolean }>(list: T[], user: Pick<SessionUser, "role" | "teamId">): T[] {
  return list.filter((d) => !d.isTest || user.role === "admin" || String(user.teamId) === d.id);
}
/** 테스트과 id들 — 사람 목록(미제출자·열람 대상)에서 테스트 계정을 빼는 데 쓴다 */
export async function testDeptIds(): Promise<string[]> {
  return (await getDepts()).filter((d) => d.isTest).map((d) => d.id);
}

export function invalidateDepts() {
  cache = null;
}

export async function getDeptById(id: string | null | undefined): Promise<Dept | null> {
  if (!id) return null;
  return (await getDepts()).find((d) => d.id === String(id)) ?? null;
}

/** 부장단 팀 — 부장·총교관·서무의 소속 (권한은 직급으로 정해지고, 소속은 표시·묶음용). 팀이 없거나 꺼져 있으면 null */
export const BOARD_TEAM_NAME = "부장단";
export async function boardTeamId(): Promise<string | null> {
  return (await getDepts()).find((d) => d.name === BOARD_TEAM_NAME)?.id ?? null;
}
/** 직급에 맞는 조직 소속 — 부장단 직급은 부장단 팀, 관리자는 없음 */
export async function orgTeamFor(role: string): Promise<string | null> {
  return ["manager", "deputy", "secretary"].includes(role) ? boardTeamId() : null;
}

/** 조직 역할(부장단·관리자) — 소속 과 없이 전체를 본다 */
export function isOrgUser(user: Pick<SessionUser, "role">) {
  return ["admin", "manager", "deputy", "secretary"].includes(user.role);
}

/** 이 사용자가 쓸 수 있는 기능 — 과원은 소속 과 기준, 부장단·관리자는 어느 과든 켜져 있으면 */
export async function featuresFor(user: Pick<SessionUser, "role" | "teamId">): Promise<DeptFeatures> {
  const depts = await getDepts();
  if (isOrgUser(user)) {
    const f = { ...ALL_OFF };
    for (const d of depts) for (const k of FEATURE_KEYS) if (d.features[k]) f[k] = true;
    return f;
  }
  return (depts.find((d) => d.id === String(user.teamId))?.features) ?? { ...ALL_OFF };
}

/** 이 기능이 켜진 과 id 목록 */
export async function deptIdsWith(feature: FeatureKey): Promise<string[]> {
  return (await getDepts()).filter((d) => d.features[feature]).map((d) => d.id);
}

/** 그 과에 기능이 켜져 있는가 */
export async function deptHas(teamId: string | null | undefined, feature: FeatureKey): Promise<boolean> {
  return !!(await getDeptById(teamId))?.features[feature];
}

/**
 * 새로 등록하는 일정·예약·행사 등의 소속 과.
 * - 과원(과장·부과장 포함): 항상 자기 과 (요청값 무시)
 * - 부장단·관리자: 요청한 과(활성 과만). 없으면 내 소속(부장단 팀), 그것도 없으면 과가 하나뿐일 때 그 과
 * 결정할 수 없으면 null — 호출한 쪽에서 "과를 골라주세요"로 거절
 */
export async function resolveDeptId(user: Pick<SessionUser, "role" | "teamId">, requested?: string | null): Promise<string | null> {
  const depts = await getDepts();
  if (!isOrgUser(user)) {
    return user.teamId && depts.some((d) => d.id === String(user.teamId)) ? String(user.teamId) : null;
  }
  if (requested && depts.some((d) => d.id === String(requested))) return String(requested);
  // 부장단은 과를 안 고르면 부장단 일정으로 (텔레그램 @과명 없이도 등록되게)
  if (user.teamId && depts.some((d) => d.id === String(user.teamId))) return String(user.teamId);
  return depts.length === 1 ? depts[0].id : null;
}
export const PICK_DEPT_MSG = "어느 과 일정인지 골라주세요.";

/**
 * 과별 화면(통계·과원 일정 등)에서 보여줄 과 고르기.
 * - 과원: 자기 과 (기능이 꺼져 있으면 current=null)
 * - 부장단·관리자: 기능이 켜진 과 중 요청한 과, 없으면 내 소속(부장단 등), 그것도 없으면 첫 과
 */
export async function pickDept(user: Pick<SessionUser, "role" | "teamId">, requested?: string | null, feature?: FeatureKey) {
  const all = await getDepts();
  const usable = feature ? all.filter((d) => d.features[feature]) : all;
  if (!isOrgUser(user)) {
    const mine = usable.find((d) => d.id === String(user.teamId)) ?? null;
    return { depts: mine ? [mine] : [], current: mine, isOrg: false };
  }
  const shown = hideTest(usable, user); // 부장단에게 테스트과는 숨김 (관리자는 보임)
  const current = shown.find((d) => d.id === requested) ?? shown.find((d) => d.id === String(user.teamId)) ?? shown[0] ?? null;
  return { depts: shown, current, isOrg: true };
}

/** 과 이름으로 찾기 (텔레그램 @과명) — "사진", "사진과" 모두 매칭 */
export async function deptByName(name: string | null | undefined): Promise<Dept | null> {
  const q = (name ?? "").trim().replace(/^@/, "");
  if (!q) return null;
  const all = await getDepts();
  return all.find((d) => d.name === q) ?? all.find((d) => d.name.replace(/과$/, "") === q.replace(/과$/, "")) ?? null;
}

/**
 * 공모전·전시에서 이 사용자가 볼 분야.
 * - 과원: 소속 과의 관심 분야 (공모전 기능이 꺼져 있으면 빈 배열)
 * - 부장단·관리자: 공모전 기능을 켠 모든 과의 분야 합집합
 */
export async function contestFieldsFor(user: Pick<SessionUser, "role" | "teamId">): Promise<FieldKey[]> {
  const depts = (await getDepts()).filter((d) => d.features.contests);
  const mine = isOrgUser(user) ? depts : depts.filter((d) => d.id === String(user.teamId));
  return Array.from(new Set(mine.flatMap((d) => d.contestFields)));
}
