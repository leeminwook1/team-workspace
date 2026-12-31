import { tooLongReservation, MAX_RESERVATION_DAYS } from "./resourceAccess";
import { connectDB } from "./mongodb";
import { User } from "@/models/User";
import { Team } from "@/models/Team";
import { Category } from "@/models/Category";
import { Task } from "@/models/Task";
import { Resource } from "@/models/Resource";
import { ResourceSet } from "@/models/ResourceSet";
import { KIND_LABEL, RSVP_EMOJI, saveResponse, parseRsvpCode, refreshRsvpMessages, teamOpen, teamOfUser, rsvpTargetsWithTeam, defaultRsvpDeadline, sendRsvpRequest, headsTargets } from "./rsvp";
import { Reservation } from "@/models/Reservation";
import { PersonalEvent } from "@/models/PersonalEvent";
import {
  canCreateTaskInAll, canSeeTeams, canReserve, visibleTeamIds, canChangeStatusAny, canDeleteTaskDoc, canMarkReturned, isTeamRole,
  type SessionUser, type Role,
} from "./permissions";
import { taskWindow, findConflicts, conflictMessage, syncTaskReservations, postCreateGuard, cancelTaskReservations, returnTaskReservations, findUnavailableResources, unavailableMessage } from "./taskReservations";
import { logActivity, reservationLabel } from "./activity";
import { rateLimit, isBlocked, recordFailure } from "./rateLimit";
import { notify } from "./notify";
import { notifyAssigned, notifyTeamNewTasks, notifyAudience } from "./assignNotice";
import { AsyncLocalStorage } from "node:async_hooks";
const fixBtn = (kind: "t" | "p", id: string): TgButton => ({ text: "✏️ 날짜·시간 고치기", data: `fx:${kind}:${id}` }); // lib/tgFix

// 담당자 없이 올린 일정 → 과 전체 '새 일정' 알림. 여러 줄 /일정 은 다 올린 뒤 사람마다 한 번에 묶어서 (요청마다 따로 모으는 저장소)
const teamNoticeBatch = new AsyncLocalStorage<any[]>();
async function teamNotice(task: any, user: SessionUser) {
  if ((task.assignees ?? []).length) return;
  const sink = teamNoticeBatch.getStore();
  if (sink) sink.push(task);
  else await notifyTeamNewTasks([task], user);
}
import { touchChanged } from "./changes";
import { NOT_LINKED, NOT_LINKED_SHORT } from "./tgUser";
import { esc, answerCallback, editTelegramMessage, sendTelegram, enableChatMenu, type TgButton } from "./telegram";
import { setDraft } from "./tgDraft";
import { card } from "./tgCard";
import { kindOf } from "./rsvp";
import { findSimilarTasks } from "./similarTasks";
import { buildWeeklyReport } from "./weeklyReport";
import { defaultReportDue } from "./pipeline";
import { resolveDeptId, deptByName, getDeptById, deptHas, getDepts, boardTeamId } from "@/lib/dept";
import { widenButton } from "./tgWide";
import { ownOrSharedFilter } from "@/lib/scope";
import { certaintyScope } from "./certainty";

// 명령 응답 — 문자열(플레인) 또는 서식·버튼 포함 객체. warn = 등록 안 됨(중복 경고 등)
export type TgReply = string | { text: string; html?: boolean; buttons?: TgButton[][]; warn?: boolean };

// 텔레그램 인바운드 명령 v1 — /일정 /예약 /오늘 /내일 /예약현황 /연동 /도움말
// 시간은 숫자 형식만 지원: 14:00-16:00 또는 14-16

const KST = 9 * 3600_000;

const HELP = `📖 사용법

/일정 제목 날짜 [시간] [옵션] [담당:이름] [장비:이름]
  · 날짜: 7/20, 오늘, 내일, 모레, 금요일, 다음주 화요일, 7/20-7/22(기간)
  · 시간: 14-16, 14:00-16:00, 14시-16시 (없으면 종일)
  · 옵션: #분류 !긴급 !높음 !참석(참석 확인) 장소:내용 @과명(부장단만 — 어느 과 일정인지)
  · 부장단: @전체(모든 과) · @과 @과(여러 과) · !과장(부장단·과장 모임, !부과장 — 부과장까지) · !과장만(참석 확인 없이 과장만 보게)
  · 담당: 장비: 는 맨 뒤에 — 쉼표로 여러 명·여러 개
  · 줄을 바꿔 여러 개 적으면 한 번에 등록 (최대 30건)
  · 우리 과에 비슷한 일정이 이미 있으면 알려줘요 —
    다른 일정이면 제목 앞에 ! 를 붙여 등록 (예: /일정 !국화축제 …)
  예) /일정 노방활동 금요일 14-16 #촬영 담당:이민욱 장비:캐논 R6(7-1)

/개인 제목 날짜 [시간] [장소:내용] — 내 캘린더에만 표시
  · 줄을 바꿔 여러 개 적으면 한 번에 등록 (최대 30건)
  예) /개인 병원 예약 내일 15-16

/예약 장비명[, 장비명2] 날짜 [시간]
  예) /예약 캐논 R6, 배터리(7-1) 내일 14-16

/오늘 · /내일 · /이번주 — 일정 조회 · /달력 — 이번 달 우리 과 달력 그림 · /달력 전체 — 부장단이 전체 과로 올린 일정
/주간보고 — 지난주 촬영 + 이번 주 촬영 예정 (날짜·장소·촬영 인원, 매주 월 09시 과장에게 자동 발송)
/내일정 — 내가 담당인 업무 (번호 표시)
/완료 3 — /내일정의 3번 업무 완료 처리 (제목 일부로도 가능)
/검색 키워드 — 일정 제목 검색
/예약현황 [날짜] — 장비 예약 현황
/빈장비 [날짜] [시간] — 그 시간에 빌릴 수 있는 장비·세트 (세트는 버튼으로 바로 예약)
  예) /빈장비 내일 14-16
/내예약 — 내 장비 예약 (반납·취소 버튼)
/연동 123456 — 계정 연결 (코드는 HCH 설정에서 발급)
/챗아이디 — 이 대화방 챗 ID (팀 그룹방 브리핑 등록용)

📝 /할일 — 받은 TODO (번호 버튼으로 완료)
📤 /지시 할 일 @이름 [날짜] — TODO 보내기 (과장·부과장·부장단)
  예) /지시 연말 사진 정리 @이민욱 @강준혁 12/20
📤 /지시 — (내용 없이) 내가 보낸 TODO 진행 상황 · 누가 했는지
🙋 /응답 — 아직 답 안 한 참석 확인 (버튼으로 답하기)
📊 /참석현황 — 내가 받는 참석 확인: 누가 아직 안 했는지 · 버튼으로 다시 알림
🔎 /점검 — 내가 맡긴 일 중 확인 대기 (다 끝난 TODO·행사 할 일)
💬 /요청 — 나에게 온 확인 요청 (확인됨·답하기)
🔍 /확인 내용 @이름 [날짜] — 확인 요청 보내기 (이름 없으면 내 메모)
🎪 /행사 — 진행 중 행사 D-day·진행·내 할 일
🗣 /면담 — 내 면담
📢 /공지 — 최근 공지
🗒 /일보 내용 — 오늘 일간 보고에 적기

✍️ / 없이 그냥 써도 돼요 (1:1 대화방): "내일 오후 3시~5시 촬영 연습" → 개인·과 일정·촬영 중 골라 등록
  · 줄을 바꿔 여러 개를 보내면 한 번에 등록 · 등록한 뒤 [✏️ 날짜·시간 고치기]로 바로 고쳐요
📸 사진을 보내면 과제로 제출할 수 있어요 (앨범도 가능)
📦 반납 버튼을 누르면 배터리·메모리·이상 유무를 체크하고 반납돼요
🌙 오전 촬영은 전날 저녁, 촬영이 끝나면 진행 버튼(촬영→백업→셀렉→보정→보고)이 와요`;

// ── 파싱 유틸 ──
export type DateRange = { start: { y: number; m: number; d: number }; end: { y: number; m: number; d: number } };

const WEEKDAY_IDX: Record<string, number> = { 일: 0, 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6 };

export function parseOneDate(s: string, now: Date): { y: number; m: number; d: number } | null {
  const kst = new Date(now.getTime() + KST);
  const fromKst = (t: Date) => ({ y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() });
  const plusDays = (n: number) => fromKst(new Date(kst.getTime() + n * 86_400_000));

  if (s === "오늘") return plusDays(0);
  if (s === "내일") return plusDays(1);
  if (s === "모레") return plusDays(2);

  // 요일 — 다가오는 그 요일 (오늘이 그 요일이면 오늘), "다음주 X요일"은 다음 주(월요일 시작)의 그 요일
  let m = s.match(/^(다음주)?([월화수목금토일])요일$/);
  if (m) {
    const target = WEEKDAY_IDX[m[2]];
    const dow = kst.getUTCDay();
    if (m[1]) {
      const daysToNextMon = (8 - dow) % 7 || 7; // 다음 주 월요일까지
      return plusDays(daysToNextMon + ((target + 6) % 7)); // 월=0 … 일=6
    }
    return plusDays((target - dow + 7) % 7);
  }

  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return { y: +m[1], m: +m[2], d: +m[3] };
  m = s.match(/^(\d{1,2})\/(\d{1,2})$/);
  if (m) {
    // 연도 없이 쓴 날짜 — 올해 그 날이 두 달 넘게 지났으면 내년 (12월에 "1/2" → 내년 1월 2일)
    const y = kst.getUTCFullYear();
    const thisYear = Date.UTC(y, +m[1] - 1, +m[2]);
    const today = Date.UTC(y, kst.getUTCMonth(), kst.getUTCDate());
    return { y: thisYear < today - 60 * 86_400_000 ? y + 1 : y, m: +m[1], d: +m[2] };
  }
  return null;
}

