"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import { Bell, BellOff, BellRing, Share, SquarePlus } from "lucide-react";
import { subscribePush, unsubscribePush, sendTestPush } from "@/lib/push/actions";

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

type Support = "checking" | "supported" | "unsupported" | "iosNeedsInstall";

/** 瀏覽器能力不會在頁面存活期間改變，subscribe是空的；server端一律回"checking" */
function detectSupport(): Support {
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
  const standalone =
    window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
    return isIOS && !standalone ? "iosNeedsInstall" : "unsupported";
  }
  return "supported";
}
const noopSubscribe = () => () => {};

/**
 * 2026-12-29：每日追蹤推播的開關（PWA Web Push）。iOS要先「加入主畫面」再從主畫面打開才能
 * 訂閱（Safari分頁裡沒有PushManager），這種情況改顯示安裝步驟，不是顯示「不支援」。
 */
export function PushSettings({ vapidPublicKey }: { vapidPublicKey: string | null }) {
  const detected = useSyncExternalStore(noopSubscribe, detectSupport, () => "checking" as Support);
  const [registerFailed, setRegisterFailed] = useState(false);
  const support: Support = registerFailed ? "unsupported" : detected;
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (detected !== "supported") return;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => {
        setSubscription(sub);
        setPermission(Notification.permission);
      })
      .catch(() => setRegisterFailed(true));
  }, [detected]);

  function enable() {
    if (!vapidPublicKey) return;
    setMessage(null);
    startTransition(async () => {
      try {
        const perm = await Notification.requestPermission();
        setPermission(perm);
        if (perm !== "granted") {
          setMessage("通知權限被拒絕，要到瀏覽器／系統設定裡重新允許。");
          return;
        }
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) });
        const res = await subscribePush(JSON.parse(JSON.stringify(sub)), navigator.userAgent);
        if (!res.ok) {
          await sub.unsubscribe();
          setMessage(res.error ?? "開啟失敗");
          return;
        }
        setSubscription(sub);
        setMessage("已開啟。每個交易日收盤更新後，觀察清單或持倉有異動才會通知。");
      } catch (err) {
        setMessage(`開啟失敗：${err instanceof Error ? err.message : String(err)}`);
      }
    });
  }

  function disable() {
    if (!subscription) return;
    setMessage(null);
    startTransition(async () => {
      const endpoint = subscription.endpoint;
      await subscription.unsubscribe().catch(() => {});
      await unsubscribePush(endpoint);
      setSubscription(null);
      setMessage("已關閉這台裝置的推播。");
    });
  }

  function test() {
    setMessage(null);
    startTransition(async () => {
      const res = await sendTestPush();
      setMessage(res.ok ? "測試通知已送出，幾秒內應該會收到。" : res.error ?? "送出失敗");
    });
  }

  const buttonBase = "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50";

  let body: React.ReactNode;
  if (!vapidPublicKey) {
    body = <p className="text-xs text-zinc-400 dark:text-zinc-500">伺服器尚未設定推播金鑰（VAPID），推播暫時無法使用。</p>;
  } else if (support === "checking") {
    body = <p className="text-xs text-zinc-400 dark:text-zinc-500">檢查中…</p>;
  } else if (support === "iosNeedsInstall") {
    body = (
      <p className="text-xs leading-relaxed text-zinc-500 dark:text-zinc-400">
        iPhone／iPad 要先把狼蹤加到主畫面才能收通知：在 Safari 點
        <Share className="mx-1 inline h-3.5 w-3.5 align-[-2px]" strokeWidth={2.25} />
        分享 →
        <SquarePlus className="mx-1 inline h-3.5 w-3.5 align-[-2px]" strokeWidth={2.25} />
        「加入主畫面」，再從主畫面的圖示打開這頁開啟推播（需要 iOS 16.4 以上）。
      </p>
    );
  } else if (support === "unsupported") {
    body = <p className="text-xs text-zinc-400 dark:text-zinc-500">這個瀏覽器不支援網頁推播。</p>;
  } else if (subscription) {
    body = (
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          <BellRing className="h-3.5 w-3.5" strokeWidth={2.25} />
          這台裝置已開啟
        </span>
        <button type="button" onClick={test} disabled={pending} className={`${buttonBase} text-zinc-600 ring-1 ring-zinc-200 hover:text-zinc-900 dark:text-zinc-300 dark:ring-white/10 dark:hover:text-white`}>
          送一則測試
        </button>
        <button type="button" onClick={disable} disabled={pending} className={`${buttonBase} text-zinc-400 hover:text-rose-600 dark:text-zinc-500 dark:hover:text-rose-400`}>
          <BellOff className="h-3.5 w-3.5" strokeWidth={2.25} />
          關閉
        </button>
      </div>
    );
  } else {
    body = (
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={enable}
          disabled={pending || permission === "denied"}
          className={`${buttonBase} bg-amber-600 text-white hover:bg-amber-700 dark:bg-amber-500 dark:text-zinc-950 dark:hover:bg-amber-400`}
        >
          <Bell className="h-3.5 w-3.5" strokeWidth={2.25} />
          開啟每日追蹤推播
        </button>
        {permission === "denied" && <span className="text-xs text-zinc-400 dark:text-zinc-500">通知權限已被封鎖，要到瀏覽器設定重新允許。</span>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {body}
      {message && <p className="text-xs text-zinc-500 dark:text-zinc-400">{message}</p>}
    </div>
  );
}
