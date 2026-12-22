-- production 套用 020（pwa/db/020_task_s_since.sql）。020-1-dry-run.sql 沒有錯誤之後才送這份。
-- 整份原文送出（SQL Editor，或 Supabase MCP 的 execute_sql；不要用 apply_migration）。
-- 任何錯誤（包括等鎖超過 5 秒）都讓整份不生效，可以稍後再送；送兩次也沒關係。
-- 由 tests/database/production.sh 產生，不要手改；用法與規則見 tests/database/production/README.md。
begin;
set local lock_timeout = '5s';

-- ============================================================
-- 020_task_s_since.sql
-- BUG-128：任務改成 S 級的那一天跨裝置保留。
--
-- 問題：BUG-127 以 client 的 `sSince` 記錄任務改成 S 級的那一天（S 級每天最多新增 2 個，
--   改成 S 也算新增），但 tasks 沒有這個欄位，只存在改的那台裝置：另一台裝置看不到，
--   同一天在另一台裝置可以再改兩個。
--
-- 本檔：tasks.s_since（date，可為 NULL）：任務最近一次改成 S 級的那一天（使用者的
--   effective day）。只有 S 級的任務有值；client 在任務不再是 S 時寫回 NULL。
--   RLS 不變：沿用 002 的四個 owner-only policy（auth.uid() = user_id），本人才能讀寫。
--   權限是整張表的，新欄位不需要另外 GRANT。
--
-- 刻意不加 CHECK (s_since IS NULL OR value = 'S')：還沒更新的 client 會把任務從 S 改成
--   別的等級而不送 s_since（它不知道這個欄位），CHECK 會讓它整批寫入失敗、同步卡住。
--   不一致的列由新版 client 讀取時忽略（value 不是 S 時不看 s_since）。
--
-- 部署順序：client（1.42.29 起）在這個欄位不存在時（PostgREST 回 PGRST204）改為不送
--   s_since 重送一次，該次開啟不再送；所以 client 先上線、之後才套用本檔也不會讓同步失敗。
--   套用前 s_since 只存在本機（與之前相同）。
--
-- 可重複執行：ADD COLUMN IF NOT EXISTS。
-- 回復：ALTER TABLE tasks DROP COLUMN IF EXISTS s_since;（client 會回到只存在本機）
-- ============================================================

ALTER TABLE tasks ADD COLUMN IF NOT EXISTS s_since date;

COMMENT ON COLUMN tasks.s_since IS
  'BUG-128: the effective day the task was last changed into S class. The client writes it only for S tasks. A writer that does not send it (an older client, or a session that found the column missing before this migration) can leave a stale day; clients ignore it unless value = ''S'', and then keep the later of it and the device''s.';

commit;
