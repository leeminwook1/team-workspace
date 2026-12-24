import { Types } from "mongoose";
import { Minutes } from "@/models/Minutes";
import { User } from "@/models/User";
import { canCreateDirective, type SessionUser } from "./permissions";
import { canEditMinutes, canSeeMinutes } from "./docs";
import { decisionsOf } from "./minutesLines";
import { dueName } from "./minutesShared";
import { createDirective } from "./directiveCreate";
import { notify } from "./notify";
import { esc, sendTelegram, telegramEnabled } from "./telegram";
import { card } from "./tgCard";
import { touchChanged } from "./changes";

// 회의 마치기 — 할 일을 TODO로 보내고, 참석자에게 정한 것 + 각자 맡은 일을 보낸다
//  · 요약은 한 사람에게 한 통 (새 TODO 알림은 따로 보내지 않고 요약에 담는다)
//  · 참석하지 않은 담당자에게는 본인이 맡은 일만

const id = (x: any) => String(x?._id ?? x ?? "");
export type FinishResult = { sentTodos: number; failed: { text: string; reason: string }[]; people: number; telegram: number; already: boolean };

export async function finishMinutes(user: SessionUser, minutesId: string, o: { todos: boolean; summary: boolean; seen?: string | null }): Promise<FinishResult | { error: string; status: number }> {
  let m: any = await Minutes.findOne({ _id: minutesId, deletedAt: null }).lean();
  if (!m || !canSeeMinutes(user, m)) return { error: "회의록을 찾을 수 없어요.", status: 404 };
  if (!canEditMinutes(user, m)) return { error: "회의를 마치는 건 회의록을 만든 사람이나 과장·부과장이 할 수 있어요.", status: 403 };
  if (!(m.lines ?? []).length && !(m.sections ?? []).some((s: any) => s.body?.trim())) return { error: "아직 적은 내용이 없어요.", status: 400 };
  const now = new Date();
  await Minutes.updateOne({ _id: m._id, finishedAt: null }, { $set: { finishedAt: now } });

  // 요약 보낼 차례 잡기 — 화면이 본 마지막 발송 시각과 같을 때만 (두 번 눌러도 한 번)
  let claimed = false;
  if (o.summary) {
    const seen = o.seen ? new Date(o.seen) : null;
    claimed = (await Minutes.updateOne({ _id: m._id, summaryAt: seen && !isNaN(+seen) ? seen : null }, { $set: { summaryAt: now } })).modifiedCount === 1;
  }

  // 같은 순간 다른 사람이 먼저 마쳤다 — TODO도 그쪽이 보낸다 (알림이 따로 한 통 더 가지 않게)
  if (o.summary && !claimed) return { sentTodos: 0, failed: [], people: 0, telegram: 0, already: true };

  const failed: FinishResult["failed"] = [];
  let sentTodos = 0;
  if (o.todos && canCreateDirective(user)) {
    const k = new Date(new Date(m.date).getTime() + 9 * 3600_000);
    for (const l of (m.lines ?? []) as any[]) {
      if (l.kind !== "todo" || !l.userId || l.directiveId || l.done) continue;
      const did = new Types.ObjectId();
      // 자리 먼저 — 두 사람이 같이 눌러도 TODO는 하나
      const c = await Minutes.updateOne({ _id: m._id, lines: { $elemMatch: { _id: l._id, directiveId: null, done: false } } }, { $set: { "lines.$[l].directiveId": did } }, { arrayFilters: [{ "l._id": l._id }] });
      if (!c.modifiedCount) continue;
      const self = id(l.userId) === user.id;
      const r = await createDirective(user, {
        title: String(l.text).slice(0, 200), body: `「${m.title}」 회의록(${k.getUTCMonth() + 1}/${k.getUTCDate()})에서 정한 할 일`, priority: "normal", kind: self ? "self" : "delegate",
        dueDate: l.due ? `${l.due}T23:59:00+09:00` : null, assignments: self ? [] : [{ userId: id(l.userId), note: "" }], ...(m.teamId ? { teamId: id(m.teamId) } : {}),
      } as any, { silent: claimed, id: did }).catch((e) => ({ error: "보내지 못했어요", status: 500, e }));
      if ("error" in r) {
        await Minutes.updateOne({ _id: m._id }, { $set: { "lines.$[l].directiveId": null } }, { arrayFilters: [{ "l._id": l._id, "l.directiveId": did }] });
        failed.push({ text: l.text, reason: r.error.startsWith("받을 과원") ? "우리 과 사람이 아니에요" : r.error.replace(/\.$/, "") });
      } else sentTodos += 1;
    }
    if (sentTodos) await touchChanged("directive");
  }

  let people = 0, telegram = 0;
  if (claimed) {
    m = await Minutes.findById(m._id).lean();
    ({ people, telegram } = await sendSummary(user, m));
  }
  await touchChanged("minutes");
  return { sentTodos, failed, people, telegram, already: o.summary && !claimed };
}

