// 브라우저에서 사진을 업로드 전에 줄인다 — 원본(폰 사진 5~15MB)을 긴 변 1600px JPEG로 (장당 보통 300~500KB).
// 과제 사진은 영상 만들기에도 쓰여서 PHOTO_EDGE(2560px)로 더 크게 둔다. 목록·그리드는 썸네일(photoUrl(p, "thumb"))을 쓴다.
// EXIF 회전은 createImageBitmap의 imageOrientation으로 반영.

const MAX_EDGE = 1600;
/** 과제 사진 — 1080p 영상에 꽉 채워도 또렷한 크기 */
export const PHOTO_EDGE = 2560;
const LIMIT = 3.8 * 1024 * 1024; // 업로드 한도(4MB) 안쪽

export async function resizeImage(file: File, maxEdge = MAX_EDGE): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error(`"${file.name}" 은(는) 열 수 없는 형식이에요. JPG·PNG로 저장해서 올려주세요.`);
  }
  // 세밀한 사진(단풍·잔디)은 한도를 넘을 수 있어 품질과 크기를 차례로 낮춘다
  let blob: Blob | null = null;
  try {
    for (const [edge, quality] of [[maxEdge, 0.82], [maxEdge, 0.7], [Math.min(maxEdge, 2048), 0.7], [Math.min(maxEdge, 1600), 0.7]]) {
      blob = await draw(bitmap, edge, quality);
      if (blob.size <= LIMIT) break;
    }
  } finally { bitmap.close(); }
  return blob!;
}

async function draw(bitmap: ImageBitmap, maxEdge: number, quality: number): Promise<Blob> {
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("이미지 처리를 지원하지 않는 브라우저예요.");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, w, h);

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob) throw new Error("이미지 변환에 실패했어요.");
  return blob;
}

/** 사진 주소 — "thumb"이면 목록용 작은 사진(긴 변 480px) */
export const photoUrl = (pathname: string, size?: "thumb") => `/api/assignments/photo?p=${encodeURIComponent(pathname)}${size === "thumb" ? "&s=thumb" : ""}`;
