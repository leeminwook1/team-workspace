import { FRAME } from "./deckFrame";

// 발표 자료 — 화면·서버가 함께 쓰는 값

export const PART = 2 * 1024 * 1024; // 한 번에 올리고 받는 크기 (저장소 요청 횟수를 아끼려고 쪽마다가 아니라 묶어서)
export const MAX_PAGES = 100;
export const MAX_DECK = 40 * 1024 * 1024;
export const MAX_TEAM = 200 * 1024 * 1024; // 과마다 — 저장소 전체 1GB를 과제 사진과 나눠 쓴다
export const KEEP_DAYS = 7;

export type DeckPage = { w: number; h: number; size: number };
/** 같이 보기의 page — PDF는 쪽 번호, HTML은 장 번호 × STEP + 그 장 안에서 펼친 단계 */
export const STEP = 1000, MAX_HTML = 500;
export type DeckLive = { by: string; name: string; page: number } | null;
/** 같이 보기에서 보는 사람이 쪽을 확인하는 간격(ms) — 과 인원이 많을수록 천천히. 어느 과든 1시간 요청이 30명·1.5초(약 7만 번)를 크게 넘지 않게 (무료 한도 한 달 100만 번) */
export const livePace = (people: number) => (people <= 10 ? 700 : people <= 20 ? 1000 : 1500);
/** 발표자가 가리키는 곳 — 쪽 그림 안의 0~1 자리 */
export type DeckPoint = [number, number] | null;
/** 정해 둔 발표자 — 있으면 이 사람만 같이 보기를 할 수 있다 */
export type DeckHost = { by: string; name: string; at: string } | null;
/** 붙인 모임 일정 */
export type DeckTask = { id: string; title: string; start: string; allDay: boolean };
/** 볼 사람 — 그 과만 / 부장단+각 과 과장 / 부과장까지 (뒤의 둘은 부장단·과장이 고른다) */
export type DeckScope = "team" | "heads" | "leads";
export const SCOPE_LABEL: Record<DeckScope, string> = { team: "우리 과만", heads: "부장단·과장", leads: "부장단·과장·부과장" };
export type DeckItem = {
  scope: DeckScope;
  id: string; title: string; kind: "pages" | "html"; pages: DeckPage[]; parts: number; size: number; cover: string;
  by: string; mine: boolean; canManage: boolean; teamId: string; createdAt: string; expiresAt: string | null; live: DeckLive; host: DeckHost;
  task: DeckTask | null;
};

const CDN = "https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://fonts.googleapis.com https://fonts.gstatic.com";
/** 올린 HTML 안의 코드가 할 수 있는 일 — 그림·글꼴·스크립트는 받되, 허브로 요청을 보내거나 양식을 내지 못한다 */
export const HTML_RULES = `default-src https: data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src data: blob: ${CDN}; form-action 'none'; base-uri 'none'`;

// 격리된 창에서는 localStorage를 만지기만 해도 멈춘다 — 저장되지 않는 가짜를 넣어 준다
const SHIM = `<script>(function(){function S(){var m={};return{getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null},setItem:function(k,v){m[String(k)]=String(v)},removeItem:function(k){delete m[String(k)]},clear:function(){m={}},key:function(i){return Object.keys(m)[i]||null},get length(){return Object.keys(m).length}}}["localStorage","sessionStorage"].forEach(function(n){try{Object.defineProperty(window,n,{value:S(),configurable:true})}catch(e){}})})()</script>`;
/** HTML 맨 앞(문서 종류 바로 뒤)에 끼워 넣는다 — 문서 종류보다 앞이면 옛날 방식으로 그려진다 */
export function withShim(html: string, meta = "") {
  const at = html.match(/^\uFEFF?\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i)?.[0].length ?? 0;
  return html.slice(0, at) + meta + SHIM + `<script>${FRAME}</script>` + html.slice(at);
}
export const htmlMeta = `<meta http-equiv="Content-Security-Policy" content="${HTML_RULES}">`;

export const taskDay = (t: DeckTask) => new Date(t.start).toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "short", timeZone: t.allDay ? "UTC" : "Asia/Seoul" });

/** 며칠 뒤 지워지는지 */
export function leftText(expiresAt: string | null, now = Date.now()) {
  if (!expiresAt) return "보관 중";
  const h = (Date.parse(expiresAt) - now) / 3600_000;
  return h <= 24 ? "하루 안에 지워져요" : `${Math.ceil(h / 24)}일 뒤 지워져요`;
}
