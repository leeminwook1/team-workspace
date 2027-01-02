import { Deck } from "@/models/Deck";
import { badId, json, limitWrites } from "@/lib/api";
import { notify } from "@/lib/notify";
import { canManageDeck, deckItem, deckPeople, hostOf, keepUntil, linkableTask, notifyDeck, openDeck, removeDeck, setScope, shareTeamOf } from "@/lib/decks";
import { touchChanged } from "@/lib/changes";

export const dynamic = "force-dynamic";
type P = { params: { id: string } };

export async function GET(_req: Request, { params }: P) {
  const { user, deck, error } = await openDeck(params.id, "-parts.pathname -cover");
  if (error) return error;
  return json({ deck: deckItem(deck, user), me: user.id });
}

// PATCH { action: finish(+notify) | edit(+title, scope?) | keep(+on) | notify | host(+userId, 비우면 누구나) | task(+taskId, 비우면 떼기) }
export async function PATCH(req: Request, { params }: P) {
  const b = await req.json().catch(() => null);
  const finish = b?.action === "finish";
  const { user, deck, error } = await openDeck(params.id, "-cover", finish);
  if (error) return error;
  if (finish) {
    if (deck.parts.some((p: any) => !p.pathname)) return json({ error: "아직 다 올라오지 않았어요. 다시 올려 주세요." }, 400);
    const r = await Deck.updateOne({ _id: deck._id, ready: false }, { $set: { ready: true, expiresAt: await keepUntil(deck.taskId) } });
    if (!r.modifiedCount) return json({ ok: true });
    const told = b.notify ? await notifyDeck(deck, user) : 0;
    await touchChanged("deck");
    return json({ ok: true, told });
  }
  if (!canManageDeck(user, deck)) return json({ error: "올린 사람과 과장만 할 수 있어요." }, 403);
  if (b?.action === "edit") {
    const title = String(b.title ?? "").trim().slice(0, 80);
    if (!title) return json({ error: "제목을 적어 주세요." }, 400);
    const was = deck.scope ?? "team", set: any = { title };
    if (b.scope !== undefined && b.scope !== was) {
      if (!["team", "heads", "leads"].includes(b.scope)) return json({ error: "잘못된 요청입니다." }, 400);
      if (String(deck.teamId) !== (await shareTeamOf(user))) return json({ error: "볼 사람은 그 과 과장이나 부장단만 바꿀 수 있어요." }, 403);
      Object.assign(set, await setScope(deck, b.scope, user));
    }
    await Deck.updateOne({ _id: deck._id }, { $set: set });
    await touchChanged("deck");
    return json({ ok: true, unlinked: !!deck.taskId && set.taskId === null });
  }
  if (b?.action === "keep") {
    await Deck.updateOne({ _id: deck._id }, { $set: { expiresAt: b.on ? null : await keepUntil(deck.taskId) } });
    await touchChanged("deck");
    return json({ ok: true });
  }
  if (b?.action === "notify") {
    const limited = await limitWrites(`deck-tell:${deck._id}`, 3, 60 * 60_000);
    if (limited) return limited;
    return json({ ok: true, told: await notifyDeck(deck, user) });
  }
  if (b?.action === "task") {
    if (b.taskId && !(await linkableTask(b.taskId, deck.teamId, user, deck.scope ?? "team"))) return json({ error: "이 자료는 그 일정에 붙일 수 없어요. 볼 사람을 확인해 주세요." }, 400);
    const taskId = b.taskId ? String(b.taskId) : null;
    await Deck.updateOne({ _id: deck._id }, { $set: { taskId, ...(deck.expiresAt ? { expiresAt: await keepUntil(taskId) } : {}) } });
    await touchChanged("deck");
    return json({ ok: true });
  }
  if (b?.action === "host") {
    const limited = await limitWrites(`deck-host:${deck._id}`, 40, 60 * 60_000);
    if (limited) return limited;
    if (!b.userId) await Deck.updateOne({ _id: deck._id }, { $set: { host: null } });
    else {
      const bad = badId(String(b.userId)); if (bad) return bad;
      const [who] = await deckPeople(deck, user, String(b.userId));
      if (!who) return json({ error: "이 자료를 볼 수 있는 사람만 발표자로 정할 수 있어요." }, 400);
      const host = { by: who.id, name: who.name, at: new Date() };
      await Deck.updateOne({ _id: deck._id }, { $set: { host } });
      if (who.id !== user.id) await notify([who.id], { type: "deck", title: `📽️ 발표자가 되었어요 — ${deck.title}`, body: "자료를 열고 ‘같이 보기’를 누르면 다른 사람 화면도 같이 넘어가요.", link: `/decks/${deck._id}` });
      await touchChanged("deck");
      return json({ ok: true, host: hostOf({ host }) });
    }
    await touchChanged("deck");
    return json({ ok: true, host: null });
  }
  return json({ error: "잘못된 요청입니다." }, 400);
}

export async function DELETE(_req: Request, { params }: P) {
  const { user, deck, error } = await openDeck(params.id, "-cover");
  if (error) return error;
  if (!canManageDeck(user, deck)) return json({ error: "올린 사람과 과장만 지울 수 있어요." }, 403);
  await removeDeck(deck);
  await touchChanged("deck");
  return json({ ok: true });
}
