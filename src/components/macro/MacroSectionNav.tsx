"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LineChart, Scale } from "lucide-react";

/** 2026-12-29：總經底下的分頁。再平衡（0050＋正2）是資產配置，不是選股，從台股分頁移到這裡 */
const TABS = [
  { href: "/macro", icon: LineChart, label: "大盤與總經" },
  { href: "/macro/rebalance", icon: Scale, label: "資產配置（0050＋正2）" },
];

export function MacroSectionNav() {
  const pathname = usePathname();
  return (
    <nav className="flex gap-1 overflow-x-auto border-b border-zinc-200 dark:border-white/10">
      {TABS.map(({ href, icon: Icon, label }) => (
        <Link
          key={href}
          href={href}
          aria-current={pathname === href ? "page" : undefined}
          className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors ${
            pathname === href
              ? "border-zinc-900 text-zinc-900 dark:border-zinc-100 dark:text-zinc-100"
              : "border-transparent text-zinc-400 hover:text-zinc-600 dark:text-zinc-500 dark:hover:text-zinc-300"
          }`}
        >
          <Icon className="h-3.5 w-3.5" strokeWidth={2.25} />
          {label}
        </Link>
      ))}
    </nav>
  );
}
