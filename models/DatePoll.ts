import { Schema, models, model } from "mongoose";

// 모임 날짜 정하기 — 후보 날짜를 올리면 과원들이 가능·불가를 누르고, 가장 많이 되는 날로 정하면 과 달력에 모임이 생긴다 (lib/datePolls.ts)
const DatePollSchema = new Schema(
  {
    teamId: { type: Schema.Types.ObjectId, ref: "Team", required: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    location: { type: String, default: "", maxlength: 120 },
    locationUrl: { type: String, default: "", maxlength: 500 }, // 장소 링크 (지도·가게 페이지)
    note: { type: String, default: "", maxlength: 500 },
    durationMin: { type: Number, default: 120, min: 15, max: 720 }, // 시간 정한 후보의 길이
    // 후보 — 시각이 있으면 그 시각부터 durationMin, allDay면 그날 하루
    candidates: [{ _id: false, start: { type: Date, required: true }, allDay: { type: Boolean, default: false } }],
    targets: [{ type: Schema.Types.ObjectId, ref: "User" }], // 묻는 사람
    // 응답 — 사람마다 후보별 y(가능)·n(불가)·m(미정). auto = 그 시간에 일정이 있어 자동으로 '불가' 표시
    responses: [{
      _id: false,
      userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
      picks: [{ type: String, enum: ["y", "n", "m", ""] }], // 후보 순서대로 ("" = 아직)
      at: { type: Date, default: Date.now },
    }],
    busy: [{ _id: false, userId: { type: Schema.Types.ObjectId, ref: "User" }, idx: [Number] }], // 일정 있는 후보 (만들 때 계산)
    deadline: { type: Date, default: null }, // 응답 마감
    status: { type: String, enum: ["open", "decided", "cancelled"], default: "open", index: true },
    decidedIdx: { type: Number, default: null },
    taskId: { type: Schema.Types.ObjectId, ref: "Task", default: null }, // 정해서 만든 모임 일정
    tgMessages: [{ _id: false, userId: { type: Schema.Types.ObjectId, ref: "User" }, chatId: String, messageId: Number }],
    remindedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

DatePollSchema.index({ teamId: 1, status: 1, createdAt: -1 });

export const DatePoll = models.DatePoll || model("DatePoll", DatePollSchema);