export function parseDateToken(s: string, now: Date): DateRange | null {
  // 기간: 7/20-7/22, 금요일-일요일 등 (앞뒤 각각 파싱)
  const rangeMatch = s.match(/^(.+?)-(\d{1,2}\/\d{1,2}|\d{4}-\d{1,2}-\d{1,2}|오늘|내일|모레|(?:다음주)?[월화수목금토일]요일)$/);
  if (rangeMatch && !/^\d{4}-\d{1,2}-\d{1,2}$/.test(s)) {
    const a = parseOneDate(rangeMatch[1], now);
    const b = parseOneDate(rangeMatch[2], now);
    if (a && b) {
      // 12/30-1/2 처럼 해를 넘기는 기간 — 끝이 시작보다 앞이면 끝을 다음 해로
      if (Date.UTC(b.y, b.m - 1, b.d) < Date.UTC(a.y, a.m - 1, a.d)) b.y = a.y + 1;
      return { start: a, end: b };
    }
  }
  const one = parseOneDate(s, now);
  return one ? { start: one, end: one } : null;
}

export function parseTimeToken(s: string): { sh: number; sm: number; eh: number; em: number } | null {
  // 14-16, 14:00-16:00, 14시-16시, 14~16 모두 허용
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?시?[-~](\d{1,2})(?::(\d{2}))?시?$/);
  if (!m) return null;
  const sh = +m[1], sm = +(m[2] ?? 0), eh = +m[3], em = +(m[4] ?? 0);
  if (sh > 23 || eh > 24 || sm > 59 || em > 59) return null;
  return { sh, sm, eh, em };
}

// 꼬리 옵션(담당: 장비:) 추출 — 값에 공백·쉼표가 들어가므로 맨 뒤에 몰아 쓰고,
// 첫 키 등장 위치부터 끝까지를 키별 구간으로 나눈다 (담당·장비 순서는 무관)
function extractTailSections(args: string, keys: string[]): { rest: string; sections: Record<string, string> } {
  const re = new RegExp(`(?:^|\\s)(${keys.join("|")}):`, "g");
  const hits: { key: string; idx: number; valStart: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(args))) hits.push({ key: m[1], idx: m.index, valStart: m.index + m[0].length });
  if (hits.length === 0) return { rest: args, sections: {} };
  const sections: Record<string, string> = {};
  for (let i = 0; i < hits.length; i++) {
    const end = i + 1 < hits.length ? hits[i + 1].idx : args.length;
    sections[hits[i].key] = args.slice(hits[i].valStart, end).trim();
  }
  return { rest: args.slice(0, hits[0].idx).trim(), sections };
}
const splitNames = (s: string | undefined) => (s ?? "").split(",").map((x) => x.trim()).filter(Boolean);

