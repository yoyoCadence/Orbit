-- PRO-014E3：022 的回滾（重新建立 leaderboard_view）。
-- 本機演練用；在 production 執行需另行核准。只有在需要讓 v1.41.18 之前的舊版 client 再看到排行榜時
-- 才有理由回滾：E2 之後的 client 不讀這個 view。
-- view 的定義與 018 相同（name 是公開名稱，沒有的人顯示「匿名」）；權限與 015 相同。
-- 新建的 view 會拿到 Supabase 的預設權限（anon 也能讀），所以建立之後立刻在同一個 transaction 裡
-- 收回，再檢查。任何一步失敗時整份都不生效（SQL Editor 也一樣）。
begin;
set local lock_timeout = '5s';

CREATE VIEW public.leaderboard_view AS
SELECT
  p.user_id,
  COALESCE(p.display_name, '匿名') AS name,
  p.total_xp,
  p.streak_days,
  p.mode,
  p.created_at,
  COALESCE(w.week_xp, 0) AS week_xp,
  p.avatar_url
FROM public.profiles p
LEFT JOIN (
  SELECT
    user_id,
    SUM(final_xp) AS week_xp
  FROM public.sessions
  WHERE date >= CURRENT_DATE - INTERVAL '6 days'
    AND is_productive_xp = true
  GROUP BY user_id
) w ON w.user_id = p.user_id
WHERE p.is_public = true;

REVOKE ALL ON TABLE public.leaderboard_view FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.leaderboard_view TO authenticated;

do $$
begin
  if not has_table_privilege('authenticated', 'public.leaderboard_view', 'SELECT')
    or has_table_privilege('anon', 'public.leaderboard_view', 'SELECT')
    or exists (
      select 1 from information_schema.role_table_grants
      where table_schema = 'public' and table_name = 'leaderboard_view' and grantee in ('PUBLIC', 'anon')
    ) then
    raise exception 'rollback incomplete: leaderboard_view grants are not the ones of 015';
  end if;
end $$;

commit;
