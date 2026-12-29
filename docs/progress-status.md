# WolfTrack 開發進度追蹤

> 這份文件記錄目前已完成的項目、已知限制、以及下一階段待辦，每次階段性完成後更新。
> 對應規格文件：`trend-core-core-features-spec.md`、`trend-core-implementation-logic.md`（美股版）、`wolftrack-tw-spec.md`（台股版）。

最後更新：2026-12-29（基金經理人視角評估與優化路線圖「三之一」；2.40 選股表大盤環境／流動性／自訂篩選；2.41 每日監控中心＋PWA推播；2.42 AI每日簡報＋權限＋總資金）

---

## 零、部署與自動化（2026-07-04）

**Git/GitHub**：專案已推到 https://github.com/YoChenYin/wolftrack（main branch），5 個邏輯 commit（US MVP / Polygon整合 / TW基礎+ModuleABC / TWSE真實資料 / 進度文件）+ 這次的部署準備 commit。

**程式碼側已完成**：
- `scripts/run-daily-batch.ts`（美股）、`scripts/tw-daily-batch.ts`、`scripts/tw-fetch-valuation.ts`（台股）的核心邏輯都抽成可 import 的函式（`src/lib/marketData/run*.ts`），CLI script 變成薄包裝
- 新增 `scripts/tw-daily-update.ts` + `runTwDailyUpdate()`：**之前一直缺的「台股每日增量更新」**，只補「今天」一天（STOCK_DAY_ALL + T86 + TAIEX當月，3-4次API請求），不用重跑整包回填，已實測跑通
- 兩支排程用 API：`POST /api/cron/us-batch`、`POST /api/cron/tw-daily`，用 `Authorization: Bearer <CRON_SECRET>` 驗證（`src/lib/cronAuth.ts`），採 fire-and-forget（立刻回 202，實際工作在背景跑完，因為美股批次要跑~25分鐘，遠超過一般 reverse proxy 的 HTTP timeout）
- `.github/workflows/daily-batch.yml`：GitHub Actions 排程（美股約美東19:30、台股約台北17:00），用 `secrets.APP_URL` + `secrets.CRON_SECRET` 打上面兩支 API（Zeabur 沒有簡單的原生 cron 機制可以宣告式排程任意 script，改用這個平台無關的做法）
- `package.json` 的 `start` 改成 `prisma migrate deploy && next start`，部署時自動套用 migration，不用手動一步
- **修了一個部署前測出來的 bug**：`/` 和 `/tw` 被 Next.js 誤判成可以靜態預渲染（build time 凍結一份快照），即使它們都是直接查資料庫顯示每日訊號——已加 `export const dynamic = "force-dynamic"` 修正，並且已經跑過 `next build` + `next start` 確認 production build 正常

**部署狀態（2026-07-06）：已上線並跑通真實資料**
- 正式站：https://wolftrack.zeabur.app （US 首頁 `/`、TW 版 `/tw`）
- Production DB 已 migrate + seed + 美股批次（13檔真實分類）+ 台股全量回填（62檔TWSE股票，含PE/PB）都跑過，`/tw/stock/[ticker]` 的 Module C 供應鏈估值比較也在正式站驗證過正常

**部署過程中抓到兩個真實 bug（都已修正並 push）**：
1. **TWSE/Polygon 的 `fetch()` 沒設 timeout**：卡住的連線會讓 `await` 永遠不 resolve，且不會拋錯——production 的台股回填因此卡了整整兩天沒被發現（只能靠比對 process CPU 時間 vs log 檔案最後更新時間才抓出來）。已加 `AbortController` + 30 秒 timeout（`twseClient.ts`、`polygonClient.ts`）。
2. **`STOCK_DAY_ALL`（每日更新用的「當日全市場」端點）比逐檔查詢的 `STOCK_DAY` 端點資料還舊**，實測差到 3 個交易日。因為 `/api/sector-trends` 用全域 `MAX(trade_date)` 篩選，只要有任何一檔股票的資料比較新，其他「稍微舊一點」但其實還在合理範圍的股票就會整批從面板消失。已把 `runTwDailyUpdate()` 改成逐檔用 `STOCK_DAY`（跟回填用同一個資料源），犧牲一點效率（62次請求~80秒 vs 1次請求）換取日期基準一致。

**接下來只有你能做的（需要 Zeabur/GitHub 帳號權限）**：
1. ~~Zeabur 建立專案~~ ✅已完成
2. ~~部署 Next.js 服務~~ ✅已完成（https://wolftrack.zeabur.app）
3. ~~設定環境變數~~ ✅已完成（`DATABASE_URL`/`POLYGON_API_KEY`/`CRON_SECRET`）
4. ~~跑 seed~~ ✅已完成
5. ~~台股歷史回填~~ ✅已完成（62檔全部成功）
6. ~~GitHub Actions 排程驗證~~ ✅已確認（2026-07-08，使用者回報已穩定跑好幾天）

---

## 一、美股版（WolfTrack）

### 1.1 MVP 核心（已完成）
- 專案骨架：Next.js 16 + TypeScript + Tailwind v4 + PostgreSQL（Prisma 7，driver adapter 模式）
- DB schema：`stocks`、`sector_mapping`、`daily_trend_signals` 三張核心表
- 計算引擎：`src/lib/trend/`
  - `indicators.ts`：SMA/EMA/RSI/MACD/ADX/ROC
  - `coreScore.ts`：五因子加權 Core Score（均線排列30% / 動能25% / ADX 20% / 相對強度15% / 量能10%）
  - `classify.ts`：三段式分類（反轉雷達 → 蓄勢待發 → 趨勢穩健，互斥判斷順序）
  - `calculateDailySignal.ts`：orchestrator，整合上述三者
- API：`GET /api/sector-trends?market=&sector=&theme=&mode=&limit=`，只回傳「最新一個有資料的交易日」
- 前端：板塊選擇器 + 題材篩選器 + 三欄戰術面板（`/`），首頁 Server Component 直查 DB，切換用 Client Component fetch API

### 1.2 真實資料整合（已完成）
- Polygon.io API 串接：`src/lib/marketData/polygonClient.ts`（Aggregates/Bars API）+ `rateLimiter.ts`（免費方案 5 req/分鐘節流）
- 批次計算腳本 `scripts/run-daily-batch.ts`：抓真實日線 → 跑計算引擎 → 寫入 `daily_trend_signals`，支援 `npx tsx scripts/run-daily-batch.ts TICKER1,TICKER2` 只跑指定股票
- `npm run market:test` 快速測連線、`npm run market:batch` 跑全量批次
- API key 存在 `.env`（未進 git），`.env.example` 已建立

### 1.3 股票池與題材標籤（已完成）
- 117 檔美股（原 15 檔 + 擴充至 ~103 檔涵蓋完整 11 個 GICS 板塊 + 14 檔 AI 供應鏈題材股）
- 板塊：Energy / Materials / Industrials / Consumer Discretionary / Consumer Staples / Healthcare / Financials / Technology / Communication Services / Utilities / Real Estate
- 題材標籤系統（`themes` + `stock_themes` 多對多）：AI infra / 散熱 / 被動元件 / CPO / PCB，題材篩選 UI 已上線

### 1.4 已知限制 / 待確認
- Core Score 五因子權重、三段分類門檻值（回檔5-15%、ADX>25、量能1.5倍等）都是 ⚠️假設值，需業務/量化端用歷史資料回測校準（見 `src/lib/trend/classify.ts`、`coreScore.ts` 的 TODO 註解）
- 三種分類條件都不符合時的 `"none"` 內部狀態（不寫入 DB、不進戰術面板）是本次實作補上的設計，spec 未定義，需業務端確認是否合理
- 真實資料批次目前需手動執行（`npm run market:batch`），沒有排程；後續要嘛手動定期跑、要嘛接 Zeabur Cron Job
- 個股詳情頁（6M/1Y 趨勢區間圖、反轉難度）尚未建置，目前只有三欄戰術面板

---

## 二、台股版（WolfTrack TW）

### 2.1 基礎架構（已完成）
- `Market` enum（US/TW）：`stocks`、`sector_mapping` 加 `market` 欄位共用美股版的表，唯一鍵改為 `(market, ticker)` / `(market, sectorCode)`
- `TrendStatus` 擴充 `limitMove`：台股觸及漲跌停(±10%)當天的特殊狀態，`classify()` 收到 `isLimitMove=true` 會直接短路，不跑三段式邏輯
- `adjustPrice()`（`src/lib/trend/tw/adjustPrice.ts`）：除權息還原股價（前復權），所有技術指標計算前都會先跑過
- `isLimitMoveDay()`（`src/lib/trend/tw/limitMove.ts`）：用**還原前**的原始價格判斷，避免跟除權息調整互相干擾
- 路由：`/tw`（首頁）+ `/tw/stock/[ticker]`（個股詳情頁），共用 `MarketNav` 分頁切換元件（`/` 美股 / `/tw` 台股，URL 分開可個別分享）
- 台股示範資料：8 個產業板塊（半導體業/電腦及週邊設備業/電子零組件業/金融保險業/塑膠工業/鋼鐵工業/航運業/通信網路業）+ 20 檔示範股票（2330台積電等）

### 2.2 Module A：籌碼面基礎（已完成）
- 新表 `tw_institutional_trading`（三大法人買賣超，張數+金額都存）、`tw_broker_branch_flow`（券商分點進出，**這次只建表結構，偵測邏輯未做**）
- `daily_trend_signals` 新增 `chip_score`、`technical_score` 欄位
- `calculateChipScore()`（`src/lib/trend/tw/chipScore.ts`）：投信40% + 外資35% + 自營商10% + 三方align15%，用「買賣超張數佔量能比例」正規化
- Core Score（台股版）= 0.5 × technical + 0.5 × chip（`coreScoreTw.ts`）

### 2.3 Module B：籌碼集中度指標（已完成）
- `calculateChipConcentration()`（`src/lib/trend/tw/chipConcentration.ts`）：Concentration(5)/(10)/(20)，✅已確認公式（張數計算）
- `chip_momentum`（轉強/持平/轉弱）+ `chip_badge`（籌碼確認✅/籌碼背離⚠️，只在 status=bullish 時標記）
- 三欄戰術面板已顯示徽章（`TrendColumn.tsx`）

### 2.4 Module C：供應鏈估值比較（2026-07-04 PE/PB 真實資料已接上，完整跑通）
- `src/config/group_config.json`：spec 第四章骨架（16個產業概念分類 + 2個集團概念分類）+ 2 個使用者新增族群（探針卡概念股、伺服器機殼滑軌概念股）
  - **members 已填入 15 個熱門族群，共 71 檔不重複股票代號**（2026-07-03 使用者提供）：AI伺服器/AI Storage/機器人/先進封裝/CoWoS/AI ASIC/ABF載板/探針卡/光通訊/CPO/液冷散熱/AI電力/伺服器機殼滑軌/PCB/高頻高速材料
  - 其餘族群（HBM、FOPLP、面板、電動車、能源…等）members 仍是空陣列，待補
  - 一檔股票可同時屬於多個族群，已驗證正確（如 2308 台達電同時屬於「機器人概念股」和「AI電力概念股」）
  - ⚠️分類判斷：FPC軟板類（4958臻鼎-KY、6269台郡）併入「PCB概念股」、8358金居併入「高頻高速材料概念股」（無現成對應 theme，判斷為最接近的既有分類）
- `groupConfig.ts`：直接 `import` JSON，模組系統自動達成「啟動時載入記憶體快取」，不需自己寫 cache 邏輯
- `calculateValuationPercentile()` + `screenLaggingStocks()`（純函式，已用假資料驗證正確）
- 個股詳情頁 side panel：Core Score 拆解（技術面 vs 籌碼面）+ 供應鏈估值比較區塊
- **71 檔 members 已全數補進 `stocks` 資料表**（`prisma/seedTw.ts`，2026-07-03），台股股票池從 20 檔擴到 **86 檔**，個股詳情頁都能點進去看（例：`/tw/stock/6223` 旺矽科技，正確顯示「探針卡概念股」）
- **`seed:tw-mock-signals` 已重構為自動涵蓋全部台股**（2026-07-04）：原本是寫死 20 檔的 `TICKER_SCENARIOS` 陣列，改成用 ticker hash 決定性衍生 drift/vol/chipBias 參數，不用每加新股票就手動調整；重跑後 86 檔全部有假訊號資料（2580 筆三大法人買賣超、207 筆 daily_trend_signals），三欄戰術面板和個股詳情頁（含新增的機器人/PCB/散熱概念股，如 2049上銀正確顯示「籌碼背離⚠️」）都驗證過正常顯示
- **PE/PB 真實資料源已接上**：TWSE `BWIBBU_ALL`（一次請求拿全部上市股票本益比/股價淨值比/殖利率），新表 `tw_stock_fundamentals` 存快照，`scripts/tw-fetch-valuation.ts` 抓取，62 檔 TWSE 股票全部有真實 PE/PB
- `computeGroupValuation()`（`src/lib/valuation/computeGroupValuation.ts`）：整合 PE/PB 百分位 + 真實近20日報酬率（算自 `tw_daily_price`）+ 落後股篩選，成員缺資料（上櫃股/未回填）會顯示 N/A、不計入落後股名單，不會壞掉
- 個股詳情頁 side panel 已改用真實數據渲染（表格：代號/PE/PE百分位/PB/近20日報酬/落後股標記/龍頭標籤）
- **已用 2330（台積電）端到端驗證**：「先進封裝概念股」族群近20日平均+3.8% > 大盤+2.4%（題材正熱）；2330 PE=32.9 排族群最低（百分位0%，最便宜）但近20日只漲2.5%、落後族群平均，**正確被標記「供應鏈落後股」**——即使是族群龍頭，只要估值便宜又漲得比同族群慢，一樣會被抓出來，邏輯完全對；3131（缺真實資料的成員）正確顯示 N/A 沒有壞掉
- **待辦**：這次沒有回填的個別股票（例如3131弘塑，屬於 CoWoS設備族群，不確定是否為 TWSE 上市或單純漏了）值得之後再核對一次名單

### 2.5 已知限制 / 待確認（給業務/資料團隊）
1. **Core Score 技術面/籌碼面 50/50 權重**是否合理？（spec 待確認清單第1項）
2. **Foreign_Score 公式偏離 spec 原定義**：spec 用「外資買超金額 + 持股比例變化」，但目前沒有可靠的成交金額分母或持股比例資料，暫時比照投信邏輯改用「買超張數佔量能比例」，之後接上真實外資持股比例資料要改回來（`chipScore.ts` TODO）
3. **籌碼確認/背離的降級邏輯**：spec 寫「分類降級為蓄勢待發**或**標記籌碼背離」，語意不夠肯定，目前採用較保守的「只標記徽章、不改動 status」，需業務端確認是否要真的降級（`calculateTwDailySignal.ts` TODO）
4. **adjustPrice() 前復權 vs 後復權**：目前假設用前復權，需資料團隊確認（spec 待確認清單第5項）
5. **tw_broker_branch_flow 偵測邏輯（主力券商進駐）未做**：表已建，資料供應商尚未確認（spec 待確認清單第3項）
6. **投信認養偵測、外資階梯加碼、融資融券風險警示**（spec 3.2/3.3/3.5）：這次 A/B/C 範圍都沒有涵蓋，屬於「五、沿用美股版但需微調的功能」和「輔助訊號區」，尚未開發
7. **group_config.json 的 members 清單**：骨架已就緒，需使用者提供實際股票代號清單，優先順序建議照 spec 「熱門概念股排行榜前20名」（AI、半導體、NVIDIA、AI伺服器、CoWoS、重電、AI電力、光通訊…）
8. **PE/PB 本益比/股價淨值比資料源未接**：`calculateValuationPercentile()` 目前是純函式，沒有 `tw_stock_fundamentals` 之類的表，需另外決定資料來源（MOPS？第三方？）
9. ~~沒有真實 TWSE/TPEx OpenAPI 資料~~ **2026-07-04 已接上 TWSE**（見 2.6），~~TPEx（上櫃）仍是缺口~~ **2026-07-09 已用 FinMind 補上**（見 2.8）
10. **趨勢王者重現的籌碼疊加條件**（spec 5.1）、**回測需排除除權息跳空+檢查可否融券**（spec 5.2）：尚未開發（美股版的「Trend Core 選股」本身也還沒做）
11. Benchmark（大盤指數）與個股序列的日期對齊：**美股版**（`run-daily-batch.ts`）仍用陣列長度差推算 index，未修；**台股版**已改用真實日期對照（`tw-daily-batch.ts` 用 `benchmarkDateIndex` Map by date），更精確

### 2.6 台股真實資料源（TWSE，2026-07-04 新完成）
- **資料來源確認**：TWSE OpenAPI 可用，TPEx 新版 OpenAPI 沒有歷史資料（見上方限制第9項）
  - `STOCK_DAY`（個股單月日線，上市股專用，逐月請求，是回填成本的主因）
  - `STOCK_DAY_ALL`（當日全部上市股票快照，一次請求拿全部，給每日增量更新用）
  - `T86`（三大法人各股買賣超日報，一次請求拿當日全部股票，原始單位是股，已換算成張）
  - `MI_5MINS_HIST`（加權指數 TAIEX 歷史，逐月請求，跟個股用同一套邏輯）
  - `BWIBBU_ALL`（本益比/殖利率/股價淨值比快照，client 函式已寫但這次沒接進 Module C，是現成的 PE/PB 資料源候選）
- **架構決策**：TWSE 沒有「一檔股票、日期範圍」的高效歷史 API（不像 Polygon），改用**兩張快取表**：
  - `tw_daily_price`：原始（未還原）日線快取，回填一次後之後每天只補一天，不用重新拉2年
  - `tw_institutional_trading`：只需回填近 ~25 個交易日（chip score/concentration 最多看20日），用「當日全部股票」的 T86 一次請求拿全部追蹤股票的資料，比逐檔請求有效率很多
  - TAIEX 大盤指數做成一筆合成的 `Stock` 紀錄（`ticker="TAIEX"`, `isActive=false`），重用 `tw_daily_price` 存放，不用另開表
- **86 檔台股裡，62 檔確認是上市（TWSE）、23 檔是上櫃（TPEx，暫無歷史資料）、1 檔查無資料**（4573高明鐵，代號可能有誤或已下市，待查）
- `src/lib/marketData/twseClient.ts`：`fetchStockDayHistory`/`fetchTaiexHistory`（回填用）、`fetchAllStocksToday`/`fetchInstitutionalTradingByDate`（每日增量用）、`fetchValuationAllToday`（PE/PB，未接）
- `scripts/tw-backfill.ts`：一次性歷史回填（62檔 x 25個月 ≈ 1550次請求，跑 30-40+ 分鐘，背景執行）
- `scripts/tw-daily-batch.ts`：從 DB 讀回歷史計算訊號（輕量，不打 API），支援指定 ticker
- **已用 2330（台積電）真實資料端到端驗證**：468 天真實日線（2024-07-01 起）、真實三大法人買賣超、技術指標數值合理（ma20=2383/ma50=2311/ma200=1785 多頭排列、RSI=57、ADX=18.2）、reversal_point_date 抓到真實的 2025-12-26 黃金交叉、status="none"（ADX 不到25門檻，正確沒有勉強分類）
- **62 檔全量回填已完成**（中途因網路 ECONNRESET 崩潰過一次，已修復 twseClient.ts 加入重試機制 + tw-backfill.ts 單檔失敗不影響其他股票，之後續跑完成）
- **`tw-daily-batch.ts` 已對 62 檔全量跑過，15 檔有真實戰術分類結果**（5反轉/3蓄勢/7穩健），**1 檔真實觸發 `limitMove` 特殊狀態**（6213聯茂電子，首次用真實市場資料驗證這個邏輯路徑），其餘 46 檔今天是 `none` 或資料筆數不足（4585達明機器人剛上市~183天歷史，還不夠算200MA）
- **修了一個資料完整性 bug**：舊的 `seed:tw-mock-signals` 假資料剛好也用「今天」當日期錨點，跟真實資料的交易日重疊，導致面板一度混雜「真的算出來的股票」跟「剛好日期撞上的舊 mock 資料」（例：6187萬潤，TPEx股，被誤判成當天有真實 pullback 訊號）。已清掉所有「沒有 ≥210 天真實股價資料」股票的舊 `daily_trend_signals`/`tw_institutional_trading` 殘留（清了 59+750 筆），面板現在只會顯示真的有能力追蹤的股票，其餘乾脆不顯示（誠實的空狀態，不是 bug）
- **順手修了一個美股批次的 bug**：`run-daily-batch.ts` 查詢股票時沒有加 `market: "US"` 篩選，因為 `stocks` 表美股台股共用後，會把 86 檔台股代號也拿去問 Polygon（當然問不到，純浪費時間，沒有寫入錯誤資料）；`seedDailySignals.ts` 也順手補了同樣的防禦性篩選
- **美股資料也順便重新整理**：原本停在 2026-07-01（3天沒更新），重跑後更新到 2026-07-02，`daily_trend_signals`（US）從 9 筆增加到 22 筆
- **待辦**：「每日增量更新」腳本（用 `fetchAllStocksToday`+`fetchInstitutionalTradingByDate` 補一天，不用重新回填2年）還沒寫，這次只做了回填 + 從DB算訊號兩支；4573高明鐵確認查無資料（TWSE/TPEx都找不到，代號可能有誤或已下市，待查證）

