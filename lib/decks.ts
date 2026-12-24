import { del, get } from "@vercel/blob";
import { connectDB } from "./mongodb";
import { Deck } from "@/models/Deck";
import { User } from "@/models/User";
import { badId, json, requireActiveUser } from "./api";
import { blobEnabled } from "./assignmentPhotos";
import { notify } from "./notify";
import { isActive, inTeam, isDeptHead, type SessionUser } from "./permissions";
import type { DeckHost, DeckItem, DeckLive } from "./deckShared";

// 발표 자료 — 그 과 사람만 본다 (다른 과·부장단에게도 보이지 않음. 시스템 관리자는 전체)
export const LIVE_MS = 45_000;

export const canSeeDeck = (u: SessionUser, d: any) => isActive(u) && (u.role === "admin" || inTeam(u, String(d.teamId)));
/** 지우기·보관·알리기 — 올린 사람과 그 과 과장 */
export const canManageDeck = (u: SessionUser, d: any) =>
  canSeeDeck(u, d) && (u.role === "admin" || String(d.createdBy?._id ?? d.createdBy) === u.id || isDeptHead(u.role));

/** 볼 수 있는 자료 — 다 올라왔고 아직 지워질 때가 안 된 것 */
export const aliveDecks = () => ({ ready: true, $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] });

export function liveOf(d: any): DeckLive {
  const l = d.live;
  if (d.host?.by && String(d.host.by) !== String(l?.by)) return null; // 발표자를 새로 정하면 앞사람의 발표는 끝난다
  return l?.at && Date.now() - +new Date(l.at) < LIVE_MS ? { by: String(l.by), name: l.name ?? "", page: l.page ?? 0 } : null;
}

export const hostOf = (d: any): DeckHost => (d.host?.by ? { by: String(d.host.by), name: d.host.name ?? "", at: new Date(d.host.at).toISOString() } : null);

export function deckItem(d: any, u: SessionUser): DeckItem {
  return {
    id: String(d._id), title: d.title, kind: d.kind, pages: (d.pages ?? []).map((p: any) => ({ w: p.w, h: p.h, size: p.size })), parts: (d.parts ?? []).length,
    size: d.size ?? 0, cover: d.cover ?? "", by: d.createdBy?.name ?? "", mine: String(d.createdBy?._id ?? d.createdBy) === u.id, canManage: canManageDeck(u, d),
    teamId: String(d.teamId), createdAt: new Date(d.createdAt).toISOString(), expiresAt: d.expiresAt ? new Date(d.expiresAt).toISOString() : null, live: liveOf(d), host: hostOf(d),
  };
}

/** 로그인·권한을 확인하고 자료를 찾는다. 없거나 볼 수 없으면 error */
export async function openDeck(id: string, select = "", draft = false): Promise<{ user: SessionUser; deck: any; error: null } | { user: null; deck: null; error: Response }> {
  const no = (error: Response) => ({ user: null, deck: null, error });
  const bad = badId(id); if (bad) return no(bad);
  const { user, error } = await requireActiveUser();
  if (error) return no(error);
  await connectDB();
  const deck: any = await Deck.findOne({ _id: id, ...(draft ? { ready: false } : aliveDecks()) }).select(select).lean();
  if (!deck || !(draft ? String(deck.createdBy) === user.id : canSeeDeck(user, deck))) return no(json({ error: "자료가 없어요. 지워졌거나 다른 과 자료예요." }, 404));
  return { user, deck, error: null };
}

/** 저장소에서 한 덩어리 — 없으면 null */
export async function readPart(pathname: string) {
  const r = await get(pathname, { access: "private" }).catch(() => null);
  return r && r.statusCode === 200 ? r.stream : null;
}

/** 파일을 먼저 지우고 문서를 지운다 — 파일을 못 지우면 숨겨 두고 다음 정리 때 다시 */
export async function removeDeck(d: any) {
  const paths = (d.parts ?? []).map((p: any) => p.pathname).filter(Boolean);
  try {
    if (paths.length && !blobEnabled()) throw new Error("저장소 미연결");
    if (paths.length) await del(paths);
    await Deck.deleteOne({ _id: d._id });
    return true;
  } catch (e) {
    console.error("[decks] 파일 삭제 실패:", e);
    await Deck.updateOne({ _id: d._id }, { $set: { ready: false, expiresAt: new Date() } });
    return false;
  }
}

/** 기한이 지난 자료와 올리다 만 자료 정리 (30분 크론) */
export async function purgeDecks() {
  const list: any[] = await Deck.find({ expiresAt: { $ne: null, $lte: new Date() } }).select("parts").limit(50).lean();
  let n = 0;
  for (const d of list) if (await removeDeck(d)) n++;
  return n;
}

/** 발표자로 고를 수 있는 사람 — 그 과의 활동 중인 사람 (관리자가 고르면 본인도) */
export async function deckPeople(d: any, u: SessionUser, only?: string): Promise<{ id: string; name: string }[]> {
  const list: any[] = await User.find({ status: "active", $or: [{ teamId: d.teamId }, { _id: u.id }], ...(only ? { $and: [{ _id: only }] } : {}) }).select("name").sort({ name: 1 }).lean();
  return list.map((p) => ({ id: String(p._id), name: p.name }));
}

export async function notifyDeck(d: any, u: SessionUser) {
  const people: any[] = await User.find({ teamId: d.teamId, status: "active", _id: { $ne: u.id } }).select("_id").lean();
  await notify(people.map((p) => p._id), { type: "deck", title: `📽️ 발표 자료 — ${d.title}`, body: `${u.name ?? ""} 님이 올렸어요. 눌러서 바로 볼 수 있어요.`, link: `/decks/${d._id}` });
  return people.length;
}
