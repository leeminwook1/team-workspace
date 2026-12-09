import crypto from "crypto";
import mongoose from "mongoose";
import { connectDB } from "./mongodb";

// 미니 앱 → 브라우저로 넘길 때 쓰는 1회용 로그인 링크 토큰 (2분, 한 번만)
// 텔레그램 PC·웹처럼 미니 앱이 iframe이라 쿠키가 막히는 환경에서, 브라우저 새 창으로 로그인된 채 연다.
const TTL_MS = 2 * 60_000;
const key = () => process.env.NEXTAUTH_SECRET ?? "";

export function makeHandoff(userId: string): string {
  const nonce = crypto.randomBytes(12).toString("hex");
  const payload = `${userId}.${Date.now() + TTL_MS}.${nonce}`;
  const sig = crypto.createHmac("sha256", key()).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

/** 맞으면 userId — 서명·만료·재사용 확인 */
export async function consumeHandoff(token: string): Promise<string | null> {
  const parts = (token ?? "").split(".");
  if (parts.length !== 4) return null;
  const [userId, exp, nonce, sig] = parts;
  if (!/^[0-9a-f]{24}$/i.test(userId) || !/^[0-9a-f]{24}$/.test(nonce) || !/^[0-9a-f]{64}$/.test(sig)) return null;
  const expect = crypto.createHmac("sha256", key()).update(`${userId}.${exp}.${nonce}`).digest("hex");
  if (!crypto.timingSafeEqual(Buffer.from(expect, "hex"), Buffer.from(sig, "hex"))) return null;
  if (Date.now() > Number(exp)) return null;
  await connectDB();
  try {
    // 한 번만 — 같은 nonce가 다시 오면 중복 키로 거절 (만료 후 자동 정리)
    const col = mongoose.connection.db!.collection("tghandoffs");
    await col.createIndex({ at: 1 }, { expireAfterSeconds: 3600 }).catch(() => {});
    await col.insertOne({ _id: nonce as any, at: new Date() });
  } catch {
    return null;
  }
  return userId;
}