### 2.7 台股股票池擴大到 386 檔（2026-07-08）

**動機**：使用者發現目前評估三種戰術狀態（反轉雷達/蓄勢待發/趨勢穩健）的台股只有 62 檔（86 檔股票池裡扣掉 23 檔 TPEx 上櫃 + 1 檔查無資料），要求擴大到「所有上市上櫃股票」。確認後範圍縮小為：**只擴 TWSE 上市股（TPEx 上櫃股仍無歷史資料源，維持排除）**、**先擴到數百檔熱門股（而非全市場 ~1368 檔），依市值排名取新增前 300 大**（避免一次回填全市場的時間成本）。

**選股方法**：
1. 抓 `t187ap03_L`（TWSE 上市公司總表，含產業別代碼、已發行股數）+ `STOCK_DAY_ALL`（當日收盤價），算 `市值 = 已發行股數 × 收盤價`
2. 排序後排除原本已在股票池的 87 檔（含 TAIEX），取市值前 300 大新股票（整體排名約 #14~#359，因為前面部分已在既有池中）
3. 抽樣驗證：2330 台積電市值排名 #1，符合預期，方法可信

**產業分類擴充**：原本只有 8 個手選熱門板塊（半導體/電腦及週邊/電子零組件/金融/塑膠/鋼鐵/航運/通信網路），這次補上 TWSE 官方剩餘 25 個產業別代碼（水泥/食品/紡織纖維/電機機械/電器電纜/玻璃陶瓷/造紙/橡膠/汽車/建材營造/觀光餐旅/貿易百貨/其他業/化學/生技醫療/油電燃氣/光電/電子通路/資訊服務/其他電子/綠能環保/數位雲端/運動休閒/居家生活/存託憑證），**分類代碼與名稱取自 TWSE ISIN 分類查詢頁的官方下拉選單**（`isin.twse.com.tw/isin/class_i.jsp?kind=1`），不是用樣本公司名稱亂猜的，共 33 個板塊。

**歷史回填深度決策**：訊號計算需要至少 210 個交易日（200MA 暖身期，`MIN_BARS_REQUIRED`），既有全量回填腳本預設 25 個月（~500 交易日）緩衝較多；這次 300 檔一次性回填，把 `scripts/tw-backfill.ts` 改成可用第二個 CLI 參數覆寫回填月數（預設值不變，不影響既有腳本行為），這次跑 **13 個月（~247 交易日）**，仍遠超過 210 天門檻，把一次性回填時間從預估 ~3.6 小時砍到約 ~1.5 小時。

**執行結果**（本地 + production 都跑過，流程一致）：
- Seed：34 個台股板塊（9 舊 + 25 新）、387 檔台股（87 舊 + 300 新，含 TAIEX），386 檔 `isActive=true`
- 回填：300 檔全部成功（0 失敗），三大法人資料 9047 筆寫入
- 訊號批次：386 檔裡約 40 多檔進入三種戰術狀態分類（含 limitMove），200~300+ 檔為 `none`（不符合任何狀態門檻，誠實顯示為空，不是 bug），約 40 檔因新股上市不滿 210 天被跳過
- PE/PB：360 檔寫入，26 檔查無資料（`BWIBBU_ALL` 快照沒有涵蓋，可能是新股或特殊股種）
- **已知殘留問題**：跑完後有少數幾檔（本地2檔、production 8檔，跑完 `tw-daily-update.ts` 收斂後降到1檔）最新交易日比全域最新日期慢 1-3 天，跟 2.6 節記錄過的「TWSE 個別股票資料更新速度不一致」是同一種已知現象（不是這次新增的 bug），會隨著每日排程自動追上，未特別處理

**其他順手完成**：`ValuationSidePanel.tsx`（Module C 供應鏈估值比較的成員清單表格）補上公司名稱顯示，原本只有代號（`GroupValuationMember.companyName` 資料本來就有，純顯示層修改）

**部署插曲**：這次推上去的程式碼變更（含前述公司名稱顯示）發現 Zeabur 沒有自動重新部署——原因不明（GitHub 有收到 push，但 Zeabur 後台完全沒有新的部署紀錄），使用者手動去後台觸發才成功部署。**這件事之後每次 push 完都要留意**，不能假設 Zeabur 的 GitHub auto-deploy 一定會自動觸發，需要使用者自己去後台確認/手動觸發。

### 2.8 上櫃（TPEx）股票歷史資料缺口補上（2026-07-09，用 FinMind）

**背景**：2.6 節記錄過的長期已知限制——TWSE 官方 API 沒有上櫃股資料，TPEx 自己的 OpenAPI（`tpex.org.tw/openapi/`）查過 swagger 規格確認全部端點都是「當日快照」、沒有日期區間查詢參數，舊版有歷史功能的 CSV 下載端點雖然這次重測不再被 Cloudflare 擋（回應 200），但回傳資料是空的（可能需要額外參數或改用 POST，沒有深究）。股票池擴大到 386 檔後，一直卡在 mock 資料的上櫃股數量累積到 24 檔（含之前查無資料的 4573 高明鐵）。

