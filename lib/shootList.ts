import { Task } from "@/models/Task";
import { Category } from "@/models/Category";
import { User } from "@/models/User";
import { BOARD_ROLES, canViewAllTeams, type SessionUser } from "./permissions";
import { teamFilter } from "./scope";
import { visibleDepts } from "./dept";
import { SHOOT_CAT_QUERY } from "./pipeline";
import { defaultFormat, shootFileName, shootWhen } from "./shootRecord";

// 촬영 목록 조건 — 화면(/shoots)과 엑셀(/api/shoots/export)이 같은 것을 보게 한 곳에서 만든다
export type ShootParams = { q?: string; who?: string; period?: string; team?: string; page?: string };
export const PERIODS: Record<string, string> = { past: "지난 촬영", upcoming: "다가오는 촬영", "3m": "최근 3개월", year: "올해", lastyear: "작년", all: "전체 기간" };
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** 볼 수 없는 사람이면 null */
export async function shootQuery(user: SessionUser, sp: ShootParams) {
  // 촬영 목록은 촬영 진행을 쓰는 과(사진과)만 — 다른 과 일정·사람은 나오지 않는다
  const isOrg = canViewAllTeams(user);
  const pipeDepts = (await visibleDepts(user)).filter((d) => d.features.pipeline);
  const depts = pipeDepts.map((d) => ({ id: d.id, name: d.name, color: d.color }));
  const stepsBy = new Map(pipeDepts.map((d) => [d.id, d.pipelineSteps]));
  const deptIds = depts.map((d) => d.id);
  if (!isOrg && !deptIds.includes(String(user.teamId))) return null;
  const team = isOrg && deptIds.includes(sp.team ?? "") ? sp.team! : null;
  const base = teamFilter(user, "teamIds", team);
  // 과원은 자기 과(= 사진과), 부장단·관리자는 고른 과 또는 촬영 과 전체
  const scope = base && (isOrg && !team ? { teamIds: { $in: deptIds } } : base);
  const q = (sp.q ?? "").trim().slice(0, 60);
  const who = /^[0-9a-f]{24}$/i.test(sp.who ?? "") ? sp.who! : "";
  const period = PERIODS[sp.period ?? ""] ? sp.period! : "past"; // 기본: 지금까지 한 촬영
  const page = Math.max(1, Math.min(200, Number(sp.page) || 1));

  const shootCats = (await Category.find(SHOOT_CAT_QUERY).select("_id").lean()).map((c: any) => c._id);
  const and: any[] = [{ $or: [{ categoryId: { $in: shootCats } }, { "pipeline.on": true }, { "teamPipes.on": true }] }];
  if (scope) and.push(scope);
  else and.push({ _id: null }); // 볼 수 있는 과가 없음

  const now = new Date();
  const kstYear = new Date(now.getTime() + 9 * 3600_000).getUTCFullYear();
  const yearStart = (y: number) => new Date(Date.UTC(y, 0, 1) - 9 * 3600_000);
  if (period === "past") and.push({ startDate: { $lte: now } });
  if (period === "upcoming") and.push({ endDate: { $gte: now } });
  if (period === "3m") and.push({ startDate: { $gte: new Date(now.getTime() - 92 * 86_400_000), $lte: now } });
  if (period === "year") and.push({ startDate: { $gte: yearStart(kstYear), $lt: yearStart(kstYear + 1) } });
  if (period === "lastyear") and.push({ startDate: { $gte: yearStart(kstYear - 1), $lt: yearStart(kstYear) } });
  if (who) and.push({ assignees: who });
  if (q) {
    // 제목·장소·내용, 또는 촬영자 이름
    const re = new RegExp(esc(q), "i");
    const named = (await User.find({ name: re }).select("_id").lean()).map((u: any) => u._id);
    and.push({ $or: [{ title: re }, { location: re }, { description: re }, ...(named.length ? [{ assignees: { $in: named } }] : [])] });
  }
  const filter = { $and: and };
  return { isOrg, depts, stepsBy, deptIds, team, q, who, period, page, now, filter };
}

/** 촬영자로 보여 줄 사람 — 촬영 과 사람 + 부장단 (협업 일정에 들어간 다른 과 담당자는 빼고) */
export async function crewOf(deptIds: string[]): Promise<Set<string>> {
  return new Set(((await User.find({ $or: [{ teamId: { $in: deptIds } }, { role: { $in: BOARD_ROLES } }] }).select("_id").lean()) as any[]).map((u) => String(u._id)));
}

export const SHEET_HEAD = ["과", "행사내용(제목)", "날짜, 요일, 시간, 장소, 주최", "주요설명, 파일형식, 촬영자, 편집자", "첨부파일 명"];
export const SHEET_MAX = 3000;
/** 엑셀 줄 — 제출하던 시트와 같은 5칸, 날짜 순 */
export async function shootSheet(user: SessionUser, sp: ShootParams): Promise<{ name: string; rows: string[][] } | null> {
  const c = await shootQuery(user, sp);
  if (!c) return null;
  const [list, crew] = await Promise.all([
    Task.find(c.filter).sort({ startDate: 1 }).limit(SHEET_MAX).select("title startDate endDate allDay location assignees teamIds shoot").populate("assignees", "name").lean() as Promise<any[]>,
    crewOf(c.deptIds),
  ]);
  const names = new Map(c.depts.map((d) => [d.id, d.name])), mine = c.team ?? (c.isOrg ? null : String(user.teamId));
  const join = (a: (string | undefined | false)[]) => a.map((x) => (x || "").trim()).filter(Boolean).join(", ");
  const rows = list.map((t) => {
    const dept = mine ? names.get(mine) ?? "" : Array.from(new Set((t.teamIds ?? []).map((x: any) => names.get(String(x))).filter(Boolean))).join("·");
    const r = t.shoot ?? {}, people = (t.assignees ?? []).filter((u: any) => u && crew.has(String(u._id))).map((u: any) => u.name).join(" ");
    return [dept, t.title, join([shootWhen(t), t.location, r.host]), join([r.summary, r.format || defaultFormat(dept), people, r.editor && `편집 ${r.editor}`]), shootFileName(t, r.hidden)];
  });
  const label = mine ? names.get(mine) : c.depts.length === 1 ? c.depts[0].name : "전체";
  return { name: `촬영목록_${label}_${PERIODS[c.period]}`.replace(/\s+/g, ""), rows };
}
