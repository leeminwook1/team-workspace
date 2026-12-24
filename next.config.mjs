/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // 서비스 워커 — 브라우저가 항상 새 버전을 확인하도록 캐시하지 않음 (앱 업데이트가 바로 반영)
  async headers() {
    return [
      {
        // 보안 헤더 (보안 점검 2026-12-15) — 형식 추측 금지, 다른 사이트에 끼워 넣기 금지, 주소 정보 최소화
        // 텔레그램 웹(web.telegram.org)은 미니 앱을 iframe으로 열어서 텔레그램 주소만 끼워 넣기를 허용 (X-Frame-Options는 목록 지정이 안 돼 CSP로)
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        // 올린 발표 자료(HTML) — 안의 코드가 허브 로그인에 닿지 못하게 격리. 위 규칙을 덮어쓰므로 반드시 그 뒤에 둔다 (규칙 내용은 lib/deckShared.ts HTML_RULES와 같게)
        source: "/api/decks/:id/html",
        headers: [
          { key: "Content-Security-Policy", value: "sandbox allow-scripts; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org; default-src https: data: blob: 'unsafe-inline' 'unsafe-eval'; connect-src data: blob: https://cdn.jsdelivr.net https://unpkg.com https://cdnjs.cloudflare.com https://fonts.googleapis.com https://fonts.gstatic.com; form-action 'none'; base-uri 'none'" },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
    ];
  },
};

export default nextConfig;