**解法**：找到 [FinMind](https://finmindtrade.com)（開源金融資料 API，GitHub 上有維護），實測確認：
- `TaiwanStockPrice` 資料集明確涵蓋「上市、上櫃、興櫃」，且是「一檔股票、任意日期區間」單次請求就拿到全部（不像 TWSE `STOCK_DAY` 要逐月請求），24 檔上櫃股回填只要 24 次請求就能拿到近 2 年（504 個交易日）歷史，幾秒內跑完
- `TaiwanStockInstitutionalInvestorsBuySell`（三大法人買賣超）、`TaiwanStockPER`（PE/PB）也都涵蓋上櫃股，一樣支援日期區間查詢
- 免費不需註冊/API key：300 次/小時；官網說明註冊後可提升到 600 次/小時
- 只拿來補上櫃股這塊缺口，完全不動現有 TWSE 上市股那一套邏輯（風險較低的做法）

**新增/修改的檔案**：
- `src/lib/marketData/finmindClient.ts`（新）：`fetchFinMindStockPrice`、`fetchFinMindInstitutionalTrading`、`fetchFinMindLatestValuation`
- `scripts/tpex-backfill.ts`（新）：一次性回填，自動抓出「目前完全沒有 `tw_daily_price` 資料」的 TW 股票（也可指定 ticker），寫進跟 TWSE 上市股共用的同一組表（`tw_daily_price`/`tw_institutional_trading`），下游訊號計算完全不用改
- `fetchTwValuationSnapshot.ts`：TWSE `BWIBBU_ALL` 快照裡沒中的股票（幾乎都是上櫃股），改用 FinMind 逐檔查最新 PE/PB 補上
- `runTwDailyUpdate.ts`（每日排程用）：TWSE `STOCK_DAY` 對上櫃股會回傳空資料（不是錯誤），改用 FinMind 抓近10天取最新一筆補上，三大法人買賣超也一樣用 FinMind 逐檔補（TWSE 的 T86 沒有上櫃股），確保上櫃股之後每天會持續更新，不會回填完就再度變成舊資料

**執行結果**（本地 + production 都跑過）：
- 回填：24 檔全部成功，0 失敗，0 查無資料
- 訊號批次：「資料不足（<210天）」從 41 檔降到 17 檔（差額 24 剛好對應這批上櫃股）
- PE/PB：可寫入數從 360 提升到 383（386 檔裡只剩 3 檔查無資料）
- production API 驗證：3498 陽程科技（上櫃股）出現在正式站「反轉雷達」分類清單，確認資料面到前端全部打通

### 2.9 股票池收斂成「科技類股 + 金融股」，用使用者提供的產業分類清單強化資料品質（2026-07-09）

**背景**：使用者提供一份詳細的「台灣純科技股清單」（`taiwan_pure_tech_stock_universe_2026`），5 大分類（半導體先進製程/AI伺服器與硬體基礎建設/被動元件與連接器模組/次世代網通與矽光子CPO/關鍵利基科技）、22 個子分類，每檔股票附具體「角色」描述，比我們自己分次拼湊的分類更嚴謹精確。使用者要求：(1) 用這份清單強化現有分類與股票池正確性，(2) 移除 `group_config.json` 裡完全沒被程式碼使用的 `group_concepts`（台灣集團+國際供應鏈），(3) 把戰術分類的股票池收斂成「科技類股 + 金融股」，移除傳統產業。

**資料品質把關（重要）**：清單直接拿去用之前，先用 FinMind 的 `TaiwanStockInfo` 逐一驗證全部 130 檔代號/名稱是否對得上官方登記資料，抓出 **4 個代號錯誤**（不是每個代號都照抄，避免把錯的資料帶進資料庫）：
  - 均豪（均豪精密工業）清單寫 2421，但 2421 其實是建準電機（已知），均豪真實代號是 **5443**
  - 聯陽（聯陽半導體）清單寫 3041，但 3041 其實是揚智科技，聯陽真實代號是 **3014**
  - 信昌電（信昌電子陶瓷）清單寫 2407，這個代號根本不存在，真實代號是 **6173**
  - 凌華（凌華科技）清單寫 6160，但 6160 其實是欣技，凌華真實代號是 **6166**

**執行內容**：
1. **新增 40 檔清單裡尚未追蹤的股票**到 `seedTw.ts`（130 檔扣掉已追蹤的 88 檔、代號修正後又少 2 檔重複），公司全名查自 TWSE `t187ap03_L` / TPEx `mopsfin_t187ap03_O` 官方名冊，`industry` 欄位直接用清單的角色描述
2. **91 檔已追蹤且清單裡也有的股票**，`industry` 欄位從原本的粗略分類（如「IC設計」）換成清單的具體角色描述（如「PC/NB 輸出入控制 IC 龍頭 / 穩健配息」）
3. **`group_config.json` 重寫**：用清單的 5大類/22子分類取代舊有的 `AI科技/半導體/光通訊/資料中心/被動元件/工業電腦/電子科技` 7 個類別（新架構更嚴謹），保留不受影響的 `機器人/記憶體儲存/面板顯示/通訊航太/電動車/能源/景氣循環/金融消費/ETF` 9 個類別不變；`group_concepts` 整個刪除（`groupConfig.ts` 的 `GroupConfig` 型別也同步移除該欄位）
4. **股票池收斂**：`seedTw.ts` 新增 `NON_TECH_SECTOR_CODES`（水泥/食品/紡織/鋼鐵/航運/建材/觀光餐旅/貿易百貨/汽車/化學/油電燃氣/橡膠/玻璃陶瓷/造紙/電器電纜/運動休閒/居家生活等17個板塊）在 seed 時動態算 `isActive=false`（軟移除，歷史資料保留，之後要恢復隨時可以，跟 TAIEX 的做法一樣）；官方分類本身混雜科技與非科技股的 `TW20`（其他業）、`TW91`（存託憑證）改成逐檔判斷（例：保留 8033雷虎科技/9105泰金寶科技，移除 910322康師傅控股/9933中鼎工程等）；使用者確認「生技醫療業/綠能環保/電機機械」算科技類保留；新增/更新的股票即使官方分類落在排除板塊（例如 2231為升電裝、1773勝一化工），也用逐檔 `isActive: true` 覆寫強制保留，因為它們明確在使用者的科技股清單裡
5. **結果**：427 檔台股裡 **320 檔啟用（科技+金融）、107 檔軟移除**（非科技傳統產業）

**意外插曲：抓到一個 18+ 小時的資料庫連線卡死 bug**：對 production 跑 40 檔新股回填時，過程中卡住完全沒有錯誤訊息，隔了一段時間才發現（用 `ps -p <pid> -o etime` 比對進度才驚覺卡了超過18小時）。根本原因跟先前 `fetch()` 沒設 timeout 那次是同一種模式，但這次是資料庫連線側：`pg.Pool`（Prisma 的 driver adapter）預設沒有 `statement_timeout`，長時間執行的腳本連到遠端 production DB，連線中途斷掉的話，pending 的 query 會永遠卡住、不會拋錯也不會 timeout。已修正 `src/lib/prisma.ts`，`PrismaPg` 建構子加上 `statement_timeout: 30_000`、`connectionTimeoutMillis: 10_000`、`idleTimeoutMillis: 30_000`。中斷點之後的 7 檔股票重新回填，這次順利跑完沒再卡住。

**執行結果驗證**（本地 + production 都跑過，並在正式站確認）：
- Seed：427 檔台股（87舊 + 300舊擴充 + 40新），320 檔 `isActive=true`
- 40 檔新股回填：16 檔 TWSE（`tw-backfill.ts`）+ 24 檔 TPEx（`tpex-backfill.ts`）全部成功
- 訊號批次 + PE/PB：新股正確進入分類（例：3265台星科=reversal、6121新普科技=pullback）
- production 驗證：`/tw/stock/2330` 的供應鏈估值比較面板正確顯示新分類名稱「晶圓代工與重權值」（確認 `group_config.json` 重寫已部署上線）；`/api/sector-trends` 確認新股票（6121新普科技等）出現在戰術分類清單

### 2.10 首頁大改版：板塊下拉選單、PE/PB比較表、熱圖、資金流動折線圖、籌碼領先觀察名單（2026-07-09）

**日期碎片化 bug 修正**：使用者回報「三個戰術區塊股票很少，有些甚至沒有」，查出來不是真的股票少，是查詢邏輯的 bug——`/api/sector-trends` 原本用「嚴格等於全域最新交易日」篩選，320+ 檔股票裡只要有 1 檔資料比其他人新（TWSE逐檔查詢天生會有1-2天落差），其餘幾百檔全部從面板消失（親眼在production看到320檔裡只剩1檔對得上日期）。改成「每檔股票自己最新一筆訊號」（`distinct: ['stockId']` + `orderBy tradeDate desc`），只要求在7天內，不要求跟其他股票同一天。修好後本地測試從幾乎全空回升到8/10/10（後兩欄還頂到顯示上限）。

**板塊改用 group_config.json theme_name**：原本首頁「板塊」篩選是 TWSE 官方產業別（`sector_mapping`），改成 `group_config.json` 的 43 個 theme_name，更貼近使用者實際想篩的供應鏈/概念族群。因為 theme 只涵蓋部分股票（見下方缺資料股票段落），額外加「未分類」虛擬選項，「全部」選項維持不限縮範圍。篩選 UI 也從按鈕列改成原生 `<select>` 下拉選單。

**選了板塊後顯示 PE/PB 估值比較表**：新增 `/api/theme-valuation`，重用個股詳情頁「供應鏈估值比較」的 `computeGroupValuation()` 邏輯與資料，把重複的表格 JSX 抽成共用元件 `GroupValuationTable`。

**板塊熱圖**：新增 `/api/theme-heatmap`，一次算出全部43個theme的5/10/20日族群平均報酬率，做成可捲動的表格（`max-h-80 overflow-y-auto` + sticky表頭），點列可直接篩選該板塊。

**板塊資金流動折線圖**：新增 `/api/theme-flow`，以 group_config.json 的14個大分類（比43個theme少很多，才畫得清楚）為單位，算過去20個交易日的族群平均累積報酬指數時間序列，用純手刻 SVG 折線圖呈現（沒有加圖表函式庫依賴），可點圖例隱藏/顯示個別分類線、hover看當天各分類數值。

**發現並補上 24 檔缺資料的股票**：使用者回報 3491/8088/5351/1789 等股票在供應鏈估值比較裡沒有資料，查出來是這些代號在 `group_config.json` 某些 theme 的 members 清單裡（來自最早期使用者提供的概念股清單），但當初從沒被加進 `stocks` 主檔，導致 `computeGroupValuation()` 對這些代號回傳全 null。全面掃描抓出 29 檔類似情況，其中 5 檔是 ETF（0050/0056/00878/00919/00929，我們的資料模型沒有ETF支援，PE/PB/基本面完全不適用，列為已知缺口不處理），另外 24 檔是真股票，用 FinMind 交叉驗證代號正確性後全部補進 `stocks`（18檔TWSE + 6檔TPEx），本地+production都完成回填。

**新增「籌碼領先」第四類觀察名單**：使用者提出財經問題「技術面OK時，籌碼有沒有可能還沒跟上」，討論後決定把這個洞察做成功能——抓「技術面尚未觸發任何戰術分類（本來的status="none"，完全不會被顯示）、但籌碼集中度已經加速轉強」的股票。判斷條件：`chipMomentum="strengthening"`（集中度5日>10日>20日且5日>0，代表連續三個窗口都在加速）+ `chipScore>=60` + `chipConcentration5>=1%`。門檻**先用 `scripts/validate-chip-leading.ts` 對本地真實資料驗證過**才正式做成功能（344檔追蹤股票，244檔當天是none，45檔符合條件，抽樣看訊號品質合理，非任意數字）。

技術實作：`daily_trend_signals` 原本status="none"的訊號完全不會寫入資料庫（省空間，但也代表沒辦法查詢），這次新增 `TrendStatus` enum 值 `chipLeading`（Prisma migration `20260709140941_add_chip_leading_status`，純新增列舉值不影響既有資料），讓符合條件的「none」訊號改用這個新狀態寫入，複用既有的 upsert 邏輯不用改批次腳本主體。因為只是籌碼面訊號、少了技術面確認，可信度天生較低，UI上刻意跟主要三欄拉開視覺份量（虛線邊框、「⏳籌碼領先·待確認」標題，放在三欄下方而非並列第四欄）。

**其他順手完成**：
- 公司名稱顯示統一移除「股份有限公司」尾綴（`stripCompanySuffix()`，只影響顯示，DB存的還是全名）
- PE/PE百分位/PB/近20日/落後股標記，以及三個戰術欄位的選股條件，都加上 hover「？」說明（`InfoTooltip` 元件，純CSS hover不用JS事件）

**執行結果**（本地+production都跑過，並在正式站逐項驗證過）：
- `chipLeading` 訊號：production 跑出20檔進入籌碼領先觀察名單（例：微星科技 chipScore=95.3、兆豐金 92.5）
- 24檔缺資料股票補齊後，`/api/theme-valuation` 正確回傳真實 PE/PB（例：3491昇達科技 PE=138.95、8088品安科技 PE=21.62）
- production 逐項確認：板塊dropdown、PE/PB表格、板塊熱圖、資金流動折線圖、籌碼領先名單、公司名稱簡化、hover說明，全部正常顯示

（註：2.10之後、本節之前，還有回測引擎/門檻校正、月營收、MA5>MA10>MA20訊號、產業鏈訊號燈號等功能，這份文件尚未補上對應章節，之後有空再補。）

### 2.11 YouTube財經頻道「網紅視角」：頻道抓取＋LLM解析＋個股交叉驗證（2026-07-13）

**目標**：抓取3個台股財經YouTube頻道（理財達人秀EBCmoneyshow、游庭皓的財經皓角、Gooaye股癌）的內容，用LLM解析出提到的個股、看多看空立場、對大盤的看法；把影片提到但系統還沒追蹤的個股加進資料庫；並把每支被提到股票的影片情緒和系統當下的TrendStatus分類做交叉比對，找出「網紅已經看多但系統還沒亮燈」的落差案例。

**實測驗證過的關鍵事實**：新影片清單用頻道RSS feed（`https://www.youtube.com/feeds/videos.xml?channel_id=...`）就能拿到，不需要YouTube Data API v3 key；3個頻道裡只有游庭皓有自動字幕，理財達人秀和股癌完全沒有字幕，必須語音轉文字——這是使用者明確選擇的架構決策點：不用付費雲端STT（OpenAI/Groq），改用GitHub Actions runner跑開源faster-whisper模型（`small`，int8），免費但受GH Actions分鐘數限制、非即時。

**技術實作**：
- Schema新增 `YoutubeVideo`/`YoutubeStockMention` 兩張表 + `TranscriptSource`/`MentionSentiment`/`MentionAgreement` 三個enum（migration `20260713131014_add_youtube_mentions`）
- `src/config/youtubeChannels.ts`：3個頻道的固定清單（比照group_config.json的做法，少量參考資料用static config不建DB table）
- `src/lib/youtube/fetchChannelRss.ts` + `runYoutubeDiscovery.ts` + `/api/cron/youtube-discovery`：RSS掃描新影片
- 新增獨立的 `.github/workflows/youtube-transcribe.yml`（Python + yt-dlp + faster-whisper，跟其他cron job用途差很多特別拆開）+ `scripts/youtube-transcribe.py`：字幕優先，沒字幕才下載音訊跑Whisper，結果回傳給 `/api/youtube/ingest-transcript`
- `src/lib/youtube/parseTranscript.ts`：這個專案第一次引入LLM API（`@anthropic-ai/sdk`，新增`ANTHROPIC_API_KEY`），用forced tool-use結構化輸出解析逐字稿
- `src/lib/youtube/resolveStockMention.ts`：個股名稱/代號解析，只有「唯一明確匹配」才自動insert新股（US個股絕不自動新增，模糊/多筆候選留白交人工確認）；`finmindClient.ts`新增`fetchFinMindStockInfo()`
- `src/lib/marketData/backfillSingleTwStock.ts`：新股自動新增後必須立即單股回補歷史價格/法人資料，否則`runTwDailyBatch`（需≥210天資料）和`runTwDailyUpdate`（只碰已有價格歷史的股票）永遠不會處理這支新股
- UI：`/tw`首頁「網紅視角」區塊 + 個股detail頁「近期媒體提及」面板

**交叉驗證語意**：`TrendStatus`完全沒有看空分類，所以video情緒=bearish/neutral一律`noData`；bullish時，系統當下有訊號=`agree`，沒有訊號=`aheadOfSystem`（最有價值的案例，不叫`disagree`避免誤導成系統判斷錯誤）。

**本地驗證過程中發現並修正的bug**：
1. FinMind的`TaiwanStockInfo`同一個ticker常有多筆列（產業分類歷史變更快照，例如某股票曾是「半導體業」後來改「電子工業」），不去重的話`resolveStockMention`會誤判成「查到多筆不同候選」而放棄自動解析——修成依`date`取最新一筆去重。
2. 更關鍵的發現：FinMind的公司註冊資料裡有些ticker（實測案例：3614誠致）查得到公司名稱/產業別，但TWSE和FinMind都沒有任何實際交易價格歷史（可能是下市或註冊未實際掛牌）。原本的設計只要FinMind比對到唯一候選就自動insert並設`isActive:true`，這種案例會插入一筆永遠不會有資料、系統也永遠不會處理的死股票。修正：新股insert後立即嘗試回補，若拿回0筆價格資料，自動把該股票`isActive`設回`false`，避免弄髒追蹤清單。

**執行結果驗證**（本地，`ANTHROPIC_API_KEY`未設定所以LLM解析這段沒有真的跑，其餘全部驗證過）：
- `npm run build`成功，`tsc --noEmit`/`eslint`全部乾淨
- 呼叫`/api/cron/youtube-discovery`：3個頻道共發現45支新影片，正確寫入`youtube_videos`
- 手動跑`scripts/youtube-transcribe.py`的核心流程：游庭皓一支影片走字幕路徑成功（10613字），理財達人秀一支39秒短片走Whisper路徑成功（231字），都正確POST回`/api/youtube/ingest-transcript`並存入DB（`transcriptSource`分別為`caption`/`whisper`）
- LLM解析因為沒有API key會fire-and-forget失敗，但有正確被catch記錄、不影響transcript已經存好這件事
- `resolveStockMention`直接單元測試：ticker精確匹配、公司名稱比對（含股份有限公司尾綴正規化）、查無資料、US股不自動新增、FinMind唯一候選自動新增（含上述bug修正後的驗證）都各自測過
- `/tw`和`/tw/stock/2330`頁面確認渲染出「網紅視角」/「近期媒體提及」新區塊

**部署前使用者需要手動處理**：Zeabur設定新環境變數`ANTHROPIC_API_KEY`（這個功能第一次用到LLM API）。

### 2.12 部署上線後發現：GitHub Actions的IP被YouTube反機器人機制擋下來，改成Docker+Zeabur跑（2026-07-14~15）

部署後實測，discovery（RSS）正常運作，但`scripts/youtube-transcribe.py`在GitHub Actions runner上一律失敗：`ERROR: [youtube] ...: Sign in to confirm you're not a bot`。這是yt-dlp社群裡常見的問題——YouTube會針對雲端/CI的IP範圍（尤其GitHub Actions，因為太多公開repo拿它做類似爬取）加強反機器人檢查。

**依序試過兩種免費繞過方式，都沒解決：**
1. **Cookies認證**：從備用Google帳號匯出cookies.txt，存成GitHub secret `YOUTUBE_COOKIES`，`scripts/youtube-transcribe.py`帶著跑（`cookiefile`選項）。第一次只匯出了`.youtube.com`網域（漏了`.google.com`底下的關鍵登入驗證cookies），補上後兩個網域都有了，還是一樣的錯誤。
2. **偽裝手機App用戶端**：yt-dlp的`extractor_args: {youtube: {player_client: ["android","ios","web"]}}`，繞過網頁版client需要的PO token驗證，跟cookies一起加上去，還是被擋。

**結論**：GitHub Actions這個特定服務的IP被鎖得比cookies/client偽裝能解的範圍更嚴格。跟使用者討論後，決定改成在Zeabur的container上直接跑yt-dlp+faster-whisper（原本選GitHub Actions就是為了不要讓這個CPU密集的工作跟正式站搶資源，這次是已知取捨、使用者知情後接受的風險）。

**技術實作**：
- 新增repo根目錄`Dockerfile`（Zeabur偵測到Dockerfile會自動改用Docker建置，不用額外設定）：`node:22-slim`基底，裝`python3`/`python3-venv`/`ffmpeg`，Python套件裝在venv裡（Debian新版系統Python的PEP668限制，不能直接pip install），`yt-dlp`+`faster-whisper`+`requests`
- 本地驗證：暫時移除`.env`後跑`next build`跟`prisma generate`都成功（這個專案所有頁面都是`force-dynamic`，不需要build time連DB），降低Docker build階段失敗的風險（沒辦法在這個環境直接跑`docker build`測試）
- 新增`src/app/api/cron/youtube-transcribe/route.ts`：cron-authorized，用Node的`child_process.spawn`跑`python3 scripts/youtube-transcribe.py`，APP_URL改指向`http://127.0.0.1:$PORT`（同一個container內部呼叫，不用繞出去外部網址），fire-and-forget回傳202
- `.github/workflows/daily-batch.yml`：`youtube-transcribe` job改成單純curl觸發這支新端點（跟其他cron job一樣的模式），移除原本`youtube-transcribe.yml`裡一大段Python/yt-dlp/faster-whisper/cookies安裝設定（整個獨立workflow檔案刪除）
- `scripts/youtube-transcribe.py`的cookies/player_client邏輯保留（沒有害處，萬一Zeabur的IP之後也被盯上還能當備案），但不再是必要條件

**部署後待驗證**：Zeabur用Dockerfile建置有沒有成功、yt-dlp在Zeabur的IP上是否真的不會被擋、faster-whisper轉錄會不會明顯拖慢正式站回應速度。

**驗證結果（2026-07-15）**：Docker建置成功、網站沒中斷，但**Zeabur的IP一樣被YouTube擋**（同樣的"Sign in to confirm you're not a bot"錯誤），而且**有無字幕都一樣被擋**——證實反機器人檢查發生在yt-dlp判斷「這支影片有沒有字幕」之前更上游的資訊擷取階段，不是字幕/音訊個別被擋。查資料才發現：YouTube從2024-2026開始針對某些用戶端強制要求**BotGuard attestation + PO Token**，這是比cookies更新一層的驗證機制，單純cookies或偽裝用戶端已經不夠。

**改用`bgutil-ytdlp-pot-provider`**（yt-dlp官方PO Token指南推薦的方案）：一個Node.js寫的本地HTTP server（預設監聽127.0.0.1:4416）負責產生PO Token，搭配對應的yt-dlp python plugin（`pip install bgutil-ytdlp-pot-provider`）。Dockerfile新增：clone `Brainicism/bgutil-ytdlp-pot-provider`（pin在1.3.1版）、`npm ci && npx tsc`建置出`server/build/main.js`；新增`docker-entrypoint.sh`在背景啟動這個provider server後再用`exec npm run start`跑主服務（兩個服務共用同一個container）。本地測試過（clone+build+啟動server+`yt-dlp -v`確認plugin正確抓到`bgutil:http-1.3.1 (external)`）沒問題，但因為本地IP本來就沒被擋，沒辦法在本地驗證這是否真的解決YouTube那邊的封鎖，要等部署後才知道。

**PO Token也沒解決（2026-07-15）**：部署後實測，`bgutil` provider server確認成功啟動（log印出"Started POT server (v1.3.1)..."），Zeabur container內部網路也正常（python腳本能正常抓pending清單、回報結果），但yt-dlp還是被擋，包含**有字幕的影片也一樣被擋**——證實反機器人檢查發生在yt-dlp判斷「這支影片有沒有字幕」之前更上游的資訊擷取階段。額外測了「每支影片間加5-10秒隨機延遲、只測3支」排除是頻率觸發的可能性，結果一樣全部立刻失敗。至此cookies、client偽裝、換平台（GitHub Actions→Zeabur）、PO Token、降低頻率，5種免費方法全部確認無效，指向IP本身的名聲已經被列入比「缺Token」更嚴重的封鎖層級，不是技術手段能解的（yt-dlp的issue tracker上也有其他人回報同樣結論：換一個新IP問題就消失了）。

### 2.13 改用Podcast RSS取代YouTube+yt-dlp（2026-07-15）

使用者提出「這3個節目是不是也有Podcast版本」——查證後發現**三個節目都有官方Podcast版本，且內容/主持人相同**：
- Gooaye股癌：SoundOn平台，`https://feeds.soundon.fm/podcasts/954689a5-.../xml`，679集（股癌本身就是以Podcast起家的節目）
- 游庭皓的財經皓角：SoundCloud平台，集數標題跟YouTube版本完全一致，確認是同一節目
- 理財達人秀（EBC）：Podcast品牌名稱是「兆華與股惑仔」，主持人就是理財達人秀主持人李兆華本人，同樣的股市/產業內容

實測Podcast的MP3是直接放在Backblaze B2 + Cloudflare CDN（SoundOn）或SoundCloud自家CDN上，一般HTTP GET就能下載，沒有任何反爬蟲機制——這代表可以完全移除yt-dlp/cookies/PO Token/代理這整條路線，改成單純的「抓RSS + 下載MP3 + faster-whisper」。

**技術實作**：
- Schema：`YoutubeVideo`新增`audioUrl`欄位存MP3下載連結（migration `20260715150256_add_youtube_video_audio_url`）；`channelId`/`videoId`欄位沿用原名但語意改成「節目slug」/「episode guid」，避免大改schema/API路徑
- `src/config/youtubeChannels.ts`：`channelId`改成內部slug（`ebc-moneyshow`/`yutinghao-finance`/`gooaye`），新增`podcastFeedUrl`
- `src/lib/youtube/fetchChannelRss.ts`：整個重寫，從YouTube的Atom feed格式（`<entry>`/`<yt:videoId>`）改成標準Podcast RSS格式（`<item>`/`<guid>`/`<enclosure url="...">`），本地測試過三個真實feed都正確解析
- `scripts/youtube-transcribe.py`：整個簡化，移除yt-dlp/cookies/extractor_args/字幕判斷邏輯，改成`requests.get(audio_url, stream=True)`直接下載MP3再丟給faster-whisper，程式碼行數少了一半以上
- `Dockerfile`：移除`git`、yt-dlp、bgutil-ytdlp-pot-provider整套建置步驟，移除`docker-entrypoint.sh`（不用再背景啟動PO Token provider），改回單純`CMD ["npm","run","start"]`

**驗證**：本地真的下載一集股癌實際節目（53MB MP3）並完整跑完faster-whisper轉錄，耗時約18分鐘（55分鐘音訊，約3.1倍實時速度，跟預期的small model在CPU上的速度吻合），輸出可讀的繁中逐字稿，確認整條pipeline技術上可行。因為改用Podcast RSS完全不碰YouTube，理論上不會再遇到反機器人問題，實際效果待部署後在production驗證。

**部署後發現更嚴重的問題（2026-07-15夜間）**：反機器人問題確實解決了（Podcast MP3能正常下載），但**跟正式站共用Zeabur container這件事本身直接造成正式站當機**——先是丟37集一次處理，網站完全無回應（連Zeabur後台的重啟/看log都連不上，回報`Please try again later`）；使用者手動重啟後，改成一次只處理1集、Whisper限制1個CPU執行緒再測，網站還是整個卡死超過10分鐘。這代表這個container的CPU資源遠比預期緊繃，不是「跑太多集」的問題，是「同一個container裡有任何faster-whisper在跑」就會讓Next.js的事件迴圈完全被餓死。

**緊急處理（使用者當時已就寢，明確授權自行處理不用再確認）**：
1. 刪除`Dockerfile`+`.dockerignore`，讓Zeabur恢復成原本的自動偵測Node建置（不再需要Python/faster-whisper跑在這個container上）
2. 刪除`src/app/api/cron/youtube-transcribe/route.ts`（原本在Zeabur container內用child_process跑轉錄腳本的端點，不再需要）
3. 轉錄工作**搬回GitHub Actions**（恢復獨立的`youtube-transcribe.yml`，內容跟2026-07-13最早的版本一樣，只是把yt-dlp換成單純`requests.get()`下載Podcast MP3）——現在內容來源已經不是YouTube本身，當初從GitHub Actions搬去Zeabur的理由（yt-dlp被YouTube反機器人機制擋）已經不存在，搬回去GitHub Actions同時解決「不被擋」和「不跟正式站搶資源」兩個問題
4. `scripts/youtube-transcribe.py`：拿掉Zeabur專用的`MAX_VIDEOS_PER_RUN=1`和`cpu_threads=1`限制，恢復成drain整個pending佇列的設計（GitHub Actions有獨立2 vCPU，不用像跟正式站共用container那樣保守）

推送emergency revert後，Zeabur站台恢復時間比預期久很多（超過20分鐘持續無回應），懷疑跟這個session稍早就記錄過的「Zeabur自動部署不穩定」問題有關，可能需要人工到後台確認部署狀態或手動觸發Redeploy。

---

### 2.14 選股清單支撐/壓力+法人成本欄位改用圖示、新增底部反轉型態偵測（2026-08-20）

**UI優化**：`TrendTable.tsx`的「支撐/壓力」「外資/投信成本」兩欄原本用文字標籤（壓力/支撐/外資/投信）+數字，格子擠、不好讀。改成圖示（`ArrowUpToLine`/`ArrowDownToLine`/`Globe`/`Landmark`）取代文字標籤，站上壓力/跌破支撐時數字變色加粗取代原本額外一行文字，欄位從3行縮成2行，表頭加`InfoTooltip`圖例。

**新增「底部出現」分類**：使用者看盤軟體上常見的兩種打底型態——頭肩底（左肩-頭部-右肩三個轉折低點，突破頸線確認）、N字底（第1腳-反彈高點-第2腳，突破反彈高點確認）。技術上跟現有5個籌碼流分類不同（`trustTurnBuy`等）：不是`status`欄位的某個值，是獨立於籌碼流的新欄位（`bottomPatternType`/`Stage`/`Description`/`TargetPrice`），一檔股票可能同時符合逢低布局又在走頭肩底，兩者不互斥。UI上一樣當成第6個tab放在逢低布局後面（`sectorTrendsQuery.ts`的`TacticalStatus`型別特別處理這個「假tab」，過濾條件是`bottomPatternStage`不是null不是`status===mode`）。

只在型態主體已成形（N字底第2腳、頭肩底右肩都已確認）才會有輸出，分兩階段：`nearBreakout`（即將突破）/`confirmed`（已突破確認），使用者確認過要兩階段都收、用狀態描述區分，不是只收已突破的。

**實作**：`swingPoints.ts`（N日樞紐法找轉折點，PIVOT_CONFIRM_DAYS=8天）→`detectBottomPattern.ts`（兩種型態的偵測邏輯+目標價量測移動法）→接進`calculateTwDailySignal.ts`（跟籌碼流分類平行跑，互不影響）→`runTwDailyBatch.ts`調整skip邏輯（原本status="none"整筆不寫DB，現在如果有偵測到底部型態還是要寫，只是status維持"none"——`TrendStatus` enum這次也新增了"none"這個值，第一次真的把它寫進資料庫，過去只是TS-only的哨兵值）。

**參數校準**：第一版用MIN_BOUNCE_PCT=5%等寬鬆容忍度，實測對278檔真實股票（用各股最新可查到的價格歷史）掃描命中率高達22%，明顯太鬆（一般股票在120天窗口內隨便一次正常回檔反彈就會超過5%，不是有意義的型態訊號）。調整：PIVOT_CONFIRM_DAYS 5→8、MIN_BOUNCE_PCT 5%→12%、MIN_HEAD_DEPTH_PCT 2%→5%，並新增「型態起點之前必須有明顯更高的轉折高點」的檢查（確認這是真的「跌了一段之後在打底」，不是盤整或上升趨勢中段的正常拉回）——命中率降到約10%。這些容忍度都是主觀判斷不是backtest出來的最佳參數，跟其他「效果未驗證」分類一樣誠實標註，未來如果實測誤判率仍偏高可以再調。

**驗證**：合成資料涵蓋兩種型態×兩階段+3種反例（破前低/單純下跌/反彈幅度不足）共7個案例全數通過；真實資料跑`scripts/tw-daily-batch.ts`對6672騰輝電子-KY實際算出N字底已突破確認（目標價362.4元），確認DB寫入（status="none"但底部型態欄位有值）跟UI渲染（截圖驗證亮/暗模式）都正常。

---

### 2.15 個股頁圖表整合+營收/同業比較擴充+每日異動修正（2026-08-21）

**每日異動修正**：`describeDailyDiff.ts`的戰術分類轉換描述（投信轉買/投信外資合買等）原本只有股數變化的觸發原因，沒有價格，跟支撐壓力突破/法人成本翻轉兩類事件的描述不一致（那兩類都有「今天收盤價X元」）。`CategoryTransition`加`price`欄位，所有轉換描述統一補上「今天收盤價X元」開頭。

**個股頁「股價走勢」+「三大法人」整合**：使用者反映籌碼影響價格、兩者連動，分開看不好對照。`PriceTrendChart.tsx`重寫：加MA5/10/20（用`sma()`對完整歷史序列算，不是切完區間才算，確保短區間如「1個月」的第一天MA20還有前面19天真實資料可用）+ 下方疊加三大法人合計買賣超柱狀圖，共用同一個x軸/區間切換/hover游標。原本獨立的「三大法人」分頁保留（看外資/投信/自營個別拆分細節用），「股價走勢」分頁升級成整合總覽視圖。

**營收面板**：標題「月營收」→「營收」；單位驗證——`revenue`欄位存官方原始單位「千元」（schema註解＋monthlyRevenueClient.ts解析TWSE `t187ap05_L`都是這個假設），直接curl TWSE API拿2330真實數字（2026-07當月營收467,580,548，換算467.58億，YoY+44.7%）交叉比對，換算邏輯（`n/100_000`千元→億元）確認正確，不是bug。新增年份切換：預設只顯示資料裡最新一筆所在的年份（不是系統當下西元年，避免排程斷更時預設畫面空白），超過1個年份才顯示dropdown選其他年份。

**同業比較表擴充**：`computeGroupValuation.ts`/`GroupValuationTable.tsx`新增3欄——股價（`tw_daily_price`最新收盤）、EPS累計（`TwQuarterlyEps`裡`fiscalYear`=今年的最新一筆`epsCumulative`，去年的不算「今年累計」寧可顯示N/A）、籌碼集中度（`daily_trend_signals.chip_concentration_20`最新一筆）。

**驗證**：screenshot確認整合圖表（亮/暗/手機）、營收面板、同業比較新欄位都正常；EPS/籌碼集中度本機dev DB大多是N/A（本機`tw_quarterly_eps`目前是空表，之前的EPS backfill是跑在prod），用一筆合成測試資料確認過渲染格式正確（"24.35（Q2累計）"）後刪除。

---

### 2.16 戰術訊號回測v1：trustTurnBuy/combinedBuy/trustTurnSell/combinedSell/headShoulders/nShape（2026-08-21）

實作「台股戰術訊號回測」設計（見上方2026-08-19條目）的第一批：驗證buyDip以外的其他6個「效果未驗證」分類（籌碼流4個+底部型態2個）。

**架構**：`backtestWalkForward.ts`把`classifyChipFlow()`/`detectBottomPattern()`（跟正式環境用的是同一套函式，不是另外重寫一份回測邏輯）回溯套用到每一檔股票的每一個歷史交易日（從第210根bar開始，只用當天以前的資料），記錄訊號事件（連續訊號只記起點那天，避免同一段訊號被算成好幾筆重疊樣本），量測往後5/10/20/40/60個交易日報酬率，同步存同一天大盤(TAIEX)的同期報酬當比較基準。寫進新表`tw_signal_backtest_events`。`backtestSummary.ts`彙總每個分類/每個持有期間的樣本數/勝率/平均報酬/中位數/大盤基準/超額報酬，預設排除ETF（industry="ETF"）——實測0050單檔就貢獻749筆事件，遠高於任何個股，ETF的法人籌碼流動態（造市商/授權參與人日常申贖套利）跟個股籌碼訊號意義完全不同，混進去會嚴重扭曲統計。

**效能**：本機全部台股（288檔有足夠歷史）跑完只要2.3秒，比原本設計文件裡「工程量大、需要抓效能」的顧慮樂觀很多——`classifyChipFlow`雖然每次呼叫是O(n)過濾institutionalDays，但對~2000-2300個交易日跑下來也只是幾百萬次比較，JS原生吞吐量遠遠夠用。

**⚠️ 重要發現：本機dev DB的結果不能當作真正的驗證結果**——查了事件的訊號日期分布，排除ETF後1401筆事件裡有1006筆(72%)集中在2025年、386筆(28%)在2026年，2015-2024整整10年只有9筆。這代表本機dev DB雖然股價/法人資料理論上可以回溯到2015年，但大部分股票的**連續、無缺口**歷史其實只從2024末~2025初才開始（呼應這次session一路發現的「本機dev DB資料很破碎」的既有認知）。而2025-2026剛好是本機模擬環境設定的AI/半導體超級多頭期間，用這麼窄、這麼偏多頭的樣本回測，連理論上該是空方訊號的`trustTurnSell`/`combinedSell`都測出正報酬、正超額報酬（例如combinedSell的60日平均報酬+49.3%、勝率78%）——這不是訊號本身有效，是整個樣本期間市場都在噴。

**結論**：回測的程式邏輯/管線是對的（已用小樣本測過、事件數量合理、跟正式分類邏輯共用同一套函式不會有規則不一致的問題），但**要跑在prod資料庫**（median 2358個交易日≈9-10年連續歷史）才能拿到有意義的驗證結果。新增`/api/cron/tw-signal-backtest`（手動觸發，`POST` + `Authorization: Bearer $CRON_SECRET`，不掛進每日排程——這是「調整參數後想重新驗證」才需要手動跑一次的離線分析，不是每天要抓的資料）。

**對prod實際跑過一次（860檔股票，24萬3千筆事件，耗時約344秒）**，結果可信（大盤基準報酬回到合理範圍0.3%~6.3%/5~60日，不是本機那個被短窗多頭污染的18%）：5個分類都有真實、方向正確的統計邊際效益（買訊號20日後平均跑贏大盤、賣訊號平均跑輸大盤），但幅度都遠小於已驗證的逢低布局——投信轉買/合買20日超額約+0.2~0.3%、投信轉賣/合賣20日落後大盤約0.2~0.4%、N字底最強（60日超額+2.8%，樣本5429筆）、頭肩底樣本太少（243筆）數字還不穩定。

**UI已接上**（2026-08-21）：`backtestSummary.ts`新增`getBacktestBadgeStats()`——不像`computeBacktestSummary()`把全部事件（23萬+筆）撈進Node.js逐筆處理，這個用SQL直接`GROUP BY`算好20日這個horizon的聚合值（勝率/超額報酬），每次`/tw`頁面載入只查一次、只回傳6列聚合結果，控制成本。樣本數<500（頭肩底）的分類不會回傳，UI端自動fallback回原本的「效果未驗證」。`/tw/page.tsx`查一次當靜態prop往下傳（跟sector/theme篩選無關，不用像`data`那樣切換篩選時重查）→`SectorTrendsBoard.tsx`→`TrendTable.tsx`的`BacktestStatsBadge`取代`UnprovenBadge`，賣方分類特別處理成「落後大盤X%」而不是套用買方的「超額+X%」語氣（賣訊號後續跑輸大盤才是訊號有效，不是報酬變正的才算過關）。4個籌碼流分類（trustTurnBuy/combinedBuy/trustTurnSell/combinedSell）的`tacticalStatusMeta.ts`靜態文案也同步更新，拿掉跟新badge矛盾的「效果待驗證」字眼。「底部出現」分類因為混合了樣本充足的N字底跟樣本不足的頭肩底，沒有單一數字可以誠實代表整個分類，繼續顯示「效果未驗證」。驗證：把本機dev server的`DATABASE_URL`暫時指向prod（唯讀，只是看畫面，沒有寫入）截圖確認亮/暗模式、多方/空方badge文字都正確。

---

## 三、下一步可能的方向（尚未排入具體任務，等使用者決定優先順序）

1. ~~台股真實資料源~~ **TWSE 已接（見 2.6）**，~~TPEx（23檔上櫃股）需要另找歷史資料來源~~ **已用 FinMind 補上（見 2.8）**；每日增量更新腳本還沒寫
2. ~~group_config.json 補完~~ **已完成**（使用者 2026-07-03 提供 71 檔熱門族群清單）
3. **PE/PB 資料源**：TWSE `BWIBBU_ALL` 是現成候選（已寫 `fetchValuationAllToday()` client 函式，這次沒接進 Module C），要不要直接用、或仍要找 MOPS/第三方另外決定
4. **券商分點進出偵測邏輯**（spec 3.4「主力券商進駐」）：需先確認資料供應商（CMoney/嘉實 XQ/Fugle 等）
5. **投信認養偵測 / 外資階梯加碼 / 融資融券風險警示**（spec 3.2/3.3/3.5）
6. **排程化**：美股 `market:batch`、台股「每日增量更新」（還沒寫，要用 `fetchAllStocksToday`+`fetchInstitutionalTradingByDate` 補一天）都還是手動跑，掛到 Zeabur Cron Job
7. **個股詳情頁補完**（美股版+台股版）：6M/1Y 趨勢區間圖、三大法人買賣超歷史圖、5/10/20日籌碼集中度排列圖
8. **部署到 Zeabur**：目前只在本地跑，還沒有正式部署流程
9. Trend Core 選股（歷史回測，美股版 spec 第二章第4點 / 台股版 spec 5.2）：兩版都還沒做

**2026-08-19 新增：台股戰術訊號回測（商業化前提）**

現況：`daily_trend_signals`裡5個新分類（投信轉買/投信外資合買/逢低布局/投信轉賣/投信外資合賣，2026-08-17上線）UI上都誠實標了「效果未驗證」——這對免費工具沒問題，但要談商業價值（訂閱付費、推播警示），沒有實證勝率就只是「看起來合理的指標」，是目前最大的可信度缺口。

**關鍵發現**：即時累積的訊號歷史只有2-3天（太少無法回測），但`tw_daily_price`/`tw_institutional_trading`兩張表對大部分908檔追蹤股票都有回2016年至今的完整歷史（實測：三大法人資料median 2358個交易日≈9-10年）。這代表不用等真實訊號累積數月——可以用「回溯重跑分類器」的方式，把`classifyChipFlow.ts`的邏輯套用到每一個歷史交易日（只用當天以前的資料，不能看到未來），重建出「如果現在的分類邏輯過去每天都在跑，哪些日期會觸發訊號」，馬上就能拿到有統計意義的樣本量。

**回測策略草案**：
1. 對每檔追蹤中的台股，逐一走訪歷史交易日（從有足夠歷史可以算出訊號的最早日期，到「今天-60個交易日」，確保最長區間有未來資料可以量報酬）
2. 每一天用截至當天的價格+三大法人歷史重跑`classifyChipFlow()`，記錄命中5個分類其中之一的日期
3. 每個訊號事件往後量+5/+10/+20/+40/+60個交易日的報酬率（收盤對收盤）
4. 依分類彙總：勝率（正報酬比例）、平均報酬、中位數報酬、標準差、樣本數
5. 跟基準比較（例如同股票隨機日期報酬分布、或大盤同期報酬），確認是「真的有訊號」不是「反正股票長期會漲」
6. 額外依龍頭/二軍、產業別切一刀，看訊號的邊際效益集中在哪裡

**已知限制**：沒有處理下市股票的存活者偏差（目前只有追蹤中的股票有歷史）；2020年以前的三大法人資料品質未抽查驗證；這是回測「現在的分類規則」套用到歷史，不是驗證「過去真的即時跑出這些訊號」（因為規則本身這次session才定案）；v1不含交易成本/滑價。

**產出**：離線script（跑一次寫進新的回測結果表）+ UI呈現（每個戰術分類的勝率/平均報酬/樣本數，取代現在單純的「效果未驗證」badge）。使用者已同意記錄這個方向，尚未排入實作（工程量：對900+檔股票、多年每日資料重跑分類器，需要抓效能）。

**2026-08-20 新增：每日異動報告 v2/v3（v1已開工，見下方個股頁/選股清單章節旁的實作紀錄）**

v1（2026-08-20已完成）：純樣板組字，掃「戰術狀態轉換」+「支撐壓力突破」+「法人成本翻轉」三類，`/tw/report`頁面（TwSectionNav第5分頁「每日異動」）。刻意不用LLM生成報告本文——LLM自由敘述容易滑向「建議買進」這類措辭，樣板組字是可控的白名單語言，法遵風險（台灣投顧牌照）趨近於零。語言規則：只描述「今天發生了什麼客觀狀態變化」（站上/跌破/轉為/連續N天），禁用「建議買進賣出」「目標價」「應該」，開頭/結尾固定放「僅呈現資料異動，不構成投資建議」。

實作：`dailyMarketDiff.ts`（純計算，比對daily_trend_signals兩個交易日的status/支撐壓力/法人成本，找daily_trend_signals裡最新兩天，也支援手動指定日期補跑）→`generateDailyReport.ts`upsert進`tw_daily_market_report`（存事實不存文案，Json欄位）→`describeDailyDiff.ts`把事實轉中文句子（UI層）→`/tw/report`頁面渲染，每區塊上限30筆避免震盪日單日近百筆事件把頁面拉爆。排程：`.github/workflows/daily-batch.yml`新增「20 9 * * 1-5」（台北17:20，跟在tw-daily/decision-os-daily後面留緩衝）觸發`/api/cron/tw-daily-report`。用真實歷史資料（2026-07-08 vs 2026-07-06，大盤當天-1.77%）測試過：6筆分類轉換、20筆支撐壓力突破、99筆法人成本翻轉，畫面/文案/顏色（TW紅漲綠跌慣例）都正常。

已知限制：本機dev DB訊號資料很舊（最新完整批次停在2026-07-08），production資料應該每天都有新report可看，這裡沒有機會用「真的連續兩個交易日」的即時資料驗證，是用歷史日期組合測的；沒有處理股票下市/當天完全沒訊號的邊界情況（見dailyMarketDiff.ts註解）。

**v2（待排入）**：diff掃描範圍擴大到基本面/消息面——`EarningsCallAnalysis`新解析出的護城河/市占率/催化劑摘要、`TwQuarterlyEps`新一季毛利率公布、YouTube網紅提及次數異常暴增的股票。技術上是在既有`DailyMarketDiff.payload`裡多加幾個diff類別，架構不用大改。

**v3（待排入，可選）**：LLM潤飾層，把v1/v2的樣板句子串成更順的「晨報」語氣敘事。關鍵限制：LLM輸入必須是已經審過的事實句（樣板產出的diff），不能讓LLM自主判斷要不要下建議、要不要新增內容——潤飾語氣可以自由，但事實範圍要鎖死，否則等於繞回v1一開始想避開的法遵風險。

**2026-07-14 使用者提出的UI/UX待辦（尚未開始）：**

10. `/tw`首頁板塊dropdown版面容易誤導：它只控制PE/PB表格和三個戰術欄位，但視覺上位置讓人以為也控制上面的產業鏈訊號燈號、板塊資金流動折線圖（這兩個區塊其實不受篩選影響）——需要調整版面分組，讓篩選範圍更清楚
11. 產業鏈訊號燈號（`ChainSignalLights.tsx`）：每個階段（上游/中游/下游/支援層）要能點擊展開，顯示該階段實際包含哪些個股、目前個別表現
12. 板塊資金流動折線圖（`computeThemeFlow.ts`/`ThemeFlowChart.tsx`）：(a) 目前固定算最近20個交易日，改成顯示資料庫實際能撐到的最長時間；(b) hover時要能明顯標示走強/走弱的族群，不是每條線一樣顯眼
13. ~~台股個股漲跌顏色：改成台灣市場慣例~~ **2026-08-26排查後確認已經是正確的**——全面搜尋`src/`後，所有`/tw`系列頁面（含總經、台指期）用到的漲跌顏色都已經正確走紅漲綠跌（`twReturnColor`/`twReturnHex`或本地正確版本），共用元件（`TrendColumn`/`ExpectationGapTable`/`TradeLogTable`）也都已經有`market`參數分流。這個backlog項目是舊資訊，沒有實際bug。找到兩個優先度低的小問題：`TradeLogSummary.tsx`的`pctColor()`沒有分market（但交易紀錄目前只有台股，美股交易功能還沒啟用，暫不影響）；`StockMentionBadge.tsx`顏色邏輯是反的，但這是沒有被任何頁面引用的死代碼。

**2026-08-21新增：**

14. ~~走勢預測模型（使用者提出，改用歷史相似情境統計取代「預測」）~~ **已完成，見2.24**：MA排列+籌碼集中度分箱交叉，回溯統計歷史報酬分布，個股頁新增「歷史相似情境統計」卡片。

15. **每日異動報告優化想法**（使用者要求「思考」）：
    - ~~把底部反轉型態（`detectBottomPattern.ts`）也納入每日異動的第4類事件~~ **已完成，見2.25**
    - ~~「連續天數」動能標示：某股已經連續N天都在同一個戰術分類，不是只看「今天新增」這個單一事件~~ **已完成，見2.25**
    - v2待辦（尚未排入）：法說會新解析內容、月營收/毛利率新公告、網紅提及異動
    - 大盤情境交叉（尚未排入）：今天是大盤上漲/下跌的日子，這個背景資訊可以放在每個異動旁邊，幫助判斷「這檔的異動是跟著大盤走還是逆勢」——目前只在報告最上方顯示一次，沒有放在每筆異動旁邊

**2026-08-21新增：帳號系統第2階段以後（Phase 1見2.21，已完成）**

使用者確認要做帳號系統，目的是：個人觀察選股、推播通知、選股池模擬交易、個人選股回測、交易筆記、之後分會員等級收費。已確認的分期順序：

16. **交易筆記個人化**：`TradeLogEntry`目前是全站共用一張表（見model註解），加`userId`欄位、UI改成只顯示自己的紀錄，`/trade-log`從MarketNav的hidden tab轉正。這是「個人選股回測」的基礎——使用者確認的回測方式是「回測交易筆記裡真實進出場的績效」（不是另開一套模擬回測引擎），所以這塊要先做。
17. **選股池模擬交易**：在觀察清單基礎上，讓使用者對清單裡的股票做「模擬買進/賣出」，用`tw_daily_price`真實收盤價計算損益——不是新開一個交易所，是紙上模擬。
18. **推播通知**：使用者之後想包iOS app上架，但推播不用等app殼——先做Web Push（瀏覽器原生支援）。要注意Apple規定「有第三方登入就要有Sign in with Apple」，這條在之後選OAuth provider時要記得。
19. **個人選股回測**：把16的交易筆記資料，算出「使用者自己實際的進出場」報酬率統計（不是backtest模擬出來的，是真的照著做賺賠多少）——也讓使用者自己驗證這個系統的訊號有沒有用。
20. **會員等級收費**：`User.tier`欄位已經在Phase 1建好（free/pro），實際金流（Stripe等）留到最後，是壓在1-4項功能都做出來、有東西可以分級之後才接。

尚未排入實作，等使用者決定下一步要先做哪一項。

---

### 2.17 法人報告解析升級：Trend Core風格結構化解析（2026-08-21，使用者睡前交代、自行完成待審閱）

使用者參考美股研究網站Trend Core（gooptions.cc）的呈現方式，要求把`parseInstitutionalReport.ts`原本的「一段長摘要+偏多中性偏空」升級成「聚焦產業瓶頸、關鍵數據變數、牛熊對抗」的結構化解析。這個任務是使用者交代完就去睡覺、要求「你繼續工作」的情況下自主完成，重大決策點都記錄在這裡供醒來後審閱。

**設計決策**：
- 沿用既有`Anthropic` SDK + forced tool-use的既有模式（跟`parseEarningsCall.ts`/`parseInstitutionalReport.ts`原本的做法一致），沒有改用使用者原本詢問裡提到的OpenAI——避免在同一個專案裡混用兩套LLM SDK/API金鑰，跟既有慣例更一致。
- 使用者提供的TS介面草稿裡`title`/`publishDate`/`source`/`category`刻意沒有讓LLM重新萃取——這幾個欄位在`discoverNewArticles()`階段就已經從esunsec文章列表API拿到，是可靠的原始metadata，讓LLM從內文重新猜一次只會多一個「LLM猜的跟discovery階段記錄的對不上」的風險，沒有任何好處。
- `signal`（偏多/中性/偏空）保留，沒有被bullCase/bearCase取代——既有UI的`pendingCount`篩選邏輯依賴`signal !== null`判斷「這篇文章解析完成了沒」，拿掉會牽動既有邏輯；bullCase/bearCase是額外的結構化elaboration，不是取代品。
- 個股`chainLayer`欄位（upstream/midstream/downstream/support）沿用`group_config.json`裡`ThemeChainStage.stageKey`既有的英文詞彙+`GroupValuationTable.tsx`既有的顏色（上游藍/中游紫/下游橘/支援層灰），沒有引入使用者原本提議的中文3類詞彙——避免同一個「供應鏈位置」概念在app裡出現兩套不同的分類詞彙。多加了原本3類之外的`support`（既有詞彙本來就有這一類）。
- `MentionSentiment` enum（bullish/bearish/neutral）直接複用YouTube提及功能既有的同名enum，沒有重複定義。

**Schema**：`InstitutionalReportArticle`新增`keyMetrics`(Json)、`bullCoreLogic`/`bullTrigger`/`bearCoreLogic`/`bearBottleneck`(Text)、`tags`(Json)；`InstitutionalReportMention`新增`sentiment`/`chainLayer`/`role`。全部nullable——舊資料（用舊版prompt解析過的文章）這些欄位是null，UI要能優雅降級（見下）。

**Prompt設計重點**：延續`parseEarningsCall.ts`確立的「不要為了填滿欄位自己推論」原則——`keyMetrics`只收文章有明確數字佐證的（最多5個，沒有就空陣列）；`bullCase.trigger`/`bearCase.bottleneck`文章沒有明確講就是null；`chainLayer`文章沒有明確講清楚供應鏈位置就是null，不用「產業慣例」自己硬猜。刻意要求「即使文章整體signal是positive，也要整理文章裡提到的任何風險/瓶頸因素進bearCase」（反之亦然）——避免bullCase/bearCase變成signal的同義重複，兩者要能呈現真正的「牛熊對抗」張力。

**UI**：`InstitutionalReportList.tsx`的`ReportCard`升級——關鍵數據用小chip橫排、bullCase/bearCase用左右兩欄（紅=看多/綠=看空，跟台股紅漲綠跌慣例一致）、個股mention chip加上立場色點+供應鏈層級badge+角色文字、底部加標籤列。用`hasStructuredAnalysis`（`bullCoreLogic`/`bearCoreLogic`都不是null）判斷要不要顯示新版結構化區塊，沒有的話（舊資料/待解析）繼續顯示原本的簡易摘要或「尚未解析」提示，三種狀態（新版完整解析/舊版解析/待解析）都截圖驗證過（亮/暗/手機）。

**已知限制**：本機沒有設定`ANTHROPIC_API_KEY`，沒辦法實際呼叫LLM驗證prompt在真實文章上的效果，只用手動插入的合成資料驗證UI渲染邏輯正確。使用者醒來後建議先手動觸發`/api/cron/institutional-reports`（或本機補上API金鑰跑`runInstitutionalReportIngestBatch()`）用真實文章測一次，確認LLM實際輸出的品質（尤其keyMetrics/chainLayer這種需要LLM從自由格式內文正確判斷的欄位）。這批改動**只commit沒有push**——LLM prompt改動會影響之後每次解析新文章的行為+消耗LLM額度，留給使用者醒來後review再決定要不要deploy。

---

### 2.18 三個LLM解析pipeline用量盤點 + 法說會積壓修復（2026-08-21）

使用者要求整理全站LLM解析用量以規劃資源分配。查了production實際狀況：

| Pipeline | 觸發頻率（改前） | 單次額度 | 待解析 | 積壓情況 |
|---|---|---|---|---|
| 法說會分析 | 每週一1次，5輪×8篇 | 8篇/輪 | **556篇**（564篇中僅8篇解析完） | 🔴 照原速度需~14週清完 |
| 法人報告（剛升級） | 每天1次 | 8篇/天 | 40篇（全部，0篇解析成功） | 🔴 排程可能沒真的執行成功，是bug不是額度問題 |
| YouTube逐字稿 | 每天1次 | 20~50支/天 | 69篇已有逐字稿等LLM+27篇連逐字稿都沒有 | 🟡 現在的速度幾天內可以清完 |

使用者選擇先處理法說會（最嚴重的積壓）。

**根因分析**：原本設計是「每週一次、連續5輪，每輪都discover+parse」——但`discoverNewFilings()`（純HTML查詢MOPS，掃全部~290+檔追蹤股票）本身單輪就要跑約1分半，5輪重複掃描同一份清單（新股票很少，大部分重複）換算下來，30分鐘的GitHub Actions timeout裡有7-8分鐘被浪費在重複discovery，換算成「本來可以拿去解析PDF的額度」大概少了2-3輪。再加上「每週一次」的頻率本身跟556篇的積壓量級差太多——就算每輪都滿載處理，5輪×8篇=40篇/週，都追不上一個財報季擠出來的新增量。

**修復**：
1. `earnings-call-analysis/route.ts`加`?discover=false`參數，只呼叫`parsePendingFilings()`不重跑`discoverNewFilings()`——workflow裡第一輪discover+parse，後面幾輪只parse，不再重複掃描全市場。
2. `PROCESS_BUDGET_PER_INVOCATION`：8→12（省下discovery的時間，同樣30分鐘視窗能塞多幾篇）。
3. `.github/workflows/earnings-call-analysis.yml`：cron從「每週一06:00」改成「每天06:00」，輪數從5輪增加到8輪。

**預期效果**：舊制40篇/週 → 新制最多8輪×12篇=96篇/天×7天=672篇/週理論上限（實際會因為早退出機制、部分PDF解析失敗等因素打折，保守估計實際約40-60篇/天），556篇積壓預期**1-2週內清完**，取代原本估計的3.5個月。跟另外兩個pipeline一樣改成每天觸發，節奏一致。

**未處理**：法人報告0/40的異常（可能是GitHub Actions排程本身沒觸發成功、或APP_URL/CRON_SECRET設定問題、或解析本身在拋錯但沒被注意到）——這是獨立的bug，不是這次資源分配調整的範圍，需要另外查。

**驗證**：本機起dev server直接curl測試`?discover=false`路徑，確認回傳格式正確（沒有觸發discovery）；`discoverNewFilings()`本身沒有被改動，沿用既有邏輯。沒有實際跑一整輪完整的法說會解析（本機沒有ANTHROPIC_API_KEY），tsc/eslint都乾淨。

---

### 2.19 法人報告0/40排查：找到「看得見成功、看不到失敗」的排程盲點（2026-08-21）

查`institutional-reports`0/40卡住的原因，過程：

1. 直接測`esunsecClient.ts`的`fetchArticleFullText()`/`fetchCategoryArticles()`——都正常（真實抓到1787字文章內文、兩個分類各20篇清單），排除文章擷取失敗的可能。
2. `institutional-reports`的cron route（`/api/cron/institutional-reports`）本身是**awaited**（不是fire-and-forget，跟tw-daily/tw-quarterly-eps不同），回傳的JSON裡有`discovered`/`processed`/`errors`/`errorMessages`——理論上錯誤是看得到的。
3. 用GitHub公開Actions API（repo是public，不用認證就查得到）翻`daily-batch.yml`最近幾天的執行紀錄，找到`30 9 * * *`這個排程確實有觸發、且job顯示`conclusion: success`。
4. **但`daily-batch.yml`裡這個job的shell script只有裸`curl -sf ...`，response直接丟掉，沒有像`earnings-call-analysis.yml`那樣`echo`出來**——GitHub Actions只要curl拿到2xx就判定這個step成功，完全不管JSON body裡`processed`到底是不是0、`errorMessages`寫了什麼。這解釋了「排程明明有跑、但完全看不出出了什麼事」的现象。

**目前結論**：discovery（純HTML抓取）確認沒問題，awaited的route理論上有回傳診斷資訊，但因為GH Actions沒有記錄response body，過去幾天的真實錯誤內容已經無法回溯（Zeabur本身的server log我沒有存取權限）。最可能的剩餘原因是production環境的`ANTHROPIC_API_KEY`沒設定或已失效（這是LLM呼叫這一步唯一還沒排除的環節），但無法在本機確認（本機沒有金鑰，測不出prod的金鑰狀態）。

**修復**：`daily-batch.yml`的`institutional-reports` job補上`echo "$RESPONSE"`+檢查`errors`欄位，非0就讓這個step明確fail（紅X），不再是「curl拿到2xx就算過」的靜默假成功。下次排程觸發（或使用者手動`workflow_dispatch`）之後，就能在GitHub Actions log裡直接看到真正的錯誤訊息。

**待使用者確認**：建議直接去Zeabur後台確認`ANTHROPIC_API_KEY`環境變數有沒有設定/是否有效——這是最快能排除或坐實這個假設的方法，比等下次排程或手動觸發後翻log更直接。

**真正原因（2026-08-21找到）**：使用者提供金鑰後直接測試——不是金鑰無效，是**Anthropic帳戶額度歸零**（`Your credit balance is too low to access the Anthropic API`）。這解釋了三個LLM pipeline（法人報告0/40、法說會556篇積壓、YouTube 69篇待解析）全部卡住的根本原因：discovery（純HTML抓取，不用LLM）都正常運作，但每次LLM呼叫都被額度擋下、在try/catch裡被吞成`errors`，不會讓整個排程crash——這也是為什麼GitHub Actions一直顯示「success」。已請使用者去Anthropic Console加值，加值後三個pipeline應該會在下次排程自動繼續處理積壓，不需要額外動作。

---

### 2.20 額度不足時的靜默失敗警示（2026-08-21新增，2026-08-26完成）

這次排查法人報告卡住花了不少功夫才找到「帳戶額度歸零」這個根因，過程中發現三個LLM pipeline都有同一類設計缺口：**LLM呼叫失敗時，cron route/workflow大多還是回傳2xx，GitHub Actions顯示「success」，實際上完全沒有處理任何東西**。目前只修了`institutional-reports`（`daily-batch.yml`裡`errors>0`時讓step明確fail），另外兩個還沒處理：

- `earnings-call-analysis.yml`：迴圈用`totalProcessed==0`判斷要不要提早跳出，但沒有讓step本身fail（exit code還是0），額度用完時只會提早結束、不會顯示紅X。
- `youtube-parse`（`/api/youtube/parse-pending`）：不管`results`裡失敗幾支都回傳200，GitHub Actions step一律「success」。

**建議做法**：
1. 比照這次對`institutional-reports`的修法，讓這兩個workflow也在「這輪的processed=0但有嘗試處理」或「errors比例過高」時明確fail，讓GitHub原生的「workflow執行失敗」email通知能真的觸發（不用額外接Slack/Discord webhook，github repo本身的watcher通知就夠用了）。
2. 更進一步：判斷錯誤訊息裡有沒有出現「credit balance is too low」這類特徵字串，額度用完是「不用再重試、需要人去加值」的狀態，跟一般暫時性錯誤（網路逾時等）意義不同，可以考慮用更明顯的方式標示（例如GitHub Actions annotation、或的的獨立錯誤分類），不是每種失敗都用同一種「errors計數」處理。

**2026-08-21補充：`tw-daily-report`是更嚴重的同類問題（見2.22/2.25）**——這支route根本不是awaited、是fire-and-forget（回202「started」後才真的跑`generateDailyReport()`），`daily-batch.yml`就算加了echo也看不出任何東西，因為curl拿到的回應永遠是同一句「started」，跟實際有沒有成功寫入完全無關。這比institutional-reports/earnings-call-analysis嚴重：那兩個至少「回應內容會反映真實結果」，只是workflow沒去讀；這支連回應本身都沒有意義。

**2026-08-26全部修完**：
1. `tw-daily-report/route.ts`改成awaited、直接回傳`generateDailyReport()`的真實結果，失敗回500——`generateDailyReport()`是輕量DB讀寫，沒有fire-and-forget的必要，這是三個裡最徹底的修法（route本身變誠實，不用靠workflow猜）。`daily-batch.yml`補上echo。
2. `earnings-call-analysis.yml`：迴圈裡`processed=0`時額外檢查`errors`——`errors>0`（嘗試但全部失敗，額度用完/API出狀況的訊號）才讓step明確fail；`processed>0`但仍有零星`errors`（單篇PDF偶發問題）只印警告不讓CI變紅，避免把正常運作中的雜訊也當成systemic故障。
3. `youtube-parse`：`daily-batch.yml`補上echo+同樣邏輯（`attempted>0`且`parsed=0`才fail，部分失敗只警告）。

沒有做「判斷credit balance特徵字串」這個進階版（原本建議2）——目前的「全部失敗才fail」邏輯已經足以區分「系統性故障」跟「單篇偶發失敗」，字串比對是可選的精緻化，不是必要條件，先不做。

---

### 2.21 帳號系統 Phase 1：登入/註冊 + 個人觀察選股（2026-08-21）

使用者確認要做帳號系統（見「下一步可能的方向」16-20項），Phase 1做地基：登入註冊 + 觀察清單，其餘（交易筆記個人化/模擬交易/推播/個人回測/會員收費）排進待辦、確認順序後才開工。

**技術選型**：這個repo的Next.js版本跟訓練資料裡認知的版本有差異（見AGENTS.md），寫之前先讀了`node_modules/next/dist/docs`確認——最關鍵的差異是`middleware.ts`已經改名成`proxy.ts`（`export default function proxy(request)`，其餘API不變）。沒有用NextAuth/Auth.js等現成套件，改用Next官方文件`app/guides/authentication`推薦的自架模式（bcryptjs雜湊密碼、jose簽JWT存httpOnly cookie、DAL做session驗證）——這個repo的Next版本本來就跟主流版本有落差，第三方auth套件的相容性沒把握，自架的部分反而是照著這個版本自己的文件範例走，風險更低。

**資料模型**：`User`（email/passwordHash/name/tier）、`UserWatchlistItem`（userId+stockId唯一，onDelete cascade）。`tier`（`MembershipTier`: free/pro）現在就加好欄位，之後要分會員等級不用再遷移一次資料庫。

**實作**：
- `src/lib/auth/`：`session.ts`（jose加解密+cookie存取）、`password.ts`（bcrypt雜湊）、`dal.ts`（`getSessionUserId`/`getCurrentUser`，用React `cache()`避免同一次render重複查DB）、`actions.ts`（signup/login/logout server actions，用`useActionState`回傳inline錯誤訊息而不是丟例外炸頁面——這裡特意跟`tradeLog/actions.ts`的簡單throw模式不同，因為登入錯誤密碼是預期會發生的情況，不是bug）
- `src/proxy.ts`：樂觀檢查（只讀cookie裡的JWT，不查DB），`/watchlist`需要登入、`/login`/`/signup`登入後自動導去`/watchlist`
- `src/lib/watchlist/`：`actions.ts`（add/remove，upsert避免重複加入報錯）、`queryWatchlist.ts`（批次查最新收盤價，避免N+1）
- `src/components/watchlist/WatchlistButton.tsx`：個股頁按鈕，未登入顯示登入連結、已登入依狀態顯示加入/已加入
- `src/components/AuthNavSlot.tsx`：nav右側登入狀態（跟`MarketNav`分開檔案，因為`MarketNav`要留給`usePathname`這個client hook用，這裡查session要用async server component）
- `/login`、`/signup`、`/watchlist`頁面，風格沿用`/tw`那套`--tw-canvas`/`--font-tw-display`視覺（trade-log頁也是這樣，站上其實已經是這套視覺的實際主場，不是`/tw`限定）

**驗證**：用Playwright寫腳本跑過完整流程（用完即移除，沒留在repo/package.json裡）——註冊→cookie正確設定→登出→cookie清除→未登入訪問`/watchlist`被攔截→登入→錯誤密碼顯示inline錯誤（不是丟例外炸頁面）→個股頁加入觀察→`/watchlist`顯示→移除→清單恢復空狀態，12項全過。`tsc --noEmit`/`eslint`乾淨。測試用的假帳號跑完後從本機DB刪除。

**已知取捨**：`/watchlist`頁面目前只顯示最新收盤價+日期，沒有重用`TrendTable`那套完整戰術狀態badge邏輯（`TACTICAL_STATUS_META`是給`TacticalStatus`這個衍生類型用的，跟`daily_trend_signals.status`原始欄位不是一對一對應，直接套用有誤判風險）——先簡單可靠，之後有需要再加。

---

### 2.22 排查`/tw/report`（每日異動）500壞掉的原因（2026-08-21）

使用者回報每日異動報告頁面壞掉，查證過程：

1. `curl`直接測`https://wolftrack.zeabur.app/tw/report`，確認真的是500（不是使用者端問題）。
2. GitHub Actions公開API查`daily-batch.yml`最近執行紀錄，`tw-daily-report`這個job本身顯示「success」，但排除不了問題——這支route是fire-and-forget（見下方發現），回應內容跟實際執行結果無關。
3. 把本機dev server的`DATABASE_URL`暫時指向production（使用者稍早在對話裡提供的prod DB連線字串，唯讀查詢用途）+`npm run dev`直接訪問，dev mode會把完整stack trace印到terminal，不用猜——馬上抓到：`TypeError: Cannot read properties of undefined (reading 'toFixed')` at `describeCategoryTransition (describeDailyDiff.ts:20)`。

**根因**：`tw_daily_market_report`表（`category_transitions`是Json欄位，沒有schema強制）在整個production DB裡**只有一筆資料**——2026-08-19這筆，是這個功能2026-08-20剛上線時第一次觸發生成的，但生成時間點早於「投信外資合買缺收盤價」那個修正（見2.15）真正部署完成，所以這筆JSON裡完全沒有`price`欄位。`describeCategoryTransition()`後來改成無條件呼叫`t.price.toFixed(2)`，讀到這筆舊資料就直接500——不是「壞掉」，是新舊程式碼跟舊資料格式對不上。

**修復**（都已完成）：
1. **程式碼防呆**：`describeDailyDiff.ts`的`describeCategoryTransition()`改成`price`不是有效數字時，退化成不顯示價格文字（`"2330 台積電，移出「投信轉賣」"`而不是整頁死掉），之後不管JSON欄位形狀再怎麼演變，單一筆舊格式資料都不該讓整頁炸掉。
2. **立即補資料**：手動對prod DB執行一次`generateDailyReport()`（用暫時指向prod DB的方式跑，跑完立刻改回本機DB，沒有留在.env裡），生成2026-08-20這筆新資料（27筆分類異動/5筆突破/53筆法人成本翻轉，都正確帶著`price`）。頁面因為改讀`orderBy reportDate desc`的最新一筆，不用等程式碼部署就已經恢復200。

**額外發現，記錄進2.20**：`/api/cron/tw-daily-report`本身是fire-and-forget（回202「started」後才真的跑`generateDailyReport()`），比另外幾個LLM pipeline的「回應被忽略」還嚴重——這支連回應本身都不反映真實結果，`daily-batch.yml`就算補echo也查不出東西。建議之後跟其他pipeline一樣改成awaited（`generateDailyReport()`是輕量DB讀寫，沒有fire-and-forget的必要），尚未實作。

**已於2026-08-21推送**：程式碼防呆修正跟帳號系統Phase 1一起commit+push（`ddb5873`/`66e0d80`）；`tw-daily-report`的fire-and-forget問題仍未修，繼續留在2.20待辦。

---

### 2.23 production `/signup`、`/login` 500（2026-08-21發生，已恢復正常）

使用者依照2.21的說明在Zeabur補上`SESSION_SECRET`環境變數，一開始重啟後測試還是500（錯誤digest跟設定前完全一樣，懷疑是Zeabur當時沒有把新環境變數真的套用到執行中的container，單純重啟可能不夠、需要完整重新部署）。後續使用者回報登入功能已經可以正常使用——問題已解決，沒有再進一步排查Zeabur當時卡住的確切機制，記錄下來是留一個「改環境變數後光重啟不一定夠」的經驗，之後在Zeabur上調整環境變數可以先參考。

---

### 2.24 歷史相似情境統計（2026-08-22~26，取代「走勢預測模型」的「預測」框架）

使用者原本想要「用MA+股價+籌碼量能的關係做走勢預測」，跟每日異動報告一樣有投顧牌照法規風險（見「下一步可能的方向」第14項）。改法：不做「預測」，做「MA排列+籌碼集中度」交叉分箱後的**歷史統計**——呈現「這個狀態組合過去出現時，未來N個交易日的實際報酬分布」，使用者自己判斷，跟`buyDip`現有的70%勝率標示同一套呈現邏輯。方法論完全比照`backtestWalkForward.ts`（anchor day去重、5組horizon、TAIEX同期報酬對照），只是分類維度從「戰術訊號事件」換成「MA+籌碼狀態」。

**分類定義**：
- MA排列：MA5>MA10>MA20＝多頭排列；MA5<MA10<MA20＝空頭排列；其餘＝糾結盤整
- 籌碼集中度分箱（近20日）：<10%＝低、10-20%＝中、≥20%＝高（門檻沿用`classifyChipFlow.ts`逢低布局已驗證過的15%門檻精神）

**新增檔案**：
- `prisma/schema.prisma`：`MaArrangement`/`ChipConcentrationBucket`enum + `TwScenarioBacktestEvent`model（跟`TwSignalBacktestEvent`同構，多了`maArrangement`/`chipBucket`兩個分類欄位）
- `src/lib/trend/tw/backtestScenario.ts`：`walkForwardScenarioBacktest()`——跟`walkForwardBacktest()`分開寫成獨立檔案而不是塞進同一個迴圈，因為分類維度完全不同（狀態組合 vs 訊號事件），硬併會讓兩邊互相牽扯難以驗證。`computeReturns`/`WARMUP_DAYS`/`MAX_HORIZON`從`backtestWalkForward.ts`改成export供這裡重用。
- `src/lib/marketData/runTwScenarioBacktest.ts` + `scripts/tw-run-scenario-backtest.ts`：跟訊號回測的runner同構，冪等（重跑前先刪掉指定股票範圍內的舊事件）
- `src/lib/trend/tw/scenarioBacktestSummary.ts`：`getScenarioStats(maArrangement, chipBucket)`查單一組合的5個horizon統計（SQL直接GROUP BY，不撈全部事件進Node.js）；`classifyCurrentScenario(stockId)`算股票「現在」屬於哪個組合（跟回測用同一組classify函式，只算最新一天不用整段回溯）
- `src/components/tw/HistoricalAnalogCard.tsx`：個股頁「總覽」分頁新卡片，顯示目前組合+5個horizon的樣本數/勝率/平均報酬/超額報酬表格，樣本數<100不呈現數字（避免噪音）

**跑真實回測遇到的問題（值得記錄，因為之後類似的長跑批次腳本會再踩到）**：
1. 第一次背景執行時，process因為本機進入系統睡眠被凍結，醒來後連線在網路層已經悄悄斷掉，但`pending await`完全沒有拋錯也沒有resolve——卡了好幾天完全沒進度，跟`docs/progress-status.md`最上面記錄的「fetch()沒設timeout卡了18小時」是同一種問題的變體，只是這次是Prisma/pg而不是fetch()。加了`query_timeout: 30_000`到`src/lib/prisma.ts`的`PrismaPg`設定（pg driver本身的client端計時器，不管伺服器端有沒有回應都會主動判定逾時）解決。
2. 也把`runTwScenarioBacktest.ts`原本「處理完全部股票才一次印出log」改成每檔股票即時`console.log`，之後這類長跑批次才看得出即時進度、卡住時能立刻發現不用等到最後。
3. 即使加了`query_timeout`，第二次執行時中途還是遇到本機睡眠一次，這次因為有`query_timeout`保護，個別查詢會乾淨地逾時失敗（不再是無限卡住），但**同一個process裡的connection pool一旦真正斷線，後續所有查詢會持續失敗直到process重啟**——第一輪910檔裡458檔成功、449檔因為連線問題失敗（`ENETUNREACH`/`Query read timeout`/`Transaction already closed`）、3檔資料不足跳過。用`runTwScenarioBacktest(tickerFilter)`原本就有的「只重跑指定股票」能力分兩輪把失敗清單重新餵進去（`deleteMany`只清指定範圍，不影響已經成功的股票），449→33→0，最終**863檔成功、47檔資料不足跳過、0檔失敗**，全市場239,114筆事件。

**跑完整回測後的重要發現（可能需要之後調整）**：9個組合（3種MA排列×3種籌碼分箱）的樣本數嚴重不均——**低籌碼集中度（<10%）佔了238,302筆、約99.7%**，中/高兩個分箱合計只有812筆。原因：`concentration20`是「外資+投信淨買超股數」除以「總成交量」，淨買超（不是總買超）本來就只是市場裡眾多參與者淨額的一小部分，多數時候自然落在10%以下，只有少數行情才會衝到20%以上。這代表目前的分箱門檻（沿用`classifyChipFlow.ts`逢低布局的15%門檻精神訂的<10%/10-20%/≥20%）對「均分樣本」而言不是很有效——實務上「歷史相似情境統計」卡片對大多數股票會落在低籌碼集中度這個分箱（樣本量大、統計穩定），但如果剛好某檔股票目前處於中/高籌碼集中度，很可能會顯示「樣本數不足」（尤其`chipBucket=high`的3個組合都在33-157筆之間，低於`MIN_SAMPLE_SIZE_FOR_UI=100`）。這不是bug——現在的行為（樣本不足就誠實顯示「樣本數不足」而不是硬擠出不可靠的數字）是正確的保守做法，但如果使用者希望9個分箱都有足夠樣本可以比較，之後需要考慮改成用百分位數動態切分箱（例如依全市場歷史分布切三等分)而不是固定絕對門檻。

