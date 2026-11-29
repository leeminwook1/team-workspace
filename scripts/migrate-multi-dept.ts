// 여러 과 전환 — 기존(사진과 전용) 데이터를 사진과 소속으로 표시한다.
// 기본은 미리보기(아무것도 바꾸지 않음). 실제 적용: npx tsx scripts/migrate-multi-dept.ts --apply
//
//  1) 사진과(첫 활성 과)의 기능을 모두 켬 — features가 없는 과는 "기본 기능만"으로 보므로 꼭 먼저 실행
//     (이전 코드는 이 필드들을 쓰지 않아, 새 코드 배포 전에 실행해도 안전하다)
//  2) 관리 과가 없는(=공용) 장비 → 사진과 장비로   (공용으로 둘 장비는 적용 후 관리자 → 장비에서 '공용'으로 바꾸기)
//  3) 과 지정이 없는 장비 세트 → 사진과 세트로
//  4) 과 지정이 없는 공지 → 사진과 공지로
//  5) 이름에 "촬영"이 들어간 분류 → 사진과 전용 (나머지 분류는 전체 공통으로 둔다)
process.loadEnvFile(".env.local");
import mongoose from "mongoose";

const apply = process.argv.includes("--apply");

(async () => {
  await mongoose.connect(process.env.MONGODB_URI!);
  const db = mongoose.connection.db!;
  const photo: any = await db.collection("teams").find({ isActive: true }).sort({ createdAt: 1 }).limit(1).next();
  if (!photo) throw new Error("활성 과가 없습니다.");
  console.log(`기준 과: ${photo.name} (${photo._id})${apply ? "" : "  — 미리보기 (--apply 로 적용)"}`);

  const steps: [string, string, any, any][] = [
    ["teams", "사진과 기능 모두 켬", { _id: photo._id, features: { $exists: false } },
      { $set: { features: { pipeline: true, assignments: true, eventPositions: true, stats: true }, order: 0 } }],
    ["resources", "공용 장비 → 사진과", { ownerTeamId: null }, { $set: { ownerTeamId: photo._id } }],
    ["resourcesets", "세트 → 사진과", { $or: [{ teamId: null }, { teamId: { $exists: false } }] }, { $set: { teamId: photo._id } }],
    ["notices", "공지 → 사진과", { $or: [{ teamId: null }, { teamId: { $exists: false } }] }, { $set: { teamId: photo._id } }],
    ["categories", "촬영 분류 → 사진과 전용", { name: /촬영/, $or: [{ teamId: null }, { teamId: { $exists: false } }] }, { $set: { teamId: photo._id } }],
  ];
  for (const [col, label, filter, update] of steps) {
    const n = await db.collection(col).countDocuments(filter);
    if (apply && n > 0) await db.collection(col).updateMany(filter, update);
    console.log(`${apply ? "적용" : "대상"} ${String(n).padStart(3)}건 — ${label}`);
  }
  await mongoose.disconnect();
})();
