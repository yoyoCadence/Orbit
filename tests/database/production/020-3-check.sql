-- production 套用 020 之後的檢查（只讀，不改任何東西）。整份原文送出。
-- 沒有錯誤＝通過；失敗時錯誤訊息以「020：」開頭，說明哪裡不對。
-- 套用之前送出一定失敗（「020：tasks.s_since 不存在」），可以用來確認還沒套用。
-- 用法與規則見 tests/database/production/README.md；CI 的 tests/database/production.test.sql
-- 確認它在套用前失敗、套用後通過。
do $$
declare
  v record;
begin
  select format_type(a.atttypid, a.atttypmod) as type, a.attnotnull, a.atthasdef
    into v
  from pg_attribute a
  where a.attrelid = to_regclass('public.tasks') and a.attname = 's_since' and not a.attisdropped;
  if not found then
    raise exception '020：tasks.s_since 不存在';
  end if;
  if v.type <> 'date' or v.attnotnull or v.atthasdef then
    raise exception '020：tasks.s_since 應是可為 NULL、沒有預設值的 date，實際是 %（not null %、有預設值 %）',
      v.type, v.attnotnull, v.atthasdef;
  end if;
end $$;
