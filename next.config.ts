import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    // 2026-12-29：再平衡頁移到總經底下
    return [{ source: "/tw/rebalance", destination: "/macro/rebalance", permanent: true }];
  },
  async headers() {
    return [
      {
        // 2026-12-29：service worker（PWA推播）不能被快取，否則改版後使用者會一直跑舊版；
        // CSP限制它只能載入同源script
        source: "/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
    ];
  },
};

export default nextConfig;
