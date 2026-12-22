-- production 套用 021（pwa/db/021_xp_events.sql）。021-1-dry-run.sql 沒有錯誤之後才送這份。
-- 整份原文送出（SQL Editor，或 Supabase MCP 的 execute_sql；不要用 apply_migration）。
-- 任何錯誤（包括等鎖超過 5 秒）都讓整份不生效，可以稍後再送；送兩次也沒關係。
-- 由 tests/database/production.sh 產生，不要手改；用法與規則見 tests/database/production/README.md。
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

commit;
