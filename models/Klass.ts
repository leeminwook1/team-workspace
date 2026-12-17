import { Schema, models, model } from "mongoose";

// 클래스 — 무료·유료 강좌와 체험 (매일 아침 서울시 공공서비스예약·문화행사에서 관심 분야별로 모아 온다, lib/classes.ts)
// 모델 이름 Klass: class는 예약어라서
const KlassSchema = new Schema(
  {
    key: { type: String, required: true, unique: true }, // 출처:원본 id (중복 판별)
    site: { type: String, required: true }, // yeyak-edu | yeyak-culture | seoul-event
    title: { type: String, required: true, maxlength: 300 },
    category: { type: String, default: "", maxlength: 60 }, // 원본 분류 (예: 미술/공예, 교육/체험)
    fields: { type: [String], default: [] }, // 분야 (lib/fields.ts)
    place: { type: String, default: "", maxlength: 200 },
    gu: { type: String, default: "", maxlength: 20 }, // 자치구
    target: { type: String, default: "", maxlength: 200 }, // 대상
    fee: { type: String, default: "", maxlength: 200 },
    free: { type: Boolean, default: null }, // 무료 여부 (모르면 null)
    startDate: { type: Date, default: null }, // 진행 기간
    endDate: { type: Date, default: null },
    applyStart: { type: Date, default: null }, // 신청 기간 (공공서비스예약만)
    applyEnd: { type: Date, default: null },
    status: { type: String, default: "", maxlength: 30 }, // 원본 상태 (접수중·안내중·예약마감 …)
    image: { type: String, default: "" },
    url: { type: String, default: "" }, // 신청·안내 페이지
    lat: { type: Number, default: null }, // 위치 (지도·로드뷰)
    lng: { type: Number, default: null },
    firstSeenAt: { type: Date, default: Date.now },
    reported: { type: Boolean, default: false },
    stars: [{ type: Schema.Types.ObjectId, ref: "User" }], // 듣고 싶어요
  },
  { timestamps: true }
);

KlassSchema.index({ endDate: 1 });
KlassSchema.index({ fields: 1, endDate: 1 });
KlassSchema.index({ reported: 1 });

export const Klass = models.Klass || model("Klass", KlassSchema);
