import crypto from "crypto";
import { del, put } from "@vercel/blob";
import { Deck } from "@/models/Deck";
import { json, limitWrites } from "@/lib/api";
import { openDeck, readPart } from "@/lib/decks";

export const dynamic = "force-dynamic";
type P = { params: { id: string } };
const no = (req: Request, d: any) => { const i = Number(new URL(req.url).searchParams.get("i")); return Number.isInteger(i) && i >= 0 && i < d.parts.length ? i : -1; };

// GET ?i= — 쪽 그림을 이어 붙인 덩어리. 화면에서 쪽 크기대로 잘라 쓴다 (그대로 열리지 않게 내려받기 형식으로만)
export async function GET(req: Request, { params }: P) {
  const { deck, error } = await openDeck(params.id, "teamId parts");
  if (error) return error;
  const body = await readPart(deck.parts[no(req, deck)]?.pathname ?? "");
  if (!body) return json({ error: "파일을 찾을 수 없어요." }, 404);
  return new Response(body, { headers: { "Content-Type": "application/octet-stream", "Content-Disposition": "attachment", "Cache-Control": "private, max-age=86400" } });
}

// PUT ?i= — 한 덩어리 올리기 (올리는 중인 본인만)
export async function PUT(req: Request, { params }: P) {
  const { user, deck, error } = await openDeck(params.id, "createdBy parts", true);
  if (error) return error;
  const limited = await limitWrites(`deck-part:${user.id}`, 200, 10 * 60_000);
  if (limited) return limited;
  const i = no(req, deck);
  if (i < 0) return json({ error: "잘못된 요청입니다." }, 400);
  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length !== deck.parts[i].size) return json({ error: "올리는 중에 끊겼어요. 다시 해 주세요." }, 400);
  const pathname = `decks/${deck._id}/${i}-${crypto.randomBytes(8).toString("hex")}`;
  await put(pathname, buf, { access: "private", contentType: "application/octet-stream", addRandomSuffix: false });
  const r = await Deck.updateOne({ _id: deck._id, ready: false }, { $set: { [`parts.${i}.pathname`]: pathname } });
  const old = r.matchedCount ? deck.parts[i].pathname : pathname; // 다시 올린 것이면 예전 것을, 그 사이 지워졌으면 방금 것을 치운다
  if (old) await del(old).catch(() => {});
  return r.matchedCount ? json({ ok: true }) : json({ error: "자료가 지워졌어요." }, 404);
}
