import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { json } from "@/lib/api";
import { sendTelegram, telegramEnabled, esc } from "@/lib/telegram";
import { card } from "@/lib/tgCard";

export const dynamic = "force-dynamic";

// POST /api/cron/deploy-alert — 배포 실패 알림 (GitHub Actions .github/workflows/deploy-alert.yml 이 호출)
// Vercel 배포가 실패하면 운영 사이트는 이전 버전 그대로라 아무도 모르고 지나가기 쉽다 → 관리자 텔레그램으로 알린다.
// Authorization: Bearer <CRON_SECRET>. 같은 커밋은 한 번만.
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return json({ error: "unauthorized" }, 401);
  const body = await req.json().catch(() => null);
  const sha = String(body?.sha ?? "").slice(0, 40);
  if (!/^[0-9a-f]{7,40}$/i.test(sha)) return json({ error: "sha가 필요해요." }, 400);
  await connectDB();
  // 같은 커밋 중복 방지 (7일 뒤 자동 정리)
  try {
    const col = mongoose.connection.db!.collection("deployalerts");
    await col.createIndex({ at: 1 }, { expireAfterSeconds: 7 * 86400 }).catch(() => {});
    await col.insertOne({ _id: sha as any, at: new Date() });
  } catch {
    return json({ skipped: "already sent" });
  }
  if (!telegramEnabled()) return json({ skipped: "telegram off" });
  const admins: any[] = await User.find({ role: "admin", status: "active", telegramChatId: { $nin: ["", null] } }).select("telegramChatId").lean();
  const text = card({
    head: "🚨 배포 실패",
    title: esc(String(body?.message ?? "새 버전 배포가 실패했어요").slice(0, 120)),
    info: [`커밋 ${esc(sha.slice(0, 7))}`, body?.description ? esc(String(body.description).slice(0, 200)) : null],
    lines: ["운영 사이트는 이전 버전 그대로예요. 고쳐서 다시 올려야 새 기능이 반영돼요."],
  });
  const url = typeof body?.url === "string" && /^https:\/\//.test(body.url) ? body.url : "";
  let sent = 0;
  for (const a of admins) if (await sendTelegram(a.telegramChatId, text, { html: true, buttons: url ? [[{ text: "🔎 배포 로그 보기", url }]] : undefined })) sent += 1;
  return json({ ok: true, sent });
}
