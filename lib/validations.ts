import { FIELD_KEYS } from "./fields";
import { z } from "zod";
import { REPEAT_RE, MAX_REPEAT_DATES } from "./repeatRule";

// MongoDB ObjectId 형식(24자리 hex) 문자열. 형식이 어긋난 값이 Mongoose 쿼리·생성에
// 그대로 들어가면 CastError로 500(비-JSON)이 나 클라이언트가 무한로딩에 빠진다.
// 여기서 미리 걸러 깔끔한 400 메시지로 응답한다.
export const objectId = z.string().regex(/^[0-9a-fA-F]{24}$/, "잘못된 ID 형식입니다");

// 식순·타임테이블 한 줄 — 행사·촬영 업무가 공유
export const programRowSchema = z.object({
  id: z.string().optional(), // 기존 항목이면 _id 유지
  time: z.string().max(40).optional().default(""),
  title: z.string().min(1, "순서 내용을 입력하세요").max(200),
  note: z.string().max(200).optional().default(""),
  must: z.boolean().optional().default(false), // ⭐ 필수 컷
});

// 설계 2장 — 폼/검증: Zod 스키마를 프론트·백엔드에서 공유

export const registerSchema = z.object({
  name: z.string().min(2, "이름은 2자 이상").max(30),
  email: z.string().email("올바른 이메일을 입력하세요"),
  password: z.string().min(8, "비밀번호는 8자 이상").max(100),
  // 신청자가 희망 과·직급을 선택 — 과원 직급(과장·부과장·과원)은 소속 과, 부장단(부장·총교관·서무)은 소속 과 없음.
  // 신청일 뿐이고 승인하는 사람이 직급을 확정한다.
  teamId: z.string().min(1).nullable().optional().default(null),
  role: z.enum(["member", "vice_leader", "leader", "manager", "deputy", "secretary"]).optional().default("member"),
});

// 촬영 기록 (lib/shootRecord.ts) — 촬영 분류 일정에서만 보낸다
const shootRecordSchema = z.object({
  host: z.string().trim().max(60), summary: z.string().trim().max(500), format: z.string().trim().max(40), editor: z.string().trim().max(100), hidden: z.boolean(),
}).optional();

export const taskCreateSchema = z.object({
  shoot: shootRecordSchema,
  certainty: z.enum(["confirmed", "tentative", "proposed"]).optional(), // 확정도 (lib/certainty.ts)
  title: z.string().min(1, "제목을 입력하세요").max(120),
  description: z.string().max(2000).optional().default(""),
  agenda: z.string().max(2000).optional().default(""), // 회의 안건 (회의·모임 분류)
  teamIds: z.array(objectId).optional().default([]), // 부장단·관리자가 고른 과 (과원은 서버가 자기 과로)
  partnerTeamIds: z.array(objectId).max(10).optional().default([]), // 공동 일정 — 함께 하는 협력 과 (lib/partners.ts)
  categoryId: objectId.nullable().optional(),
  assignees: z.array(objectId).optional().default([]),
  startDate: z.string().min(1), // ISO date 또는 datetime
  endDate: z.string().min(1),
  allDay: z.boolean().optional().default(true),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional().default("normal"),
  location: z.string().max(120).optional().default(""),
  // 반복 일정 — 생성 시에만. repeatUntil까지 오커런스를 미리 생성(최대 60개)
  // 규칙은 lib/repeatRule — 매일·매주·격주·매월·N일마다(d3)·N주마다(w2)·날짜 지정(dates)
  repeat: z.string().regex(REPEAT_RE, "반복 형식이 잘못됐습니다").optional().default("none"),
  repeatUntil: z.string().optional(),
  repeatDates: z.array(z.string()).max(MAX_REPEAT_DATES).optional(), // repeat=dates일 때 추가로 고른 날짜 (YYYY-MM-DD)
  // 대여 장비 — 선택 시 업무 기간에 자원 예약 자동 생성 (반복 일정과는 함께 불가)
  resourceIds: z.array(objectId).max(40, "장비는 최대 40개까지 선택할 수 있어요").optional().default([]),
  // 장비별 담당자 — resourceId → userId. 그 사람 이름으로 예약이 잡혀 반납 책임이 감 (미지정 = 등록자)
  resourceOwners: z.record(objectId, objectId).optional(),
  // 촬영 진행 관리(촬영→백업→셀렉→보정→보고) — 생략 시 촬영 카테고리면 자동으로 켬
  pipelineOn: z.boolean().optional(),
  rsvpOn: z.boolean().optional(), // 참석 확인 (모임) — 단건 일정만
  availOn: z.boolean().optional(), // 촬영 가능 여부 묻기 — 담당자 없이 올린 촬영, 단건 일정만
  linkTo: objectId.optional(), // 다른 과의 같은 일정과 연결해서 등록 (중복 감지에서 고른 일정)
  allDepts: z.boolean().optional(), // 부장단·관리자 — 전체 과 일정 하나로 (모든 과 달력에, 참석 확인은 과별로 모아 보기)
  pickedDepts: z.array(objectId).max(30).optional(), // allDepts와 함께 — 고른 과들에만 (없으면 모든 과)
  rsvpAudience: z.enum(["all", "heads", "leads"]).optional(), // 부장단·관리자 — 참석 확인 대상: 과원 전체 / 부장단+과장만 / 부장단+과장·부과장
  // 등록 점검(lib/taskChecks) 확인 — 사람이 경고를 보고 그래도 등록할 때 그 code를 넣는다
  confirm: z.array(z.enum(["time", "past", "far", "dup"])).max(4).optional(),
  batch: z.boolean().optional(), // 여러 개 등록 — 과 전체 '새 일정' 알림은 다 올린 뒤 한 번에 (/api/tasks/announce)
});

