import { Schema, models, model } from "mongoose";

// 공모전 — 매일 아침 공모전 사이트(위비티·콘테스트코리아)에서 관심 분야별로 모아 온다 (lib/contests.ts).
// 같은 공모전이 두 사이트에 올라오면 titleKey(제목 정규화)로 한 건으로 합친다.
const ContestSchema = new Schema(
  {
    titleKey: { type: String, required: true, unique: true }, // 중복 판별용 정규화 제목
    title: { type: String, required: true, maxlength: 300 },
    host: { type: String, default: "", maxlength: 300 }, // 주최·주관
    target: { type: String, default: "", maxlength: 300 }, // 응모 대상
    region: { type: String, default: "", maxlength: 100 }, // 대회 지역 (콘테스트코리아만 제공)
    seoul: { type: Boolean, default: false }, // 서울 주최·개최
    fields: { type: [String], default: [] }, // 분야 (lib/fields.ts) — 과마다 관심 분야만 본다
    startDate: { type: Date, default: null }, // 접수 시작
    endDate: { type: Date, default: null }, // 접수 마감 (그날 23:59 KST)
    prize: { type: String, default: "", maxlength: 300 },
    summary: { type: String, default: "", maxlength: 600 }, // 소개 앞부분
    image: { type: String, default: "" }, // 포스터
    homepage: { type: String, default: "" }, // 주최측 접수 페이지
    // 출처 — 한 공모전이 여러 사이트에 있을 수 있다
    sources: [{ _id: false, site: String, url: String }],
    firstSeenAt: { type: Date, default: Date.now }, // 처음 발견한 때 (NEW 표시·아침 보고 기준)
    reported: { type: Boolean, default: false }, // 아침 보고에 포함됨
    stars: [{ type: Schema.Types.ObjectId, ref: "User" }], // 관심 표시한 사람
    // 출품 — 과마다 하나. [출품 준비]를 누르면 마감일 일정(담당자 지정)이 생기고 결과까지 기록
    entries: [{
      _id: false,
      teamId: { type: Schema.Types.ObjectId, ref: "Team", required: true },
      taskId: { type: Schema.Types.ObjectId, ref: "Task", default: null },
      createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
      result: { type: String, enum: ["", "submitted", "award", "none"], default: "" }, // 준비 중 / 출품함 / 입상 / 미입상
      resultNote: { type: String, default: "", maxlength: 200 }, // 예: 장려상
      at: { type: Date, default: Date.now },
    }],
  },
  { timestamps: true }
);

ContestSchema.index({ endDate: 1 });
ContestSchema.index({ fields: 1, endDate: 1 });
ContestSchema.index({ firstSeenAt: -1 });

export const Contest = models.Contest || model("Contest", ContestSchema);
