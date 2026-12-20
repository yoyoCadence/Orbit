-- BUG-207S：XP 以事件累加（021）。
--
-- 前置：已套用 001、002、004、013 與 021，且存在 auth.users、auth.uid() 與 handle_new_user()
-- trigger（Supabase 本機、production 皆可）。
-- 執行：psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/database/bug207.test.sql
-- production 乾跑（需擁有者核准）：tests/database/dry-run.sh tests/database/bug207.test.sql 印出的
--   SQL（begin; set local lock_timeout = '5s'; ＋ 021 ＋ 本檔第 0 節到最後一行 rollback; 之前 ＋
--   rollback;）。run.sh 也在只套用 001～020 的資料庫上跑這段，確認成功且不留下變更。
-- dry-run: pwa/db/021_xp_events.sql
-- 全部在單一 transaction 內，結尾 rollback，不留下任何資料。**一定要保留開頭的 begin;**。
-- 任一 ASSERT 失敗即中止並回報（純 SQL，不依賴 pgTAP）。成功的樣子是沒有錯誤。
-- 合成帳號用 example.invalid 網域；在 production 執行時一併被 rollback。
-- 第 2–9、12 節以執行者（postgres）呼叫：apply_xp_events() 是 SECURITY DEFINER，結果只取決於
-- auth.uid()（與傳入的 expected_owner）；authenticated／anon 的權限由第 1 節斷言，第 10 節另以
-- authenticated 實際呼叫、讀取與寫入。

begin;

-- 0. ASSERT 必須開啟，否則失敗時不會中止，整份測試會靜默通過
do $$
begin
  if not current_setting('plpgsql.check_asserts')::boolean then
    raise exception 'plpgsql.check_asserts is off; this test would pass silently';
  end if;
end $$;

-- 1. 結構與權限
do $$
begin
  assert to_regclass('public.xp_events') is not null, 'xp_events must exist';
  assert (select relrowsecurity from pg_class where oid = 'public.xp_events'::regclass),
    'xp_events must have row level security enabled';
  -- 帳本跟著帳號：user_id 參照 profiles(user_id)，帳號刪除時一併刪除（#374 獨立 review 的
  -- P3-a：拿掉外鍵或 ON DELETE CASCADE 原本只有單元測試抓得到）。
  assert exists (
    select 1 from pg_constraint c
    where c.conrelid = 'public.xp_events'::regclass and c.contype = 'f'
      and c.confrelid = 'public.profiles'::regclass and c.confdeltype = 'c'
      and c.conkey = array[(select attnum from pg_attribute
        where attrelid = 'public.xp_events'::regclass and attname = 'user_id')]::int2[]
      and c.confkey = array[(select attnum from pg_attribute
        where attrelid = 'public.profiles'::regclass and attname = 'user_id')]::int2[]
  ), 'xp_events.user_id must reference profiles(user_id) and go with it (ON DELETE CASCADE)';
  -- server-owned：只有 SELECT policy，給 authenticated，限本人。
  assert (select count(*) from pg_policies where schemaname = 'public' and tablename = 'xp_events') = 1,
    'xp_events must have exactly one policy';
  assert exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'xp_events'
      and cmd = 'SELECT' and roles = array['authenticated']::name[]
      and qual like '%auth.uid()%user_id%'
  ), 'the one policy must be SELECT, for authenticated, on the caller''s own rows';
  assert has_table_privilege('authenticated', 'public.xp_events', 'SELECT'),
    'authenticated must be able to read xp_events (its own rows, by RLS)';
  assert not has_table_privilege('authenticated', 'public.xp_events', 'INSERT')
    and not has_table_privilege('authenticated', 'public.xp_events', 'UPDATE')
    and not has_table_privilege('authenticated', 'public.xp_events', 'DELETE')
    and not has_any_column_privilege('authenticated', 'public.xp_events', 'INSERT')
    and not has_any_column_privilege('authenticated', 'public.xp_events', 'UPDATE'),
    'authenticated must not write xp_events directly';
  assert not has_table_privilege('anon', 'public.xp_events', 'SELECT')
    and not has_table_privilege('anon', 'public.xp_events', 'INSERT')
    and not has_table_privilege('anon', 'public.xp_events', 'UPDATE')
    and not has_table_privilege('anon', 'public.xp_events', 'DELETE'),
    'anon must have no access to xp_events';
  assert has_function_privilege('authenticated', 'public.apply_xp_events(uuid, jsonb)', 'EXECUTE'),
    'authenticated must be able to execute apply_xp_events()';
  assert not has_function_privilege('anon', 'public.apply_xp_events(uuid, jsonb)', 'EXECUTE'),
    'anon must not be able to execute apply_xp_events()';
  assert not exists (
    select 1 from pg_proc p, aclexplode(p.proacl) a
    where p.oid = 'public.apply_xp_events(uuid, jsonb)'::regprocedure and a.grantee = 0
  ), 'PUBLIC must not be able to execute apply_xp_events()';
  assert (select prosecdef from pg_proc where oid = 'public.apply_xp_events(uuid, jsonb)'::regprocedure),
    'apply_xp_events() must be SECURITY DEFINER';
  assert (select proconfig from pg_proc where oid = 'public.apply_xp_events(uuid, jsonb)'::regprocedure)
    = array['search_path=""'],
    'apply_xp_events() must have an empty search_path';