export const ymd = (d: { y: number; m: number; d: number }) =>
  `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
// KST 시각 → UTC Date
export const kstDate = (d: { y: number; m: number; d: number }, h: number, min: number) =>
  new Date(Date.UTC(d.y, d.m - 1, d.d, h, min) - KST);

export const fmtT = (dt: Date) =>
  new Date(dt).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false });

// 등록 답장용 날짜·시간 — "7/20" 또는 "7/20~7/22", "종일" 또는 "14:00-16:00" (KST)
export function whenLabel(startDate: Date, endDate: Date, allDay: boolean) {
  const md = (d: Date) => { const k = new Date(new Date(d).getTime() + KST); return `${k.getUTCMonth() + 1}/${k.getUTCDate()}`; };
  const a = md(startDate), b = md(endDate);
  return { when: a === b ? a : `${a}~${b}`, timeStr: allDay ? "종일" : `${fmtT(startDate)}-${fmtT(endDate)}` };
}

// 장비 이름 매칭 (부분 일치, 대소문자 무시) — /일정 장비: 와 /예약 이 공유. 그 과 장비 + 공용만
async function matchResources(names: string[], teamId: string): Promise<{ picked: { id: string; name: string }[] } | { error: string }> {
  const all: any[] = await Resource.find({ isActive: true, ownerTeamId: { $in: [teamId, null] } }).select("name").lean();
  const sets: any[] = await ResourceSet.find({ teamId: { $in: [teamId, null] } }).select("name resourceIds").lean();
  const picked: { id: string; name: string }[] = [];
  for (const raw of names) {
    // 장비 세트 이름이면 구성 장비로 펼친다 ("세트 1번" 또는 "세트:세트 1번")
    const q = raw.replace(/^세트[:：]\s*/, "");
    const set = sets.find((x) => x.name.toLowerCase() === q.toLowerCase());
    if (set) {
      for (const rid of set.resourceIds ?? []) {
        const r = all.find((x) => String(x._id) === String(rid));
        if (r && !picked.some((p) => p.id === String(r._id))) picked.push({ id: String(r._id), name: r.name });
      }
      continue;
    }
    const hits = all.filter((r) => r.name.toLowerCase().includes(q.toLowerCase()));
    if (hits.length === 0) return { error: `❌ "${q}" 와 일치하는 장비가 없어요.` };
    if (hits.length > 1) {
      const exact = hits.find((r) => r.name.toLowerCase() === q.toLowerCase());
      if (!exact) {
        return { error: `"${q}" 가 여러 개와 일치해요 — 더 구체적으로 써주세요:\n${hits.slice(0, 8).map((r) => `· ${r.name}`).join("\n")}` };
      }
      picked.push({ id: String(exact._id), name: exact.name });
      continue;
    }
    picked.push({ id: String(hits[0]._id), name: hits[0].name });
  }
  return { picked };
}

// 담당자 이름 매칭 (부분 일치, 대소문자 무시) — /일정 담당: 용
// teamId를 주면 그 팀의 활성 소속자만 후보로 삼는다 — 담당자로 타 팀원 주입 방지(웹 API와 동일 정책)
async function matchUsers(names: string[], teamId?: string): Promise<{ picked: { id: string; name: string }[] } | { error: string }> {
  const filter: any = { status: "active" };
  if (teamId) filter.teamId = teamId;
  const all: any[] = await User.find(filter).select("name").lean();
  const picked: { id: string; name: string }[] = [];
  for (const q of names) {
    const hits = all.filter((u) => u.name.toLowerCase().includes(q.toLowerCase()));
    if (hits.length === 0) return { error: `❌ "${q}" 이름의 사용자를 찾을 수 없어요.` };
    if (hits.length > 1) {
      const exact = hits.filter((u) => u.name.toLowerCase() === q.toLowerCase());
      if (exact.length !== 1) {
        return { error: `"${q}" 가 여러 명과 일치해요 — 이름을 정확히 써주세요:\n${hits.slice(0, 8).map((u) => `· ${u.name}`).join("\n")}` };
      }
      picked.push({ id: String(exact[0]._id), name: exact[0].name });
      continue;
    }
    picked.push({ id: String(hits[0]._id), name: hits[0].name });
  }
  // 같은 사람 중복 지정 제거
  const seen = new Set<string>();
  return { picked: picked.filter((p) => !seen.has(p.id) && seen.add(p.id)) };
}

function toSessionUser(u: any): SessionUser {
  return { id: String(u._id), name: u.name, role: (u.role ?? "member") as Role, teamId: u.teamId ? String(u.teamId) : null, status: u.status };
}

// ── 메인 진입점: 명령 처리 → 답장 반환 ──
// fromId: 보낸 사람의 개인 ID (그룹방에서도 개인 계정으로 식별). 생략 시 chatId 사용.

/**
 * "장소:혜화 극장" — 장소는 띄어쓰기가 있어도 다음 표시(날짜·시간·#·@·!) 전까지 한 덩어리로 읽는다.
 * 장소 낱말을 뺀 나머지 토큰과 장소를 돌려준다.
 */
function takeLocation(tokens: string[], now: Date): { tokens: string[]; location: string } {
  const i = tokens.findIndex((t) => t.startsWith("장소:"));
  if (i < 0) return { tokens, location: "" };
  const parts = [tokens[i].slice(3)];
  let j = i + 1;
  for (; j < tokens.length; j++) {
    const t = tokens[j];
    if (/^[#@!]/.test(t) || parseDateToken(t, now) || parseTimeToken(t)) break;
    parts.push(t);
  }
  return { tokens: [...tokens.slice(0, i), ...tokens.slice(j)], location: parts.join(" ").trim() };
}

export async function handleTelegramCommand(chatId: string, text: string, fromId?: string): Promise<TgReply> {
  await connectDB();
  // "다음주 월요일"처럼 띄어 쓴 상대 날짜를 한 토큰으로 정규화
  const trimmed = text.trim()
    .replace(/다음\s?주\s+([월화수목금토일])요일/g, "다음주$1요일")
    .replace(/이번\s?주\s+([월화수목금토일])요일/g, "$1요일");
  const cmdRaw = trimmed.match(/^\S+/)?.[0] ?? trimmed;
  const cmd = cmdRaw.split("@")[0]; // 그룹방에서는 /명령@봇이름 형태로 옴
  const args = trimmed.slice(cmdRaw.length).trim(); // 줄바꿈 보존 — /일정·/개인 여러 줄 일괄 등록용
  const rest = args.split(/\s+/).filter(Boolean);

  // 연동 없이 동작하는 명령
  if (cmd === "/연동" || cmd === "/link") {
    // 그룹방에서 연동하면 그룹 ID가 계정에 붙어 알림이 그룹으로 새므로 차단
    if (fromId && fromId !== chatId) return "🔒 계정 연동은 봇과의 1:1 대화방에서 보내주세요.";
    return linkAccount(chatId, rest[0] ?? "");
  }

  // 이하 명령은 연동된 계정 필요 — 그룹방에서는 보낸 사람(fromId) 기준.
  // 과거에 같은 챗이 여러 계정에 연동됐다면 가장 최근 계정 우선.
  // 연동 안 된 사람에게는 /start·/도움말·/챗아이디를 포함해 무엇이든 같은 짧은 안내만 (검색해서 들어온 외부인에게 기능을 드러내지 않게)
  const personalId = fromId ?? chatId;
  const userDoc: any = await User.findOne({ telegramChatId: personalId, status: "active" }).sort({ updatedAt: -1 }).lean();
  if (!userDoc) return NOT_LINKED;
  const user = toSessionUser(userDoc);
  if (cmd === "/start") return `👋 ${user.name} 님, HCH 알림봇이에요. 명령어 안내는 /도움말`;
  if (cmd === "/도움말" || cmd === "/help") return HELP;
  if (cmd === "/챗아이디" || cmd === "/chatid") {
    return `이 대화방의 챗 ID: ${chatId}\n\n팀 그룹방이라면 관리자가 [관리자 → 팀 관리]에서 이 ID를 등록하면 매일 아침 팀 브리핑이 와요.`;
  }

  try {
    switch (cmd) {
      case "/일정": case "/schedule": {
        const made: any[] = [];
        const r = await teamNoticeBatch.run(made, () => createBatch(args, (line) => createTask(user, line)));
        await notifyTeamNewTasks(made, user);
        return r;
      }
      case "/개인": case "/private": return await createBatch(args, (line) => createPersonalEvent(user, line));
      case "/예약": case "/book": return await createReservation(user, args);
      case "/오늘": case "/today": return await listDay(user, 0);
      case "/내일": case "/tomorrow": return await listDay(user, 1);
      case "/이번주": case "/week": return await listWeek(user);
      case "/달력": case "/month": return await (await import("./tgMonth")).sendMonthCalendar(user, chatId, /^(전체|all)/.test(args.trim()) ? "all" : "mine"); // 이번 달 달력 그림 — 우리 과 / 전체 과 일정
      case "/주간보고": case "/weekly": {
        // 우리 과 (부장단·관리자는 @과명, 없으면 촬영 진행을 쓰는 첫 과 — 부장단 소속은 촬영 과가 아니므로 건너뜀)
        const orgRole = ["admin", "manager", "deputy", "secretary"].includes(user.role);
        const want = (await deptByName(args))?.id ?? (!orgRole ? user.teamId : null) ?? (await getDepts()).find((d) => d.features.pipeline)?.id;
        if (!want || !(await deptHas(want, "pipeline"))) return "주간 촬영 보고는 촬영 진행을 쓰는 과만 볼 수 있어요.";
        if (user.teamId && want !== user.teamId && !["admin", "manager", "deputy", "secretary"].includes(user.role)) return "다른 과 보고는 볼 수 없어요.";
        return { text: await buildWeeklyReport(want), html: true };
      }
      case "/내일정": case "/mytasks": return await listMyTasks(user);
      case "/완료": case "/complete": return await completeMyTask(user, args);
      case "/검색": case "/find": return await searchTasks(user, args);
      case "/예약현황": case "/reservations": return await listReservations(rest[0] ?? "오늘");
      // 동적 import — tgFree가 이 파일의 파서를 쓰므로 순환 참조를 피한다
      case "/빈장비": case "/free": return await (await import("./tgFree")).listFree(user, args);
      case "/내예약": case "/mybookings": return await listMyReservations(user);
      default: {
        // 2차 명령 (/할일·/지시·/응답·/점검·/요청·/확인·/부재·/행사·/면담·/공지·/일보) — 순환 참조를 피해 동적 import
        const more = await (await import("./tgMore")).handleMoreCommand(cmd, user, args, chatId);
        if (more !== null) return more;
        return `모르는 명령이에요: ${cmd}\n\n${HELP}`;
      }
    }
  } catch (e) {
    console.error("[telegram] 명령 처리 오류:", e);
    return "❌ 처리 중 오류가 발생했어요. 잠시 후 다시 시도해주세요.";
  }
}

// ── /연동 ──
async function linkAccount(chatId: string, code: string): Promise<string> {
  if (!/^\d{6}$/.test(code)) return "사용법: /연동 123456 (안내받은 6자리 코드)";
  // 무차별 대입 방어 — 같은 챗에서 10분 내 5회 초과 시 차단
  const rl = await rateLimit(`tglink:${chatId}`, 5, 10 * 60 * 1000);
  if (!rl.ok) return `❌ 시도 횟수를 초과했어요. ${Math.ceil(rl.retryAfterSec / 60)}분 후 다시 시도해주세요.`;
  // 전체 실패 상한 — 텔레그램 계정을 여러 개 써서 대화방별 제한을 우회하는 무차별 대입 차단 (보안 점검 2026-12-15)
  const GLOBAL_KEY = "tglink:all-fail";
  if (await isBlocked(GLOBAL_KEY, 30)) return "❌ 지금은 연동 시도가 너무 많아요. 잠시 후(최대 30분) 다시 시도해주세요.";
  const u: any = await User.findOne({ tgLinkCode: code, tgLinkCodeExp: { $gt: new Date() } });
  if (!u) {
    await recordFailure(GLOBAL_KEY, 30 * 60 * 1000);
    return "❌ 코드가 틀렸거나 만료됐어요 (10분 유효). 다시 발급받아 보내 주세요.";
  }
  // 한 텔레그램 = 한 계정 — 같은 챗이 다른 계정에 남아 있으면 해제 (등록자 오인 방지)
  await User.updateMany({ _id: { $ne: u._id }, telegramChatId: chatId }, { $set: { telegramChatId: "" } });
  u.telegramChatId = chatId;
  u.tgFail = undefined;
  u.tgLinkCode = "";
  u.tgLinkCodeExp = null;
  await u.save();
  await enableChatMenu(chatId); // 명령 메뉴·☰ 버튼은 연동한 대화방에만
  return `✅ 연동 완료! ${u.name} 님, 이제 알림을 여기로 받고 /일정 /예약 명령을 쓸 수 있어요.\n\n${HELP}`;
}

// ── 여러 줄 일괄 등록 — /일정·/개인 을 줄마다 한 건씩 처리 ──
const BATCH_MAX = 30;

/** 여러 줄 한 번에 등록 — "그냥 쓰기" 여러 줄(lib/tgQuick)도 같이 쓴다. 과 '새 일정' 알림은 다 올린 뒤 한 번에 */
export async function createMany(user: SessionUser, text: string, one: (line: string) => Promise<TgReply>): Promise<TgReply> {
  const made: any[] = [];
  const r = await teamNoticeBatch.run(made, () => createBatch(text, one));
  await notifyTeamNewTasks(made, user);
  return r;
}
const TG_TEXT_MAX = 3900; // 텔레그램 메시지 4096자 제한 (여유)
async function createBatch(args: string, one: (line: string) => Promise<TgReply>): Promise<TgReply> {
  // 줄 앞에 명령어를 다시 붙여 보내도 허용 (여러 명령을 통째로 붙여넣는 경우)
  const lines = args.split("\n")
    .map((l) => l.trim().replace(/^\/(일정|schedule|개인|private)(@\S+)?\s+/, ""))
    .filter(Boolean);
  if (lines.length <= 1) return one(lines[0] ?? "");
  if (lines.length > BATCH_MAX) return `❌ 한 번에 최대 ${BATCH_MAX}건까지 등록할 수 있어요. (보낸 건수: ${lines.length}건)\n나눠서 보내주세요.`;

  const parts: string[] = [];
  const undoRows: TgButton[][] = []; // 등록 건 취소 버튼 (4개씩 묶음)
  const joinRows: TgButton[][] = []; // 중복 경고의 참여 버튼 (라벨 그대로 한 줄씩)
  const widenIds: { n: number; id: string }[] = []; // 부장단 일정 → 🏢 전체 과로 바꾸기 (lib/tgWide.ts)
  let ok = 0, warns = 0;
  for (let i = 0; i < lines.length; i++) {
    const r = await one(lines[i]);
    if (typeof r === "string") {
      // 실패 — 안내문이 길 수 있어 첫 줄만 (원문은 플레인이라 이스케이프)
      parts.push(`${i + 1}. ${esc(r.split("\n")[0])}\n   <i>${esc(lines[i])}</i>`);
    } else if (r.warn) {
      // 등록 안 됨 (중복 경고) — 경고·기존 일정 목록만 붙이고, 참여 버튼은 라벨 그대로 전달
      warns++;
      parts.push(`${i + 1}. ${r.text.split("\n\n")[0]}\n   <i>${esc(lines[i])}</i>`);
      joinRows.push(...(r.buttons ?? []));
    } else {
      ok++;
      parts.push(`${i + 1}. ${r.text.split("\n\n💡")[0]}`); // 건마다 붙는 부장단 안내는 빼고 맨 위에 한 번만
      // 버튼은 data로 구분 — 첫 버튼이 취소라고 가정하면 [전체 과로 바꾸기]가 취소 자리에 들어간다
      const all = (r.buttons ?? []).flat();
      const undo = all.find((b) => b.data?.startsWith("undo:") || b.data?.startsWith("pundo:"));
      if (undo) {
        if (undoRows.length === 0 || undoRows[undoRows.length - 1].length >= 4) undoRows.push([]);
        undoRows[undoRows.length - 1].push({ text: `↩ ${i + 1}번 취소`, data: `${undo.data}:b` }); // :b = 묶음 — 취소해도 이 메시지·다른 버튼은 그대로
      }
      const wa = all.find((b) => b.data?.startsWith("wa:"));
      if (wa?.data) widenIds.push({ n: i + 1, id: wa.data.slice(3) });
    }
  }
  // 🏢 전체 과로 바꾸기 — 하나씩(n번) 3개씩 한 줄 + 둘 이상이면 [모두]
  const widenRows: TgButton[][] = [];
  for (let j = 0; j < widenIds.length; j += 3) widenRows.push(widenIds.slice(j, j + 3).map((w) => ({ text: `🏢 ${w.n}번 전체 과로`, data: `wa:${w.id}:b` })));
  if (widenIds.length > 1) widenRows.push([{ text: `🏢 ${widenIds.length}건 모두 전체 과로`, data: `wab:${widenIds[0].id}:${widenIds[widenIds.length - 1].id}` }]);
  const buttons = [...joinRows, ...widenRows, ...undoRows];
  const head = (ok === lines.length
    ? `📦 <b>${lines.length}건 모두 등록 완료</b>`
    : `📦 <b>${lines.length}건 중 ${ok}건 등록</b> — 실패한 줄만 고쳐서 다시 보내면 돼요.${
        warns > 0 ? "\n중복 경고(⚠️)는 같은 일정이면 버튼으로 참여, 다른 일정이면 제목 앞에 ! 를 붙여 주세요." : ""
      }`) + (widenIds.length ? `\n💡 ${widenIds.length === ok ? "모두" : `${widenIds.map((w) => `${w.n}번`).join("·")}은`} 부장단 일정으로 올렸어요. 과들도 알아야 하면 아래 <b>🏢</b> 버튼으로 하나씩 또는 한 번에 바꿔요.` : "");
  // 건수가 많으면 4096자 제한에 걸리지 않게 줄인다 — 먼저 각 항목을 첫 줄만, 그래도 길면 뒤를 생략 (항목 경계에서만 자름: HTML 태그 보존)
  let body = parts.join("\n\n");
  if (head.length + body.length > TG_TEXT_MAX) body = parts.map((p) => p.split("\n")[0]).join("\n");
  if (head.length + body.length > TG_TEXT_MAX) {
    const short = parts.map((p) => p.split("\n")[0]);
    const kept: string[] = [];
    let len = head.length + 40;
    for (const line of short) {
      if (len + line.length + 1 > TG_TEXT_MAX) break;
      kept.push(line); len += line.length + 1;
    }
    body = `${kept.join("\n")}\n… 외 ${short.length - kept.length}건 (웹 달력에서 확인)`;
  }
  return { text: `${head}\n\n${body}`, html: true, buttons: buttons.length > 0 ? buttons : undefined };
}

// ── /일정 ──
async function createTask(user: SessionUser, args: string): Promise<TgReply> {
  if (!args) {
    return `📝 이렇게 보내면 바로 등록돼요 (복사해서 수정):

