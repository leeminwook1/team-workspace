// SNS 관리 — 서버와 화면이 함께 쓰는 값
export const MAX_SHOTS = 20; // 인스타 게시물 한 개 최대 장수
export const MAX_CAPTION = 2200;
export const KEEP_IDLE = 7; // 올리지 않은 게시물의 사진 파일을 두는 날 (마지막으로 고친 날·올릴 날부터). 올린 것은 바로 지운다

export const RATIOS = [
  { id: "4:5", label: "세로 4:5", w: 1080, h: 1350 },
  { id: "1:1", label: "정사각형", w: 1080, h: 1080 },
  { id: "9:16", label: "스토리", w: 1080, h: 1920 },
] as const;
/** framed — 테두리가 있어 로고가 아래 여백에 들어가는 것 */
export const TEMPLATES = [
  { id: "clean", label: "깔끔", hint: "사진 가득 + 로고", framed: false },
  { id: "info", label: "장소·날짜", hint: "아래에 글 한 줄", framed: false },
  { id: "white", label: "흰 테두리", hint: "전시 액자처럼", framed: true },
  { id: "black", label: "검은 테두리", hint: "야경·인물에", framed: true },
  { id: "film", label: "필름", hint: "필름 구멍과 주황 글씨", framed: true },
  { id: "polaroid", label: "폴라로이드", hint: "아래에 손글씨", framed: true },
  { id: "magazine", label: "잡지", hint: "얇은 선과 큰 제목", framed: false },
] as const;
export const PLACES = [
  { id: "tl", label: "왼쪽 위" }, { id: "tr", label: "오른쪽 위" }, { id: "bl", label: "왼쪽 아래" }, { id: "bc", label: "가운데 아래" }, { id: "br", label: "오른쪽 아래" },
] as const;
export const TONES = [{ id: "auto", label: "알아서" }, { id: "white", label: "흰색" }, { id: "black", label: "검정" }, { id: "color", label: "원래 색" }] as const;
export const SIZES = [{ id: "s", label: "작게" }, { id: "m", label: "보통" }, { id: "l", label: "크게" }] as const;

export type Look = {
  ratio: (typeof RATIOS)[number]["id"]; template: (typeof TEMPLATES)[number]["id"]; place: (typeof PLACES)[number]["id"];
  tone: (typeof TONES)[number]["id"]; size: (typeof SIZES)[number]["id"];
  cover: boolean; // 첫 장을 제목 있는 표지로
  info: string; // 장소·날짜
};
const DEFAULT: Look = { ratio: "4:5", template: "clean", place: "br", tone: "auto", size: "m", cover: false, info: "" };
const one = <T extends string>(list: readonly { id: T }[], v: unknown, d: T) => list.find((x) => x.id === v)?.id ?? d;
export function cleanLook(v: any, base: Look = DEFAULT): Look {
  return {
    ratio: one(RATIOS, v?.ratio, base.ratio), template: one(TEMPLATES, v?.template, base.template), place: one(PLACES, v?.place, base.place),
    tone: one(TONES, v?.tone, base.tone), size: one(SIZES, v?.size, base.size),
    cover: typeof v?.cover === "boolean" ? v.cover : base.cover, info: typeof v?.info === "string" ? v.info.slice(0, 60) : base.info,
  };
}

/** mode — auto면 가로 사진은 여백을 두고 나머지는 채운다. x·y(0~1)는 채울 때 보일 자리 */
export type Shot = { pathname: string; src: string; mode: "auto" | "fill" | "fit"; x: number; y: number; zoom: number };
export type SnsStatus = "draft" | "ready" | "posted";
export type SnsCard = { id: string; title: string; cover: string; status: SnsStatus; asked: boolean; count: number; by: string; updatedAt: string; postedAt: string | null; postedBy: string; planOn: string; owner: string; link: string };
export type SnsDetail = SnsCard & {
  teamId: string; look: Look; photos: Shot[]; caption: string; rev: number; logo: string; purged: boolean;
  consent: { name: string; at: string } | null; approved: { name: string; at: string } | null; canApprove: boolean; canDelete: boolean; ownerId: string;
};
export type Person = { id: string; name: string };
export type Brand = { teamId: string; teamName: string; logo: string; look: Look; tags: string; canEdit: boolean };
/** 과제에서 고를 사진 묶음 — used: 이미 다른 게시물에 쓴 사진 */
export type Idea = { id: string; title: string; place: string; date: string; photos: { pathname: string; who: string; best: boolean; used: boolean }[] };

export const snsPhoto = (pathname: string, thumb = false) => `/api/sns/photo?p=${encodeURIComponent(pathname)}${thumb ? "&s=thumb" : ""}`;
export const instaLink = (v: unknown) => { try { const u = new URL(String(v).trim()); return u.protocol === "https:" && /^(www\.)?instagram\.com$/.test(u.hostname) && u.pathname.length > 1 ? `https://www.instagram.com${u.pathname}`.slice(0, 300) : null; } catch { return null; } };

// ── 날짜 (한국 시각 YYYY-MM-DD)
export const kstDay = (d: string | number | Date = Date.now()) => new Date(+new Date(d) + 9 * 3600_000).toISOString().slice(0, 10);
export const isDay = (v: unknown): v is string => typeof v === "string" && /^20\d\d-\d\d-\d\d$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
export const dayGap = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
/** "12월 24일" — 올해가 아니면 연도까지 */
export const dayName = (day: string) => { const [y, m, d] = day.split("-").map(Number); return `${y === Number(kstDay().slice(0, 4)) ? "" : `${y}년 `}${m}월 ${d}일`; };

/** 해시태그 정리 — 띄어쓰기로 나누고 겹치는 것은 뺀다 */
export const tagList = (s: string) => Array.from(new Set(s.split(/[\s,#]+/).map((t) => t.replace(new RegExp("[^\\p{L}\\p{N}_]", "gu"), "")).filter(Boolean))).map((t) => `#${t}`);

/** 글 추천 — 문장 틀. n을 바꾸면 다른 글이 나온다 */
export function captionIdea(o: { title: string; info: string; tags: string; team: string }, n: number): string {
  // 날짜처럼 생긴 조각은 날짜, 나머지는 장소 — 하나만 적어도 맞게
  const parts = o.info.split("·").map((s) => s.trim()).filter(Boolean), isDay = (s: string) => /\d\s*[년월일]|\d+\s*[./-]\s*\d+/.test(s);
  const day = parts.filter(isDay).join(" "), place = parts.filter((s) => !isDay(s)).join(" ");
  const at = place || o.title;
  const text = [
    `${o.title}\n\n${[place && `📍 ${place}`, day && `🗓 ${day}`].filter(Boolean).join("\n")}`,
    `${at}에서 담아 온 순간들.\n천천히 넘겨 보세요 →`,
    `오늘의 기록, ${o.title}\n\n가장 마음에 드는 사진은 몇 번째인가요?\n댓글로 알려 주세요 💬`,
    `${o.team}의 시선으로 본 ${at}.\n${day ? `${day}, ` : ""}그날의 빛을 그대로 옮겨 왔어요.`,
  ];
  const tags = tagList(`${o.tags} ${place.replace(/\s+/g, "")}`).slice(0, 5).join(" ");
  return [text[n % text.length].trim(), tags].filter(Boolean).join("\n\n");
}
