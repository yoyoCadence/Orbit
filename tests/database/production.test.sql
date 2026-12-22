-- tests/database/production/ 的套用檔（DOC-205）：照 production 現在的樣子重演一次。
--
-- production 已套用到 019；020、021、023 還沒套用（022 另行核准，沒有套用檔）。這裡從只套用
-- 001～019 的資料庫開始，照建議的順序 021 → 020 → 023，每一個 migration：
--   1. 檢查檔在套用前失敗（而且是它自己的 raise exception，不是語法錯誤）；
--   2. 乾跑成功，之後檢查檔仍然失敗（乾跑沒有留下東西）；
--   3. 套用檔成功，再送一次也成功（可重複執行）；
--   4. 檢查檔通過。
-- 例外：套用檔自己 commit，所以這份測試不像其他測試整份包在一個 transaction 裡；run.sh 每份
-- 測試用一個新的資料庫，測完就刪掉。
-- 執行：tests/database/run.sh tests/database/production.test.sql
-- run.sh: migrations before 020

-- 檢查檔在套用前必須失敗：先關掉 ON_ERROR_STOP 執行，再看 psql 的 ERROR 與 SQLSTATE
-- （P0001＝檢查檔的 raise exception）。通過或別的錯誤都讓這份測試失敗。

-- ── 021 ──────────────────────────────────────────────────────
\set ON_ERROR_STOP off
\ir production/021-3-check.sql
\set ON_ERROR_STOP on
select :'ERROR' = 'true' and :'LAST_ERROR_SQLSTATE' = 'P0001' as check_failed \gset
\if :check_failed
\else
  \echo 'FAIL: 021-3-check.sql did not fail with its own error before 021 was applied'
  select 1 / 0;
\endif
\ir production/021-1-dry-run.sql
\set ON_ERROR_STOP off
\ir production/021-3-check.sql
\set ON_ERROR_STOP on
select :'ERROR' = 'true' and :'LAST_ERROR_SQLSTATE' = 'P0001' as check_failed \gset
\if :check_failed
\else
  \echo 'FAIL: 021-3-check.sql did not fail with its own error after the dry-run of 021'
  select 1 / 0;
\endif
\ir production/021-2-apply.sql
\ir production/021-2-apply.sql
\ir production/021-3-check.sql

-- ── 020 ──────────────────────────────────────────────────────
\set ON_ERROR_STOP off
\ir production/020-3-check.sql
\set ON_ERROR_STOP on
select :'ERROR' = 'true' and :'LAST_ERROR_SQLSTATE' = 'P0001' as check_failed \gset
\if :check_failed
\else
  \echo 'FAIL: 020-3-check.sql did not fail with its own error before 020 was applied'
  select 1 / 0;
\endif
\ir production/020-1-dry-run.sql
\set ON_ERROR_STOP off
\ir production/020-3-check.sql
\set ON_ERROR_STOP on
select :'ERROR' = 'true' and :'LAST_ERROR_SQLSTATE' = 'P0001' as check_failed \gset
\if :check_failed
\else
  \echo 'FAIL: 020-3-check.sql did not fail with its own error after the dry-run of 020'
  select 1 / 0;
\endif
\ir production/020-2-apply.sql
\ir production/020-2-apply.sql
\ir production/020-3-check.sql

-- ── 023 ──────────────────────────────────────────────────────
\set ON_ERROR_STOP off
\ir production/023-3-check.sql
\set ON_ERROR_STOP on
select :'ERROR' = 'true' and :'LAST_ERROR_SQLSTATE' = 'P0001' as check_failed \gset
\if :check_failed
\else
  \echo 'FAIL: 023-3-check.sql did not fail with its own error before 023 was applied'
  select 1 / 0;
\endif
\ir production/023-1-dry-run.sql
\set ON_ERROR_STOP off
\ir production/023-3-check.sql
\set ON_ERROR_STOP on
select :'ERROR' = 'true' and :'LAST_ERROR_SQLSTATE' = 'P0001' as check_failed \gset
\if :check_failed
\else
  \echo 'FAIL: 023-3-check.sql did not fail with its own error after the dry-run of 023'
  select 1 / 0;
\endif
\ir production/023-2-apply.sql
\ir production/023-2-apply.sql
\ir production/023-3-check.sql

-- 三個都套用之後，三份檢查仍然通過（後面的 migration 沒有改到前面的）。
\ir production/021-3-check.sql
\ir production/020-3-check.sql
\ir production/023-3-check.sql
