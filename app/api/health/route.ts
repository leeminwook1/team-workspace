import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { json } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await connectDB();
    return json({ ok: mongoose.connection.readyState === 1 });
  } catch (e: any) {
    console.error("[health]", e?.message); // 오류 내용은 서버 로그에만 (DB 이름·접속 오류를 밖에 보이지 않게)
    return json({ ok: false }, 500);
  }
}