export const taskUpdateSchema = z.object({
  shoot: shootRecordSchema,
  certainty: z.enum(["confirmed", "tentative", "proposed"]).optional(), // 확정도 (lib/certainty.ts)
  title: z.string().min(1).max(120).optional(),
  description: z.string().max(2000).optional(),
  agenda: z.string().max(2000).optional(),
  teamIds: z.array(objectId).min(1).optional(),
  partnerTeamIds: z.array(objectId).max(10).optional(), // 공동 일정 협력 과 다시 정하기 (undefined = 변경 없음)
  categoryId: objectId.nullable().optional(),
  assignees: z.array(objectId).optional(),
  startDate: z.string().optional(),
  endDate: z.string().optional(),
  allDay: z.boolean().optional(),
  status: z.enum(["todo", "in_progress", "done", "hold"]).optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  location: z.string().max(120).optional(),
  resourceIds: z.array(objectId).max(40, "장비는 최대 40개까지 선택할 수 있어요").optional(), // undefined = 장비 변경 없음
  resourceOwners: z.record(objectId, objectId).optional(), // 장비별 담당자 (resourceId → userId)
  // 식순·타임테이블 — 촬영 등 진행 순서가 있는 업무. undefined = 변경 없음
  program: z.array(programRowSchema).max(100, "식순은 100줄까지예요").optional(),
});

