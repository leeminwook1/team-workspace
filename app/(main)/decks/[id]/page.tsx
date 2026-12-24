import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import type { SessionUser } from "@/lib/permissions";
import { connectDB } from "@/lib/mongodb";
import { Deck } from "@/models/Deck";
import { User } from "@/models/User";
import { livePace } from "@/lib/deckShared";
import { aliveDecks, canSeeDeck, deckItem } from "@/lib/decks";
import DeckPage from "@/components/decks/DeckPage";

export const dynamic = "force-dynamic";

export default async function DeckView({ params }: { params: { id: string } }) {
  const user = (await getServerSession(authOptions))?.user as SessionUser | undefined;
  if (!user) redirect("/login");
  await connectDB();
  const d: any = /^[0-9a-f]{24}$/i.test(params.id) ? await Deck.findOne({ _id: params.id, ...aliveDecks() }).select("-cover").populate("createdBy", "name").lean() : null;
  if (!d || !canSeeDeck(user, d)) return (
    <div className="card" style={{ padding: 28, maxWidth: 480 }}>
      <h1 className="page-title">볼 수 없는 자료예요</h1>
      <p style={{ color: "var(--ink-soft)" }}>지워졌거나 다른 과 자료예요. 발표 자료는 올린 지 7일이 지나면 저절로 지워져요.</p>
      <Link href="/decks" className="btn btn-primary">발표 자료 목록</Link>
    </div>
  );
  const people = await User.countDocuments({ teamId: d.teamId, status: "active" });
  return <DeckPage deck={deckItem(d, user)} me={user.id} tick={livePace(people)} />;
}
