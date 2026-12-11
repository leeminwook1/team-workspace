// 회의 일정 — 안건·회의록 안내 공용 (화면·서버, 의존성 없음)

/** 회의·모임 분류인가 — 안건 칸을 보여주고, 당일 회의록 안내를 보낸다 */
export const isMeetingLike = (name?: string | null) => !!name && /회의|모임/.test(name);

/** 안건 글 → 한 줄씩 (앞의 · - 번호는 떼고, 빈 줄 빼고) */
export function agendaLines(text?: string | null): string[] {
  return (text ?? "").split("\n").map((l) => l.replace(/^\s*(?:[·•\-*]|\d+[.)])\s*/, "").trim()).filter(Boolean).slice(0, 20);
}

/** 회의록 '안건' 칸에 넣을 글 */
export const agendaForMinutes = (text?: string | null) => agendaLines(text).map((l) => `· ${l}`).join("\n");
