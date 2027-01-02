import type { IconName } from "@/components/icons";
import { VIDEO_EDITOR } from "./videoEditor";
import { PHOTO_EDITOR } from "./photoEditor";

// 메뉴 — 비슷한 화면끼리 묶어서 보여주고, 사람마다 설정에서 메뉴를 숨길 수 있다 (User.hiddenNav).
// 새 메뉴를 만들면 여기 NAV_DEFS에만 넣으면 사이드바·모바일 더보기·설정의 '메뉴 표시'에 함께 나온다.
// 숨김은 "숨긴 메뉴" 목록으로 저장하므로, 나중에 추가하는 메뉴는 기본으로 보인다.

export type NavGroup = "main" | "schedule" | "shoot" | "work" | "people" | "news" | "admin" | "foot";
export const NAV_GROUP_LABEL: Record<NavGroup, string> = {
  main: "",
  schedule: "일정",
  shoot: "촬영",
  work: "업무",
  people: "사람",
  news: "소식",
  admin: "관리",
  foot: "기타",
};
export const NAV_GROUP_ORDER: NavGroup[] = ["main", "schedule", "shoot", "work", "people", "news", "admin", "foot"];

export type NavDef = {
  href: string;
  label: string;
  icon: IconName;
  group: NavGroup;
  desc: string; // 설정 화면 설명
  fixed?: boolean; // 숨길 수 없는 메뉴
  external?: string; // 바깥 사이트 — 새 창으로 연다 (href는 메뉴 이름표로만 쓰고, 직접 들어오면 그 주소로 보낸다)
};

export const NAV_DEFS: NavDef[] = [
  { href: "/home", label: "홈", icon: "home", group: "main", desc: "오늘 일정·알림 요약", fixed: true },
  { href: "/calendar", label: "달력", icon: "calendar", group: "schedule", desc: "과 일정 달력" },
  { href: "/team", label: "과원 일정", icon: "users", group: "schedule", desc: "과원 일정 겹쳐보기 (과장 이상)" },
  { href: "/personal", label: "내 캘린더", icon: "userLine", group: "schedule", desc: "나만 보는 개인 일정 · 내 담당 업무도 함께 (과 달력은 달력)" },
  { href: "/polls", label: "모임 날짜", icon: "dateCheck", group: "schedule", desc: "후보 날짜 중 다 되는 날 정하기" },
  { href: "/events", label: "프로젝트", icon: "board", group: "schedule", desc: "프로젝트 준비·포지션" },
  { href: "/resources", label: "자원 예약", icon: "resources", group: "schedule", desc: "장비 예약·반납 (장비 등록은 관리자 → 장비 관리)" },
  { href: "/pipeline", label: "촬영 진행", icon: "check", group: "shoot", desc: "촬영 → … → 보고 (과마다 단계 설정, 공동 촬영은 과별로)" },
  { href: "/shoots", label: "촬영 목록", icon: "camera", group: "shoot", desc: "지금까지 한 촬영 찾아보기" },
  { href: "/assignments", label: "과제", icon: "image", group: "shoot", desc: "레퍼런스 촬영 과제·베스트 컷" },
  { href: "/editor", label: "사진 편집", icon: "pencil", group: "shoot", desc: "PixelForge — 브라우저에서 사진 셀렉·보정 (새 창)", external: PHOTO_EDITOR },
  { href: "/video", label: "영상 편집", icon: "film", group: "shoot", desc: "편집대 — 브라우저에서 짧은 영상 편집 (새 창)", external: VIDEO_EDITOR },
  { href: "/directives", label: "TODO", icon: "inbox", group: "work", desc: "과장이 과원에게 보낸 할 일 — 완료 체크" },
  { href: "/memos", label: "확인 필요", icon: "chat", group: "work", desc: "누구에게 확인·논의·결정할 것 — 사람별로 모아 보기" },
  { href: "/collab", label: "협업 요청", icon: "link", group: "work", desc: "다른 과와 주고받는 요청" },
  { href: "/minutes", label: "회의록", icon: "book", group: "work", desc: "회의하며 같이 적고, 정한 것·할 일 정리하기" },
  { href: "/decks", label: "발표 자료", icon: "slides", group: "work", desc: "모임 때 PDF·HTML 자료를 올려 과원과 같이 보기 (7일 뒤 자동 삭제)" },
  { href: "/tools", label: "파일 변환", icon: "files", group: "work", desc: "PDF 합치기·나누기·용량 줄이기, 사진 변환·용량 줄이기 (이 기기에서만)" },
  { href: "/reports", label: "업무 보고", icon: "doc", group: "work", desc: "일간·주간·월간 업무 보고 (부장단·과장이 모아 봄)" },
  { href: "/meetings", label: "면담", icon: "chat", group: "people", desc: "면담 일정·기록 (받은 면담 시간 고르기도 여기서)" },
  { href: "/checkups", label: "점검", icon: "clipboard", group: "people", desc: "부장단 1:1 점검 — 매주 반복·점검 항목 체크 (부장 → 총교관·서무·과장, 총교관 → 과장)" },
  { href: "/birthdays", label: "생일관리", icon: "heart", group: "people", desc: "다가오는 생일·축하 준비 (부장단·과장)" },
  { href: "/handover", label: "인수인계", icon: "swap", group: "people", desc: "담당자가 바뀔 때 남은 일을 한 번에 넘기기 (과장 이상)" },
  { href: "/stats", label: "통계", icon: "chart", group: "people", desc: "과 일정·담당·TODO·참석 확인 통계 (과장 이상) · 촬영 과는 촬영 통계도" },
  { href: "/notices", label: "공지사항", icon: "megaphone", group: "news", desc: "전체·과 공지" },
  { href: "/sns", label: "SNS 관리", icon: "sns", group: "news", desc: "인스타에 올릴 사진에 과 로고를 넣고 확인받아 저장하기" },
  { href: "/contests", label: "공모전·전시", icon: "trophy", group: "news", desc: "관심 분야 공모전·서울 전시" },
  { href: "/admin", label: "관리자", icon: "admin", group: "admin", desc: "가입 승인 · 우리 과 설정(분류·장비·메뉴)", fixed: true },
  { href: "/feedback", label: "피드백", icon: "bulb", group: "foot", desc: "앱 개선 의견" },
];

