# 從 Zeabur 搬到 Railway（2026-10-29）

原因：Zeabur 發生資安事件。這次一起把所有金鑰換新，搬完把 Zeabur 上的服務、資料庫、GitHub 授權全部刪掉。

**標「你」的步驟需要在網頁後台操作**（本機沒有 Railway CLI / gh CLI）；標「Claude」的可以交給 Claude 在本機跑。

建議時段：台北時間平日 **10:00–16:00**。這段時間沒有排程在寫資料（台股日更 17:00 起、美股 07:30、回補 02:00、轉錄 01:00、法說會 06:00）。

---

## 0. 準備（你）

- 註冊 Railway（https://railway.com），用 GitHub 登入，並授權 Railway 讀取 `YoChenYin/wolftrack`。
- 方案：Hobby（US$5/月，含 US$5 用量額度）就夠跑這個服務；超出依用量計費。

## 1. 建 Neon 資料庫（你）

2026-11-26 改：資料庫不放 Railway，改用 Neon 免費版，Railway 只跑 app，壓在 Hobby 的 US$5 內。

1. 先在 Zeabur 的 Postgres 查大小：`select pg_size_pretty(pg_database_size(current_database()));`。Neon 免費版每個 project 上限 **1 GB**，超過 ~750 MB 就不建議（`scripts/migrate-db.sh` 會擋）。`tw_monthly_revenue_backup_20261014` 這類備份表確認不要了可以先刪。
2. https://console.neon.tech → **New Project**：Postgres **18**（跟 Zeabur 同版本，本機要有 `brew install postgresql@18`）、Region **AWS Asia Pacific (Singapore)**。
3. 專案 → **Branches → main → Compute → Edit**：最小 0.25 CU、最大 **0.5 CU**（免費版每月 100 CU-hours，壓低上限才不會一次跑大批次就燒光；用完的話資料庫會停到下個月）。
4. **Connect** 對話框複製兩串（都會帶 `sslmode=require`）：
   - **Pooled connection 開啟**（host 有 `-pooler`）→ 之後填 Railway 的 `DATABASE_URL`
   - **Pooled connection 關閉**（直連）→ 搬資料用，以及 Railway 的 `DIRECT_DATABASE_URL`（`prisma migrate deploy` 要用，不能走 pooler）

## 2. 凍結 Zeabur 的寫入（你）

避免搬資料途中又有新資料寫進 Zeabur、搬完就漏掉：

1. GitHub repo → **Actions** → 左側每個 workflow（Daily batch、Earnings call analysis、TW history backfill、YouTube transcribe）→ 右上 `…` → **Disable workflow**。
2. Zeabur 服務 → 環境變數加 `DISABLE_IN_APP_SCHEDULER=1` → 重新部署（關掉站內的台股日更排程）。或者直接暫停整個服務。
3. Zeabur Postgres → 連線資訊 → 複製**外部連線字串**（public connection string）。

## 3. 搬資料（你提供連線字串，Claude 或你執行）

```bash
read -rs SOURCE_DATABASE_URL && export SOURCE_DATABASE_URL   # 貼上 Zeabur 連線字串（不會顯示在畫面上）
read -rs TARGET_DATABASE_URL && export TARGET_DATABASE_URL   # 貼上 Neon 的直連網址（沒有 -pooler 那串）
bash scripts/migrate-db.sh
```

腳本會：確認目標是空的 → `pg_dump` 匯出（備份檔存在 `~/wolftrack-db-backup/`）→ `pg_restore` 匯入 → 逐表比對筆數。全部 `ok` 才繼續下一步；有 `!!` 就停下來查。

搬完後在 Neon **SQL Editor** 跑一次（伺服器端查詢逾時的保底設定）：

```sql
ALTER ROLE neondb_owner SET statement_timeout = '30s';
```

本機已用「本機 DB → 空的本機 DB」實測過：36 張表筆數全部一致，`_prisma_migrations` 也一起搬過去，Railway 上的 `prisma migrate deploy` 會判定 schema 已是最新。

## 4. 部署 app（你）

1. Railway → **New Project → GitHub Repo → YoChenYin/wolftrack**，Region 選 **Southeast Asia (Singapore)**（跟 Neon 同區）。
   - repo 根目錄的 `railway.json` 已經設好：build `npm run build`、start `npm start`（會先跑 `prisma migrate deploy`）、health check `/api/health`（要連得上資料庫才算啟動成功）、失敗自動重啟。
