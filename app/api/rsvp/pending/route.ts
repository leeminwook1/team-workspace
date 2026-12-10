import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { requireActiveUser, json } from "@/lib/api";
import { openFor } from "@/lib/rsvp";
import { CONFIRMED } from "@/lib/certainty";

// GET /api/rsvp/pending — 내가 아직 답하지 않은 모임 (앞으로 열리는 것만, 가까운 순)
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const list: any[] = await Task.find({ ...CONFIRMED, 
    "rsvp.on": true,
    "rsvp.targets": user.id,
    "rsvp.responses.userId": { $ne: user.id },
    endDate: { $gte: new Date() },
  }).select("title startDate endDate allDay location rsvp").sort({ startDate: 1 }).limit(20).lean();
  // 과별 묻기(공동 촬영)면 내 과가 묻는 중인 것만
  const open = list.filter((t) => openFor(t.rsvp, user.id)).slice(0, 10);
  return json({
    items: open.map((t) => ({
      id: String(t._id), title: t.title, startDate: t.startDate, endDate: t.endDate, allDay: t.allDay,
      location: t.location ?? "", deadline: t.rsvp?.deadline ?? null,
      kind: t.rsvp?.kind === "shoot" ? "shoot" : "meeting", // 촬영 가능 여부 / 모임 참석
    })),
  });
}
