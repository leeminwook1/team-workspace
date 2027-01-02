import DeckBoard from "@/components/decks/DeckBoard";

export const dynamic = "force-dynamic";

// 발표 자료 — 모임 때 PDF·HTML을 같이 보기 (자기 과 것, 과장단이 같이 보는 것)
export default function DecksPage({ searchParams }: { searchParams: { task?: string; share?: string } }) {
  return <DeckBoard task={searchParams.task ?? ""} share={searchParams.share === "heads" || searchParams.share === "leads" ? searchParams.share : "team"} />;
}
