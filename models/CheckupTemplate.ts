import { Schema, models, model } from "mongoose";

// 점검 항목 목록 — 점검하는 사람마다 따로 저장해 두고, 새 점검을 잡을 때 그대로 채운다 (lib/checkups.ts)
const CheckupTemplateSchema = new Schema(
  {
    hostId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    items: { type: [String], default: [] },
  },
  { timestamps: true }
);

export const CheckupTemplate = models.CheckupTemplate || model("CheckupTemplate", CheckupTemplateSchema);
