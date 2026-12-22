-- production 乾跑 023（pwa/db/023_energy_morning_state.sql）：整份原文送出，沒有錯誤＝通過。
-- 結尾是 rollback，不留下任何東西。由 tests/database/production.sh 產生，不要手改；
-- 用法與規則見 tests/database/production/README.md。
-- Dry-run of pwa/db/023_energy_morning_state.sql with tests/database/bug262.test.sql (tests/database/dry-run.sh).
-- One transaction that ends in rollback: nothing stays. Success looks like no error.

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

do $$
begin
  if not current_setting('plpgsql.check_asserts')::boolean then
    raise exception 'plpgsql.check_asserts is off; this test would pass silently';
  end if;
end $$;

-- 1. 結構：兩欄可為 NULL、沒有預設值；morning_state 只有一個 CHECK；沒有 trigger；
--    RLS 仍開啟，四個 policy 仍在
do $$
declare
  col record;
begin
  select data_type, is_nullable, column_default into col
    from information_schema.columns
   where table_schema = 'public' and table_name = 'energy' and column_name = 'morning_state';
  assert found, 'energy.morning_state is missing';
  assert col.data_type = 'text', format('energy.morning_state is %s, not text', col.data_type);
  assert col.is_nullable = 'YES', 'energy.morning_state must be nullable';
  assert col.column_default is null, 'energy.morning_state must have no default';

  select data_type, is_nullable, column_default into col
    from information_schema.columns
   where table_schema = 'public' and table_name = 'energy' and column_name = 'morning_state_on';
  assert found, 'energy.morning_state_on is missing';
  assert col.data_type = 'date', format('energy.morning_state_on is %s, not date', col.data_type);
  assert col.is_nullable = 'YES', 'energy.morning_state_on must be nullable';
  assert col.column_default is null, 'energy.morning_state_on must have no default';

  assert (select count(*) from pg_constraint
           where conrelid = 'public.energy'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%morning_state%') = 1,
    'energy must have exactly one CHECK on morning_state';
  assert not exists (
    select 1 from pg_trigger where tgrelid = 'public.energy'::regclass and not tgisinternal
  ), '023 adds no trigger on energy (BUG-258 is not handled there; see the proposal, section 6)';

  assert (select relrowsecurity from pg_class where oid = 'public.energy'::regclass), 'RLS is off on energy';
  assert (select count(*) from pg_policies where schemaname = 'public' and tablename = 'energy') = 4,
    'energy must keep its four policies';
  assert not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'energy' and (cmd = 'ALL' or roles <> '{authenticated}')
  ), 'energy policies must be per command and for authenticated only';
end $$;

-- 2. 兩個帳號；auth 的 trigger 建立 profile 與 energy（各一列，兩欄是 NULL）
insert into auth.users (id, email, raw_user_meta_data, created_at) values
  ('00000000-0000-4000-8000-0000026200a1', 'bug262-a@example.invalid', '{}', now()),
  ('00000000-0000-4000-8000-0000026200b1', 'bug262-b@example.invalid', '{}', now());
insert into profiles (user_id, name) values
  ('00000000-0000-4000-8000-0000026200a1', 'A'),
  ('00000000-0000-4000-8000-0000026200b1', 'B')
on conflict (user_id) do nothing;
insert into energy (user_id) values
  ('00000000-0000-4000-8000-0000026200a1'),
  ('00000000-0000-4000-8000-0000026200b1')
on conflict (user_id) do nothing;

do $$
begin
  assert (select count(*) from energy
           where user_id in ('00000000-0000-4000-8000-0000026200a1', '00000000-0000-4000-8000-0000026200b1')
             and morning_state is null and morning_state_on is null) = 2,
    'a new energy row must have no morning answer';
end $$;

