// pdf.js 불러오기 — legacy 판을 그대로 내려준다 (오래된 아이폰·텔레그램 안에서도 열리게). 한글 글꼴이 빠진 PDF를 위해 cmaps·standard_fonts도 함께 둔다
const PDFJS = "/pdfjs-4.10.38";

/** PDF 열기 — data는 가져가 버리므로(비워짐) 또 쓸 것이면 복사해서 넘긴다 */
export async function openPdf(data: ArrayBuffer): Promise<any> {
  const lib = await import(/* webpackIgnore: true */ `${PDFJS}/pdf.min.mjs` as string).catch(() => { throw new Error("PDF를 여는 도구를 받지 못했어요. 인터넷 연결을 확인하고 다시 해 주세요."); });
  lib.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.mjs`;
  return lib.getDocument({ data, cMapUrl: `${PDFJS}/cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDFJS}/standard_fonts/`, isEvalSupported: false }).promise
    .catch((e: Error) => { throw new Error(e?.name === "PasswordException" ? "비밀번호가 걸린 PDF예요. 비밀번호를 풀고 다시 골라 주세요." : "PDF를 열지 못했어요. 파일이 깨졌는지 확인해 주세요."); });
}

const MAX_AREA = 16_000_000; // 아이폰 캔버스 한도(약 1,670만 화소) 안쪽
/** 한 쪽 그리기 — edge는 긴 변 크기(px) */
export async function drawPdfPage(doc: any, i: number, edge: number): Promise<HTMLCanvasElement> {
  const p = await doc.getPage(i + 1), one = p.getViewport({ scale: 1 });
  const scale = Math.min(edge / Math.max(one.width, one.height), Math.sqrt(MAX_AREA / (one.width * one.height))), v = p.getViewport({ scale });
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(v.width)); c.height = Math.max(1, Math.round(v.height));
  const g = c.getContext("2d");
  if (!g) throw new Error("이 기기에서는 PDF를 그릴 수 없어요.");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  await p.render({ canvasContext: g, viewport: v }).promise;
  p.cleanup();
  return c;
}
