import { Schema, models, model } from "mongoose";

// 점검 항목 양식 — 점검하는 사람마다 따로. 공통 항목(items) + 과별로 더하는 항목(byTeam)
// 새 점검을 잡으면 공통 + 그 사람 과의 항목이 채워진다 (lib/checkups.ts)
const CheckupTemplateSchema = new Schema(
  {
    hostId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    items: { type: [String], default: [] },
    byTeam: {
      type: [new Schema({ teamId: { type: Schema.Types.ObjectId, ref: "Team", required: true }, items: { type: [String], default: [] } }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true }
);

export const CheckupTemplate = models.CheckupTemplate || model("CheckupTemplate", CheckupTemplateSchema);
