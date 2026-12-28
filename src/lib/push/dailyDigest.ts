import "server-only";
import { prisma } from "@/lib/prisma";
import { collectUserEvents, loadLatestReport, loadLatestTradeDate } from "@/lib/monitor/queryMonitor";
import { isPushConfigured, sendPushToUser } from "./webPush";
import { hasFeature } from "@/lib/auth/permissions";
import type { BriefContent } from "@/lib/brief/generateBrief";

/**
 * 2026-12-29：台股日更（twDailyPipeline）跑完、每日異動報告寫好之後，對有開推播的使用者各送
 * 一則「今天你追蹤的股票發生了什麼」。一人一則摘要（不是一個事件一則），點開進/watchlist看完整清單。
 *
 * - 沒有任何事件的使用者不送——每天推「今天沒事」會讓人把通知關掉
 * - 同一個交易日只送一次（PushSubscription.lastDigestDate），日更被force重跑也不會重複推
 */

/** 通知內文最多列幾則，其餘用「還有N則」帶過（iOS/Android通知內文都會被截斷） */
const MAX_LINES = 3;

export interface DigestResult {
  status: "skipped-not-configured" | "skipped-no-report" | "done";
  reportDate?: string;
  users: number;
  notified: number;
  devicesSent: number;
  devicesRemoved: number;
}

export async function sendDailyPushDigests(): Promise<DigestResult> {
  if (!isPushConfigured()) return { status: "skipped-not-configured", users: 0, notified: 0, devicesSent: 0, devicesRemoved: 0 };

  const [report, latestTradeDate] = await Promise.all([loadLatestReport(), loadLatestTradeDate()]);
  if (!report) return { status: "skipped-no-report", users: 0, notified: 0, devicesSent: 0, devicesRemoved: 0 };
  const reportDate = new Date(report.reportDate);

  const pending = await prisma.pushSubscription.findMany({
    where: { OR: [{ lastDigestDate: null }, { lastDigestDate: { lt: reportDate } }] },
    distinct: ["userId"],
    select: { userId: true },
  });

  const result: DigestResult = { status: "done", reportDate: report.reportDate, users: pending.length, notified: 0, devicesSent: 0, devicesRemoved: 0 };
  const mmdd = report.reportDate.slice(5).replace("-", "/");

  for (const { userId } of pending) {
    try {
      // 有AI簡報權限、且今天的簡報通過數字核對的人，推簡報的摘要；否則照一般事件摘要
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, tier: true } });
      if (hasFeature(user, "aiBrief")) {
        const brief = await prisma.dailyBrief.findUnique({
          where: { userId_briefDate: { userId, briefDate: reportDate } },
          select: { status: true, content: true },
        });
        const content = brief?.status === "ok" ? (brief.content as unknown as BriefContent | null) : null;
        if (content) {
          const lines = [content.headline, ...content.alerts.filter((a) => a.level === "high").slice(0, 2).map((a) => `・${a.text}`)];
          const sent = await sendPushToUser(userId, {
            title: `狼蹤｜${mmdd} 每日簡報`,
            body: lines.join("\n"),
            url: "/watchlist#brief",
            tag: "daily-digest",
          });
          result.devicesSent += sent.sent;
          result.devicesRemoved += sent.removed;
          if (sent.sent > 0) result.notified++;
          await prisma.pushSubscription.updateMany({ where: { userId }, data: { lastDigestDate: reportDate } });
          continue;
        }
      }

      // 只推今天才發生的：持倉出場提醒在平倉前每天都會出現在頁面上，但不該天天推
      const events = (await collectUserEvents(userId, report, latestTradeDate)).events.filter((e) => e.fresh);
      if (events.length > 0) {
        const lines = events.slice(0, MAX_LINES).map((e) => `${e.isPosition ? "【持倉】" : ""}${e.name}：${e.text}`);
        if (events.length > MAX_LINES) lines.push(`…還有 ${events.length - MAX_LINES} 則`);
        const sent = await sendPushToUser(userId, {
          title: `狼蹤｜${mmdd} 追蹤異動 ${events.length} 則`,
          body: lines.join("\n"),
          url: "/watchlist",
          tag: "daily-digest",
        });
        result.devicesSent += sent.sent;
        result.devicesRemoved += sent.removed;
        if (sent.sent > 0) result.notified++;
      }
      await prisma.pushSubscription.updateMany({ where: { userId }, data: { lastDigestDate: reportDate } });
    } catch (err) {
      console.error(`[push-digest] user ${userId} failed:`, err);
    }
  }
  return result;
}
