-- production 套用 021 之後的檢查（只讀，不改任何東西）。整份原文送出。
-- 沒有錯誤＝通過；失敗時錯誤訊息以「021：」開頭，說明哪裡不對。
-- 套用之前送出一定失敗（「021：public.xp_events 不存在」），可以用來確認還沒套用。
-- 用法與規則見 tests/database/production/README.md；CI 的 tests/database/production.test.sql
-- 確認它在套用前失敗、套用後通過。
do $$
declare
  t regclass := to_regclass('public.xp_events');
  f regprocedure := to_regprocedure('public.apply_xp_events(uuid, jsonb)');
  v text;
  d text;
  n integer;
begin
  -- 印出的定義會依 search_path 省略 schema；清空它，印法才不受連線的設定影響（只到這個 transaction 結束；每份檔案單獨送出時就是這一份）。
  perform set_config('search_path', '', true);
  if t is null then
    raise exception '021：public.xp_events 不存在';
  end if;

  -- 帳本的欄位與預設值、主鍵、外鍵、兩個 CHECK、索引、trigger 與 rule。CHECK 與 policy 的條件以 pg_get_constraintdef／pg_policies
  -- 的文字去掉空白與括號再比（各版本加括號的方式可能不同）；內容被改過就會不同（#424 review）。
  -- apply_xp_events 寫入時不帶 created_at，靠它的預設值（#424 review）
  select string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod)
           || case when a.attnotnull then ' not null' else '' end
           || coalesce(' default ' || pg_get_expr(d.adbin, d.adrelid), ''), ', ' order by a.attnum)
    into v
  from pg_attribute a
  left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
  where a.attrelid = t and a.attnum > 0 and not a.attisdropped;
  if v is distinct from 'user_id uuid not null, event_key text not null, delta integer not null, created_at timestamp with time zone not null default now()' then
    raise exception '021：xp_events 的欄位不對：%', v;
  end if;
  select string_agg(c.contype::text, '' order by c.contype) into v
  from pg_constraint c where c.conrelid = t and c.contype <> 'n'; -- PG18 起 NOT NULL 也記在這裡
  if v is distinct from 'ccfp' then
    raise exception '021：xp_events 應有兩個 CHECK、一個外鍵、一個主鍵，實際是 %', v;
  end if;
  -- 主鍵與外鍵：名稱與完整定義（#424 Codex review）。主鍵少一欄時 apply_xp_events 的
  -- ON CONFLICT ON CONSTRAINT xp_events_pkey 會把同一人之後的事件都當成重複而丟掉。
  select string_agg(c.conname || ' ' || translate(pg_get_constraintdef(c.oid), ' ()', ''), '; ' order by c.conname)
    into v
  from pg_constraint c where c.conrelid = t and c.contype in ('p', 'f');
  if v is distinct from 'xp_events_pkey PRIMARYKEYuser_id,event_key; xp_events_user_id_fkey FOREIGNKEYuser_idREFERENCESpublic.profilesuser_idONDELETECASCADE' then
    raise exception '021：xp_events 的主鍵或外鍵與 repo 不同（去掉空白與括號後是 %）', v;
  end if;
  -- 只有主鍵的索引、沒有自訂 trigger（外鍵的內部 trigger 不算）
  select count(*) into n from pg_index i where i.indrelid = t;
  if n <> 1 then
    raise exception '021：xp_events 應只有主鍵的索引，實際有 % 個', n;
  end if;
  select count(*) into n from pg_trigger g where g.tgrelid = t and not g.tgisinternal;
  if n <> 0 then
    raise exception '021：xp_events 不應有 trigger，實際有 % 個', n;
  end if;
  -- rule 也一樣：ON INSERT DO INSTEAD NOTHING 會讓 ON CONFLICT 的寫入不報錯也不寫（#424 review）
  select count(*) into n from pg_rewrite r where r.ev_class = t;
  if n <> 0 then
    raise exception '021：xp_events 不應有 rule，實際有 % 個', n;
  end if;
  -- 字串常數裡的空白與括號也會被拿掉，所以另外要求原文裡有完全相同的常數。
  select pg_get_constraintdef(c.oid) into d
  from pg_constraint c where c.conrelid = t and c.conname = 'xp_events_event_key_check';
  if translate(d, ' ()', '') is distinct from 'CHECKevent_key~''^[a-z]{1,20}:[A-Za-z0-9_.:-]{1,100}$''::text'
     or position('''^[a-z]{1,20}:[A-Za-z0-9_.:-]{1,100}$''::text' in d) = 0 then
    raise exception '021：xp_events_event_key_check 與 repo 不同：%', d;
  end if;
  select pg_get_constraintdef(c.oid) into d
  from pg_constraint c where c.conrelid = t and c.conname = 'xp_events_delta_check';
  if translate(d, ' ()', '') is distinct from 'CHECKdelta>=''-100000''::integerANDdelta<=100000'
     or position('''-100000''::integer' in d) = 0 then
    raise exception '021：xp_events_delta_check 與 repo 不同：%', d;
  end if;

  -- RLS 開著，只有本人讀自己的 SELECT policy（刻意沒有 INSERT／UPDATE／DELETE policy）
  if not (select c.relrowsecurity from pg_class c where c.oid = t) then
    raise exception '021：xp_events 沒有開 RLS';
  end if;
  select string_agg(p.policyname || ' ' || p.cmd || ' ' || p.permissive || ' ' || p.roles::text
           || ' using ' || coalesce(translate(p.qual, ' ()', ''), '-')
           || ' check ' || coalesce(p.with_check, '-'), '; ') into v
  from pg_policies p where p.schemaname = 'public' and p.tablename = 'xp_events';
  if v is distinct from 'xp_events_select_own SELECT PERMISSIVE {authenticated} using SELECTauth.uidASuid=user_id check -' then
    raise exception '021：xp_events 的 policy 應只有 xp_events_select_own（SELECT，authenticated，USING (select auth.uid()) = user_id），實際是 %', v;
  end if;

  -- 權限：anon 什麼都不行；authenticated 只能 SELECT
  if has_table_privilege('anon', t, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') then
    raise exception '021：anon 不應該有 xp_events 的任何權限';
  end if;
  if not has_table_privilege('authenticated', t, 'SELECT')
     or has_table_privilege('authenticated', t, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') then
    raise exception '021：authenticated 對 xp_events 應只有 SELECT';
  end if;

  -- RPC：SECURITY DEFINER、search_path 空白、只有 authenticated 能呼叫，內容與 repo 的檔案相同
  if f is null then
    raise exception '021：public.apply_xp_events(uuid, jsonb) 不存在';
  end if;
  select count(*) into n
  from pg_proc p join pg_namespace s on s.oid = p.pronamespace
  where s.nspname = 'public' and p.proname = 'apply_xp_events';
  if n <> 1 then
    raise exception '021：public.apply_xp_events 應只有一個，實際有 % 個', n;
  end if;
  if not (select p.prosecdef from pg_proc p where p.oid = f) then
    raise exception '021：apply_xp_events 應是 SECURITY DEFINER';
  end if;
  -- 參數名稱與回傳欄位：client 以名稱呼叫、以名稱讀結果，md5 只涵蓋本文（#424 review）。
  -- 參數改名時 PostgREST 找不到函式，client 會悄悄退回舊做法；回傳欄位改名時讀到 undefined。
  v := pg_get_function_arguments(f) || ' | ' || translate(pg_get_function_result(f), ' ()', '');
  if v is distinct from 'expected_owner uuid, events jsonb | TABLEtotal_xpinteger,appliedinteger,duplicatesinteger,rejectedinteger' then
    raise exception '021：apply_xp_events 的參數或回傳欄位與 repo 不同：%', v;
  end if;
  select l.lanname || ' ' || p.provolatile::text || ' ' || p.proisstrict::text into v
  from pg_proc p join pg_language l on l.oid = p.prolang where p.oid = f;
  if v is distinct from 'plpgsql v false' then
    raise exception '021：apply_xp_events 應是 plpgsql、VOLATILE、不是 STRICT，實際是 %', v;
  end if;
  select array_to_string(p.proconfig, ',') into v from pg_proc p where p.oid = f;
  if v is distinct from 'search_path=""' then
    raise exception '021：apply_xp_events 的設定應是 search_path=""，實際是 %', v;
  end if;
  if has_function_privilege('public', f, 'EXECUTE') or has_function_privilege('anon', f, 'EXECUTE') then
    raise exception '021：PUBLIC 與 anon 不應該能呼叫 apply_xp_events';
  end if;
  if not has_function_privilege('authenticated', f, 'EXECUTE') then
    raise exception '021：authenticated 應能呼叫 apply_xp_events';
  end if;
  -- 函式本文（prosrc，含註解）的 md5：與本機以 pwa/db/021_xp_events.sql 套用的相同。
  -- 不同就是送出時被改過（例如工具改了字元）；只差在 CRLF 換行不算（先拿掉 CR）。
  select md5(replace(p.prosrc, chr(13), '')) into v from pg_proc p where p.oid = f;
  if v <> '618122bdfa2523685c31c6cd328bb415' then
    raise exception '021：apply_xp_events 的內容與 repo 的檔案不同（md5 %）', v;
  end if;
end $$;