/일정 주간회의 내일 14-16
/일정 노방활동 7/20 14시-16시 #촬영
/일정 워크숍 7/20-7/22

뒤에 붙이는 옵션 (모두 선택)
· #분류 · !긴급 · !높음 · 장소:2층
· 담당:이름,이름2 — 담당자 지정 (알림도 감)
· 장비:캐논 R6, 배터리 — 장비 예약도 함께

부장단 — 여러 과에 일정 하나로
· @전체 — 모든 과 · @사진과 @음향과 — 고른 과만
· !참석 — 참석 확인(과별로 모아 봄) · !과장 — 부장단·과장만 (!부과장 — 부과장까지) · !과장만 — 참석 확인 없이 부장단·과장만 보게 (!부과장만)
예) /일정 연말 감사 모임 12/20 19-21 @전체 !참석

여러 개를 한 번에 (줄바꿈, 최대 30건)
/일정 주간회의 내일 14-16
회식 금요일 18-21 장소:역전할머니
워크숍 7/20-7/22`;
  }
  const now = new Date();

  // 담당:·장비: 는 값에 공백·쉼표가 들어가므로 맨 뒤에서 통째로 추출
  const tail = extractTailSections(args, ["장비", "담당"]);
  args = tail.rest;
  const equipNames = splitNames(tail.sections["장비"]);
  const assigneeNames = splitNames(tail.sections["담당"]);

  const loc = takeLocation(args.split(/\s+/), now);
  const tokens = loc.tokens;

  let date: DateRange | null = null;
  let time: ReturnType<typeof parseTimeToken> = null;
  let teamName = "", catName = "", priority = "normal", location = loc.location;
  const teamNames: string[] = []; // @과 여러 개 (부장단 — 여러 과에 일정 하나로)
  let wideAll = false, rsvpOn = false, audience: "" | "heads" | "leads" = "";
  const titleParts: string[] = [];

  for (const t of tokens) {
    if (!date && (date = parseDateToken(t, now))) continue;
    if (!time && (time = parseTimeToken(t))) continue; // 시간은 날짜 앞뒤 어디든 OK
    if (t === "@전체" || t === "@전체과" || t === "@모든과") { wideAll = true; continue; }
    if (t.startsWith("@")) { teamName = teamName || t.slice(1); teamNames.push(t.slice(1)); continue; }
    // !참석·!과장·!부과장 — 첫 단어면 "!제목"(중복 무시 강제 등록)일 수 있어 옵션으로 보지 않는다
    if (t === "!참석" && t !== tokens[0]) { rsvpOn = true; continue; }
    if (t === "!과장" && t !== tokens[0]) { audience = "heads"; rsvpOn = true; continue; }
    if (t === "!부과장" && t !== tokens[0]) { audience = "leads"; rsvpOn = true; continue; }
    // !과장만·!부과장만 — 참석 확인 없이 부장단·과장(·부과장)만 보는 일정 (안내 알림만)
    if (t === "!과장만" && t !== tokens[0]) { audience = "heads"; continue; }
    if (t === "!부과장만" && t !== tokens[0]) { audience = "leads"; continue; }
    if (t.startsWith("#")) { catName = t.slice(1); continue; }
    if (t === "!긴급") { priority = "urgent"; continue; }
    if (t === "!높음") { priority = "high"; continue; }
    if (t.startsWith("장소:")) { location = t.slice(3); continue; }
    titleParts.push(t);
  }
  let title = titleParts.join(" ").trim();
  // 제목 앞 ! = 중복 경고 무시하고 강제 등록
  let force = false;
  if (title.startsWith("!")) { force = true; title = title.slice(1).trim(); }
  if (!title) return "❌ 제목이 없어요.\n예) /일정 주간회의 내일 14:00-15:00";
  if (!date) return "❌ 날짜를 못 찾았어요. 7/20, 2026-07-20, 오늘, 내일 형식으로 써주세요.";
  if (time && time.eh * 60 + time.em <= time.sh * 60 + time.sm) return "❌ 종료 시각이 시작보다 빨라요.";
  // @과명 — 부장단·관리자가 어느 과 일정인지 지정 (과원은 무시하고 자기 과)

  // 카테고리
  let categoryId: string | null = null;
  let catWarn = "";
  if (catName) {
    const cat: any = await Category.findOne({ name: catName, isActive: true, ...ownOrSharedFilter(user, "teamId") }).lean();
    if (cat) categoryId = String(cat._id);
    else {
      // 없는 분류여도 실패시키지 않는다 — 분류 없이 올리고 알려 준다
      const have: any[] = await Category.find({ isActive: true, ...ownOrSharedFilter(user, "teamId") }).select("name").limit(12).lean();
      catWarn = `⚠ "#${esc(catName)}" 분류가 없어 분류 없이 올렸어요.${have.length ? ` (있는 분류: ${have.map((c) => `#${esc(c.name)}`).join(" ")})` : ""}`;
      catName = "";
    }
  }

  const allDay = !time;
  const startDate = allDay ? new Date(ymd(date.start)) : kstDate(date.start, time!.sh, time!.sm);
  // 기간(다중일) + 시간 지정이면 종료일은 date.end 기준 — 예전엔 date.start를 써서
  // "7/20-7/22 14-16"이 7/20 하루로만 저장되고 답장은 3일로 안내되던 불일치를 수정
  const endDate = allDay ? new Date(ymd(date.end)) : kstDate(date.end, time!.eh, time!.em);

  const reply = await createTaskCore(user, {
    title, startDate, endDate, allDay, priority, location, categoryId, catLabel: catName, teamName,
    assigneeNames, equipNames, force, wideAll, teamNames, rsvpOn, audience,
  });
  if (!catWarn) return reply;
  return typeof reply === "string" ? `${reply}

${catWarn}` : { ...reply, text: `${reply.text}

${catWarn}` };
}

