// CHQ 서비스 워커 — 앱(홈 화면 설치)처럼 빠르게 열리고, 연결이 끊기면 안내 화면을 보여준다.
//  · 화면(HTML)·API: 항상 네트워크 (일정 등 개인 데이터는 기기에 저장하지 않음). 연결이 없을 때만 /offline.html
//  · /_next/static (빌드마다 이름이 바뀌는 JS·CSS)·아이콘: 한 번 받으면 기기에 보관 → 다음부터 즉시 로드
// 바꿀 때는 VERSION을 올리면 옛 캐시가 정리된다.
const VERSION = "chq-v2"; // v2: 달력 아이콘으로 교체
const STATIC = `${VERSION}-static`;
const SHELL = ["/offline.html", "/chq-icon.svg", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png", "/manifest.webmanifest"];
const MAX_STATIC = 300; // 배포가 쌓여도 기기 저장 공간을 너무 쓰지 않게

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(STATIC).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

async function trim(cache) {
  const keys = await cache.keys();
  if (keys.length > MAX_STATIC) await Promise.all(keys.slice(0, keys.length - MAX_STATIC).map((k) => cache.delete(k)));
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // 폰트 CDN 등 외부는 브라우저 기본 동작

  // 화면 이동 — 네트워크 우선, 실패하면 오프라인 안내
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => caches.match("/offline.html")));
    return;
  }

  // 빌드 결과물·아이콘 — 캐시 우선 (파일 이름에 해시가 있어 내용이 바뀌면 이름도 바뀜)
  const isStatic = url.pathname.startsWith("/_next/static/") || SHELL.includes(url.pathname);
  if (isStatic) {
    event.respondWith((async () => {
      const cache = await caches.open(STATIC);
      const hit = await cache.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok && res.type === "basic") { cache.put(req, res.clone()); trim(cache); }
      return res;
    })());
  }
  // 그 외(API·이미지 등)는 손대지 않음 — 항상 최신 데이터
});
