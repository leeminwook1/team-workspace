import { Deck } from "@/models/Deck";
import { json } from "@/lib/api";
import { liveOf, openDeck } from "@/lib/decks";

export const dynamic = "force-dynamic";
type P = { params: { id: string } };

// GET — 지금 누가 몇 쪽을 보여주는지 (보는 사람이 1.5초마다)
export async function GET(_req: Request, { params }: P) {
  const { deck, error } = await openDeck(params.id, "teamId live");
  if (error) return error;
  return json({ live: liveOf(deck) });
}

// POST { page, take? } | { stop: true } — 발표자. 다른 사람이 발표 중이면 409, take면 넘겨받는다
// 쪽을 넘길 때마다 부르므로 변경 신호(touchChanged)는 내지 않는다
export async function POST(req: Request, { params }: P) {
  const { user, deck, error } = await openDeck(params.id, "teamId kind pages live");
  if (error) return error;
  const b = await req.json().catch(() => null);
  if (b?.stop) {
    await Deck.updateOne({ _id: deck._id, "live.by": user.id }, { $set: { live: null } });
    return json({ live: null });
  }
  if (deck.kind !== "pages") return json({ error: "HTML 자료는 같이 넘길 수 없어요." }, 400);
  const now = liveOf(deck);
  if (now && now.by !== user.id && !b?.take) return json({ error: `${now.name} 님이 발표 중이에요.`, live: now }, 409);
  const page = Math.min(deck.pages.length - 1, Math.max(0, Math.trunc(Number(b?.page)) || 0));
  const live = { by: user.id, name: user.name ?? "", page, at: new Date() };
  await Deck.updateOne({ _id: deck._id }, { $set: { live } });
  return json({ live: { by: user.id, name: live.name, page } });
}
