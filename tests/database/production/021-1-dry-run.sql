-- production 乾跑 021（pwa/db/021_xp_events.sql）：整份原文送出，沒有錯誤＝通過。
-- 結尾是 rollback，不留下任何東西。由 tests/database/production.sh 產生，不要手改；
-- 用法與規則見 tests/database/production/README.md。
-- Dry-run of pwa/db/021_xp_events.sql with tests/database/bug207.test.sql (tests/database/dry-run.sh).
-- One transaction that ends in rollback: nothing stays. Success looks like no error.

begin;
set local lock_timeout = '5s';

-- ============================================================
-- 021_xp_events.sql（BUG-207S：XP 以事件累加，不再由 client 整列覆寫）
--
-- 問題（BUG-207）：client 以 upsert 寫入整列 profiles，total_xp 是那台裝置記憶中的總數。
--   兩台裝置（或一台開著幾天沒重新整理的 app：只在啟動、重新連線、手動同步時拉取）各自
--   從自己的舊總數加上這次的獲得，後送的蓋掉先送的；total_xp 不從紀錄重算，不會自己恢復。
--   XP 也不只來自 sessions（週一致性獎勵 +60 沒有對應的 session），server 無法只靠
--   sessions 重算總數。
--
-- 做法：client 改送「事件」（完成一個 session +X、撤銷它 -X、某一週的獎勵 +60），每個
--   事件有 client 決定的 key（例如 session:<id>）。apply_xp_events() 把還沒記過的事件寫入
--   xp_events，並把它們的 delta 加到 profiles.total_xp；同一個 key 再送一次不再累加，所以
--   client 可以放心重送（離線、逾時、確認前重新載入）。兩台裝置各自的獲得都會加上去。
--
-- 本 migration 只新增帳本與 RPC，不改既有欄位與權限：
--   - client 改送事件是 BUG-207C（之後的版本）。套用前的 client 照舊整列寫入 total_xp；
--     BUG-207C 的 client 在 RPC 不存在時也退回整列寫入（同 BUG-128 的做法），所以套用順序
--     不影響同步，只是 BUG-207 要等兩者都上線才修好。
--   - 舊版 client 仍能直接寫 total_xp（沒有收回欄位權限）：收回會讓舊版 client 的整列
--     upsert 全部失敗。所有 client 都是 BUG-207C 以後的版本時，再另案評估收回。
--   - 這不是防作弊：client 決定 delta，與目前 client 直接寫 total_xp 相同（只是每個事件
--     有上下限）。
--
-- xp_events 是 server-owned table（CLAUDE.md 的例外）：
--   - anon／authenticated 的 INSERT／UPDATE／DELETE 權限全部收回，只有 SECURITY DEFINER 的
--     apply_xp_events() 寫入。
--   - **刻意不建立 INSERT／UPDATE／DELETE policy＝拒絕 client write**；只有 SELECT policy
--     （本人讀自己的帳本，方便查對），authenticated 只有 SELECT 權限。table privileges 與 RLS
--     兩層都在。
--
-- 不合格的事件（key 格式不對、delta 不是範圍內的整數、不是物件）不寫入、不中止整批，
--   只計入 rejected：client 的錯誤不能讓整個帳號之後的同步永遠失敗（BUG-150、BUG-230 的
--   教訓）。
--
-- 測試：tests/database/bug207.test.sql（ASSERT，單一 transaction，結尾 rollback）。
-- 回滾：tests/database/bug207.rollback.sql。
-- 本檔**不含 BEGIN／COMMIT**：乾跑時要包在外層的 begin; … rollback; 內。SQL Editor 一次送出
--   整份時是單一 transaction；以 psql 套用時用 -1（--single-transaction）。
-- 套用：專案擁有者（BUG-207A）。只建立新物件；新資料表對 profiles 的外鍵在建立時短暫鎖住
--   profiles（SHARE ROW EXCLUSIVE：不擋讀取，擋寫入），要等排在前面的寫入。套用時先
--   set local lock_timeout = '5s'，逾時就失敗，稍後再試。可重複執行。
-- ============================================================

-- ── 1. 帳本 ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.xp_events (
  user_id    uuid NOT NULL REFERENCES public.profiles(user_id) ON DELETE CASCADE,
  -- <種類>:<識別>，例如 session:<uuid>、undo:<uuid>、weekly:2026-12-07。
  event_key  text NOT NULL CHECK (event_key ~ '^[a-z]{1,20}:[A-Za-z0-9_.:-]{1,100}$'),
  delta      integer NOT NULL CHECK (delta BETWEEN -100000 AND 100000),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, event_key)
);

ALTER TABLE public.xp_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.xp_events FROM public, anon, authenticated;
GRANT SELECT ON TABLE public.xp_events TO authenticated;

