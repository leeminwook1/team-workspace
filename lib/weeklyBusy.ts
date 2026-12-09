// 고정 일정 — 매주 반복되는 바쁜 시간 (예: 평일 9~18 회사, 화·목 19~22 알바)
// 개인 일정처럼 하나하나 만들지 않고 패턴만 저장해 두고, 필요한 기간에 펼쳐서 쓴다.
// (화면에서도 쓰므로 DB 접근은 lib/weeklyBusyDb.ts)
// 쓰는 곳: 면담 시간 추천·모임 날짜 '일정 있음'·담당자 배정 개인일정 경고·내 캘린더 표시

export type WeeklyBusy = { label: string; days: number[]; start: string; end: string };

const KST = 9 * 3600_000;
const DAY = 86_400_000;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

/** 저장 전 정리 — 잘못된 줄은 버린다 (최대 10줄) */
export function cleanWeeklyBusy(v: unknown): WeeklyBusy[] {
  if (!Array.isArray(v)) return [];
  const out: WeeklyBusy[] = [];
  for (const r of v.slice(0, 10)) {
    const days = Array.from(new Set((Array.isArray(r?.days) ? r.days : []).map(Number).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6))).sort() as number[];
    const start = String(r?.start ?? ""), end = String(r?.end ?? "");
    if (!days.length || !HM.test(start) || !HM.test(end) || start === end) continue;
    out.push({ label: String(r?.label ?? "").trim().slice(0, 40), days, start, end });
  }
  return out;
}

/** 패턴을 [from, to) 기간의 실제 시간 구간으로 펼친다 (KST 기준). 끝이 시작보다 이르면 다음 날까지 (야간) */
export function expandWeekly(patterns: WeeklyBusy[], from: Date, to: Date): { start: Date; end: Date; label: string }[] {
  const out: { start: Date; end: Date; label: string }[] = [];
  if (!patterns.length) return out;
  const k = new Date(from.getTime() + KST);
  // 하루 전부터 — 전날 밤에 시작해 넘어오는 야간 패턴
  let day = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - KST - DAY;
  for (; day < to.getTime(); day += DAY) {
    const wd = new Date(day + KST).getUTCDay();
    for (const p of patterns) {
      if (!p.days.includes(wd)) continue;
      const s = day + toMin(p.start) * 60_000;
      let e = day + toMin(p.end) * 60_000;
      if (e <= s) e += DAY;
      if (e > from.getTime() && s < to.getTime()) out.push({ start: new Date(s), end: new Date(e), label: p.label });
    }
  }
  return out;
}

/** 요일 줄임 표기 — [1,2,3,4,5] → "평일", [0,6] → "주말", 그 외 "월·수" */
export function daysLabel(days: number[]) {
  const s = [...days].sort().join(",");
  if (s === "1,2,3,4,5") return "평일";
  if (s === "0,6") return "주말";
  if (s === "0,1,2,3,4,5,6") return "매일";
  return days.map((d) => "일월화수목금토"[d]).join("·");
}