-- 3. 本人：client 的 upsert 帶著回答與日期；接受三個值與 NULL，拒絕其他值
do $$
declare
  a uuid := '00000000-0000-4000-8000-0000026200a1';
  v text;
  rejected boolean;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  -- PostgREST 的 upsert（on_conflict=user_id）：只更新 payload 裡的欄位
  insert into energy (user_id, current_energy, max_energy, last_reset_date, morning_state, morning_state_on)
  values (a, 75, 100, date '2026-12-19', 'tired', date '2026-12-19')
  on conflict (user_id) do update set
    current_energy = excluded.current_energy, max_energy = excluded.max_energy,
    last_reset_date = excluded.last_reset_date,
    morning_state = excluded.morning_state, morning_state_on = excluded.morning_state_on;
  assert (select (morning_state, morning_state_on, last_reset_date) = ('tired', date '2026-12-19', date '2026-12-19')
            from energy where user_id = a),
    'the owner could not write the morning answer with the reset';

  foreach v in array array['good', 'normal', 'tired'] loop
    update energy set morning_state = v where user_id = a;
    assert (select morning_state from energy where user_id = a) = v, format('morning_state %s was refused', v);
  end loop;
  update energy set morning_state = null, morning_state_on = null where user_id = a;
  assert (select morning_state is null and morning_state_on is null from energy where user_id = a),
    'the owner could not clear the morning answer';

  foreach v in array array['bad', 'Good', '', ' good'] loop
    rejected := false;
    begin
      update energy set morning_state = v where user_id = a;
    exception when check_violation then
      rejected := true;
    end;
    assert rejected, format('morning_state %L was accepted', v);
  end loop;

  execute 'reset role';
end $$;

-- 4. 還沒更新的 client：整列上傳精力時不送這兩欄，last_reset_date 變了、回答與日期照舊
--    （client 因此要比對 morning_state_on 與 last_reset_date，見 023 的說明）
do $$
declare
  a uuid := '00000000-0000-4000-8000-0000026200a1';
  r record;
begin
  update energy set current_energy = 90, last_reset_date = date '2026-12-18',
                    morning_state = 'good', morning_state_on = date '2026-12-18'
   where user_id = a;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  insert into energy (user_id, current_energy, max_energy, last_reset_date)
  values (a, 75, 100, date '2026-12-19')
  on conflict (user_id) do update set
    current_energy = excluded.current_energy, max_energy = excluded.max_energy,
    last_reset_date = excluded.last_reset_date;
  execute 'reset role';
  select * into r from energy where user_id = a;
  assert r.last_reset_date = date '2026-12-19' and r.current_energy = 75, 'an older client''s write failed';
  assert r.morning_state = 'good' and r.morning_state_on = date '2026-12-18',
    'an older client''s write must leave the morning answer and its day as they were';
end $$;

-- 5. 別人的列：讀不到、改不到、不能以別人的 user_id 寫入
do $$
declare
  a uuid := '00000000-0000-4000-8000-0000026200a1';
  b uuid := '00000000-0000-4000-8000-0000026200b1';
  n int;
  refused boolean := false;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  assert (select count(*) from energy where user_id = b) = 0, 'A can read B''s energy';

  update energy set morning_state = 'good', morning_state_on = date '2026-12-19' where user_id = b;
  get diagnostics n = row_count;
  assert n = 0, 'A changed B''s morning answer';

  begin
    insert into energy (user_id, morning_state, morning_state_on) values (b, 'good', date '2026-12-19')
    on conflict (user_id) do update set morning_state = excluded.morning_state,
                                        morning_state_on = excluded.morning_state_on;
  exception when insufficient_privilege then
    refused := true;
  end;
  assert refused, 'A could upsert a morning answer into B''s row';

  execute 'reset role';
  assert (select morning_state is null and morning_state_on is null from energy where user_id = b),
    'B''s morning answer changed';
end $$;

-- 6. anon：讀不到、改不到
do $$
declare
  n int := 0;
begin
  execute 'set local role anon';
  assert (select count(*) from energy) = 0, 'anon can read energy';
  begin
    update energy set morning_state = 'good';
    get diagnostics n = row_count;
  exception when insufficient_privilege then
    n := 0;   -- no UPDATE privilege at all: refused too
  end;
  assert n = 0, 'anon changed a morning answer';
  execute 'reset role';
  assert (select morning_state is null from energy where user_id = '00000000-0000-4000-8000-0000026200b1'),
    'anon changed B''s morning answer';
end $$;

-- 7. 023 可以重複執行：run.sh 套用了 023 兩次（開頭的標記；不能重複執行時第二次就失敗）。
--    欄位已存在時 PostgreSQL 略過整個 ADD COLUMN（連同它的 CHECK），不會多一個 CHECK。
--    production 乾跑時 023 只跑一次，這裡只確認只有一個 CHECK。
do $$
begin
  assert (select count(*) from pg_constraint
           where conrelid = 'public.energy'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%morning_state%') = 1,
    'running 023 again added a second CHECK';
end $$;

rollback;
