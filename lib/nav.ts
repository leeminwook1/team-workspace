import type { IconName } from "@/components/icons";
import { VIDEO_EDITOR } from "./videoEditor";
import { PHOTO_EDITOR } from "./photoEditor";

// 메뉴 — 비슷한 화면끼리 묶어서 보여주고, 사람마다 설정에서 메뉴를 숨길 수 있다 (User.hiddenNav).
// 새 메뉴를 만들면 여기 NAV_DEFS에만 넣으면 사이드바·모바일 더보기·설정의 '메뉴 표시'에 함께 나온다.
// 숨김은 "숨긴 메뉴" 목록으로 저장하므로, 나중에 추가하는 메뉴는 기본으로 보인다.

export type NavGroup = "main" | "schedule" | "shoot" | "work" | "news" | "admin";
export const NAV_GROUP_LABEL: Record<NavGroup, string> = {
  main: "",
  schedule: "일정",
  shoot: "촬영",
  work: "업무",
  news: "소식",
  admin: "관리",
};
export const NAV_GROUP_ORDER: NavGroup[] = ["main", "schedule", "shoot", "work", "news", "admin"];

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
  { href: "/personal", label: "내 캘린더", icon: "userLine", group: "schedule", desc: "나만 보는 개인 일정 · 내 담당 업무도 함께 (과 달력은 달력)" },
  { href: "/polls", label: "모임 날짜", icon: "users", group: "schedule", desc: "후보 날짜 중 다 되는 날 정하기" },
  { href: "/team", label: "과원 일정", icon: "users", group: "schedule", desc: "과원 일정 겹쳐보기 (과장 이상)" },
  { href: "/events", label: "행사 관리", icon: "board", group: "schedule", desc: "행사 준비·포지션" },
  { href: "/resources", label: "자원 예약", icon: "resources", group: "schedule", desc: "장비 예약·반납 (장비 등록은 관리자 → 장비 관리)" },
  { href: "/pipeline", label: "촬영 진행", icon: "check", group: "shoot", desc: "촬영 → … → 보고 (과마다 단계 설정, 공동 촬영은 과별로)" },
  { href: "/shoots", label: "촬영 목록", icon: "camera", group: "shoot", desc: "지금까지 한 촬영 찾아보기" },
  { href: "/assignments", label: "과제", icon: "camera", group: "shoot", desc: "레퍼런스 촬영 과제·베스트 컷" },
  { href: "/editor", label: "사진 편집", icon: "grid", group: "shoot", desc: "PixelForge — 브라우저에서 사진 셀렉·보정 (새 창)", external: PHOTO_EDITOR },
  { href: "/video", label: "영상 편집", icon: "grid", group: "shoot", desc: "편집대 — 브라우저에서 짧은 영상 편집 (새 창)", external: VIDEO_EDITOR },
  { href: "/directives", label: "TODO", icon: "inbox", group: "work", desc: "과장이 과원에게 보낸 할 일 — 완료 체크" },
  { href: "/memos", label: "확인 필요", icon: "chat", group: "work", desc: "누구에게 확인·논의·결정할 것 — 사람별로 모아 보기" },
  { href: "/minutes", label: "회의록", icon: "book", group: "work", desc: "양식에 맞춰 회의 내용 남기기" },
  { href: "/reports", label: "업무 보고", icon: "chart", group: "work", desc: "일간·주간·월간 업무 보고 (부장단·과장이 모아 봄)" },
  { href: "/stats", label: "통계", icon: "chart", group: "work", desc: "과 일정·담당·TODO·참석 확인 통계 (과장 이상) · 촬영 과는 촬영 통계도" },
  { href: "/handover", label: "인수인계", icon: "users", group: "work", desc: "담당자가 바뀔 때 남은 일을 한 번에 넘기기 (과장 이상)" },
  { href: "/decks", label: "발표 자료", icon: "slides", group: "work", desc: "모임 때 PDF·HTML 자료를 올려 과원과 같이 보기 (7일 뒤 자동 삭제)" },
  { href: "/collab", label: "협업 요청", icon: "link", group: "work", desc: "다른 과와 주고받는 요청" },
  { href: "/checkups", label: "점검", icon: "check", group: "work", desc: "부장단 1:1 점검 — 매주 반복·점검 항목 체크 (부장 → 총교관·서무·과장, 총교관 → 과장)" },
  { href: "/meetings", label: "면담", icon: "chat", group: "work", desc: "면담 일정·기록 (받은 면담 시간 고르기도 여기서)" },
  { href: "/birthdays", label: "생일관리", icon: "heart", group: "work", desc: "다가오는 생일·축하 준비 (부장단·과장)" },
  { href: "/notices", label: "공지사항", icon: "megaphone", group: "news", desc: "전체·과 공지" },
  { href: "/contests", label: "공모전·전시", icon: "trophy", group: "news", desc: "관심 분야 공모전·서울 전시" },
  { href: "/feedback", label: "피드백", icon: "chat", group: "news", desc: "앱 개선 의견" },
  { href: "/admin", label: "관리자", icon: "admin", group: "admin", desc: "가입 승인 · 우리 과 설정(분류·장비·메뉴)", fixed: true },
];

const KNOWN = new Set(NAV_DEFS.filter((d) => !d.fixed).map((d) => d.href));
/** 저장할 숨김 목록 정리 — 숨길 수 있는 메뉴만 */
export function cleanHiddenNav(v: unknown): string[] {
  return Array.isArray(v) ? Array.from(new Set(v.filter((h): h is string => typeof h === "string" && KNOWN.has(h)))) : [];
}