// 행사 관리 — 행사(컨테이너) + 그 안의 투두(items) 칸반
// 행사 — 알아야 할 내용(brief)·집합·포지션
const eventBriefSchema = z.object({
  dress: z.string().max(300).optional().default(""),
  caution: z.string().max(1000).optional().default(""),
  delivery: z.string().max(500).optional().default(""),
  contact: z.string().max(300).optional().default(""),
});
const eventPositionSchema = z.object({
  id: z.string().optional(), // 기존 항목이면 _id 유지
  name: z.string().trim().min(1, "포지션 이름을 입력하세요").max(30),
  userIds: z.array(objectId).max(10).optional().default([]),
  note: z.string().max(200).optional().default(""),
});
const hhmm = z.string().regex(/^(\d{2}:\d{2})?$/, "집합 시간 형식이 잘못됐어요");
export const eventCreateSchema = z.object({
  title: z.string().min(1, "프로젝트명을 입력하세요").max(200),
  description: z.string().max(2000).optional().default(""), // 자유 메모
  teamIds: z.array(objectId).optional().default([]), // 부장단·관리자가 고른 과 (과원은 서버가 자기 과로)
  managerId: objectId.nullable().optional(), // (사용 안 함)
  eventDate: z.string().nullable().optional(),
  endDate: z.string().nullable().optional(), // 여러 날 행사의 마지막 날
  prepStart: z.string().nullable().optional(), // 준비 시작일
  location: z.string().max(120).optional().default(""),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional().default("normal"), // (사용 안 함)
  meetTime: hhmm.optional().default(""),
  meetPlace: z.string().max(120).optional().default(""),
  brief: eventBriefSchema.optional(),
  parentId: objectId.nullable().optional(), // 세부 행사로 만들 때 큰 행사
  force: z.boolean().optional(), // 비슷한 행사가 있어도 새로 만들기
  type: z.enum(["", "seminar", "gathering", "exhibition", "concert", "class"]).optional().default(""), // 행사 유형 — 고르면 템플릿(마일스톤·할 일)
  color: z.string().regex(/^(#[0-9a-fA-F]{6})?$/).optional().default(""),
  ongoing: z.boolean().optional().default(false), // 상시 프로젝트 (행사일 없음)
});
const eventMilestoneSchema = z.object({
  id: z.string().optional(),
  title: z.string().trim().min(1, "마일스톤 이름을 입력하세요").max(100),
  offset: z.number().int().min(-365).max(365).nullable().optional(), // 행사일 기준 D-n
  date: z.string().nullable().optional(),
  done: z.boolean().optional().default(false),
  time: z.string().max(20).optional().default(""),
  round: z.string().max(6).optional().default(""),
  mtype: z.enum(["", "check", "rehearsal", "meeting", "deadline"]).optional().default(""),
  visibility: z.enum(["all", "leads", "me"]).optional().default("all"),
  teamId: objectId.nullable().optional(), // 담당 과
  assigneeId: objectId.nullable().optional(), // 담당자 — 그 사람의 TODO로 들어간다
  assigneeIds: z.array(objectId).max(10, "담당자는 10명까지예요").optional(), // 담당자 여러 명 (보내면 assigneeId보다 먼저)
});
const eventItemSchema = z.object({
  id: z.string().optional(), // 기존 항목이면 _id 유지
  title: z.string().min(1).max(200),
  status: z.enum(["todo", "doing", "hold", "review", "done"]).optional().default("todo"),
  teamId: objectId.nullable().optional(),
  assigneeId: objectId.nullable().optional(),
  dueDate: z.string().nullable().optional(),
  note: z.string().max(500).optional().default(""),
  visibility: z.enum(["all", "leads", "me"]).optional().default("all"),
});
export const eventUpdateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).optional(),
  teamIds: z.array(objectId).min(1).optional(),
  managerId: objectId.nullable().optional(),
  eventDate: z.string().nullable().optional(),
  endDate: z.string().nullable().optional(), // 여러 날 행사의 마지막 날
  prepStart: z.string().nullable().optional(), // 준비 시작일
  location: z.string().max(120).optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  meetTime: hhmm.optional(),
  meetPlace: z.string().max(120).optional(),
  brief: eventBriefSchema.optional(),
  positions: z.array(eventPositionSchema).max(30, "포지션은 30개까지예요").optional(),
  items: z.array(eventItemSchema).max(200, "할 일은 200개까지예요").optional(),
  program: z.array(programRowSchema).max(100, "식순은 100줄까지예요").optional(),
  closed: z.boolean().optional(), // 행사 종료(보관)/재개
  retro: z.object({ good: z.string().max(1500).optional().default(""), bad: z.string().max(1500).optional().default(""), next: z.string().max(1500).optional().default("") }).optional(), // 회고
  type: z.enum(["", "seminar", "gathering", "exhibition", "concert", "class"]).optional(),
  stage: z.enum(["plan", "prep", "rehearsal", "day", "wrap"]).optional(),
  milestones: z.array(eventMilestoneSchema).max(40, "마일스톤은 40개까지예요").optional(),
  applyTemplate: z.enum(["seminar", "gathering", "exhibition", "concert", "class"]).optional(), // 템플릿 마일스톤·할 일 더하기
  color: z.string().regex(/^(#[0-9a-fA-F]{6})?$/).optional(),
  ongoing: z.boolean().optional(),
  onHold: z.boolean().optional(),
  baseUpdatedAt: z.string().optional(), // 화면이 불러온 시점 — 그 뒤에 다른 사람이 목록을 고쳤으면 덮어쓰지 않는다
});

const directiveTargetSchema = z.object({
  userId: z.string().min(1),
  note: z.string().max(300).optional().default(""),
});

// TODO — 과장이 과원에게 (받는 과원 1명 이상)
export const directiveCreateSchema = z.object({
  title: z.string().min(1, "TODO 제목을 입력하세요").max(200),
  body: z.string().max(2000).optional().default(""),
  teamId: z.string().optional(), // 관리자가 고른 과 (과장은 서버가 자기 과로)
  dueDate: z.string().nullable().optional(), // ISO date 또는 null
  priority: z.enum(["low", "normal", "high", "urgent"]).optional().default("normal"),
  assignments: z.array(directiveTargetSchema).max(100).optional().default([]),
  kind: z.enum(["delegate", "self"]).optional().default("delegate"), // self = 직접 할 일 (받는 사람 = 나)
});

const assignmentSchema = z.object({
  userId: z.string().min(1),
  note: z.string().max(300).optional().default(""),
  done: z.boolean().optional().default(false),
});

export const directiveUpdateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  body: z.string().max(2000).optional(),
  dueDate: z.string().nullable().optional(),
  priority: z.enum(["low", "normal", "high", "urgent"]).optional(),
  status: z.enum(["todo", "in_progress", "review", "done", "hold"]).optional(),
  review: z.enum(["approve", "reject"]).optional(), // 점검 — 확인 완료 / 다시 요청 (지시한 사람)
  reviewNote: z.string().max(300).optional(),
  assignments: z.array(assignmentSchema).optional(),
  myDone: z.boolean().optional(), // 과원 — 내 몫 완료 체크
  nudge: z.boolean().optional(), // 재촉 — 아직 안 끝낸 사람에게 다시 알림 (12시간에 한 번)
});

