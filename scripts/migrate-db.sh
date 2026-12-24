#!/usr/bin/env bash
# 把production資料庫從Zeabur整包搬到Neon（見docs/railway-migration.md）。
# 只讀來源資料庫；目標資料庫必須是空的（或明確加RESET_TARGET=1清空），搬完逐表比對筆數。
#
# 2026-12-24改寫成分批匯入：2026-11-27實測，Neon免費版運算節點在長時間連續COPY時會自己重啟
# （pg_restore單連線、--jobs=4平行都在匯入大表途中被切斷）。現在：
#   - 小表：從pg_dump備份檔匯入
#   - 大表（>10萬筆、有整數id）：從來源直接每CHUNK筆一批搬，每批各自commit，失敗只重跑那一批
#   - 每一步失敗都會等Neon恢復再重試
#
# 用法（連線字串用環境變數傳，不要寫進檔案或指令歷史）：
#   read -rs SOURCE_DATABASE_URL && export SOURCE_DATABASE_URL   # 貼上Zeabur的連線字串
#   read -rs TARGET_DATABASE_URL && export TARGET_DATABASE_URL   # 貼上Neon的「直連」網址（不是-pooler那串）
#   bash scripts/migrate-db.sh
#   目標已經有舊資料、確定要整個覆蓋：RESET_TARGET=1 bash scripts/migrate-db.sh
set -uo pipefail

: "${SOURCE_DATABASE_URL:?請先設定 SOURCE_DATABASE_URL}"
: "${TARGET_DATABASE_URL:?請先設定 TARGET_DATABASE_URL}"
S=$SOURCE_DATABASE_URL
T=$TARGET_DATABASE_URL

# pg_dump/pg_restore版本要 >= 伺服器版本。Zeabur跟Neon都是Postgres 18，用Homebrew的postgresql@18
B="${PG_BIN:-/opt/homebrew/opt/postgresql@18/bin}"
DUMP_DIR="${DUMP_DIR:-$HOME/wolftrack-db-backup}"
CHUNK="${CHUNK:-100000}"
mkdir -p "$DUMP_DIR" && chmod 700 "$DUMP_DIR"
DUMP_FILE="$DUMP_DIR/wolftrack-$(date +%Y%m%d-%H%M%S).dump"
TOC_FILE="$DUMP_DIR/restore-small-tables.list"

die() { echo "$*" >&2; exit 1; }

wait_target() {
  for i in $(seq 1 30); do
    PGCONNECT_TIMEOUT=20 "$B/psql" "$T" -Atqc "select 1" >/dev/null 2>&1 && return 0
    echo "  等目標資料庫恢復…($i/30)"; sleep 10
  done
  die "目標資料庫連不上，中止"
}

retry() { # retry <描述> <cmd...>
  local desc=$1; shift
  for attempt in 1 2 3 4 5; do
    wait_target
    "$@" && return 0
    echo "  !! $desc 失敗（第 $attempt 次），15秒後重試"; sleep 15
  done
  die "$desc 重試5次都失敗，中止"
}

echo "來源版本：$("$B/psql" "$S" -Atc 'show server_version')"
echo "目標版本：$("$B/psql" "$T" -Atc 'show server_version')"

# Neon免費版每個project儲存上限1GB（還沒算WAL/歷史保留），超過就寫不進去
src_bytes=$("$B/psql" "$S" -Atc 'select pg_database_size(current_database())')
echo "來源資料庫大小：$("$B/psql" "$S" -Atc "select pg_size_pretty($src_bytes::bigint)")"
if [ "${ALLOW_LARGE:-0}" != "1" ] && [ "$src_bytes" -gt $((750 * 1024 * 1024)) ]; then
  die "來源超過750MB，Neon免費版（1GB）放不下或很快會滿。先清掉不需要的資料，或確定要搬就加 ALLOW_LARGE=1 重跑。"
fi

existing=$("$B/psql" "$T" -Atc "select count(*) from information_schema.tables where table_schema = 'public'")
if [ "$existing" != "0" ]; then
  [ "${RESET_TARGET:-0}" = "1" ] || die "目標資料庫 public schema 已經有 $existing 張表。確定要整個清掉重搬就加 RESET_TARGET=1。"
  echo "0/6 清空目標 public schema（RESET_TARGET=1）"
  "$B/psql" "$T" -v ON_ERROR_STOP=1 -qc "SET client_min_messages = warning; DROP SCHEMA public CASCADE; CREATE SCHEMA public;" || die "清空目標失敗"
