import { Schema, models, model } from "mongoose";

// 과(=팀) — DB로 관리. 과마다 쓰는 기능을 켜고 끈다 (features).
// features가 없는 과는 기본 기능만 쓴다 (사진과는 scripts/migrate-multi-dept.ts 로 켠다) — lib/dept.ts
const TeamSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    color: { type: String, required: true, default: "#3182f6" },
    description: { type: String, default: "" },
    // 팀 텔레그램 그룹방 챗 ID — 등록하면 매일 아침 팀 브리핑 발송 (봇을 그룹에 초대 후 /챗아이디로 확인)
    telegramChatId: { type: String, default: "" },
    tgFail: { type: { _id: false, chat: String, kind: String, at: Date }, default: undefined }, // 알림이 안 가는 이유 (lib/tgHealth.ts) — 다시 가면 지워진다
    briefedOn: { type: String, default: "" }, // 그룹방 아침 브리핑을 보낸 날 (KST YYYY-MM-DD) — 여러 크론이 불러도 하루 한 번만
    isActive: { type: Boolean, default: true },
    // 테스트과 — 직급별 화면 점검용. 관리자·그 과 사람에게만 목록에 보인다 (lib/dept.ts visibleDepts)
    isTest: { type: Boolean, default: false },
    // 과별 기능 — 사진과 맞춤 기능을 다른 과에서는 끌 수 있다
    features: {
      type: {
        _id: false,
        pipeline: { type: Boolean, default: false }, // 촬영 진행 (촬영→백업→셀렉→보정→보고)
        assignments: { type: Boolean, default: false }, // 과제·베스트 컷
        eventPositions: { type: Boolean, default: false }, // 행사 포지션 배치
        stats: { type: Boolean, default: false }, // 촬영 통계
        contests: { type: Boolean, default: false }, // 사진 공모전 모아 보기
      },
      default: undefined,
    },
    order: { type: Number, default: 0 }, // 표시 순서
    contestFields: { type: [String], default: undefined }, // 공모전·전시 관심 분야 (lib/fields.ts) — 없으면 사진
    hiddenNav: { type: [String], default: [] }, // 이 과에서 숨긴 메뉴 (lib/nav.ts href) — 숨긴 것만 저장해 새 메뉴는 기본으로 보인다
    // 협력 과 — 행사 촬영처럼 자주 같이 하는 과 (양쪽에 함께 저장). 공동 일정·담당자·장비 대여 요청을 일정 화면에서 바로 (lib/partners.ts)
    partners: [{ type: Schema.Types.ObjectId, ref: "Team" }],
    // 촬영 진행 단계 — 비어 있으면 사진과 기본(촬영·백업·셀렉·보정·보고), 이름에 '영상'이 있으면 영상 기본(촬영·백업·편집·보고) (lib/pipeline.ts)
    pipelineSteps: { type: [String], default: undefined },
    // SNS 관리 — 과 로고(png)와 새 게시물의 기본 모양·해시태그 (lib/snsShared.ts)
    sns: { type: { _id: false, logo: String, look: Schema.Types.Mixed, tags: String }, default: undefined },
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

export const Team = models.Team || model("Team", TeamSchema);