// 공지사항
export const noticeCreateSchema = z.object({
  title: z.string().min(1, "공지 제목을 입력하세요").max(200),
  body: z.string().max(5000).optional().default(""),
  pinned: z.boolean().optional().default(false),
  teamId: objectId.nullable().optional().default(null), // 대상 과 (null = 전체 공지 — 부장단·관리자만)
});
export const noticeUpdateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  body: z.string().max(5000).optional(),
  pinned: z.boolean().optional(),
});

// 피드백 게시판
export const feedbackCreateSchema = z.object({
  type: z.enum(["feature", "bug", "improve"]),
  title: z.string().min(1, "제목을 입력하세요").max(200),
  body: z.string().max(3000).optional().default(""),
});
export const feedbackUpdateSchema = z.object({
  type: z.enum(["feature", "bug", "improve"]).optional(),
  title: z.string().min(1).max(200).optional(),
  body: z.string().max(3000).optional(),
  status: z.enum(["open", "in_progress", "done", "declined"]).optional(),
  vote: z.boolean().optional(), // true=공감, false=공감 취소
});
export const feedbackCommentSchema = z.object({
  body: z.string().min(1, "댓글 내용을 입력하세요").max(1000),
});

// 내 계정 — 이름·비밀번호 변경 (이메일은 로그인 식별자라 수정 불가)
export const meUpdateSchema = z.object({
  name: z.string().min(2, "이름은 2자 이상").max(30).optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8, "새 비밀번호는 8자 이상").max(100).optional(),
  // 텔레그램 — 여기서는 연동 해제("")만. 연결은 연동 코드(/연동)·미니 앱으로만 (남의 챗 ID를 적어 가로채지 못하게)
  telegramChatId: z.literal("", { errorMap: () => ({ message: "텔레그램 연결은 연동 코드로만 할 수 있어요." }) }).optional(),
  // 모바일 하단 메뉴 (빈 배열 = 기본으로)
  mobileNav: z.array(z.string().regex(/^\/[a-z/-]{1,40}$/)).max(5).optional(),
  // 즐겨찾기 장비 (자원 타임라인)
  favResources: z.array(z.string().regex(/^[0-9a-fA-F]{24}$/)).max(100).optional(),
  // 텔레그램 알림 수신 설정 — 항목별 on/off (앱 내 알림은 항상 생성)
  notifyPrefs: z
    .object({
      assign: z.boolean().optional(),
      due: z.boolean().optional(),
      late: z.boolean().optional(),
      directive: z.boolean().optional(),
      equip: z.boolean().optional(),
      weekly: z.boolean().optional(),
      contest: z.boolean().optional(),
      plan: z.boolean().optional(),
      birthday: z.boolean().optional(),
      equipTeam: z.boolean().optional(),
    })
    .optional(),
});

