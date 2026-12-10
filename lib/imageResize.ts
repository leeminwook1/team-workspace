// 브라우저에서 사진을 업로드 전에 줄인다 — 원본(폰 사진 5~15MB)을 긴 변 1600px JPEG로 (장당 보통 300~500KB).
// 웹에서 보는 용도라 이 정도면 충분하고, 로딩이 가볍다. 목록·그리드는 썸네일(photoUrl(p, "thumb"))을 쓴다.
// EXIF 회전은 createImageBitmap의 imageOrientation으로 반영.

const MAX_EDGE = 1600;
const QUALITY = 0.8;

export async function resizeImage(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(`"${file.name}" 은(는) 열 수 없는 형식이에요. JPG·PNG로 저장해서 올려주세요.`);
  }
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("이미지 처리를 지원하지 않는 브라우저예요.");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", QUALITY));
  if (!blob) throw new Error("이미지 변환에 실패했어요.");
  return blob;
}

/** 사진 주소 — "thumb"이면 목록용 작은 사진(긴 변 480px) */
export const photoUrl = (pathname: string, size?: "thumb") => `/api/assignments/photo?p=${encodeURIComponent(pathname)}${size === "thumb" ? "&s=thumb" : ""}`;
