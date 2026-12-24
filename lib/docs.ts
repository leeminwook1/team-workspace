import { z } from "zod";
import { DocTemplate } from "@/models/DocTemplate";
import { canSeeTeams, isBoardRole, isDeptLead, type SessionUser } from "./permissions";
import { seesProposed } from "./certainty";

// 회의록·업무 보고 공용 — 기본 양식, 기간 계산, 권한

export type DocKind = "minutes" | "daily" | "weekly" | "monthly";
export type ReportKind = "daily" | "weekly" | "monthly";
export const DOC_KINDS: DocKind[] = ["minutes", "daily", "weekly", "monthly"];
export const KIND_LABEL: Record<DocKind, string> = { minutes: "회의록", daily: "일간 보고", weekly: "주간 보고", monthly: "월간 보고" };

/** 처음 쓸 때 넣는 기본 양식 — 관리자 > 양식 관리에서 바꿀 수 있다 */
const DEFAULTS: { kind: DocKind; name: string; sections: [string, string][] }[] = [
  { kind: "minutes", name: "정기 회의", sections: [
    ["안건", "오늘 다룰 안건을 한 줄씩"],
    ["논의 내용", "안건별로 나온 이야기"],
    ["결정 사항", "정해진 것 — 누가 봐도 알 수 있게"],
    ["할 일", "할 일 · 담당 · 기한 (예: 포스터 시안 · 홍길동 · 12/15)"],
    ["다음 회의", "일시·장소·안건"],
  ] },
  { kind: "minutes", name: "행사 준비 회의", sections: [
    ["행사 개요", "행사명·일시·장소·규모"],
    ["과별 역할", "과마다 맡은 일"],
    ["준비 현황", "지금까지 된 것 / 남은 것"],
    ["결정 사항", ""],
    ["할 일", "할 일 · 담당 · 기한"],
  ] },
  { kind: "daily", name: "일간 업무 보고", sections: [
    ["오늘 한 일", "촬영·행사·회의 등 오늘 한 업무"],
    ["내일 할 일", ""],
    ["이슈·건의", "막힌 일, 도움이 필요한 일 (없으면 비워 두기)"],
  ] },
  { kind: "weekly", name: "과 업무현황 양식지", sections: [
    ["지난주 진행사항", "지난주 일~토 일정 — 달력에서 채워져요"],
    ["금주 진행예정사항", "이번 주 일~토 — 행사·분류별로 묶어 채워져요. 운영·공모전 등은 직접 적어요"],
    ["업무분장", "과원별 맡은 일 — 행사 할 일·TODO에서 채워져요"],
    ["과장님 FB", ""],
    ["인원 특이사항", "연차·출장 등 특이사항"],
  ] },
  { kind: "weekly", name: "주간 업무 보고", sections: [
    ["이번 주 주요 업무", "주요 일정·성과"],
    ["다음 주 계획", ""],
    ["이슈·건의", ""],
    ["지원 요청", "다른 과·부장단에 필요한 것"],
  ] },
  { kind: "monthly", name: "월간 업무 보고", sections: [
    ["이번 달 성과", "주요 행사·촬영·결과물"],
    ["다음 달 계획", ""],
    ["과 운영 현황", "인원·장비·예산 등"],
    ["이슈·건의", ""],
  ] },
];

let seeded = false;
/** 양식이 하나도 없는 종류에는 기본 양식을 넣는다 (한 번만) */
export async function ensureTemplates() {
  if (seeded) return;
  for (const d of DEFAULTS) {
    const has = await DocTemplate.exists({ kind: d.kind });
    if (has) continue;
    const sameKind = DEFAULTS.filter((x) => x.kind === d.kind);
    await DocTemplate.insertMany(sameKind.map((x, i) => ({ kind: x.kind, name: x.name, isDefault: i === 0, order: i, sections: x.sections.map(([title, hint]) => ({ title, hint })) })));
  }
  seeded = true;
}

/** 양식 관리 — 부장단·관리자 */
export function canManageTemplates(u: SessionUser) {
  return u.status === "active" && (u.role === "admin" || isBoardRole(u.role));
}
/** 모든 과의 회의록·보고를 보는 사람 */
export function seesAllDocs(u: SessionUser) {
  return u.role === "admin" || isBoardRole(u.role);
}

/* ── 기간 (한국 시간) ── */
const kst = (d: Date) => new Date(d.getTime() + 9 * 3600_000);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
/** 지금(또는 date)이 속한 기간 키 */
export function periodOf(kind: ReportKind, date = new Date()): string {
  const k = kst(date);
  if (kind === "daily") return ymd(k);
  if (kind === "monthly") return ymd(k).slice(0, 7);
  const dow = (k.getUTCDay() + 6) % 7; // 월=0
  return ymd(new Date(k.getTime() - dow * 86400_000));
}
export function validPeriod(kind: ReportKind, p: string) {
  if (kind === "monthly") return /^\d{4}-(0[1-9]|1[0-2])$/.test(p);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p) || isNaN(Date.parse(p))) return false;
  return kind === "daily" || new Date(`${p}T00:00:00Z`).getUTCDay() === 1;
}

/** 이 보고를 볼 수 있나 — 본인, 같은 과 과장·부과장, 부장단·관리자 */
export function canSeeReport(u: SessionUser, r: { userId: any; teamId: any }) {
  if (String(r.userId) === u.id || seesAllDocs(u)) return true;
  return isDeptLead(u.role) && !!u.teamId && String(r.teamId) === String(u.teamId);
}

