import { Schema, models, model } from "mongoose";

// 회의록 — 양식의 항목을 복사한 sections에 내용을 채운다.
// teamId = 그 과 회의록 (null = 부장단·과장단 같은 과 밖의 회의)
const Section = new Schema({ title: { type: String, required: true, maxlength: 60 }, body: { type: String, default: "", maxlength: 8000 } }, { _id: false });

// 한 줄씩 적은 것 — 여럿이 동시에 적으므로 늘 $push·$pull·arrayFilters로만 고친다 (문서를 읽어 통째로 저장하지 않는다)
const Line = new Schema({
  kind: { type: String, enum: ["decision", "todo", "memo"], default: "memo" },
  text: { type: String, required: true, maxlength: 500 },
  userId: { type: Schema.Types.ObjectId, ref: "User", default: null }, // 할 일 담당
  due: { type: String, default: "" }, // YYYY-MM-DD
  done: { type: Boolean, default: false }, // TODO로 보내지 않은 할 일의 완료 (보낸 것은 Directive가 기준)
  directiveId: { type: Schema.Types.ObjectId, ref: "Directive", default: null },
  by: { type: Schema.Types.ObjectId, ref: "User", default: null },
  at: { type: Date, default: Date.now },
  key: { type: String, default: "" }, // 같은 줄이 두 번 들어오지 않게 (화면 uuid / 텔레그램 메시지 번호)
});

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
    lines: { type: [Line], default: [] },
    finishedAt: { type: Date, default: null }, // 회의 마치기
    summaryAt: { type: Date, default: null }, // 참석자에게 요약을 보낸 때 (두 번 눌러도 한 번만)
    rev: { type: Number, default: 0 }, // 양식 칸·제목·참석자를 고칠 때마다 +1 — 서로 덮어쓰지 않게
    openKey: { type: String }, // 같은 일정·과에 회의록이 두 개 생기지 않게 (지우면 비운다)
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);
MinutesSchema.index({ teamId: 1, date: -1 });
MinutesSchema.index({ openKey: 1 }, { unique: true, partialFilterExpression: { openKey: { $type: "string" } } });
MinutesSchema.index({ attendeeIds: 1, date: -1 });

export const Minutes = models.Minutes || model("Minutes", MinutesSchema);
