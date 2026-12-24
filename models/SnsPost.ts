import { Schema, models, model } from "mongoose";

// SNS 게시물 — 올릴 사진에 과 로고·템플릿을 입혀 확정하고 내려받는다. 인스타에는 사람이 직접 올린다.
// 사진은 Vercel Blob(private) sns/<teamId>/<postId>/… — 과제 사진도 복사해 둔다 (과제가 지워져도 남게).
// 완성본은 저장하지 않고 이 설정으로 매번 브라우저에서 그린다 (lib/snsDraw.ts).
const SnsPostSchema = new Schema(
  {
    teamId: { type: Schema.Types.ObjectId, ref: "Team", required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 80 },
    look: { type: Schema.Types.Mixed, default: {} }, // 크기·템플릿·로고 자리 (lib/snsShared.ts cleanLook)
    photos: { type: [{ _id: false, pathname: String, src: { type: String, default: "" }, mode: String, x: Number, y: Number, zoom: Number }], default: [] },
    files: { type: [String], default: [] }, // 이 게시물로 올라온 파일 전부 — 지울 때 빠뜨리지 않게
    caption: { type: String, default: "", maxlength: 2200 },
    cover: { type: String, default: "" }, // 목록에 보일 작은 첫 장 (data URL)
    status: { type: String, enum: ["draft", "ready", "posted"], default: "draft" },
    rev: { type: Number, default: 0 }, // 고칠 때마다 +1 — 남이 바꾼 것을 덮거나, 확인하지 않은 내용이 확정되지 않게
    consent: { type: { _id: false, by: Schema.Types.ObjectId, name: String, at: Date }, default: null }, // 찍힌 분께 확인
    askedAt: { type: Date, default: null },
    approvedBy: { type: { _id: false, by: Schema.Types.ObjectId, name: String, at: Date }, default: null },
    logo: { type: String, default: "" }, // 확정할 때의 로고 — 나중에 과 로고를 바꿔도 그대로
    link: { type: String, default: "", maxlength: 300 },
    postedAt: { type: Date, default: null }, // 올린 날 — 지난 날짜로 고칠 수 있다
    markedAt: { type: Date, default: null }, // 올렸다고 누른 때 — 30일 뒤 파일 정리는 이때부터 센다 (지난 날짜를 골라도 바로 지워지지 않게)
    postedBy: { type: { _id: false, by: Schema.Types.ObjectId, name: String }, default: null },
    planOn: { type: String, default: "" }, // 올릴 날 (KST YYYY-MM-DD)
    owner: { type: { _id: false, by: Schema.Types.ObjectId, name: String }, default: null }, // 올릴 사람 — 없으면 만든 사람
    remindedOn: { type: String, default: "" }, // 예정일 아침 알림을 보낸 날
    purgedAt: { type: Date, default: null }, // 올리고 30일 뒤 사진 파일을 지운 때 (작은 표지와 글은 남는다)
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true, minimize: false }
);
SnsPostSchema.index({ teamId: 1, updatedAt: -1 });

export const SnsPost = models.SnsPost || model("SnsPost", SnsPostSchema);
