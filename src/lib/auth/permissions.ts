import type { MembershipTier, UserRole } from "@/generated/prisma/enums";

/**
 * 2026-12-29：功能開放規則集中在這裡。role（member/admin）是平台管理權限，tier（free/pro）是
 * 付費等級，兩者分開判斷。要把某個功能開放給更多人，只改這個表。
 *
 * 目前：
 * - aiBrief（AI每日簡報）：只開給admin。之後開放給付費會員時改成
 *   `(u) => u.role === "admin" || u.tier === "pro"`
 */
export type Feature = "aiBrief";

interface AccessSubject {
  role: UserRole;
  tier: MembershipTier;
}

const RULES: Record<Feature, (u: AccessSubject) => boolean> = {
  aiBrief: (u) => u.role === "admin",
};

export function hasFeature(user: AccessSubject | null | undefined, feature: Feature): boolean {
  return user ? RULES[feature](user) : false;
}

/** DB查詢用：哪些使用者有這個功能（給排程批次產生簡報時篩選） */
export const FEATURE_USER_WHERE: Record<Feature, { role?: UserRole; tier?: MembershipTier }[]> = {
  aiBrief: [{ role: "admin" }],
};
