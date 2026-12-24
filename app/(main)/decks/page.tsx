import DeckBoard from "@/components/decks/DeckBoard";

export const dynamic = "force-dynamic";

// 발표 자료 — 모임 때 PDF·HTML을 같이 보기 (자기 과 것만)
export default function DecksPage({ searchParams }: { searchParams: { task?: string } }) {
  return <DeckBoard task={searchParams.task ?? ""} />;
}
