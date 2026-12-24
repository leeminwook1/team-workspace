/** 만든 파일 저장 — 휴대폰은 공유 창(사진에 저장·보내기), PC는 내려받기. 공유 창을 그냥 닫으면 false */
export async function saveFile(blob: Blob, name: string): Promise<boolean> {
  const file = new File([blob], name, { type: blob.type });
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; } catch (e) { if ((e as Error).name === "AbortError") return false; } // 닫은 것은 실패가 아니다
  }
  const a = document.createElement("a"), url = URL.createObjectURL(blob);
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

/** 여러 장 저장 — 휴대폰은 공유 창 한 번으로 모두, PC는 차례로 내려받기 */
export async function saveFiles(list: { blob: Blob; name: string }[]): Promise<boolean> {
  const files = list.map((x) => new File([x.blob], x.name, { type: x.blob.type }));
  if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files })) {
    try { await navigator.share({ files }); return true; } catch (e) { if ((e as Error).name === "AbortError") return false; }
  }
  for (const x of list) { await saveFile(x.blob, x.name); await new Promise((r) => setTimeout(r, 350)); }
  return true;
}
