import { Task } from "@/models/Task";
import { Category } from "@/models/Category";
import { Minutes } from "@/models/Minutes";
import { User } from "@/models/User";
import { sendTelegram, telegramEnabled, esc, type TgButton } from "./telegram";
import { card } from "./tgCard";
import { CONFIRMED } from "./certainty";

// 회의가 끝나고 30분 뒤 — 일정을 올린 사람에게 "회의록 쓰실래요?" (30분마다 크론, 한 번만)
// 대상: 분류 이름에 "회의"가 들어간 시간 지정 일정, 아직 그 일정으로 쓴 회의록이 없을 때
export async function sendMinutesPrompts(now = new Date()) {
  if (!telegramEnabled()) return 0;
  const cats: any[] = await Category.find({ name: /회의/ }).select("_id").lean();
  if (cats.length === 0) return 0;
  const tasks: any[] = await Task.find({ ...CONFIRMED, 
    categoryId: { $in: cats.map((c) => c._id) },
    allDay: false,
    endDate: { $gte: new Date(now.getTime() - 3 * 3600_000), $lt: new Date(now.getTime() - 30 * 60_000) },
    "notice.minutesAt": null,
  }).select("title startDate createdBy").lean();
  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
  let count = 0;
  for (const t of tasks) {
    // 보낸 표시 먼저 — 겹쳐 불려도 한 번만
    const claim = await Task.updateOne({ _id: t._id, "notice.minutesAt": null }, { $set: { "notice.minutesAt": new Date() } });
    if (claim.modifiedCount === 0) continue;
    if (await Minutes.exists({ taskId: t._id, deletedAt: null })) continue;
    const u: any = await User.findById(t.createdBy).select("telegramChatId status").lean();
    if (!u?.telegramChatId || u.status !== "active") continue;
    const buttons: TgButton[][] = base ? [[{ text: "📝 회의록 쓰기", url: `${base}/minutes?task=${String(t._id)}` }]] : [];
    const text = card({
      head: "📝 회의록 쓰실래요?",
      title: esc(t.title),
      lines: ["제목·날짜·장소·참석자가 채워진 회의록이 열려요.", "할 일 칸에 <code>· 할 일 · 담당 · 12/15</code>처럼 적으면 TODO로 바로 보낼 수 있어요."],
    });
    if (await sendTelegram(u.telegramChatId, text, { html: true, buttons })) count += 1;
  }
  return count;
}
