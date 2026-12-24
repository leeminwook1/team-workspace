import mongoose from "mongoose";
import { Minutes } from "@/models/Minutes";
import type { SessionUser } from "./permissions";
import { canEditMinutes, canSeeMinutes } from "./docs";
import { addLines, decisionsOf, editLine, ensureMinutes, taskDraft } from "./minutesLines";
import { finishMinutes } from "./minutesFinish";
import { dueName, kindOf, KINDS, splitLines, type LineKind } from "./minutesShared";
import { answerCallback, editTelegramMessage, esc, sendTelegram, sendTelegramWithId, type TgButton } from "./telegram";
import { clearDraft, getDraft, setDraft } from "./tgDraft";
import { card } from "./tgCard";
import { User } from "@/models/User";

// 텔레그램에서 회의록 쓰기
//  · 회의 안내·확인 메시지에 '답장'하면 그 회의록에 적힌다 (어느 메시지가 어느 회의인지 tgminutes에 적어 둔다)
//  · [✍️ 여기에 적기]를 누르면 [끝내기]를 누를 때까지 보내는 글이 모두 적힌다 (30분 동안 조용하면 저절로 끝)
//  · 그냥 보낸 글은 예전처럼 일정 등록으로 간다
// 콜백 mn:t:<일정> 적기 시작 · mn:w:<회의록> 이어 적기 · mn:k:<회의록>:<줄>:<d|t|m> 종류 바꾸기 · mn:e:<회의록|0> 끝내기 · mn:f:<회의록> 정리해서 보내기

