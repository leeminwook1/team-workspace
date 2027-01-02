import { Schema, models, model } from "mongoose";

// 식순·타임테이블 한 줄 (촬영 등 일부 업무) — 행사 식순과 동일 구조
const TaskProgramSchema = new Schema(
  {
    time: { type: String, default: "", maxlength: 40 },
    title: { type: String, required: true, maxlength: 200 },
    note: { type: String, default: "", maxlength: 200 },
    must: { type: Boolean, default: false }, // ⭐ 필수 컷
  },
  { _id: true }
);

// 촬영 진행 단계 필드 — 주관 과(pipeline)와 협력 과(teamPipes)가 같은 모양을 쓴다 (lib/pipeline.ts)
const stepDates = () => ({
  shoot: { type: Date, default: null },
  backup: { type: Date, default: null },
  select: { type: Date, default: null },
  retouch: { type: Date, default: null },
  edit: { type: Date, default: null }, // 편집 (영상과)
  report: { type: Date, default: null },
});
const stepUsers = () => ({
  shoot: { type: Schema.Types.ObjectId, ref: "User", default: null },
  backup: { type: Schema.Types.ObjectId, ref: "User", default: null },
  select: { type: Schema.Types.ObjectId, ref: "User", default: null },
  retouch: { type: Schema.Types.ObjectId, ref: "User", default: null },
  edit: { type: Schema.Types.ObjectId, ref: "User", default: null },
  report: { type: Schema.Types.ObjectId, ref: "User", default: null },
});
// 공동 일정의 협력 과 촬영 진행 — 과마다 따로 체크 (lib/pipelines.ts)
const TeamPipeSchema = new Schema(
  {
    teamId: { type: Schema.Types.ObjectId, ref: "Team", required: true },
    on: { type: Boolean, default: true },
    steps: stepDates(),
    stepBy: stepUsers(),
    reportDue: { type: Date, default: null },
    selectDue: { type: Date, default: null },
  },
  { _id: false }
);

