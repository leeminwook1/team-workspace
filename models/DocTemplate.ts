import { Schema, models, model } from "mongoose";

// 문서 양식 — 회의록(minutes)·일간/주간/월간 업무 보고(daily/weekly/monthly).
// 부장단·관리자가 관리자 > 양식 관리에서 고친다. 문서는 만들 때 양식의 항목을 복사해 두므로
// 양식을 바꿔도 이미 쓴 회의록·보고는 그대로다.
const SectionSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 60 },
    hint: { type: String, default: "", trim: true, maxlength: 300 }, // 입력칸 안내 (placeholder)
  },
  { _id: false }
);

const DocTemplateSchema = new Schema(
  {
    kind: { type: String, enum: ["minutes", "daily", "weekly", "monthly"], required: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    sections: { type: [SectionSchema], default: [] },
    isDefault: { type: Boolean, default: false }, // 업무 보고는 기본 양식으로 쓴다
    order: { type: Number, default: 0 },
    updatedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  },
  { timestamps: true }
);
DocTemplateSchema.index({ kind: 1, order: 1 });

export const DocTemplate = models.DocTemplate || model("DocTemplate", DocTemplateSchema);