type Where = { taskId?: string; minutesId?: string };
const col = () => mongoose.connection.db!.collection("tgminutes");
const base = () => (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
const web = (id: string): TgButton[] => (base() ? [{ text: "📝 회의록 보기", url: `${base()}/minutes/${id}` }] : []);
let indexed = false;

/** 회의록 메시지 보내기 — 답장을 받을 수 있게 메시지 번호를 적어 둔다 (30일) */
export async function sendMinutesMsg(chatId: string, text: string, buttons: TgButton[][], where: Where): Promise<boolean> {
  const mid = await sendTelegramWithId(chatId, text, { html: true, buttons: buttons.filter((r) => r.length) });
  if (mid == null) return false;
  try {
    if (!indexed) { await col().createIndex({ at: 1 }, { expireAfterSeconds: 30 * 86400 }); indexed = true; }
    await col().updateOne({ _id: `${chatId}:${mid}` as any }, { $set: { ...where, at: new Date() } }, { upsert: true });
  } catch (e) { console.error("[tgMinutes] 메시지 번호 저장 실패:", (e as Error)?.message); }
  return true;
}

/** 답장한 글 — 회의록 메시지에 단 답장이면 적고 true */
export async function handleMinutesReply(user: SessionUser, chatId: string, msg: any): Promise<boolean> {
  const w: any = await col().findOne({ _id: `${chatId}:${msg.reply_to_message.message_id}` as any });
  if (!w) return false;
  const d = await getDraft(user.id);
  await write(user, chatId, { taskId: w.taskId, minutesId: w.minutesId }, msg, d?.kind === "minutes");
  return true;
}
/** [여기에 적기] 뒤 보낸 글 */
export async function handleMinutesText(user: SessionUser, chatId: string, draft: Where, msg: any) {
  await write(user, chatId, { taskId: draft.taskId, minutesId: draft.minutesId }, msg, true);
}

async function write(user: SessionUser, chatId: string, w: Where, msg: any, mode: boolean) {
  const rows = splitLines(String(msg.text ?? ""));
  if (!rows.length) { await sendTelegram(chatId, "적을 내용을 보내 주세요."); return; }
  let id = w.minutesId;
  if (!id) {
    const m = await ensureMinutes(user, { taskId: w.taskId });
    if ("error" in m) { await clearDraftIf(user.id); await sendTelegram(chatId, m.error); return; }
    id = m.id;
  }
  const r = await addLines(user, id, rows.map((l, i) => ({ ...l, key: `tg-${chatId}-${msg.message_id}-${i}` })), { read: true });
  if ("error" in r) { await clearDraftIf(user.id); await sendTelegram(chatId, `적지 못했어요. ${r.error}`); return; }
  if (mode) await setDraft(user.id, { kind: "minutes", minutesId: id, at: new Date() }); // 적을 때마다 30분씩 늘어난다
  if (!r.ids.length) return; // 텔레그램이 같은 글을 다시 보낸 것
  const m: any = await Minutes.findById(id).lean();
  const added = (m?.lines ?? []).filter((l: any) => r.ids.includes(String(l._id)));
  await sendMinutesMsg(chatId, await wroteText(m, added), wroteButtons(id, added, mode), { minutesId: id });
}
async function clearDraftIf(userId: string) { if ((await getDraft(userId))?.kind === "minutes") await clearDraft(userId); }

async function wroteText(m: any, added: any[]) {
  const us: any[] = await User.find({ _id: { $in: added.map((l) => l.userId).filter(Boolean) } }).select("name").lean();
  const name = (x: any) => us.find((u) => String(u._id) === String(x))?.name;
  const row = (l: any) => `${kindOf(l.kind).icon} ${esc(l.text)}${l.userId ? ` · ${esc(name(l.userId) ?? "")}` : ""}${l.due ? ` · ${dueName(l.due)}까지` : ""}`;
  const tip = added.length === 1 ? (added[0].kind === "memo" ? ["정한 것이나 할 일이면 아래에서 바꿔 주세요."] : []) : ["줄 앞에 '결정:'이나 '할 일:'을 붙이면 나눠서 적혀요."];
  return card({ head: "📝 회의록에 적었어요", title: esc(m.title), info: added.map(row), foot: tip });
}
function wroteButtons(id: string, added: any[], mode: boolean): TgButton[][] {
  const one = added.length === 1 ? added[0] : null;
  return [
    one ? KINDS.map((k) => ({ text: `${one.kind === k.key ? "● " : ""}${k.label}`, data: `mn:k:${id}:${String(one._id)}:${k.key[0]}` })) : [],
    [mode ? { text: "🏁 끝내기", data: `mn:e:${id}` } : { text: "✍️ 이어서 적기", data: `mn:w:${id}` }, ...web(id)],
  ];
}

/** 정리해서 보내기 전 확인 — 무엇이 누구에게 가는지 */
export function finishCard(m: any): { text: string; buttons: TgButton[][] } {
  const id = String(m._id), dec = decisionsOf(m), todo = (m.lines ?? []).filter((l: any) => l.kind === "todo");
  return {
    text: card({
      head: "🏁 회의록을 정리해서 보낼까요?", title: esc(m.title),
      info: [`✅ 정한 것 ${dec.length} · 👉 할 일 ${todo.length} · 전체 ${(m.lines ?? []).length}줄`, `👥 참석 ${(m.attendeeIds ?? []).length}명`],
      lines: ["보내면 참석한 분께 정한 것과 각자 맡은 일이 텔레그램으로 가요."],
    }),
    buttons: [[{ text: "📨 정리해서 보내기", data: `mn:f:${id}` }], web(id)],
  };
}

export async function handleMinutesCallback(p: { user: SessionUser; chatId: string; messageId: number; callbackId: string; data: string }) {
  const [, act, id, lineId, k] = p.data.split(":");
  const { user } = p;
  if (act === "t" || act === "w") {
    // 볼 수 있는지는 여기서 먼저 — 못 보는 회의에 적기 상태로 들어가지 않게
    if (act === "t" ? !(await taskDraft(user, id)) : !(await seen(user, id))) { await answerCallback(p.callbackId, "볼 수 없는 회의예요."); return; }
    await setDraft(user.id, { kind: "minutes", ...(act === "t" ? { taskId: id } : { minutesId: id }), at: new Date() });
    await answerCallback(p.callbackId, "이제 보내는 글이 회의록에 적혀요.");
    await sendMinutesMsg(p.chatId, "✍️ <b>지금부터 보내는 글은 회의록에 적혀요</b>\n\n한 줄씩 보내도 되고 한꺼번에 보내도 돼요.\n<code>결정: 다음 모임은 1월 10일</code>\n<code>할 일: 포스터 시안 @홍길동 1/5</code>\n\n다 적으면 [끝내기]를 눌러 주세요.", [[{ text: "🏁 끝내기", data: `mn:e:${act === "w" ? id : "0"}` }]], act === "t" ? { taskId: id } : { minutesId: id });
    return;
  }
  if (act === "e") {
    const d = await getDraft(user.id);
    await clearDraftIf(user.id);
    const m: any = await seen(user, d?.kind === "minutes" && d.minutesId ? d.minutesId : id);
    await answerCallback(p.callbackId, "적기를 끝냈어요.");
    if (!m || !(m.lines ?? []).length) { await sendTelegram(p.chatId, "적기를 끝냈어요. 이제 보내는 글은 회의록에 적히지 않아요."); return; }
    if (canEditMinutes(user, m)) { const c = finishCard(m); await sendMinutesMsg(p.chatId, `${m.finishedAt ? "이미 한 번 마친 회의예요.\n\n" : ""}${c.text}`, m.finishedAt ? [web(String(m._id))] : c.buttons, { minutesId: String(m._id) }); }
    else await sendTelegram(p.chatId, "적기를 끝냈어요. 회의록을 만든 분이 정리해서 보내면 알려 드릴게요.", { buttons: base() ? [web(String(m._id))] : undefined });
    return;
  }
  if (act === "k") {
    const kind = KINDS.find((x) => x.key[0] === k)?.key as LineKind | undefined;
    if (!kind) return;
    const r = await editLine(user, id, lineId, { kind });
    if ("error" in r) { await answerCallback(p.callbackId, r.error.slice(0, 190)); return; }
    await answerCallback(p.callbackId, `'${kindOf(kind).label}'으로 바꿨어요.`);
    const m: any = await seen(user, id), l = m?.lines.find((x: any) => String(x._id) === lineId);
    if (l) await editTelegramMessage(p.chatId, p.messageId, await wroteText(m, [l]), { html: true, buttons: wroteButtons(id, [l], (await getDraft(user.id))?.kind === "minutes") });
    return;
  }
  if (act === "f") {
    if (!/^[0-9a-f]{24}$/i.test(id)) return;
    const r = await finishMinutes(user, id, { todos: true, summary: true });
    if ("error" in r) { await answerCallback(p.callbackId, r.error.slice(0, 190)); return; }
    await clearDraftIf(user.id);
    await answerCallback(p.callbackId, r.already ? "이미 보낸 회의록이에요." : "보냈어요.");
    if (r.already) { await editTelegramMessage(p.chatId, p.messageId, "✅ 이미 정리해서 보낸 회의록이에요.", { buttons: base() ? [web(id)] : undefined }); return; }
    const m: any = await Minutes.findById(id).select("title").lean();
    await editTelegramMessage(p.chatId, p.messageId, card({
      head: "✅ 정리해서 보냈어요", title: esc(m?.title ?? ""),
      info: [`👥 ${r.people}명에게 알렸어요${r.telegram < r.people ? ` (텔레그램이 안 닿은 ${r.people - r.telegram}명은 허브 알림으로)` : ""}`, r.sentTodos ? `👉 할 일 ${r.sentTodos}개를 TODO로 보냈어요` : null],
      lines: r.failed.length ? [`회의록에만 남은 할 일\n${r.failed.slice(0, 8).map((f) => `· ${esc(f.text)} (${esc(f.reason)})`).join("\n")}`] : [],
    }), { html: true, buttons: base() ? [web(id)] : undefined });
  }
}
async function seen(user: SessionUser, id: string) {
  if (!/^[0-9a-f]{24}$/i.test(id ?? "")) return null;
  const m: any = await Minutes.findOne({ _id: id, deletedAt: null }).lean();
  return m && canSeeMinutes(user, m) ? m : null;
}

