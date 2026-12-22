import { Directive } from "@/models/Directive";
import { User } from "@/models/User";
import { notify } from "./notify";
import { touchChanged } from "./changes";
import { card } from "./tgCard";
import { esc, sendTelegram, telegramEnabled, answerCallback, editTelegramMessage, type TgButton } from "./telegram";
import type { SessionUser } from "./permissions";

// 지시한 일의 점검 — 받은 사람이 모두 완료하면 '점검 대기'로 지시한 사람에게 간다.
// 지시한 사람이 [✅ 확인 완료]면 완료, [↩ 다시 요청]이면 받은 사람의 완료를 풀고 다시 진행중으로.
// 텔레그램 콜백: dr:<id>:ok / dr:<id>:no

const base = () => (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");

/** 점검 요청 — 지시한 사람에게 앱 알림 + 텔레그램 버튼 */
export async function sendReviewRequest(dir: any, doneBy: string) {
  const owner = String(dir.createdBy);
  await notify([owner], {
    type: "directive",
    title: `🔎 점검해 주세요 — ${dir.title}`,
    body: `${doneBy}님까지 모두 완료했어요. 확인하면 완료돼요.`,
    link: `/directives?q=${encodeURIComponent(dir.title)}`,
  }, { skipTelegram: true });
  if (!telegramEnabled()) return;
  const u: any = await User.findById(owner).select("telegramChatId status").lean();
  if (!u?.telegramChatId || u.status !== "active") return;
  const names = ((await User.find({ _id: { $in: (dir.assignments ?? []).map((a: any) => a.userId) } }).select("name").lean()) as any[]).map((x) => x.name);
  const buttons: TgButton[][] = [
    [{ text: "✅ 확인 완료", data: `dr:${String(dir._id)}:ok` }, { text: "↩ 다시 요청", data: `dr:${String(dir._id)}:no` }],
    ...(base() ? [[{ text: "🔗 웹에서 보기", url: `${base()}/directives?q=${encodeURIComponent(dir.title)}` }]] : []),
  ];
  await sendTelegram(u.telegramChatId, card({
    head: "🔎 점검 대기",
    title: esc(dir.title),
    info: [`완료한 사람: ${esc(names.join(", "))}`],
    lines: ["확인하면 완료돼요. 다시 해야 하면 [↩ 다시 요청]을 눌러 주세요."],
  }), { html: true, buttons });
}

/** 점검 결과 반영 — 실패하면 이유 문구, 성공하면 null */
export async function applyReview(dir: any, review: "approve" | "reject", note: string, byName: string): Promise<string | null> {
  if (dir.status !== "review") return "점검 대기 중인 TODO가 아니에요.";
  const people = (dir.assignments ?? []).map((a: any) => String(a.userId)).filter((id: string) => id !== String(dir.createdBy));
  if (review === "approve") {
    dir.status = "done"; dir.doneAt = new Date(); dir.reviewNote = "";
    await dir.save();
    await notify(people, { type: "directive", title: `✅ 확인 완료 — ${dir.title}`, body: `${byName}님이 확인했어요.`, link: `/directives?q=${encodeURIComponent(dir.title)}` });
  } else {
    for (const a of dir.assignments ?? []) { a.done = false; a.doneAt = null; }
    dir.status = "in_progress"; dir.doneAt = null; dir.reviewNote = note.slice(0, 300);
    dir.markModified("assignments");
    await dir.save();
    await notify(people, { type: "directive", title: `↩ 다시 요청 — ${dir.title}`, body: note ? `${byName}: ${note}` : `${byName}님이 다시 확인을 요청했어요.`, link: `/directives?q=${encodeURIComponent(dir.title)}` });
  }
  await touchChanged("directive");
  if (dir.milestone?.msId) await (await import("./milestoneTodo")).milestoneFromDirective(dir); // 다시 요청하면 마일스톤 ✓도 풀린다
  return null;
}

/** 텔레그램 dr:<id>:ok|no */
export async function handleReviewCallback(p: { user: SessionUser; chatId: string; messageId: number; callbackId: string; data: string }) {
  const [, id, act] = p.data.split(":");
  const dir: any = /^[0-9a-f]{24}$/i.test(id) ? await Directive.findById(id) : null;
  if (!dir) { await answerCallback(p.callbackId, "TODO를 찾을 수 없어요."); return; }
  if (String(dir.createdBy) !== p.user.id) { await answerCallback(p.callbackId, "지시한 사람만 점검할 수 있어요."); return; }
  const ok = act === "ok" || act === "okl";
  const err = await applyReview(dir, ok ? "approve" : "reject", "", p.user.name ?? "");
  await answerCallback(p.callbackId, err ?? (ok ? "확인 완료" : "다시 요청했어요"));
  if (err) return;
  if (act === "okl" || act === "nol") {
    // /지시 보낸 TODO 목록에서 누름 — 목록을 지금 상태로 다시 그린다
    const { todoSentList } = await import("./tgMore");
    const r = await todoSentList(p.user);
    await editTelegramMessage(p.chatId, p.messageId, r.text, { html: true, buttons: r.buttons }).catch(() => {});
    return;
  }
  await editTelegramMessage(p.chatId, p.messageId, card({ head: ok ? "✅ 확인 완료" : "↩ 다시 요청함", title: esc(dir.title) }), { html: true });
}
