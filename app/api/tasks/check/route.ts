import { z } from "zod";
import { connectDB } from "@/lib/mongodb";
import { requireActiveUser, json, limitWrites } from "@/lib/api";
import { taskIssues } from "@/lib/taskChecks";

// POST /api/tasks/check { items: [{ title, startDate, endDate, allDay }] } — 여러 일정 한 번에 등록 미리 보기용 점검 (등록하지 않음)
// 결과는 등록(POST /api/tasks)과 같은 점검 — 종일인데 제목에 시각·지난/먼 날짜·같은 때 비슷한 일정
const schema = z.object({
  items: z.array(z.object({
    title: z.string().min(1).max(120),
    startDate: z.string().min(1),
    endDate: z.string().min(1),
    allDay: z.boolean(),
  })).min(1).max(80),
});

export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const limited = await limitWrites(`taskcheck:${user.id}`, 30, 60_000);
  if (limited) return limited;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: "점검할 일정 형식이 잘못됐어요." }, 400);
  await connectDB();
  const results = await Promise.all(parsed.data.items.map(async (it) => {
    const start = new Date(it.startDate), end = new Date(it.endDate);
    if (isNaN(start.getTime()) || isNaN(end.getTime())) return [{ code: "date", message: "날짜를 읽을 수 없어요." }];
    return taskIssues({ title: it.title, start, end, allDay: it.allDay });
  }));
  return json({ results });
}
