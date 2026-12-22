import { Schema, models, model } from "mongoose";

// 면담 — 과장은 부과장·과원을, 부과장은 과원을 만난다 (lib/meetings.ts)
// 흐름: 후보 시간 2~3개 보내기(proposed) → 상대가 텔레그램·웹에서 고름(confirmed) → 만난 뒤 메모(done)
// 확정되면 두 사람 '내 캘린더'에 일정이 함께 들어간다 (personalEventIds) — 과 달력에는 올리지 않는다
const MeetingSchema = new Schema(
  {
    teamId: { type: Schema.Types.ObjectId, ref: "Team", required: true, index: true },
    hostId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true }, // 면담하는 사람 (과장·부과장)
    byBoard: { type: Boolean, default: false }, // 부장단·관리자가 잡은 면담 — 메모·관리는 잡은 사람만 (그 과 과장 X)
    guestId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true }, // 면담받는 사람
    status: { type: String, enum: ["proposed", "confirmed", "done", "cancelled"], default: "proposed", index: true },
    slots: [{ type: Date }], // 후보 시작 시각
    durationMin: { type: Number, default: 60, min: 15, max: 240 },
    place: { type: String, default: "", maxlength: 120 }, // 장소 (예: 2층 카페·온라인)
    placeUrl: { type: String, default: "", maxlength: 500 }, // 장소 링크 (지도·카페 페이지·온라인 회의 주소)
    startAt: { type: Date, default: null }, // 확정 시각
    endAt: { type: Date, default: null },
    wantsOther: { type: Boolean, default: false }, // 상대가 '다른 시간 원해요'를 누름
    // 확인 — 상대가 웹 면담 화면에서 봤는지(seenAt), 누가 시간을 정했는지, 면담 잡은 사람이 정한 시간을 상대가 '확인했어요' 눌렀는지(ackAt)
    seenAt: { type: Date, default: null },
    confirmedBy: { type: String, enum: ["guest", "host", null], default: null },
    confirmedAt: { type: Date, default: null },
    ackAt: { type: Date, default: null },
    otherNote: { type: String, default: "", maxlength: 200 }, // 상대가 적은 가능한 시간
    note: { type: String, default: "", maxlength: 2000 }, // 면담 메모 — 면담한 사람·과장만
    doneAt: { type: Date, default: null },
    personalEventIds: [{ type: Schema.Types.ObjectId, ref: "PersonalEvent" }], // 두 사람 내 캘린더 일정
    tgMessages: [{ _id: false, chatId: String, messageId: Number }], // 상대에게 보낸 후보 시간 메시지 (확정 후 고쳐 쓰기)
    remindedDayAt: { type: Date, default: null }, // 전날 알림
    remindedHourAt: { type: Date, default: null }, // 1시간 전 알림
    // 당일 아침 확인 — 면담받는 사람에게 "오늘 일정 변동 없나요?" (lib/meetings.ts sendMeetingReminders)
    dayCheckAt: { type: Date, default: null }, // 물어본 시각
    dayOkAt: { type: Date, default: null }, // "변동 없어요" 누른 시각 → 면담하는 사람에게 알림
    dayChangeAt: { type: Date, default: null }, // "바꿔야 해요" 누른 시각
  },
  { timestamps: true }
);

MeetingSchema.index({ teamId: 1, guestId: 1, status: 1 });
MeetingSchema.index({ status: 1, startAt: 1 }); // 알림

export const Meeting = models.Meeting || model("Meeting", MeetingSchema);
