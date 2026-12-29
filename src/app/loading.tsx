/**
 * 2026-12-29：全站共用的載入畫面。頁面都是即時查資料庫，沒有這個檔案時點分頁會停在原頁好幾秒，
 * 看起來像沒反應；有了它點下去會立刻切換。延遲150ms才出現，快的頁面不會閃一下。
 */
export default function Loading() {
  return (
    <div
      role="status"
      aria-label="載入中"
      className="flex flex-1 flex-col font-[family:var(--font-tw-sans)] dark:bg-zinc-950"
      style={{ background: "var(--tw-canvas)" }}
    >
      <div className="tw-loading mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6">
        <div className="flex h-9 items-end gap-1" aria-hidden>
          {[14, 22, 17, 30, 24, 36].map((h, i) => (
            <span
              key={i}
              className="tw-loading-bar w-1.5 rounded-sm bg-amber-600/70 dark:bg-amber-400/70"
              style={{ height: h, animationDelay: `${i * 90}ms` }}
            />
          ))}
        </div>
        <p className="text-sm text-zinc-500 dark:text-zinc-400">載入中…</p>
        {[112, 288, 288].map((h, i) => (
          <div key={i} className="rounded-2xl bg-white/70 ring-1 ring-zinc-900/[0.05] dark:bg-white/[0.03] dark:ring-white/[0.06]" style={{ height: h }} />
        ))}
      </div>
    </div>
  );
}