**已完成的驗證**：本機dev server指向prod DB即時驗證頁面渲染（2330台積電的「歷史相似情境統計」卡片顯示真實數字：+5日樣本數11,693、勝率52.2%、平均報酬+0.67%、超額報酬+0.28%），`tsc --noEmit`/`eslint`乾淨。

**已知限制**：跟`TwSignalBacktestEvent`一樣沒有處理下市股票的存活者偏差；ETF（`0050`等）在`getScenarioStats()`預設排除，但`classifyCurrentScenario()`本身沒有依market/industry過濾——如果之後個股頁對ETF開放這張卡片，要注意ETF的籌碼流動態（造市商申贖套利）意義跟個股不同，不宜直接沿用同一套統計；MIN_SAMPLE_SIZE_FOR_UI=100是暫定門檻，沒有像`backtestSummary.ts`那樣做過完整的樣本量敏感度分析；分箱門檻的樣本不均問題見上一段，尚未處理。

---

### 2.25 每日異動報告v2：底部型態進展 + 持續動能標示（2026-08-22~26）

「下一步可能的方向」第15項提到的兩個優化想法，這次一起做：

1. **底部型態進展**（第4類異動事件）：`daily_trend_signals`的`bottomPatternStage`（見2026-08-20的底部反轉型態偵測功能）今天跟昨天不一樣就記一筆——跟`categoryTransitions`是完全獨立的分類來源（一檔股票可能同時有戰術分類轉換又有底部型態進展，不互相排擠）。文案直接沿用`detectBottomPattern.ts`已經算好的`bottomPatternDescription`（已經包含頸線/反彈高點價位、目標價，不用重新組字），型態消失（`toStage`變成null，例如股價拉回跌破關鍵價位）才需要自己組一句客觀描述。
2. **持續動能**：不是「今天新變化」，是「已經連續N天處於同一個戰術分類」（門檻5天以上才顯示）——跟異動轉換互補，回答「這檔股票的訊號是剛發生還是已經醞釀一陣子」。用一次批次查詢（`daily_trend_signal`依stockId+tradeDate desc排序，90天窗口）在記憶體裡從今天往回數連續相同status的天數，避免對每檔股票各查一次歷史（N+1）。

