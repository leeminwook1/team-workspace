import { connectDB } from "@/lib/mongodb";
import { json, requireActiveUser } from "@/lib/api";
import { validPeriod, type ReportKind } from "@/lib/docs";
import { reportAutofill } from "@/lib/reportFill";

export const dynamic = "force-dynamic";

// GET /api/reports/autofill?kind=&period= — 달력 일정으로 채운 "한 일"(done)·"할 일"(next) 글
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const sp = new URL(req.url).searchParams;
  const kind = sp.get("kind") as ReportKind;
  const period = sp.get("period") ?? "";
  if (!["daily", "weekly", "monthly"].includes(kind) || !validPeriod(kind, period)) return json({ error: "기간이 올바르지 않아요." }, 400);
  await connectDB();
  return json(await reportAutofill(user, kind, period));
}
