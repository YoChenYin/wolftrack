"use client";

import { Download } from "lucide-react";
import { toCsv, type CsvData } from "@/lib/csv";

export function CsvExportButton({ filename, data, label = "匯出 CSV" }: { filename: string; data: CsvData; label?: string }) {
  function download() {
    const url = URL.createObjectURL(new Blob([toCsv(data)], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    // 立刻revoke在Safari會讓下載失敗
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  return (
    <button
      type="button"
      onClick={download}
      disabled={data.rows.length === 0}
      className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-zinc-500 transition-colors hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-40 dark:text-zinc-400 dark:hover:text-zinc-100"
    >
      <Download className="h-3 w-3" strokeWidth={2.25} />
      {label}
    </button>
  );
}
