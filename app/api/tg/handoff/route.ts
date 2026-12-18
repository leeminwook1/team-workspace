import { NextResponse } from "next/server";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { consumeHandoff, makeHandoff } from "@/lib/tgHandoff";
import { attachSession } from "@/lib/tgSession";
import { requireActiveUser, json } from "@/lib/api";

export const dynamic = "force-dynamic";

/** 같은 사이트 안 경로만 (외부 주소로 튀지 않게) */
const safeNext = (v: string | null) => (v && v.startsWith("/") && !v.startsWith("//") && !v.startsWith("/\\") ? v.slice(0, 300) : "/home");

// GET /api/tg/handoff?t=&next= — 미니 앱에서 [브라우저에서 열기]로 넘어온 1회용 로그인 링크 (2분·한 번)
export async function GET(req: Request) {
  const url = new URL(req.url);
  const base = (process.env.NEXTAUTH_URL ?? url.origin).replace(/\/$/, "");
  const userId = await consumeHandoff(url.searchParams.get("t") ?? "");
  if (!userId) return NextResponse.redirect(`${base}/login`);
  await connectDB();
  const u: any = await User.findById(userId).select("name email role teamId status").lean();
  if (!u || u.status !== "active") return NextResponse.redirect(`${base}/login`);
  const res = NextResponse.redirect(`${base}${safeNext(url.searchParams.get("next"))}`);
  await attachSession(res, u, { via: "텔레그램 → 브라우저" });
  return res;
}

// POST /api/tg/handoff { next } — 미니 앱 안에서 로그인된 사람이 [웹사이트에서 보기]를 누를 때 1회용 링크 발급
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const body = await req.json().catch(() => null);
  const base = (process.env.NEXTAUTH_URL ?? new URL(req.url).origin).replace(/\/$/, "");
  const next = safeNext(typeof body?.next === "string" ? body.next : null);
  return json({ url: `${base}/api/tg/handoff?t=${makeHandoff(user.id)}&next=${encodeURIComponent(next)}` });
}
