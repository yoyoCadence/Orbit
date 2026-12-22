-- production 套用 023 之後的檢查（只讀，不改任何東西）。整份原文送出。
-- 沒有錯誤＝通過；失敗時錯誤訊息以「023：」開頭，說明哪裡不對。
-- 套用之前送出一定失敗（「023：energy.morning_state 不存在」），可以用來確認還沒套用。
-- 用法與規則見 tests/database/production/README.md；CI 的 tests/database/production.test.sql
-- 確認它在套用前失敗、套用後通過。
do $$
declare
  t regclass := to_regclass('public.energy');
  v record;
  d text;
begin
  -- 印出的定義會依 search_path 省略 schema；清空它，印法才不受連線的設定影響（只到這個 transaction 結束；每份檔案單獨送出時就是這一份）。
  perform set_config('search_path', '', true);
  for v in
    select c.name, c.want, a.attname, format_type(a.atttypid, a.atttypmod) as type, a.attnotnull, a.atthasdef
    from (values ('morning_state', 'text'), ('morning_state_on', 'date')) as c(name, want)
    left join pg_attribute a on a.attrelid = t and a.attname = c.name and not a.attisdropped
    order by c.name
  loop
    if v.attname is null then
      raise exception '023：energy.% 不存在', v.name;
    end if;
    if v.type <> v.want or v.attnotnull or v.atthasdef then
      raise exception '023：energy.% 應是可為 NULL、沒有預設值的 %，實際是 %（not null %、有預設值 %）',
        v.name, v.want, v.type, v.attnotnull, v.atthasdef;
    end if;
  end loop;
  select pg_get_constraintdef(c.oid) into d
  from pg_constraint c
  where c.conrelid = t and c.conname = 'energy_morning_state_check' and c.contype = 'c';
  if d is null then
    raise exception '023：energy 沒有 CHECK energy_morning_state_check';
  end if;
  -- 去掉空白與括號再比（各版本加括號的方式可能不同）；內容被改過就會不同（#424 review）。
  -- 字串常數裡的空白與括號也會被拿掉，所以另外要求原文裡有完全相同的三個常數。
  if translate(d, ' ()', '') <> 'CHECKmorning_state=ANYARRAY[''good''::text,''normal''::text,''tired''::text]'
     or position('''good''::text' in d) = 0
     or position('''normal''::text' in d) = 0
     or position('''tired''::text' in d) = 0 then
    raise exception '023：energy_morning_state_check 應只允許 good、normal、tired，實際是 %', d;
  end if;
end $$;
