"use client";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import type { DeckItem } from "@/lib/deckShared";
import DeckViewer from "./DeckViewer";
import { remotePages } from "./file";

/** 링크로 여는 자료 */
export default function DeckPage({ deck, me, tick }: { deck: DeckItem; me: string; tick: number }) {
  const router = useRouter(), [ready, setReady] = useState(false);
  const pages = useMemo(() => (deck.kind === "pages" ? remotePages(deck.id, deck.pages) : undefined), [deck]);
  useEffect(() => { setReady(true); return () => pages?.close(); }, [pages]);
  if (!ready) return null;
  return <DeckViewer title={deck.title} onClose={() => router.push("/decks")} html={deck.kind === "html" ? `/api/decks/${deck.id}/html?v=2` : undefined} pages={pages} live={{ id: deck.id, me, tick, first: deck.live, host: deck.host, canManage: deck.canManage }} />;
}
