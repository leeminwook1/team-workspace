import { Schema, models, model } from "mongoose";

// 점검 — 부장단이 1:1로 만나 점검한다 (부장 → 총교관·서무·과장, 총교관 → 과장). lib/checkups.ts
// 면담(과장 → 과원, models/Meeting.ts)과는 따로. 시간은 점검하는 사람이 바로 정한다(후보 주고받기 없음).
// 점검 항목(items)은 두 사람이 보고, 비공개 메모(note)는 점검한 사람만.
const ItemSchema = new Schema(
  {
    text: { type: String, required: true, trim: true, maxlength: 100 },
    state: { type: String, enum: ["", "ok", "issue", "na"], default: "" }, // 미확인 / ✅ 괜찮음 / ⚠ 문제 / 해당 없음
    memo: { type: String, default: "", maxlength: 300 },
    carried: { type: Boolean, default: false }, // 지난 점검에서 ⚠로 넘어온 항목
  },
  { _id: false }
);

const CheckupSchema = new Schema(
  {
    hostId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true }, // 점검하는 사람
    guestId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true }, // 점검받는 사람
    status: { type: String, enum: ["scheduled", "done", "cancelled"], default: "scheduled", index: true },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    durationMin: { type: Number, default: 30, min: 10, max: 240 },
    place: { type: String, default: "", maxlength: 120 },
    seriesId: { type: Schema.Types.ObjectId, default: null, index: true }, // 매주 반복으로 함께 잡은 묶음
    items: { type: [ItemSchema], default: [] },
    note: { type: String, default: "", maxlength: 3000 }, // 비공개 메모 — 점검한 사람만
    feedback: { type: String, default: "", maxlength: 3000 }, // 피드백 — 받은 사람도 본다
    doneAt: { type: Date, default: null },
    personalEventIds: [{ type: Schema.Types.ObjectId, ref: "PersonalEvent" }], // 두 사람 내 캘린더 일정
    remindedHourAt: { type: Date, default: null }, // 1시간 전 알림
  },
  { timestamps: true }
);
CheckupSchema.index({ status: 1, startAt: 1 });
CheckupSchema.index({ hostId: 1, guestId: 1, startAt: -1 });

export const Checkup = models.Checkup || model("Checkup", CheckupSchema);
