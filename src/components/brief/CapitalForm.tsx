"use client";

import { useFormStatus } from "react-dom";
import { setTotalCapital } from "@/lib/brief/actions";

function SaveButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="rounded-lg bg-zinc-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-zinc-700 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-white"
    >
      {pending ? "儲存中" : "儲存"}
    </button>
  );
}

/** 總資金（元）：AI簡報用來算持股比重、現金比例、族群集中度。清空再儲存＝不填 */
export function CapitalForm({ totalCapital }: { totalCapital: number | null }) {
  return (
    <form action={setTotalCapital} className="flex items-end gap-2">
      <label className="flex flex-col gap-1">
        <span className="text-[11px] text-zinc-500 dark:text-zinc-400">總資金（元，含現金）</span>
        <input
          name="totalCapital"
          inputMode="numeric"
          defaultValue={totalCapital !== null ? totalCapital.toLocaleString() : ""}
          placeholder="例如 5,000,000"
          className="w-40 rounded-lg border border-zinc-200 bg-white px-2.5 py-1.5 font-[family:var(--font-tw-mono)] text-sm tabular-nums text-zinc-800 focus:border-zinc-400 focus:outline-none dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-100"
        />
      </label>
      <SaveButton />
    </form>
  );
}