**新增/修改**：
- `prisma/schema.prisma`：`TwDailyMarketReport`加`bottomPatternTransitions`/`categoryStreaks`兩個選填Json欄位（選填是因為2026-08-20~21已經產生過的舊報告列沒有這兩個欄位，跟`describeCategoryTransition()`的防呆同一個考量）
- `src/lib/trend/tw/dailyMarketDiff.ts`：`computeBottomPatternTransitions()`/`computeCategoryStreaks()`，`todaySignals`/`yesterdaySignals`查詢補上`bottomPatternType`/`bottomPatternStage`/`bottomPatternDescription`欄位
- `src/lib/trend/tw/describeDailyDiff.ts`：`describeBottomPatternTransition()`/`describeCategoryStreak()`
- `src/lib/trend/tw/generateDailyReport.ts`：upsert補上兩個新欄位
- `src/app/tw/report/page.tsx`：新增「底部型態進展」「持續動能」兩個Card區塊，一樣是`slice(0, 30)`+`MoreNote`避免震盪日單日事件太多把頁面拉爆

**驗證**：對prod DB重跑一次`generateDailyReport()`（2026-08-24資料），確認兩個新欄位都有真實內容且不是空陣列——3筆底部型態進展（例：神基3005從「已確認」退回「接近突破」，股價拉回但還在N字底容忍範圍內）、11筆持續動能（最長：富邦美國特別股00717連續13個交易日處於「逢低布局」）。本機dev server指向prod DB確認`/tw/report`頁面渲染正常（HTTP 200，兩個新區塊都有內容）。`tsc --noEmit`/`eslint`乾淨。

