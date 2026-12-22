import { Schema, models, model } from "mongoose";

// 행사 관리 — 행사(컨테이너) 하나당 그 안의 투두(items)를 칸반으로 관리.
// 행사는 모든 과가 함께 본다(중복 없이 하나). 관련된 과는 "합류"해서 teamIds에 들어가고, 합류한 과가 함께 관리한다.
// 큰 행사 안에 세부 행사를 둘 수 있다 (parentId — 한 단계).
// items 상태: todo(할 일) → doing(진행중) → done(완료)
const EventItemSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    status: { type: String, enum: ["todo", "doing", "hold", "review", "done"], default: "todo" }, // review = 점검 대기
    ownerId: { type: Schema.Types.ObjectId, ref: "User", default: null }, // 맡긴 사람(지시) — 담당자가 완료하면 이 사람이 점검
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null }, // 만든 사람 (공개 범위 판단)
    visibility: { type: String, enum: ["all", "leads", "me"], default: "all" }, // 공개 범위 (lib/itemVisibility.ts)
    teamId: { type: Schema.Types.ObjectId, ref: "Team", default: null }, // 담당 팀(팀별 필터)
    assigneeId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    dueDate: { type: Date, default: null }, // 투두 마감일(행사별 달력·지연 표시)
    note: { type: String, default: "", trim: true, maxlength: 500 },
  },
  { _id: true }
);

// 식순·타임테이블 한 줄 — 시간(자유 텍스트)·순서명·담당/비고. 입력 순서가 곧 진행 순서.
const EventProgramSchema = new Schema(
  {
    time: { type: String, default: "", trim: true, maxlength: 40 }, // "14:00" 또는 "14:00–14:10" 등 자유 입력
    title: { type: String, required: true, trim: true, maxlength: 200 },
    note: { type: String, default: "", trim: true, maxlength: 200 }, // 담당·비고
    must: { type: Boolean, default: false }, // ⭐ 필수 컷 — 꼭 찍어야 하는 순간
  },
  { _id: true }
);

// 포지션 — 촬영 당일 서 있는 위치(중앙·상수·하수·부감·3층 등)와 그 자리를 맡은 사람
const EventPositionSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 30 },
    userIds: [{ type: Schema.Types.ObjectId, ref: "User" }],
    note: { type: String, default: "", trim: true, maxlength: 200 }, // 역할 메모 (예: 전체 와이드, 출연자 등·퇴장)
  },
  { _id: true }
);

// 마일스톤 — 행사 흐름의 중간 목표 (기획안 확정 D-30, 리허설 D-3 …). offset이 있으면 행사일 기준이라 행사일을 바꾸면 같이 움직인다
const EventMilestoneSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 100 },
    offset: { type: Number, default: null }, // 행사일 기준 일수 (-30 = D-30). null이면 date 사용
    date: { type: Date, default: null },
    done: { type: Boolean, default: false },
    doneAt: { type: Date, default: null },
    time: { type: String, default: "", maxlength: 20 }, // 시간 (예: "14-18", "19:00")
    round: { type: String, default: "", maxlength: 6 }, // 회차 (예: "①", "2차")
    mtype: { type: String, enum: ["", "check", "rehearsal", "meeting", "deadline"], default: "" }, // 점검·리허설·회의·마감
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    visibility: { type: String, enum: ["all", "leads", "me"], default: "all" }, // 공개 범위
    // 담당 과·담당자 — 담당자를 정하면 그 사람의 TODO로 들어간다 (lib/milestoneTodo.ts)
    teamId: { type: Schema.Types.ObjectId, ref: "Team", default: null },
    assigneeId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    assigneeIds: [{ type: Schema.Types.ObjectId, ref: "User" }], // 담당자 여러 명 — 모두 끝내면 마일스톤 ✓ (assigneeId = 첫 사람, 예전 데이터용)
    directiveId: { type: Schema.Types.ObjectId, ref: "Directive", default: null },
  },
  { _id: true }
);

// 문서 — 마스터플랜·대본 일정표처럼 글과 표를 섞어 쓰는 칸 (blocks: text | table)
const EventDocSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 100 },
    blocks: { type: Schema.Types.Mixed, default: [] }, // [{ type: "text", text } | { type: "table", rows: string[][] }]
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null }, // 만든 사람 — 지우기는 만든 사람·행사 주인만
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    updatedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

