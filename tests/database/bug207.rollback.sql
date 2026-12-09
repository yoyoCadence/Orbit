-- BUG-207S：021 的回滾。
-- 本機演練用；在 production 執行需另行核准（BUG-207A）。
-- 回滾前先確認 client 不再呼叫 apply_xp_events()（BUG-207C 的 client 在 RPC 不存在時退回整列
-- 寫入 total_xp，所以回滾不會讓同步失敗，只是 BUG-207 又會發生）。
-- 帳本一併刪除；profiles.total_xp 保留已經加上的值（事件已反映在總數裡，不必、也不能再扣回）。
-- 單一 transaction：任何一步失敗時整份都不生效（SQL Editor 也一樣）。
begin;
-- 刪帳本時對 profiles 取 ACCESS EXCLUSIVE（外鍵），連讀取也擋：等不到就失敗，稍後再試。
set local lock_timeout = '5s';

drop function public.apply_xp_events(uuid, jsonb);
drop table public.xp_events;

do $$
begin
  if to_regprocedure('public.apply_xp_events(uuid, jsonb)') is not null
    or to_regclass('public.xp_events') is not null then
    raise exception 'rollback incomplete: apply_xp_events() or xp_events still exists';
  end if;
end $$;

commit;
