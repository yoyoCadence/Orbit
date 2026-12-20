-- BUG-128：tasks.s_since（020）。
--
-- 前置：已套用 001～020（本機 run.sh：support/supabase-standin.sql → pwa/db/0*.sql）。
-- 執行：tests/database/run.sh tests/database/bug128.test.sql
-- production 乾跑（需擁有者核准）：tests/database/dry-run.sh tests/database/bug128.test.sql 印出的
--   SQL（begin; set local lock_timeout = '5s'; ＋ 020 ＋ 本檔第 0 節到最後一行 rollback; 之前 ＋
--   rollback;）。run.sh 也在只套用 001～019 的資料庫上跑這段，確認成功且不留下變更。
-- dry-run: pwa/db/020_task_s_since.sql
-- 全部在單一 transaction 內，結尾 rollback，不留下任何資料。**一定要保留開頭的 begin;**。
-- 任一 ASSERT 失敗即中止。兩個合成帳號（example.invalid）：A 與 B。

begin;

-- 0. ASSERT 必須開啟，否則失敗時不會中止，整份測試會靜默通過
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
