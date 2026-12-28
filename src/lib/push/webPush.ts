import "server-only";
import { sendNotification, setVapidDetails } from "web-push";
import { prisma } from "@/lib/prisma";

/**
 * 2026-12-29：Web Push（PWA推播）的發送端。金鑰用VAPID（`npx web-push generate-vapid-keys`產生），
 * 三個環境變數：
 * - VAPID_PUBLIC_KEY：公鑰，瀏覽器訂閱時要用（由server component當prop傳給client，不用
 *   NEXT_PUBLIC_前綴——那種寫法是build時寫死進bundle，部署平台改了環境變數還要重新build）
 * - VAPID_PRIVATE_KEY：私鑰，只在server
 * - VAPID_SUBJECT：聯絡方式，推播服務（Apple/Google/Mozilla）出問題時會用這個聯絡，格式
 *   mailto:xxx 或 https://網址
 * 沒設定時整個推播功能停用（頁面顯示「尚未設定」），不會讓其他功能壞掉。
 */

export interface PushPayload {
  title: string;
  body: string;
  /** 點通知要開的站內路徑 */
  url: string;
  /** 同tag的通知會取代舊的，不會堆疊一排 */
  tag?: string;
}

/** 連續失敗這麼多次（非404/410）就當訂閱已死 */
const MAX_FAILURES = 5;

let configured: boolean | null = null;

export function getVapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY || null;
}

export function isPushConfigured(): boolean {
  if (configured !== null) return configured;
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT;
  if (!pub || !priv || !subject) {
    configured = false;
    return false;
  }
  setVapidDetails(subject, pub, priv);
  configured = true;
  return true;
}

export interface SendResult {
  sent: number;
  removed: number;
  failed: number;
}

/** 對某個使用者的全部裝置送同一則通知，回傳每台裝置的結果統計 */
export async function sendPushToUser(userId: number, payload: PushPayload): Promise<SendResult> {
  const result: SendResult = { sent: 0, removed: 0, failed: 0 };
  if (!isPushConfigured()) return result;

  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await sendNotification(
          { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify(payload),
          { TTL: 60 * 60 * 12 }
        );
        result.sent++;
        if (sub.failureCount > 0) {
          await prisma.pushSubscription.update({ where: { id: sub.id }, data: { failureCount: 0 } });
        }
      } catch (err) {
        const statusCode = (err as { statusCode?: number }).statusCode;
        // 404/410：使用者取消訂閱、清掉網站資料、或換了裝置，這個endpoint永久失效
        if (statusCode === 404 || statusCode === 410 || sub.failureCount + 1 >= MAX_FAILURES) {
          await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
          result.removed++;
        } else {
          await prisma.pushSubscription.update({ where: { id: sub.id }, data: { failureCount: { increment: 1 } } });
          result.failed++;
          console.error(`[push] send failed (user=${userId}, status=${statusCode ?? "?"}):`, (err as Error).message);
        }
      }
    })
  );
  return result;
}
