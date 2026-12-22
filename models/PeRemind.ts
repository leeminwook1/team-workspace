import { Schema, models, model } from "mongoose";

// 개인 일정 등록 요청 — 과장이 부과장·과원에게 보낸 요청 기록. 과원 일정 화면에서 "요청 뒤 올렸나"를 보여 준다
const PeRemindSchema = new Schema(
  {
    teamId: { type: Schema.Types.ObjectId, ref: "Team", required: true, index: true },
    byId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    period: { type: String, default: "", maxlength: 30 },
    userIds: [{ type: Schema.Types.ObjectId, ref: "User" }],
  },
  { timestamps: true }
);
PeRemindSchema.index({ teamId: 1, createdAt: -1 });

export const PeRemind = models.PeRemind || model("PeRemind", PeRemindSchema);