const KNOWN = new Set(NAV_DEFS.filter((d) => !d.fixed).map((d) => d.href));
/** 저장할 숨김 목록 정리 — 숨길 수 있는 메뉴만 */
export function cleanHiddenNav(v: unknown): string[] {
  return Array.isArray(v) ? Array.from(new Set(v.filter((h): h is string => typeof h === "string" && KNOWN.has(h)))) : [];
}

// 한 메뉴에 모은 화면 — 메뉴에는 하나로 보이고, 들어가면 위쪽 탭으로 오간다 (components/HubTabs.tsx).
// 권한·숨김·저장된 하단 메뉴는 화면마다 그대로 두고 보여 줄 때만 합친다. 볼 수 있는 화면이 하나뿐이면 그 화면 이름 그대로.
// href가 있으면 메뉴가 그 주소를 연다 (바깥 편집기처럼 탭으로 묶을 수 없는 것)
export const HUBS: { label: string; icon: IconName; desc: string; hrefs: string[]; href?: string }[] = [
  { label: "달력", icon: "calendar", desc: "과 일정 달력 · 과원 일정 겹쳐보기", hrefs: ["/calendar", "/team"] },
  { label: "촬영", icon: "camera", desc: "촬영 진행 단계 · 지금까지 한 촬영 찾아보기", hrefs: ["/pipeline", "/shoots"] },
  { label: "편집", icon: "pencil", desc: "사진 편집기 · 영상 편집기", hrefs: ["/editor", "/video"], href: "/edit" },
  { label: "할 일·요청", icon: "inbox", desc: "TODO · 확인 필요 · 다른 과와 주고받는 협업 요청", hrefs: ["/directives", "/memos", "/collab"] },
];
export type NavTab = { href: string; label: string; badge?: number };
type Item = { href: string; label: string; icon: IconName; badge?: number; desc?: string; external?: string };
/** 볼 수 있는 메뉴 목록을 묶음대로 합친다. match — 이 메뉴에 해당하는 모든 주소 (저장된 하단 메뉴를 찾을 때) */
export function mergeNav<T extends Item>(items: T[]): (T & { match: string[]; tabs?: NavTab[] })[] {
  const out: (T & { match: string[]; tabs?: NavTab[] })[] = [];
  for (const it of items) {
    const hub = HUBS.find((h) => h.hrefs.includes(it.href));
    if (!hub) { out.push({ ...it, match: [it.href] }); continue; }
    const mine = items.filter((x) => hub.hrefs.includes(x.href));
    if (mine[0] !== it) continue;
    const match = hub.href ? [hub.href, ...hub.hrefs] : hub.hrefs;
    if (mine.length === 1) { out.push({ ...it, match }); continue; }
    out.push({
      ...it, match, label: hub.label, icon: hub.icon, desc: hub.desc, href: hub.href ?? it.href, external: hub.href ? undefined : it.external,
      badge: mine.reduce((n, x) => n + (x.badge ?? 0), 0) || undefined,
      tabs: hub.href ? undefined : mine.map((x) => ({ href: x.href, label: x.label, badge: x.badge })),
    });
  }
  return out;
}