// 일정 생성 본체 — /일정 파서와 "그냥 쓰기"(자연어) 등록이 같이 쓴다. 날짜는 이미 UTC Date로 계산된 값.
export async function createTaskCore(user: SessionUser, f: {
  title: string; startDate: Date; endDate: Date; allDay: boolean;
  priority?: string; location?: string; categoryId?: string | null; catLabel?: string;
  assigneeNames?: string[]; equipNames?: string[]; force?: boolean; pipelineOn?: boolean; teamName?: string;
  wideAll?: boolean; teamNames?: string[]; rsvpOn?: boolean; audience?: "" | "heads" | "leads"; // 부장단 — 전체 과·여러 과·부장단+과장 모임 / 누구나 — !참석
}): Promise<TgReply> {
  // 부장단·관리자: @전체 / @과 여러 개 / !과장 — 웹의 🏢 전체 과·여러 과·참석 대상과 같은 일정 하나로
  const org = ["admin", "manager", "deputy", "secretary"].includes(user.role);
  if (org && (f.wideAll || (f.teamNames?.length ?? 0) > 1 || f.audience)) return createWideTask(user, f);
  const { title, startDate, endDate, allDay, force } = f;
  const priority = f.priority ?? "normal";
  const location = f.location ?? "";
  const categoryId = f.categoryId ?? null;
  const catName = f.catLabel ?? "";
  const equipNames = f.equipNames ?? [];
  const assigneeNames = f.assigneeNames ?? [];

  const teamId = await resolveDeptId(user, (await deptByName(f.teamName))?.id ?? null);
  if (!teamId) {
    const names = (await getDepts()).map((d) => `@${d.name}`).join(" ");
    return `❌ 어느 과 일정인지 적어주세요.\n예) /일정 ${esc(title)} 내일 ${names.split(" ")[0] ?? "@과명"}\n과: ${esc(names)}`;
  }
  const teamLabel = (await getDeptById(teamId))?.name ?? "우리 과";
  if (f.pipelineOn && !(await deptHas(teamId, "pipeline"))) f.pipelineOn = false; // 촬영 진행을 쓰지 않는 과
  if (!canCreateTaskInAll(user, [teamId])) return "❌ 일정을 등록할 권한이 없어요.";

  // 담당자 — 이름으로 매칭 (여러 명 쉼표 구분)
  let assignees: { id: string; name: string }[] = [];
  if (assigneeNames.length > 0) {
    // 담당자는 이 일정의 팀 소속자만 (타 팀원·임의 주입 차단)
    const m = await matchUsers(assigneeNames, teamId);
    if ("error" in m) return m.error;
    assignees = m.picked;
  }

  // 중복 감지 — 같은 기간에 비슷한 제목의 일정이 있으면 새로 만들지 않고 참여를 제안 (!제목 = 강제 등록)
  if (!force) {
    const dupFrom = allDay ? new Date(startDate.getTime() - 1) : startDate;
    const dupTo = allDay ? new Date(endDate.getTime() + 86_400_000) : endDate;
    const dups = await findSimilarTasks(title, dupFrom, dupTo, 2, [teamId]);
    if (dups.length > 0) {
      const fmtRange = (s: { startDate: Date; endDate: Date }) => {
        const md = (d: Date) => { const k = new Date(new Date(d).getTime() + KST); return `${k.getUTCMonth() + 1}/${k.getUTCDate()}`; };
        const a = md(s.startDate), b = md(s.endDate);
        return a === b ? a : `${a}~${b}`;
      };
      const lines = dups.map((s) =>
        `· <b>${esc(s.title)}</b> ${fmtRange(s)}${s.teams.length ? ` (${esc(s.teams.map((t) => t.name).join("·"))})` : ""}`);
      const buttons: TgButton[][] = dups
        .filter((s) => !s.teams.some((t) => t.id === teamId))
        .slice(0, 2)
        .map((s) => [{ text: `➕ "${s.title.slice(0, 18)}"에 ${teamLabel || "우리 팀"} 추가`, data: `tjoin:${s.id}:${teamId}` }]);
      return {
        text: `⚠️ 비슷한 일정이 이미 있어요 — 중복 등록 대신 참여할 수 있어요.\n${lines.join("\n")}\n\n같은 일정이면 아래 버튼으로 팀만 추가하세요.\n다른 일정이면 제목 앞에 ! 를 붙여 다시 보내주세요.\n예) /일정 !${esc(title)} …`,
        html: true,
        buttons: buttons.length > 0 ? buttons : undefined,
        warn: true,
      };
    }
  }

  // 장비 연동 — 웹과 동일하게 일정 생성 전에 충돌 검사, 생성 후 연동 예약
  let equipment: { id: string; name: string }[] = [];
  const window = taskWindow({ startDate, endDate, allDay });
  if (equipNames.length > 0) {
    const m = await matchResources(equipNames, teamId);
    if ("error" in m) return m.error;
    equipment = m.picked;
    const unavailable = await findUnavailableResources(equipment.map((p) => p.id));
    if (unavailable.length > 0) return `❌ ${unavailableMessage(unavailable)}`;
    const conflicts = await findConflicts(equipment.map((p) => p.id), window);
    if (conflicts.length > 0) return `❌ ${conflictMessage(conflicts)}`;
  }

  // !참석 — 이 과 과원 전체에게 참석 확인 (웹의 '참석 확인 받기'와 같음)
  const rsvpTargets = f.rsvpOn ? (await rsvpTargetsWithTeam([teamId])).map((x) => x.id) : [];
  const task = await Task.create({
    title, teamIds: [teamId], categoryId, assignees: assignees.map((a) => a.id), createdBy: user.id,
    startDate, endDate, allDay, priority, location,
    ...(f.rsvpOn ? { rsvp: { on: true, kind: "meeting", targets: rsvpTargets, deadline: defaultRsvpDeadline(startDate), responses: [] } } : {}),
    // 촬영 진행 관리 — 촬영으로 등록하면 켜서 촬영 후 텔레그램 진행 버튼이 오게 (보고 마감 기본: 종료 + 7일)
    ...(f.pipelineOn ? { pipeline: { on: true, reportDue: defaultReportDue(endDate) } } : {}),
  });
  if (equipment.length > 0) {
    await syncTaskReservations(task, equipment.map((p) => p.id), window, user.id);
  }
  await logActivity({ actorId: user.id, actorName: user.name ?? "", action: "create", targetTitle: `${task.title} (텔레그램)` });
  if (f.rsvpOn && rsvpTargets.length) await sendRsvpRequest(task, rsvpTargets);
  // 담당자 알림 — 웹 등록과 동일 (본인 제외)
  if (assignees.length > 0) {
    await notifyAssigned(task, assignees.map((a) => a.id), user);
  } else await teamNotice(task, user);

  const { when, timeStr } = whenLabel(startDate, endDate, allDay);
  const extras = [catName && `#${esc(catName)}`, f.pipelineOn && "📸 촬영 진행 관리", f.rsvpOn && `🙋 참석 확인 ${rsvpTargets.length}명`, priority === "urgent" && "🔴긴급", priority === "high" && "🟠높음", location && `📍${esc(location)}`].filter(Boolean).join(" ");
  const assigneeLine = assignees.length > 0 ? `\n👤 담당: ${esc(assignees.map((a) => a.name).join(", "))}` : "";
  const equipLine = equipment.length > 0 ? `\n📦 장비 예약: ${esc(equipment.map((p) => p.name).join(", "))}` : "";
  // 부장단이 과를 안 적어 부장단 일정이 됐으면 — [🏢 전체 과로 바꾸기] 버튼 (참석 확인을 건 일정은 제외)
  const widen = org && !f.teamName && !f.rsvpOn && teamId === (await boardTeamId());
  return {
    text: `✅ 일정 등록: <b>${esc(title)}</b> (${esc(user.name ?? "")})\n${when} ${timeStr} · ${esc(teamLabel)}${extras ? `\n${extras}` : ""}${assigneeLine}${equipLine}${org && !f.teamName ? (widen
      ? `\n\n💡 부장단 일정으로 올렸어요. 과들도 알아야 하면 아래 <b>[🏢 전체 과로 바꾸기]</b> (몇 과만이면 <b>@사진과 @음향과</b>처럼 붙여 다시)`
      : `\n\n💡 부장단 일정으로 올렸어요. 모든 과에 올리려면 <b>@전체</b>, 몇 과만이면 <b>@사진과 @음향과</b>처럼 붙여요. 참석 확인은 <b>!참석</b> (부장단·과장만 <b>!과장</b>)`) : ""}`,
    html: true,
    buttons: [...(widen ? [[widenButton(String(task._id))]] : []), [fixBtn("t", String(task._id)), { text: "↩ 방금 등록 취소", data: `undo:${task._id}` }]],
  };
}

// 부장단 넓은 일정 — 전체 과(@전체) / 여러 과(@과 @과) / 부장단+과장 모임(!과장·!부과장). 웹 등록(app/api/tasks)과 같은 모양으로
async function createWideTask(user: SessionUser, f: Parameters<typeof createTaskCore>[1]): Promise<TgReply> {
  const { title, startDate, endDate, allDay } = f;
  if ((f.assigneeNames?.length ?? 0) > 0 || (f.equipNames?.length ?? 0) > 0) return "❌ 여러 과에 올리는 일정은 담당:·장비: 없이 보내 주세요. (담당·장비는 웹에서 정해요)";
  const real = (await getDepts()).filter((d) => !d.isTest);
  const boardTeam = (await boardTeamId()) ?? (user.teamId ? String(user.teamId) : real[0]?.id);
  if (!boardTeam) return "❌ 과가 없어요.";
  const picked: string[] = [];
  for (const n of f.teamNames ?? []) {
    const d = await deptByName(n);
    if (!d || d.isTest) return `❌ '${esc(n)}' 과를 찾지 못했어요. 과: ${real.map((x) => `@${x.name}`).join(" ")}`;
    if (!picked.includes(d.id)) picked.push(d.id);
  }
  const audience = f.audience || "";
  let teamIds: string[], headTeams: string[] = [];
  if (audience) {
    headTeams = (picked.length ? picked : real.map((d) => d.id)).filter((id) => id !== boardTeam);
    teamIds = [boardTeam];
  } else if (f.wideAll) teamIds = [boardTeam, ...real.map((d) => d.id).filter((id) => id !== boardTeam)];
  else teamIds = picked;
  if (!audience && teamIds.length < 2) return "❌ 여러 과에 올리려면 과를 두 개 이상 적거나 @전체 를 써 주세요.";

  const withTeam = f.rsvpOn || audience ? (audience ? await headsTargets(audience, headTeams, boardTeam) : await rsvpTargetsWithTeam(teamIds)) : [];
  const targets = withTeam.map((x) => x.id);
  const task = await Task.create({
    title, teamIds, allDepts: !audience, audience, categoryId: f.categoryId ?? null, createdBy: user.id,
    startDate, endDate, allDay, priority: f.priority ?? "normal", location: f.location ?? "",
    ...(withTeam.length && (f.rsvpOn || !audience) ? { rsvp: {
      on: true, kind: "meeting", targets, deadline: defaultRsvpDeadline(startDate), responses: [],
      split: true, askedTeams: Array.from(new Set(withTeam.map((x) => x.teamId))), closedTeams: [], teamOf: Object.fromEntries(withTeam.map((x) => [x.id, x.teamId])),
    } } : audience ? { rsvp: { on: false, kind: "meeting", targets, responses: [] } } : {}), // !과장만 — 묻지 않고 볼 사람만
  });
  await logActivity({ actorId: user.id, actorName: user.name ?? "", action: "create", targetTitle: `${task.title} (텔레그램)` });
  await touchChanged("task");
  const asked = !!task.rsvp?.on;
  if (asked) await sendRsvpRequest(task, targets);
  else if (audience) await notifyAudience(task, targets, user);
  await teamNotice(task, user);
  const { when, timeStr } = whenLabel(startDate, endDate, allDay);
  const names = new Map((await getDepts()).map((d) => [d.id, d.name]));
  const scope = audience
    ? `👔 부장단·${audience === "heads" ? "과장" : "과장·부과장"}${asked ? " 모임" : "만 보는 일정"} (${headTeams.length === real.length - 1 ? "모든 과" : headTeams.map((id) => names.get(id)).join("·")}) — 과원 달력엔 안 보여요`
    : f.wideAll ? `🏢 전체 과 (${teamIds.length}개 과 달력에 하나로)` : `🏢 ${teamIds.map((id) => names.get(id)).join("·")}`;
  return {
    text: `✅ 일정 등록: <b>${esc(title)}</b> (${esc(user.name ?? "")})\n${when} ${timeStr}\n${esc(scope)}${f.location ? `\n📍${esc(f.location)}` : ""}${asked ? `\n🙋 참석 확인 ${targets.length}명 — 과별로 모여요` : audience ? `\n🔔 ${targets.length}명에게 안내만 보냈어요 (참석 확인은 !과장 으로)` : "\n(참석 확인을 받으려면 !참석 을 붙여요)"}`,
    html: true,
    buttons: [[fixBtn("t", String(task._id)), { text: "↩ 방금 등록 취소", data: `undo:${task._id}` }]],
  };
}

