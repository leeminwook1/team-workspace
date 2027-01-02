// 텔레그램 메시지 카드 — 모든 봇 메시지를 같은 모양으로
//
//   🙋 참석 확인                ← head (종류, 굵지 않게)
//   사진과 12월 월례회           ← title (굵게)
//   ┃ 🗓 12/20(일) 오후 2:00     ← info (인용 블록 — 왼쪽 세로줄)
//   ┃ 📍 3층 세미나실
//
//   ✅ 참석 3 · ❌ 불참 1        ← lines (아래 본문)
//
// 넘기는 문자열은 이미 HTML 이스케이프된 것이어야 한다 (esc).

type Part = string | null | undefined | false;
const clean = (xs?: Part[]) => (xs ?? []).filter((x): x is string => typeof x === "string" && x.trim() !== "");

export function card(o: { head?: string; title?: string; info?: Part[]; lines?: Part[]; foot?: Part[] }): string {
  const info = clean(o.info);
  const lines = clean(o.lines);
  const foot = clean(o.foot);
  const top = [o.head, o.title ? `<b>${o.title}</b>` : ""].filter(Boolean).join("\n");
  // 정보가 길면(8줄 넘게) 접힌 인용 블록 — 눌러서 펼친다
  const quote = info.length ? `<blockquote${info.length > 8 ? " expandable" : ""}>${info.join("\n")}</blockquote>` : "";
  return [top, quote, lines.join("\n"), foot.length ? `<i>${foot.join("\n")}</i>` : ""].filter(Boolean).join("\n\n").replace(/\n\n<blockquote/, "\n<blockquote");
}

// 앱 알림 종류 → 머리 이모지
export const TYPE_ICON: Record<string, string> = {
  task_assigned: "📌", event_assigned: "📌", team_task: "📅", change: "✏️", due: "⏰", late: "⚠️",
  directive: "📋", reservation: "📦", equip_team: "📦", rsvp: "🙋", contest: "🏆", shoot: "📸",
  notice: "📢", comment: "💬", meeting: "🤝", checkup: "📋", assignment: "📷", collab: "🔗",
  poll: "🗳", feedback: "💡", approved: "🎉", password: "🔑", email: "✉️",
};

/** 제목 앞에 이미 이모지가 있으면 떼어 내 머리 이모지로 쓴다 */
export function splitLeadingEmoji(title: string): { emoji: string | null; rest: string } {
  // 대표 이모지 범위 (기호 + 서로게이트 쌍) — tsconfig target이 낮아 \p{…}/u 대신 범위로
  const m = title.match(/^((?:[\u2190-\u2BFF]|[\uD83C-\uD83E][\uDC00-\uDFFF])(?:\uFE0F|\u200D(?:[\u2190-\u2BFF]|[\uD83C-\uD83E][\uDC00-\uDFFF]))*)\s*/);
  return m ? { emoji: m[1], rest: title.slice(m[0].length) } : { emoji: null, rest: title };
}

/** 여러 묶음이 있는 메시지(아침 브리핑·주간 보고)용 — 굵은 소제목 + 인용 블록 목록 */
export function section(title: string, items: Part[]): string {
  const xs = clean(items);
  if (xs.length === 0) return "";
  return `<b>${title}</b>\n<blockquote${xs.length > 10 ? " expandable" : ""}>${xs.join("\n")}</blockquote>`;
}
