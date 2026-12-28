"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth/dal";
import { hasFeature } from "@/lib/auth/permissions";
import { generateDailyBrief } from "./generateBrief";

/** 總資金上限只是擋輸入錯誤（多打幾個0），不是業務限制 */
const MAX_CAPITAL = 1e13;

export async function setTotalCapital(formData: FormData): Promise<void> {
  const user = await getCurrentUser();
  if (!user) throw new Error("請先登入");
  const raw = String(formData.get("totalCapital") ?? "").replace(/[,\s]/g, "");
  let value: number | null = null;
  if (raw !== "") {
    value = Number(raw);
    if (!Number.isFinite(value) || value <= 0 || value > MAX_CAPITAL) throw new Error("總資金格式不正確");
    value = Math.round(value);
  }
  await prisma.user.update({ where: { id: user.id }, data: { totalCapital: value } });
  revalidatePath("/watchlist");
}

/** 手動重產今天的簡報（例如剛填了總資金、或排程那次失敗）。只有有aiBrief權限的人能用 */
export async function regenerateTodayBrief(): Promise<{ ok: boolean; message: string }> {
  const user = await getCurrentUser();
  if (!user || !hasFeature(user, "aiBrief")) return { ok: false, message: "沒有權限" };
  const result = await generateDailyBrief(user.id, { force: true });
  revalidatePath("/watchlist");
  if (result.status === "ok") return { ok: true, message: "已重新產生" };
  if (result.status === "unverified") return { ok: true, message: "已產生，但有數字沒通過核對（見簡報上的警告）" };
  return { ok: false, message: `產生失敗：${result.issues?.join("；") ?? result.status}` };
}
