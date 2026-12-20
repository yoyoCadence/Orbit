-- PRO-014E E3：移除舊的 leaderboard_view（022）之後，排行榜照常由 get_leaderboard()（018）提供。
--
-- 前置：已套用 001～022（本機：tests/database/support/supabase-standin.sql → pwa/db 依序套用）。
-- production 乾跑（PRO-014E3A，需擁有者核准）：tests/database/dry-run.sh tests/database/pro014e3.test.sql
--   印出的 SQL（begin; set local lock_timeout = '5s'; ＋ 022 ＋ 本檔第 0 節到最後一行 rollback; 之前 ＋
--   rollback;）。run.sh 也在只套用 001～021 的資料庫上跑這段，確認成功且不留下變更。
-- dry-run: pwa/db/022_drop_leaderboard_view.sql
-- 全部在單一 transaction 內，結尾 rollback，不留下任何資料。**一定要保留開頭的 begin;**。
-- 任一 ASSERT 失敗即中止並回報（純 SQL，不依賴 pgTAP）。成功的樣子是沒有錯誤。
-- 合成帳號（example.invalid）的公開名稱都以「zz pro014e3」開頭；production 裡真的公開使用者也會
-- 出現在 get_leaderboard() 的結果，所以只比對這些名稱的資料列。

begin;

-- 0. ASSERT 必須開啟，否則失敗時不會中止，整份測試會靜默通過
do $$
begin
  if not current_setting('plpgsql.check_asserts')::boolean then
    raise exception 'plpgsql.check_asserts is off; this test would pass silently';
  end if;
end $$;

-- 1. view 不在了（以任何名稱、任何 schema 的 public.leaderboard_view 都查不到）
do $$
begin
  assert to_regclass('public.leaderboard_view') is null, 'leaderboard_view must be gone';
  assert not exists (
    select 1 from information_schema.views where table_schema = 'public' and table_name = 'leaderboard_view'
  ), 'information_schema must not list leaderboard_view';
end $$;

-- 2. 022 可以重複執行（IF EXISTS）
drop view if exists public.leaderboard_view;

-- 3. get_leaderboard() 與它讀的東西都還在，權限不變（018）
do $$
declare
  fn regprocedure := 'public.get_leaderboard()'::regprocedure;
begin
  assert to_regclass('public.profiles') is not null and to_regclass('public.sessions') is not null
     and to_regclass('public.pro_entitlements') is not null, 'the tables behind the leaderboard must stay';
  assert exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'display_name'
  ), 'profiles.display_name must stay';
  assert pg_get_function_result(fn) =
    'TABLE(display_name text, avatar_path text, total_xp integer, week_xp bigint, streak_days integer, '
    'mode text, joined_on date, is_me boolean, is_pro boolean)',
    format('get_leaderboard() must keep its nine columns (got %s)', pg_get_function_result(fn));
  assert has_function_privilege('authenticated', fn, 'EXECUTE'), 'authenticated must still execute get_leaderboard()';
  assert not has_function_privilege('anon', fn, 'EXECUTE'), 'anon must still not execute get_leaderboard()';
  assert not exists (
    select 1 from aclexplode((select proacl from pg_proc where oid = fn)) a where a.grantee = 0
  ), 'PUBLIC must still not execute get_leaderboard()';
end $$;

-- 4. fixture：公開且有公開名稱的 A、不公開的 B
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000e014e3aa', 'pro014e3-a@example.invalid', '{}'::jsonb),
  ('00000000-0000-4000-8000-0000e014e3bb', 'pro014e3-b@example.invalid', '{}'::jsonb);
update public.profiles set is_public = true, display_name = 'zz pro014e3 A', total_xp = 120
  where user_id = '00000000-0000-4000-8000-0000e014e3aa';
update public.profiles set is_public = false, display_name = 'zz pro014e3 B', total_xp = 90
  where user_id = '00000000-0000-4000-8000-0000e014e3bb';

-- 5. 已登入：排行榜照常；本人標成 is_me，不公開的人不在裡面
do $$
declare
  a text := '00000000-0000-4000-8000-0000e014e3aa';
  b text := '00000000-0000-4000-8000-0000e014e3bb';
  r record;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select * into r from public.get_leaderboard() where display_name = 'zz pro014e3 A';
  assert found and r.total_xp = 120 and r.is_me = false,
    format('a signed-in user must still see the leaderboard (got %s)', row_to_json(r));
  assert not exists (select 1 from public.get_leaderboard() where display_name = 'zz pro014e3 B'),
    'a private user must not be on the leaderboard';
  execute 'reset role';

  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  assert (select is_me from public.get_leaderboard() where display_name = 'zz pro014e3 A'),
    'the caller''s own row must be marked is_me';
  execute 'reset role';
end $$;

-- 6. 舊版 client 的查詢：已登入與未登入都只得到「找不到」，不會讀到任何資料
do $$
declare
  role_name text;
begin
  foreach role_name in array array['authenticated', 'anon'] loop
    perform set_config('request.jwt.claims', json_build_object('role', role_name)::text, true);
    execute format('set local role %I', role_name);
    begin
      perform 1 from public.leaderboard_view limit 1;
      raise exception '% could still read leaderboard_view', role_name;
    exception when undefined_table then
      null;
    end;
    execute 'reset role';
  end loop;
end $$;

rollback;
