"use server";

import { prisma } from "@/lib/prisma";
import { getSessionUserId } from "@/lib/auth/dal";
import { sendPushToUser, isPushConfigured } from "./webPush";

/** 瀏覽器PushSubscription.toJSON()的形狀 */
export interface SerializedPushSubscription {
  endpoint: string;
  keys?: { p256dh?: string; auth?: string };
}

/** 推播服務的endpoint一定是https網址；擋掉亂塞的值，避免server之後對任意網址發請求 */
function isValidEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 2048) return false;
  try {
    return new URL(endpoint).protocol === "https:";
  } catch {
    return false;
  }
}

export async function subscribePush(sub: SerializedPushSubscription, userAgent: string | null): Promise<{ ok: boolean; error?: string }> {
  const userId = await getSessionUserId();
  if (!userId) return { ok: false, error: "請先登入" };
  const p256dh = sub.keys?.p256dh;
  const auth = sub.keys?.auth;
  if (!isValidEndpoint(sub.endpoint) || typeof p256dh !== "string" || typeof auth !== "string") {
    return { ok: false, error: "訂閱資料不完整" };
  }

  // 同一個endpoint換帳號登入時，改掛到目前的使用者（一台裝置只該收一個帳號的推播）
  await prisma.pushSubscription.upsert({
    where: { endpoint: sub.endpoint },
    create: { userId, endpoint: sub.endpoint, p256dh, auth, userAgent: userAgent?.slice(0, 500) ?? null },
    update: { userId, p256dh, auth, userAgent: userAgent?.slice(0, 500) ?? null, failureCount: 0 },
  });
  return { ok: true };
}

export async function unsubscribePush(endpoint: string): Promise<{ ok: boolean }> {
  const userId = await getSessionUserId();
  if (!userId) return { ok: false };
  await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
  return { ok: true };
}

export async function sendTestPush(): Promise<{ ok: boolean; error?: string }> {
  const userId = await getSessionUserId();
  if (!userId) return { ok: false, error: "請先登入" };
  if (!isPushConfigured()) return { ok: false, error: "伺服器尚未設定推播金鑰" };
  const result = await sendPushToUser(userId, {
    title: "狼蹤｜推播測試",
    body: "收到這則代表設定成功。每個交易日收盤更新後，觀察清單與持倉有異動時會通知你。",
    url: "/watchlist",
    tag: "test",
  });
  if (result.sent === 0) return { ok: false, error: "沒有送達任何裝置，請重新開啟推播" };
  return { ok: true };
}
