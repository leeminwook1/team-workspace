// 행사 유형 템플릿 — 행사를 만들 때 유형을 고르면 마일스톤(행사일 기준 D-n)과 기본 할 일이 깔린다.
// 화면·서버 양쪽에서 쓰므로 서버 의존성 없음. 할 일은 행사를 만든 과로 들어간다 (나중에 과별로 옮기기).

export type EventType = "seminar" | "gathering" | "exhibition" | "concert" | "class";
export const EVENT_TYPES: EventType[] = ["gathering", "concert", "exhibition", "seminar", "class"];

/** 행사 단계 — 기획 → 준비 → 리허설 → 당일 → 마무리 (종료는 closedAt) */
export type EventStage = "plan" | "prep" | "rehearsal" | "day" | "wrap";
export const EVENT_STAGES: { key: EventStage; label: string }[] = [
  { key: "plan", label: "기획" },
  { key: "prep", label: "준비" },
  { key: "rehearsal", label: "리허설" },
  { key: "day", label: "당일" },
  { key: "wrap", label: "마무리" },
];

type Tpl = { label: string; emoji: string; milestones: [string, number][]; items: string[] };

export const EVENT_TEMPLATES: Record<EventType, Tpl> = {
  gathering: {
    label: "행사·집회", emoji: "🎉",
    milestones: [["기획안 확정", -45], ["순서·출연 확정", -21], ["홍보물 확정", -14], ["리허설", -2], ["행사 당일", 0], ["결과물 납품", 7]],
    items: ["기획안 작성", "장소·장비 섭외", "순서·출연 확정", "포스터·현수막 제작", "리허설 진행", "당일 사진·영상 촬영", "사진 셀렉·납품", "결과 보고"],
  },
  concert: {
    label: "공연·음악회", emoji: "🎵",
    milestones: [["기획안 확정", -45], ["출연 섭외 완료", -30], ["큐시트 확정", -10], ["리허설", -1], ["공연 당일", 0], ["사진·영상 납품", 10]],
    items: ["기획안 작성", "출연 섭외", "공연장 대관", "포스터 제작", "큐시트 작성", "음향·조명 확인", "리허설 진행", "공연 촬영(사진·영상)", "결과물 납품"],
  },
  exhibition: {
    label: "전시", emoji: "🖼",
    milestones: [["전시 기획 확정", -60], ["작품 수급 완료", -21], ["포스터·도록 확정", -14], ["설치", -2], ["오프닝", 0], ["철수", 14]],
    items: ["전시 기획안", "작품 목록·수급", "포스터·도록 디자인", "작품 캡션 제작", "전시 설치", "오프닝 촬영", "전시 기록 촬영", "철수"],
  },
  seminar: {
    label: "세미나·교육", emoji: "🎤",
    milestones: [["기획안 확정", -30], ["강사 섭외 완료", -21], ["홍보 시작", -14], ["자료집 확정", -5], ["세미나 당일", 0], ["결과 정리", 7]],
    items: ["기획안 작성", "강사 섭외", "장소 대관", "홍보물 제작", "참가 신청 받기", "자료집 제작", "당일 촬영", "결과 보고서"],
  },
  class: {
    label: "클래스", emoji: "✏️",
    milestones: [["커리큘럼 확정", -21], ["모집 시작", -14], ["모집 마감", -3], ["수업 당일", 0], ["후기 정리", 3]],
    items: ["커리큘럼 작성", "강사 확인", "재료·장비 준비", "모집 공지", "참가자 확정", "수업 촬영", "후기·결과 정리"],
  },
};

export const isEventType = (v: unknown): v is EventType => typeof v === "string" && (EVENT_TYPES as string[]).includes(v);
export const isEventStage = (v: unknown): v is EventStage => typeof v === "string" && EVENT_STAGES.some((s) => s.key === v);

/** 마일스톤 날짜 — 행사일 기준(offset)이면 행사일 + n일, 아니면 직접 정한 날 */
export function milestoneDate(m: { offset?: number | null; date?: string | Date | null }, eventDate: string | Date | null | undefined): Date | null {
  if (m.offset !== null && m.offset !== undefined && eventDate) return new Date(new Date(eventDate).getTime() + m.offset * 86_400_000);
  return m.date ? new Date(m.date) : null;
}

/** "D-14" / "D-DAY" / "D+7" (offset 표기) */
export const offsetLabel = (n: number) => (n === 0 ? "D-DAY" : n < 0 ? `D${n}` : `D+${n}`);
