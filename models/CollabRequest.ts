import { Schema, models, model } from "mongoose";

// 과 사이 협업 요청 — 예) 사진과 → 디자인 "행사 포스터", 사진과 → 음향 "마이크 지원"
// 받은 과 과장·부과장이 수락하면 두 과 달력에 함께 보이는 일정(teamIds = [받은 과, 보낸 과])이 생긴다.
const CollabRequestSchema = new Schema(
  {
    fromTeamId: { type: Schema.Types.ObjectId, ref: "Team", required: true, index: true },
    toTeamId: { type: Schema.Types.ObjectId, ref: "Team", required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: "", maxlength: 2000 },
    location: { type: String, default: "", maxlength: 120 },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    allDay: { type: Boolean, default: true },
    requestedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    // pending 대기 / accepted 수락 / declined 거절 / done 완료 / cancelled 요청 취소
    status: { type: String, enum: ["pending", "accepted", "declined", "done", "cancelled"], default: "pending", index: true },
    respondedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    respondedAt: { type: Date, default: null },
    responseNote: { type: String, default: "", maxlength: 500 }, // 거절 사유·전달 사항
    taskId: { type: Schema.Types.ObjectId, ref: "Task", default: null }, // 수락 시 만든 일정
  },
  { timestamps: true }
);

CollabRequestSchema.index({ toTeamId: 1, status: 1, createdAt: -1 });
CollabRequestSchema.index({ fromTeamId: 1, createdAt: -1 });

export const CollabRequest = models.CollabRequest || model("CollabRequest", CollabRequestSchema);
