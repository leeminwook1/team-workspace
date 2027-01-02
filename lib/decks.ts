import { del, get } from "@vercel/blob";
import { connectDB } from "./mongodb";
import { Deck } from "@/models/Deck";
import { Task } from "@/models/Task";
import { Category } from "@/models/Category";
import { User } from "@/models/User";
import { badId, json, requireActiveUser } from "./api";
import { blobEnabled } from "./assignmentPhotos";
import { notify } from "./notify";
import { isActive, inTeam, isDeptHead, type SessionUser } from "./permissions";
import { boardTeamId, getDepts, isOrgUser } from "./dept";
import { isMeetingLike } from "./meeting";
import { KEEP_DAYS, type DeckHost, type DeckScope, type DeckItem, type DeckLive, type DeckPoint, type DeckTask } from "./deckShared";

// 발표 자료 — 그 과 사람만 본다 (다른 과·부장단에게도 보이지 않음. 시스템 관리자는 전체)
// 부장단·과장은 과장단이 같이 보는 자료로 고를 수 있다 (scope) — 이때는 올린 과의 과원에게도 보이지 않는다
export const LIVE_MS = 45_000;

const scopeOf = (d: any): DeckScope => (d.scope === "heads" || d.scope === "leads" ? d.scope : "team");
/** 과장단 자료를 보는 직급 */
const scopeRoles = (s: DeckScope) => (s === "team" ? [] : ["manager", "deputy", "secretary", "leader", ...(s === "leads" ? ["vice_leader"] : [])]);
const ownerOf = (d: any) => String(d.createdBy?._id ?? d.createdBy);
/** 과장단 자료로 올리거나 바꿀 수 있는 자료의 과 — 부장단·관리자는 부장단, 과장은 자기 과. 그 밖엔 null */
export const shareTeamOf = async (u: SessionUser) => (isOrgUser(u) ? await boardTeamId() : isDeptHead(u.role) && u.teamId ? String(u.teamId) : null);
export const canSeeDeck = (u: SessionUser, d: any) => isActive(u) && (u.role === "admin" || ownerOf(d) === u.id || (scopeOf(d) === "team" ? inTeam(u, String(d.teamId)) : scopeRoles(scopeOf(d)).includes(u.role)));
/** 목록 조회 조건 — canSeeDeck과 같은 범위 */
export function seeQuery(u: SessionUser) {
  if (u.role === "admin") return {};
  const scopes = (["heads", "leads"] as const).filter((s) => scopeRoles(s).includes(u.role));
  return { $and: [{ $or: [{ createdBy: u.id }, ...(u.teamId ? [{ teamId: u.teamId, scope: { $nin: ["heads", "leads"] } }] : []), { scope: { $in: scopes } }] }] };
}
/** 이 자료를 같이 보는 사람들 (활동 중, 시험용 과 제외) */
export async function viewersQuery(d: any) {
  const s = scopeOf(d);
  if (s === "team") return { status: "active", teamId: d.teamId };
  const tests = (await getDepts()).filter((x) => x.isTest).map((x) => x.id);
  return { status: "active", $or: [{ _id: d.createdBy?._id ?? d.createdBy }, { role: { $in: scopeRoles(s) }, teamId: { $nin: tests } }] };
}
/** 지우기·보관·알리기 — 올린 사람과 그 과 과장 (과장단 자료는 부장단도) */
export const canManageDeck = (u: SessionUser, d: any) =>
  canSeeDeck(u, d) && (u.role === "admin" || ownerOf(d) === u.id || (isDeptHead(u.role) && inTeam(u, String(d.teamId))) || (scopeOf(d) !== "team" && isOrgUser(u)));

/** 볼 수 있는 자료 — 다 올라왔고 아직 지워질 때가 안 된 것 */
export const aliveDecks = () => ({ ready: true, $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }] });

export function liveOf(d: any): DeckLive {
  const l = d.live;
  if (d.host?.by && String(d.host.by) !== String(l?.by)) return null; // 발표자를 새로 정하면 앞사람의 발표는 끝난다
  return l?.at && Date.now() - +new Date(l.at) < LIVE_MS ? { by: String(l.by), name: l.name ?? "", page: l.page ?? 0 } : null;
}

