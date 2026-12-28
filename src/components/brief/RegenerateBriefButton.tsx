"use client";

import { useState, useTransition } from "react";
import { RefreshCw } from "lucide-react";
import { regenerateTodayBrief } from "@/lib/brief/actions";

/** 手動重產今天的簡報——模型呼叫約需半分鐘到一分鐘，按鈕期間顯示進行中 */
export function RegenerateBriefButton({ hasBrief }: { hasBrief: boolean }) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            setMessage(null);
            const res = await regenerateTodayBrief();
            setMessage(res.message);
          })
        }
        className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-zinc-500 ring-1 ring-zinc-200 transition-colors hover:text-zinc-800 disabled:opacity-60 dark:text-zinc-400 dark:ring-white/10 dark:hover:text-zinc-100"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${pending ? "animate-spin" : ""}`} strokeWidth={2.25} />
        {pending ? "產生中，約需一分鐘…" : hasBrief ? "重新產生今日簡報" : "產生今日簡報"}
      </button>
      {message && <span className="text-[11px] text-zinc-400 dark:text-zinc-500">{message}</span>}
    </div>
  );
}
