/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // 서비스 워커 — 브라우저가 항상 새 버전을 확인하도록 캐시하지 않음 (앱 업데이트가 바로 반영)
  async headers() {
    return [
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
