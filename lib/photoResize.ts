import sharp from "sharp";

// 서버에서 사진 줄이기 (sharp) — 텔레그램으로 받은 사진 저장, 목록용 썸네일 만들기
// 저장본은 영상 만들기에도 쓰여 긴 변 2560px(웹에서 올릴 때와 같음), 썸네일 480px

/** 긴 변 maxEdge 이하 JPEG로 (EXIF 회전 반영, 메타데이터 제거) */
export async function toJpeg(input: Buffer | ArrayBuffer | Uint8Array, maxEdge: number, quality = 80): Promise<Buffer> {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input as ArrayBuffer);
  return sharp(buf, { failOn: "none" })
    .rotate()
    .resize({ width: maxEdge, height: maxEdge, fit: "inside", withoutEnlargement: true })
    .jpeg({ quality, mozjpeg: true })
    .toBuffer();
}

export const STORE_EDGE = 2560; // 저장본
export const THUMB_EDGE = 480; // 목록·그리드
/** 썸네일 저장 위치 — 원본 경로 앞에 thumbs/ */
export const thumbPath = (pathname: string) => `thumbs/${pathname.replace(/\.(png|webp|jpe?g)$/i, "")}.jpg`;
