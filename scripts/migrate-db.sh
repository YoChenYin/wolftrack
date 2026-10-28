#!/usr/bin/env bash
# 2026-10-29：把production資料庫從Zeabur整包搬到Railway（見docs/railway-migration.md）。
# 只讀來源資料庫；目標資料庫必須是空的（避免覆蓋到已經有資料的庫），搬完逐表比對筆數。
#
# 用法（連線字串用環境變數傳，不要寫進檔案或指令歷史）：
#   read -rs SOURCE_DATABASE_URL && export SOURCE_DATABASE_URL   # 貼上Zeabur的連線字串
#   read -rs TARGET_DATABASE_URL && export TARGET_DATABASE_URL   # 貼上Railway Postgres的DATABASE_PUBLIC_URL
#   bash scripts/migrate-db.sh
set -euo pipefail

: "${SOURCE_DATABASE_URL:?請先設定 SOURCE_DATABASE_URL}"
: "${TARGET_DATABASE_URL:?請先設定 TARGET_DATABASE_URL}"

# pg_dump/pg_restore版本要 >= 伺服器版本，用Homebrew的Postgres 17（可以讀寫16/17的伺服器）
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"
DUMP_DIR="${DUMP_DIR:-$HOME/wolftrack-db-backup}"
mkdir -p "$DUMP_DIR"
chmod 700 "$DUMP_DIR"
DUMP_FILE="$DUMP_DIR/wolftrack-$(date +%Y%m%d-%H%M%S).dump"

echo "來源版本：$("$PG_BIN/psql" "$SOURCE_DATABASE_URL" -Atc 'show server_version')"
echo "目標版本：$("$PG_BIN/psql" "$TARGET_DATABASE_URL" -Atc 'show server_version')"

existing=$("$PG_BIN/psql" "$TARGET_DATABASE_URL" -Atc "select count(*) from information_schema.tables where table_schema = 'public'")
if [ "$existing" != "0" ]; then
  echo "目標資料庫 public schema 已經有 $existing 張表，為了避免覆蓋資料先中止。確認是要清掉的話自己手動清空再重跑。" >&2
  exit 1
fi

echo "1/3 匯出來源資料庫 -> $DUMP_FILE"
"$PG_BIN/pg_dump" --format=custom --no-owner --no-acl --dbname="$SOURCE_DATABASE_URL" --file="$DUMP_FILE"
ls -lh "$DUMP_FILE"

echo "2/3 匯入目標資料庫"
"$PG_BIN/pg_restore" --no-owner --no-acl --exit-on-error --dbname="$TARGET_DATABASE_URL" "$DUMP_FILE"

echo "3/3 逐表比對筆數"
tables=$("$PG_BIN/psql" "$SOURCE_DATABASE_URL" -Atc "select tablename from pg_tables where schemaname = 'public' order by tablename")
mismatch=0
for t in $tables; do
  src=$("$PG_BIN/psql" "$SOURCE_DATABASE_URL" -Atc "select count(*) from public.\"$t\"")
  dst=$("$PG_BIN/psql" "$TARGET_DATABASE_URL" -Atc "select count(*) from public.\"$t\"")
  if [ "$src" = "$dst" ]; then
    printf "  ok  %-45s %s\n" "$t" "$src"
  else
    printf "  !!  %-45s 來源 %s / 目標 %s\n" "$t" "$src" "$dst"
    mismatch=1
  fi
done

if [ "$mismatch" = "1" ]; then
  echo "有資料表筆數不一致，不要切換流量，先查原因。" >&2
  exit 1
fi
echo "全部資料表筆數一致。備份檔保留在 $DUMP_FILE（含完整資料，確認搬遷完成後自行刪除或妥善保存）。"