2. app 服務 → **Variables**，全部用**新的值**（舊的都可能外洩過）：

   | 變數 | 值 |
   |---|---|
   | `DATABASE_URL` | Neon 的 **Pooled** 網址（host 有 `-pooler`） |
   | `DIRECT_DATABASE_URL` | Neon 的**直連**網址（給 `prisma migrate deploy`） |
   | `CRON_SECRET` | 新產生：本機跑 `openssl rand -hex 32` |
   | `SESSION_SECRET` | 新產生：`openssl rand -base64 32`（換掉後所有使用者要重新登入） |
   | `ANTHROPIC_API_KEY` | 到 https://console.anthropic.com/settings/keys 建新的，**並刪除舊的** |
   | `POLYGON_API_KEY` | 到 Polygon 後台重新產生，舊的作廢 |
   | `DATA_GO_KR_SERVICE_KEY` | 選填，韓股槓桿水位用（見 `.env.example`） |

3. app 服務 → **Settings → Networking → Generate Domain**，會拿到 `xxx.up.railway.app`（之後要綁自己的網域也在這裡）。
4. **不要把 replicas 調成大於 1**：站內排程（`src/instrumentation.ts`）每個 instance 都會跑一份。真的要多 instance 時，除了一個以外都要設 `DISABLE_IN_APP_SCHEDULER=1`。

5. **不要**開 Railway 的 Serverless（App Sleep）：站內台股日更排程要 app 一直醒著。

## 5. 驗證（Claude 可以幫忙跑）

- `https://<新網域>/api/health` → `{"status":"ok"}`
- `/tw`、`/tw/rebalance`、`/macro`、`/tw/fundamentals`（營收驚喜榜）正常顯示，資料日期跟 Zeabur 停寫前一致
- 登入/註冊正常（`SESSION_SECRET` 換了，舊登入會失效是預期的）
- Railway app 服務 log 看得到 `prisma migrate deploy` 跑完、沒有錯誤

## 6. 接回排程（你）

1. GitHub repo → **Settings → Secrets and variables → Actions**：
   - `APP_URL` 改成 `https://<新網域>`（不要結尾斜線）
   - `CRON_SECRET` 改成步驟 4 的新值（跟 Railway 上的一字不差）
2. 回到 **Actions**，把步驟 2 停用的 workflow 全部 **Enable**。
3. 手動觸發一次 **Daily batch → Run workflow**，確認各 step 是綠的（`global-macro-sync`、`tw-daily` 會回 skipped/done，都算正常）。
4. 啟動 log 要看得到 `[tw-daily-scheduler] started`（沒有就代表站內排程沒啟動）；隔天 18:00 後確認 `/tw` 的資料日期有更新到當天。

## 7. 收掉 Zeabur（你，確認 Railway 穩定跑 1–2 天後）

1. Zeabur 刪除 app 服務、Postgres、整個專案。
   - 一週後到 Neon **Monitoring/Usage** 看 CU-hours 的速度，月底推估 > 80 就要處理。
   - **TW history backfill** 的每日排程已拿掉（2026-08-17 就全部回補完，之後每天空跑 5 小時，會讓 Neon 無法休眠）；有新上市股票要補歷史時再手動 Run workflow。
2. **撤銷 Zeabur 的 GitHub 授權**：GitHub → Settings → Applications → Installed GitHub Apps（以及 Authorized OAuth Apps）→ Zeabur → Uninstall / Revoke。Zeabur 原本有讀這個 repo 的權限。
3. 本機 `~/wolftrack-db-backup/` 的備份檔含完整使用者資料（含密碼雜湊），確認不需要後刪除，或移到加密的地方保存。
4. 更新 `docs/progress-status.md` 正式站網址。

## 回滾

Railway 出問題時：Zeabur 刪除前，把 Zeabur 的 `DISABLE_IN_APP_SCHEDULER` 拿掉、GitHub secrets 的 `APP_URL`/`CRON_SECRET` 改回去即可（Zeabur 停寫後的新資料只在 Railway 上，回滾會遺失那段，需要時用 `pg_dump` 反向搬回）。
