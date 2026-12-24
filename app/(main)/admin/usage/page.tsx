import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import mongoose from "mongoose";
import { list } from "@vercel/blob";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { blobEnabled } from "@/lib/assignmentPhotos";
import type { SessionUser } from "@/lib/permissions";

export const dynamic = "force-dynamic";

// 관리자 > 사용량 — DB·사진 저장 용량을 무료 한도와 비교해 미리 알 수 있게 (시스템 관리자만)
// 한도는 무료 요금제 기준 대략값: MongoDB Atlas M0 512MB, Vercel Blob(Hobby) 1GB
const DB_LIMIT = 512 * 1024 * 1024;
const BLOB_LIMIT = 1024 * 1024 * 1024;
const mb = (n: number) => (n >= 1024 * 1024 * 1024 ? `${(n / 1024 ** 3).toFixed(2)}GB` : `${(n / 1024 ** 2).toFixed(1)}MB`);

async function blobUsage() {
  if (!blobEnabled()) return null;
  let total = 0, count = 0, cursor: string | undefined;
  const byPrefix = new Map<string, { n: number; size: number }>();
  try {
    for (let i = 0; i < 50; i++) { // 최대 5만 개까지 훑는다
      const r: any = await list({ cursor, limit: 1000 });
      for (const b of r.blobs ?? []) {
        total += b.size ?? 0; count += 1;
        const k = String(b.pathname ?? "").split("/")[0] || "기타";
        const cur = byPrefix.get(k) ?? { n: 0, size: 0 };
        byPrefix.set(k, { n: cur.n + 1, size: cur.size + (b.size ?? 0) });
      }
      if (!r.hasMore || !r.cursor) break;
      cursor = r.cursor;
    }
  } catch (e) {
    return { error: String((e as Error)?.message ?? e).slice(0, 120) };
  }
  return { total, count, byPrefix: Array.from(byPrefix.entries()).sort((a, b) => b[1].size - a[1].size) };
}

function Bar({ used, limit }: { used: number; limit: number }) {
  const pct = Math.min(100, Math.round((used / limit) * 100));
  return (
    <div className="usage-bar" title={`${pct}%`}>
      <span style={{ width: `${pct}%`, background: pct >= 80 ? "var(--danger)" : pct >= 60 ? "var(--st-prog)" : "var(--primary)" }} />
    </div>
  );
}

export default async function UsagePage() {
  const session = await getServerSession(authOptions);
  const user = session?.user as SessionUser | undefined;
  if (!user || user.role !== "admin") redirect("/admin");
  await connectDB();
  const db = mongoose.connection.db!;
  const st: any = await db.stats();
  const used = (st.storageSize ?? 0) + (st.indexSize ?? 0);
  const cols = await db.listCollections().toArray();
  const counts = (await Promise.all(cols.map(async (c) => [c.name, await db.collection(c.name).estimatedDocumentCount()] as [string, number])))
    .sort((a, b) => b[1] - a[1]).slice(0, 10);
  const blob = await blobUsage();

  return (
    <div style={{ maxWidth: 720, display: "grid", gap: 14 }}>
      <section className="card" style={{ padding: 20 }}>
        <h2 className="usage-h">🗄 데이터베이스 (MongoDB)</h2>
        <p className="usage-big">{mb(used)} <span>/ 무료 한도 약 {mb(DB_LIMIT)}</span></p>
        <Bar used={used} limit={DB_LIMIT} />
        <p className="usage-sub">데이터 {mb(st.dataSize ?? 0)} · 저장 {mb(st.storageSize ?? 0)} · 색인 {mb(st.indexSize ?? 0)}</p>
        <table className="usage-tbl"><tbody>
          {counts.map(([n, c]) => <tr key={n}><td>{n}</td><td>{c.toLocaleString()}건</td></tr>)}
        </tbody></table>
      </section>
      <section className="card" style={{ padding: 20 }}>
        <h2 className="usage-h">🖼 사진·파일 저장소 (Vercel Blob)</h2>
        {!blob ? <p className="usage-sub">저장소가 연결되어 있지 않아요.</p> : "error" in blob ? <p className="err-msg">불러오지 못했어요: {blob.error}</p> : (
          <>
            <p className="usage-big">{mb(blob.total)} <span>/ 무료 한도 약 {mb(BLOB_LIMIT)} · {blob.count.toLocaleString()}개</span></p>
            <Bar used={blob.total} limit={BLOB_LIMIT} />
            <table className="usage-tbl"><tbody>
              {blob.byPrefix.map(([k, v]) => <tr key={k}><td>{k === "decks" ? "발표 자료" : k === "assignments" ? "과제 사진" : k === "thumbs" ? "썸네일(목록용 작은 사진)" : k}</td><td>{v.n.toLocaleString()}개 · {mb(v.size)}</td></tr>)}
            </tbody></table>
          </>
        )}
      </section>
      <p className="usage-sub">한도는 무료 요금제 기준 대략값이에요. 80%가 넘으면 막대가 빨간색이 돼요 — 그 전에 오래된 사진 정리나 요금제를 검토하세요.</p>
    </div>
  );
}
