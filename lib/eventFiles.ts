// 행사 자료·문서 — 화면·서버 공용 상수와 정리 함수 (서버 의존성 없음)

export const FILE_CATS: { key: string; label: string; emoji: string }[] = [
  { key: "plan", label: "기획안", emoji: "📋" },
  { key: "cast", label: "섭외", emoji: "🤝" },
  { key: "design", label: "디자인 시안", emoji: "🎨" },
  { key: "result", label: "결과물", emoji: "📸" },
  { key: "settle", label: "정산", emoji: "🧾" },
  { key: "etc", label: "기타", emoji: "📎" },
];
// 파일당 4MB — Vercel 함수 요청 본문 한도(4.5MB) 안쪽 (더 크면 서버에 닿기 전에 413으로 막힌다)
export const MAX_FILE = 4 * 1024 * 1024;
export const MAX_EVENT_TOTAL = 300 * 1024 * 1024; // 행사당 300MB

export const isImage = (ct: string) => /^image\/(jpeg|png|webp|gif)$/.test(ct);
export const isPdf = (ct: string) => ct === "application/pdf";
/** 올릴 수 있는 형식 — 이미지·PDF·한글·오피스·텍스트·압축 */
export function allowedType(ct: string, name: string) {
  if (isImage(ct) || isPdf(ct)) return true;
  return /\.(hwp|hwpx|docx?|xlsx?|pptx?|txt|csv|zip|key|pages|numbers)$/i.test(name);
}
export const fmtSize = (n: number) => (!n ? "0MB" : n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1024))}KB`);

export type DocBlock = { type: "text"; text: string } | { type: "table"; rows: string[][] };
/** 문서 내용 정리 — 블록 50개, 표 최대 60행×12열, 칸 200자 */
export function cleanBlocks(v: unknown): DocBlock[] {
  if (!Array.isArray(v)) return [];
  const out: DocBlock[] = [];
  for (const b of v.slice(0, 50)) {
    if (b?.type === "table" && Array.isArray(b.rows)) {
      const rows = b.rows.slice(0, 60).map((r: unknown) => (Array.isArray(r) ? r.slice(0, 12).map((c) => String(c ?? "").slice(0, 200)) : []));
      const w = Math.max(1, ...rows.map((r: string[]) => r.length));
      out.push({ type: "table", rows: rows.map((r: string[]) => [...r, ...Array(w - r.length).fill("")]) });
    } else if (b?.type === "text") {
      out.push({ type: "text", text: String(b.text ?? "").slice(0, 8000) });
    }
  }
  return out;
}
