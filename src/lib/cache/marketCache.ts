/**
 * 2026-12-29：全站共用（跟登入者無關）查詢的記憶體快取。台股資料一天只更新一次，選股頁卻每次
 * 開頁都重查重算。存Promise本身，同時進來的請求共用同一次查詢。
 *
 * - 日更跑完會呼叫clearMarketCache()，新資料立刻看得到；TTL是給其他寫入（營收、估值補跑）的保險
 * - 只存在單一process：正式站是單一instance（見docs/railway-migration.md），多instance時各自靠TTL過期
 * - 放頁面／API層用；日更流程自己（例如AI簡報）要直接呼叫原本的查詢，不能吃到快取
 * - 掛在globalThis：Next.js會把頁面跟instrumentation打包成不同的module instance，
 *   放module變數的話排程清不到頁面用的那一份
 */
const MAX_ENTRIES = 100;

interface Entry {
  expiresAt: number;
  value: Promise<unknown>;
}

const globalForCache = globalThis as unknown as { marketCache?: Map<string, Entry> };
const store = (globalForCache.marketCache ??= new Map<string, Entry>());

export function cachedMarketQuery<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = store.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value as Promise<T>;

  const value = load();
  const entry: Entry = { expiresAt: Date.now() + ttlMs, value };
  store.delete(key);
  store.set(key, entry);
  // key含網址參數，限制總數避免被塞爆；Map照插入順序，第一個是最舊的
  if (store.size > MAX_ENTRIES) store.delete(store.keys().next().value!);
  // 查詢失敗不快取，下一個請求重試
  value.catch(() => {
    if (store.get(key) === entry) store.delete(key);
  });
  return value;
}

export function clearMarketCache(): void {
  store.clear();
}
