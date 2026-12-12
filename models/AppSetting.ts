import { Schema, models, model } from "mongoose";

// 앱 설정 (키·값) — 관리자 화면에서 바꾸는 작은 설정값 (예: 텔레그램 봇 입장 암호 tgJoinCode)
const AppSettingSchema = new Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: String, default: "" },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);

export const AppSetting = models.AppSetting || model("AppSetting", AppSettingSchema);
