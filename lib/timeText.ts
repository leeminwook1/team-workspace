// 글에서 시각 찾기 — "15시", "오후 3시", "19:00", "17:30-" ("2시간"·"1시즌"은 제외). 서버 점검·여러 개 등록 화면 공용
const TIME_RE = /(?<!\d)(?:[01]?\d|2[0-4])\s*:\s*[0-5]\d(?!\d)|(?<!\d)(?:[01]?\d|2[0-4])\s*시(?!간|즌)/;

/** 첫 시각 문자열 (없으면 null) */
export function timeInText(s: string): string | null {
  const m = s.match(TIME_RE);
  return m ? m[0].replace(/\s+/g, "") : null;
}

/** "15시"·"오후 3시"·"19:30" → "HH:MM" (못 읽으면 null). 앞에 오후/저녁/밤이 있으면 12시간 더함 */
export function toHHMM(raw: string, pm = false): string | null {
  const m = raw.match(/(\d{1,2})\s*(?::\s*(\d{2})|시(?:\s*(\d{1,2})\s*분|\s*반)?)/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : m[3] ? Number(m[3]) : /반/.test(m[0]) ? 30 : 0;
  if (pm && h < 12) h += 12;
  if (h === 24 && min === 0) return "23:59"; // 자정 — 하루 안으로
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}
