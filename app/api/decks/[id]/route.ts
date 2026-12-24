import { Deck } from "@/models/Deck";
import { badId, json, limitWrites } from "@/lib/api";
import { notify } from "@/lib/notify";
import { canManageDeck, deckItem, deckPeople, hostOf, notifyDeck, openDeck, removeDeck } from "@/lib/decks";
import { KEEP_DAYS } from "@/lib/deckShared";
import { touchChanged } from "@/lib/changes";

export const dynamic = "force-dynamic";
type P = { params: { id: string } };
const week = () => new Date(Date.now() + KEEP_DAYS * 86_400_000);

export async function GET(_req: Request, { params }: P) {
  const { user, deck, error } = await openDeck(params.id, "-parts.pathname -cover");
  if (error) return error;
  return json({ deck: deckItem(deck, user), me: user.id });
}

// PATCH { action: finish(+notify) | keep(+on) | notify | host(+userId, 비우면 누구나) }
export async function PATCH(req: Request, { params }: P) {
  const b = await req.json().catch(() => null);
  const finish = b?.action === "finish";
  const { user, deck, error } = await openDeck(params.id, "-cover", finish);
  if (error) return error;
  if (finish) {
    if (deck.parts.some((p: any) => !p.pathname)) return json({ error: "아직 다 올라오지 않았어요. 다시 올려 주세요." }, 400);
    const r = await Deck.updateOne({ _id: deck._id, ready: false }, { $set: { ready: true, expiresAt: week() } });
    if (!r.modifiedCount) return json({ ok: true });
    const told = b.notify ? await notifyDeck(deck, user) : 0;
    await touchChanged("deck");
    return json({ ok: true, told });
  }
  if (!canManageDeck(user, deck)) return json({ error: "올린 사람과 과장만 할 수 있어요." }, 403);
  if (b?.action === "keep") {
    await Deck.updateOne({ _id: deck._id }, { $set: { expiresAt: b.on ? null : week() } });
    await touchChanged("deck");
    return json({ ok: true });
  }
  if (b?.action === "notify") {
    const limited = await limitWrites(`deck-tell:${deck._id}`, 3, 60 * 60_000);
    if (limited) return limited;
    return json({ ok: true, told: await notifyDeck(deck, user) });
  }
  if (b?.action === "host") {
    const limited = await limitWrites(`deck-host:${deck._id}`, 40, 60 * 60_000);
    if (limited) return limited;
    if (!b.userId) await Deck.updateOne({ _id: deck._id }, { $set: { host: null } });
    else {
      const bad = badId(String(b.userId)); if (bad) return bad;
      const [who] = await deckPeople(deck, user, String(b.userId));
      if (!who) return json({ error: "우리 과 사람만 발표자로 정할 수 있어요." }, 400);
      const host = { by: who.id, name: who.name, at: new Date() };
      await Deck.updateOne({ _id: deck._id }, { $set: { host } });
      if (who.id !== user.id) await notify([who.id], { type: "deck", title: `📽️ 발표자가 되었어요 — ${deck.title}`, body: "자료를 열고 ‘같이 보기’를 누르면 과원 화면도 같이 넘어가요.", link: `/decks/${deck._id}` });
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