// 자료 — 파일(Vercel Blob, private) 또는 링크. 분류별로 모으고 이미지는 썸네일·PDF는 바로 열기
const EventFileSchema = new Schema(
  {
    kind: { type: String, enum: ["file", "link"], default: "file" },
    name: { type: String, required: true, trim: true, maxlength: 200 },
    category: { type: String, default: "etc", maxlength: 20 }, // plan·cast·design·result·settle·etc
    pathname: { type: String, default: "" }, // 파일 — events/<행사>/<…>
    size: { type: Number, default: 0 },
    contentType: { type: String, default: "" },
    url: { type: String, default: "" }, // 링크
    uploadedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    at: { type: Date, default: Date.now },
  },
  { _id: true }
);

const EventSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, default: "", maxlength: 2000 },
    teamIds: [{ type: Schema.Types.ObjectId, ref: "Team" }], // 합류한 과 (함께 관리)
    parentId: { type: Schema.Types.ObjectId, ref: "Event", default: null }, // 세부 행사면 큰 행사
    managerId: { type: Schema.Types.ObjectId, ref: "User", default: null }, // 총괄 책임자 (없으면 만든 사람으로 본다)
    type: { type: String, enum: ["", "seminar", "gathering", "exhibition", "concert", "class"], default: "" }, // 행사 유형 (lib/eventTemplates.ts)
    stage: { type: String, enum: ["plan", "prep", "rehearsal", "day", "wrap"], default: "plan" }, // 진행 단계
    color: { type: String, default: "" }, // 프로젝트 색 (#RRGGBB, 비면 과 색) — 간트·카드
    ongoing: { type: Boolean, default: false }, // 상시 프로젝트 — 행사일 없이 계속
    onHold: { type: Boolean, default: false }, // 보류
    milestones: { type: [EventMilestoneSchema], default: [] },
    eventDate: { type: Date, default: null }, // 행사일 → D-day (여러 날 행사면 첫날)
    endDate: { type: Date, default: null }, // 여러 날 행사의 마지막 날 (연간 흐름 차트)
    prepStart: { type: Date, default: null }, // 준비 시작일 — 연간 흐름 차트의 준비 막대
    location: { type: String, default: "" },
    meetTime: { type: String, default: "" }, // 집합 시간 "HH:MM"
    meetPlace: { type: String, default: "", maxlength: 120 }, // 집합 장소
    // 알아야 할 내용 — 비어 있는 항목은 화면에 표시하지 않는다. 자유 메모는 description
    brief: {
      dress: { type: String, default: "", maxlength: 300 }, // 복장
      caution: { type: String, default: "", maxlength: 1000 }, // 촬영 주의 (플래시 금지·촬영 금지 구간 등)
      delivery: { type: String, default: "", maxlength: 500 }, // 납품 (마감·컷 수·규격)
      contact: { type: String, default: "", maxlength: 300 }, // 현장 연락처
    },
    positions: { type: [EventPositionSchema], default: [] },
    priority: { type: String, enum: ["low", "normal", "high", "urgent"], default: "normal" },
    items: { type: [EventItemSchema], default: [] }, // 행사 안의 투두(칸반 카드)
    program: { type: [EventProgramSchema], default: [] }, // 식순·타임테이블
    docs: { type: [EventDocSchema], default: [] }, // 문서 (글·표)
    files: { type: [EventFileSchema], default: [] }, // 자료 (파일·링크)
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    // 회고 — 끝난 뒤 적는 잘된 점·아쉬운 점·다음에 챙길 것. 복제하면 새 행사의 prevRetro로 넘어간다
    retro: { good: { type: String, default: "", maxlength: 1500 }, bad: { type: String, default: "", maxlength: 1500 }, next: { type: String, default: "", maxlength: 1500 }, by: { type: String, default: "" }, at: { type: Date, default: null } },
    prevRetro: { title: { type: String, default: "" }, date: { type: Date, default: null }, good: { type: String, default: "" }, bad: { type: String, default: "" }, next: { type: String, default: "" } },
    closedAt: { type: Date, default: null }, // 행사 종료(보관) 시각 — null이면 진행 중
    editedBy: { type: Schema.Types.ObjectId, ref: "User", default: null }, // 마지막으로 할 일·식순·포지션·마일스톤을 고친 사람 (동시 편집 막기)
    deletedAt: { type: Date, default: null }, // 소프트 삭제 — 30일 내 복구 가능, 이후 크론이 완전 삭제

  },
  { timestamps: true }
);

EventSchema.index({ eventDate: 1 });
EventSchema.index({ parentId: 1, eventDate: 1 });
EventSchema.index({ "positions.userIds": 1, eventDate: 1 }); // 내 캘린더·당일 알림
EventSchema.index({ "items.assigneeId": 1 });

export const Event = models.Event || model("Event", EventSchema);
