import { Schema, models, model } from "mongoose";

// 일정 카테고리 (예: 회의, 촬영, 편집, 행사 …) — 관리자에서 관리. 과마다 따로 두거나 전체 공통으로
const CategorySchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    color: { type: String, required: true, default: "#8b95a1" },
    isActive: { type: Boolean, default: true },
    // 📸 촬영 분류 — 촬영 진행 자동 켜기·촬영 가능 여부 묻기·촬영 목록·통계 기준 (lib/pipeline.ts isShootCategory).
    // 기본값을 두지 않는다 — 값이 없는 예전 분류는 이름("촬영")으로 판단
    isShoot: { type: Boolean },
    // 작업 단계 — 이 분류 일정에 붙는 체크 단계 (예: 디자인 시안 → 검토 → 수정 → 확정 → 납품). 비어 있으면 없음
    steps: { type: [String], default: [] },
    teamId: { type: Schema.Types.ObjectId, ref: "Team", default: null, index: true }, // 과 전용 분류 (null = 전체 공통)
    createdBy: { type: Schema.Types.ObjectId, ref: "User" },
  },
  { timestamps: true }
);

export const Category = models.Category || model("Category", CategorySchema);
