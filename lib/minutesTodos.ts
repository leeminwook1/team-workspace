// 회의록 "할 일" 칸 해석 — 한 줄에 할 일 · 담당 · 기한을 적으면 TODO로 보낼 수 있게 읽는다.
// 예) · 포스터 시안 · 홍길동 · 12/15   /   - 대관 확인 @김철수 12월 20일   /   1. 자료집 정리 / 이영희
// 담당자(참석자·과 사람 이름 또는 @이름)가 있는 줄만 할 일로 본다. 화면·서버 양쪽에서 쓴다.

export type ParsedTodo = { line: string; title: string; userId: string; userName: string; due: string | null };

const BULLET = /^\s*(?:[·•\-*]|\d+[.)])\s*/;

/** "12/15", "12.15", "12월 15일" → "2026-12-15" (오늘보다 한 달 넘게 지난 날짜면 내년으로) */
function parseDue(tok: string, today = new Date()): string | null {
  const m = tok.match(/^(\d{1,2})\s*(?:[/.]|월)\s*(\d{1,2})\s*일?(?:까지)?$/);
  if (!m) return null;
  const mo = Number(m[1]), d = Number(m[2]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const k = new Date(today.getTime() + 9 * 3600_000);
  let y = k.getUTCFullYear();
  const cand = Date.UTC(y, mo - 1, d);
  if (cand < Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - 31 * 86_400_000) y += 1;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function parseTodoLines(text: string, people: { id: string; name: string }[]): ParsedTodo[] {
  const out: ParsedTodo[] = [];
  const byName = new Map(people.map((p) => [p.name, p]));
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    // 날짜 안의 "/"는 구분자가 아니다 (12/15 → 12.15로 바꿔 두고 나눈다)
    const body = line.replace(BULLET, "").replace(/(\d{1,2})\s*\/\s*(\d{1,2})/g, "$1.$2");
    // 구분: · / | , 또는 공백 덩어리. @이름은 어디에 있어도
    const toks = body.split(/\s*[·/|,]\s*|\s{2,}/).map((t) => t.trim()).filter(Boolean);
    let who: { id: string; name: string } | null = null;
    let due: string | null = null;
    const rest: string[] = [];
    for (const t of toks) {
      // 한 덩어리 안의 "@이름"·날짜도 떼어 낸다 (예: "대관 확인 @김철수 12월 20일")
      let s = t;
      const at = s.match(/@(\S+)/);
      if (at && !who && byName.has(at[1])) { who = byName.get(at[1])!; s = s.replace(at[0], " ").trim(); }
      const dm = s.match(/(\d{1,2}\s*(?:[/.]|월)\s*\d{1,2}\s*일?(?:까지)?)\s*$/);
      if (dm && !due) { const v = parseDue(dm[1].replace(/\s+/g, "")); if (v) { due = v; s = s.slice(0, dm.index).trim(); } }
      if (!s) continue;
      if (!who && byName.has(s)) { who = byName.get(s)!; continue; }
      rest.push(s);
    }
    const title = rest.join(" ").trim();
    if (who && title) out.push({ line, title: title.slice(0, 200), userId: who.id, userName: who.name, due });
  }
  return out;
}

/** 할 일 칸인가 — 양식 항목 이름으로 */
export const isTodoSection = (title: string) => /할 ?일|액션|후속|담당/.test(title);
