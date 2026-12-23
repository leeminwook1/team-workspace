/** 사진 설명에서 촬영 정보를 읽는다 — "조리개: f2.8 셔터스피드: 1/125 ISO: 2000", "f/2・1/2000s・ISO 200・40mm" 모두.
 *  두 가지 이상 읽혀야 촬영 정보로 본다. 아니면 빈 글 */
export function cameraInfo(caption: string): string {
  const num = (re: RegExp) => caption.match(re)?.[1];
  const f = num(/(?:조리개\s*:?\s*f?\s*\/?|\bf\s*\/?\s*)(\d{1,2}(?:\.\d)?)(?!\d)/i);
  const s = num(/(?<![\d.])(1\/\d{1,5})(?!\d)/) ?? num(/셔터[^\d]{0,8}(\d{1,3}(?:\.\d)?)/);
  const iso = num(/(?:iso|감도)\s*:?\s*(\d{2,6})/i);
  const mm = num(/(?<!\d)(\d{1,3})\s*mm/i);
  const out = [mm && `${mm}mm`, f && `f/${f}`, s && `${s}초`, iso && `ISO ${iso}`].filter(Boolean);
  return out.length >= 2 ? out.join("  ") : "";
}