end $$;

-- 2. 沒有登入：拒絕，不記任何事件
do $$
begin
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
  begin
    -- expected_owner 也是 null：帳號檢查放行（不是 distinct），擋下的是「沒有登入」的檢查
    perform public.apply_xp_events(null, '[{"key": "session:x", "delta": 10}]'::jsonb);
    assert false, 'apply_xp_events() without a caller must raise';
  exception when insufficient_privilege then
    null;  -- 42501：預期
  end;
  assert not exists (select 1 from public.xp_events where event_key = 'session:x'),
    'nothing is recorded without a caller';
end $$;

-- 3. 記下事件、加到總數；同一個 key 再送不再累加（client 可以重送）
do $$
declare
  v_id uuid := gen_random_uuid();
  r record;
begin
  insert into auth.users (id, email, raw_user_meta_data)
  values (v_id, 'bug207-a@example.invalid', '{}'::jsonb);
  assert (select total_xp from public.profiles where user_id = v_id) = 0, 'a new profile starts at 0';
  perform set_config('request.jwt.claim.sub', v_id::text, true);

  select * into r from public.apply_xp_events(v_id,
    '[{"key": "session:11111111-1111-4111-8111-111111111111", "delta": 50},
      {"key": "session:22222222-2222-4222-8222-222222222222", "delta": 30}]'::jsonb);
  assert (r.total_xp, r.applied, r.duplicates, r.rejected) = (80, 2, 0, 0), format('first batch: %s', r);
  assert (select total_xp from public.profiles where user_id = v_id) = 80, 'the profile holds the sum';

  -- 重送（離線、逾時、確認前重新載入）：不再加
  select * into r from public.apply_xp_events(v_id,
    '[{"key": "session:11111111-1111-4111-8111-111111111111", "delta": 50},
      {"key": "session:22222222-2222-4222-8222-222222222222", "delta": 30}]'::jsonb);
  assert (r.total_xp, r.applied, r.duplicates, r.rejected) = (80, 0, 2, 0), format('resent: %s', r);

  -- 同一批裡重複的 key（兩台裝置都給了同一週的獎勵）：只算一次
  select * into r from public.apply_xp_events(v_id,
    '[{"key": "weekly:2026-12-07", "delta": 60}, {"key": "weekly:2026-12-07", "delta": 60}]'::jsonb);
  assert (r.total_xp, r.applied, r.duplicates, r.rejected) = (140, 1, 1, 0), format('same key twice: %s', r);

  -- 空的一批：什麼都不變，回傳目前的總數
  select * into r from public.apply_xp_events(v_id, '[]'::jsonb);
  assert (r.total_xp, r.applied, r.duplicates, r.rejected) = (140, 0, 0, 0), format('empty batch: %s', r);
  assert (select count(*) from public.xp_events where user_id = v_id) = 3, 'three events recorded';
