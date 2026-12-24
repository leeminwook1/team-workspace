import { Schema, models, model } from "mongoose";

// 과제 사진에서 잰 값(밝기·선명도·색) — 레퍼런스 모음과 성장 기록에서 쓴다. 사진이 아니라 숫자만 둔다.
// 과제 응답(/api/assignments/:id)에 섞이면 과 전체에 보이므로 사진 문서에 넣지 않고 따로 둔다. 사진을 지우면 함께 지운다.
const PhotoMeasureSchema = new Schema(
  {
    pathname: { type: String, required: true, unique: true },
    v: { type: Number, required: true }, // 재는 방법이 바뀌면 올려서 다시 잰다
    m: { type: Schema.Types.Mixed, default: null }, // lib/photoCheck.ts Measure. null = 열 수 없는 사진
  },
  { timestamps: true }
);

export const PhotoMeasure = models.PhotoMeasure || model("PhotoMeasure", PhotoMeasureSchema);
