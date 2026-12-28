import type { MetadataRoute } from "next";

/** 2026-12-29：PWA manifest——iOS 16.4+ 只有「加入主畫面」之後的網頁才能收Web Push，
 * 所以要能被安裝。start_url直接進每日監控中心（推播點進來也是這頁）。 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "WolfTrack 狼蹤",
    short_name: "狼蹤",
    description: "台股籌碼訊號選股與每日追蹤",
    start_url: "/watchlist",
    scope: "/",
    display: "standalone",
    background_color: "#181411",
    theme_color: "#181411",
    lang: "zh-Hant-TW",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
