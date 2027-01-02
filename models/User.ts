import mongoose, { Schema, models, model } from "mongoose";

// 단일 역할 체계 — 역할 하나 + 소속 팀 1개 (1인 1팀)
// 전사 역할(admin/manager/deputy/secretary): 전체 팀 조회, teamId 없음(null)
// 팀 역할(leader/vice_leader/member): teamId 필수
const UserSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    mustChangePassword: { type: Boolean, default: false }, // 관리자가 임시 비밀번호를 발급하면 true — 본인이 바꿀 때까지 화면 위에 안내
    name: { type: String, required: true, trim: true },
    role: {
      type: String,
      enum: ["admin", "manager", "deputy", "secretary", "leader", "vice_leader", "member"],
      default: "member",
    },
    teamId: { type: Schema.Types.ObjectId, ref: "Team", default: null },
    status: {
      type: String,
      enum: ["pending", "active", "disabled"],
      default: "pending", // 가입 = 승인 대기
      index: true,
    },
    // 모바일 하단 메뉴 — 고른 메뉴 주소(최대 5개, 순서대로). 비어 있으면 기본 (components/NavLinks.tsx)
    mobileNav: { type: [String], default: undefined },
    // 내가 숨긴 메뉴 — 부장단·과장·부과장이 각자 (과에서 숨긴 것과 합쳐서 숨김, lib/navAccess.ts)
    myHiddenNav: { type: [String], default: undefined },
    // 홈 위젯 배치 — 순서대로 렌더, size: 1(반폭)|2(전폭). 비어 있으면 기본 배치 사용
    homeLayout: {
      type: [{ _id: false, id: { type: String, required: true }, size: { type: Number, default: 1 } }],
      default: undefined,
    },
    homeLayoutV: { type: Number, default: 0 }, // 2 = 숫자 요약·응답 카드도 위젯으로 저장한 배치 (그 전 배치엔 맨 위에 붙여 준다)
    // 처음 쓰는 사람 안내 — 화면별 첫 방문 안내(본 것)·홈 시작하기 카드 닫음·안내 모두 끄기 (lib/guides.ts)
    guide: {
      seen: { type: [String], default: undefined },
      startDone: { type: Boolean, default: false },
      off: { type: Boolean, default: false },
    },
    // 즐겨찾기 장비 — 자원 타임라인 트리 상단에 고정
    favResources: [{ type: Schema.Types.ObjectId, ref: "Resource" }],
    // iCal 구독 토큰 — /api/ical/<token> 피드 (빈 문자열 = 미발급, 재발급 시 이전 URL 무효화)
    icalToken: { type: String, default: "" },
    // 공지 마지막 열람 시각 — 이후 생성된 공지가 '안 읽음'. Notice.readBy 배열(무제한 성장) 대체
    lastNoticeReadAt: { type: Date, default: null },
    // 텔레그램 알림 — 봇과 대화하는 챗 ID (빈 문자열 = 미연동)
    telegramChatId: { type: String, default: "" },
    tgFail: { type: { _id: false, chat: String, kind: String, at: Date }, default: undefined }, // 알림이 안 가는 이유 (lib/tgHealth.ts) — 다시 가면 지워진다
    // 텔레그램 알림 수신 설정 — false인 항목은 텔레그램 발송 생략 (앱 내 알림은 항상 생성)
    notifyPrefs: {
      assign: { type: Boolean, default: true }, // 담당자 배정 (업무·행사)
      due: { type: Boolean, default: true }, // 오늘 마감 리마인더
      late: { type: Boolean, default: true }, // 지연(마감 지난) 업무 리마인더
      directive: { type: Boolean, default: true }, // 지시(TODO)
      equip: { type: Boolean, default: true }, // 장비 예약·반납
      weekly: { type: Boolean, default: true }, // 주간 촬영 보고 (월 09시, 과장·부과장)
      contest: { type: Boolean, default: true }, // 새 사진 공모전 (매일 아침, 공모전 기능을 켠 과)
      plan: { type: Boolean, default: true }, // 다음 주 개인 일정 확인 (일요일 저녁)
      equipTeam: { type: Boolean, default: true }, // 우리 과 누가 장비를 빌림·반납
      birthday: { type: Boolean, default: true }, // 생일 알림 (부장단·과장)
    },
    // 고정 일정 — 매주 반복되는 바쁜 시간 (예: 평일 9~18 회사). 면담 추천·모임 날짜·담당자 배정 때 피한다 (lib/weeklyBusy.ts)
    weeklyBusy: [{
      _id: false,
      label: { type: String, default: "", maxlength: 40 },
      days: [{ type: Number, min: 0, max: 6 }], // 0=일 … 6=토
      start: { type: String, required: true }, // "09:00"
      end: { type: String, required: true }, // "18:00" (start보다 작으면 다음 날까지 — 야간)
    }],
    // 주간 개인 일정 확인 알림 보낸 주 (일요일 저녁, 중복 방지) — "2026-12-13"
    weeklyCheckSent: { type: String, default: "" },
    // 텔레그램 연동 코드 — 설정에서 발급, 봇에게 /연동 <코드> 전송으로 챗 ID 자동 연결 (10분 유효)
    tgLinkCode: { type: String, default: "" },
    tgLinkCodeExp: { type: Date, default: null },
    // 텔레그램 대화 중 임시 상태 (lib/tgDraft.ts) — "그냥 쓰기" 등록 대기 문장 / 과제 사진 묶음 / 반납 이상 내용 입력 대기
    // { kind: "text"|"photo"|"issue", at, ...종류별 값 } — 30분 지나면 무시
    tgDraft: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: true }
);

UserSchema.index({ teamId: 1, role: 1, status: 1 }); // 팀장·팀원 조회(알림 대상, 팀 현황)용

export const User = models.User || model("User", UserSchema);
export type UserDoc = mongoose.InferSchemaType<typeof UserSchema>;
