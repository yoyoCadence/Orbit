-- BUG-262S：energy.morning_state、energy.morning_state_on（023）。
--
-- 前置：已套用 001～023（本機 run.sh：support/supabase-standin.sql → pwa/db/0*.sql）。
-- 執行：tests/database/run.sh tests/database/bug262.test.sql
-- production 乾跑（需擁有者核准）：tests/database/dry-run.sh tests/database/bug262.test.sql 印出的
--   SQL（begin; set local lock_timeout = '5s'; ＋ 023 ＋ 本檔第 0 節到最後一行 rollback; 之前 ＋
--   rollback;）。run.sh 也在只套用 001～022 的資料庫上跑這段，確認成功且不留下變更。
-- dry-run: pwa/db/023_energy_morning_state.sql
-- 全部在單一 transaction 內，結尾 rollback，不留下任何資料。**一定要保留開頭的 begin;**。
-- 任一 ASSERT 失敗即中止。兩個合成帳號（example.invalid）：A 與 B。
-- 本機 run.sh 套用 023 兩次（下一行），第 7 節確認第二次沒有多一個 CHECK。
-- run.sh: apply 023 twice

begin;

-- 0. ASSERT 必須開啟，否則失敗時不會中止，整份測試會靜默通過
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