fi

echo "1/6 匯出來源資料庫 -> $DUMP_FILE"
"$B/pg_dump" --format=custom --no-owner --no-acl --dbname="$S" --file="$DUMP_FILE" || die "pg_dump失敗"
chmod 600 "$DUMP_FILE"
ls -lh "$DUMP_FILE"

# 超過10萬筆、而且有整數id可以切區間的表，改用分批搬
big_tables=$("$B/psql" "$S" -Atc "
  select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
  join information_schema.columns col on col.table_schema = 'public' and col.table_name = c.relname
   and col.column_name = 'id' and col.data_type in ('integer', 'bigint')
  where n.nspname = 'public' and c.relkind = 'r' and c.reltuples > 100000 order by 1")
echo "分批搬的大表：$(echo $big_tables)"

echo "2/6 建表結構"
retry pre-data "$B/pg_restore" --no-owner --no-acl --exit-on-error --section=pre-data -d "$T" "$DUMP_FILE"

echo "3/6 小表資料（從備份檔）"
exclude=$(echo "$big_tables" | paste -sd'|' -)
"$B/pg_restore" -l "$DUMP_FILE" | grep -vE "TABLE DATA public ($exclude) " > "$TOC_FILE"
restore_small() {
  # 重試時先清掉上一次匯入一半的小表，避免重複
  local tbls
  tbls=$("$B/psql" "$T" -Atc "select string_agg(format('%I', tablename), ',') from pg_tables
    where schemaname = 'public' and tablename not in (select unnest(string_to_array('$(echo $big_tables | tr ' ' ',')', ',')))") || return 1
  "$B/psql" "$T" -qc "TRUNCATE $tbls" &&
  "$B/pg_restore" --no-owner --no-acl --exit-on-error --section=data -L "$TOC_FILE" -d "$T" "$DUMP_FILE"
}
retry small-tables restore_small

echo "4/6 大表分批（每批 $CHUNK 個id區間）"
copy_chunk() { # copy_chunk <table> <lo> <hi>
  "$B/psql" "$T" -v ON_ERROR_STOP=1 -qc "delete from \"$1\" where id > $2 and id <= $3" &&
  "$B/psql" "$S" -v ON_ERROR_STOP=1 -qc "\\copy (select * from \"$1\" where id > $2 and id <= $3) to stdout" \
    | "$B/psql" "$T" -v ON_ERROR_STOP=1 -qc "\\copy \"$1\" from stdin"
}
for t in $big_tables; do
  max=$("$B/psql" "$S" -Atc "select coalesce(max(id), 0) from \"$t\"")
  lo=0
  while [ "$lo" -lt "$max" ]; do
    hi=$((lo + CHUNK))
    retry "$t ($lo, $hi]" copy_chunk "$t" "$lo" "$hi"
    echo "  $t 到 id $hi / $max"
    lo=$hi
  done
done

echo "5/6 索引、外鍵"
retry post-data "$B/pg_restore" --no-owner --no-acl --exit-on-error --section=post-data -d "$T" "$DUMP_FILE"

echo "6/6 逐表比對筆數"
mismatch=0
for t in $("$B/psql" "$S" -Atc "select tablename from pg_tables where schemaname = 'public' order by tablename"); do
  src=$("$B/psql" "$S" -Atc "select count(*) from public.\"$t\"")
  dst=$("$B/psql" "$T" -Atc "select count(*) from public.\"$t\"")
  if [ "$src" = "$dst" ]; then
    printf "  ok  %-45s %s\n" "$t" "$src"
  else
    printf "  !!  %-45s 來源 %s / 目標 %s\n" "$t" "$src" "$dst"
    mismatch=1
  fi
done
src_idx=$("$B/psql" "$S" -Atc "select count(*) from pg_indexes where schemaname = 'public'")
dst_idx=$("$B/psql" "$T" -Atc "select count(*) from pg_indexes where schemaname = 'public'")
echo "  索引數：來源 $src_idx / 目標 $dst_idx"
[ "$src_idx" = "$dst_idx" ] || mismatch=1

[ "$mismatch" = "0" ] || die "有資料表筆數或索引數不一致，不要切換流量，先查原因。"
echo "全部一致。備份檔保留在 $DUMP_FILE（含完整資料，確認搬遷完成後自行刪除或妥善保存）。"
