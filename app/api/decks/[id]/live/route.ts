import { Deck } from "@/models/Deck";
import { json } from "@/lib/api";
import { hostOf, LIVE_MS, liveOf, openDeck, pointOf } from "@/lib/decks";
import { MAX_HTML, STEP } from "@/lib/deckShared";

export const dynamic = "force-dynamic";
type P = { params: { id: string } };

// GET — 지금 누가 몇 쪽을 보여주는지, 발표자를 정해 두었는지 (보는 사람이 0.7~1.5초마다, lib/deckShared.ts livePace)
export async function GET(_req: Request, { params }: P) {
  const { deck, error } = await openDeck(params.id, "teamId live host");
  if (error) return error;
  return json({ live: liveOf(deck), host: hostOf(deck), point: pointOf(deck) });
}

// POST { page, point?, take? } | { stop: true } — 발표자. 다른 사람이 발표 중이면 409, take면 넘겨받는다.
// 발표자를 정해 두었으면 그 사람만 할 수 있다 (take도 409)
// 쪽을 넘길 때마다 부르므로 변경 신호(touchChanged)는 내지 않는다
export async function POST(req: Request, { params }: P) {
  const { user, deck, error } = await openDeck(params.id, "teamId kind pages live host");
  if (error) return error;
  const b = await req.json().catch(() => null);
  if (b?.stop) {
    await Deck.updateOne({ _id: deck._id, "live.by": user.id }, { $set: { live: null } });
    return json({ live: null });
  }
  const busy = (d: any) => {
    const live = liveOf(d), host = hostOf(d);
    return json({ error: host && host.by !== user.id ? `발표자는 ${host.name} 님으로 정해져 있어요.` : `${live?.name ?? "다른"} 님이 발표 중이에요.`, live, host }, 409);
  };
  const now = liveOf(deck), host = hostOf(deck);
  if (host ? host.by !== user.id : now && now.by !== user.id && !b?.take) return busy(deck);
  const last = deck.kind === "pages" ? deck.pages.length - 1 : MAX_HTML * STEP - 1;
  const page = Math.min(last, Math.max(0, Math.trunc(Number(b?.page)) || 0));
  const p = b?.point, point = deck.kind === "pages" && Array.isArray(p) && p.length === 2 && p.every((n: unknown) => typeof n === "number" && n >= 0 && n <= 1) ? p : null; // 가리키는 곳
  const live = { by: user.id, name: user.name ?? "", page, at: new Date(), ...(point ? { point } : {}) };
  // 읽은 뒤에 발표자가 바뀌었으면 덮어쓰지 않는다 — 앞사람의 늦은 신호가 새 발표자를 밀어내지 않게
  const free = host ? { "host.by": user.id } : { host: null, ...(b?.take ? {} : { $or: [{ live: null }, { "live.by": user.id }, { "live.at": { $lte: new Date(Date.now() - LIVE_MS) } }] }) };
  const r = await Deck.updateOne({ _id: deck._id, ...free }, { $set: { live } });
  if (!r.matchedCount) return busy((await Deck.findById(deck._id).select("live host").lean()) ?? {});
  return json({ live: { by: user.id, name: live.name, page }, host });
}
