import { Schema, models, model } from "mongoose";

// 출사 계획 — 과제하러 출사 갈 때 올린다. 올리면 과 달력에 출사 일정(taskId)이 생기고 과장에게 알림 (lib/shootPlans.ts)
const ShootPlanSchema = new Schema(
  {
    assignmentId: { type: Schema.Types.ObjectId, ref: "Assignment", required: true, index: true },
    teamId: { type: Schema.Types.ObjectId, ref: "Team", required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    members: [{ type: Schema.Types.ObjectId, ref: "User" }], // 같이 가는 과원 (올린 사람 포함)
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    place: { type: String, default: "", maxlength: 120 },
    placeUrl: { type: String, default: "", maxlength: 500 }, // 장소 링크
    ownGear: { type: Boolean, default: false }, // 개인 장비 사용
    gearNote: { type: String, default: "", maxlength: 300 }, // 개인 장비 (예: 소니 A7M4 + 35mm)
    staff: { type: String, default: "", maxlength: 300 }, // 섭외한 인원 (예: 모델 2명)
    ownConcept: { type: Boolean, default: false }, // 과제 레퍼런스와 다른 컨셉
    concept: { type: String, default: "", maxlength: 1000 }, // 촬영 컨셉 (다른 레퍼런스일 때만)
    taskId: { type: Schema.Types.ObjectId, ref: "Task", default: null }, // 과 달력 출사 일정
  },
  { timestamps: true }
);

export const ShootPlan = models.ShootPlan || model("ShootPlan", ShootPlanSchema);
