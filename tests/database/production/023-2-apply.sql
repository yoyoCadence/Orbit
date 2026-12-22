-- production 套用 023（pwa/db/023_energy_morning_state.sql）。023-1-dry-run.sql 沒有錯誤之後才送這份。
-- 整份原文送出（SQL Editor，或 Supabase MCP 的 execute_sql；不要用 apply_migration）。
-- 任何錯誤（包括等鎖超過 5 秒）都讓整份不生效，可以稍後再送；送兩次也沒關係。
-- 由 tests/database/production.sh 產生，不要手改；用法與規則見 tests/database/production/README.md。
begin;
set local lock_timeout = '5s';

-- ============================================================
-- 023_energy_morning_state.sql
-- BUG-262：早晨的回答和當天的重置寫在同一列（提案：docs/bug-262-morning-answer-with-reset.md）。
--
-- 問題：BUG-257 之後，每台裝置以當天早上的回答為基準推算精力。回答存在
--   profiles.morning_state，它是哪一天的回答存在 energy.last_reset_date，兩列各自整列上傳、
--   各自拉取。client 只能推斷手上的 morning_state 是不是今天的（BUG-259～261），
--   在空間不足、多分頁、拉取進行中時都推斷錯過。
--
-- 本檔：energy 加兩欄，回答隨當天的重置在同一次 upsert 上傳。
--   - morning_state（text，可為 NULL）：早晨視窗的回答，只能是 good／normal／tired。
--   - morning_state_on（date，可為 NULL）：這個回答是哪一個有效日的。client 只在它等於同一列的
--     last_reset_date 時採用 morning_state，否則退回 profiles.morning_state。
--     需要這一欄：還沒更新的 client 整列上傳精力時不送這兩欄（PostgREST 只更新 payload 裡的
--     欄位），會把 last_reset_date 改成今天，留下較早一天的 morning_state。
--   兩欄都沒有預設值：現有的列是 NULL，client 退回 profiles.morning_state（與套用前相同）。
--   RLS 不變：沿用 002 的四個 owner-only policy（auth.uid() = user_id），本人才能讀寫。
--   權限是整張表的，新欄位不需要另外 GRANT。
--
-- 刻意不做：
--   - trigger 擋住較舊的 last_reset_date（BUG-258）：「日期只能往前」會把錯的未來日期（時鐘快、
--     往西旅行的裝置寫的）固定住到那一天過去；這段期間 client 判斷新的一天用 `!==`，所有裝置
--     每次開啟都再問一次早晨視窗（提案第 6 節）。
--   - morning_state_on 的範圍限制：寫未來的日期只影響自己那一列。
--   - morning_state 與 morning_state_on 要同時有值的 CHECK：client 一律兩欄一起送或都不送；
--     不一致的列由 client 讀取時忽略（日期不等於 last_reset_date 就退回）。
--
-- 部署順序：client（BUG-262C）在這兩欄不存在時（PostgREST 回 PGRST204）改為不送它們重送一次，
--   該次開啟不再送；所以 client 先上線、之後才套用本檔也不會讓同步失敗。
--   套用前回答只在 profiles（與之前相同）。
--
-- 鎖：可為 NULL、沒有預設值的 ADD COLUMN 不重寫表（morning_state 的 CHECK 會掃描整張表
--   驗證一次；每個帳號一列，很小），但仍要 energy 的 ACCESS EXCLUSIVE 鎖，會等排在前面的
--   查詢、等待期間擋住精力的讀寫。套用時先 `set lock_timeout = '5s'`，逾時就失敗、稍後再試。
--   兩欄在同一個 ALTER TABLE：一次取鎖，一起成功或一起失敗（psql 逐句自動提交時也是）。
-- 可重複執行：ADD COLUMN IF NOT EXISTS（欄位已存在時，連同它的 CHECK 一起略過）；
--   tests/database/bug262.test.sql 讓 run.sh 套用本檔兩次（`-- run.sh: apply 023 twice`）。
-- 回復：tests/database/bug262.rollback.sql（client 會回到 PGRST204 的退路）。
-- ============================================================

ALTER TABLE energy
  ADD COLUMN IF NOT EXISTS morning_state text
    CONSTRAINT energy_morning_state_check CHECK (morning_state IN ('good', 'normal', 'tired')),
  ADD COLUMN IF NOT EXISTS morning_state_on date;

COMMENT ON COLUMN energy.morning_state IS
  'BUG-262: the morning answer that goes with this row''s reset. Clients use it only when morning_state_on = last_reset_date, else profiles.morning_state. An older client''s upload leaves it as it was.';
COMMENT ON COLUMN energy.morning_state_on IS
  'BUG-262: the effective day morning_state was answered for. Written together with morning_state.';

commit;