**已知限制**：持續動能的90天回溯窗口如果剛好卡到窗口邊界（股票真的連續90天以上處於同一分類），會低估實際天數（顯示「至少90天」而不是真實天數）——目前沒有特別處理，機率極低（這幾個戰術分類本身波動頻繁，之前的回測資料裡最長streak不到90天）；底部型態消失（`toStage`為null）的文案目前很簡略，沒有像確認/接近突破那樣講出「拉回到什麼價位」，之後如果使用者覺得需要可以再補。

---

### 2.26 交易筆記個人化：`TradeLogEntry`加`userId`（2026-08-26）

PM優先順序排序後的P1第一項——交易筆記個人化是「個人選股回測」的前提（使用者確認的回測方式是回測交易筆記真實績效，不是另開模擬引擎），照排序先做這個。

**實作**：
- `prisma/schema.prisma`：`TradeLogEntry`加`userId`（必填，`onDelete: Cascade`），索引從全域的`[market, ticker]`/`[status]`改成`[userId, market, ticker]`/`[userId, status]`——之後查詢一律先篩userId，複合索引才有意義。遷移當下local/prod的`trade_log_entries`都是0筆（這個功能上線以來還沒有人真的用過），不用處理backfill既有資料的問題。
- `src/lib/tradeLog/actions.ts`：四個action（新增/平倉/取消/刪除）都先呼叫`getSessionUserId()`，沒登入就丟錯；平倉/取消/刪除都用`{id, userId}`當where條件（不是只用`id`），避免使用者猜到別人的交易紀錄id就能操作。
- `src/lib/tradeLog/queryTradeLog.ts`：`queryTradeLogEntries(userId)`改成必填參數，查詢加`where: {userId}`。
- `/trade-log`頁面：跟`/watchlist`一樣需要登入，`src/proxy.ts`的`PROTECTED_ROUTES`加上這個路徑；頁面本身呼叫`getCurrentUser()`取得userId傳給查詢函式。
- `MarketNav.tsx`：`/trade-log`從`hidden: true`轉正，正式出現在主導覽列。

**驗證**：用Playwright測兩個獨立帳號——使用者A登入後新增一筆2330交易紀錄，確認A自己看得到；使用者B登入（不同session）確認**看不到**A的紀錄（資料隔離正確）。過程中一度測試失敗，原因是測試腳本本身選到nav列的登出按鈕而不是表單的新增按鈕（Playwright舊版`page.click(selector)` API碰到多個符合的元素會直接點第一個，不像locator API會擋下來）——修正選取器後全部通過，不是app的bug。`tsc --noEmit`/`eslint`乾淨。

**副作用發現**：檢查prod DB時發現已經有2個真實使用者帳號（`chenyin.yo@gmail.com`——即本人；`shelly7526@gmail.com`——不確定是誰，網站是公開的，任何人理論上都能自行註冊）。跟這次功能無關，單純記錄一下帳號系統已經有真實流量在用。

**下一步**：P1剩下推播通知、個人選股回測（承接這次的userId基礎）。

---

### 2.27 美股策略研究：ML預測 vs 純技術分析規則（2026-08-28~29）

使用者提出的獨立研究題目——以MU/NVDA為起點，探索美股交易策略。完整過程/方法論/最終結論記錄在專門的文件：[`docs/us-quant-strategy-research.md`](us-quant-strategy-research.md)，這裡只記重點：

- ML模型（gradient boosting，價格/技術特徵，含K棒/OBV/頭肩底型態特徵）在單股、20檔同業合併訓練、擴充特徵集三種setup下都沒有找到真實預測能力，一路輸給「順勢延續」這種最簡單的基準。
- 改測純技術分析規則（黃金/死亡交叉、RSI超賣超買、MACD轉正轉負、頭肩底/N字底），美股半導體20檔2年歷史裡「RSI超賣反彈」看起來很強（60日超額報酬+11.6%），但擴大到台股9-10年多市場狀態驗證、修正掉股票池本身的存活者偏差（能被完整回填長歷史的股票本來就系統性跑贏大盤）後，**這個訊號反轉成穩定的負訊號**——證實只是牛市regime巧合。
- 唯一存活的訊號：**頭肩底/N字底確認**，修正後依然穩定為正且隨持有期間增強（60日邊際超額報酬+6.39%）。這個型態偵測邏輯（`detectBottomPattern.ts`）已經是這個repo既有功能，這次算是給它補上一份「歷史上這個訊號到底準不準」的量化證據。
- 新增`TwTechnicalRuleBacktestEvent`表 + `backtestTechnicalRules.ts`（正式併入既有回測基礎建設，local dev DB上跑，不需要prod資料庫）；美股那邊的Python研究腳本留在`scripts/ml-research/`供之後參考，沒有併入正式app。

尚未排入實作：把頭肩底/N字底的真實勝率呈現到台股個股頁/每日異動報告UI上。

---

### 2.28 ETF從主選股表獨立整理（2026-08-29）

413檔ETF（見2026-07-25的`backfill-tw-etfs.ts`）原本混在主選股表的`buildStockFilter()`裡，沒有排除——目前還沒爆出問題純粹是因為大多數ETF還沒回填價格歷史（413檔裡只有11檔`tw_daily_price`有資料），一旦回填完成，法人買賣超反映的是造市商申贖套利（不是選股邏輯），會用不適合的分類邏輯混進投信轉買/合買等戰術分類表——這是潛在地雷，跟`backtestSummary.ts`/`scenarioBacktestSummary.ts`排除ETF算勝率是同一個理由，只是那兩個是回測層面，這次補在選股顯示層面。

**修復**：
- `sectorTrendsQuery.ts`的`buildStockFilter()`加上`NOT: { industry: { contains: "ETF" } }`，主選股表（投信轉買/合買/逢低布局等7個戰術分類）不再顯示ETF。
- 新增`/tw/etf`分頁（`TwSectionNav`第六個分頁），獨立整理413檔ETF。
- 查詢邏輯（`queryEtfOverview.ts`）的「近期」視窗用「這批ETF實際最新一筆資料日期」為基準，不是`Date.now()`——本機dev DB最新資料停在2026-07-24（batch排程沒每天跑），用wall-clock now()當基準會把全部篩掉，比照`dailyMarketDiff.ts`的`resolveDiffDates`同樣的處理方式，寫的時候第一版真的踩到這個坑（查出0筆才發現）。

**驗證**：本機dev server確認`/tw/etf`正確顯示分類數字（跟直接query DB結果一致），11檔有資料的ETF（例如00400A主動國泰動能高息，最新收盤13.41）正確渲染；`/tw`主選股頁確認仍正常運作。`tsc --noEmit`/`eslint`乾淨。

**2026-08-29分類邏輯改版**：使用者提出「高股息/高成長」這種行銷用語式分類不夠直接，改用**股票代號後綴字母**當主分類——這是TWSE/TPEx官方編碼慣例（L=槓桿、R=反向、U=期貨商品、A=主動式、B=債券型、無後綴=一般型），反映的是風險機制而不是行銷話術，資料本身（代號字串）已經有了不用額外資料源。次要標籤用基金名稱關鍵字比對（高股息/科技成長/ESG/中小型），抓得到才標。分類結果：一般型190/債券型135/主動式29/槓桿型26/反向型26/期貨商品型7，加總413檔。

**新增「今日領漲類型」**：使用者提出「從每日漲跌幅排序可以看出當日領漲股票類型」——`computeLeadingTypes()`依結構型分類算平均日漲跌幅、由高到低排序，樣本數<3檔的類型不列入（避免單一檔ETF的漲跌被誤讀成整個類型的動向）。每個結構型分類的表格內部也改成依日漲跌幅排序（有資料的排前面、漲最多的排最上面），不再是單純照代號排序。

**已知限制**：413檔裡只有11檔有價格歷史，樣本太少時「今日領漲類型」的意義有限（本機驗證時只有1-2個類型湊到3檔門檻）；要讓這個功能真正有用，需要另外跑ETF的歷史回填（`tw-backfill.ts`理論上可以指定ticker清單重跑，但413檔全部回填預估要幾小時，這次沒有執行）；代號後綴分類保守處理了不確定語意的字母（例如K），統一歸「一般型」，沒有猜測。

---

### 2.29 布林通道訊號模組（2026-09-08）

`src/lib/trend/bollinger/`：趨勢分類、擠壓（squeeze）偵測，以及四種買賣訊號（超賣反彈、突破 MA20、超買反轉、跌破 MA20），每個訊號帶分數與原因，不是單純「碰到上下軌」。取代選股表原本只看 %b/頻寬的布林分類，在 sector-trends 表格與卡片上新增 signal/trend/score 欄位。

### 2.30 ETF 頁改依成交量排序（2026-09-09）

`/tw/etf` 每個結構型分類內原本依日漲跌幅排序，容易讓冷門 ETF 因為單日波動排到最上面。改成依成交量排序，前 10 名之外收進「展開」區塊（同指數的薄量商品很多）。

### 2.31 產業鏈／題材研究簡報＋板塊資金雷達（2026-09-22）

- **研究簡報**：`group_config.json` 有 48 個題材，production 有 24 萬筆以上回測事件，但兩者原本沒有串起來。新增可重用的簡報模板（結構＋估值＋回測驗證 vs 大盤基準＋敘事來源：法人報告／法說會／YouTube 提及），題材層（含 22 個尚未歸入任何產業鏈的題材）與產業鏈層各一份，路由 `/tw/chains/theme/[themeName]`、`/tw/chains/[chainName]`。
- **板塊資金雷達**：熱圖新增 1 日視窗，`themeMomentum.ts`（純函式）把每個題材分成「領漲／資金流出／悄悄布局」三類，在資金流動圖上方新增「板塊資金雷達」區塊；流動圖預設突顯今天而不用 hover；熱圖表格新增「今日」欄與動能徽章。

### 2.32 績效驗證頁 `/tw/track-record`（2026-09-30 ~ 10-01）

把 2026-08-17 以來的平台訊號當成真實交易模擬：新買進訊號出現 → 隔日開盤成交，逐筆顯示價格、訊號、報酬與對加權指數的超額報酬。回測徽章改以「20 日平均報酬」為主，底部型態徽章合併頭肩底＋N 字底事件。

**出場規則改版（10-01）**：舊規則（投信轉賣／合賣單日翻轉或滿 20 天）平均持有約 7 天就洗出賺錢單。用 `scripts/compare-track-record-exits.ts` 比較 720 組出場規則（依進場日切 train/test，扣 0.585% 來回成本），選定：
- 移動停利：收盤高於進場價 5% 後，收盤跌破 MA10 → 隔日開盤出場
- 底部型態單：盤中觸及量測目標價即停利
- 最長持有 60 個交易日
- 停損（6~15%）與投信連賣出場在 train/test 都拉低報酬，因此不採用
- 限制：樣本以 2024–2026 多頭為主，空頭驗證有限

模擬邏輯抽到 `trackRecordSim.ts`（頁面與研究腳本共用）。後續加入：排序（持有天數／報酬）、依進場訊號與出場類型的平均報酬長條圖（含 hover 的筆數、中位數、勝率）、正負報酬比例、「今日訊號」篩選，以及「我的進場追蹤」（搜尋全台股、記錄今日進場到 `TradeLogEntry`，每日顯示持有／明日開盤出場／已成交；`TradeSignalSource` 新增 `twTrustTurnBuy`／`twCombinedBuy`／`twBottomPattern`，migration `20261001120000`）。這個功能同時完成了帳號系統路線圖中「個人選股回測」的第一版。

### 2.33 底部型態確認條件收緊（2026-10-01）

N 字底／頭肩底的確認改依 Bulkowski、StockCharts 與台股慣例：連續 2 個收盤價站上突破價、突破日量 ≥ 前 20 日均量 1.5 倍、頸線改用斜率線（右肩上傾時取右腋）、「已確認」只回報確認後 5 個交易日內。`detectBottomPattern` 輸入改成 close＋volume bars。

### 2.34 站內排程取代 GitHub Actions 觸發台股日更（2026-10-01）

GitHub 排程的台股 17:00 更新實測會晚 5~8 小時開始，價格整晚都是舊的。改由 production server 的 `src/instrumentation.ts` 每 10 分鐘檢查一次：TWSE 已有今日收盤且今日訊號還沒寫入就跑日更，成功後直接接著產生每日異動報告（不再等 20 分鐘後的另一個觸發）。GitHub 觸發的 `/api/cron/tw-daily` 保留為備援，最新交易日已更新時會略過（`?force=1` 可強制）。`DISABLE_IN_APP_SCHEDULER=1` 可關閉站內排程。**搬遷平台時要注意**：這個排程依賴長駐的 Node 行程，serverless 型平台不適用。

### 2.35 月營收動能／營收驚喜／產業鏈營收傳導（2026-10-14 開發，2026-10-23 收尾）

零 LLM 成本的量化基本面，全部用營收金額自己算，不用 `yoy_growth_pct` 欄位。

- **單位統一**：`tw_monthly_revenue` 單位混用——FinMind 回補寫「元」、每月 OpenAPI 排程寫「千元」（實測 2330 同一個月 FinMind=416,975,163,000、OpenAPI=416,975,163）。回補程式改寫千元，migration `20261014120000_normalize_revenue_units_to_thousands` 把舊資料換算回千元（以 `cumulative_revenue IS NULL` 且金額為 1000 的倍數辨識，OpenAPI 一定會寫 `cumulative_revenue`）。production 套用時，前一個 migration `20261014115900_backup_monthly_revenue_before_unit_fix` 會先把原始資料複製到 `tw_monthly_revenue_backup_20261014`（還原 SQL 寫在該 migration 註解裡）。確認 production 正常後要 DROP 這張備份表——**注意**：它不在 `schema.prisma` 裡，下次 `prisma migrate dev` 會偵測到 drift 並產生 DROP，要確認時機再接受。
  - 本機套用後檢查（2026-10-23）：32,560 筆裡剩 16 筆「疑似元」——都是千元金額剛好是 1000 的倍數（機率約千分之一，符合預期，不是殘留）；相鄰月份差 100 倍以上 57 筆，主要是 FinMind 單月單位錯誤（×0.001 後下個月 ×1000），由 `sanitizeRevenueSeries()` 在讀取時修正，另外是金控（2881/2882）營收本來就可能為負。
