import { Schema, models, model } from "mongoose";

// 확인·논의·결정 필요 메모 — "누구에게 물어볼 것"을 적어 두고, 사람별로 모아 보고, 확인되면 닫거나 일정·할 일로 바꾼다.
// 받는 사람(askUserId)에게 알림이 가고(선택), 받는 사람은 답을 남겨 닫을 수 있다.
const MemoSchema = new Schema(
  {
    kind: { type: String, enum: ["check", "discuss", "decide"], default: "check" }, // 확인 / 논의 / 결정
    text: { type: String, required: true, trim: true, maxlength: 1000 },
    askUserId: { type: Schema.Types.ObjectId, ref: "User", default: null, index: true }, // 누구에게 (없으면 나 혼자 메모)
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    eventId: { type: Schema.Types.ObjectId, ref: "Event", default: null }, // 연결된 행사 (선택)
    dueDate: { type: Date, default: null }, // 언제까지 (선택)
    // 공개 범위 — me: 나(와 받는 사람)만 / leads: 과장 이상도 / all: 모두
    visibility: { type: String, enum: ["me", "leads", "all"], default: "me" },
    status: { type: String, enum: ["open", "resolved"], default: "open", index: true },
    resolution: { type: String, default: "", maxlength: 1000 }, // 확인 결과·답
    resolvedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    resolvedAt: { type: Date, default: null },
    notifiedAt: { type: Date, default: null },
    convertedTo: { type: String, default: "" }, // "task:<id>" / "todo:<id>"
  },
  { timestamps: true }
);
MemoSchema.index({ createdBy: 1, status: 1, createdAt: -1 });

export const Memo = models.Memo || model("Memo", MemoSchema);
