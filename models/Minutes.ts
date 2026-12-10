import { Schema, models, model } from "mongoose";

// 회의록 — 양식의 항목을 복사한 sections에 내용을 채운다.
// teamId = 그 과 회의록 (null = 부장단·과장단 같은 과 밖의 회의)
const Section = new Schema({ title: { type: String, required: true, maxlength: 60 }, body: { type: String, default: "", maxlength: 8000 } }, { _id: false });

const MinutesSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    date: { type: Date, required: true },
    location: { type: String, default: "", trim: true, maxlength: 120 },
    teamId: { type: Schema.Types.ObjectId, ref: "Team", default: null },
    templateName: { type: String, default: "" },
    attendeeIds: [{ type: Schema.Types.ObjectId, ref: "User" }],
    guests: { type: String, default: "", trim: true, maxlength: 300 }, // 그 밖의 참석자 (자유 입력)
    sections: { type: [Section], default: [] },
    // 달력 일정에서 쓴 회의록 — 그 일정과 연결 (일정 상세에서 바로 열기, 회의 끝나고 쓰기 알림)
    taskId: { type: Schema.Types.ObjectId, ref: "Task", default: null, index: true },
    // 할 일 칸에서 TODO로 보낸 것 — 회의록에서 완료 여부를 보여준다
    todos: [{
      _id: false,
      title: { type: String, required: true, maxlength: 200 },
      userId: { type: Schema.Types.ObjectId, ref: "User" },
      directiveId: { type: Schema.Types.ObjectId, ref: "Directive" },
    }],
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
MinutesSchema.index({ teamId: 1, date: -1 });
MinutesSchema.index({ attendeeIds: 1, date: -1 });

export const Minutes = models.Minutes || model("Minutes", MinutesSchema);
