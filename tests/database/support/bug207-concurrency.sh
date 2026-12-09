#!/bin/bash
# BUG-207S：同一個帳號的兩個連線同時呼叫 apply_xp_events()（#374 獨立 review 的 P3-1）。
# 只在本機的資料庫執行（會 commit 合成資料，結束時刪除）：
#   tests/database/support/supabase-standin.sql → pwa/db 的 0*.sql 依序套用之後，
#   bash tests/database/support/bug207-concurrency.sh <資料庫名稱>
# 第一個連線送出後 pg_sleep 2 秒才 commit，第二個連線在這期間送出。三個情境：
#   1. 同一個 key：只加一次；第二個回報 duplicate，而且回傳的總數已含第一個加上的
#      （client 以回傳的總數為準）。
#   2. 不同的 key：兩個都加上。
#   3. 已記過的 key 加上新的：只加新的。
# 021 的 SELECT … FOR UPDATE 讓同一個帳號的呼叫排隊：拿掉它時存下的總數仍然正確
# （UPDATE 等列鎖之後以最新的值重算），但情境 1 第二個連線回傳的總數少了第一個加上的
# （先讀到 commit 之前的總數，再等 INSERT 的衝突，本機實測 100 而不是 110）。
set -euo pipefail
DB=${1:?usage: bug207-concurrency.sh <local database>}
P=(psql -X -q -A -t -v ON_ERROR_STOP=1 -d "$DB")
U=00000000-0000-4000-8000-0000002070cc

if "${P[@]}" -c "select 1 from pg_roles where rolname = 'supabase_admin'" | grep -q 1; then
  echo "refusing to run: this looks like a real Supabase database" >&2
  exit 1
fi

OUT=$(mktemp -d)
cleanup() {
  "${P[@]}" -c "delete from auth.users where email = 'bug207-cc@example.invalid'" >/dev/null
  rm -rf "$OUT"
}
trap cleanup EXIT
"${P[@]}" -c "delete from auth.users where email = 'bug207-cc@example.invalid'" >/dev/null
"${P[@]}" -c "insert into auth.users (id, email) values ('$U', 'bug207-cc@example.invalid')" >/dev/null

# total_applied_duplicates_rejected
apply() {
  "${P[@]}" <<SQL
begin;
select set_config('request.jwt.claim.sub', '$U', true) \\g /dev/null
set local role authenticated;
select total_xp || '/' || applied || '/' || duplicates || '/' || rejected
from public.apply_xp_events('$U'::uuid, '$1'::jsonb);
select pg_sleep($2) \\g /dev/null
commit;
SQL
}

stored() { "${P[@]}" -c "select total_xp from public.profiles where user_id = '$U'"; }

scenario() {
  local name=$1 start=$2 first=$3 second=$4 want1=$5 want2=$6 want_stored=$7 r1 r2 total
  "${P[@]}" -c "update public.profiles set total_xp = $start where user_id = '$U'" >/dev/null
  apply "$first" 2 >"$OUT/1.out" &
  local p1=$!
  sleep 0.5
  apply "$second" 0 >"$OUT/2.out" &
  local p2=$!
  wait "$p1" "$p2"
  r1=$(cat "$OUT/1.out"); r2=$(cat "$OUT/2.out"); total=$(stored)
  echo "$name first: $r1  second: $r2  stored: $total"
  if [ "$r1" = "$want1" ] && [ "$r2" = "$want2" ] && [ "$total" = "$want_stored" ]; then
    echo "PASS ($name)"
  else
    echo "FAIL ($name): expected first $want1, second $want2, stored $want_stored" >&2
    exit 1
  fi
}

scenario "same key" 100 \
  '[{"key":"session:k1","delta":10}]' '[{"key":"session:k1","delta":10}]' \
  110/1/0/0 110/0/1/0 110
scenario "different keys" 110 \
  '[{"key":"session:k2","delta":10}]' '[{"key":"session:k3","delta":5}]' \
  120/1/0/0 125/1/0/0 125
scenario "recorded and new" 125 \
  '[{"key":"session:k4","delta":7}]' '[{"key":"session:k4","delta":7},{"key":"session:k5","delta":3}]' \
  132/1/0/0 135/1/1/0 135
