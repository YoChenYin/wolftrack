/**
 * 2026-12-24：三個LLM解析pipeline（YouTube/法人報告/法說會）只解析最近這幾天的資料。
 * 2026-07底到12月額度用完期間積了約2,200份沒解析，內容已經過時、不值得花錢補跑；
 * 加這個上限讓pipeline只處理新進來的資料，舊的留在DB裡（signal/processedAt維持null）不再碰。
 * 要補跑舊資料可設環境變數 LLM_PARSE_MAX_AGE_DAYS（例如 3650）。
 */
const DEFAULT_MAX_AGE_DAYS = 14;

export function parseCutoffDate(): Date {
  const days = Number(process.env.LLM_PARSE_MAX_AGE_DAYS) || DEFAULT_MAX_AGE_DAYS;
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}
