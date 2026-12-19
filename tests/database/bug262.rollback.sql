-- BUG-262S：023 的回滾。
-- 本機演練用；在 production 執行需另行核准（BUG-262A）。
-- client（BUG-262C）在這兩欄不存在時（PGRST204）不送它們重送一次，所以回滾不會讓同步失敗；
-- 回答回到只存在 profiles.morning_state（BUG-259～261 的閘門），與 023 之前相同。
-- 兩欄裡的回答一併刪除（只是當天推算精力的基準，隔天的早晨視窗會重問）。
-- 單一 transaction：任何一步失敗時整份都不生效（SQL Editor 也一樣）。
begin;
-- DROP COLUMN 要 energy 的 ACCESS EXCLUSIVE 鎖，連讀取也擋：等不到就失敗，稍後再試。
set local lock_timeout = '5s';

alter table public.energy
  drop column if exists morning_state,
  drop column if exists morning_state_on;

do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'energy'
       and column_name in ('morning_state', 'morning_state_on')
  ) then
    raise exception 'rollback incomplete: energy still has morning_state or morning_state_on';
  end if;
end $$;

commit;