/** 가리키는 곳 — 발표자 소식(5초마다)이 끊기면 점도 지운다 */
export const pointOf = (d: any): DeckPoint => (liveOf(d) && d.live.point?.length === 2 && Date.now() - +new Date(d.live.at) < 12_000 ? [d.live.point[0], d.live.point[1]] : null);

export const hostOf = (d: any): DeckHost => (d.host?.by ? { by: String(d.host.by), name: d.host.name ?? "", at: new Date(d.host.at).toISOString() } : null);

export function deckItem(d: any, u: SessionUser): DeckItem {
  return {
    scope: scopeOf(d), id: String(d._id), title: d.title, kind: d.kind, pages: (d.pages ?? []).map((p: any) => ({ w: p.w, h: p.h, size: p.size })), parts: (d.parts ?? []).length,
    size: d.size ?? 0, cover: d.cover ?? "", by: d.createdBy?.name ?? "", mine: String(d.createdBy?._id ?? d.createdBy) === u.id, canManage: canManageDeck(u, d),
    teamId: String(d.teamId), createdAt: new Date(d.createdAt).toISOString(), expiresAt: d.expiresAt ? new Date(d.expiresAt).toISOString() : null, live: liveOf(d), host: hostOf(d), task: taskOf(d),
  };
}

// ── 모임 일정에 붙이기 — 자료가 일정을 가리킨다(taskId). 일정 쪽에는 아무것도 적지 않으므로 다른 과·부장단에게 자료가 보이지 않는다
const DAY = 86_400_000;
// 과장단 자료는 다른 과(부장단)의 과장단 모임에도 붙일 수 있다
const linkable = (t: any, teamId: unknown, shared = false) => !!t && t.certainty !== "proposed" && ((t.teamIds ?? []).some((x: any) => String(x) === String(teamId)) || (shared && !!t.audience));
export const TASK_FIELDS = "title startDate endDate allDay certainty teamIds audience";
/** 붙인 일정 (populate한 taskId) — 지워졌거나 제안으로 바뀐 일정은 보이지 않는다 */
const taskOf = (d: any): DeckTask | null => (d.taskId?.title && linkable(d.taskId, d.teamId, scopeOf(d) !== "team") ? { id: String(d.taskId._id), title: d.taskId.title, start: new Date(d.taskId.startDate).toISOString(), allDay: !!d.taskId.allDay } : null);
/** 이 과 자료를 붙일 수 있는 일정인가 — 과장단 모임은 과장단 자료만, 부장단이거나 그 모임에 들어 있는 사람만 */
export async function linkableTask(id: unknown, teamId: unknown, u: SessionUser, scope: DeckScope) {
  if (!/^[0-9a-f]{24}$/i.test(String(id))) return null;
  const t: any = await Task.findById(String(id)).select(`${TASK_FIELDS} rsvp.targets`).lean();
  const asked = isOrgUser(u) || (t?.rsvp?.targets ?? []).some((x: any) => String(x) === u.id);
  return linkable(t, teamId, scope !== "team" && asked) && +new Date(t.startDate) < Date.now() + 90 * DAY ? t : null;
}
/** 고를 일정 — 오늘부터 30일 안의 회의·모임 */
export async function linkableTasks(teamId: string, u: SessionUser, scope: DeckScope, also = ""): Promise<DeckTask[]> {
  const cats: any[] = await Category.find({ name: /회의|모임/ }).select("name").lean();
  const list: any[] = await Task.find({ ...(scope === "team" ? { teamIds: teamId } : { $and: [{ $or: [{ teamIds: teamId }, { audience: { $in: ["heads", "leads"] }, ...(isOrgUser(u) ? {} : { "rsvp.targets": u.id }) }] }] }), certainty: { $ne: "proposed" }, endDate: { $gte: new Date(Date.now() - DAY) }, startDate: { $lte: new Date(Date.now() + 30 * DAY) }, $or: [{ categoryId: { $in: cats.filter((c) => isMeetingLike(c.name)).map((c) => c._id) } }, { "rsvp.kind": "meeting" }] }).select(TASK_FIELDS).sort({ startDate: 1 }).limit(40).lean();
  if (also && !list.some((t) => String(t._id) === also)) { const t = await linkableTask(also, teamId, u, scope); if (t) list.unshift(t); }
  return list.map((t) => taskOf({ taskId: t, teamId, scope })!);
}
const taskKeep = async (taskId: unknown) => { const t: any = taskId ? await Task.findById(taskId).select("endDate").lean() : null; return t ? +new Date(t.endDate) + KEEP_DAYS * DAY : 0; };
/** 볼 사람을 바꾼다 — 못 보게 된 발표자는 풀고, 붙일 수 없게 된 일정에서는 뗀다 */
export async function setScope(d: any, scope: DeckScope, u: SessionUser) {
  const who = await viewersQuery({ ...d, scope }), sees = async (id: unknown) => !!id && !!(await User.exists({ $and: [{ _id: id }, who] }));
  const set: any = { scope };
  if (d.host?.by && !(await sees(d.host.by))) set.host = null;
  if (d.live?.by && !(await sees(d.live.by))) set.live = null;
  if (d.taskId && !(await linkableTask(d.taskId, d.teamId, u, scope))) { set.taskId = null; if (d.expiresAt) set.expiresAt = await keepUntil(); }
  return set;
}
/** 언제 지울지 — 지금부터 7일, 모임 일정에 붙였으면 모임이 끝나고 7일 가운데 늦은 쪽 */
export const keepUntil = async (taskId?: unknown) => new Date(Math.max(Date.now() + KEEP_DAYS * DAY, await taskKeep(taskId)));

