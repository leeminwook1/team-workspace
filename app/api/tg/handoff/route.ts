import { NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { consumeHandoff } from "@/lib/tgHandoff";
import { attachSession } from "@/lib/tgSession";

// GET /api/tg/handoff?t= — 미니 앱에서 [브라우저에서 열기]로 넘어온 1회용 로그인 링크 (2분·한 번)
export async function GET(req: Request) {
  const url = new URL(req.url);
  const base = (process.env.NEXTAUTH_URL ?? url.origin).replace(/\/$/, "");
  const userId = await consumeHandoff(url.searchParams.get("t") ?? "");
  if (!userId) return NextResponse.redirect(`${base}/login`);
  await connectDB();
  const u: any = await User.findById(userId).select("name email role teamId status").lean();
  if (!u || u.status !== "active") return NextResponse.redirect(`${base}/login`);
  const res = NextResponse.redirect(`${base}/home`);
  await attachSession(res, u);
  return res;
}