DROP POLICY IF EXISTS xp_events_select_own ON public.xp_events;
CREATE POLICY xp_events_select_own ON public.xp_events
  FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
-- 刻意不建立 INSERT／UPDATE／DELETE policy＝拒絕 client write（只經 apply_xp_events()）。

-- ── 2. apply_xp_events(expected_owner, events) ───────────────
-- expected_owner：client 送出前確認過的帳號（同 upsert 帶的 user_id）。和呼叫者
--   （auth.uid()）不同就拒絕（42501），什麼都不記：事件寫入的是呼叫者的帳本，確認之後、
--   呼叫之前另一個分頁換了登入的帳號，否則會把一個帳號的事件加到另一個帳號（upsert 有 RLS
--   擋下別人的 user_id，這裡沒有）。
-- events：jsonb 陣列，每個元素 {"key": text, "delta": integer}，最多 200 個。
-- 回傳：total_xp（套用後的總數）、applied（這次新記下的）、duplicates（已記過的，含同一批
--   裡重複的 key）、rejected（不合格、沒有寫入的）。
CREATE OR REPLACE FUNCTION public.apply_xp_events(expected_owner uuid, events jsonb)
RETURNS TABLE (
  total_xp integer,
  applied integer,
  duplicates integer,
  rejected integer
)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  caller_id uuid := (select auth.uid());
  v_event jsonb;
  v_key text;
  v_delta numeric;
  applied_count integer := 0;
  duplicate_count integer := 0;
  rejected_count integer := 0;
  applied_sum bigint := 0;
  current_total integer;
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;
  IF expected_owner IS DISTINCT FROM caller_id THEN
    RAISE EXCEPTION 'events are for another account' USING ERRCODE = '42501';
  END IF;
  IF events IS NULL OR jsonb_typeof(events) <> 'array' THEN
    RAISE EXCEPTION 'events must be a JSON array' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(events) > 200 THEN
    RAISE EXCEPTION 'at most 200 events per call' USING ERRCODE = '22023';
  END IF;

  -- 同一帳號的呼叫排成一列（鎖到 transaction 結束）。profile 由 handle_new_user() 在註冊時
  -- 建立；沒有的話不記任何事件（記了卻加不上去，之後重送也不會再加）。
  SELECT p.total_xp
  INTO current_total
  FROM public.profiles p
  WHERE p.user_id = caller_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile not found' USING ERRCODE = 'P0002';
  END IF;

  FOR v_event IN SELECT value FROM jsonb_array_elements(events) LOOP
    IF jsonb_typeof(v_event) IS DISTINCT FROM 'object'
      OR jsonb_typeof(v_event -> 'key') IS DISTINCT FROM 'string'
      OR jsonb_typeof(v_event -> 'delta') IS DISTINCT FROM 'number' THEN
      rejected_count := rejected_count + 1;
      CONTINUE;
    END IF;
    v_key := v_event ->> 'key';
    v_delta := (v_event ->> 'delta')::numeric;
    IF v_key !~ '^[a-z]{1,20}:[A-Za-z0-9_.:-]{1,100}$'
      OR v_delta <> trunc(v_delta)
      OR v_delta NOT BETWEEN -100000 AND 100000 THEN
      rejected_count := rejected_count + 1;
      CONTINUE;
    END IF;

    INSERT INTO public.xp_events (user_id, event_key, delta)
    VALUES (caller_id, v_key, v_delta::integer)
    ON CONFLICT ON CONSTRAINT xp_events_pkey DO NOTHING;
    IF FOUND THEN
      applied_count := applied_count + 1;
      applied_sum := applied_sum + v_delta::integer;
    ELSE
      duplicate_count := duplicate_count + 1;
    END IF;
  END LOOP;

  IF applied_sum <> 0 THEN
    -- total_xp >= 0（001 的 CHECK）：扣到負數時停在 0，與 client 的撤銷相同。
    UPDATE public.profiles p
    SET total_xp = GREATEST(0, LEAST(2147483647, p.total_xp::bigint + applied_sum))::integer
    WHERE p.user_id = caller_id
    RETURNING p.total_xp INTO current_total;
  END IF;

  RETURN QUERY SELECT current_total, applied_count, duplicate_count, rejected_count;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_xp_events(uuid, jsonb)
  FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_xp_events(uuid, jsonb)
  TO authenticated;

-- ── Rollback（tests/database/bug207.rollback.sql；production 執行需另行核准）──
-- 1. DROP FUNCTION public.apply_xp_events(uuid, jsonb);
-- 2. DROP TABLE public.xp_events;（帳本一併刪除；profiles.total_xp 保留已加上的值）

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