/** 회의록을 볼 수 있나 — 부장단·관리자 전체, 그 과 사람, 참석자, 작성자 */
export function canSeeMinutes(u: SessionUser, m: { teamId: any; attendeeIds?: any[]; createdBy: any }) {
  if (seesAllDocs(u) || String(m.createdBy) === u.id) return true;
  if ((m.attendeeIds ?? []).some((a) => String(a?._id ?? a) === u.id)) return true;
  return !!m.teamId && !!u.teamId && String(m.teamId?._id ?? m.teamId) === String(u.teamId);
}
/** 회의록 수정·삭제 — 작성자, 부장단·관리자, 그 과 과장·부과장 */
export function canEditMinutes(u: SessionUser, m: { teamId: any; createdBy: any }) {
  if (seesAllDocs(u) || String(m.createdBy) === u.id) return true;
  return isDeptLead(u.role) && !!m.teamId && String(m.teamId?._id ?? m.teamId) === String(u.teamId);
}

/* ── 양식 입력 검사·직렬화 ── */
export const sectionsSchema = z.array(z.object({ title: z.string().trim().min(1, "항목 이름을 적어 주세요").max(60), hint: z.string().max(300).optional().default("") })).min(1, "항목을 하나 이상 두세요").max(20);
export const serializeTemplate = (t: any) => ({ id: String(t._id), kind: t.kind, name: t.name, isDefault: !!t.isDefault, sections: (t.sections ?? []).map((s: any) => ({ title: s.title, hint: s.hint ?? "" })), updatedAt: t.updatedAt });

/* ── 회의록·보고 입력 ── */
export const filledSectionsSchema = z.array(z.object({ title: z.string().trim().min(1).max(60), body: z.string().max(8000).optional().default("") }));
export const minutesSchema = z.object({
  title: z.string().trim().min(1, "회의 제목을 적어 주세요").max(120),
  date: z.string().refine((v) => !isNaN(Date.parse(v)), "회의 날짜를 골라 주세요"),
  location: z.string().max(120).optional().default(""),
  teamId: z.string().regex(/^[0-9a-f]{24}$/i).nullable().optional(),
  templateName: z.string().max(60).optional().default(""),
  attendeeIds: z.array(z.string().regex(/^[0-9a-f]{24}$/i)).max(80).optional().default([]),
  attendeesFrom: z.array(z.string().regex(/^[0-9a-f]{24}$/i)).max(200).optional(), // 고치기 — 화면이 처음 본 참석자
  guests: z.string().max(300).optional().default(""),
  sections: filledSectionsSchema.max(100), // 여럿이 양식으로 적으면 한 회의록에 덧붙는다 (lib/minutesLines.ts mergeSections)
  taskId: z.string().regex(/^[0-9a-f]{24}$/i).nullable().optional(), // 달력 일정에서 쓴 회의록
  rev: z.number().int().min(0).optional(), // 고치기 — 화면이 본 번호 (그사이 바뀌었으면 거절)
});
export function serializeMinutes(m: any, u: SessionUser, brief = false) {
  return {
    id: String(m._id), title: m.title, date: m.date, location: m.location ?? "",
    team: m.teamId?._id ? { id: String(m.teamId._id), name: m.teamId.name, color: m.teamId.color } : null,
    templateName: m.templateName ?? "",
    attendees: (m.attendeeIds ?? []).filter((a: any) => a?.name).map((a: any) => ({ id: String(a._id), name: a.name })),
    guests: m.guests ?? "",
    author: m.createdBy?.name ? { id: String(m.createdBy._id), name: m.createdBy.name } : null,
    sections: brief ? undefined : (m.sections ?? []).map((s: any) => ({ title: s.title, body: s.body ?? "" })),
    taskId: m.taskId ? String(m.taskId) : null,
    preview: brief ? [...(m.lines ?? []).map((l: any) => l.text), ...(m.sections ?? []).map((s: any) => s.body)].filter(Boolean).join(" · ").slice(0, 140) : undefined,
    count: brief ? { decision: (m.lines ?? []).filter((l: any) => l.kind === "decision").length, todo: (m.lines ?? []).filter((l: any) => l.kind === "todo").length, all: (m.lines ?? []).length } : undefined,
    finished: !!m.finishedAt, rev: m.rev ?? 0,
    canEdit: canEditMinutes(u, { teamId: m.teamId?._id ?? m.teamId, createdBy: m.createdBy?._id ?? m.createdBy }),
    updatedAt: m.updatedAt,
  };
}

/** 달력 일정에서 회의록 — 이 일정을 볼 수 있나 (그 과 사람·부장단·관리자·담당자·참석 확인 대상, 제안 일정은 볼 수 있는 사람만) */
export function canSeeTaskForMinutes(u: SessionUser, t: { teamIds?: any[]; assignees?: any[]; rsvp?: any; createdBy?: any; certainty?: string | null }) {
  if (t.certainty === "proposed" && !seesProposed(u) && String(t.createdBy?._id ?? t.createdBy) !== u.id) return false;
  const isTarget = (t.rsvp?.targets ?? []).some((x: any) => String(x) === u.id) || (t.assignees ?? []).some((a: any) => String(a?._id ?? a) === u.id);
  return isTarget || canSeeTeams(u, (t.teamIds ?? []).map(String));
}
/** 이 일정에 쓴 회의록 중 내가 볼 수 있는 것 — 일정당 하나씩 (못 보는 다른 과 회의록이 있다고 막히지 않게) */
export async function visibleMinutesForTask(u: SessionUser, taskId: any) {
  const { Minutes } = await import("@/models/Minutes");
  const list: any[] = await Minutes.find({ taskId, deletedAt: null }).select("_id teamId attendeeIds createdBy").lean();
  return list.find((m) => canSeeMinutes(u, m)) ?? null;
}
