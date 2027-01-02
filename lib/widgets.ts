// 홈 위젯 정의 — 서버(검증·기본배치)와 클라이언트(편집 UI)가 공유
export const WIDGET_IDS = [
  "stats", // 숫자 네 칸 (오늘 일정·마감 임박·대기 TODO·오늘 예약)
  "rsvp", // 응답을 기다리는 일정 (참석 확인·촬영 가능 여부)
  "minical", // 미니 달력 + 선택일 일정 (1d)
  "notices", // 최근 공지사항
  "mytasks", // 내 담당 업무 (모든 역할)
  "upcoming", // 다가오는 일정
  "progress", // 이번 달 진행 현황
  "todo", // 대기 중 TODO(지시)
  "reservations", // 오늘 자원 예약
  "duesoon", // 마감 임박 할 일
  "events", // 진행 중 행사
  "projects", // 프로젝트 D-day 카드 (부장 홈)
  "review", // 점검 대기
  "memos", // 확인 필요
  "weekms", // 이번 주 마일스톤
  "overdue", // 밀린 일
  "checkups", // 다가오는 점검
  "meetings", // 내 면담
  "weekreport", // 주간 보고 제출 현황
] as const;

/** 카드 틀 없이 그리는 위젯 (숫자 칸·응답 카드) — 내용이 없으면 자리도 차지하지 않는다 */
export const BARE_WIDGETS: readonly string[] = ["stats", "rsvp"];

export type WidgetId = (typeof WIDGET_IDS)[number];
export type WidgetSlot = { id: WidgetId; size: 1 | 2 };

export const WIDGET_META: Record<WidgetId, { label: string; desc: string }> = {
  stats: { label: "숫자 요약", desc: "오늘 일정·마감 임박·대기 TODO·오늘 예약 수" },
  rsvp: { label: "응답 기다리는 일정", desc: "참석 확인·촬영 가능 여부 — 있을 때만 보여요" },
  minical: { label: "미니 달력", desc: "도트 달력 + 선택한 날짜의 일정" },
  notices: { label: "공지사항", desc: "고정·최신 공지 (안 읽은 공지 표시)" },
  mytasks: { label: "내 담당 업무", desc: "내가 담당인 미완료 업무 (마감 임박순)" },
  upcoming: { label: "다가오는 일정", desc: "오늘 이후 예정된 일정" },
  progress: { label: "이번 달 진행 현황", desc: "완료·진행중·예정 비율" },
  todo: { label: "대기 중 TODO", desc: "처리 대기 중인 TODO" },
  reservations: { label: "오늘 자원 예약", desc: "오늘 예약된 장비·자원" },
  duesoon: { label: "마감 임박 할 일", desc: "7일 내 마감인 프로젝트 할 일" },
  events: { label: "진행 중 프로젝트", desc: "프로젝트별 준비 진행률" },
  projects: { label: "프로젝트", desc: "진행 중 프로젝트 D-day·단계·과별 진행·다음 마일스톤" },
  review: { label: "점검 대기", desc: "내가 지시한 일 중 완료돼 확인할 것" },
  memos: { label: "확인 필요", desc: "나에게 온 확인 요청·내가 물어볼 것" },
  weekms: { label: "이번 주 마일스톤", desc: "이번 주(월~일) 프로젝트 마일스톤" },
  overdue: { label: "밀린 일", desc: "마감 지난 내 일·지시한 일" },
  checkups: { label: "다가오는 점검", desc: "내가 하거나 받는 점검 일정" },
  meetings: { label: "내 면담", desc: "잡힌 면담·시간 고르기를 기다리는 면담" },
  weekreport: { label: "주간 보고 제출", desc: "이번 주 주간 보고를 낸 사람·안 낸 사람" },
};

// 부장단 기본 배치 — 프로젝트 한눈에 + 점검·확인·이번 주·밀린 일
export const BOARD_LAYOUT: WidgetSlot[] = [
  { id: "stats", size: 2 },
  { id: "rsvp", size: 2 },
  { id: "projects", size: 2 },
  { id: "review", size: 1 },
  { id: "memos", size: 1 },
  { id: "weekms", size: 1 },
  { id: "overdue", size: 1 },
  { id: "notices", size: 1 },
  { id: "todo", size: 1 },
];

// 기본 배치 — 위젯을 한 번도 편집하지 않은 계정
export const DEFAULT_LAYOUT: WidgetSlot[] = [
  { id: "stats", size: 2 },
  { id: "rsvp", size: 2 },
  { id: "minical", size: 2 },
  { id: "notices", size: 1 },
  { id: "mytasks", size: 1 },
  { id: "upcoming", size: 1 },
  { id: "progress", size: 1 },
  { id: "todo", size: 1 },
  { id: "reservations", size: 1 },
];
