import { Schema, models, model } from "mongoose";

// 과원 기본정보 — 생일·성격·좋아하는 것. User는 앱 곳곳에서 읽히므로 섞이지 않게 따로 둔다.
// 보는 사람: 부장단·과장(자기 과)·관리자만 (lib/permissions.ts canSeeBirthdays). 본인은 자기 생일만 보고 고친다.
// 주민번호·연락처·주소·건강·종교 같은 칸은 일부러 만들지 않는다. 검색·활동 로그·공용 달력에도 싣지 않는다.
const MemberProfileSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    // 생일 — 날짜(Date)가 아니라 월·일 숫자 (시간대에 밀리지 않게, 음력도 그대로 적게). 해마다의 양력 날짜는 lib/birthday.ts가 셈
    month: { type: Number, min: 1, max: 12, default: null },
    day: { type: Number, min: 1, max: 31, default: null },
    year: { type: Number, default: null }, // 태어난 해 (선택)
    lunar: { type: Boolean, default: false },
    quiet: { type: Boolean, default: false }, // 조용히 지나가고 싶어요
    mbti: { type: String, default: "", maxlength: 4 },
    personality: { type: String, default: "", maxlength: 300 },
    likes: { type: String, default: "", maxlength: 300 },
    dislikes: { type: String, default: "", maxlength: 300 },
    memo: { type: String, default: "", maxlength: 500 },
    // 해마다의 생일 준비 — on: 그 해 생일(양력) "2027-01-05"
    prep: [{ _id: false, on: { type: String, required: true }, done: { type: [String], default: [] }, note: { type: String, default: "", maxlength: 300 } }],
    // 보낸 알림 — 어느 생일에 대해 보냈는지 (중복 방지)
    weekSent: { type: String, default: "" },
    daySent: { type: String, default: "" },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

export const MemberProfile = models.MemberProfile || model("MemberProfile", MemberProfileSchema);
