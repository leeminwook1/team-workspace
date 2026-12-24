import { openDeck, readPart } from "@/lib/decks";
import { json } from "@/lib/api";
import { withShim } from "@/lib/deckShared";

export const dynamic = "force-dynamic";

// GET — 올린 HTML. 안의 코드가 로그인 정보에 닿지 못하게 격리(sandbox)해서 내보낸다.
// 격리 규칙(Content-Security-Policy)은 next.config.mjs에 있다 — 이 주소를 직접 열어도 똑같이 걸린다.
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const { deck, error } = await openDeck(params.id, "teamId kind parts");
  if (error) return error;
  if (deck.kind !== "html") return json({ error: "HTML 자료가 아니에요." }, 404);
  const bufs = await Promise.all(deck.parts.map(async (p: any) => { const s = await readPart(p.pathname); return s && Buffer.from(await new Response(s).arrayBuffer()); }));
  if (bufs.some((b) => !b)) return json({ error: "파일을 찾을 수 없어요." }, 404);
  const bytes = new TextEncoder().encode(withShim(Buffer.concat(bufs as Buffer[]).toString("utf8")));
  // 크면 한 번에 못 보낸다(4.5MB) — 나눠서 흘려보낸다
  let at = 0;
  const body = new ReadableStream({ pull(c) { if (at >= bytes.length) return c.close(); c.enqueue(bytes.subarray(at, (at += 256 * 1024))); } });
  return new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, max-age=3600" } });
}