end $$;

-- 4. BUG-207 本身：兩台裝置各自的獲得都加上去（整列覆寫時，後送的蓋掉先送的）
do $$
declare
  v_id uuid := gen_random_uuid();
  r record;
begin
  insert into auth.users (id, email, raw_user_meta_data)
  values (v_id, 'bug207-devices@example.invalid', '{}'::jsonb);
  update public.profiles set total_xp = 1000 where user_id = v_id;  -- 帳本之前的累計
  perform set_config('request.jwt.claim.sub', v_id::text, true);

  perform public.apply_xp_events(v_id, '[{"key": "session:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "delta": 50}]'::jsonb);
  select * into r from public.apply_xp_events(v_id, '[{"key": "session:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "delta": 30}]'::jsonb);
  assert r.total_xp = 1080, format('both devices'' gains count: %s', r);

  -- 撤銷其中一個：扣回
  select * into r from public.apply_xp_events(v_id, '[{"key": "undo:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "delta": -50}]'::jsonb);
  assert r.total_xp = 1030 and r.applied = 1, format('undo: %s', r);
end $$;

-- 5. 扣到負數時停在 0；加到超過 integer 上限時停在上限
do $$
declare
  v_low uuid := gen_random_uuid();
  v_high uuid := gen_random_uuid();
  r record;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (v_low, 'bug207-low@example.invalid', '{}'::jsonb),
    (v_high, 'bug207-high@example.invalid', '{}'::jsonb);
  update public.profiles set total_xp = 10 where user_id = v_low;
  update public.profiles set total_xp = 2147483600 where user_id = v_high;

  perform set_config('request.jwt.claim.sub', v_low::text, true);
  select * into r from public.apply_xp_events(v_low, '[{"key": "undo:z", "delta": -100}]'::jsonb);
  assert r.total_xp = 0 and r.applied = 1, format('clamped at 0: %s', r);

  perform set_config('request.jwt.claim.sub', v_high::text, true);
  select * into r from public.apply_xp_events(v_high, '[{"key": "session:big", "delta": 100}]'::jsonb);
  assert r.total_xp = 2147483647 and r.applied = 1, format('clamped at the integer maximum: %s', r);
end $$;

-- 6. 不合格的事件不寫入、不中止整批：同一批合格的照樣記下
do $$
declare
  v_id uuid := gen_random_uuid();
  r record;
begin
  insert into auth.users (id, email, raw_user_meta_data)
  values (v_id, 'bug207-rejected@example.invalid', '{}'::jsonb);
  perform set_config('request.jwt.claim.sub', v_id::text, true);

  select * into r from public.apply_xp_events(v_id, jsonb_build_array(
    jsonb_build_object('key', 'Session:x', 'delta', 5),               -- 種類不是小寫
    jsonb_build_object('key', 'session:', 'delta', 5),                -- 沒有識別
    jsonb_build_object('key', 'session x', 'delta', 5),               -- 沒有冒號、有空白
    jsonb_build_object('key', 'session:' || repeat('a', 101), 'delta', 5),  -- 識別太長
    jsonb_build_object('key', 'session:frac', 'delta', 1.5),          -- 不是整數
    jsonb_build_object('key', 'session:huge', 'delta', 100001),       -- 超過上限
    jsonb_build_object('key', 'session:low', 'delta', -100001),       -- 低於下限
    jsonb_build_object('key', 'session:text', 'delta', '5'),          -- 字串，不是數字
    jsonb_build_object('key', 'session:nodelta'),                     -- 沒有 delta
    jsonb_build_object('delta', 5),                                   -- 沒有 key
    jsonb_build_object('key', 5, 'delta', 5),                         -- key 不是字串
    to_jsonb(5),                                                      -- 不是物件
    jsonb_build_object('key', 'session:ok', 'delta', 7),              -- 合格
    jsonb_build_object('key', 'weekly:2026-12-07', 'delta', 1e1)      -- 合格（10）
  ));
  assert (r.total_xp, r.applied, r.duplicates, r.rejected) = (17, 2, 0, 12), format('mixed batch: %s', r);
  assert (select array_agg(event_key order by event_key) from public.xp_events where user_id = v_id)
    = array['session:ok', 'weekly:2026-12-07'],
    'only the valid events are recorded';
