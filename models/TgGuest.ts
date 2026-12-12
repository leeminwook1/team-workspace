import { Schema, models, model } from "mongoose";

// 텔레그램 봇 입장 — 입장 암호를 맞힌 텔레그램 (아직 계정 없음). 이 텔레그램만 미니 앱에서 가입 신청할 수 있다 (30일 뒤 자동 삭제)
const TgGuestSchema = new Schema({
  chatId: { type: String, required: true, unique: true },
  at: { type: Date, default: Date.now, expires: 30 * 24 * 3600 },
});

export const TgGuest = models.TgGuest || model("TgGuest", TgGuestSchema);