const clip = (s: string, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);

async function sendSummary(user: SessionUser, m: any) {
  const todos: any[] = (m.lines ?? []).filter((l: any) => l.kind === "todo" && l.userId && !l.done);
  for (const t of m.todos ?? []) todos.push({ text: t.title, userId: t.userId, due: "" }); // 양식 회의록에서 보낸 TODO
  const attend = new Set<string>((m.attendeeIds ?? []).map(String));
  const ids = Array.from(new Set([...Array.from(attend), ...todos.map((t) => id(t.userId))])).filter((x) => x && x !== user.id);
  const us: any[] = await User.find({ _id: { $in: ids }, status: "active" }).select("name role teamId status telegramChatId").lean();
  const decisions = decisionsOf(m);
  const k = new Date(new Date(m.date).getTime() + 9 * 3600_000), day = `${k.getUTCMonth() + 1}/${k.getUTCDate()}(${"일월화수목금토"[k.getUTCDay()]})`;
  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
  const inApp: { uid: string; body: string; link: string }[] = [], jobs: { chat: string; text: string; link: string }[] = [];
  for (const u of us) {
    const uid = id(u), was = attend.has(uid), mine = todos.filter((t) => id(t.userId) === uid);
    const canSee = canSeeMinutes({ id: uid, name: u.name, role: u.role ?? "member", teamId: u.teamId ? id(u.teamId) : null, status: u.status } as SessionUser, m);
    const link = canSee ? `/minutes/${id(m)}` : mine.some((t) => t.directiveId) ? "/directives" : ""; // 볼 수 없는 회의록은 열지 않게
    const dec = was ? decisions : [];
    const todoLine = (t: any) => `${clip(t.text)}${t.due ? ` (~${dueName(t.due)})` : ""}`;
    inApp.push({ uid, link, body: [mine.length ? `내가 맡은 일: ${mine.map(todoLine).join(", ")}` : "", dec.length ? `정한 것 ${dec.length}가지` : ""].filter(Boolean).join("\n").slice(0, 400) });
    if (u.telegramChatId) jobs.push({ chat: u.telegramChatId, link, text: card({
      head: was ? "📝 회의에서 정한 것" : "👉 회의에서 맡은 일이 생겼어요", title: esc(m.title), info: [`🗓 ${day}`, `✍️ ${esc(user.name ?? "")}님이 정리했어요`],
      lines: [
        dec.length ? `<b>✅ 정한 것</b>\n${dec.slice(0, 12).map((d) => `· ${esc(clip(d))}`).join("\n")}${dec.length > 12 ? `\n· 그 밖에 ${dec.length - 12}가지` : ""}${mine.length ? "\n" : ""}` : null,
        mine.length ? `<b>👉 내가 맡은 일</b>\n${mine.slice(0, 12).map((t) => `· ${esc(todoLine(t))}`).join("\n")}` : null,
        !dec.length && !mine.length ? "회의록이 정리됐어요. 눌러서 볼 수 있어요." : null,
      ],
    }) });
  }
  await Promise.all(inApp.map((n) => notify([n.uid], { type: "meeting", title: `📝 회의 정리 — ${m.title}`, body: n.body, link: n.link }, { skipTelegram: true })));
  let telegram = 0;
  if (telegramEnabled()) for (let i = 0; i < jobs.length; i += 10) {
    const r = await Promise.all(jobs.slice(i, i + 10).map((j) => sendTelegram(j.chat, j.text, { html: true, buttons: base && j.link ? [[{ text: j.link === "/directives" ? "🔗 할 일 보기" : "📝 회의록 보기", url: `${base}${j.link}` }]] : undefined })));
    telegram += r.filter(Boolean).length;
  }
  return { people: us.length, telegram };
}