end $$;

-- 7. 不是陣列、超過 200 個：整批拒絕，什麼都不記
do $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, email, raw_user_meta_data)
  values (v_id, 'bug207-shape@example.invalid', '{}'::jsonb);
  perform set_config('request.jwt.claim.sub', v_id::text, true);
  begin
    perform public.apply_xp_events(v_id, '{"key": "session:x", "delta": 1}'::jsonb);
    assert false, 'an object (not an array) must raise';
  exception when invalid_parameter_value then
    null;
  end;
  begin
    perform public.apply_xp_events(v_id, null);
    assert false, 'null must raise';
  exception when invalid_parameter_value then
    null;
  end;
  begin
    perform public.apply_xp_events(v_id,
      (select jsonb_agg(jsonb_build_object('key', 'session:n' || g, 'delta', 1)) from generate_series(1, 201) g));
    assert false, 'more than 200 events must raise';
  exception when invalid_parameter_value then
    null;
  end;
  assert not exists (select 1 from public.xp_events where user_id = v_id), 'nothing recorded';
  assert (select total_xp from public.profiles where user_id = v_id) = 0, 'total unchanged';

  -- 剛好 200 個可以
  perform public.apply_xp_events(v_id,
    (select jsonb_agg(jsonb_build_object('key', 'session:n' || g, 'delta', 1)) from generate_series(1, 200) g));
  assert (select total_xp from public.profiles where user_id = v_id) = 200, '200 events are accepted';
end $$;

-- 8. 沒有 profile：不記任何事件（記了卻加不上去，之後重送也不會再加）
do $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into auth.users (id, email, raw_user_meta_data)
  values (v_id, 'bug207-noprofile@example.invalid', '{}'::jsonb);
  delete from public.profiles where user_id = v_id;
  perform set_config('request.jwt.claim.sub', v_id::text, true);
  begin
    perform public.apply_xp_events(v_id, '[{"key": "session:x", "delta": 10}]'::jsonb);
    assert false, 'without a profile it must raise';
  exception when no_data_found then
    null;  -- P0002：預期
  end;
  assert not exists (select 1 from public.xp_events where user_id = v_id), 'nothing recorded without a profile';
end $$;

-- 9. 帳號之間互不影響：同一個 key 在兩個帳號各記一次，只加到呼叫者自己
do $$
declare
  v_a uuid := gen_random_uuid();
  v_b uuid := gen_random_uuid();
  r record;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (v_a, 'bug207-iso-a@example.invalid', '{}'::jsonb),
    (v_b, 'bug207-iso-b@example.invalid', '{}'::jsonb);
  perform set_config('request.jwt.claim.sub', v_a::text, true);
  perform public.apply_xp_events(v_a, '[{"key": "weekly:2026-12-07", "delta": 60}]'::jsonb);
  perform set_config('request.jwt.claim.sub', v_b::text, true);
  select * into r from public.apply_xp_events(v_b, '[{"key": "weekly:2026-12-07", "delta": 60}]'::jsonb);
  assert r.applied = 1 and r.total_xp = 60, format('the same key for another account: %s', r);
  assert (select total_xp from public.profiles where user_id = v_a) = 60, 'a has its own 60';
  assert (select count(*) from public.xp_events where event_key = 'weekly:2026-12-07' and user_id in (v_a, v_b)) = 2,
    'one row per account';
end $$;

