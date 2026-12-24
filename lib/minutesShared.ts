// 회의록 한 줄 적기 — 화면·서버·텔레그램 공용 (의존성 없음)
export type LineKind = "decision" | "todo" | "memo";
export const KINDS: { key: LineKind; label: string; icon: string }[] = [
  { key: "decision", label: "정한 것", icon: "✅" },
  { key: "todo", label: "할 일", icon: "👉" },
  { key: "memo", label: "메모", icon: "💬" },
];
export const kindOf = (k: string) => KINDS.find((x) => x.key === k) ?? KINDS[2];
export const MAX_LINES = 300, MAX_TEXT = 500, MAX_PASTE = 50;

export type Person = { id: string; name: string };
export type Line = {
  id: string; kind: LineKind; text: string; user: Person | null; due: string; done: boolean;
  sent: boolean; gone: boolean; // TODO로 보냄 / 보낸 TODO가 지워짐
  by: Person | null; at: string; mine: boolean; key: string;
};
export type CarryTodo = { minutesId: string; lineId: string | null; text: string; user: string; due: string; from: string; canCheck: boolean };
export type Carry = { id: string; title: string; date: string; decisions: string[]; todos: CarryTodo[] } | null;

const HEAD: [LineKind, string][] = [["decision", "정한\\s*것|결정\\s*사항|결정|정함"], ["todo", "할\\s*일|to-?do"], ["memo", "메모|논의(?:\\s*내용)?"]];
const BULLET = /^\s*(?:[·•\-*]|\d+[.)])\s+/;

/** 여러 줄 글 → 줄마다 종류. "결정: …"처럼 앞에 적거나, "할 일" 한 줄을 쓰고 그 아래에 이어 적으면 그 종류로 */
export function splitLines(text: string, base: LineKind = "memo"): { kind: LineKind; text: string }[] {
  const out: { kind: LineKind; text: string }[] = [];
  let cur = base;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(BULLET, "").trim();
    if (!line) continue;
    let kind = cur, body = line, head = false;
    for (const [k, w] of HEAD) {
      if (new RegExp(`^[[<]?(?:${w})[\\]>]?\\s*[:：]?$`, "i").test(line)) { cur = k; head = true; break; }
      const m = line.match(new RegExp(`^(?:${w})\\s*[:：]\\s*(.+)$`, "i"));
      if (m) { kind = k; body = m[1].trim(); break; }
    }
    if (!head && body) out.push({ kind, text: body.slice(0, MAX_TEXT) });
    if (out.length >= MAX_PASTE) break;
  }
  return out;
}

export const isDue = (s: unknown): s is string => typeof s === "string" && /^20\d{2}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s) && !isNaN(Date.parse(s));
/** "2026-12-24" → "12/24(목)" */
export const dueName = (s: string) => { const d = new Date(`${s}T00:00:00Z`); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${"일월화수목금토"[d.getUTCDay()]})`; };
