// 생일 계산 — 화면과 서버가 함께 쓴다. 날짜는 모두 한국 날짜 글자("2027-01-05")로 다룬다.
export type Birth = { month: number; day: number; year?: number | null; lunar?: boolean };
export const PREP: { key: string; label: string }[] = [
  { key: "video", label: "축하 영상" }, { key: "poster", label: "포스터" }, { key: "gift", label: "선물·케이크" }, { key: "message", label: "축하 글" },
];
export const PREP_KEYS = PREP.map((p) => p.key);
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const ms = (s: string) => Date.parse(`${s}T00:00:00Z`);
export const todayKst = (now = Date.now()) => iso(now + 9 * 3600_000);
export const daysTo = (from: string, to: string) => Math.round((ms(to) - ms(from)) / DAY);
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

// 음력 한 해(설날~섣달) → 양력 날짜 표. 한국 음력(dangi)은 브라우저·Node에 들어 있다. 윤달은 세지 않는다(평달에 챙김)
const lunarYears = new Map<number, Map<string, string>>();
function lunarYear(y: number) {
  let t = lunarYears.get(y);
  if (!t) {
    t = new Map();
    const f = new Intl.DateTimeFormat("en-u-ca-dangi", { year: "numeric", month: "numeric", day: "numeric", timeZone: "UTC" });
    for (let d = Date.UTC(y, 0, 15), end = Date.UTC(y + 1, 1, 25); d < end; d += DAY) {
      const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value])) as Record<string, string>;
      if (Number(p.relatedYear) === y && /^\d+$/.test(p.month)) t.set(`${p.month}-${p.day}`, iso(d));
    }
    lunarYears.set(y, t);
  }
  return t;
}
/** 그 해의 생일(양력). 2월 29일은 평년에 28일, 음력 30일이 없는 달은 29일에 챙긴다 */
export function birthdayIn(b: Birth, y: number): string | null {
  if (b.lunar) { const t = lunarYear(y); return t.get(`${b.month}-${b.day}`) ?? (b.day === 30 ? t.get(`${b.month}-29`) ?? null : null); }
  return `${y}-${pad(b.month)}-${pad(Math.min(b.day, lastDay(y, b.month)))}`;
}
/** 오늘이거나 그다음에 오는 생일 */
export function nextBirthday(b: Birth, today = todayKst()): string | null {
  const y = Number(today.slice(0, 4));
  for (const k of [y - 1, y, y + 1]) { const d = birthdayIn(b, k); if (d && d >= today) return d; } // 음력 섣달 생일은 양력으로 다음 해 초
  return null;
}
/** 적은 생일이 있을 수 있는 날짜인지. 문제가 있으면 안내 글 */
export function birthError(b: { month: unknown; day: unknown; year: unknown; lunar: boolean }, today = todayKst()): string | null {
  const { month: m, day: d, year: y } = b;
  if (!Number.isInteger(m) || !Number.isInteger(d) || (m as number) < 1 || (m as number) > 12 || (d as number) < 1) return "생일의 월과 일을 골라 주세요.";
  if ((d as number) > (b.lunar ? 30 : lastDay(2024, m as number))) return `${m}월 ${d}일은 없는 날짜예요.`;
  if (y != null && (!Number.isInteger(y) || (y as number) < 1920 || (y as number) > Number(today.slice(0, 4)))) return "태어난 해를 다시 확인해 주세요.";
  return null;
}
export const dday = (n: number) => (n === 0 ? "오늘" : `D-${n}`);
export const birthText = (b: Birth) => `${b.lunar ? "음력 " : ""}${b.month}월 ${b.day}일`;
export const dayText = (s: string) => new Date(ms(s)).toLocaleDateString("ko-KR", { timeZone: "UTC", month: "long", day: "numeric", weekday: "short" });

/** 축하 문구 초안 — 이름과 적어 둔 정보로. 골라서 고쳐 쓴다 */
export function wishes(p: { name: string; likes?: string; personality?: string; team?: string }): { tone: string; text: string }[] {
  const n = p.name, like = p.likes?.split(/[,\n·/]/)[0]?.trim(), team = p.team || "우리 과";
  return [
    { tone: "따뜻하게", text: `${n} 님, 생일 진심으로 축하드려요! 늘 곁에서 함께해 주셔서 고맙습니다. 오늘 하루는 누구보다 행복하고 따뜻한 날이 되길 바라요.` },
    { tone: "신나게", text: `🎉 오늘의 주인공은 바로 ${n} 님! 생일 축하합니다! ${like ? `좋아하는 ${like}도 실컷 즐기고, ` : ""}웃을 일만 가득한 하루 보내세요!` },
    { tone: "짧게", text: `${n} 님, 생일 축하해요! 태어나 줘서 고마워요 🎂` },
    { tone: "과 이름으로", text: `${n} 님의 생일을 ${team} 모두가 축하합니다. 함께여서 더 빛나는 ${team}이에요. 올 한 해도 건강하고 좋은 일 가득하길 응원할게요!` },
  ];
}