-- 10. 以 authenticated 的身份（真正的權限路徑）：可以呼叫；只讀得到自己的帳本；不能直接寫。
--     呼叫後還原成原本的角色（不用 reset role：SQL Editor 可能是由另一個角色 SET ROLE 而來）。
do $$
declare
  v_me uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_prev text := current_user;
  r record;
  v_seen bigint;
  v_denied_insert boolean := false;
  v_denied_update boolean := false;
  v_denied_delete boolean := false;
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (v_me, 'bug207-role@example.invalid', '{}'::jsonb),
    (v_other, 'bug207-role-other@example.invalid', '{}'::jsonb);
  insert into public.xp_events (user_id, event_key, delta) values (v_other, 'session:theirs', 99);

  perform set_config('request.jwt.claim.sub', v_me::text, true);
  execute 'set local role authenticated';
  select * into r from public.apply_xp_events(v_me, '[{"key": "session:mine", "delta": 25}]'::jsonb);
  select count(*) into v_seen from public.xp_events;
  begin
    insert into public.xp_events (user_id, event_key, delta) values (v_me, 'session:forged', 100000);
  exception when insufficient_privilege then
    v_denied_insert := true;
  end;
  begin
    update public.xp_events set delta = 100000 where user_id = v_me;
  exception when insufficient_privilege then
    v_denied_update := true;
  end;
  begin
    delete from public.xp_events where user_id = v_me;
  exception when insufficient_privilege then
    v_denied_delete := true;
  end;
  execute format('set local role %I', v_prev);
  assert current_user = v_prev, format('role not restored: %s', current_user);

  assert r.total_xp = 25 and r.applied = 1, format('call as authenticated: %s', r);
  assert v_seen = 1, format('authenticated reads only its own events, saw %s', v_seen);
  assert v_denied_insert and v_denied_update and v_denied_delete,
    format('direct writes must be refused: insert %s, update %s, delete %s',
      v_denied_insert, v_denied_update, v_denied_delete);
  assert (select delta from public.xp_events where user_id = v_me and event_key = 'session:mine') = 25,
    'the recorded event is unchanged';
end $$;

-- 11. anon 不能呼叫
do $$
declare
  v_prev text := current_user;
  v_denied boolean := false;
begin
  perform set_config('request.jwt.claim.sub', '', true);
  execute 'set local role anon';
  begin
    perform public.apply_xp_events(gen_random_uuid(), '[]'::jsonb);
  exception when insufficient_privilege then
    v_denied := true;
  end;
  execute format('set local role %I', v_prev);
  assert current_user = v_prev, format('role not restored: %s', current_user);
  assert v_denied, 'anon must not execute apply_xp_events()';
end $$;

-- 12. expected_owner 不是呼叫者（確認帳號之後、呼叫之前另一個分頁換了登入的帳號）：拒絕，
--     兩個帳號都不記、總數不變；沒有給 expected_owner 也一樣
do $$
declare
  v_a uuid := gen_random_uuid();
  v_b uuid := gen_random_uuid();
begin
  insert into auth.users (id, email, raw_user_meta_data) values
    (v_a, 'bug207-owner-a@example.invalid', '{}'::jsonb),
    (v_b, 'bug207-owner-b@example.invalid', '{}'::jsonb);
  perform set_config('request.jwt.claim.sub', v_b::text, true);
  begin
    perform public.apply_xp_events(v_a, '[{"key": "session:for-a", "delta": 40}]'::jsonb);
    assert false, 'events for another account must raise';
  exception when insufficient_privilege then
    null;  -- 42501：預期
  end;
  begin
    perform public.apply_xp_events(null, '[{"key": "session:for-a", "delta": 40}]'::jsonb);
    assert false, 'events without an expected owner must raise';
  exception when insufficient_privilege then
    null;
  end;
  assert not exists (select 1 from public.xp_events where user_id in (v_a, v_b)), 'nothing recorded for either account';
  assert (select total_xp from public.profiles where user_id = v_a) = 0
    and (select total_xp from public.profiles where user_id = v_b) = 0, 'neither total changed';
end $$;

rollback;
