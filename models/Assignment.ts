import { Schema, models, model } from "mongoose";

// 과제 — 팀장이 레퍼런스 사진 + 컨셉 설명을 올리면 팀원이 그에 맞춰 촬영해 제출한다.
// 사진은 Vercel Blob(private)에 저장하고, 여기엔 pathname만 둔다 (열람은 /api/assignments/photo 경유).
const PhotoSchema = new Schema(
  {
    pathname: { type: String, required: true },
    caption: { type: String, default: "", trim: true, maxlength: 300 },
    best: { type: Boolean, default: false }, // 베스트 컷 (과장이 선정, 제출 사진에만 사용)
  },
  { _id: false }
);

const AssignmentSchema = new Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: 120 },
    concept: { type: String, default: "", maxlength: 3000 }, // 컨셉·촬영 가이드
    references: { type: [PhotoSchema], default: [] }, // 레퍼런스 사진
    teamId: { type: Schema.Types.ObjectId, ref: "Team", required: true, index: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    dueDate: { type: Date, default: null }, // 제출 마감
    closed: { type: Boolean, default: false }, // 마감 처리되면 제출·수정 불가
    dueRemindedAt: { type: Date, default: null }, // 마감 일주일 전 알림 보낸 시각 (중복 방지)
  },
  { timestamps: true }
);

AssignmentSchema.index({ teamId: 1, createdAt: -1 });
AssignmentSchema.index({ "references.pathname": 1 });

export const Assignment = models.Assignment || model("Assignment", AssignmentSchema);

// 제출물 — 과제당 1인 1건 (수정은 같은 문서를 갱신)
const SubmissionSchema = new Schema(
  {
    assignmentId: { type: Schema.Types.ObjectId, ref: "Assignment", required: true },
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    photos: { type: [PhotoSchema], default: [] },
    // 과제 레퍼런스 대신 다른 사진을 보고 찍었을 때 — 제출자가 참고한 레퍼런스 (선택)
    myRefs: { type: [PhotoSchema], default: [] },
    // 같이 하기 — 제출한 사람(userId)이 초대, 초대받은 사람이 수락하면 함께 낸 것으로 친다 (수락한 사람도 수정 가능)
    partners: [{
      _id: false,
      userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
      status: { type: String, enum: ["pending", "accepted"], default: "pending" },
    }],
    note: { type: String, default: "", maxlength: 2000 }, // 촬영 의도·설명
    feedback: { type: String, default: "", maxlength: 2000 }, // 팀장 피드백
    feedbackBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    feedbackAt: { type: Date, default: null },
  },
  { timestamps: true }
);

SubmissionSchema.index({ assignmentId: 1, userId: 1 }, { unique: true });
SubmissionSchema.index({ "photos.pathname": 1 });
SubmissionSchema.index({ assignmentId: 1, "partners.userId": 1 }); // 같이 하기 — 내 몫 찾기
SubmissionSchema.index({ "myRefs.pathname": 1 }); // 사진 열람 권한 조회
SubmissionSchema.index({ "photos.best": 1, updatedAt: -1 }); // 베스트 컷 아카이브

export const Submission = models.Submission || model("Submission", SubmissionSchema);
