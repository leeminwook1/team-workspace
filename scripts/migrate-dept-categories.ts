// 분류 과별 전환 — 사진과가 쓰던 "전체 공통" 분류를 사진과 전용으로 옮긴다 (과장·부과장이 직접 관리하도록).
// 여러 과가 함께 쓰는 분류(KEEP_COMMON)만 공통으로 남긴다. 다른 과(음향 등)는 자기 분류를 새로 만든다.
// 기본은 미리보기(아무것도 바꾸지 않음). 실제 적용: npx tsx scripts/migrate-dept-categories.ts --apply
process.loadEnvFile(".env.local");
import mongoose from "mongoose";

const KEEP_COMMON = ["문화부 모임"];
const apply = process.argv.includes("--apply");

(async () => {
  await mongoose.connect(process.env.MONGODB_URI!);
  const db = mongoose.connection.db!;
  const photo: any = await db.collection("teams").findOne({ isActive: true, name: "사진과" });
  if (!photo) throw new Error("사진과를 찾을 수 없습니다.");
  console.log(`대상 과: ${photo.name} (${photo._id})${apply ? "" : "  — 미리보기 (--apply 로 적용)"}`);

  const filter = { $or: [{ teamId: null }, { teamId: { $exists: false } }], name: { $nin: KEEP_COMMON } };
  const list: any[] = await db.collection("categories").find(filter).project({ name: 1 }).toArray();
  for (const c of list) console.log(`  ${apply ? "이동" : "대상"} — ${c.name} → ${photo.name} 전용`);
  console.log(`  유지 — ${KEEP_COMMON.join(", ")} (전체 공통)`);
  if (apply && list.length) {
    const r = await db.collection("categories").updateMany(filter, { $set: { teamId: photo._id } });
    console.log(`적용 ${r.modifiedCount}건`);
  }
  await mongoose.disconnect();
})();
