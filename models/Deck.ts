import { Schema, models, model } from "mongoose";

// 발표 자료 — 모임 때 과원끼리 같이 보는 PDF(쪽마다 그림으로 바꾼 것)·HTML.
// 파일은 Vercel Blob(private)에 2MB씩 나눠 둔다 (decks/<id>/…). 7일 뒤(모임 일정에 붙였으면 모임이 끝나고 7일 뒤) 저절로 지워지고, '보관'하면 남는다 (expiresAt = null).
const DeckSchema = new Schema(
  {
    teamId: { type: Schema.Types.ObjectId, ref: "Team", required: true, index: true },
    scope: { type: String, enum: ["team", "heads", "leads"], default: "team" }, // 볼 사람 — team=그 과만, heads=부장단+과장, leads=부과장까지 (뒤의 둘은 올린 과의 과원에게도 안 보임)
    title: { type: String, required: true, trim: true, maxlength: 80 },
    kind: { type: String, enum: ["pages", "html"], required: true },
    pages: { type: [{ _id: false, w: Number, h: Number, size: Number }], default: [] }, // 이어 붙인 그림을 자르는 크기
    parts: { type: [{ _id: false, size: Number, pathname: { type: String, default: "" } }], default: [] },
    size: { type: Number, default: 0 },
    cover: { type: String, default: "" }, // 목록에 보일 작은 첫 쪽 (data URL)
    ready: { type: Boolean, default: false }, // 다 올라왔는가
    expiresAt: { type: Date, default: null, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    taskId: { type: Schema.Types.ObjectId, ref: "Task", default: null, index: true }, // 붙인 모임 일정 — 일정이 끝나고 7일까지 남는다
    // 같이 보기 — 발표자가 15초마다 알려 오고, 45초 넘게 소식이 없으면 끝난 것으로 본다
    live: { type: { _id: false, by: Schema.Types.ObjectId, name: String, page: Number, at: Date, point: { type: [Number], default: undefined } }, default: null },
    host: { type: { _id: false, by: Schema.Types.ObjectId, name: String, at: Date }, default: null }, // 정해 둔 발표자
  },
  { timestamps: true }
);

export const Deck = models.Deck || model("Deck", DeckSchema);