- **`revenueMomentum.ts`**：單月年增、近 3 月合計年增、加速／減速、歷史新高、同月新高、`surprisePct`（預期營收＝去年同月 × 公布前 3 個月年增倍數）。時間點規則：某月營收從「次月 11 日」起才算已知，回測與正式環境共用，避免偷看未來。
- **選股表**：`sectorTrendsQuery.ts` 新增 `revenueMomentum` 徽章欄位，`TrendTable.tsx` 顯示（只當資訊標記，不當過濾條件，理由見下方回測）。
- **基本面頁「營收驚喜榜」**（`RevenueSurpriseBoard.tsx`）：最新月營收比預期好／差最多的公司與公布期間股價反應，只呈現事實，不做推薦清單。
- **`chainRevenueFlow.ts`**：每條產業鏈每一層成分股的營收加總（只用當月與去年同期都有資料的同一批公司），並計算層與層之間的領先落後相關。
- **`historicalSignals.ts`**：研究腳本共用，把正式分類邏輯回溯套用到每個歷史日（`compare-track-record-exits.ts` 也改用這支，移除重複程式碼）。

**回測結論（2026-10-23，本機 dev DB 跑；本機資料不完整：驚喜回測 172 檔、籌碼回測 85 檔，production 資料更完整時值得重跑）**：

1. **營收驚喜**（`backtest-revenue-surprise.ts`，3,140 個公布事件，train/test 分界 2025-09-12）：
   - 大幅驚喜（≥+15%）40 日超額報酬：全期 +8.2%（全部事件 +4.6%），但 **train 只有 +1.8%（全部 +1.7%，等於沒有優勢）、test +13.2%**——效果集中在近一年多頭期間，不穩定。
   - 「大幅驚喜 × 市場沒反應」會補漲：**不成立**。train 是沒反應 +3.4% > 已反應 −0.4%，test 是沒反應 +9.0% < 已反應 +18.7%，兩段結論相反。
   - 頁面說明已依此改寫，不宣稱驚喜有穩定的超額報酬。
2. **產業鏈營收傳導**（`research-chain-revenue-leadlag.ts`，train/test 分界 2021-12）：**沒有任何一組**「lag≥1、train/test 相關都 ≥0.3 且高於同月相關」的穩定領先關係。各層營收大多是同月一起動（記憶體上中游同月相關 0.90），所以**不在頁面上講「X 層領先 Y 層」**。`chainRevenueFlow.ts` 保留，可呈現各層營收動能本身。
3. **營收 × 籌碼訊號**（`backtest-revenue-chip.ts`，進場訊號 1,255 筆、營收公布 2,143 筆，扣 0.585% 成本，train/test 分界 2026-01-21）：
   - Part B（只看營收公布）：營收加速 40 日超額 train +5.3% / test +20.4%，高於全部事件（+3.0% / +15.2%）；持平與減速最低。**營收加速本身有穩定的預測力**。
   - Part A（疊加在進場訊號上）：營收加速 40 日超額 +16.3% vs 全部 +14.1%（train +2.4pt、test +1.4pt），只有溫和加分。依訊號細分：投信轉買加速 +18.7% vs 非加速 +11.6%（最明顯）、合買幾乎沒差、底部型態反而是非加速較好。
   - 結論：選股表上只當資訊標記，不拿來過濾訊號。

### 2.36 回測穩健度檢查＋賣方訊號 badge 標示錯誤修正（2026-10-23）

**新增 `scripts/backtest-robustness.ts`**（唯讀）：對 `tw_signal_backtest_events` 檢查三件事——
1. **股票池／存活者偏差**：訊號報酬除了扣加權指數，再扣兩種基準——「扣同股」（同一檔股票任意一天進場的超額報酬）、「扣同日」（股票池全部股票同一天進場的平均報酬，同時扣掉股票池偏差跟當時市場狀態，最嚴格）。已下市股票不在資料庫裡，這部分偏差無法修正，腳本會列出疑似停止更新的股票數。
2. **多空頭**：訊號日加權指數在 200 日均線上／下分開算，加上逐年拆解。
3. **樣本數門檻**：依訊號月份整月重抽的 cluster bootstrap 算 90% 信賴區間（訊號在時間上高度聚集，一般 bootstrap 會低估誤差），以及隨機抽 N=100/200/500/1000 筆時平均值的波動範圍，用來檢查 `MIN_SAMPLE_SIZE_FOR_UI=500` 合不合理。

**本機結果只能當腳本驗證，不能當結論**：本機只有 1,401 筆事件、76 檔股票、幾乎都在 2025–2026 多頭，空頭樣本極少。值得注意的訊號：本機資料裡**賣方訊號（投信轉賣／合賣）之後的報酬跟買方訊號差不多一樣好**（20 日扣同日 +7%），代表賣方訊號可能沒有預測下跌的能力、只是抓到「有法人在動的熱門股」。**要在 production 資料上跑確認**（`DATABASE_URL="<production>" npx tsx scripts/backtest-robustness.ts`），如果 production 也是這樣，賣方分類的定位要重新思考。

**修正賣方訊號 badge 的命中率標示**：`TrendTable.tsx` 的回測 badge 對賣方訊號也顯示「X%勝率」，tooltip 寫「X% 的機率股價比大盤同期表現差」，但 X 實際上是 `winRatePct`（**報酬 > 0 的比例**），意思正好相反。以本機資料為例，combinedSell 會顯示「67%勝率」，但實際跑輸大盤的比例只有 41%。`getBacktestBadgeStats()` 新增 `underperformRatePct`（報酬低於大盤同期的比例），賣方 badge 改顯示「X%跑輸大盤」；研究簡報的 `BacktestValidationTable` 賣方列把「勝率」改標「上漲比例」。

**其他 P2 項目**：
- 美股 benchmark 對齊：`runUsDailyBatch.ts`、`calculateTrendSignal()` 改用日期對到 SPY 同一天（原本用陣列長度差推算），比照台股版。
- ETF 回填：production `/tw/etf` 實測 413 檔裡 349 檔已有近期價格（夜間回補排程已經補上），本機「只有 11 檔」是本機資料舊。剩下約 64 檔（0054 元大台商50、0058、0059、0060…）看起來是已下市的舊 ETF，無法回補。
- 代號核對：3131 弘塑是上櫃股、資料完整（504 天），已解決。4573 高明鐵是**興櫃**股——沒有 ±10% 漲跌幅限制（`limitMove` 邏輯不適用）、流動性很低，目前仍被當成一般股票分類，建議停用。

### 2.37 總經頁：台美股大盤均線位置＋韓股槓桿水位（2026-10-27）

**台股大盤均線位置／美股三大指數均線位置**（`indexMaStatus.ts` + `IndexMaPanel.tsx`，共用同一個元件）：
- 台股：加權指數（上市）、櫃買指數（上櫃）對週線(5)/月線(20)/季線(60)/半年線(120)；美股：S&P 500、那斯達克、道瓊對 50/100/200 日線。資料都是 `tw_daily_price` 既有的合成序列（美股三個來自 FRED，只有收盤價）。
- 每條均線顯示：收盤距離均線%（正＝站上）、均線近 5 日斜率箭頭、最近一次穿越（近 5 個交易日內的「N天前站上/跌破」會特別標出），以及整體排列（收盤>短均>…>長均＝多頭排列，反之空頭排列，其餘均線糾結）。點一列切換下方近一年走勢圖（收盤＋各均線）。

**韓股槓桿水位**（`dataGoKrClient.ts`、`syncKrLeverage.ts`、`krLeverage.ts`、`KrLeveragePanel.tsx`，新表 `kr_market_daily`，migration `20261027120000_add_kr_market_daily`）：
- 資料來源：韓國 data.go.kr 金融委員會 Open API（免費、自動核准），**需要使用者自己申請金鑰**並設定 `DATA_GO_KR_SERVICE_KEY`：「금융위원회_금융투자협회종합통계정보」的 `getGrantingOfCreditBalanceInfo`（信用融資餘額），以及「금융위원회_지수시세정보」的 `getStockMarketIndex`（KOSPI/KOSDAQ 指數與上市市值）。兩個 endpoint 都已確認存在（不帶金鑰呼叫回 `SERVICE_KEY_IS_NULL`）。原本想直接抓 KOFIA freesis 統計網站，但那是網站內部端點、需要偽裝瀏覽器，不採用。
- 槓桿水位＝融資餘額/上市市值在近 5 年的百分位（排除股價上漲讓融資金額自然變大的效果），KOSPI+KOSDAQ 合計判斷：前 10% 過熱、前 30% 偏高、後 20% 偏低；兩市場另外各自顯示融資餘額、5/20 日增減、比例與百分位，加上融資餘額 vs KOSPI 的雙軸圖。
- 同步接在既有的 `/api/cron/global-macro-sync`（GitHub Actions 每日觸發）與 `scripts/sync-global-macro-series.ts`；沒有金鑰時回傳 skipped、不算失敗，頁面顯示設定說明。第一次同步回補到 2016 年（API 實際可回溯多久未知）。
- **⚠️ 未用真實資料驗證**：信用融資 API 的回應欄位名稱只寫在附件 docx，網路上查不到，`MARGIN_KOSPI_FIELDS`/`MARGIN_KOSDAQ_FIELDS` 是依金融委員會 API 命名慣例推測的候選名稱——對不到時同步會失敗並列出實際欄位，照著補即可。金額單位假設是百萬韓元，寫入前會用「KOSPI 融資/市值」是否落在 0.05%~10% 檢查，不合理就拒絕寫入。UI 用暫時塞進本機 DB 的假資料截圖驗證過版面（亮/暗色），驗證完已刪除。

### 2.38 拿掉「每日異動」分頁，新增「再平衡」分頁：0050＋正2再平衡策略回測（2026-10-27）

**每日異動**：`/tw/report` 頁面與 `describeDailyDiff.ts`（只給頁面用的文案轉換）刪除，`TwSectionNav` 拿掉分頁。報告產生（`generateDailyReport()`，日更後自動跑，寫 `tw_daily_market_report`）**保留**，資料繼續累積，之後要恢復頁面不會有斷層；確定不要的話可以再把產生邏輯跟 `/api/cron/tw-daily-report` 一起拿掉。

**再平衡回測**（`src/lib/rebalance/simulate.ts` 純函式、`scripts/backtest-rebalance.ts` 離線跑、結果寫 `src/data/rebalanceBacktest.json`、頁面 `/tw/rebalance`）：
- **資料（22.8 年，2003-07 ~ 2026-10）**：0050 真實收盤＋除息日加回現金股利（含息報酬），2025-06-18 一拆四已還原。正2 00631L 2014-10-31 上市後用真實價格（不配息，2026-03-31 一拆二十二已還原）；上市前用「加權報酬指數日報酬 ×2 − 年化成本」模擬。資料來源都是 FinMind（`TaiwanStockPrice`、`TaiwanStockDividendResult`、`TaiwanStockTotalReturnIndex`），快取在 `.cache/rebalance/`。
- **模擬方式的發現**：一開始用「0050×2」模擬，逐年報酬跟真實 00631L 差很多（2024 年 0050 含息 +48.7%，×2 會是 +108%，但 00631L 實際 +59%）。原因是 00631L 的槓桿部位主要是台指期，追蹤的是**加權指數×2**（2024 年加權 +28.5%×2 ≈ 59%）。改用加權報酬指數後，校準成本年化 0.59%、年化追蹤誤差 8.5%，逐年差距多在 ±7 個百分點內，但大漲年份模擬會高估（2026 年模擬 +144% vs 真實 +116%）。
- **分割停牌**：分割期間 ETF 停牌好幾天（0050 2025-06-11~17、00631L 2026-03-25~30），交易日改以加權報酬指數為準，停牌日報酬 0、復牌日報酬涵蓋整段，避免重複計算。
- **策略（116 個）**：固定權重（正2 0~100%，每 10%）× 8 種再平衡方式（不再平衡／每月／每季／每半年／每年／偏離 ±5/10/20 個百分點）；趨勢切換（0050 含息指數站上 120/200 日線時正2 高權重、跌破時低權重，月底判斷、隔一個交易日收盤調整）；跌深加碼（回檔 ≥20%/30% 時拉高正2，創新高後回到平常權重）。交易成本：買 0.1425%、賣 0.2425%（含 ETF 證交稅 0.1%）。另外跑正2模擬成本 ±1% 的敏感度。

**結論**（頁面上的數字都是從 JSON 算，重跑回測會自動更新）：
1. **報酬最高的就是全押正2**：年化 25.6%（0050 為 15.0%），但最大回撤 −83%（2007-10 → 2008-11），2008 年 −71%，最長 6.6 年沒回到前高。混合配置裡正2比重越高報酬越高，沒有任何再平衡方式能讓混合配置贏過全押正2。
2. **再平衡頻率影響很小**：50/50 的 8 種再平衡方式年化只差 20.7%~22.5%，而且「買了不動」最高——這段期間正2長期跑贏0050，再平衡等於一直賣掉贏家。再平衡的價值在控制風險，不在提高報酬。
3. **槓桿的超額報酬幾乎都來自 2014 年以後**：模擬期（2003~2014）全押正2 年化 14.7% vs 0050 8.9%；真實期 37.1% vs 21.2%。
4. **風險調整後**：Calmar 最佳是「站上120日線 正2 100%／跌破 0%」（年化 23.1%、最大回撤 −70%）；Sharpe 最佳是「平常 0050、回檔 ≥20% 全換正2」（0.75）。但兩者在模擬期／真實期的排名差很多（第 5 名 vs 第 50 名、第 1 名 vs 第 57 名），不是穩定的最佳解。

### 2.39 財報 × 股價走勢相關性研究（2026-10-27）

`scripts/research-earnings-price.ts`（唯讀研究，不改正式功能）。資料：FinMind 單季綜合損益表（`TaiwanStockFinancialStatements`，新增 `fetchFinMindQuarterlyFinancials()`）＋ 2015 年起日線，快取在 `.cache/research-earnings/`。FinMind 免費額度 300 次/小時，全部 390 檔要約 2.5 小時；這次下載跑到背景任務時限停在 **283 檔**（10,896 個財報事件，2016Q1~2026Q1），剩下的再跑一次 `--fetch` 會從快取接續。公布日用法定期限（Q1 5/15、Q2 8/14、Q3 11/14、Q4 隔年 3/31），不偷看未來；train/test 以 2022-01-01 切。價格未還原除權息、股票池只有現在還在追蹤的股票（存活者偏差，各組都一樣）。

**A. 股價會先反應財報——相關性主要在公布「之前」**：該季開始到公布期限的超額報酬，跟 EPS 年增率的 Spearman 相關 0.27，每一年都在 0.22~0.38 之間（train 0.31、test 0.21），很穩定。EPS 大幅成長（≥50%）的公司公布前平均已跑贏大盤 12.2%（中位數 +3.7%），大幅衰退的跑輸 7.1%（中位數 −10.3%），由盈轉虧中位數 −12.7%。最可能的原因是月營收每月公布，一季的營收在財報出來前市場就已經知道了（2.35 節也驗證過營收加速本身有預測力）。

**B. 財報公布後的漂移很弱、不穩定**：公布期限後進場，EPS 分組之間 20/60 日超額報酬差距很小。大幅成長 60 日超額 train +3.9%、test −0.3%；大幅衰退 train −0.7%、test −0.7%；所有組別中位數都是負的（等權個股 vs 市值加權大盤）。只有「由虧轉盈」平均較好（60 日 +8.1%），但中位數 −1.4%，是少數大漲股撐起來的，test 期間也明顯變弱（+3.7%）。

**C1. 「財報好但股價還沒反應」不會補漲，「財報好、股價也已經漲」會延續**：EPS 成長 ≥15% 的公司，公布前已大漲（超額 ≥10%）者 60 日超額 +4.6%（train +4.9%／test +4.2%，兩段一致）；公布前跑輸大盤者 +1.8%（train +4.4%／test −1.4%，不穩定）。跟 2.35 營收驚喜的結論一致——比較像動能延續，不是補漲。

**C2. 平台進場訊號 × 最近一季財報**（本機 DB 2019-08 起、722 筆訊號）：沒有一致的方向——投信轉買搭配「財報衰退」反而 20 日 +7.1%（N=90）優於「財報成長」+3.0%（N=246），底部型態則是財報成長較好（+3.4% vs +1.3%）。**財報不適合拿來過濾進場訊號**。

**對選股策略的意涵**：財報公布時，大部分資訊已經反映在股價上，用季報當選股條件會太慢；同樣的基本面資訊，月營收（每月 10 日前公布）比季報早 1~2 個月，2.35 已驗證營收加速有穩定的預測力，應優先用營收。

### 2.40 選股表：大盤環境、流動性、自訂篩選排序（2026-12-29，路線圖 1~3）

**大盤環境**（`src/lib/trend/tw/marketRegime.ts`、`MarketRegimeBanner.tsx`）：選股表上方顯示加權指數 vs 200 日線（多頭／空頭、距離%、200 日線近 20 日斜率），定義跟 `backtest-robustness.ts` 一致。`getRegimeBacktestStats()` 用一條 SQL 把 `tw_signal_backtest_events` 依訊號日的大盤狀態分組，每個分類表頭多一行「多頭時／空頭時 20 日平均、勝率（賣方為跑輸大盤比例）、超額、N」，目前環境那一側標「目前」加粗；樣本 < `MIN_SAMPLE_SIZE_FOR_UI` 標「樣本不足」。

**流動性**：`computeVolatilityStats` 多算 `avgTurnover20dMillions`（近 20 個交易日 收盤×成交股數 平均，百萬元，`tw_daily_price.volume` 單位是股）。表格新欄「日均成交值」，不到 1 千萬變灰。

**族群內 PE 百分位**：`computePeerPe()` 一次撈全部台股最新 PE，在記憶體依族群排名（族群＝group_config 第一個收錄它的題材，含 leader；沒有就用 TWSE 產業別；有效 PE < 3 檔不排名；PE ≤ 0 視為無）。新欄「PE／族群」（P0＝最便宜，前 25% 標紅）。本機驗證跟既有的族群估值卡片數字一致（瑞鼎 P0、玉晶光 P25）。

**自訂篩選排序**（`src/lib/trend/screenerFilters.ts` 純函式＋`ScreenerControls.tsx`）：流動性門檻、月營收（加速或創新高／排除減速）、估值（族群較便宜一半／最便宜 25%）、法人成本（距投信成本 ±5%/±10%、站上外資與投信成本）、6 種排序。條件跨分類 tab 共用、存在 localStorage（`useSyncExternalStore` 讀，避免 hydration 不一致）；分類 tab 顯示篩選後檔數；篩選啟用時該欄沒資料的股票會被排除（「不知道」≠「符合」）。

**架構改變**：台股 `fetchSectorTrendsGrouped` 改成每個分類回傳全部（上限 `TW_MAX_PER_STATUS=200`），前端篩選後預設顯示 30 檔＋「顯示全部」。原本先切 30 檔再算，篩選只會在前 30 名裡篩，第 31 名以後符合條件的永遠看不到。美股維持原本 limit。

**已知限制**：族群 PE 百分位是「現在」的橫斷面比較，不是個股自己的歷史本益比區間（路線圖第 11 項）；大盤環境只用 200 日線一個定義。

### 2.41 每日監控中心＋PWA 推播（2026-12-29，路線圖 4~5）

**每日監控中心**（`/watchlist`，nav 的「交易紀錄」tab 改成「我的追蹤」，在 `/trade-log` 時一樣亮起；右上角的「觀察清單」連結拿掉）：
- **今日異動**：持倉出場規則提醒＋觀察清單／持倉在每日異動報告（`tw_daily_market_report`，2.38 拿掉頁面後一直有在產生）裡的事件——進出戰術分類、站上壓力／跌破支撐、穿越法人成本、底部型態進展。事件組裝是純函式 `src/lib/monitor/monitorEvents.ts`，頁面跟推播共用同一份。用語沿用異動報告的白名單（只描述客觀變化）；持倉出場提醒說的是「使用者採用的出場規則觸發了」。
- **持倉**：績效驗證頁的「我的進場追蹤」（`PositionTracker`）搬過來，績效驗證頁改成入口連結。
- **觀察清單**：每檔附今日訊號（含連續天數）、底部型態、距投信／外資成本、月營收動能、近 20 日走勢、站上壓力／跌破支撐、量少標記。**修正**：原本收盤價取自 `daily_trend_signals`（只有當天有分類才寫一筆），沒訊號的股票價格會停在舊日期，改用 `tw_daily_price`。
- 交易紀錄相關 server action 加上 `revalidatePath("/watchlist")`。

**PWA**：`src/app/manifest.ts`（start_url＝/watchlist）、`public/sw.js`（只處理 push／notificationclick，**不做離線快取**——選股資料每天變，快取舊頁面會讓人看到過期訊號）、`public/icons/`（`scripts/generate-pwa-icons.ts` 產生，零依賴；琥珀狼爪印）、layout 的 `appleWebApp`／`themeColor`、`next.config.ts` 讓 `/sw.js` 不被快取。