// ── /개인 (개인 일정 — 내 캘린더) ──
async function createPersonalEvent(user: SessionUser, args: string): Promise<TgReply> {
  if (!args) {
    return `📝 개인 일정은 이렇게 (복사해서 수정):

/개인 병원 예약 내일 15-16
/개인 휴가 7/20-7/22
/개인 미팅 금요일 14시-15시 장소:강남

· 날짜: 7/20, 오늘, 내일, 모레, 금요일, 다음주 화요일, 7/20-7/22(기간)
· 시간: 14-16, 14:00-16:00 (없으면 종일)
· 장소:내용 (선택)
· 줄을 바꿔 여러 개 적으면 한 번에 등록 (최대 30건)
🔒 개인 일정은 내 캘린더에만 표시돼요 (과장·관리자만 열람).`;
  }
  const now = new Date();
  const loc = takeLocation(args.split(/\s+/), now);
  const tokens = loc.tokens;

  let date: DateRange | null = null;
  let time: ReturnType<typeof parseTimeToken> = null;
  let location = loc.location;
  const titleParts: string[] = [];
  for (const t of tokens) {
    if (!date && (date = parseDateToken(t, now))) continue;
    if (!time && (time = parseTimeToken(t))) continue;
    if (t.startsWith("장소:")) { location = t.slice(3); continue; }
    titleParts.push(t);
  }
  const title = titleParts.join(" ").trim();
  if (!title) return "❌ 제목이 없어요.\n예) /개인 병원 예약 내일 15-16";
  if (!date) return "❌ 날짜를 못 찾았어요. 7/20, 2026-07-20, 오늘, 내일 형식으로 써주세요.";
  if (time && time.eh * 60 + time.em <= time.sh * 60 + time.sm) return "❌ 종료 시각이 시작보다 빨라요.";

  const allDay = !time;
  const startDate = allDay ? new Date(ymd(date.start)) : kstDate(date.start, time!.sh, time!.sm);
  // 기간(다중일) + 시간 지정이면 종료일은 date.end 기준 (하루로 뭉개지던 버그 수정)
  const endDate = allDay ? new Date(ymd(date.end)) : kstDate(date.end, time!.eh, time!.em);
  return createPersonalCore(user, { title, startDate, endDate, allDay, location });
}

// 개인 일정 생성 본체 — /개인 파서와 "그냥 쓰기"(자연어) 등록이 같이 쓴다
export async function createPersonalCore(user: SessionUser, f: {
  title: string; startDate: Date; endDate: Date; allDay: boolean; location?: string;
}): Promise<TgReply> {
  const { title, startDate, endDate, allDay } = f;
  const location = f.location ?? "";
  const ev = await PersonalEvent.create({ userId: user.id, title, memo: "", location, startDate, endDate, allDay });
  await touchChanged("personal"); // 웹 '내 캘린더' 자동 반영

  const { when, timeStr } = whenLabel(startDate, endDate, allDay);
  const locLine = location ? `\n📍 ${esc(location)}` : "";
  return {
    text: `✅ 개인 일정 등록: <b>${esc(title)}</b> (${esc(user.name ?? "")})\n${when} ${timeStr}${locLine}\n🔒 내 캘린더에만 표시돼요.`,
    html: true,
    buttons: [[fixBtn("p", String(ev._id)), { text: "↩ 방금 등록 취소", data: `pundo:${ev._id}` }]],
  };
}

// ── /예약 ──
async function createReservation(user: SessionUser, args: string): Promise<TgReply> {
  if (!args) return "사용법: /예약 장비명[, 장비명2] 날짜 [시간]\n예) /예약 캐논 R6 내일 14-16";
  const now = new Date();
  let tokens = args.split(/\s+/);

  // 예약은 자기 과로 (부장단·관리자는 웹에서)
  tokens = tokens.filter((t) => !t.startsWith("@"));

  // 첫 날짜 토큰을 경계로: 앞 = 장비명들, 뒤 = 시간
  let date: DateRange | null = null;
  let dateIdx = -1;
  for (let i = 0; i < tokens.length; i++) {
    const d = parseDateToken(tokens[i], now);
    if (d) { date = d; dateIdx = i; break; }
  }
  if (!date || dateIdx === 0) return "❌ 날짜를 못 찾았어요.\n예) /예약 캐논 R6 내일 14-16";
  const time = dateIdx + 1 < tokens.length ? parseTimeToken(tokens[dateIdx + 1]) : null;

  const names = tokens.slice(0, dateIdx).join(" ").split(",").map((s) => s.trim()).filter(Boolean);
  if (names.length === 0) return "❌ 장비 이름이 없어요.";

  const teamId = await resolveDeptId(user, null);
  if (!teamId) return "❌ 부장단·관리자 계정은 과를 골라야 해서 웹에서 예약해주세요.";
  if (!canReserve(user, teamId)) return "❌ 예약 권한이 없어요.";

  const m = await matchResources(names, teamId);
  if ("error" in m) return m.error;
  const picked = m.picked;

  // 시간창 — 시간 없으면 그 날짜 전체(KST)
  const startAt = time ? kstDate(date.start, time.sh, time.sm) : kstDate(date.start, 0, 0);
  const endAt = time ? kstDate(date.start, time.eh, time.em) : kstDate(date.end, 24, 0);
  if (endAt <= startAt) return "❌ 종료 시각이 시작보다 빨라요.";
  if (tooLongReservation(startAt, endAt)) return `❌ 예약은 한 번에 ${MAX_RESERVATION_DAYS}일까지예요.`;

  const unavailable = await findUnavailableResources(picked.map((p) => p.id));
  if (unavailable.length > 0) return `❌ ${unavailableMessage(unavailable)}`;
  const conflicts = await findConflicts(picked.map((p) => p.id), { startAt, endAt });
  if (conflicts.length > 0) return `❌ ${conflictMessage(conflicts)}`;

  const done: { id: string; name: string; rid: string }[] = [];
  const lost: string[] = [];
  for (const p of picked) {
    const r = await Reservation.create({
      resourceId: p.id, teamId, reservedBy: user.id,
      startAt, endAt, note: "텔레그램 예약",
    });
    // 동시 요청 이중예약 방어
    if (await postCreateGuard(r)) { lost.push(p.name); continue; }
    done.push({ ...p, rid: String(r._id) });
    await logActivity({
      actorId: user.id, actorName: user.name ?? "", action: "create", targetType: "reservation",
      targetTitle: reservationLabel(p.name, startAt, endAt),
    });
  }
  const when = `${date.start.m}/${date.start.d} ${fmtT(startAt)}~${fmtT(endAt)}`;
  if (done.length === 0) return `❌ 같은 시간에 다른 예약이 동시에 접수됐어요. 예약현황 확인 후 다시 시도해주세요.`;
  const lostLine = lost.length > 0 ? `\n⚠ 동시 접수로 실패: ${esc(lost.join(", "))}` : "";
  return {
    text: `✅ <b>예약 완료</b> (${done.length}건)\n${done.map((p) => `· ${esc(p.name)}`).join("\n")}\n${when}${lostLine}`,
    html: true,
    // 장비별 취소 버튼 — 누르면 그 예약만 취소
    buttons: done.map((p) => [{ text: `↩ ${p.name} 취소`, data: `delres:${p.rid}` }]),
  };
}

// ── /오늘 /내일 ──
export async function listDay(user: SessionUser, offset: number, only?: "mine" | "all"): Promise<TgReply> {
  const kst = new Date(Date.now() + KST);
  const day = { y: kst.getUTCFullYear(), m: kst.getUTCMonth() + 1, d: kst.getUTCDate() + offset };
  const start = kstDate(day, 0, 0);
  const end = kstDate(day, 24, 0);

  const q: any = { startDate: { $lt: end }, endDate: { $gt: start } };
  const scope = visibleTeamIds(user);
  if (only === "all") q.allDepts = true; // /달력 전체의 날짜 버튼 — 전체 과 일정만
  else if (scope !== "all") {
    if (scope.length === 0) return "소속 팀이 없어 조회할 일정이 없어요.";
    q.teamIds = { $in: scope };
  }
  if (only === "mine") { q.allDepts = { $ne: true }; if (user.teamId) q.teamIds = String(user.teamId); } // /달력(우리 과)의 날짜 버튼
  const tasks: any[] = await Task.find({ ...certaintyScope(user), ...q }).populate("teamIds", "name").sort({ allDay: -1, startDate: 1 }).limit(40).lean();
  // 오늘·내일, 그 밖의 날(/달력 날짜 버튼)은 "12/13(토)"
  const dk = new Date(start.getTime() + KST);
  const label = offset === 0 ? "오늘" : offset === 1 ? "내일" : `${dk.getUTCMonth() + 1}/${dk.getUTCDate()}(${"일월화수목금토"[dk.getUTCDay()]})`;
  if (tasks.length === 0) return `${label}은 등록된 일정이 없어요. 🎉`;

  const lines = tasks.map((t) => {
    const time = t.allDay ? "종일" : `${fmtT(t.startDate)}`;
    const team = (t.teamIds ?? []).map((tm: any) => tm.name).join("·");
    const done = t.status === "done" ? " ✔" : "";
    return `· ${time} ${esc(t.title)}${team ? ` (${esc(team)})` : ""}${done}`;
  });
  return { text: `📅 <b>${label} 일정 ${tasks.length}건</b>\n${lines.join("\n")}`, html: true };
}

