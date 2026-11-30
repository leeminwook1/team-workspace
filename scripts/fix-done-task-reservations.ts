// 완료된 일정에 걸린 "대여 중" 연동 예약 정리 — 완료된 일정을 고쳐 저장하면 반납했던 장비가 다시 예약되던 버그(수정됨)로 생긴 것.
// 사용이 시작된 예약은 반납 처리(반납 시각 = 예약 종료 시각 → 지연 반납으로 잡히지 않음), 시작 전 예약은 취소.
// 기본은 미리보기. 실제 적용: npx tsx scripts/fix-done-task-reservations.ts --apply
process.loadEnvFile(".env.local");
import mongoose from "mongoose";

const apply = process.argv.includes("--apply");

(async () => {
  await mongoose.connect(process.env.MONGODB_URI!);
  const db = mongoose.connection.db!;
  const doneIds = (await db.collection("tasks").find({ status: "done" }).project({ _id: 1 }).toArray()).map((t: any) => t._id);
  const list: any[] = await db.collection("reservations").find({ status: "booked", relatedTaskId: { $in: doneIds } }).toArray();
  const now = new Date();
  const k = (d: Date) => new Date(new Date(d).getTime() + 9 * 3600e3).toISOString().slice(5, 16).replace("T", " ");
  console.log(`완료된 일정의 대여 중 예약 ${list.length}건${apply ? "" : "  — 미리보기 (--apply 로 적용)"}`);

  const byTask = new Map<string, any[]>();
  for (const r of list) { const key = String(r.relatedTaskId); byTask.set(key, [...(byTask.get(key) ?? []), r]); }
  for (const [tid, rs] of byTask) {
    const t: any = await db.collection("tasks").findOne({ _id: new mongoose.Types.ObjectId(tid) }, { projection: { title: 1 } });
    const started = rs.filter((r) => new Date(r.startAt) <= now).length;
    console.log(`  "${t?.title}" — ${rs.length}건 (${k(rs[0].startAt)}~${k(rs[0].endAt)}) → 반납 ${started} · 취소 ${rs.length - started}`);
  }

  if (apply && list.length) {
    let returned = 0, cancelled = 0;
    for (const r of list) {
      if (new Date(r.startAt) <= now) {
        const u = await db.collection("reservations").updateOne(
          { _id: r._id, status: "booked" },
          { $set: { status: "returned", returnedAt: new Date(Math.min(new Date(r.endAt).getTime(), now.getTime())), returnedBy: r.reservedBy } },
        );
        returned += u.modifiedCount;
      } else {
        const u = await db.collection("reservations").updateOne({ _id: r._id, status: "booked" }, { $set: { status: "cancelled" } });
        cancelled += u.modifiedCount;
      }
    }
    console.log(`적용 — 반납 ${returned}건 · 취소 ${cancelled}건`);
  }
  await mongoose.disconnect();
})();
