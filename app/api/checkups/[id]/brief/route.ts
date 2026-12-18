import { connectDB } from "@/lib/mongodb";
import { Checkup } from "@/models/Checkup";
import { badId, json, requireActiveUser } from "@/lib/api";
import { canSeeCheckup } from "@/lib/checkups";
import { checkupBrief } from "@/lib/checkupBrief";

// GET /api/checkups/:id/brief — 점검 자료 (받는 사람의 주간 업무 보고 + 그 과 사이트 자료). 점검한 사람·받은 사람·관리자
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const c: any = await Checkup.findById(params.id).select("hostId guestId startAt").lean();
  if (!c || !canSeeCheckup(user, c)) return json({ error: "점검을 찾을 수 없어요." }, 404);
  return json(await checkupBrief(c));
}
