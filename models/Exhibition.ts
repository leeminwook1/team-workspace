import { Schema, models, model } from "mongoose";

// 서울 전시 — 매일 아침 서울시 문화행사 API·사진 전시 공간에서 관심 분야별로 모아 온다 (lib/exhibitions.ts).
const ExhibitionSchema = new Schema(
  {
    key: { type: String, required: true, unique: true }, // 중복 판별 (정규화 제목 + 장소)
    title: { type: String, required: true, maxlength: 300 },
    subtitle: { type: String, default: "", maxlength: 300 }, // 작가·부제
    venue: { type: String, default: "", maxlength: 200 },
    address: { type: String, default: "", maxlength: 200 },
    gu: { type: String, default: "", maxlength: 20 }, // 자치구
    fields: { type: [String], default: [] }, // 분야 (lib/fields.ts)
    startDate: { type: Date, default: null },
    endDate: { type: Date, default: null }, // 그날 23:59 KST
    fee: { type: String, default: "", maxlength: 200 }, // 관람료 ("무료" 등)
    free: { type: Boolean, default: null }, // 무료 여부 (모르면 null)
    hours: { type: String, default: "", maxlength: 200 }, // 관람시간
    summary: { type: String, default: "", maxlength: 600 },
    image: { type: String, default: "" },
    homepage: { type: String, default: "" },
    lat: { type: Number, default: null }, // 위치 (지도·로드뷰) — 서울시 API 좌표
    lng: { type: Number, default: null },
    sources: [{ _id: false, site: String, url: String }],
    firstSeenAt: { type: Date, default: Date.now },
    reported: { type: Boolean, default: false },
    stars: [{ type: Schema.Types.ObjectId, ref: "User" }],
    // 같이 가기 — [같이 가기]로 만든 모임 일정 (과마다, 참석 확인 붙음)
    outings: [{
      _id: false,
      teamId: { type: Schema.Types.ObjectId, ref: "Team", required: true },
      taskId: { type: Schema.Types.ObjectId, ref: "Task", required: true },
      date: { type: Date, required: true },
      createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    }],
  },
  { timestamps: true }
);

ExhibitionSchema.index({ endDate: 1 });

export const Exhibition = models.Exhibition || model("Exhibition", ExhibitionSchema);