/** 로그인·권한을 확인하고 자료를 찾는다. 없거나 볼 수 없으면 error */
export async function openDeck(id: string, select = "", draft = false): Promise<{ user: SessionUser; deck: any; error: null } | { user: null; deck: null; error: Response }> {
  const no = (error: Response) => ({ user: null, deck: null, error });
  const bad = badId(id); if (bad) return no(bad);
  const { user, error } = await requireActiveUser();
  if (error) return no(error);
  await connectDB();
  const deck: any = await Deck.findOne({ _id: id, ...(draft ? { ready: false } : aliveDecks()) }).select(select && !select.startsWith("-") ? `${select} scope createdBy` : select).lean();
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
  // 붙인 모임이 미뤄졌으면 기한도 늘린다 — 일정은 여러 곳(달력·텔레그램)에서 바뀌므로 지우기 하루 전에 다시 본다
  for (const d of (await Deck.find({ ready: true, taskId: { $ne: null }, expiresAt: { $ne: null, $lte: new Date(Date.now() + DAY) } }).select("taskId expiresAt").limit(50).lean()) as any[]) {
    const until = await taskKeep(d.taskId);
    if (until > +new Date(d.expiresAt)) await Deck.updateOne({ _id: d._id }, { $set: { expiresAt: new Date(until) } });
  }
  const list: any[] = await Deck.find({ expiresAt: { $ne: null, $lte: new Date() } }).select("parts").limit(50).lean();
  let n = 0;
  for (const d of list) if (await removeDeck(d)) n++;
  return n;
}

/** 발표자로 고를 수 있는 사람 — 같이 보는 사람 (관리자가 고르면 본인도). 과장단 자료면 과 이름도 */
export async function deckPeople(d: any, u: SessionUser, only?: string): Promise<{ id: string; name: string; team?: string }[]> {
  const list: any[] = await User.find({ status: "active", $or: [await viewersQuery(d), { _id: u.id }], ...(only ? { $and: [{ _id: only }] } : {}) }).select("name teamId").sort({ name: 1 }).lean();
  const depts = scopeOf(d) === "team" ? [] : await getDepts();
  return list.map((p) => ({ id: String(p._id), name: p.name, team: depts.find((x) => x.id === String(p.teamId))?.name }));
}

export async function notifyDeck(d: any, u: SessionUser) {
  const people: any[] = await User.find({ ...(await viewersQuery(d)), _id: { $ne: u.id } }).select("_id").lean();
  await notify(people.map((p) => p._id), { type: "deck", title: `📽️ 발표 자료 — ${d.title}`, body: `${u.name ?? ""} 님이 올렸어요. 눌러서 바로 볼 수 있어요.`, link: `/decks/${d._id}` });
  return people.length;
}
