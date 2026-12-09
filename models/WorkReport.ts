import { Schema, models, model } from "mongoose";

// 업무 보고 — 일간(daily)·주간(weekly)·월간(monthly). 한 사람이 기간마다 하나 (다시 쓰면 덮어쓴다).
// period: daily "2026-12-10" / weekly 그 주 월요일 "2026-12-07" / monthly "2026-12" (모두 한국 시간)
const Section = new Schema({ title: { type: String, required: true, maxlength: 60 }, body: { type: String, default: "", maxlength: 8000 } }, { _id: false });

const WorkReportSchema = new Schema(
  {
    kind: { type: String, enum: ["daily", "weekly", "monthly"], required: true },
    period: { type: String, required: true, maxlength: 10 },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    teamId: { type: Schema.Types.ObjectId, ref: "Team", default: null }, // 쓸 때 소속 과 (나중에 과를 옮겨도 그때 기준)
    role: { type: String, default: "" },
    sections: { type: [Section], default: [] },
  },
  { timestamps: true }
);
WorkReportSchema.index({ userId: 1, kind: 1, period: 1 }, { unique: true });
WorkReportSchema.index({ kind: 1, period: 1, teamId: 1 });

export const WorkReport = models.WorkReport || model("WorkReport", WorkReportSchema);
