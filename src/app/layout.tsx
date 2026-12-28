import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono, Bricolage_Grotesque, IBM_Plex_Sans, IBM_Plex_Mono } from "next/font/google";
import { MarketNav } from "@/components/MarketNav";
import { AuthNavSlot } from "@/components/AuthNavSlot";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// 2026-07-26：/tw 首頁的視覺升級用（見 app/tw/layout.tsx），刻意跟其餘頁面的Geist區隔開，
// 只在/tw這個route subtree套用，不影響美股版(施工中頁面)/其他頁面的字體。
const displayFont = Bricolage_Grotesque({ variable: "--font-tw-display", subsets: ["latin"] });
const twSans = IBM_Plex_Sans({ variable: "--font-tw-sans", subsets: ["latin"], weight: ["400", "500", "600"] });
const twMono = IBM_Plex_Mono({ variable: "--font-tw-mono", subsets: ["latin"], weight: ["400", "500", "600"] });

export const metadata: Metadata = {
  title: "WolfTrack 狼蹤",
  description: "台股籌碼訊號選股與每日追蹤",
  // 2026-12-29：PWA（加入主畫面後才能在iOS收推播，見app/manifest.ts）
  appleWebApp: { capable: true, title: "狼蹤", statusBarStyle: "black-translucent" },
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#181411",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${displayFont.variable} ${twSans.variable} ${twMono.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">
        <MarketNav authSlot={<AuthNavSlot />} />
        {children}
      </body>
    </html>
  );
}
