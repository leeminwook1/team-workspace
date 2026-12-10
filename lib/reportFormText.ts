// 과 업무현황 양식지 — 화면·서버 공용 (서버 의존성 없음)
const KST = 9 * 3600_000;
const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");

/** 양식지 칸 이름 → 채울 내용 */
export const FORM_SLOTS = {
  last: /지난\s*주/,
  this: /금주|이번\s*주\s*(진행\s*)?예정/,
  roles: /업무\s*분장/,
  people: /인원\s*특이/,
};
export type FormSlot = keyof typeof FORM_SLOTS;
export const formSlotOf = (title: string): FormSlot | null =>
  (Object.keys(FORM_SLOTS) as FormSlot[]).find((k) => FORM_SLOTS[k].test(title)) ?? null;
export const isFormTemplate = (titles: string[]) => titles.some((t) => FORM_SLOTS.last.test(t)) && titles.some((t) => FORM_SLOTS.roles.test(t));

/** 월요일 키 → 양식 기간 (일~토). 기준일 = 지난주 토요일 */
export function formRange(period: string) {
  const mon = Date.parse(`${period}T00:00:00Z`) - KST;
  return {
    lastFrom: new Date(mon - 8 * DAY), lastTo: new Date(mon - 1 * DAY),
    thisFrom: new Date(mon - 1 * DAY), thisTo: new Date(mon + 6 * DAY),
    base: new Date(mon - 2 * DAY),
  };
}
/** "261205" — 연도 두 자리 + 월일 */
export function formStamp(d: Date) {
  const k = new Date(d.getTime() + KST);
  return `${String(k.getUTCFullYear()).slice(2)}${pad(k.getUTCMonth() + 1)}${pad(k.getUTCDate())}`;
}
/** 사진과 → 사진팀 */
export const teamTitle = (name: string) => name.replace(/과$/, "팀");
export const formTitle = (teamName: string, period: string) => `${teamTitle(teamName)} 업무현황 양식지 (${formStamp(formRange(period).base)} 기준)`;

/** 점검받을 때 그대로 붙여 넣는 글 — 양식지 번호·🔸 소제목 모양 */
export function formText(teamName: string, period: string, sections: { title: string; body: string }[]) {
  const out: string[] = [formTitle(teamName, period)];
  let n = 0;
  let workOpen = false;
  for (const s of sections) {
    const slot = formSlotOf(s.title);
    const body = s.body.trim();
    if (slot === "last" || slot === "this") {
      if (!workOpen) { out.push(`${++n} 업무사항`); workOpen = true; }
      out.push(`🔸 ${s.title.replace(/^🔸\s*/, "")}`);
    } else if (slot === "roles") {
      out.push(`${++n} 업무분장`, "🔸 과원별 업무분장");
    } else {
      out.push(`${++n} ${s.title}`);
    }
    if (body) out.push(body);
  }
  return out.join("\n");
}
