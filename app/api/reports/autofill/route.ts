import { connectDB } from "@/lib/mongodb";
import { json, requireActiveUser } from "@/lib/api";
import { validPeriod, type ReportKind } from "@/lib/docs";
import { reportAutofill } from "@/lib/reportFill";
import { formAutofill } from "@/lib/reportForm";
import { isDeptLead } from "@/lib/permissions";

export const dynamic = "force-dynamic";

// GET /api/reports/autofill?kind=&period= — 달력 일정으로 채운 "한 일"(done)·"할 일"(next) 글
//   &form=1 (주간) — 과 업무현황 양식지 칸(지난주·금주·업무분장·인원 특이사항). 과장·부과장은 우리 과 전체
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const sp = new URL(req.url).searchParams;
  const kind = sp.get("kind") as ReportKind;
  const period = sp.get("period") ?? "";
  if (!["daily", "weekly", "monthly"].includes(kind) || !validPeriod(kind, period)) return json({ error: "기간이 올바르지 않아요." }, 400);
  await connectDB();
  if (sp.get("form") === "1" && kind === "weekly") {
    // 소속 과가 없는 계정(관리자 등) — 채울 내용이 없으니 빈 칸으로 (오류로 돌려주면 화면 콘솔에 400이 찍힌다)
    if (!user.teamId) return json({ title: "", last: "", this: "", roles: "", people: "", counts: { last: 0, this: 0 } });
    return json(await formAutofill(String(user.teamId), period, isDeptLead(user.role) ? null : user.id));
  }
  return json(await reportAutofill(user, kind, period));
}
