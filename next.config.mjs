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
