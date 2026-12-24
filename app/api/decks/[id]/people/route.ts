import { json } from "@/lib/api";
import { canManageDeck, deckPeople, openDeck } from "@/lib/decks";

export const dynamic = "force-dynamic";

// GET — 발표자로 고를 수 있는 사람 (올린 사람·과장만)
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const { user, deck, error } = await openDeck(params.id, "teamId createdBy");
  if (error) return error;
  if (!canManageDeck(user, deck)) return json({ error: "올린 사람과 과장만 정할 수 있어요." }, 403);
  return json({ people: await deckPeople(deck, user) });
}