// 설계 4.3 — 업무 = 달력 이벤트
const TaskSchema = new Schema(
  {
    title: { type: String, required: true, trim: true },
    description: { type: String, default: "" },
    agenda: { type: String, default: "", maxlength: 2000 }, // 회의 안건 (회의·모임 분류) — 알림·회의록에 같이 (lib/meeting.ts)
    teamIds: [{ type: Schema.Types.ObjectId, ref: "Team", required: true }], // 다중 팀(협업 업무)
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", default: null }, // 일정 카테고리(선택)
    assignees: [{ type: Schema.Types.ObjectId, ref: "User" }],
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },

    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    allDay: { type: Boolean, default: true },

    // 반복 일정 — 같은 반복 묶음의 오커런스들이 공유하는 id (생성 시 확정, null = 단건)
    recurrenceId: { type: Schema.Types.ObjectId, default: null, index: true },
    // 반복 규칙 — 크론이 오커런스를 이어서 생성(롤링 연장)할 때 사용
    // 매일·매주·격주·매월·d<N>(N일마다)·w<N>(N주마다)·dates(날짜 지정 — 크론 연장 없음) — lib/repeatRule
    repeatFreq: { type: String, default: null, match: /^(daily|weekly|biweekly|monthly|dates|d\d{1,2}|w\d{1,2})$/ },
    repeatUntil: { type: Date, default: null }, // 반복 종료(그날 포함 다음날 자정)

    status: { type: String, enum: ["todo", "in_progress", "done", "hold"], default: "todo" },
    autoDoneAt: { type: Date, default: null }, // 밤 자동 완료 시각 (lib/autoDone.ts) — 사람이 완료한 것과 구분
    priority: { type: String, enum: ["low", "normal", "high", "urgent"], default: "normal" },

    tags: [{ type: String }],
    location: { type: String, default: "" },

    // 식순·타임테이블 — 촬영 등 진행 순서가 있는 업무에서만 사용 (없으면 표시 안 함)
    program: { type: [TaskProgramSchema], default: [] },

    // 참석 확인 (모임) — 켜면 과원 전체(targets)에게 참석/불참/미정 응답을 받는다 (lib/rsvp.ts)
    rsvp: {
      on: { type: Boolean, default: false },
      // meeting = 모임 참석 확인(참석·불참·미정) · shoot = 촬영 가능 여부(가능·불가·미정, 담당자 없이 올린 촬영)
      kind: { type: String, enum: ["meeting", "shoot"], default: "meeting" },
      deadline: { type: Date, default: null }, // 응답 마감 (이날 아침 미응답자 재알림)
      targets: [{ type: Schema.Types.ObjectId, ref: "User" }],
      responses: [{
        _id: false,
        userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
        status: { type: String, enum: ["yes", "no", "maybe"], required: true },
        reason: { type: String, default: "", maxlength: 200 },
        at: { type: Date, default: Date.now },
      }],
      remindedAt: { type: Date, default: null },
      // 과별로 따로 묻기 (공동 촬영의 촬영 가능 여부) — 과마다 묻기·마감을 따로 한다 (lib/rsvp.ts)
      split: { type: Boolean, default: false },
      askedTeams: [{ type: Schema.Types.ObjectId, ref: "Team" }], // 물어본 과
      closedTeams: [{ type: Schema.Types.ObjectId, ref: "Team" }], // 마감한 과 (담당자 지정·마감하기)
      teamOf: { type: Schema.Types.Mixed, default: undefined }, // { userId: teamId } — 대상자 소속 과
      // 보낸 텔레그램 메시지 — 누가 응답하면 모두의 메시지를 현황으로 고쳐 쓴다
      tgMessages: [{
        _id: false,
        userId: { type: Schema.Types.ObjectId, ref: "User" },
        chatId: { type: String },
        messageId: { type: Number },
      }],
      // 과 단체방에 올린 현황 카드 (마감일 아침) — 누가 응답하면 인원수만 고쳐 쓴다 (lib/rsvp.ts sendRsvpGroupCards)
      groupMessages: [{
        _id: false,
        teamId: { type: Schema.Types.ObjectId, ref: "Team" },
        chatId: { type: String },
        messageId: { type: Number },
      }],
    },

    // 촬영 진행 관리 — 촬영 → 백업 → 셀렉 → 보정 → 보고 (lib/pipeline.ts). 각 단계 완료 시각·처리자
    // (주관 과 = teamIds[0]의 진행. 공동 일정의 협력 과 진행은 teamPipes)
    pipeline: {
      on: { type: Boolean, default: false },
      steps: stepDates(),
      stepBy: stepUsers(),
      reportDue: { type: Date, default: null },
      selectDue: { type: Date, default: null }, // 셀렉 마감 — 바로 못 할 때 담당자가 정해두는 기한 (선택)
    },
    teamPipes: { type: [TeamPipeSchema], default: [] },

    // 촬영 기록 — 촬영 분류 일정에 적는다. 촬영 목록 엑셀에 쓰인다 (lib/shootRecord.ts)
    shoot: {
      type: new Schema({
        host: { type: String, default: "", maxlength: 60 }, // 주최
        summary: { type: String, default: "", maxlength: 500 }, // 주요설명
        format: { type: String, default: "", maxlength: 40 }, // 파일형식
        editor: { type: String, default: "", maxlength: 100 }, // 편집자
        hidden: { type: Boolean, default: false }, // 노출불가
      }, { _id: false }),
      default: undefined,
    },

    // 확정도 — confirmed(확정) / tentative(미정, 점선·알림 없음) / proposed(제안, 부장단·과장만 보임) (lib/certainty.ts)
    certainty: { type: String, enum: ["confirmed", "tentative", "proposed"], default: "confirmed" },

    // 작업 단계 — 분류에 정한 단계를 일정마다 체크 (촬영 진행과 별개, 모든 과)
    work: {
      type: [{ _id: false, name: { type: String, required: true, maxlength: 20 }, doneAt: { type: Date, default: null }, doneBy: { type: Schema.Types.ObjectId, ref: "User", default: null } }],
      default: undefined,
    },

    // 시간 맞춤 알림 보낸 표시 (중복 방지) — lib/timedNotices.ts
    notice: {
      eveAt: { type: Date, default: null }, // 오전 촬영 전날 저녁 안내
      wrapAt: { type: Date, default: null }, // 촬영 끝난 뒤 진행·반납 버튼
      minutesAt: { type: Date, default: null }, // 회의 끝난 뒤 "회의록 쓰실래요?" (lib/minutesPrompt.ts)
      meetingAt: { type: Date, default: null }, // 회의 당일 시작 무렵 "회의록은 여기서" 안내 (lib/minutesPrompt.ts)
    },

    // 이 일정이 생긴 출처 — 협업 요청 수락·공모전 출품 준비·전시 같이 가기 (화면에서 원래 항목으로 연결)
    origin: {
      kind: { type: String, enum: ["collab", "contest", "exhibition", "assignment", "event", null], default: null }, // assignment = 과제 출사 계획, event = 행사에서 달력에 올린 일정
      id: { type: Schema.Types.ObjectId, default: null },
    },

    // 연결된 같은 일정 — 여러 과가 같은 행사를 각자 등록(카테고리·담당자·포지션은 과마다)하고 이 값으로 묶는다.
    // 과 달력엔 자기 일정만, 부장단·관리자 달력엔 묶음을 하나로 보여준다
    linkGroup: { type: Schema.Types.ObjectId, default: null },
    allDepts: { type: Boolean, default: false }, // 🏢 전체 과 일정 (부장단·관리자가 올림) — 고치기·지우기는 부장단·관리자·올린 사람만
    // 부장단·과장 모임 — 부장단 일정으로 두고 부장단 + 고른 과 과장(heads) / 과장·부과장(leads)에게만 참석 확인.
    // 과원 달력엔 안 보이고, 물어본 과장은 달력·상세에서 본다 (app/api/tasks)
    audience: { type: String, enum: ["", "heads", "leads"], default: "" },

    // 다른 일정으로 합쳐져 휴지통에 간 경우 — 옛 링크를 남은 일정으로 잇고, 합친 사람이 되살릴 수 있게 (lib/taskMerge.ts)
    mergedInto: { type: Schema.Types.ObjectId, ref: "Task" },
    mergedBy: { type: Schema.Types.ObjectId, ref: "User" },

    deletedAt: { type: Date, default: null }, // 소프트 삭제 — 30일 내 복구 가능, 이후 크론이 완전 삭제
  },
  { timestamps: true }
);

