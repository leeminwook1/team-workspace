import { z } from "zod";
import { connectDB } from "@/lib/mongodb";
import { Minutes } from "@/models/Minutes";
import { applyAttendees } from "@/lib/minutesLines";
import { badId, json, requireActiveUser } from "@/lib/api";
import { canEditMinutes } from "@/lib/docs";
import { touchChanged } from "@/lib/changes";

const schema = z.object({
  title: z.string().trim().min(1, "회의 제목을 적어 주세요").max(120).optional(),
  date: z.string().refine((v) => !isNaN(Date.parse(v)), "회의 날짜를 골라 주세요").optional(),
  location: z.string().trim().max(120).optional(), guests: z.string().trim().max(300).optional(),
  attendeeIds: z.array(z.string().regex(/^[0-9a-f]{24}$/i)).max(80).optional(),
  attendeesFrom: z.array(z.string().regex(/^[0-9a-f]{24}$/i)).max(200).optional(), // 화면이 처음 본 참석자
});

// PATCH /api/minutes/:id/meta — 제목·날짜·장소·참석자만 (적은 줄은 건드리지 않는다)
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const p = schema.safeParse(await req.json().catch(() => null));
  if (!p.success) return json({ error: p.error.issues[0].message }, 400);
  await connectDB();
  const m: any = await Minutes.findOne({ _id: params.id, deletedAt: null }).select("teamId createdBy").lean();
  if (!m || !canEditMinutes(user, m)) return json({ error: "제목·참석자는 회의록을 만든 사람이나 과장·부과장이 고칠 수 있어요." }, 403);
  const { attendeeIds, attendeesFrom, date, ...set } = p.data as any;
  if (date) set.date = new Date(date);
  await Minutes.updateOne({ _id: m._id }, { $set: set, $inc: { rev: 1 } });
  if (attendeeIds) await applyAttendees(m._id, attendeeIds, attendeesFrom);
  await touchChanged("minutes");
  return json({ ok: true });
}
