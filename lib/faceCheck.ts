import { PHOTO_EDITOR } from "@/lib/photoEditor";
import { grayOf, sharpOf, type Face } from "@/lib/photoCheck";

// 얼굴 찾기 — 눈 감음·얼굴 밝기·초점 확인용. 사진은 브라우저 안에서만 다루고,
// 얼굴 찾는 프로그램 파일만 우리 사진 편집기(PixelForge)에서 받아 온다. 못 받으면 얼굴 항목만 빠진다.
const HOST = `${PHOTO_EDITOR}/mediapipe`;
type Landmarker = import("@mediapipe/tasks-vision").FaceLandmarker;
let lm: Promise<Landmarker | null> | null = null;

function landmarker() {
  if (!lm) {
    lm = (async () => {
      const { FaceLandmarker } = await import("@mediapipe/tasks-vision");
      return FaceLandmarker.createFromOptions(
        { wasmLoaderPath: `${HOST}/wasm/vision_wasm_internal.js`, wasmBinaryPath: `${HOST}/wasm/vision_wasm_internal.wasm` },
        { baseOptions: { modelAssetPath: `${HOST}/face_landmarker.task`, delegate: "CPU" }, runningMode: "IMAGE", numFaces: 6, outputFaceBlendshapes: true }
      );
    })().catch((e) => { console.warn("얼굴 찾기를 쓸 수 없어 나머지만 봅니다", e); return null; });
  }
  return lm;
}

export async function findFace(c: HTMLCanvasElement): Promise<Face | null> {
  const L = await landmarker();
  if (!L) return null;
  const r = L.detect(c), W = c.width, H = c.height;
  const list = r.faceLandmarks.map((pts, i) => {
    const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
    const left = Math.min(...xs), right = Math.max(...xs), top = Math.min(...ys), bottom = Math.max(...ys);
    const bs = new Map((r.faceBlendshapes[i]?.categories ?? []).map((x) => [x.categoryName, x.score]));
    const eyes = Math.hypot((pts[263].x - pts[33].x) * W, (pts[263].y - pts[33].y) * H);
    return { left, right, top, bottom, area: (right - left) * (bottom - top), eyes, blink: Math.min(bs.get("eyeBlinkLeft") ?? 0, bs.get("eyeBlinkRight") ?? 0) };
  });
  if (!list.length) return null;
  const big = list.reduce((a, b) => (b.area > a.area ? b : a));
  const x0 = Math.max(0, Math.round(big.left * W)), y0 = Math.max(0, Math.round(big.top * H));
  const w = Math.max(8, Math.min(W - x0, Math.round((big.right - big.left) * W))), h = Math.max(8, Math.min(H - y0, Math.round((big.bottom - big.top) * H)));
  const g = grayOf(c.getContext("2d")!.getImageData(x0, y0, w, h).data);
  let s = 0, n = 0; // 머리카락·배경이 섞이지 않게 얼굴 가운데만
  for (let y = Math.floor(h * 0.3); y < h * 0.8; y++) for (let x = Math.floor(w * 0.25); x < w * 0.75; x++) { s += g[y * w + x]; n++; }
  return {
    n: list.length, area: big.area, luma: s / Math.max(1, n) / 255, sharp: sharpOf(g, w, 0, 0, w, h),
    blink: Math.max(...list.filter((x) => x.eyes >= 14).map((x) => x.blink), 0),
    cx: (big.left + big.right) / 2, top: big.top, bottom: big.bottom, left: big.left, right: big.right,
  };
}
