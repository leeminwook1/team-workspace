import { Schema, models, model } from "mongoose";

// 과 '새 일정' 알림 모으기 (lib/assignNotice.ts) — 같은 사람이 이어서 올린 일정·밤에 올린 일정을 잠시 두었다가 한 통으로
//  sent: true  = 바로 보낸 기록 (이어서 올리는 중인지 알아보는 데만 쓴다)
//  sent: false = 보낼 차례를 기다리는 일정 (holdUntil이 있으면 그때부터)
const TeamNoticeQueueSchema = new Schema({
  by: { type: Schema.Types.ObjectId, ref: "User", required: true },
  byName: { type: String, default: "" },
  taskId: { type: Schema.Types.ObjectId, ref: "Task", default: null },
  sent: { type: Boolean, default: false },
  at: { type: Date, default: Date.now, expires: 3 * 24 * 3600 }, // 사흘 뒤 자동 삭제
  holdUntil: { type: Date, default: null },
  byLine: { type: String, default: "" },
  repeatCount: { type: Number, default: 0 },
  shape: { type: Schema.Types.Mixed, default: null }, // 저장된 일정과 다르게 알릴 때 (전체 과로 바꾼 직후: allDepts·teamIds)
  claim: { type: String, default: "" },
  claimAt: { type: Date, default: null },
});
TeamNoticeQueueSchema.index({ by: 1, at: -1 });
TeamNoticeQueueSchema.index({ sent: 1, claim: 1 });

export const TeamNoticeQueue = models.TeamNoticeQueue || model("TeamNoticeQueue", TeamNoticeQueueSchema);
