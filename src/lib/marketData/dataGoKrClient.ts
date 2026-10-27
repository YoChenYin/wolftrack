/**
 * 2026-10-27：韓國公共資料入口網（data.go.kr）金融委員會Open API，給總經頁「韓股槓桿水位」用。
 * 免費、自動核准，但要先在data.go.kr註冊並分別申請下面兩個API（同一把serviceKey）：
 * - 금융위원회_금융투자협회종합통계정보（https://www.data.go.kr/data/15094809/openapi.do）→ 信用融資餘額
 * - 금융위원회_지수시세정보（https://www.data.go.kr/data/15094807/openapi.do）→ KOSPI/KOSDAQ指數與上市市值
 * serviceKey 放在環境變數 DATA_GO_KR_SERVICE_KEY（用入口網上的「Decoding」版本，這裡會自己URL編碼）。
 *
 * 金融委員會的資料一般在基準日的下一個營業日下午才更新，所以最新一天通常是前一個交易日。
 */
const BASE_URL = "https://apis.data.go.kr/1160100/service";
const REQUEST_TIMEOUT_MS = 30_000;
const PAGE_SIZE = 1000;

export class DataGoKrConfigError extends Error {}

interface StandardResponse {
  response?: {
    header?: { resultCode?: string; resultMsg?: string };
    body?: { totalCount?: number; items?: { item?: Record<string, string>[] | Record<string, string> } | "" };
  };
  /** 金鑰錯誤/服務不存在時是這個形狀 */
  OpenAPI_ServiceResponse?: { cmmMsgHeader?: { errMsg?: string; returnAuthMsg?: string } };
}

export function getDataGoKrServiceKey(): string | null {
  return process.env.DATA_GO_KR_SERVICE_KEY?.trim() || null;
}

function toYmd(date: string): string {
  return date.replaceAll("-", "");
}

/** YYYYMMDD -> YYYY-MM-DD */
function fromYmd(ymd: string): string {
  return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
}

async function fetchAllPages(operationPath: string, params: Record<string, string>): Promise<Record<string, string>[]> {
  const serviceKey = getDataGoKrServiceKey();
  if (!serviceKey) throw new DataGoKrConfigError("沒有設定 DATA_GO_KR_SERVICE_KEY");

  const items: Record<string, string>[] = [];
  for (let page = 1; ; page++) {
    const query = new URLSearchParams({ ...params, serviceKey, resultType: "json", numOfRows: String(PAGE_SIZE), pageNo: String(page) });
    const res = await fetch(`${BASE_URL}/${operationPath}?${query.toString()}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
    const text = await res.text();
    let body: StandardResponse;
    try {
      body = JSON.parse(text) as StandardResponse;
    } catch {
      // 金鑰錯誤時有時會回XML
      throw new Error(`[data.go.kr] ${operationPath} 回應不是JSON（HTTP ${res.status}）：${text.slice(0, 200)}`);
    }
    const authError = body.OpenAPI_ServiceResponse?.cmmMsgHeader;
    if (authError) {
      throw new Error(`[data.go.kr] ${operationPath}：${authError.errMsg ?? ""} ${authError.returnAuthMsg ?? ""}（確認金鑰正確、且這個API已在data.go.kr申請使用）`);
    }
    const header = body.response?.header;
    if (header?.resultCode && header.resultCode !== "00") {
      throw new Error(`[data.go.kr] ${operationPath}：${header.resultCode} ${header.resultMsg ?? ""}`);
    }
    const rawItems = body.response?.body?.items;
    const pageItems = rawItems && typeof rawItems === "object" && rawItems.item ? ([] as Record<string, string>[]).concat(rawItems.item) : [];
    items.push(...pageItems);
    const total = body.response?.body?.totalCount ?? 0;
    if (pageItems.length < PAGE_SIZE || items.length >= total) break;
  }
  return items;
}

function pickNumber(item: Record<string, string>, candidates: string[]): number | null {
  for (const key of candidates) {
    const raw = item[key];
    if (raw === undefined || raw === null || raw === "") continue;
    const n = Number(String(raw).replaceAll(",", ""));
    if (Number.isFinite(n)) return n;
  }
  return null;
}

export interface KrCreditBalanceDay {
  date: string;
  /** 신용거래융자 유가증권시장（KOSPI），原始單位見下方說明 */
  marginKospi: number;
  marginKosdaq: number;
}

/**
 * 信用融資（신용거래융자）餘額。⚠️欄位名稱還沒有用真實回應驗證過（公開文件只有附件docx，
 * 網頁上查不到欄位定義）——下面是依金融委員會API的命名慣例推測的候選名稱，對不到的話會丟出
 * 錯誤並列出實際收到的欄位，照著補進候選清單即可。金額單位依金融投資協會統計慣例假設是百萬韓元，
 * 寫入前 krLeverage.ts 會用「融資餘額/上市市值」比例檢查單位是否合理。
 */
const MARGIN_KOSPI_FIELDS = ["crdTrFingScrs", "crdtTrFingScrs", "crdTrFingStkMrkt", "scrsCrdTrFing"];
const MARGIN_KOSDAQ_FIELDS = ["crdTrFingKosdaq", "crdtTrFingKosdaq", "crdTrFingKsq", "kosdaqCrdTrFing"];

export async function fetchKrCreditBalance(beginDate: string, endDate: string): Promise<KrCreditBalanceDay[]> {
  const items = await fetchAllPages("GetKofiaStatisticsInfoService/getGrantingOfCreditBalanceInfo", {
    beginBasDt: toYmd(beginDate),
    endBasDt: toYmd(endDate),
  });
  const result: KrCreditBalanceDay[] = [];
  for (const item of items) {
    const kospi = pickNumber(item, MARGIN_KOSPI_FIELDS);
    const kosdaq = pickNumber(item, MARGIN_KOSDAQ_FIELDS);
    if (kospi === null || kosdaq === null || !item.basDt) {
      throw new Error(`[data.go.kr] 信用融資餘額欄位對不到，實際欄位：${JSON.stringify(item)}（更新 dataGoKrClient.ts 的 MARGIN_*_FIELDS）`);
    }
    result.push({ date: fromYmd(item.basDt), marginKospi: kospi, marginKosdaq: kosdaq });
  }
  return result.sort((a, b) => a.date.localeCompare(b.date));
}

export interface KrIndexDay {
  date: string;
  close: number;
  /** 上市市值，韓元 */
  marketCap: number | null;
}

/** 指數行情：idxNm 用「코스피」「코스닥」（綜合指數本身，不是子指數） */
export async function fetchKrIndex(indexName: "코스피" | "코스닥", beginDate: string, endDate: string): Promise<KrIndexDay[]> {
  const items = await fetchAllPages("GetMarketIndexInfoService/getStockMarketIndex", {
    idxNm: indexName,
    beginBasDt: toYmd(beginDate),
    endBasDt: toYmd(endDate),
  });
  return items
    .filter((item) => item.idxNm === indexName && item.basDt)
    .map((item) => ({
      date: fromYmd(item.basDt),
      close: pickNumber(item, ["clpr"]) ?? NaN,
      marketCap: pickNumber(item, ["lstgMrktTotAmt"]),
    }))
    .filter((d) => Number.isFinite(d.close))
    .sort((a, b) => a.date.localeCompare(b.date));
}
