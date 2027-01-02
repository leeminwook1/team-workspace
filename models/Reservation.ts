import { Schema, models, model } from "mongoose";

// 설계 4.6 — 자원 예약 (중복 충돌 방지 → API에서 409)
const ReservationSchema = new Schema(
  {
    resourceId: { type: Schema.Types.ObjectId, ref: "Resource", required: true },
    reservedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    teamId: { type: Schema.Types.ObjectId, ref: "Team", required: true },
    relatedTaskId: { type: Schema.Types.ObjectId, ref: "Task", default: null },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    note: { type: String, default: "" },
    // pending = 다른 과 장비 대여 요청(그 과 과장 승인 대기, 시간은 잡아 둔다) · rejected = 요청 거절
    status: { type: String, enum: ["booked", "returned", "cancelled", "pending", "rejected"], default: "booked" },
    untold: { type: Boolean }, // 여러 개를 한 번에 예약하는 중 — 과원 알림을 아직 안 보냄 (/api/reservations/announce)
    decidedBy: { type: Schema.Types.ObjectId, ref: "User", default: null }, // 대여 요청을 승인·거절한 과장
    decidedAt: { type: Date, default: null },
    returnedAt: { type: Date, default: null }, // 반납 처리 시각
    returnedBy: { type: Schema.Types.ObjectId, ref: "User", default: null }, // 반납 처리자
    // 반납 체크리스트 — 배터리 충전·메모리 백업/포맷·외관/작동 이상 (이상 있으면 메모)
    returnCheck: {
      battery: { type: Boolean, default: null },
      memory: { type: Boolean, default: null },
      condition: { type: Boolean, default: null }, // true = 이상 없음
      note: { type: String, default: "", maxlength: 300 },
    },
  },
  { timestamps: true }
);

// 겹침 검사용 인덱스 (설계 4.7)
ReservationSchema.index({ resourceId: 1, startAt: 1, endAt: 1 });
ReservationSchema.index({ relatedTaskId: 1, status: 1 }); // 업무 연동 예약 조회용
ReservationSchema.index({ status: 1, endAt: 1 }); // 크론 미반납 조회용
ReservationSchema.index({ teamId: 1, status: 1, startAt: 1 }); // 팀 그룹방 브리핑 조회용
ReservationSchema.index({ status: 1, createdAt: -1 }); // 대여 요청 목록

export const Reservation = models.Reservation || model("Reservation", ReservationSchema);