// ── /이번주 — 월~일 요일별 그룹 ──
const DAY_LABEL = ["일", "월", "화", "수", "목", "금", "토"];
async function listWeek(user: SessionUser): Promise<TgReply> {
  const kst = new Date(Date.now() + KST);
  const today = { y: kst.getUTCFullYear(), m: kst.getUTCMonth() + 1, d: kst.getUTCDate() };
  const monOff = -((kst.getUTCDay() + 6) % 7); // 이번 주 월요일까지의 오프셋
  const start = kstDate({ ...today, d: today.d + monOff }, 0, 0);
  const end = new Date(start.getTime() + 7 * 86_400_000);

  const q: any = { startDate: { $lt: end }, endDate: { $gt: start } };
  const scope = visibleTeamIds(user);
  if (scope !== "all") {
    if (scope.length === 0) return "소속 팀이 없어 조회할 일정이 없어요.";
    q.teamIds = { $in: scope };
  }
  const tasks: any[] = await Task.find({ ...certaintyScope(user), ...q }).populate("teamIds", "name").sort({ allDay: -1, startDate: 1 }).limit(40).lean();
  if (tasks.length === 0) return "이번 주 등록된 일정이 없어요. 🎉";

  const fmtD = (d: Date) => `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
  const parts: string[] = [];
  for (let i = 0; i < 7; i++) {
    const dayStart = new Date(start.getTime() + i * 86_400_000);
    const dayEnd = new Date(dayStart.getTime() + 86_400_000);
    const dayTasks = tasks.filter((t) => new Date(t.startDate) < dayEnd && new Date(t.endDate) > dayStart);
    if (dayTasks.length === 0) continue;
    const dKst = new Date(dayStart.getTime() + KST);
    const lines = dayTasks.map((t) => {
      const time = t.allDay ? "종일" : fmtT(t.startDate);
      const team = (t.teamIds ?? []).map((tm: any) => tm.name).join("·");
      return `· ${time} ${esc(t.title)}${team ? ` (${esc(team)})` : ""}${t.status === "done" ? " ✔" : ""}`;
    });
    parts.push(`<b>${DAY_LABEL[dKst.getUTCDay()]} ${fmtD(dKst)}</b>\n${lines.join("\n")}`);
  }
  const startKst = new Date(start.getTime() + KST);
  const endKst = new Date(startKst.getTime() + 6 * 86_400_000);
  return {
    text: `📅 <b>이번 주 일정</b> (${fmtD(startKst)}~${fmtD(endKst)}) ${tasks.length}건\n\n${parts.join("\n\n")}`,
    html: true,
  };
}

// ── /내일정 — 내가 담당인 미완료 업무 (마감 임박순, 지연 표시) ──
async function listMyTasks(user: SessionUser): Promise<TgReply> {
  const tasks: any[] = await Task.find({ ...certaintyScope(user), assignees: user.id, status: { $in: ["todo", "in_progress"] } })
    .populate("teamIds", "name")
    .sort({ endDate: 1 })
    .limit(15)
    .lean();
  if (tasks.length === 0) return "담당 중인 미완료 업무가 없어요. 🎉";

  const now = Date.now();
  const lines = tasks.map((t, i) => {
    const end = new Date(t.endDate);
    // allDay는 UTC 자정으로 저장 → 그날 KST 24시(= UTC+15h)를 지나야 지연
    const overdue = now > end.getTime() + (t.allDay ? 15 * 3600_000 : 0);
    const d = t.allDay ? end : new Date(end.getTime() + KST);
    const dueStr = `${d.getUTCMonth() + 1}/${d.getUTCDate()}`;
    const team = (t.teamIds ?? []).map((tm: any) => tm.name).join("·");
    return `${i + 1}. ${overdue ? "⚠ " : ""}${dueStr}까지 ${esc(t.title)}${team ? ` (${esc(team)})` : ""}`;
  });
  return {
    text: `👤 <b>내 담당 업무 ${tasks.length}건</b>\n${lines.join("\n")}\n\n완료 처리는 <b>/완료 번호</b> (예: /완료 1)`,
    html: true,
  };
}

// ── /완료 — /내일정의 번호 또는 제목 일부로 완료 처리 ──
async function completeMyTask(user: SessionUser, args: string): Promise<TgReply> {
  const key = args.trim();
  if (!key) return "사용법: /완료 3 (번호는 /내일정에서 확인) 또는 /완료 제목 일부";
  // /내일정과 같은 정렬·범위로 다시 조회해 번호를 맞춘다
  const tasks: any[] = await Task.find({ ...certaintyScope(user), assignees: user.id, status: { $in: ["todo", "in_progress"] } })
    .sort({ endDate: 1 })
    .limit(15)
    .lean();
  if (tasks.length === 0) return "담당 중인 미완료 업무가 없어요. 🎉";

  let target: any = null;
  if (/^\d+$/.test(key)) {
    const n = parseInt(key, 10);
    if (n < 1 || n > tasks.length) return `❌ ${n}번 업무가 없어요. /내일정으로 번호를 확인해주세요.`;
    target = tasks[n - 1];
  } else {
    const q = key.toLowerCase();
    const matches = tasks.filter((t) => (t.title ?? "").toLowerCase().includes(q));
    if (matches.length === 0) return `❌ "${key}" 제목의 담당 업무를 못 찾았어요. /내일정으로 확인해주세요.`;
    if (matches.length > 1) {
      return `❌ "${key}"에 ${matches.length}건이 걸려요: ${matches.slice(0, 3).map((t) => t.title).join(", ")}\n/내일정 번호로 지정해주세요.`;
    }
    target = matches[0];
  }

  if (target.status === "done") return "이미 완료된 업무예요.";
  // 번호는 /내일정 이후 목록이 바뀌면 다른 업무를 가리킬 수 있어(TOCTOU) 바로 처리하지 않는다.
  // id를 담은 확인 버튼으로 되묻고, done: 콜백이 id 기준 + 권한검사로 완료 처리(웹과 동일).
  const end = new Date(target.endDate);
  const dk = target.allDay ? end : new Date(end.getTime() + KST);
  const dueStr = `${dk.getUTCMonth() + 1}/${dk.getUTCDate()}`;
  return {
    text: `아래 업무를 완료 처리할까요?\n<b>${esc(target.title)}</b> (${dueStr}까지)`,
    html: true,
    buttons: [[{ text: "✅ 완료 처리", data: `done:${target._id}` }]],
  };
}

// ── /검색 — 일정 제목 검색 (조회 범위는 역할에 따름, 최근 30일~미래) ──
async function searchTasks(user: SessionUser, keyword: string): Promise<TgReply> {
  const key = keyword.trim();
  if (!key) return "사용법: /검색 키워드 (예: /검색 촬영)";
  const safe = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); // 정규식 이스케이프
  const q: any = {
    title: { $regex: safe, $options: "i" },
    endDate: { $gt: new Date(Date.now() - 30 * 86_400_000) },
  };
  const scope = visibleTeamIds(user);
  if (scope !== "all") {
    if (scope.length === 0) return "소속 팀이 없어 조회할 일정이 없어요.";
    q.teamIds = { $in: scope };
  }
  const tasks: any[] = await Task.find({ ...certaintyScope(user), ...q }).populate("teamIds", "name").sort({ startDate: 1 }).limit(15).lean();
  if (tasks.length === 0) return `🔍 "${key}" 일정을 못 찾았어요. (최근 30일~미래 기준)`;

  const lines = tasks.map((t) => {
    const s = new Date(new Date(t.startDate).getTime() + KST);
    const dateStr = `${s.getUTCMonth() + 1}/${s.getUTCDate()}`;
    const time = t.allDay ? "" : ` ${fmtT(t.startDate)}`;
    const team = (t.teamIds ?? []).map((tm: any) => tm.name).join("·");
    return `· ${dateStr}${time} ${esc(t.title)}${team ? ` (${esc(team)})` : ""}${t.status === "done" ? " ✔" : ""}`;
  });
  return { text: `🔍 <b>"${esc(key)}" 검색 결과 ${tasks.length}건</b>\n${lines.join("\n")}`, html: true };
}

// ── /내예약 — 내 장비 예약 조회 + 반납·취소 버튼 ──
async function listMyReservations(user: SessionUser): Promise<TgReply> {
  const now = new Date();
  const list: any[] = await Reservation.find({
    reservedBy: user.id, status: "booked",
    endAt: { $gt: new Date(now.getTime() - 7 * 86_400_000) }, // 미반납(지난 7일)도 포함
  })
    .populate("resourceId", "name")
    .sort({ startAt: 1 })
    .limit(10)
    .lean();
  if (list.length === 0) return "예약 중인 장비가 없어요.";

  const fmtDT = (d: Date) => {
    const k = new Date(new Date(d).getTime() + KST);
    return `${k.getUTCMonth() + 1}/${k.getUTCDate()} ${String(k.getUTCHours()).padStart(2, "0")}:${String(k.getUTCMinutes()).padStart(2, "0")}`;
  };
  const lines = list.map((r) => {
    const started = new Date(r.startAt) <= now;
    const overdue = now.getTime() > new Date(r.endAt).getTime() + 10 * 60_000;
    const st = overdue ? "⚠ 미반납" : started ? "사용 중" : "예정";
    return `· ${esc(r.resourceId?.name ?? "?")} ${fmtDT(r.startAt)}~${fmtDT(r.endAt)} — ${st}`;
  });
  // 사용 중(수령 후)은 반납 버튼, 예정은 취소 버튼
  const buttons: TgButton[][] = list.slice(0, 8).map((r) => {
    const started = new Date(r.startAt) <= now;
    const name = r.resourceId?.name ?? "장비";
    return [started
      ? { text: `✅ ${name} 반납 처리`, data: `ret:${String(r._id)}` }
      : { text: `↩ ${name} 예약 취소`, data: `delres:${String(r._id)}` }];
  });
  return { text: `📦 <b>내 예약 ${list.length}건</b>\n${lines.join("\n")}`, html: true, buttons };
}

// ── 인라인 버튼 콜백 처리 ──
// data 형식 — undo:<taskId> 방금 등록 취소 / pundo:<id> 개인일정 취소 / done:<taskId> 업무 완료 /
//            delres:<rid> 예약 취소 / ret:<rid> 반납 처리 / tjoin:<taskId>:<teamId> 기존 일정에 팀 참여
export async function handleTelegramCallback(p: {
  fromId: string; // 누른 사람의 개인 텔레그램 ID (그룹방에서도 개인 식별)
  chatId: string;
  messageId: number;
  messageText: string; // 원본 메시지 (처리 결과를 덧붙여 수정)
  data: string;
  callbackId: string;
}): Promise<void> {
  await connectDB();
  const [action, id] = p.data.split(":");
  // 처리 결과를 원본 메시지에 덧붙이고 버튼 제거 (수정된 메시지는 플레인 텍스트)
  // 여러 건 등록 메시지의 버튼(:b)은 원본을 고치지 않고 짧은 답장만 — 고치면 다른 건의 버튼이 모두 사라진다
  const inBatch = p.data.endsWith(":b");
  const finish = async (toast: string, suffix?: string) => {
    await answerCallback(p.callbackId, toast);
    if (!suffix) return;
    if (inBatch) await sendTelegram(p.chatId, suffix);
    else await editTelegramMessage(p.chatId, p.messageId, `${p.messageText}\n\n${suffix}`);
  };

  const userDoc: any = await User.findOne({ telegramChatId: p.fromId, status: "active" }).sort({ updatedAt: -1 }).lean();
  if (!userDoc) { await answerCallback(p.callbackId, NOT_LINKED_SHORT); return; }
  const user = toSessionUser(userDoc);

  try {
    if (action === "undo") {
      const task: any = await Task.findById(id);
      if (!task) { await finish("이미 삭제된 일정이에요.", "↩ 이미 취소된 일정입니다."); return; }
      const teamIds = (task.teamIds ?? []).map(String);
      if (!canDeleteTaskDoc(user, teamIds, task.createdBy ? String(task.createdBy) : null, !!task.allDepts)) {
        await answerCallback(p.callbackId, "취소 권한이 없어요."); return;
      }
      await cancelTaskReservations([task._id]);
      await Task.deleteOne({ _id: task._id });
      await logActivity({ actorId: user.id, actorName: user.name ?? "", action: "delete", targetTitle: `${task.title} (텔레그램 등록 취소)` });
      await finish("등록을 취소했어요.", inBatch ? `↩ "${task.title}" 등록을 취소했어요.` : `↩ 등록이 취소되었습니다. (${user.name ?? ""})`);
      return;
    }

    if (action === "rsvp") {
      // 모임 참석 확인 — 응답을 기록하고, 팝업 없이 메시지 안의 현황을 바로 고쳐 쓴다.
      // 다른 사람에게 보낸 메시지도 함께 갱신되어 누가 응답했는지 모두가 본다.
      const status = parseRsvpCode(p.data.split(":")[2]);
      if (!status) { await answerCallback(p.callbackId); return; }
      const task: any = await Task.findById(id);
      if (!task) { await finish("삭제된 일정이에요.", "⚠ 삭제된 일정입니다."); return; }
      const isTarget = (task.rsvp?.targets ?? []).some((x: any) => String(x) === user.id);
      // 웹 응답과 같은 규칙 — 대상이거나 같은 과 소속만 (다른 과 사람은 응답 불가).
      // 버튼 데이터는 꾸며 보낼 수 있으니 메시지를 일정 카드로 고쳐 쓰기 전에 먼저 확인한다
      const sameDept = isTeamRole(user.role) && (task.teamIds ?? []).some((t: any) => String(t) === String(user.teamId));
      if (!isTarget && !sameDept) { await answerCallback(p.callbackId, "참석 확인 대상이 아니에요."); return; }
      if (task.certainty === "proposed" && !isTarget) { await answerCallback(p.callbackId, "참석 확인 대상이 아니에요."); return; }
      // 과별 묻기(공동 촬영)면 내 과가 묻는 중이어야
      const open = task.rsvp?.split ? teamOpen(task.rsvp, isTarget ? teamOfUser(task.rsvp, user.id) : String(user.teamId)) : !!task.rsvp?.on;
      // 과 단체방 현황 카드에서 누른 경우 — 카드는 인원수만 고쳐 쓰고(개인 '내 응답' 화면으로 바꾸지 않음), 결과는 토스트로
      const inGroup = p.chatId !== p.fromId;
      const extra = inGroup ? null : { chatId: p.chatId, messageId: p.messageId, userId: user.id };
      if (!open) { await answerCallback(p.callbackId, inGroup ? "응답이 마감됐어요." : undefined); await refreshRsvpMessages(String(task._id), extra); return; }
      if (!(await saveResponse(task, user.id, status, undefined, user.teamId ? String(user.teamId) : null))) { await finish("삭제된 일정이에요.", "⚠ 삭제된 일정입니다."); return; }
      await touchChanged("task");
      const L = KIND_LABEL[kindOf(task)];
      await answerCallback(p.callbackId, inGroup ? `${RSVP_EMOJI[status]} ${L[status]}(으)로 기록했어요` : undefined); // 1:1은 토스트 없이 로딩 표시만 끝낸다
      await refreshRsvpMessages(String(task._id), extra, { byUser: user.id });
      // 불참(촬영은 불가)이면 사유를 이어서 묻는다 — 다음에 보내는 메시지가 사유로 저장된다 (건너뛰기 가능)
      if (status === "no") {
        const word = kindOf(task) === "shoot" ? "불가" : "불참";
        await setDraft(user.id, { kind: "rsvpReason", taskId: String(task._id), at: new Date() });
        await sendTelegram(inGroup ? p.fromId : p.chatId, card({ head: `📝 ${word} 사유`, title: esc(task.title), lines: [`${word} 사유를 이 대화에 보내주세요.`], foot: ["예) 출장, 개인 일정 · 30분 안에 안 보내면 사유 없이 남아요"] }), {
          html: true, buttons: [[{ text: "사유 없이 넘어가기", data: `rr:${String(task._id)}` }]],
        });
      }
      return;
    }

    if (action === "pundo") {
      const ev: any = await PersonalEvent.findById(id);
      if (!ev) { await finish("이미 삭제된 일정이에요.", "↩ 이미 취소된 일정입니다."); return; }
      if (String(ev.userId) !== user.id) { await answerCallback(p.callbackId, "본인 개인 일정만 취소할 수 있어요."); return; }
      await PersonalEvent.deleteOne({ _id: ev._id });
      await touchChanged("personal");
      await finish("등록을 취소했어요.", `↩ 개인 일정 등록이 취소되었습니다. (${user.name ?? ""})`);
      return;
    }

    if (action === "tjoin") {
      // 중복 경고에서 "기존 일정에 팀 추가" — 웹 /api/tasks/:id/join 과 같은 규칙 (등록 권한 = 참여 권한)
      const joinTeamId = p.data.split(":")[2];
      const task: any = await Task.findById(id);
      if (!task) { await finish("이미 삭제된 일정이에요.", "⚠ 삭제된 일정이라 참여할 수 없습니다."); return; }
      // 볼 수 없는 다른 과 일정에는 참여 불가 (웹 join과 동일)
      if (!canSeeTeams(user, (task.teamIds ?? []).map(String))) { await answerCallback(p.callbackId, "일정을 찾을 수 없어요."); return; }
      if (!joinTeamId || !canCreateTaskInAll(user, [joinTeamId])) {
        await answerCallback(p.callbackId, "그 팀으로 일정에 참여할 권한이 없어요."); return;
      }
      if ((task.teamIds ?? []).map(String).includes(joinTeamId)) {
        await answerCallback(p.callbackId, "이미 이 일정에 참여 중인 팀이에요."); return;
      }
      const team: any = await Team.findById(joinTeamId).select("name").lean();
      // 원자 추가 — 동시 참여 lost update 방지 (웹 join과 동일)
      await Task.updateOne({ _id: task._id, deletedAt: null }, { $addToSet: { teamIds: joinTeamId } });
      await logActivity({ actorId: user.id, actorName: user.name ?? "", action: "update", targetTitle: `${task.title} (팀 참여 — 텔레그램)` });
      // 일정 등록자에게 알림 (본인 제외) — 웹 참여와 동일
      if (task.createdBy && String(task.createdBy) !== user.id) {
        await notify([String(task.createdBy)], {
          type: "task_assigned",
          title: "일정에 팀이 참여했어요",
          body: task.title,
          link: `/calendar?task=${task._id}`,
        });
      }
      await finish("팀을 추가했어요!", `➕ "${task.title}"에 ${team?.name ?? "팀"} 참여 완료 (${user.name ?? ""})`);
      return;
    }

    if (action === "done") {
      const task: any = await Task.findById(id);
      if (!task) { await finish("이미 삭제된 업무예요.", "⚠ 삭제된 업무입니다."); return; }
      if (task.status === "done") { await answerCallback(p.callbackId, "이미 완료된 업무예요."); return; }
      const teamIds = (task.teamIds ?? []).map(String);
      const assignees = (task.assignees ?? []).map(String);
      if (!canChangeStatusAny(user, teamIds, assignees)) {
        await answerCallback(p.callbackId, "완료 처리 권한이 없어요."); return;
      }
      task.status = "done";
      await task.save();
      await logActivity({ actorId: user.id, actorName: user.name ?? "", action: "status", targetTitle: task.title, meta: { status: "done", detail: "텔레그램에서 완료" } });
      // 연동 장비 자동 반납 (시작 전 예약은 취소)
      const rr = await returnTaskReservations(task._id, user.id);
      const equipDone = [...rr.returned, ...rr.cancelled];
      const equipLine = equipDone.length > 0
        ? `\n📦 장비 ${equipDone.length}건 자동 반납: ${equipDone.slice(0, 3).join(", ")}${equipDone.length > 3 ? ` 외 ${equipDone.length - 3}건` : ""}`
        : "";
      await finish(
        equipDone.length > 0 ? `완료! 장비 ${equipDone.length}건도 반납했어요 👏` : "완료 처리했어요! 👏",
        `✅ 완료 처리됨 — ${user.name ?? ""}${equipLine}`
      );
      return;
    }

    if (action === "delres") {
      const r: any = await Reservation.findById(id);
      if (!r || r.status !== "booked") { await finish("이미 처리된 예약이에요.", "↩ 이미 취소·처리된 예약입니다."); return; }
      if (String(r.reservedBy) !== user.id && user.role !== "admin") {
        await answerCallback(p.callbackId, "본인 예약만 취소할 수 있어요."); return;
      }
      r.status = "cancelled";
      await r.save();
      const res: any = await Resource.findById(r.resourceId).select("name").lean();
      await logActivity({
        actorId: user.id, actorName: user.name ?? "", action: "delete", targetType: "reservation",
        targetTitle: reservationLabel(res?.name ?? "자원", r.startAt, r.endAt), meta: { detail: "예약 취소 (텔레그램)" },
      });
      await finish("예약을 취소했어요.", `↩ ${res?.name ?? "장비"} 예약이 취소되었습니다. (${user.name ?? ""})`);
      return;
    }

    // ret:<rid>(반납)은 lib/tgRouter → lib/tgReturn 의 체크리스트로 처리

    await answerCallback(p.callbackId, "알 수 없는 동작이에요.");
  } catch (e) {
    console.error("[telegram] 콜백 처리 오류:", e);
    await answerCallback(p.callbackId, "처리 중 오류가 발생했어요.");
  }
}

// ── /예약현황 — 모든 과의 장비 예약 (과 이름과 함께 보여줌) ──
async function listReservations(dateArg: string): Promise<TgReply> {
  const d = parseOneDate(dateArg, new Date());
  if (!d) return "사용법: /예약현황 7/20 (생략하면 오늘)";
  const start = kstDate(d, 0, 0);
  const end = kstDate(d, 24, 0);
  const list: any[] = await Reservation.find({ status: "booked", startAt: { $lt: end }, endAt: { $gt: start } })
    .populate("resourceId", "name").populate("teamId", "name").populate("reservedBy", "name")
    .sort({ startAt: 1 }).limit(20).lean();
  if (list.length === 0) return `${d.m}/${d.d} 예약이 없어요.`;
  const lines = list.map((r) =>
    `· ${esc(r.resourceId?.name ?? "?")} ${fmtT(r.startAt)}~${fmtT(r.endAt)} (${esc(r.teamId?.name ?? "?")} ${esc(r.reservedBy?.name ?? "")})`
  );
  return { text: `📦 <b>${d.m}/${d.d} 장비 예약 ${list.length}건</b>\n${lines.join("\n")}`, html: true };
}