**Web Push**（`src/lib/push/`，套件 `web-push`）：
- 新表 `push_subscriptions`（migration `20261229120000_add_push_subscriptions`，手寫 SQL，用 `migrate diff` 確認跟 schema 一致；本機 `migrate dev` 會因為 2.35 的備份表 drift 要求 reset，所以沒用）。一人多裝置；推播服務回 404/410 直接刪，其他錯誤連續 5 次也刪。
- `PushSettings.tsx`：開啟／關閉／送測試。iOS 在 Safari 分頁裡沒有 PushManager，改顯示「加入主畫面」步驟（需要 iOS 16.4+）。
- **每日摘要**（`dailyDigest.ts`）接在 `runTwDailyPipeline` 的異動報告後面：每人一則，只送「今天才發生」的事件（`fresh`；已出場但交易紀錄沒平倉的持倉每天出現在頁面上，但只在觸發當天推一次）；沒事件不送；`lastDigestDate` 確保同一交易日只送一次（force 重跑不重複）。推播失敗只記 log，不讓日更算失敗。
- **驗證**：本機用 headless Chrome 走真實按鈕訂閱，訂閱寫入 DB（FCM endpoint），測試推播被 FCM 接受；發送失敗計數、同日不重送、沒有新事件不送也都測過。iOS 實機尚未測。

**上線前要做（需要部署平台權限）**：在 Railway 設定 `VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY`、`VAPID_SUBJECT`（`npx web-push generate-vapid-keys` 產生；subject 用 `mailto:` 或網站網址），沒設定時推播區塊顯示「尚未設定」、其他功能正常。migration 會在 `npm start` 的 `prisma migrate deploy` 自動套用。**金鑰產生後不要換**，換了所有既有訂閱都會失效。

### 2.42 AI 每日簡報、權限角色、總資金（2026-12-29）

**動機**：使用者決定路線圖 6~9 項往後延，優先解決「每天花很少時間知道平台抓到什麼重點、要注意什麼、持股怎麼調整」。

**設計：程式算事實 → 模型寫短文 → 程式核對**（不是讓 agent 自己查資料，理由：數字可追溯、成本固定、法遵用語可控）：
- `src/lib/brief/collectFacts.ts`：全市場事實（大盤環境＋是否今天改變、台美指數均線、韓股融資水位、題材資金流向三桶、各訊號分類的數量／今日新進／目前環境下的歷史表現、今日新多方訊號中流動性 ≥ 0.5 億的前 8 檔）＋個人事實（持倉報酬、比重、移動停利距離、出場規則狀態、法人成本距離、今日訊號、營收、觀察清單重點、今日事件、出場規則說明）。全部四捨五入好。
- `src/lib/brief/portfolio.ts`：部位計算（純函式）。單一持股 > 20%、單一族群 > 40% 視為比重偏高（一般主動型基金常見的風控上限，不是回測值）。每檔算出 `allowedActions`（hold／exit_rule／watch_risk／reduce_weight），模型只能從裡面挑，挑錯會被程式改回。
- `src/lib/brief/generateBrief.ts`：`claude-opus-5-5`（環境變數 `BRIEF_MODEL` 可換），effort medium，structured outputs 鎖定 JSON 格式（Opus 5.5 不支援強制 tool_choice，所以不沿用專案其他 LLM 解析的 forced tool 寫法），開 server-side fallback（模型拒答時同一次呼叫改用 `claude-opus-4-8`）。
- `src/lib/brief/verifyNumbers.ts`：輸出裡每個數字都要在 facts 找得到（允許四捨五入、0~10 整數放行）；找不到就把上一版接回對話要求重寫一次，還是不行標 `unverified`，頁面顯示警告、推播改用一般事件摘要。**限制**：是防「憑空捏造的數字」的安全網，不是完整保證——算錯但剛好等於 facts 裡另一個數字的情況抓不到。
- 存在新表 `daily_briefs`（每人每交易日一份，含 facts 方便回查），日更流程在異動報告之後、推播之前產生（`twDailyPipeline.ts`），有權限的人推播內容換成簡報標題＋高優先提醒。「我的追蹤」頁最上方顯示簡報、最近 10 份可切換，有「重新產生今日簡報」按鈕。

**權限**：`users.role`（member／admin，跟付費等級 tier 分開）。功能開放規則集中在 `src/lib/auth/permissions.ts`，AI 簡報目前只開給 admin；之後開放給付費會員只改那裡。設定角色：`DATABASE_URL="<production>" npx tsx scripts/set-user-role.ts <email> admin`（或在 Neon SQL editor 執行 `update users set role='admin' where email='...'`）。

**總資金**：`users.total_capital`，「我的追蹤」的持倉區塊可填，顯示持股市值／持股比例／現金比例／族群比重（超過 40% 標紅）。

**成本估計**：Opus 5.5 定價 $4／$20 每百萬 token。正式站事實約數千～一萬多 token，輸出含思考約數千 token，一份約 0.1 美元上下，需要重寫時加倍；一個人一個月（約 21 個交易日）約 2~4 美元。用 `BRIEF_MODEL=claude-sonnet-5-5` 約可再降一半。

**驗證**：本機（沒有 API key）測過事實收集、沒 key 時存成 failed、數字核對、權限（member 看不到簡報）、頁面版面（用手寫的本機假簡報渲染，測完已刪除）。**真實模型輸出尚未在本機跑過**，要在正式站按「產生今日簡報」第一次驗證。migration：`20261229140000_add_roles_capital_daily_briefs`。

### 2.43 全市場今日異動頁、匯出 CSV、重設密碼腳本（2026-12-29）

**今日異動（路線圖 7）**：恢復 `/tw/report`，`TwSectionNav` 加回分頁（選股旁邊）。資料仍是每日自動產生的 `tw_daily_market_report`，沒有改產生邏輯。跟舊版的差別：多空並排、每欄先列 10 筆其餘可展開（舊版超過 30 筆看不到）、可切換最近 10 個交易日（`?date=YYYY-MM-DD`，沒有那天的報告就顯示最新一份）、每列連到個股頁。整理邏輯是純函式 `src/lib/trend/tw/marketReportView.ts`，舊報告缺欄位／缺 price 會容錯。

**匯出 CSV（路線圖 8）**：選股表匯出「目前分類、套用篩選排序後」的全部股票（不只畫面上的 30 檔）；觀察清單匯出整份含備註。`src/lib/csv.ts`：UTF-8 BOM（Excel 中文不亂碼）、0 開頭的代號寫成 `="0050"`（Excel 不吃掉 0；用程式讀檔時要自己去掉）、公式開頭的文字加 `'`。

**重設密碼**：`scripts/reset-password.ts <email>`，互動輸入新密碼（網站還沒有「忘記密碼」流程）。session 是無狀態 JWT，重設不會登出已登入的裝置。

### 2.44 選股頁加速、載入畫面、條件式進場回測腳本（2026-12-29）

**選股頁慢（正式站實測 5~7 秒，API 4~12 秒）的原因與修正**：
- `computePeerPe` 用 Prisma `findMany` + `distinct` 取每檔最新 PE。Prisma 的 `distinct` 是把**整張歷史表撈回來再在記憶體去重**（SQL 沒有 DISTINCT 也沒有 LIMIT），資料每天增加、越來越慢。改成 `LATERAL ... LIMIT 1` 的 raw SQL。relation 的 `take: 1`（月營收）也一樣會撈全部，改成共用已經載入的營收歷史。**之後在大表上不要用這兩種寫法**；`computeChainSignals.ts`、`queryMonitor.ts` 還有 `distinct` 用法，未處理。
- `revenueMomentum.ts` 的 `addMonths` 每次建 `Date`，佔選股查詢七成以上 CPU，改成整數運算（用本機 32,560 筆營收比對，新舊結果完全相同）。
- 加記憶體快取 `src/lib/cache/marketCache.ts`（10 分鐘，日更寫入後清除）。只用在頁面／API 層（`cachedScreener.ts`），日更流程的 AI 簡報直接查原始資料。
- 改寫前後選股查詢輸出逐位元相同；本機 `/tw` 首次約 0.3 秒、快取後約 0.01 秒。

**載入畫面**：`src/app/loading.tsx` 全站共用，點分頁會立刻切換。

**條件式進場（路線圖 22 第 1 步）**：進場規則純函式 `src/lib/trend/tw/entryPlan.ts`，回測 `scripts/backtest-entry-plan.ts`（唯讀，420 種規則組合，train 選、test 驗證，以月為單位重抽信賴區間，列出沒買到的訊號後來的表現）。本機資料只涵蓋約百檔、多頭為主，只拿來驗證腳本，**結論要等正式站資料跑完**，UI 也等結論再做。

### 2.45 法人在看什麼、法人賣超改標示、頁面整理、進場區間回測（2026-12-29）

**法人報告／法說會資料修復（路線圖 13 的前提）**：
- 正式站 21 篇法人報告**沒有任何一檔連到個股**。文章寫「昇達科（3491）」，`resolveStockMention.ts` 只認純代號或純名稱。改成先拆出代號比對（`splitNameAndTicker`、`matchTrackedTwStock`）。
- 法說會欄位外漏：模型把後面欄位連標籤一起寫進前一欄，自己的欄位填 `placeholder`／`-`／`x`，strict 模式擋不住。`repairEarningsCall.ts` 把內容放回正確欄位，新解析與舊資料共用；用正式站公開頁面的 63 筆驗證，35 筆有修復，修完沒有殘留。
- 舊資料由 `repairStoredReports.ts` 修復，接在法人報告、法說會兩個排程開頭，**不重新呼叫 LLM**，重跑不會重複修。上線後要等下一次排程跑完，標記才會出現。

**選股表「法人關注」**（`src/lib/attention/`）：股票名稱旁標「報告 N 篇」「法說正面／轉正面／負面」，可篩選、排序、匯出（CSV 29 欄）。報告看近 30 天，法說會看近 100 天，「轉正面」＝最新一場正面、至少 45 天前的上一場不是正面。**這兩項沒有回測過**，畫面有註明。

**「法人在看什麼」頁**（原法人報告頁）：最常被點名的股票、報告立場 vs 外資投信近 20 個交易日實際買賣超金額、法人實際買最多的股票、報告寫的驗證條件與瓶頸、反覆出現的關鍵字。`tw_institutional_trading` 的欄位名是 shares，**存的是張**。

**法人賣超降級（路線圖 6）**：正式站 20 日統計（取自公開選股頁，沒有重跑 `backtest-robustness.ts`）：

| 訊號 | 樣本 | 平均報酬 | 超額 | 空頭時超額 |
|---|---|---|---|---|
| 投信轉賣 | 90,941 | +1.54% | −0.23% | +0.31% |
| 投信外資合賣 | 24,061 | +1.61% | −0.39% | +0.41% |
| 投信轉買 | 89,997 | +1.78% | +0.32% | |
| 投信外資合買 | 28,119 | — | +0.24% | |
| 底部出現 | 5,672 | +3.02% | +1.07% | |

法人賣超後股價平均仍上漲，不能當賣出或放空依據：「空方」改名「法人賣超（參考）」，說明框文字隨回測數字變動（`SignalEvidence.tsx`）；AI 簡報不再把它列為警示或風險。投信轉買、合買的超額低於一趟成本 0.585%，同樣標明「單靠這個訊號，扣掉成本後沒有贏過大盤」。

**頁面整理（路線圖 21）**：再平衡移到 `/macro/rebalance`（舊網址轉址）；台指期、預期差維持隱藏，預期差要先綁使用者並檢查登入才能恢復；YouTube 管線保留（個股頁與產業鏈簡報在用）；板塊篩選標明只影響選股表。

**進場區間（路線圖 22）**：`entryPlan.ts` 加入大量 K 棒區間（訊號日或近 10 日內、量達 20 日均量 1.5／2 倍的那根的最低～最高）與投信／外資成本 ±3／5／10%，高於區間不追或掛上緣等拉回。回測加「開盤在區間上面／裡面／下面」的比較，共 460 種規則。本機資料太少，不下結論。

---

## 三之一、基金經理人視角評估與優化路線圖（2026-12-29）

以「專業基金經理人拿 WolfTrack 當選股工具」的角度盤點。**強項**是台股籌碼訊號＋誠實的回測驗證（扣成本、train/test、存活者偏差檢查、站不住的結論老實寫）；**最大缺口**是投組／風險層，**其次**是功能各自成頁，沒有串成「判斷大盤 → 選股 → 建倉 → 追蹤」的工作流程。

### 評估摘要

**實用**：籌碼分類選股表＋旁邊直接標回測結果；外資／投信成本、支撐壓力、籌碼集中度；月營收加速（已驗證有預測力、不偷看未來）；績效驗證頁；產業鏈／題材簡報＋族群估值比較；研究紀律本身。

**缺少**：投組層（權重、產業集中度、beta、相關性、部位大小、流動性與出清天數）；自訂篩選排序；選股表沒有估值欄位；個股歷史本益比區間；融資融券／借券／外資持股比例／分點；警示推播；事件日曆；匯出；空頭期驗證；股票池只有科技＋金融。

**有做但沒串起來**：總經頁跟選股表脫節（訊號報酬很依賴多頭，選股表卻看不到大盤環境）；營收加速只是小標記，不能篩選；個人追蹤分散在觀察清單／交易紀錄／績效驗證頁「我的進場追蹤」三處，觀察清單只有收盤價（而且取自稀疏的 `daily_trend_signals`，股票沒訊號時價格會停在舊日期）；每日異動報告仍每天產生但頁面已隱藏；法人報告／法說會／YouTube 沒有回饋到選股表；賣方訊號可能沒有預測下跌的能力卻是首頁主分頁；再平衡頁跟選股無關；板塊篩選範圍容易誤會。

### 優化順序（效益高、難度低的先做）

難度：S＝1 天內、M＝數天、L＝一週以上或需要新資料源。效益以「基金經理人每天選股／控風險」的實際影響評估。

| 順序 | 項目 | 難度 | 效益 | 狀態 |
|---|---|---|---|---|
| 1 | 選股表顯示大盤環境（加權指數 vs 200 日線）＋各訊號分多空頭的歷史表現 | S | 高 | ✅ 2026-12-29（見 2.40） |
| 2 | 流動性：20 日均成交值欄位與門檻篩選 | S | 高 | ✅ 2026-12-29（見 2.40） |
| 3 | 選股表自訂篩選／排序：營收加速、族群內 PE 百分位、距法人成本、成交值 | M | 高 | ✅ 2026-12-29（見 2.40） |
| 4 | 觀察清單改成每日監控中心：合併觀察／持倉／交易紀錄入口，顯示今日訊號與異動 | M | 高 | ✅ 2026-12-29（見 2.41） |
| 5 | PWA＋Web Push：每日收盤後推播觀察清單與持倉的異動 | M | 高 | ✅ 2026-12-29（見 2.41） |
| 6 | 用 production 資料重跑 `backtest-robustness.ts`，決定賣方訊號降級或改標示 | S | 中 | ✅ 2026-12-29 改標示（見 2.45） |
| 7 | 恢復「全市場今日異動」頁（報告一直有在產生，只差頁面） | S | 中 | ✅ 2026-12-29（見 2.43） |
| 8 | 選股表／觀察清單匯出 CSV | S | 中 | ✅ 2026-12-29（見 2.43） |
| 9 | 融資融券、借券賣出（FinMind `TaiwanStockMarginPurchaseShortSale` 等） | M | 中高 | 待辦 |
| 10 | 外資持股比例變化（FinMind `TaiwanStockShareholding`），修正 Foreign_Score 偏離 spec 的問題 | M | 中 | 待辦 |
| 11 | 個股歷史本益比河流圖（FinMind `TaiwanStockPER` 有歷史） | M | 中 | 待辦 |
| 12 | 事件日曆：除權息、營收公布、法說會 | M | 中 | 待辦 |
| 13 | 法人報告／法說會提及回饋到選股表（「近期被提及」「法說語氣轉正」標記） | M | 中 | ✅ 2026-12-29（見 2.45） |
| 14 | 全市場相對強弱（RS）排名欄位 | M | 中 | 待辦 |
| 15 | 回測延伸到 2016 年起的完整歷史，UI 標示空頭期樣本數 | M | 中 | 待辦 |
| 16 | 投組層：持倉權重、產業集中度、beta、相關性、出清天數（承接 4 的持倉資料） | L | 高 | 待辦 |
| 17 | 部位大小建議（依波動度／停損距離），接在 16 之後 | M | 中 | 待辦 |
| 18 | 財務品質：毛利率／營益率趨勢、ROE、自由現金流、負債比 | L | 中 | 待辦 |
| 19 | 股票池擴回全市場（含傳產） | M | 中 | 待辦（資料成本） |
| 20 | 券商分點、法人共識預估 | L | 中 | 待辦（需付費資料源） |
| 21 | 清理：再平衡頁移到總經／資產配置區、決定隱藏頁（台指期、預期差、YouTube 管線）去留、板塊篩選範圍 UI（backlog 10） | S | 低 | ✅ 2026-12-29（見 2.45） |
| 22 | 明日進場改成「條件式進場計畫」：開盤出現什麼情況、在什麼價格進場、什麼情況不進場（規格見下） | M | 高 | 進行中：回測腳本完成，待用正式站資料執行（見 2.44、2.45） |

### 第 22 項規格草稿：條件式進場計畫

**現況**：訊號出現後，績效驗證頁一律顯示「明日開盤進場」（`TrackRecordTable.tsx`），模擬也固定用隔天開盤價成交（`trackRecordSim.ts`），沒有考慮隔天跳空太高、開低跌破支撐等情況。

**目標**：每檔新訊號在收盤後就算好隔天的劇本，每個劇本都有明確的觸發條件與價格。以下是待回測的候選，**不是定案，門檻由回測決定**：

**進場區間（使用者 2026-12-29 補充）**：用前一段大量 K 棒的高低區間或法人成本，給出建議進場區間；開盤超過區間上緣就不追高。

| 隔天情況 | 計畫 |
|---|---|
| 開盤在可接受區間內（例如距訊號日收盤 ±X%，X 可依波動度調整） | 開盤價進場 |
| 跳空開高超過上限 | 不追；掛限價等拉回（訊號日收盤價或投信成本附近），當天沒碰到就取消 |
| 開低但守住支撐／法人成本 | 站回指定價位才進場 |
| 開低且跌破支撐，或底部型態失效 | 取消進場 |
| 底部型態「接近突破」 | 突破頸線價才進場 |

**做法**：
1. 先回測再上 UI：進場規則抽成純函式，跟 `trackRecordSim.ts` 共用；跟「一律隔天開盤買」比較每種訊號的報酬、勝率、**成交率**，以及沒成交的那些後來漲跌多少（避免只看成交樣本的偏差）；沿用 train/test 分段與扣成本。沒有比較好的條件就不採用，照實寫。
2. 只有日 K（開高低收），看不到盤中先後順序與盤中量：條件只能用開盤價、觸價、收盤價；同一天可能多個價位都碰到時採保守假設。成交價要符合升降單位，並處理漲跌停買不到的情況。
3. 顯示位置：績效驗證頁的今日新訊號、「我的追蹤」、每日推播；記錄進場時可帶入計畫價。用語寫成「規則：若…則…」，不寫預測。
4. 績效驗證若改用新進場規則，要標示規則切換日期，不能跟舊規則的績效混在一起。

---

## 四、環境/操作備忘

- 本地 DB：既有 Homebrew Postgres 17（非 Docker），資料庫名稱 `wolftrack`
- `npx prisma db seed`：seed 美股 sectors/stocks/themes + 台股 sectors/stocks（**不含**任何訊號資料，避免覆蓋真實資料）
- `npm run seed:mock-signals`：美股假訊號資料（demo 用，會覆蓋掉已存在的真實資料，小心使用）
- `npm run seed:tw-mock-signals`：台股假訊號資料（demo 用，目前台股沒有真實資料源，可放心跑）
- `npm run market:test` / `npm run market:batch`：美股真實資料（Polygon.io）
- `npx tsx scripts/tw-backfill.ts [ticker1,ticker2,...]`：台股真實資料歷史回填（TWSE，一次性/低頻，全量約30-40+分鐘，建議背景執行）
- `npx tsx scripts/tw-daily-batch.ts [ticker1,ticker2,...]`：從 DB 讀回歷史算台股訊號（輕量，不打 API，`tw-backfill.ts` 跑完後才有資料可算）
- `npx tsx scripts/test-twse-connection.ts [stockNo]`：快速測 TWSE 連線
- 修改 `prisma/schema.prisma` 後，除了 `prisma generate`，**dev server 也要重啟**才會讀到新的 Prisma Client（HMR 不會自動更新 generated client）
