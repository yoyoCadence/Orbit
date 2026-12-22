-- production 乾跑 020（pwa/db/020_task_s_since.sql）：整份原文送出，沒有錯誤＝通過。
-- 結尾是 rollback，不留下任何東西。由 tests/database/production.sh 產生，不要手改；
-- 用法與規則見 tests/database/production/README.md。
-- Dry-run of pwa/db/020_task_s_since.sql with tests/database/bug128.test.sql (tests/database/dry-run.sh).
-- One transaction that ends in rollback: nothing stays. Success looks like no error.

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

do $$
begin
  if not current_setting('plpgsql.check_asserts')::boolean then
    raise exception 'plpgsql.check_asserts is off; this test would pass silently';
  end if;
end $$;

-- 1. 結構：date、可為 NULL、沒有預設值；沒有限制 value 的 CHECK（見 020 的說明）
do $$
declare
  col record;
begin
  select data_type, is_nullable, column_default into col
    from information_schema.columns
   where table_schema = 'public' and table_name = 'tasks' and column_name = 's_since';
  assert found, 'tasks.s_since is missing';
  assert col.data_type = 'date', format('tasks.s_since is %s, not date', col.data_type);
  assert col.is_nullable = 'YES', 'tasks.s_since must be nullable';
  assert col.column_default is null, 'tasks.s_since must have no default';
  assert not exists (
    select 1 from pg_constraint
     where conrelid = 'public.tasks'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%s_since%'
  ), 'no CHECK on tasks.s_since: an older client changing a task out of S would fail its whole write';
  -- RLS 仍開啟，四個 policy 仍在
  assert (select relrowsecurity from pg_class where oid = 'public.tasks'::regclass), 'RLS is off on tasks';
  assert (select count(*) from pg_policies where schemaname = 'public' and tablename = 'tasks') = 4,
    'tasks must keep its four policies';
end $$;

-- 2. 兩個帳號與各自的任務
insert into auth.users (id, email, raw_user_meta_data, created_at) values
  ('00000000-0000-4000-8000-0000012800a1', 'bug128-a@example.invalid', '{}', now()),
  ('00000000-0000-4000-8000-0000012800b1', 'bug128-b@example.invalid', '{}', now());
insert into profiles (user_id, name) values
  ('00000000-0000-4000-8000-0000012800a1', 'A'),
  ('00000000-0000-4000-8000-0000012800b1', 'B')
on conflict (user_id) do nothing;
insert into tasks (id, user_id, name, category, impact_type, task_nature, value, difficulty, resistance) values
  ('00000000-0000-4000-8000-0000012801a1', '00000000-0000-4000-8000-0000012800a1', 'A task', 'focus', 'task', 'growth', 'A', 0.7, 1.2),
  ('00000000-0000-4000-8000-0000012801b1', '00000000-0000-4000-8000-0000012800b1', 'B task', 'focus', 'task', 'growth', 'A', 0.7, 1.2);

-- 3. 本人可以寫自己的 s_since（client 的 upsert：value 與 s_since 一起），也可以清掉；
--    寫不到別人的
do $$
declare
  a uuid := '00000000-0000-4000-8000-0000012800a1';
  n int;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';

  insert into tasks (id, user_id, name, category, impact_type, task_nature, value, difficulty, resistance, s_since)
  values ('00000000-0000-4000-8000-0000012801a1', a, 'A task', 'focus', 'task', 'growth', 'S', 0.7, 1.2, date '2026-12-04')
  on conflict (id) do update set value = excluded.value, s_since = excluded.s_since;
  assert (select s_since from tasks where id = '00000000-0000-4000-8000-0000012801a1') = date '2026-12-04',
    'the owner could not set s_since';

  update tasks set value = 'A', s_since = null where id = '00000000-0000-4000-8000-0000012801a1';
  assert (select s_since from tasks where id = '00000000-0000-4000-8000-0000012801a1') is null,
    'the owner could not clear s_since';

  update tasks set s_since = date '2026-12-04' where id = '00000000-0000-4000-8000-0000012801b1';
  get diagnostics n = row_count;
  assert n = 0, 'A changed s_since on B''s task';
  assert (select count(*) from tasks where id = '00000000-0000-4000-8000-0000012801b1') = 0,
    'A can read B''s task';

  execute 'reset role';
  assert (select s_since from tasks where id = '00000000-0000-4000-8000-0000012801b1') is null,
    'B''s task changed';
end $$;

-- 4. 不認得 s_since 的舊版 client：把 S 改成別的等級而不送 s_since，寫入照樣成功
do $$
declare
  a uuid := '00000000-0000-4000-8000-0000012800a1';
begin
  update tasks set value = 'S', s_since = date '2026-12-03' where id = '00000000-0000-4000-8000-0000012801a1';
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  insert into tasks (id, user_id, name, category, impact_type, task_nature, value, difficulty, resistance)
  values ('00000000-0000-4000-8000-0000012801a1', a, 'A task', 'focus', 'task', 'growth', 'B', 0.7, 1.2)
  on conflict (id) do update set value = excluded.value;
  execute 'reset role';
  assert (select value from tasks where id = '00000000-0000-4000-8000-0000012801a1') = 'B',
    'an older client''s write (no s_since) failed';
end $$;

-- 5. anon 讀不到任何任務
do $$
begin
  execute 'set local role anon';
  assert (select count(*) from tasks) = 0, 'anon can read tasks';
  execute 'reset role';
end $$;

rollback;
