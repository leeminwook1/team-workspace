import { Schema, models, model } from "mongoose";

// 공지사항 — 과장은 자기 과에, 부장단·관리자는 특정 과 또는 전체(teamId=null)에 올린다.
// 고정(pinned) 공지는 목록 맨 위. 안읽음은 User.lastNoticeReadAt < createdAt 로 계산(무제한 배열 미사용).
const NoticeSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    body: { type: String, default: "", maxlength: 5000 },
    pinned: { type: Boolean, default: false },
    teamId: { type: Schema.Types.ObjectId, ref: "Team", default: null }, // 대상 과 (null = 전체 공지)
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true }
);

NoticeSchema.index({ pinned: -1, createdAt: -1 });
NoticeSchema.index({ teamId: 1, createdAt: -1 });

export const Notice = models.Notice || model("Notice", NoticeSchema);
