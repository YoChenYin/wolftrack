import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

// 每次請求都要真的查一次DB，不能被當成靜態回應
export const dynamic = "force-dynamic";

/**
 * 2026-10-29：部署平台（Railway，見railway.json）的health check——新版本要能連上資料庫才算
 * 啟動成功，Railway才會把流量切過去；連不上就回503，舊版本繼續服務。
 */
export async function GET() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json({ status: "ok" });
  } catch (err) {
    return NextResponse.json({ status: "db-unreachable", error: (err as Error).message }, { status: 503 });
  }
}
