// 촬영 기록 — 일정에 적는 주최·주요설명·파일형식·편집자·노출불가 (Task.shoot). 서버·클라이언트 공용
// 일정 등록·수정 창에서만 고치고, 촬영 목록은 보기·엑셀 받기만 한다 (고치는 곳이 둘이면 관리가 어려워서)
export type ShootRecord = { host: string; summary: string; format: string; editor: string; hidden: boolean };
type Span = { startDate: string | Date; endDate: string | Date; allDay?: boolean };

/** 자주 쓰는 주최 — 입력할 때 골라 넣는 목록 */
export const HOSTS = ["지파 기획부", "지파 교육부", "지파 문화부", "지파 전도부", "지파 신학부", "지파 내무부", "지파 국내선교부", "지파 찬양부", "지파 봉교부", "지파 체육부", "지파 부녀회", "지파 청년회", "지파 학생회", "지파 유년회", "총회", "총회 기획부", "총회 문화부", "총회 체육부"];
export const FORMATS = ["JPG", "RAW", "MP4"];
/** 파일형식 기본값 — 사진 과는 JPG, 영상·방송 과는 MP4 */
export const defaultFormat = (dept?: string) => (/사진/.test(dept ?? "") ? "JPG" : /영상|방송/.test(dept ?? "") ? "MP4" : "");

const p2 = (n: number) => String(n).padStart(2, "0");
// 종일은 UTC 자정으로 저장돼 있어 그대로, 시간 일정은 KST로
const local = (d: string | Date, allDay?: boolean) => new Date(new Date(d).getTime() + (allDay ? 0 : 9 * 3600_000));
const dayNo = (d: Date) => Math.floor(d.getTime() / 86_400_000);
/** 시작·끝 — 다음 날 새벽 6시 전에 끝나면 같은 날로 보고 27:00처럼 적는다 (송구영신 예배 등) */
function span(t: Span) {
  const s = local(t.startDate, t.allDay), e = local(t.endDate, t.allDay), gap = Math.max(0, dayNo(e) - dayNo(s));
  const late = !t.allDay && gap === 1 && e.getUTCHours() < 6;
  return { s, e, late, multi: gap > 0 && !late };
}

/** 파일 이름 — 430104_인맞음확인시험 (신천지 연도 = 서기 - 1983: 2026년 43, 2027년 44). 여러 날은 430725-26 */
export function shootFileName(t: Span & { title: string }, hidden = false) {
  const { s, e, multi } = span(t), y = (d: Date) => p2(d.getUTCFullYear() - 1983), md = (d: Date) => `${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}`;
  const end = !multi ? "" : y(s) !== y(e) ? `-${y(e)}${md(e)}` : s.getUTCMonth() !== e.getUTCMonth() ? `-${md(e)}` : `-${p2(e.getUTCDate())}`;
  return `${y(s)}${md(s)}${end}_${t.title.replace(/[\\/:*?"<>|\s]+/g, "")}${hidden ? "_노출불가" : ""}`;
}

/** 일시 글 — 2027/01/04, 11:30-13:30 */
export function shootWhen(t: Span) {
  const { s, e, late, multi } = span(t), d = (x: Date) => `${x.getUTCFullYear()}/${p2(x.getUTCMonth() + 1)}/${p2(x.getUTCDate())}`;
  const days = multi ? `${d(s)}-${s.getUTCFullYear() !== e.getUTCFullYear() ? d(e) : s.getUTCMonth() !== e.getUTCMonth() ? d(e).slice(5) : p2(e.getUTCDate())}` : d(s);
  if (t.allDay) return days;
  return `${days}, ${p2(s.getUTCHours())}:${p2(s.getUTCMinutes())}-${p2(e.getUTCHours() + (late ? 24 : 0))}:${p2(e.getUTCMinutes())}`;
}