// 개인 캘린더 일정
export const personalEventSchema = z.object({
  title: z.string().min(1, "제목을 입력하세요").max(120),
  startDate: z.string().min(1),
  endDate: z.string().min(1),
  allDay: z.boolean().optional().default(true),
  memo: z.string().max(1000).optional().default(""),
  location: z.string().max(120).optional().default(""),
  // 반복 — 등록할 때만 사용 (최대 1년)
  repeat: z.string().regex(REPEAT_RE, "반복 형식이 잘못됐습니다").optional(),
  repeatUntil: z.string().optional(),
  repeatDates: z.array(z.string()).max(MAX_REPEAT_DATES).optional(),
});

export const teamSchema = z.object({
  name: z.string().min(1, "팀 이름을 입력하세요").max(30),
  slug: z
    .string()
    .min(1)
    .max(30)
    .regex(/^[a-z0-9-]+$/, "slug는 영문 소문자·숫자·하이픈만"),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "색상 형식: #RRGGBB"),
  description: z.string().max(200).optional().default(""),
  // 팀 텔레그램 그룹방 챗 ID (음수 허용, 빈 문자열 = 브리핑 끔)
  telegramChatId: z.string().max(32).regex(/^-?\d*$/, "챗 ID는 숫자만 입력하세요").optional(),
  // 과별 기능 켜기/끄기
  features: z.object({
    pipeline: z.boolean(), assignments: z.boolean(), eventPositions: z.boolean(), stats: z.boolean(), contests: z.boolean().optional().default(false),
  }).optional(),
  order: z.number().int().min(0).max(999).optional(),
  contestFields: z.array(z.enum(FIELD_KEYS)).max(FIELD_KEYS.length).optional(),
});

const roleEnum = z.enum(["admin", "manager", "deputy", "secretary", "leader", "vice_leader", "member"]);

// 직급·소속 과 지정 — 과장·부과장·과원이면 teamId(활성 과) 필요, 부장단·관리자는 소속 없음
export const approveSchema = z.object({
  role: roleEnum,
  teamId: z.string().nullable().optional(),
});

export const userUpdateSchema = z.object({
  role: roleEnum.optional(),
  teamId: z.string().nullable().optional(),
  status: z.enum(["active", "disabled"]).optional(),
});

// 부재·휴가 등록
export const absenceSchema = z.object({
  userId: z.string().regex(/^[0-9a-fA-F]{24}$/, "대상을 선택하세요"),
  type: z.enum(["vacation", "half_am", "half_pm", "business", "training", "etc"]),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "시작일을 입력하세요"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "종료일을 입력하세요"),
  note: z.string().max(200).optional().default(""),
});

// 부재 수정 — 대상(userId)은 바꾸지 않고 유형·기간·메모만
export const absenceUpdateSchema = z.object({
  type: z.enum(["vacation", "half_am", "half_pm", "business", "training", "etc"]),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "시작일을 입력하세요"),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "종료일을 입력하세요"),
  note: z.string().max(200).optional().default(""),
});

export const resourceSchema = z.object({
  name: z.string().min(1, "자원 이름을 입력하세요").max(60),
  categoryId: z.string().min(1, "분류를 선택하세요"),
  ownerTeamId: z.string().nullable().optional().default(null), // 관리 팀 (null = 공용)
  managerId: z.string().nullable().optional().default(null), // 관리 담당자
});
export const resourceCategorySchema = z.object({
  name: z.string().min(1, "분류 이름을 입력하세요").max(30),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "색상은 #RRGGBB 형식").optional(),
});

export const categorySchema = z.object({
  name: z.string().min(1, "분류 이름을 입력하세요").max(30),
  teamId: objectId.nullable().optional().default(null), // 과 전용 분류 (null = 전체 공통)
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "색상 형식: #RRGGBB"),
  isShoot: z.boolean().optional(), // 📸 촬영 분류
  steps: z.array(z.string().max(20)).max(8).optional(), // 작업 단계 (lib/workSteps.ts)
});

export const reservationSchema = z.object({
  resourceId: z.string().min(1),
  teamId: z.string().optional(), // 부장단·관리자가 고른 과 (과원은 서버가 자기 과로)
  startAt: z.string().min(1), // ISO datetime
  endAt: z.string().min(1),
  note: z.string().max(300).optional().default(""),
  batch: z.boolean().optional(), // 여러 개를 이어서 예약 — 과원 알림은 마지막에 한 번 (/api/reservations/announce)
});