// 설계 4.7 인덱스
TaskSchema.index({ teamIds: 1, startDate: 1 });
TaskSchema.index({ "origin.kind": 1, endDate: 1 });
TaskSchema.index({ linkGroup: 1 }, { sparse: true }); // 출품 마감 D-3 알림
TaskSchema.index({ assignees: 1, startDate: 1 });
TaskSchema.index({ assignees: 1, endDate: 1 }); // 내 담당(홈·iCal·/완료) — endDate 정렬
TaskSchema.index({ status: 1, endDate: 1 }); // 크론(마감·지연)·팀 현황 집계용
TaskSchema.index({ startDate: 1, endDate: 1 }); // 중복감지(팀무관 기간겹침)·기간 목록 스캔
TaskSchema.index({ recurrenceId: 1, startDate: 1 }); // 반복 롤링 연장 조회
TaskSchema.index({ "rsvp.on": 1, "rsvp.targets": 1, startDate: 1 }); // 응답 대기 모임 조회
TaskSchema.index({ deletedAt: 1 }, { sparse: true }); // 휴지통·퍼지용
TaskSchema.index({ "pipeline.on": 1, endDate: 1 }); // 촬영 진행 보드·통계
TaskSchema.index({ "teamPipes.teamId": 1, "teamPipes.on": 1 }); // 공동 일정 — 협력 과 촬영 진행

// 소프트 삭제 기본 필터 — deletedAt 있는 문서는 모든 조회에서 제외
// (휴지통 조회처럼 삭제분이 필요하면 쿼리에 deletedAt 조건을 직접 넣으면 이 필터를 건너뛴다)
TaskSchema.pre(["find", "findOne", "findOneAndUpdate", "countDocuments"], function (next) {
  const q = this.getQuery();
  if (!("deletedAt" in q)) this.where({ deletedAt: null });
  next();
});

export const Task = models.Task || model("Task", TaskSchema);
