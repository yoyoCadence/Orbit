# Orbit Tasks

本文件是 Orbit 的可交接任務清單，供 Codex、Claude Code 與人類開發者共用。

規則：

- 任務狀態固定為 `Backlog / Next / In Progress / Done`
- 任務應可直接執行，不依賴聊天上下文
- 任務粒度保持小而明確
- 任務內容以目前 repo 現況與 `README.md`、`ROADMAP.md` 為準
- 接手進行中的工作（未合併的 PR、與使用者約定的合併規則、待決事項）先看 [`docs/agent-handoff.md`](docs/agent-handoff.md)；每完成一個段落開 PR 時一併更新它

---

## Backlog

- [ ] **BUG-262R** 移除 BUG-259～261 對早晨回答的推斷（[`docs/bug-262-morning-answer-with-reset.md`](docs/bug-262-morning-answer-with-reset.md) 第 5 節）
  - 條件：023 已在 production 套用（BUG-262A），且擁有者確認所有裝置都已更新到 BUG-262C 之後的版本。之前不能做：1.42.92～1.42.95 以個人資料的 `morning_state` 為基準。
  - 範圍：不再讀、也不再上傳個人資料的 `morning_state`；刪掉 `holdsTodaysMorningState`、`_resetDateSavedHere`、回答紀錄（`markMorningAnswerSavedHere`、`morningAnswerSince`）、`saveUser` 的 `morningAnswer` 選項與只測它們的測試。

- [ ] **BUG-258** `energy.last_reset_date` 仍以整列上傳，較舊的裝置會把它寫回昨天（BUG-257 提案第 6 節；P3，另案評估、不排入）
  - 結果：那台（或拉到它的）再問一次早晨視窗，與 BUG-257 之前相同；精力本身由 session 推算，不受影響。
  - 可能的做法：上傳改成條件更新（`update … where last_reset_date is null or last_reset_date <= 這台的`），不改 schema；舊版 client 仍會寫回。
  - 不論在 client 或 server 擋（BUG-262 提案第 6 節，#411 review 更正）：「日期只能往前」會把錯的未來日期（時鐘快、往西旅行的裝置寫的）固定住到那一天過去為止，這段期間 client 判斷新的一天用 `!==`（`app.js` 開啟時、`dayCycle.js` 換日時），所有裝置每次開啟都再問早晨視窗。要先改成「存著的日期不早於今天就算已重置」。
  - 2026-12-21 再評估（使用者要求做延後的 P3，和 BUG-266、TEST-208 一起看）：仍不做。前提的「不早於今天就算已重置」會改變所有裝置判斷新的一天的方式，和還在過渡期的早晨回答（023 未套用，BUG-262C／R 在等）是同一段程式；舊版 client 照樣會寫回；後果只是多問一次早晨視窗。等 BUG-262R 之後再評估。

- [ ] **BUG-256** #404（BUG-255）獨立 review 的 P3，依停止規則記下、不另開 PR（2026-12-19；P3）
  - P3-1：重複刪除的時間窗變長。拉取不再等刪除（BUG-255），所以設定頁的手動同步（它不等 `backfilled`），或拉取失敗後的下一次同步，可能在前一次的刪除還在等鎖時再送一次。無害：session id 是 UUID 不會重用，第二個刪除刪到 0 列照樣確認（review 的 probe：送出順序 `insert s1`、`delete s1`、`delete s1`，那一列不在，同步結果 0）。要收掉的話，拉取也併入這個頁面在路上的刪除（`sessionDeletesOf()`，目前只在這個頁面也在上傳那一筆時才用）。
  - ~~P3-2（測試）：`bug211-pull-races` 的 `holdDelete` 已沒有測試使用（死碼）。「已確認的刪除，拉取不再送」沒有測試~~ 已於 TEST-207 完成（見 Done）。
  - 2026-12-21 再評估（同上）：P3-1 不修。重複的刪除無害（刪到 0 列照樣確認），要收掉得改拉取（`loadFromRemote` 的 session 路徑），這是改過最多次、review 最多輪的地方，風險大於收益。保留記錄。
  - 不用處理的說明：proofSweep 在 `load` 之後就跑、不等 `backfilled`，刪除還在路上時，那張照片這次不算孤兒（保守的方向，下一次 sweep 再算）；`backfilled` 裡有未確認的刪除時，多跑一次 `flushProofSync()`（有重入保護）。

- [ ] **BUG-207** 個人資料（XP、連勝、精力）在兩台裝置之間以整列覆寫：一台離線或開著沒重新整理時得到的 XP，會蓋掉另一台同時得到的（BUG-206 時從程式碼看到，2026-12-05；需要提案與核准）
  - `upsertProfile()` 送出整列 `PROFILE_FIELDS`（`total_xp`、`streak_days`、`last_streak_date`、保護卡…），值是這台裝置記憶中的；`loadFromRemote()` 在拉取前先送出待同步的個人資料。XP 以這台裝置的總數加上這次的獲得計算，兩台各自從自己的舊總數加上去，後送的蓋掉先送的；XP 不從紀錄重算，所以不會自己恢復。`energy` 也是整列。
  - 和 BUG-206 不同，只送改變的欄位不夠：兩台都改了 `total_xp`。可能的做法：XP 由 server 以紀錄（`sessions`，逐列同步、不會互相覆蓋）計算或以 RPC 累加，client 不再寫總數。屬 schema／RPC 變更，先寫提案、核准後才實作（AGENTS.md §3、CLAUDE.md 的高風險變更）。先以 e2e（兩台裝置、同一個假伺服器）確認會發生。
  - 進度（2026-12-09）：依使用者「核准項目先做建議的做法、在 PR 說明風險、production 由擁有者執行」的指示進行，設計見 `docs/bug-207-xp-events.md`。
    - BUG-207S（server：`xp_events` 帳本與 `apply_xp_events()`，migration 021）：完成，見 Done。
    - BUG-207C（client 改送事件，RPC 不存在時退回整列寫入；兩台裝置的 e2e）：完成，見 Done。
    - BUG-207A（擁有者）：在 production 套用 021。
    - `energy` 也是整列，不在這一輪：BUG-257 改由 session 推算（不改 schema），見 Done 的 BUG-257 與 BUG-257C。

- [ ] **PRO-014HB** 移除 PRO-014H 保留的 legacy 相容層
  - 時機：PRO-014HA 通過、`server` 穩定一段時間（例如兩週沒有回退）之後。
  - 範圍：`startTrial()` 寫回 `trial_started_at`、`grantStreakUnlock()` 寫回 `is_pro`／`pro_expires_at`、`showMainApp()` 的 `FLAG_STREAK_UNLOCK_NEW` 處理（`flags.js` 的 export 保留，INFRA-105）；開機的「要不要開始試用」改依 projection（例如已知 Pro 就不呼叫），設定頁試用進度條的開始時間改用別的來源或隱藏。
  - 移除後回退不再只是改旗標：要先把 server 的試用與付費寫回 profile（production 寫入，需核准）；查詢與步驟寫進本任務的文件。

- [ ] **REPO-001** Repo 清理（AUDIT-001 發現，需擁有者決定）
  - ~~`output/`：30 個 tracked 檔、約 58 MB 的舊 proof 圖~~ 已刪除（2026-12-13，擁有者回覆「1 4 ok」同意清理；歷史仍保留在 git）；`.gitignore` 改成整個 `output/` 不追蹤（`skills/orbit-idle-window-assets` 的說明仍以它為輸出目錄）。
  - 遠端約 160 個已合併或過時的分支、過時的 draft PR #154：可清理。
  - 2026-11-02 使用者決定：先記錄，之後自行處理（agent 不刪除）。

- [ ] **HW-112** 佐證圖片雲端同步（Supabase Storage）
  - Goal: upload proof photos to Supabase Storage so they persist across devices and app reinstalls.
  - （原始範圍，已由下方的提案取代）Scope: `platform/badge.js` → new `pwa/js/platform/proofStorage.js` adapter; bucket `orbit-proof`, path `{user_id}/{sessionId}.jpg`; RLS: SELECT/INSERT/DELETE scoped to `auth.uid()`; use existing `compressImage()` output; graceful fallback to localStorage-only for guests.
  - Acceptance: logged-in user completes a task, attaches proof, photo survives sign-out and re-login on a different device; guest mode still works with localStorage only; no service_role key in client code.
  - Note: requires Supabase Storage RLS policy and a bucket — propose SQL migration before implementation.
  - 提案（2026-11-11，使用者要求寫提案）：[`docs/hw-112-proof-photo-sync-proposal.md`](docs/hw-112-proof-photo-sync-proposal.md)。建議私有 bucket `proofs`、路徑 `{user_id}/{session_id}.jpg`、四個 policy；拆成 HW-112A（migration 016＋測試）→ HW-112B（擁有者套用）→ HW-112C（client）。等擁有者決定 §9（9 點；Codex 與獨立審查後修訂：下載不用 list、不放 localStorage）。
  - **核准（2026-11-11）**：§9 全部照建議。HW-112A 完成（見 Done）；HW-112B 已於 2026-11-13 套用（見 Done）；HW-112C1（上傳）完成（#254，見 Done）；HW-112C2a（其他裝置顯示）與 HW-112C2b（設定頁、登出）完成（見 Done）；剩下擁有者驗收（HW-112D，Next）。
  - ~~HW-112C 上線後，`pwa/js/statusBarNotice.js`（BUG-118）的「佐證照片只存在這台裝置」要改成只提醒還沒上傳的照片。~~ 已於 HW-112C2b 完成（v1.41.24，見 Done；2026-12-21 發現這行沒劃掉）。
  - HW-112C 的驗收（從 HW-112B 移過來）：以兩個測試帳號經 Storage API 實測——本人可以上傳、讀、刪自己的檔案；不能碰別人的資料夾；上傳超過 200 KB 或不是 JPEG 被拒（大小與類型由 API 在上傳時檢查，資料庫測不到）。下載時不能相信大小與類型（只當 JPEG 顯示在 `<img>`，過大的不處理；移動與複製不會再檢查，016 開頭有說明）。

- [ ] **INFRA-101** 設定 Custom SMTP（Resend）並自訂 email 寄件人名稱與模板
  - 目標：讓 auth email（重設密碼等）以「Orbit」名義寄出，而非「Supabase Auth」；並把 email 內容換成品牌模板
  - 目前限制：Supabase 內建 email 每天只能寄 2 封，Sender name 無法自訂，不適合正式上線
  - 步驟：
    1. 在 resend.com 免費註冊，取得 API key
    2. Supabase → Authentication → Notifications → Email → SMTP Settings → Enable Custom SMTP
       - Host: `smtp.resend.com`、Port: `465`、Username: `resend`、Password: Resend API key
       - Sender email: `onboarding@resend.dev`（有自訂域名後再換）、Sender name: `Orbit`
    3. Authentication → Notifications → Email → Templates，更新 Reset Password / Confirm Signup 模板（英文品牌版內容已備好，ask Claude）
  - 備註：Resend 免費方案 3,000 封/月；之後有域名可換成 `noreply@yourdomain.com`

- [ ] **PS-211D** 跨版本保存 V2 素材快取（以 `manifest.json` 的 `sha256` 為 key）
  - 背景：PS-211 提案 §5 D。activate 時保留素材快取、依目前 manifest 清理，讓沒改的素材在改版後不必重新下載。
  - 暫緩（使用者 2026-10-20 同意）：素材仍在調整；且要先驗證 GitHub Pages 的 ETag 是否隨部署改變（`curl -I` 比較兩次部署中同一個沒改過的素材）。ETag 不變時，PS-211A 之後的效益很小。
  - 改 service worker 與部署語意，實作前需提案與核准。

- [ ] **PS-227** Generate controlled idle furniture variants from approved references
  - Goal: replace one-view-only expanded props with true `front / left-wall-flush / right-wall-flush` variants that preserve material identity.
  - Scope: legacy Idle Growth Window only; pause further volume work while the fixed-camera Personal Space V2 vertical slice is validated.
  - Acceptance: resume only if a validated runtime interaction still needs multiple authored perspectives; preserve all completed variant assets and provenance in the meantime.

- [ ] **PRO-014** SUB-14／Pro entitlement 工作串
  - 目標：先建立可信任的 server-owned Pro entitlement，再交付排行榜與 Personal Space 的 Pro 呈現
  - 拆分：PR #132 只完成 `PRO-014A`；`PRO-014B`～`PRO-014F` 各自以後續 PR 處理，避免 schema foundation、client cutover、環境套用與呈現功能混在同一審查範圍
  - **執行順序（PR #146／#148／#149 覆驗定案，勿自行推導）** —— schema-first，資料庫先於 client：
    1. `PRO-014A` 提交 migration 011（**完成**）
    2. `PRO-014B` server-derived UI projection（**完成**）
    3. `PRO-014C` 在分支實作 trial RPC 與 gate 路徑 —— **實作完成即為 Done，但該 PR 不得合併**
    4. `PRO-014D` 以 `PRO-014C` 的分支 ＋ 011 在 preview 專案驗證
    5. `PRO-014I` 在 production 套用並驗證 011
    6. `PRO-014J` 才合併並部署 `PRO-014C` 的 client
    7. `PRO-014L` 讓 SUB-16 連勝解鎖改由 server 授權（否則 cutover 會讓它靜默失效）
    8. `PRO-014P` 換日處理只依權威的 entitlement 結果執行（否則 projection 過期的付費使用者會失去保護卡與 offer）— **完成**（#221，v1.41.5）
    9. `PRO-014RA` 在 production 套用 014，讓終身付費不被試用日期限制（**完成**，2026-11-01）
    10. `PRO-014H` 另案核准後執行 cutover（旗標切到 `server`）（**完成**，2026-11-11，v1.41.15；真機驗證 `PRO-014HA`、相容層移除 `PRO-014HB`）
  - **為什麼 C 的實作與部署要拆開**：`.github/workflows/deploy.yml` 在每次 push `main` 後自動部署 `pwa/`，所以**合併 = 部署**。`PRO-014C` 的 client 會呼叫 `start_trial()`，若在 `PRO-014I` 之前合併，該 function 在 production 還不存在，trial 會整段失效。舊版寫「I 必須在 C 部署之前或同時完成」既與順序衝突，「同時」也無法保證原子性 —— 因此把合併本身變成一個有前置的具名任務（`PRO-014J`），而不是塞在 C 裡的但書。
  - `PRO-014E` → `PRO-014F` 為呈現層，接在 `PRO-014D` 之後。`PRO-014G` 為可選 hardening，不在主線上。`PRO-014H` 的實機驗證使用 `PRO-014Q` Q6 建立的測試帳號（[`docs/pro-test-accounts.md`](docs/pro-test-accounts.md)）；`PRO-014M` 的開發者面板模擬已由 Q6 移除。
  - 狀態：此項只作為追蹤母項，不直接進入實作；各子任務需各自遵守 `Next → In Progress → Done`
  - 既有 PR：[#132](https://github.com/yoyoCadence/Orbit/pull/132)（Ready for review；開始後續任務前應確認最新 head）

- [ ] **PRO-014S**（可選）`my_pro_status()` 明確回傳是否付費（提案改名為 `paid_active`，與 012 一致），移除付費／試用的推斷
  - 來源：PRO-014N 以 PRO-014R 的方案 A 結案時，把原本「不需推斷」的條件改列在這裡（2026-11-01）。
  - 範圍：RPC 新增回傳欄位（改回傳型別需 `DROP FUNCTION` 再建立並重新 `REVOKE`／`GRANT`，可包在同一個 transaction）；client 改讀新欄位，server 尚未提供時退回推斷；部署順序先 migration 後 client。
  - 屬 RPC 契約變更，依 AGENTS.md §3 需先核准。014 之後推斷已精確，沒有正確性上的急迫性。
  - 提案（2026-11-11，使用者要求寫提案）：[`docs/pro-014s-explicit-paid-active-proposal.md`](docs/pro-014s-explicit-paid-active-proposal.md)。欄位名稱 `paid_active`（與 012 一致）；授權的到期時間也不再依賴 014 的規則（終身付費不受試用日期限制）；建議等下一次改 `my_pro_status()` 時（PRO-014G、接上付款或 PRO-017）一起做；新版 client 沒有 `paid_active` 時照舊推斷。等擁有者決定 §7。
  - **決定（2026-11-11）**：照建議，等下一次改 `my_pro_status()` 時一起做；送的 Pro（SUB-16、PRO-017）也算付費。

- [ ] **PRO-014G**（可選）為 entitlement projection 加上 server 簽章的 anti-tamper hardening
  - **狀態：可選，非任何任務的前置。** PR #146 覆驗定案採「UI entitlement projection ＋ server-side enforcement」，signed receipt 不再是 `PRO-014B` 的必要條件。
  - 何時才做：只有在產品明確需要提高「離線 UI 防竄改」的門檻時才啟動。判斷依據是產品需求，不是安全需求 —— 真正的安全控制在 server 端（見 `PRO-014F`）。
  - 為什麼不預設做：簽章擋得掉「手寫一段合法的 localStorage JSON」，但擋不掉裝置擁有者直接改 `isProUser()`。它會引入 RPC contract 變更、簽章私鑰保管、公鑰佈署與輪替等高風險複雜度，若所有呼叫點都只是 UI 顯示／隱藏，投入與所得不成比例。
  - 範圍（若啟動）：`my_pro_status()` 增加 detached JWS receipt 欄位、資料庫端簽章金鑰、公鑰 vendored 進 repo、client 以 Web Crypto 驗章、已驗證結果只存記憶體
  - 完成條件（若啟動）：格式合法但未簽章的偽造 projection 被拒（回歸測試）；receipt `exp` 過期 fail closed；公鑰載入失敗 fail closed；離線首次啟動仍需驗章
  - **前置：屬 RPC／schema 變更，依 AGENTS.md §3 需先取得核准**；若啟動，建議與 `PRO-014D` 合併規劃
  - 提案文件：[`docs/pro-014-entitlement-integrity.md`](docs/pro-014-entitlement-integrity.md)
  - 2026-11-11 重新評估（使用者要求寫提案）：同文件 §7。cutover 後所有 Pro 功能仍只在 client、不花 server 資源，建議維持「可選、現在不做」；會花 server 資源的 Pro 功能由 server 檢查。等擁有者決定。
  - 依賴：`PRO-014B`
  - **決定（2026-11-11）**：維持「可選、現在不做」。

- [ ] **PRO-014E** 另案建立 `display_name` 與排行榜安全 read model
  - INFRA-110（2026-11-03）：`leaderboard_view` 已收回 anon 與 PUBLIC 的權限（015）。若以 `DROP VIEW` 重建 view，Supabase 的預設權限會再給 anon 全部權限，重建後要再執行 015 的 REVOKE／GRANT（`CREATE OR REPLACE VIEW` 則保留權限）。
  - 目標：在 entitlement foundation 穩定後，以新 PR 提出 `display_name` 寫入規則及排行榜可公開欄位，不沿用 PR #132 的混合範圍
  - 範圍：欄位／constraint、owner-scoped update、leaderboard view 或 RPC、明確 `REVOKE`／`GRANT`、資料逃逸測試與 migration 文件
  - 安全閘門：此項是另一個 schema proposal；實作與套用前需個別核准
  - 依賴：`PRO-014D`
  - 提案（2026-11-11，使用者要求寫提案）：[`docs/pro-014e-leaderboard-read-model-proposal.md`](docs/pro-014e-leaderboard-read-model-proposal.md)。主要問題：排行榜顯示的 `name` 預設是 email 的 @ 前段。建議 `profiles.display_name`（開啟排行榜時自己設定）＋ RPC `get_leaderboard()`（固定欄位、`is_me` 取代 `user_id`、server 判定的 `is_pro`）；公開名稱與排行榜開關改為單獨的寫入（不隨整份 profile 同步）；拆成 E1（migration＋測試）→ EA（擁有者套用）→ E2（client）→ E3（移除舊 view）。等擁有者決定 §9（12 點）。
  - **核准（2026-11-11）**：§9 照建議，但第 2 點改為 B（既有公開使用者的 `name` 複製成 `display_name`，繼續公開）。
  - E1 完成（2026-11-12，#247，見 Done 的 PRO-014E1）；EA 已於 2026-11-13 套用（見 Done）；E2 完成（2026-11-13，#250，v1.41.18，見 Done 的 PRO-014E2）。
  - **E3**：migration 022（移除 `leaderboard_view`）與測試寫好（2026-12-13，見 Done 的 PRO-014E3）；production 套用是 PRO-014E3A（擁有者，Next，另行核准）。套用之前，還沒更新的舊版 client 仍讀這個 view（`name` 已是公開名稱或「匿名」）；舊版 client 的 profile 同步仍會上傳 `is_public`，E3 不改這件事。
  - E2 要注意（E1 決定的規則；E2 已照做）：
    - client 以和 `profiles_display_name_check` 完全相同的規則先檢查：1–20 字（以 code point 計，JS 用 `[...name].length`）；任何位置都不能有 018 列出的字元（控制字元、半形空白以外的空白類、零寬與方向控制、ZWJ 與 ZWNJ、Hangul／Braille 的空白字元、U+1D159、U+1D173–U+1D17A、U+1BCA0–U+1BCA3、U+13430–U+1343F、U+16FE4、U+E0080–U+E00FF、U+E01F0–U+E0FFF、BOM、軟連字號）；開頭不能是空白、variation selector 或 tag；結尾不能是空白（後面只接 variation selector／tag 也不行）。以 ZWJ 組成的 emoji（例如家庭、職業的 emoji）會被擋下，單一 emoji、加 variation selector 的 emoji 與英格蘭旗可以；ZWNJ（U+200C）被擋，波斯文與部分印度文字的名稱會受影響（目前使用者用不到）。名稱可能很寬或堆疊組合符號，排行榜的 CSS 要截斷。
    - 排行榜改用 `supabase.rpc('get_leaderboard')`，欄位：`display_name, avatar_path, total_xp, week_xp, streak_days, mode, joined_on, is_me, is_pro`；`joined_on` 與本週 XP 都以 UTC 計算。
    - 公開名稱與 `is_public` 從 `PROFILE_FIELDS` 的上傳拿掉，改成設定頁單獨、等待結果的寫入（提案 §5）。
    - 頭像：BUG-119（017）之後，別人只讀得到公開使用者 `avatar_url` 指向的那一個檔案；`get_leaderboard()` 的 `avatar_path` 只在它是本人資料夾裡的路徑時才有值，其他（舊資料的網址、任意網址、data: URL、別人的路徑）是 NULL，client 顯示預設頭像，不去載入別人指定的網址。

- [x] **PRO-014F** 交付 SUB-14 排行榜 glow 與 Personal Space Pro 呈現
  - 進度：排行榜的光環與標記為 PRO-014F1（完成，見 Done）；Personal Space 的部分為 PRO-014F2 F2A（完成，#260，見 Done）。擁有者 2026-11-19 決定不做 F2B（Pro 專屬的世界變化），PRO-014F 沒有剩下的工作。
  - 目標：只使用安全 read model 與 entitlement snapshot 呈現 Pro 身分，不讓視覺功能回寫 entitlement
  - 範圍：排行榜、Personal Space projection、HTML escaping、reduced motion、responsive 與視覺／E2E regression tests
  - 完成條件：Pro／非 Pro／匿名狀態顯示正確，動態文字安全，reduced motion 下無必要動畫，且不改動 auth／entitlement schema
  - **完成條件（server-side enforcement，PR #146 覆驗新增）**：任何有實際價值的 Pro 資料、API 或操作，都必須由 server 自行驗證 `is_pro_active`（RLS policy 或 RPC 內部判斷），**不得**相信 `storage.isProUser()` 或任何由 client 傳入的 Pro 狀態。交付時需逐項列出本次新增的 Pro 入口分別由哪一層強制授權；純顯示／隱藏可只靠 client projection，取得資料或觸發運算則不可。
  - 依賴：`PRO-014E`

- [ ] **PRO-017** 邀請制解鎖 Pro
  - 目標：完成 roadmap 既有 SUB-17
  - 對應 roadmap：中期
  - 提案（2026-11-11，使用者要求寫提案）：[`docs/pro-017-invite-unlock-proposal.md`](docs/pro-017-invite-unlock-proposal.md)。原構想的「雙方各得 15 天試用」與現況不合（新帳號本來就有 15 天試用、試用每帳號一次），「完成 onboarding」容易造假。建議：3 位被邀請者各有 7 個有效日（只算帳號建立之後的日期）後邀請者得 30 天 Pro（server 依 sessions 判定、一生一次）；被邀請者第一版不給額外獎勵（延長試用要改 `is_pro_active()`／`my_pro_status()`，與 PRO-014S 一起做）；拆成 R1→RA→R2。等擁有者決定 §9（9 點）。
  - **核准（2026-11-11）**：§9 全部照建議。RA 時擁有者在 Supabase Auth 開啟「確認 email」。
  - R1 完成（2026-11-12，#248，見 Done 的 PRO-017R1）；RA 的 019 已於 2026-11-13 套用（見 Done），「確認 email」等擁有者（Next 的 PRO-017RA-Auth）；之後 R2（client）。
  - R2 要注意（R1 決定的介面）：
    - `get_my_referral_code()` 回傳 8 碼（`A-H J-N P-Z 2-9`，沒有 0／O、1／I）；`redeem_referral(p_code)` 先做 NFKC 正規化（全形字母、數字與空白變半形），再去掉前後的空白、tab、換行，不分大小寫；回傳 `redeemed`／`invalid_code`／`own_code`／`already_redeemed`／`too_late`（已經綁定或帳號太舊的人先回答，不查碼）：`redeemed` 與明確被拒的四種都清掉本機的邀請碼，網路錯誤才保留。
    - `claim_referral_reward()` 回傳 `status`（`granted`／`already_granted`／`active_entitlement`／`not_eligible`）、`achieved_count`、`required_count`（3）與 entitlement 的欄位（同 `grant_streak_unlock()`，含 `paid_active`）；發放後照 SUB-16 重新取得 projection。
    - 帳號建立超過 7 天就不能綁定（以 `auth.users.created_at` 判斷）；設定頁的手動輸入只在這 7 天內顯示。被邀請者的帳號要存在滿 7 天（168 小時）、而且有 7 個有效日才算達成，所以邀請者最快在被邀請者註冊 7 天後才看到人數增加。

- [ ] **AI-015** AI 晨間報告
  - 目標：完成 roadmap 既有 SUB-15
  - 對應 roadmap：長期（v2.x）
  - 提案（2026-11-11，使用者要求寫提案）：[`docs/ai-015-morning-report-proposal.md`](docs/ai-015-morning-report-proposal.md)。建議改由 Supabase Edge Function 呼叫 Claude API（key 只在 server、server 檢查 Pro 與一天一次、資料由 server 讀取），以使用者身分呼叫 `my_pro_status()` 檢查 Pro、先佔一天的名額再呼叫 Claude，預設只送統計不送任務名稱；模型與費用由擁有者決定。等擁有者決定 §9（8 點）。
  - **決定（2026-11-11）**：排在其他項目之後。**擋住：沒有 API key。** 使用者目前沒有 Anthropic API 方案。
    - 訂閱額度不能用：Claude Pro／Max 與 ChatGPT Plus 是給本人在官方 app 使用的，不提供給其他 app 的 server 呼叫。Anthropic 明文禁止第三方產品使用 Claude.ai 登入或訂閱額度（Agent SDK 文件），違反可能被停權；ChatGPT 的訂閱也不含 API，OpenAI API 另外按用量計費。
    - OAuth：Anthropic 與 OpenAI 都沒有讓其他 app 以使用者的訂閱呼叫模型的 OAuth。
    - 可行的路：擁有者開 API 帳號、預付小額（例如 $5）並設定每月上限；`claude-haiku-5-5` 每人每月約 $0.03。或維持現在的規則版建議，不做 AI。等擁有者決定。


---

## Next

> 2026-12-04 擁有者（`gallant-wozniak` 工作階段，在 agent 列出 BUG-155（auth 流程）與 BUG-128（schema）待核准之後）：「請持續完成任務 開PR並merge 持續循環 不用停下來問我」→ agent 視為兩項都依建議做的核准，照常以 CI、Codex、獨立 review 把關，並在 PR 說明風險。production 的寫入（套用 migration）agent 做不到，仍由擁有者執行（見 BUG-128A）。範圍照舊：`gallant-wozniak` 做同步（BUG-128），BUG-155 是 `zen-edison` 處理過的 BUG-200 的延續，留給它；它沒有接手時再做（12-05 由 `gallant-wozniak` 做完，見 Done）。

> 2026-12-03 擁有者：「好 繼續」「可以修 BUG-120」「BUG-200」→ 核准 BUG-120（auth UI）與 BUG-200（auth 流程）的建議，由 `zen-edison` 工作階段處理（擁有者在這個工作階段核准）。

> 2026-11-28 擁有者：「好 可以」（回覆 #302 之後的兩個問題）→ (1) 兩個同時跑這份清單的工作階段分開範圍：`claude/gallant-wozniak-*` 做同步、導覽與 e2e，`claude/zen-edison-*` 做單元測試覆蓋率；(2) 核准 BUG-141 的建議 (A)（auth 流程）。編號（agent 的安排，不是擁有者的指示）：`gallant-wozniak` 之後的新項目從 BUG-200、TEST-200 起取（#313 起；之前的照舊），`zen-edison` 照原本往上取，兩邊不再撞號。

> 2026-11-26 擁有者：「好啊 繼續做」「不用停 能做就一直做吧」→ 先做 PS-260F（#275 留下的兩個 P3，#276），之後 Next 只剩需要擁有者的項目，agent 依 2026-11-18 的做法列出新的完善項目：TEST-004～TEST-012（補單元測試，完成，見 Done）；BUG-121～127（review 找到的問題，完成）；BUG-129～132（#287 review 找到的設定頁問題，完成）；BUG-133（同時跑兩次同步，完成）；BUG-134（首頁重畫時累積監聽，完成）；BUG-135（拖曳後吃掉下一次點擊，完成）；BUG-136～137（拖曳的邊界情況，完成）；BUG-138～139（個人頁，完成）；TEST-013＋BUG-140（`app.js`；登出時收起同步橫幅，完成）；BUG-142～143（#296 記下的兩個同步狀態問題，完成）；TEST-014＋BUG-144～145（導覽、DOM 動作、auth 包裝與 utils 的測試；導覽跳過、完成紀錄的有效日，完成）；BUG-146（週回顧、個人頁與首頁的日期改用有效日，完成）；TEST-015（到期就會失敗的測試，完成）；TEST-016（依執行順序才會通過的測試，完成）；TEST-017（#301 的後續，完成）；TEST-020＋BUG-153（專注計時的桌面模式：測試與 4 個修正，完成）；TEST-021（#304 的後續測試，完成）；TEST-022（佐證照片雲端同步的出錯路徑，完成）；TEST-023（#306 的測試整理，完成）；TEST-024（#307 的兩個 P3，完成）；TEST-025（雲端佐證照片的快取打不開時，完成）；BUG-154（快取打不開一次後，登出沒有刪掉雲端照片，完成）；TEST-026（#310 留下的連線競態測試，完成）；TEST-018＋BUG-150～152（導覽在手機上看不到目標、教學任務的紀錄上傳不了、刪掉的任務的紀錄，完成）；TEST-019（e2e 的時序競速，完成）；TEST-027（#312 的 CI：測試留下的計時器在檔案結束後才觸發，完成）；TEST-028（其餘留下的計時器，完成）；TEST-029（打亂順序時才留下的兩個計時器，完成）；TEST-030（完成任務的規則：每天 3 次、B 級上限、能量、時間倍率、撤銷，完成）；TEST-031（#322 review 的 P3：連續天數加成、完整的紀錄欄位，完成）；TEST-032（頁首的動態呼吸稱號與能量條、V2 獎勵帳本的邊界，完成）；TEST-033（匯出 CSV 與成長報告的內容，完成）；TEST-034（#325 review 的 P3：報告明細表的跳脫等，完成）；BUG-120（註冊後自動登入失敗時沒有說明，2026-12-03 核准，完成）；BUG-141（帳號載入失敗後改用訪客，仍以帳號同步，2026-11-28 核准，完成）；BUG-200（快取開機時 token 更新，帳號的同步狀態出現在訪客畫面，2026-12-03 核准，完成）；BUG-201～202（#313 review 的 P3：失敗時收起的日報、被打斷的登入表單，完成）；BUG-203（換日計時器把日報掛在登入畫面上，完成）；BUG-204（#316 re-review 的 P3：前一天留下的晨間視窗被收起時記錯日期，完成）；TEST-200＋BUG-205（新手導覽的 e2e；它找到的佐證視窗擋住導覽、跳過後留下的卡片、計畫留著練習任務、同一天重新開始時自己跳過，完成）；TEST-201（帳號離線再連線的同步 e2e，完成）；TEST-035（個人空間 V2 頁、首頁的 Orbit Window 與週圖長條高度，完成）；TEST-036（V2 獎勵的 session 轉換與對帳，完成）；TEST-037（V2 的畫面快照，完成）；BUG-155（#328 review 的 P3：存著的帳號 session 落在訪客資料上，結果依 token 新舊不同，2026-12-04 核准，`gallant-wozniak` 完成）；TEST-039＋BUG-156（雲端佐證照片其餘的路徑；登出前的成就照片下載拿走下一頁的通知，完成）；TEST-040（個人空間 V2 controller 其餘的路徑，完成）；TEST-041（Session 刪除紀錄與 V2 專案進度其餘的路徑，完成）；TEST-042（Orbit Window 其餘的路徑，完成）；TEST-043（V2 Pixi 場景其餘的路徑，完成）；BUG-157＋TEST-044（載入期間失去繪圖環境時互動場景一直空白；#346 review 的 P3，完成）；BUG-158～159＋TEST-045（載入期間繪圖環境遺失又恢復、載入失敗後恢復；Pro 換日與個人空間存檔其餘的路徑，完成）；BUG-160～161＋TEST-046（倒數在確認視窗開著時結束會記錄兩次；恢復重畫期間掛載失敗；專注計時其餘的路徑；#357 review 的 P3，完成）；BUG-162＋TEST-047（用鍵盤開出第二個確認視窗；首頁卡片的內容與任務細節；#358 review 的 P3，完成）；BUG-163＋TEST-048（上一段專注留下的確認視窗；回顧頁與個人空間 V2 頁其餘的路徑；#359 review 的 P3，完成）；BUG-164（暫停中結束的專注，讓下一段的暫停反過來、多開計時器；#364 review 的 P3，完成）；BUG-165（留著的 Pro 時長選擇重新開始正在進行的專注，完成）；BUG-166～167＋TEST-049（頁面載入失敗後按鈕沒有反應；清理程式切換頁面時兩頁都畫；頁面切換其餘的路徑，完成）；#367 review 的 P3＋TEST-050（載入失敗的同時按的另一頁被蓋掉；本機佐證照片其餘的路徑，完成）；TEST-051＋#368 review 的 P3（資料儲存與同步其餘的路徑，完成）；TEST-052＋#375 review 的 P3（個人頁其餘的路徑、同步測試補強，完成）；TEST-053＋#376 review 的 P3（佐證照片本機管理與雲端清理其餘的路徑，完成）。

> 2026-11-18 擁有者要求：「列出幾個你覺得需要完善的事 持續完善」，每完成一段就開 PR 並合併，不必特別詢問（必要時才問）。agent 列出的完善清單如下，依序做；需要核准的另外標明。

- [ ] **BUG-128A**（擁有者）在 production 套用 `pwa/db/020_task_s_since.sql`（BUG-128，2026-12-04）
  - 只新增 `tasks.s_since`（date，可為 NULL），可重複執行。先乾跑：把 `tests/database/dry-run.sh tests/database/bug128.test.sql` 印出的 SQL 整段貼到 SQL Editor 執行（＝`begin; set local lock_timeout = '5s';` ＋ 020 ＋ 該測試第 0 節到最後一行 `rollback;` 之前 ＋ `rollback;`；CI 每次都在只套用 020 之前的 migration 的資料庫上跑這段，確認成功、不留下變更，TEST-205），成功的樣子是沒有錯誤。通過後正式套用時也先 `set lock_timeout = '5s'`（`ALTER TABLE` 要等排在前面的長查詢，等待期間會擋住任務的讀寫；逾時就失敗，稍後再試）。
    - **套用檔（DOC-205）**：`tests/database/production/020-1-dry-run.sql`、`020-2-apply.sql`、`020-3-check.sql`，步驟與給有 Supabase MCP 的 agent 的指示見該資料夾的 `README.md`。上面的乾跑寫法仍然成立，這三份就是照它產生的。
  - 套用前 client（1.42.29 起）照樣同步任務（寫入被拒時不帶 `s_since` 重送），只是那一天只記在本機；套用後各裝置的 S 級上限才一致。

- [ ] **BUG-207A**（擁有者）在 production 套用 `pwa/db/021_xp_events.sql`（BUG-207S，2026-12-09）
  - 只新增 `xp_events` 與 `apply_xp_events()`，不改既有欄位與權限，可重複執行。先乾跑：把 `tests/database/dry-run.sh tests/database/bug207.test.sql` 印出的 SQL 整段貼到 SQL Editor 執行（＝`begin; set local lock_timeout = '5s';` ＋ 021 ＋ 該測試第 0 節到最後一行 `rollback;` 之前 ＋ `rollback;`；CI 每次都在只套用 021 之前的 migration 的資料庫上跑這段，確認成功、不留下變更，TEST-205），成功的樣子是沒有錯誤。通過後正式套用時也先 `set lock_timeout = '5s'`（外鍵建立時短暫鎖住 `profiles` 的寫入；逾時就失敗，稍後再試）。
    - **套用檔（DOC-205）**：`tests/database/production/021-1-dry-run.sql`、`021-2-apply.sql`、`021-3-check.sql`，步驟與給有 Supabase MCP 的 agent 的指示見該資料夾的 `README.md`。上面的乾跑寫法仍然成立，這三份就是照它產生的。
  - 套用前後 client 都照常同步；BUG-207C 上線且 021 已套用後，兩台裝置各自的 XP 才不再互相覆寫。回滾：`tests/database/bug207.rollback.sql`（需另行核准）。

- [ ] **PRO-014E3A**（擁有者）在 production 套用 `pwa/db/022_drop_leaderboard_view.sql`（PRO-014E3，2026-12-13；另行核准）
  - 只移除 `leaderboard_view`（`DROP VIEW IF EXISTS`，不加 CASCADE），可重複執行；與 020、021 沒有依賴，誰先套都可以。先乾跑：把 `tests/database/dry-run.sh tests/database/pro014e3.test.sql` 印出的 SQL 整段貼到 SQL Editor 執行（＝`begin; set local lock_timeout = '5s';` ＋ 022 ＋ 該測試第 0 節到最後一行 `rollback;` 之前 ＋ `rollback;`；CI 每次都在只套用 022 之前的 migration 的資料庫上跑這段，確認成功、不留下變更，TEST-205），成功的樣子是沒有錯誤。通過後正式套用時也先 `set local lock_timeout = '5s'`（DROP VIEW 只鎖 view 本身，本機看過不鎖 profiles 與 sessions）。
  - 套用後檢查：`select to_regclass('public.leaderboard_view');` 是 NULL；用 app 打開排行榜照常顯示。v1.41.18 之前的舊版 app 在更新前會顯示「無法載入排行榜」。
  - 套用後不要再執行 005、010、015、018（會重建 view，並拿到 anon 也能讀的預設權限）；真的執行了，再套一次 022。回滾：`tests/database/pro014e3.rollback.sql`（重建 018 的 view 與 015 的權限，需另行核准）。

- [ ] **BUG-262A**（擁有者）在 production 套用 `pwa/db/023_energy_morning_state.sql`（BUG-262S，2026-12-19）
  - 只在 `energy` 新增兩個可為 NULL、沒有預設值的欄位（`morning_state` 有 CHECK），不加 trigger、不改 policy 與權限，可重複執行；與 020～022 沒有依賴，誰先套都可以。先乾跑：把 `tests/database/dry-run.sh tests/database/bug262.test.sql` 印出的 SQL 整段貼到 SQL Editor 執行（＝`begin; set local lock_timeout = '5s';` ＋ 023 ＋ 該測試第 0 節到最後一行 `rollback;` 之前 ＋ `rollback;`；CI 每次都在只套用 023 之前的 migration 的資料庫上跑這段，確認成功、不留下變更，TEST-205），成功的樣子是沒有錯誤。通過後正式套用時也先 `set lock_timeout = '5s'`（`ALTER TABLE` 要等排在前面的查詢，等待期間擋住精力的讀寫；逾時就失敗，稍後再試）。
    - **套用檔（DOC-205）**：`tests/database/production/023-1-dry-run.sql`、`023-2-apply.sql`、`023-3-check.sql`，步驟與給有 Supabase MCP 的 agent 的指示見該資料夾的 `README.md`。上面的乾跑寫法仍然成立，這三份就是照它產生的。
  - 套用後檢查：`select column_name from information_schema.columns where table_schema = 'public' and table_name = 'energy' and column_name like 'morning_state%';` 有兩列。回滾：`tests/database/bug262.rollback.sql`（需另行核准；client 會回到 PGRST204 的退路）。
  - 不套用的話：BUG-262C（已實作在 #425，見 In Progress）不合併、BUG-262R 不做，提案第 2 節的 1～4 留著（窄、只影響顯示）。現在已停止為這一類補推斷（BUG-263，提案第 7 節第 11 點）。

- [ ] **HW-112D** 佐證照片：擁有者驗收與後續評估（HW-112C1／C2a／C2b 已完成，見 Done）
  - 留下的 P3（#257 審查，不急）：(1) ~~永遠上傳不了的照片會讓「檢查同步」一直說還有照片沒上傳~~ 已於 #261 完成（v1.41.26，擁有者 2026-11-19 同意，見 Done 的 HW-112D (a)）；(2) ~~`storage.saveSessions()` 不檢查擁有者~~ 已於 #262 完成（v1.41.27，見 Done 的 HW-112D (b)）。
  - **需要擁有者決定**（#257 Codex P2）：「刪除所有佐證照片」只刪這台裝置與雲端；其他裝置已下載的副本（IndexedDB）留到那台裝置登出或「清除這台裝置的佐證照片」，確認文字已照實說明。要讓其他裝置也自動清掉，需要 (a) profile 加一個「照片全部刪除時間」欄位（schema 變更，需核准），其他裝置同步時比對並清掉較早的下載副本；或 (b) 每台裝置每次同步列出這個帳號的雲端資料夾（每 100 張一個請求）並清掉雲端已沒有的副本。agent 建議 (a)，但目前不做，等擁有者決定。
    - 2026-12-20：依 2026-12-09 的做法（核准項目先做建議的做法）改由 **HW-112E** 處理；提案重新比較後改建議 (c)：不改 schema，偵測到雲端少了舊照片時才比對（見 HW-112E）。**已於 v1.42.97 完成**（見 Done 的 HW-112E）。
  - ~~評估（#254 第四輪留下的）：清掉沒有對應紀錄的雲端檔案~~ 已於 #263 完成（v1.41.28，擁有者 2026-11-19 同意，見 Done 的 HW-112D (c)）。
  - ~~待辦（#262 第二輪審查 P3 #2）：訪客設定畫面與另一個分頁~~ 已於 #264 完成（v1.41.29，見 Done 的 HW-112D 後續）。
  - 驗收需要擁有者：以兩個測試帳號經 Storage API 實測本人可上傳、讀、刪自己的檔案、不能碰別人的資料夾、超過 200 KB 或不是 JPEG 被拒（agent 沒有測試帳號的密碼）。
- [ ] **PRO-017RA-Auth**（擁有者）先完成 INFRA-101（Custom SMTP），再在 Supabase 開啟「確認 email」，並確認匿名登入維持關閉
  - 019 已於 2026-11-13 套用（見 Done 的 PRO-017RA）；這一步只能由擁有者在 Supabase Dashboard 做（agent 的工具改不到 Auth 設定）。
  - Authentication 設定裡（Email provider）開啟 Confirm email（畫面名稱以當時的 Dashboard 為準）。會影響**所有新使用者**的 email 註冊（要先收信確認才能登入）；開啟前確認註冊頁的提示與 email 範本（INFRA-101 的寄件人設定也相關）。Google 登入不受影響。
  - 同時確認「Allow anonymous sign-ins」維持關閉：匿名使用者也是 authenticated、有 `auth.users` 列、不需要確認 email，三個邀請 RPC 不會把他們分開（app 的訪客模式只在本機，不用匿名登入）。
  - **順序：INFRA-101 → 確認 email → R2。** Supabase 內建的 email 每天只能寄 2 封（INFRA-101），在設定 Custom SMTP 之前開啟「確認 email」，大部分新的 email 註冊會收不到確認信而無法登入。
  - 時機：提案核准的是「RA 時」開啟；019 已上線而「確認 email」還沒開，這段期間三個 RPC 已經可以從 API 呼叫（app 還沒有介面，R2 才會用），開啟之前建立的帳號也不需要確認。實際影響小（要湊到獎勵仍要 3 個存在滿 7 天、各有 7 個有效日的帳號），但應在 R2 上線之前完成；R2 上線前 agent 會再提醒。

- [ ] **PRO-014HA**（擁有者，只剩真機畫面）真機驗證 PRO-014H 的 cutover
  - 2026-11-11 擁有者要求 agent 以 Supabase MCP 直接測試。agent 以只讀查詢（DO 區塊最後 `RAISE EXCEPTION`，整段回滾、沒有寫入）逐一以 5 個測試帳號與擁有者主帳號的身分（`request.jwt.claims` 加 `SET LOCAL ROLE authenticated`）呼叫 `my_pro_status()`：
    - `+orbit-free` 非 Pro（試用 55 天前結束）、`+orbit-trial` Pro（試用剩 3.8 天）、`+orbit-paid` Pro（付費剩 19.8 天）、`+orbit-lifetime` 與主帳號為終身 Pro、`+orbit-expired` 非 Pro（11 天前到期）：與 `docs/pro-test-accounts.md` 的表一致，不需要先跑重設 SQL。
    - 權限：`anon` 不能執行 `my_pro_status()`、`authenticated` 可以；`authenticated` 不能執行 `is_pro_active()`。
    - v1.41.15 已部署（GitHub Actions 的 Deploy 成功；這個雲端環境連不到 github.io，沒有直接讀網站）。
  - client 端（依 server 結果顯示 Pro、離線 24 小時、回到前景重新確認）由單元與 e2e 測試涵蓋；agent 沒有測試帳號的密碼，不能在 app 裡登入。
  - 剩下（擁有者，順手即可）：用主帳號打開 app，設定頁顯示終身 Pro、隨機主題與成長報告 PDF 可用。要測其他帳號時先跑重設 SQL（試用帳號約 4 天後到期）。
  - 有問題：依 `docs/pro-014h-cutover.md` §4 回退，並回報帳號與現象。

> 2026-10-17 排程：Next 為空且 PS-243 只剩 human-device gate，依 Backlog 中不涉及 auth／schema／部署的低風險項目排入 Next；高風險項目仍待個別核准。

> 2026-10-17 核准：使用者明確核准 `BUG-110`（auth flow 表單 UI）、`PRO-014O`（entitlement 啟動流程）、`BUG-109`（只撰寫 migration 與測試，production 套用由使用者執行），並排定 `HW-110`、`HW-106`、`HW-107`。

> 2026-10-18 排程：Next 只剩需專案擁有者執行的 BUG-109A。PS-246 的第一步是提案（只寫文件、不改程式碼），從 Backlog 移入 Next；核准前不實作。

> 2026-10-22 排程：PS-250 完成後，Backlog 中不需核准就能開始的只剩 PS-249 的提案（只寫文件、不改程式碼）。PS-249 從 Backlog 移入 Next，再移入 In Progress；核准前不實作。

> 2026-10-18 排程：Next 只剩需專案擁有者執行的 BUG-109A。AI-203 是 Mode A（只產出規格），從 Backlog 移入 Next；核准前不建立 AI-203B、不改程式碼。

> 2026-10-18 排程：Next 只剩需專案擁有者執行的 BUG-109A。PRO-014Q 屬 entitlement 路徑，第一步是變更說明（只寫文件、不改程式碼），從 Backlog 移入 Next；核准前不實作。

> 2026-10-18 核准（使用者以 AskUserQuestion 回覆）：
> - PS-246：採用全部建議（方案 A、Edit Mode 保留入口並顯示說明 A1、不建立 PS-246B、規格文字改為 S1）。
> - AI-203：採用全部建議（目標來源 A、G1、M1、F4、D2，台詞「你選擇的目標還在這裡，準備好時再開始。」），建立 AI-203B 與兩個後續任務（AI-204、HW-113）。
> - PRO-014Q：S0＋Q6。
> - 下一步：依序實作核准的項目，每項一個 PR，從風險最小的 PS-246 開始。

> 2026-10-19 排程：Next 只剩需專案擁有者執行的 BUG-109A，PRO-014Q Q6 等測試帳號。HW-113 不涉及 auth／schema／部署，從 Backlog 移入 Next，並開始實作。

> 2026-10-19 排程：Next 只剩需專案擁有者執行的 BUG-109A，PRO-014Q Q6 等測試帳號。AI-204 的文字需使用者選定，第一步是提案（只寫文件、不改程式碼），從 Backlog 移入 Next。

> 2026-10-19 排程：Next 只剩需專案擁有者執行的 BUG-109A、等測試帳號的 PRO-014Q Q6、等使用者選定文字的 AI-204。建立 PS-247（PS-244 起既有、記錄在 PS-245 的椅子深度誤差；交接紀錄列為可直接做），不涉及 auth／schema／部署，直接排入並開始實作。

> 2026-10-19 核准（使用者以 AskUserQuestion 回覆）：AI-204 採 W-A（首頁小卡版文字）＋L2（COMPANION 小卡最多兩行），夥伴名稱一併統一為「Orbit 夥伴」；核准 CI 在 e2e 失敗時上傳 Playwright 的 `test-results/`（建立 INFRA-102）。

> 2026-10-19 排程：AI-204B 完成後，Next 只剩需專案擁有者執行的 BUG-109A、等測試帳號的 PRO-014Q Q6。PS-211（PS-244～PS-247 後場景素材已穩定）從 Backlog 移入 Next，第一步是提案（只寫文件、不改程式碼）；核准前不實作。

> 2026-10-20 核准（使用者以 AskUserQuestion 回覆）：
> - PS-211A 採 A3 ＋P：SHELL 移除 legacy 圖片，改放 poster 會用到的 22 個 V2 檔案，另加 `vendor/pixi.js`；一併澄清技術設計 §12.1／§12.2。選 A3 即同意改寫 PS-211 範圍、跨版本長期快取暫緩（記為 PS-211D，Backlog）；PS-211C 不需要。
> - PS-211B 排入，包含「首頁 → 空間沿用 Pixi app」的最佳化。
> - 核准 INFRA-103（`lint` script 的 glob 加引號）。
> - 順序：INFRA-103（讓 `pwa/js` 與 `tests` 下的 `.js` 都被 lint；`pwa/sw.js` 仍不在範圍，見 INFRA-104）→ PS-211B（不動 service worker）→ PS-211A（部署行為）。
> - INFRA-103 只改一行設定且已核准，比照 INFRA-102 直接移入 In Progress。

> 2026-10-20 使用者回覆（AskUserQuestion）：
> - PS-211A 以「任務確實完成」為準：已依獨立 review 補齊驗收，並把範圍外的既有問題記為 INFRA-105。
> - 核准 INFRA-104（lint `pwa/sw.js` 與 Node 端腳本），移入 In Progress。
> - 下一個提案是 AI-202；之後擴充 Blender 製作的主題與素材（建立 PS-248）。兩者都從 Backlog／新建移入 Next，第一步是提案。
> - 獨立 Claude review 恢復使用：除非只有 Codex 能做的事，否則不限制由誰 review。

> 2026-10-23 核准（使用者以 AskUserQuestion 回覆）：
> - PS-249 §6：
>   - Reveal 採 R-A＋重播：被蓋住、不在可視區、分頁隱藏時，reveal 的計時與 CSS 動畫都暫停、`major` 橫幅隱藏；被 overlay 蓋住時，overlay 關閉後從頭重播。
>   - 場景採 P1：所有全螢幕 overlay 底下都暫停。
>   - 新使用者的導覽算「被蓋住」；`proofSheet.js` 的佐證大圖加一個 class；個人空間頁的 Orbit Window 也套用。
>   - 不延後第一次掛載 Pixi。
>   - PS-249 的提案完成，移到 Done；實作建立 PS-249A，移入 Next。
> - PS-251 §9.8 的三項順帶整理都做（刪除 `room-v1.webp`、更新 PS-243 驗收紀錄的預算數字、修正根目錄 README 的專案階段）：從 Backlog 的 PS-251 拆出 PS-251A，移入 Next，再移入 In Progress。§9.3（A2）仍待決定，PS-251 留在 Backlog。
> - 順序：PS-251A（不改程式行為）→ PS-249A。

> 2026-10-23 核准（使用者以 AskUserQuestion 回覆）：
> - AI-202 §9 全部採用建議。AI-202 移到 Done，實作拆成 AI-202B1（推導與顯示，移入 In Progress）與 AI-202B2（里程碑的 reveal，Next）。
> - PS-251 §9.3（窗外依時段變化）：做，先寫實作提案。PS-251 從 Backlog 移入 Next。
> - INFRA-105 核准：先寫變更說明，PR 合併前讓使用者看過。從 Backlog 移入 Next。
> - 順序：AI-202B1 → AI-202B2 → PS-251 的提案 → INFRA-105（要等使用者看過才合併，放在最後，避免擋住同一個 branch 的其他 PR）。

> 2026-10-31 排程：使用者要求寫 PRO-014R（擋 PRO-014H）與 PRO-014N 的合併提案。兩者都改 `my_pro_status()`，合併成一份只寫文件的提案，從 Backlog 移入 Next，再移入 In Progress；核准前不改程式碼、不動 production。

> 2026-11-01 核准（使用者回覆「可以照你說的建議做」）：PRO-014R 採用方案 A（`my_pro_status()` 在付費已涵蓋整段試用時不回報 `trial_ends_at`）；PRO-014N 以 A 結案並重新定義（推斷保留且在 014 後精確，「不需推斷的明確欄位」改列可選的方案 B）。依提案 §6 實作一個 PR；014 的 production 套用另立擁有者執行的任務。

> 2026-11-01 決定（使用者回覆）：
> - PRO-014P 先於 PRO-014L（草稿 PR #154；兩者改同一段 SUB-16 路徑）。PRO-014P 先寫提案。
> - PRO-014H 的核准名單：只有專案擁有者的主帳號，授權為終身（`is_pro = true`、`pro_expires_at = NULL`、不搬移 profile 的試用起點）。依 `docs/sub-14-leaderboard-pro.md` 的 cutover 程序由擁有者在 SQL Editor 寫入、agent 覆核並對帳；email 與 UUID 不寫進 repo。已於 2026-11-02 寫入並對帳（見 PRO-014H）。

> 2026-11-01：PRO-014P 提案完成（#220，只寫文件）。寫提案時發現 `BUG-115`（保護卡 offer 沒有 owner），放入 Backlog。

> 2026-11-01 核准（使用者回覆「可以全部照建議」）：PRO-014P 提案 §10 全部照建議（方案 D、改寫方向與完成條件、暫時性失敗不刪 snapshot、`BUG-115` 併入、`unknown` 時的提示文字）。PRO-014P 與 BUG-115 一個 PR 實作；BUG-115 移入 In Progress。實作完成（#221，v1.41.5），兩者移入 Done。

> 2026-11-02 排程：PRO-014H 的核准名單已寫入並對帳（#222）。使用者同意寫 PRO-014L 的提案（只寫文件），從 Backlog 移入 Next，再移入 In Progress。

> 2026-11-04 核准（使用者回覆「PRO-014L 可以照建議」）：PRO-014L 提案 §10 全部照建議：拆成 L1（migration 012＋ASSERT 測試）→ LA（擁有者套用）→ L2（client 改走 RPC）；server 的資格為「歷史上任何一段 45 天」、client 只在本機連勝 ≥ 45 時詢問；回填 `streak_unlock_used = true` 的帳號為已領過並在 PRO-014H 前再跑一次；訪客不再有 SUB-16，進度條改為「需要登入帳號」；L1 合併後關閉 #154（使用者同意）。順序：INFRA-114 之後做 L1。

> 2026-11-04 核准（使用者回覆「後三個可以做」）：`BUG-116`（auth 流程）、`INFRA-115`（jsPDF 升到 4.x）、`INFRA-114`（放寬 JS 預算，去掉 `'unsafe-eval'`）。順序：BUG-116 → INFRA-115 → INFRA-114，每項一個 PR。BUG-116 移入 In Progress，另兩項移入 Next。PRO-014L 的提案 §10 等使用者回覆。

> 2026-11-02 核准（#226 的工作階段記錄；使用者回覆「可以照你建議」）：PRO-014L 提案（#224）§10 全部照建議。拆成 PRO-014L1（repo，In Progress）→ PRO-014LA（擁有者套用，Backlog）→ PRO-014L2（client，Backlog，依賴 LA）。L1 合併後關閉草稿 #154。

> 2026-11-10 排程：PRO-014L 完成（#235）。Next 與 In Progress 只剩 PS-243 的 human-device gate；Backlog 其餘項目都要先有擁有者的回答或核准，agent 不自行排入：
> - `BUG-117`：等擁有者回答四個問題（standalone 或 Safari、iOS 版本、何時開始、其他頁與捲動）。
> - `PRO-014H`：cutover 需另行核准；之前要在 L2 普及後再跑一次 012 的回填，並依提案 §7 查 profile 與 server 授權不一致的帳號（只讀查詢可先做，寫入要核准）。
> - `HW-112`、`PRO-014E`、`PRO-014S`、`PRO-014G`：schema／RPC 變更，需先提案並核准。
> - `INFRA-101`：需要擁有者的 Resend 帳號與 Supabase 設定。
> - `PS-211D`、`PS-227`：使用者決定暫緩。`REPO-001`：使用者自行處理。
> - `PRO-017`、`AI-015`：還沒有提案；要不要先寫提案（只寫文件）由擁有者決定。

> 2026-11-11 核准與回答（使用者回覆）：
> - `BUG-117`：回答了四個問題（見該項），Backlog → In Progress。
> - `PRO-014H`：「ok 核准」。依該項的順序：先做只讀檢查（012 回填的差異、提案 §7 的不一致帳號），再依 Supabase 寫入流程（本機演練 → dry run → 鎖定套用 → 事後檢查）重跑回填，然後 cutover PR；真機驗證由擁有者用測試帳號做。BUG-117 之後開始。
> - `HW-112`、`PRO-014E`、`PRO-014S`、`PRO-014G`、`PRO-017`、`AI-015`：「好你寫提案我看看」——各寫一份提案（只寫文件），擁有者看過再決定是否核准實作。PRO-014H 之後依序寫。

> 2026-11-11 核准與回報（使用者回覆，六份提案合併後）：
> - `BUG-117A`：更新到最新版後頂部仍模糊，刪掉主畫面圖示重新加入後才正常。使用者認為要重新加入是 bug，要修正 → 建立 `BUG-118`（In Progress → Done，v1.41.16）。iOS 把狀態列設定存在圖示裡、更新改不到；app 改為偵測舊圖示並引導（先完全關閉重開，仍模糊再說明重新加入與資料安全）。
> - `PRO-014HA`：「你已經有 supabase 的 MCP 了，請你直接測試」→ agent 以只讀查詢驗證 server 端，結果見該項。
> - 主畫面的圖示太醜，要重新設計 → 建立 `UI-203`（Done，v1.41.17；預覽圖已給擁有者看，不喜歡再改。原本寫成 UI-001，與既有的個人空間任務撞號，#244 審查後改名）。
> - 六份提案「可以照你的建議」，除了 `PRO-014E` 的排行榜公開名稱「就直接公開」：
>   - `HW-112`：§9 全部照建議（拆成 HW-112A → HW-112B → HW-112C；320px／品質 0.5；所有已登入的人；設定頁分成兩個刪除按鈕；登出時刪掉已上傳的本機照片；既有照片自動補傳；成就照片這次不同步；雲端先不設上限；資料庫測試先試 Supabase CLI 的本機環境）。
>   - `PRO-014E`：§9 照建議，但第 2 點改為 **B**：把現在的 `name` 複製成 `display_name`，既有的公開使用者繼續出現在排行榜（沒改過名稱的人，email 前段或 Google 的真名繼續公開，使用者接受）。其餘照建議（輸入框預設空白、舊 view 改為 `COALESCE(display_name, '匿名')`、Pro 標記包含試用、1–20 字、不限重複與保留字與改名頻率、不當名稱由擁有者在 SQL Editor 清除、E3 在 E2 上線一個月後、不限前 N 名）。
>   - `PRO-014S`：§7 照建議（A：等下一次改 `my_pro_status()` 時一起做；送的 Pro 也算付費）。
>   - `PRO-014G`：維持「可選、現在不做」。
>   - `PRO-017`：§9 全部照建議（R1 → RA → R2；3 位各 7 個有效日 → 30 天 Pro；被邀請者第一版不給額外獎勵；邀請者只看已達成的人數；開啟 Supabase Auth 的「確認 email」〔RA 時一起做，會影響所有新使用者〕；一生一次；帳號建立後 7 天內可綁定；邀請者已是 Pro 時先不發、不消耗）。
>   - `AI-015`：照建議排在其他項目之後（§9 第 1 點 A）。架構建議的 Edge Function 需要 Anthropic API key，使用者目前沒有 API 方案，問能不能用 GPT 或 Claude 的訂閱額度、或 OAuth（Claude 可能被鎖就不要）。回覆：訂閱額度與 OAuth 不能用（見該項）；API key 由擁有者決定，在那之前 AI-015 擋住。
> - 順序：`BUG-118` → `UI-203` → `HW-112A` → `PRO-014E` E1 → `PRO-017` R1，每項一個 PR。migration 的套用（HW-112B、EA、RA）是 production 寫入：agent 可以用 Supabase MCP 依寫入流程（本機演練 → dry run → 鎖定套用 → 事後檢查）執行，每一次寫入前取得擁有者明確核准。

> 2026-11-21 要求（使用者回覆，看過 iPhone 圖示 skill 在 Orbit 的實測前後對照後）：「都有開PR 並merge吧」→ 建立 `UI-204`（Done，v1.41.32），以實測的新設計取代 UI-203 的圖示。

> 2026-11-29 要求（使用者在 10 個 app 的 icon 選圖單上，Orbit 選了「改版前的舊版」）→ 建立 `UI-205`（Done，v1.42.28），換回 UI-203 的圖示。

---

## In Progress

- [ ] **BUG-262C** 早晨的回答隨精力那一列上傳，基準從精力那一列讀（[`docs/bug-262-morning-answer-with-reset.md`](docs/bug-262-morning-answer-with-reset.md) 第 4.2～4.4、8 節）
  - **實作在 [#425](https://github.com/yoyoCadence/Orbit/pull/425)（v1.42.99），等 BUG-262A 才合併：** 023 套用之前不合併（合併就部署；之前上線只會讓每次開啟多一次 PGRST204 的退路，沒有收益，#411 review）。2026-12-23 擁有者暫不套用，使用者要 agent 先做別的，照 PRO-014C 的前例先實作、審完、不合併。
  - 合併的步驟：擁有者套用 023 並跑過 `tests/database/production/023-3-check.sql` 之後，把 main merge 進 #425 的分支（衝突照常解；版本號要改成當時的下一號，CHANGELOG 跟著移），CI 通過再合併。之後做 BUG-262R 的條件之一（所有裝置更新到 1.42.99 之後）從合併那天開始算。
  - 內容：回答時精力帶回答與今天的日期、一定存；上傳兩欄一起送或都不送（不送 NULL），只送回答這一列重置日、CHECK 接受的狀態與存在的日期（和讀取同一個條件，#425 review：不把舊版重置過的列留下的較早一天的回答送回去）；023 還沒套用時（PGRST204，訊息含 `'morning_state`）不帶它們重送一次、該次開啟不再送；`morningStateOf()` 在日期等於 `last_reset_date` 時取精力的，否則退回個人資料。個人資料照舊上傳 `morning_state`、閘門照舊（過渡期）。
  - 提案第 9 節要確認的三件事已在本機 PostgREST 12.2.8、13.0.0 確認（結果記在提案第 9 節）。

- [ ] **PS-243** Complete device performance, accessibility, and telemetry acceptance
  - In progress: establish a reproducible browser acceptance baseline and evidence matrix for responsive viewports, 200% zoom, keyboard flow, reduced motion, route/runtime lifecycle, privacy-safe local telemetry, and simulated performance. Real iOS／Android／standalone PWA measurements and two-account verification remain explicit human-device gates.

---

## Done

- [x] **DOC-205** production 套用檔放進 repo（2026-12-22；使用者要交給有 Supabase MCP 的 agent 套用：「放進 repo」）
  - **起因：** 擁有者要請有 Supabase MCP 的 agent 套用 021，但 repo 裡只有 migration、測試與 `dry-run.sh`。只有 MCP、不能跑 bash 的 agent，得自己從兩個檔案拼出 526 行的乾跑；套用的包裝（`lock_timeout`、`commit`）與套用後檢查也只寫在 `tasks.md` 的文字裡。
  - **`tests/database/production/`：** 020、021、023 各三份，022 另行核准所以沒有。
    - `NNN-1-dry-run.sql`：`dry-run.sh` 的輸出。
    - `NNN-2-apply.sql`：`begin; set local lock_timeout = '5s';`，加上 migration，最後 `commit;`。
    - `NNN-3-check.sql`：手寫，只讀，一個 DO 區塊，不對就以 `NNN：` 開頭的訊息報錯。
      - 020：`tasks.s_since` 是可為 NULL、沒有預設值的 `date`。
      - 021：
        - `xp_events` 的欄位與預設值、主鍵與外鍵（ON DELETE CASCADE）的完整定義、兩個 CHECK 的內容，只有主鍵的索引、沒有 trigger 或 rule；
        - `apply_xp_events` 的參數名稱、回傳欄位、語言（plpgsql）、VOLATILE、不是 STRICT；
        - RLS 開著，只有 `xp_events_select_own`（SELECT，authenticated，條件是本人）；
        - anon 沒有任何權限，authenticated 只有 SELECT；
        - `apply_xp_events(uuid, jsonb)` 只有一個，是 SECURITY DEFINER，`search_path=""`；
        - PUBLIC 與 anon 不能呼叫，authenticated 可以；
        - 函式本文（`prosrc`，含註解）的 md5 與本機以檔案套用的相同，可以抓出送出時被工具改過的字元；只差 CRLF 換行不算。
        - CHECK 與 policy 的條件是把 `pg_get_constraintdef`／`pg_policies` 的文字去掉空白與括號再比，不受各版本加括號的方式影響。CHECK 的字串常數另外要求原文完全相同。檢查開頭清空 `search_path`，印法不受連線設定影響。
      - 023：兩個欄位的型別、可為 NULL、沒有預設值，以及 `energy_morning_state_check` 的內容（只允許 good／normal／tired）。
    - `README.md`：
      - 建議順序 021 → 020 → 023。
      - 步驟表：套用前檢查應失敗 → 乾跑 → 檢查仍失敗 → 套用 → 檢查通過，每一步寫明不對的時候怎麼做。
      - SQL Editor 的用法；給 MCP agent 的指示：用 `execute_sql` 整份送出、不用 `apply_migration`、結果不同就停。
      - 套用之後要更新 repo 的哪些地方；回滾檔。
  - **`tests/database/production.sh NNN`：** 產生前兩份。內容有反斜線時拒絕：MCP 會把逸出轉成字元，見「2026-11-13 production 套用」。
  - **測試：**
    - `tests/unit/databaseProductionFiles.test.js`（18 個，不需要 PostgreSQL）：
      - 前兩份和 `production.sh` 現在寫出的一字不差；
      - 套用檔把 migration 包在交易裡；
      - 沒有反斜線；
      - 檢查檔是一個 DO 區塊，訊息都以編號開頭；
      - `production.test.sql` 三份都有跑到；
      - `production.sh` 拒絕沒有乾跑測試的編號。
    - `tests/database/production.test.sql`（CI 的 database job）：從只套用 001～019 的資料庫開始，照 021 → 020 → 023 的順序，每個都確認：
      - 檢查檔在套用前失敗，而且是它自己的錯誤（SQLSTATE P0001，不是語法錯誤）；
      - 乾跑之後檢查檔仍然失敗；
      - 套用檔送兩次都成功；
      - 檢查檔通過。
      - 最後三份檢查再跑一次。
      - 例外：套用檔自己 commit，這份不包在單一 transaction 裡。
  - **驗證（本機 PostgreSQL 16，UTF8）：**
    - `run.sh` 全部 14 份通過；pgTAP 那份跳過，CI 會跑。
    - 寫的過程中，套用前失敗的確認就抓到一個真的錯：021 檢查檔的註解裡寫了 `$$`，提早結束了 DO 區塊。
    - **改壞確認（database 測試）：** 下列 6 種都失敗——
      - 021 檢查在套用前就通過；
      - md5 不對；
      - 021 的乾跑改成 commit；
      - 020 檢查要求 text；
      - 023 的乾跑改成 commit；
      - 020 套用拿掉 `IF NOT EXISTS`（送第二次失敗）。
    - **抓不到的一種：** 把 023 檢查放寬成不查 CHECK，migration 本身正確時照樣通過。檢查條件被放寬只能靠 review，README 有寫。
    - **#424 獨立 review：**
      - **P2：** 第一版只查 CHECK 的種類與 policy 的名稱、角色。所以 policy 改成 `USING (true)`、CHECK 放寬之後，021 的檢查照樣通過，可是這些檔案要經 agent 轉送。改成比對 CHECK 與 policy 條件的文字，023 的 CHECK 也一樣。
      - **探測：** 用改過的套用檔，在只套用到 019 的資料庫套用後跑檢查。下列 4 種都失敗——
        - policy 改成 `true`；
        - delta 的上下限放寬；
        - event_key 的規則放寬；
        - 函式註解改了一個字。
      - CRLF 換行的版本通過，因為 md5 先拿掉 CR。023 的 CHECK 多一個值也會失敗。
      - **P3：**
        - README 補了「步驟 3 失敗時」：套用已經生效，以及哪些情況重送能修。
        - MCP 確認的說法改成「如果你的 app 會詢問」。
        - `'ccfp'` 排除 `n`：PG18 起 NOT NULL 也記在 `pg_constraint`，production 現在是 17.6。
    - **#424 複審的 P3：** 去掉空白與括號時，字串常數裡的也會一起被拿掉。所以 event_key 的規則改成 `{1, 20}`，021 的檢查照樣通過，可是這個規則本身無效，之後每一次寫入都會失敗。023 的 `'good '`、`'(tired)'` 也一樣。
      - **修法：** 另外要求原文裡有完全相同的字串常數。檢查開頭以 `set_config('search_path', '', true)` 清空 search_path：review 用 `auth, public` 探測時，policy 會印成 `uid()`，造成誤報。
      - **探測：** 下列 3 種都失敗——
        - `{1, 20}`；
        - event_key 加了 `() `；
        - 023 的 `'good '` 與 `'(tired)'`。
      - 正確的套用在 `search_path = auth, public` 下，021 與 023 的檢查都通過。
    - **#424 Codex review（P2）：** 主鍵只確認存在。所以 `PRIMARY KEY (user_id, event_key)` 送成 `(user_id)`，021 的檢查照樣通過。之後 `apply_xp_events` 的 `ON CONFLICT ON CONSTRAINT xp_events_pkey DO NOTHING` 會把同一人第一筆之後的事件都當成重複，XP 會悄悄消失。
      - **修法：** 主鍵與外鍵改成比對名稱與完整定義，另外確認 `xp_events` 只有主鍵的索引、沒有自訂 trigger。
      - **探測：** 下列 4 種都失敗——
        - 主鍵少 `event_key`；
        - 外鍵少 `ON DELETE CASCADE`；
        - 多一個 unique index；
        - 多一個改 delta 的 trigger。
      - **極限：** 送出時多出來、動到別的表的敘述看不到，已寫進 README 的極限。
    - **#424 第四輪 review（P3 2）與自查：** 下列三類改動，檢查都照樣通過，但會讓 XP 悄悄消失或 RPC 失敗。現在都會失敗。
      - **rule：** `xp_events` 上的 `ON INSERT DO INSTEAD NOTHING` rule 會讓 `ON CONFLICT … DO NOTHING` 不報錯也不寫入。現在要求沒有 rule。
      - **參數名稱與回傳欄位：** md5 只涵蓋函式本文，所以改了也照樣通過。
        - 參數改名時，PostgREST 回 `PGRST202`，client 會悄悄退回 021 以前的做法；
        - 回傳欄位改名時，`result.applied` 讀到 undefined。
        - 現在比對 `pg_get_function_arguments` 與 `pg_get_function_result`，以及語言、VOLATILE、不是 STRICT。
      - **`created_at` 的預設值（自查）：** `apply_xp_events` 寫入時不帶 `created_at`，預設值沒了每次寫入都會失敗。欄位比對加上預設值。
      - **探測：** 下列 5 種都失敗——
        - 多一個 rule；
        - 沒有預設值；
        - 參數改名；
        - 回傳欄位改名；
        - 加上 STRICT。
      - **不查擁有者：** 由執行套用的角色決定，不會因為轉送改字而變，不對時也會直接報錯。
    - **改壞確認（unit 測試）：** 下列 6 種都失敗——
      - migration 改了沒有重新產生；
      - 測試改了沒有重新產生；
      - 套用檔結尾改成 rollback；
      - 檢查的訊息沒有編號；
      - 檢查檔有反斜線；
      - `production.test.sql` 少跑一份。

- [x] **BUG-266 + TEST-208** 延後的 P3（2026-12-21；使用者：「做延後的 P3」；v1.42.98）
  - BUG-266（#422 獨立 review 的 P3-3）：HW-112E 一頁一頁列出雲端資料夾（依名稱、offset 每頁 100 張），列到一半時另一台裝置刪掉排在前面的照片，下一頁就跳過一張。漏掉的若是成就照片的選擇，選擇會被誤清，而且記錄記下之後不會再比對；本機也有那張時，本機那份也被刪（雲端還在）。
    - 修法：資料夾不是空的、選的照片不在列出結果裡、而且選擇本來要被清掉（這台裝置沒有那張，或那張就要被刪）時，先用 `list(ownerId, { search: <紀錄 id> })` 單獨查一次；還在就當作在雲端（選擇保留，本機那份也不刪）。查詢失敗就停止，不刪、不記錄。只在那種情況多一個請求。
    - storage-api 的 `search`：對照原始碼（`listObjects.ts` 把 `search` 傳給 `searchObjects`；`storage.search()` 在 migration 0063 以 `prefix || search` 做 `ILIKE … || '%'`，名稱以它開頭、不分大小寫）。0063 修了「有 search 時名稱不是相對於資料夾」，所以比對時只看名稱的最後一段。vendored supabase-js 的 `list()` 會把 `search` 放進 request body。
    - 其他本機照片被漏掉時只是多刪本機那份（雲端還在），不為它們一張一張查。根本的修法是改用游標分頁（supabase-js 的 `listV2`），要先確認 production 的 Storage 支援，不在這次。
    - 測試與改壞確認記在提案 §8（8 種改壞各自都有測試失敗）。e2e 的 Storage 替身也照 storage-api 處理 `search`。
  - TEST-208（#416 獨立 review 的 P3）：`run.sh` 判斷「像標記的行」時，字後面要結束（冒號、空白、其他符號或行尾，或 `s` 加冒號，例如拼錯的 `-- dry-runs:`）。`-- run should …`、`-- Run shell-free: …`、`-- dry runs on …` 這類英文註解不再被當成標記。
    - 驗證：19 種不合格的標記（少一位數字、多空白、縮排、大寫、`run sh`／`run_sh`／`runsh`、少冒號、`--run.sh`、行尾多句點、`dry run`／`dry_run`／`dryrun`、`dry-runs:`、CRLF…）新舊比對式都抓到；6 行英文與中文註解，舊的誤判 5 行、新的都不算；repo 裡 7 行合法標記照常通過。README 同步。
    - #423 獨立 review 的 P3（本 PR 自己造成的退步，所以在本 PR 修）：第一版只要求字到此結束，同時錯兩處的標記（`-- dry-runs pwa/db/…`、`-- dry-runpwa/db/…`、`-- run.shmigrations before 022`，以及 `-- dry-run2:`、`-- run.sh2:`、`-- dry-running:`、`-- dry-runs=`）從「失敗並列出」變成默默略過。改成：字到此結束，**或**同一行接著寫了標記的內容（`pwa/db/`、`migrations before`、`apply` 加數字）。review 建議「`--` 之後出現這些內容就算」，但測試檔的中文說明註解會寫到 `run.sh` 和 `pwa/db/`（`bug128.test.sql`、`bug262.test.sql` 第 3 行：「本機 run.sh：… → pwa/db/0*.sql」），所以只在行首是標記的字時才看內容。
    - 自我測試 `tests/unit/databaseRunShMarkers.test.js`（42 個，不需要 PostgreSQL）：從 `run.sh` 讀出兩個比對式，用 grep 對範例行跑：3 行合法標記通過、28 種不合格的（含 CRLF；dry-run 路徑少一位數字、行尾多句點）失敗、10 行英文與中文註解（含上面那行實際的註解）不算標記。改壞確認：換回本 PR 之前的比對式 6 個失敗、換回第一版（只要求字結束）8 個失敗、改成「`--` 之後任何位置」3 個失敗、精確比對的 dry-run 路徑放寬成 `.*` 2 個失敗（後兩項是 #423 複審的 P3 補上的範例）。
  - 一起看過、仍不做的：BUG-258（和還在過渡期的早晨回答同一段程式，等 BUG-262R 之後）、BUG-256 的 P3-1（無害，要改拉取，風險大於收益）。理由寫在各自的 Backlog 項目。
  - 順便：HW-112 的 Backlog 裡「statusBarNotice 要改成只提醒還沒上傳的照片」早已在 HW-112C2b 完成，劃掉。

- [x] **HW-112E** 「刪除所有佐證照片」之後，其他裝置也清掉已同步過的照片與下載的副本（HW-112D 的 #257 Codex P2；2026-12-20 提案 #421，同日實作，v1.42.97）
  - 提案：[`docs/hw-112e-delete-all-other-devices.md`](docs/hw-112e-delete-all-other-devices.md)（(c)：不改 schema，每次同步列出雲端最舊的一張，資料夾是空的就直接處理、和記錄不同才比對整個資料夾；要刪本機照片時先證明讀得到自己那一列 profile（`user_id`）；只刪「確定已上傳、雲端已沒有」的本機照片，下載的副本全部清掉；還沒上傳的照片照舊上傳）。依 2026-12-09 的做法提案、自我檢視後實作，不需要擁有者套用任何東西。
  - 提案的 review（#421）：Codex P2＝獨立 review P2-1，證明查詢誤用 `id`；P2-2，記錄是「空」之後 B 自己上傳、A 又刪除全部時偵測不到（改成空的資料夾不比記錄）；P3：安全全靠「確定已上傳」的判斷（取捨寫進提案第 5 節）、證明的措辭、只清副本時也重畫。第二輪 P1 0、P2 0、P3 2，都在實作時處理：
    - P3-1：候選原本在偵測之後才取，偵測回「空」之後才完成上傳的照片會被不必要地刪掉本機那份（雲端還在）。改成在偵測請求之前取（只讀本機），有測試。
    - P3-2：提案第 2 節第 4 種照片的說明不準（已登入時「清除這台裝置」不會清掉它們；所有 PNG／WebP 都算不確定）。已更正。
  - 程式：新模組 `pwa/js/platform/proofPrune.js`（加進 SHELL；只 import 既有的 export，INFRA-105）；`app.js` 的 `_loadRemote()` 改成 flush → prune → 每週清理，要重畫時使用者不在輸入、帳號沒換才重畫；確認文字改成「其他裝置更新到新版後，會在下次同步時清掉已同步過的照片；那些裝置上還沒上傳的照片之後仍會上傳」。
  - storage-api 的 `sortBy: created_at`：已對照原始碼（`listObjects.ts` 的 schema，`sortBy.column` 的 enum 含 `created_at`）。真機上的排序下次真機驗證時順便看一次（擁有者，不擋）。
  - 測試：`tests/unit/proofPrune.test.js`（用真的 `proofSync`／`proofLocal`／`proofStore`）、`appBootSequence`／`appShell` 的順序與重畫、e2e `hw112e-delete-all-other-devices.test.js`（兩台裝置，共用的 Storage 替身；斷言證明查詢的參數是 `user_id`）。改壞確認與結果記在提案第 8 節：拿掉這個模組自己的「確定已上傳」只讓時間差的測試失敗，因為刪除時 `dropUploadedLocalProofs()` 會再檢查一次（第二層）。
  - #422 Codex P2：同一台裝置的兩個分頁共用記錄，但各自在記憶體裡持有下載的副本。先同步的分頁寫下新記錄之後，另一個分頁看到記錄一樣就結束，繼續顯示已刪除的照片。改成清掉副本的分頁也寫下時間（`orbit_proofprune_cleared:<帳號>`，同一台裝置的時鐘），時間比自己上次清（或開啟）晚的分頁，下次同步時清掉自己的副本並重畫一次（提案 §4.1；單元測試用兩個模組實例，改壞確認記在提案 §8）。
  - #422 Codex 第二個 P2：「畫面上有沒有雲端照片」原本在列出整個資料夾之前就看，列出期間才載入完成的照片會被清掉卻不重畫（畫面留著已撤銷的 `blob:` URL 或已刪除的成就照片）。改在清掉副本之前才看，中間沒有等待；有測試。
  - #422 Codex 第三個 P2：選的成就照片正是這次被刪的本機照片時，刪之前它還在，所以不清選擇；資料夾不是空的時記錄會記下，之後的同步在偵測就結束，選擇一直指著已刪除的照片。改成刪完本機照片之後再判斷一次（中間沒有等待）；刪除時保留下來的照片、證明查詢期間被改過的選擇都保留（提案 §4.3 第 5 步）。
  - #422 獨立 review：
    - P2-1：重新連線時每個分頁同時同步。後做完的分頁在一開始就讀了共用時間，看不到先做完的分頁寫下的時間；它的本機照片已被刪掉（`dropped` 0）、畫的是本機照片（`shown` false），所以不重畫，之後也一直看不到。改成清副本前再讀一次共用時間，並且只要有候選在雲端已經沒有（`gone`）就重畫（提案 §4.1）。
    - P3-1：證明查詢期間才載入完成的照片沒有測試（把 `shown` 移到證明之前，測試仍全過）。補上測試。
    - P3-2：交接文件 §3 第 54 項那句「Next 只剩擁有者的項目：HW-112E……」讀起來像 HW-112E 是擁有者的項目。改寫。
    - P3-3：翻頁時可能跳過一張，記成 BUG-266（Backlog）。
    - 三個 P3 中前兩個在本 PR 改到的地方上，一起修；改壞確認記在提案 §8。
  - 順便修正：HW-112D (c) 原本「讀不到 sessions 時不清理」的測試，在同一個測試裡第二次 import `app.js`，什麼都沒跑，一直是空的通過；改成獨立的測試。
  - e2e 輔助：`support/taskDevices.js` 的 `openDevice()` 多了 `beforeStart(page)`（開啟前掛上 route 或 init script）。

- [x] **DOC-204** 記下擁有者對「entitlement／auth 要不要先核准」的回答（2026-12-20；只改文件，不升版）
  - 起因：DOC-203 把 §5 的「尚未回答」改成 agent 的解讀（12-09 的通則也適用於高風險項目），並寫明擁有者若要不同的做法要改哪裡。#419 合併後 agent 直接問擁有者：「entitlement／auth 類的變更，要先經你核准才實作嗎？」擁有者回答「維持照建議做」（2026-12-20）。
  - 交接文件：§5 在 DOC-203 那一行下面加一行，記下這個回答，並寫明它只免去「實作前再問一次」，已核准提案與 `tasks.md` 記下的先後條件照舊（見下面 review 的 P3），production 寫入與 Dashboard 設定仍由擁有者執行；§3 第 54 項最後一句一併更正（review 的 P2）；§2「需要核准的項目」加一句指向 §5；開頭的更新標記改成 DOC-202～DOC-204；下一個 DOC 編號改成 DOC-205。
  - 與停止規則的關係：DOC-203 之後交接文件的 review P3 不再開 PR；這次不是 review 的 P3，是記下擁有者新的決定，所以另開 PR。
  - #420 獨立 review：
    - P2：§3 第 54 項最後一句「agent 能獨立做的，只剩 review 找到的缺口與測試」（DOC-202 起就在）與 §2 的做法不一致：只寫「需核准」或「等擁有者決定」而有建議做法的項目，agent 照建議提案、自我檢視後實作。改成：Backlog 其餘項目多半在等擁有者的步驟或擁有者已同意暫緩（PS-211D）；有建議做法的（例如 HW-112D 刪除全部照片後其他裝置的副本，建議 (a)）照 §2 做。review 也舉了 PS-211D，但它是擁有者 2026-10-20 同意暫緩（素材仍在調整、要先驗證 GitHub Pages 的 ETag），不是只等核准，所以列在「暫緩」。
    - P3：「INFRA-101 → 確認 email」是 `tasks.md` PRO-017RA-Auth 記下的前置條件，不在核准的提案裡（提案只寫 R1 → RA → R2、RA 時開「確認 email」）。改成「已核准提案與 `tasks.md` 記下的先後條件」，並寫明 push 到 main 就部署，所以「確認 email」開啟前 R2 的 PR 不合併；PRO-014HB 等 PRO-014HA 通過也列進去。
    - P3：擁有者只回答了 entitlement／auth，§5 那一行改成「就 entitlement／auth 而言」不再只是 agent 的解讀；CI/CD、部署、tokens／`.env`、修改既有設定仍是對 12-09 通則的解讀。一併寫明 AGENTS.md §3 的提案照寫。
    - 兩個 P3 在本 PR 新加的那一行上，和 P2 一起修，不另開 PR。

- [x] **DOC-203** #418（DOC-202）獨立複審的 P3：「需要核准的項目」的出處與 §5 的「尚未回答」（2026-12-20；只改文件，不升版）
  - 出處更正：通則是 2026-12-09 的「核准項目先做建議的做法、在 PR 說明風險、production 由擁有者執行」（本檔 BUG-207 的進度）；12-04 那句是把當時的 BUG-155、BUG-128 兩項視為依建議核准，不是通則。DOC-202 寫成「12-04、12-19 這兩條指示之後」。
  - 和 §5 的衝突：§5 仍寫「尚未回答：高風險項目要不要先問……在得到答案前，實作前一定要核准」，和 §2 的新做法相反。改成劃掉原文、加一行：12-09 起 agent 把那句指示當作答案（agent 的解讀，擁有者沒有針對 entitlement／auth 另外回答 PRO-014Q §7），擁有者若要這兩類仍先核准，改 §5 與 §2。
  - 第 54 項：開頭的指引改成 #374～#417；標題保留版本範圍 v1.42.67～v1.42.96，加上怎麼讀 Done 的標題（括號裡最後的版本是修正的版本；內文的版本可能是問題開始的版本）。第一版這裡誤以為 BUG-229～231 是 v1.42.58（那是內文提到的 BUG-222 的版本，它們自己是 v1.42.83～85），#419 review 的 P2 更正。
  - 一併處理 #419 review 的兩個 P3：§2 前面「需要核准就先問」的三句標上「2026-12 起見下方」；下一個 DOC 編號改成 DOC-204；停止規則的「目前生效」列入本交接文件。
  - 停止規則：DOC-202 → DOC-203 之後，交接文件的 review 再出現的 P3 記進 Backlog，不再開 PR；P1／P2 照常修。

- [x] **DOC-202** `docs/agent-handoff.md` 跟上 2026-12-20 的狀態（2026-12-20；只改文件，不升版）
  - 起因：`tasks.md` 開頭與交接文件本身都要求「每完成一個段落、開 PR 時更新本檔」，但它的 §3 停在 #274（PS-260，2026-11-26）、§4 的 PR 表停在 #267，2026-12-09 只改了 §5 的一行（#418 獨立 review 更正；第一版寫成只漏了 #379～#416）。文件仍寫「待套用的 migration 只有 020、021」（實際是 020～023）、「資料庫測試 CI 不跑」（INFRA-116 之後 CI 會跑）、合併條件只有 CI 四項，也沒有寫到停止規則與兩個 review 一起跑的做法。另一個 agent 照著它接手，會讀到錯的狀態。
  - 更新四處：
    - 開頭：最後更新日期，以及接手先看哪幾段。
    - §2：「2026-12 起的做法」，內容是使用者 2026-12-04、12-19 的指示原文、兩個工作階段的分工與編號（2026-11-28）、舊的「停下來問」改成什麼、每個 PR 都跑 Codex 與獨立 review、合併條件、停止規則、migration 只由擁有者套用、bump 規則、下一個可用的編號。
    - §3 第 54 項：#374～#417 的重點與文件位置；#275～#373 明寫只在 `tasks.md`。
    - §5 與 §8：待擁有者的四個 migration 與 `dry-run.sh`；CI 已會跑資料庫測試。
  - 之後每個 PR 照規則一併更新交接文件；內容只放接手需要的狀態，細節留在這裡。
  - 一併更正 TEST-207 Done 的數字（#417 獨立 review 的 P3）：拿掉摘要的過濾時原本就失敗的是 9 個測試、分布在 4 個檔，不是 4 個測試。

- [x] **TEST-207** 已確認的刪除，拉取不再送（BUG-256 P3-2，#404 review；2026-12-20；只改測試，不升版）
  - 拿掉拉取裡 `remoteConfirmedAt` 的過濾（已確認的刪除照樣再送一次），全部 187 個檔、3811 個測試仍通過（2026-12-20 在 main 上確認）。`bug211-pull-races` 加 1 個：刪除紀錄裡 s1 已確認（還沒在這個頁面 settle）、s2 還沒送，拉取只送 s2，兩個都不寫回快取，同步摘要的刪除數從 1 變成 0。拿掉那個過濾時這個測試失敗（送出 s1、s2）。摘要裡的同一個過濾原本就有 9 個測試（4 個檔）會失敗（#417 review P3 更正，原本寫成 4 個測試）。
  - 拿掉 `bug211-pull-races` 已沒有測試使用的 `holdDelete`（死碼）。
  - BUG-256 只剩 P3-1（重複刪除的時間窗，無害），照舊留在 Backlog。
  - 不屬於停止規則的鏈：這是 Next 只剩擁有者項目時，從 Backlog 挑的、agent 能獨立做的測試缺口。

- [x] **TEST-206** #415 review P3：`run.sh` 判斷「像標記的行」漏了 `run sh`、`run_sh`（2026-12-20；只改測試工具，不升版）
  - README 說 `run sh` 這類寫法會失敗，但比對式是 `run\.?sh`，`-- run sh: apply 023 twice` 與 `-- run_sh: …` 照樣通過，023 也沒有套用兩次。改成 `run[._ ]?sh`（與 `dry[- _]?run` 對稱）；`run sh`、`run_sh`、`runsh` 現在都是 `FAIL (run.sh marker)`，現有的 7 行合法標記照常通過。README 列出全部會被當成標記的寫法。
  - **停止規則**（照 BUG-240）：BUG-265 → TEST-205 → TEST-206 是同一組資料庫測試工具連續三個由 review 的 P3 開的 PR。之後這組工具（`run.sh` 的標記、`dry-run.sh`）的 review 再出現的 P3，記進 Backlog，不再立刻開 PR；P1／P2 照常修。
  - #415 review 的其他附註（不計入、不處理）：`dry-run.sh` 自己只擋 migration 行首的交易敘述，`END;`、`COMMIT WORK;`、測試本體裡的 commit 由 `run.sh` 的 dump 比對擋下；CI 以 superuser 跑，production `postgres` 角色的權限差異驗不到（失敗會 rollback，與手工拼接時相同）；`bug119`、`infra110`、`pro014e`、`pro017` 的檔頭仍是「從第一個 do $$」（已套用，沒有待辦的乾跑）。

- [x] **TEST-205** 擁有者的 production 乾跑改由 `tests/database/dry-run.sh` 印出，CI 在套用之前的資料庫上實際跑過（2026-12-20；只改測試工具與文件，不升版）
  - 起因：BUG-265 時發現，乾跑步驟「本檔從第一個 `do $$`」照字面會從檔頭註解開始（註解裡就有這幾個字），在 7 份測試檔與待辦的 BUG-128A、PRO-014E3A 都是這個寫法。更根本的是：擁有者要手動拼四段 SQL，四個待套用的 migration（020～023）各拼一次，拼錯時要到 production 才知道。
  - `tests/database/dry-run.sh <test.sql>`：測試檔裡單獨一行 `-- dry-run: pwa/db/NNN_name.sql` 指定 migration，印出 `begin; set local lock_timeout = '5s';` ＋ migration ＋ 測試第 0 節（第一行以 `do $$` 開頭的）到最後一行 `rollback;` 之前 ＋ `rollback;`。拒絕（結束碼 2、什麼都不印）：沒有指定、檔案不存在、migration 自己有交易敘述（`begin;`／`commit;` 等，會提早結束乾跑的交易）、第 0 節之前除了 `begin;` 還有別的敘述、最後的 `rollback;` 之後還有東西。
  - `run.sh`：有 `-- dry-run:` 的測試，在一般的測試之後，另建只套用編號小於 NNN 的 migration 的資料庫（production 套用之前的樣子），執行 `dry-run.sh` 的輸出：要成功、前後 `pg_dump` 相同（過濾 pg_dump 16.10 起每次隨機的 `\restrict` 行）；之後正式套用 NNN，`pg_dump` 要有變化（證明乾跑時 NNN 還不在）。
  - `bug128`（020）、`bug207`（021）、`pro014e3`（022）、`bug262`（023）加上標記，檔頭改寫成用 `dry-run.sh`；tasks.md 的 BUG-128A、BUG-207A、PRO-014E3A、BUG-262A 改成「把 `dry-run.sh` 印出的 SQL 整段貼到 SQL Editor」。已套用的 migration 的測試不加（沒有待辦的乾跑）。
  - 變異（本機 PG16，`bug128`）：輸出改成 `commit;` 結尾 → 失敗（留下變更，diff 是 020 的欄位與註解）；輸出漏掉 migration → 失敗；標記指向不存在的檔案 → 失敗；`run.sh` 先套用 NNN 再乾跑 → 失敗（NNN 已經在）；migration 末尾加 `COMMIT;` → 失敗（`dry-run.sh` 拒絕）；第 0 節前多一個敘述、少了 `begin;`、`rollback;` 之後多一個敘述 → `dry-run.sh` 拒絕。拿掉標記時不做這項檢查（照常通過）。
  - #414 review P3（BUG-265 的標記）：`run.sh` 的標記只要差一個空白、少一位數字、CRLF、縮排，就被當成沒有標記，測試照樣通過；同一種寫兩行時只有第一行有效。現在看起來像標記的行（`--` 之後是 `run.sh`／`dry-run` 之類，不分大小寫）不完全符合 `-- run.sh: migrations before NNN`、`-- run.sh: apply NNN twice`、`-- dry-run: pwa/db/NNN_name.sql` 之一，或同一種超過一行時，以 `FAIL <名稱> (run.sh marker)` 失敗並列出那幾行。上面 9 種偏差（含 `dry-run` 標記的空白、拼法、重複，以及大寫）都失敗。整行刪掉擋不住，只能靠 review。
  - 資料庫測試全部 13 PASS、1 SKIP（pgTAP 沒有安裝）。
- [x] **BUG-265** #413 review 的 P3（2026-12-19；只改 migration 的寫法、資料庫測試與文件，不升版）
  - P3-1：`bug262` 第 7 節的「可重複執行」測的是測試檔自己複製的兩行，不是 023；拿掉 023 的 `IF NOT EXISTS`、或把 CHECK 改成另一行 `ADD CONSTRAINT`，測試照樣通過（run.sh 只套用 023 一次）。
    - `run.sh` 新增 `-- run.sh: apply NNN twice`：那個 migration 套用後立刻再套用一次，第二次失敗時測試失敗；沒有那個編號（或被 `migrations before` 擋掉）時也失敗。`bug262` 改用它，拿掉複製的兩行。
    - 上面兩種改壞的寫法（兩欄各自拿掉 `IF NOT EXISTS`、CHECK 另寫成 `ADD CONSTRAINT`）現在都失敗；標記寫錯編號、被 `migrations before` 擋掉時也失敗。
  - 023 的兩個 `ADD COLUMN` 合成一個 `ALTER TABLE`（review 的建議）：一次取鎖，一起成功或一起失敗，psql 逐句自動提交時也是。還沒在任何地方套用，改寫法不影響已套用的資料庫。本機演練：套用兩次、回滾兩次、回滾後再套用都成功，CHECK 只有一個；BUG-262A 的乾跑步驟照文字組出來在只套用 001～022 的資料庫上通過，之後兩欄不在。
  - 乾跑步驟的「從第一個 `do $$`」改成「從第 0 節的 `do $$`」：測試檔開頭的註解裡就有 `do $$` 這幾個字，照字面切會從註解中間開始而失敗。
  - P3-2：提案第 7 節第 12 點「與 7c43bef（BUG-260 之前）相同」標錯，7c43bef 是 BUG-260（#409）的 head，改成「BUG-261 之前（BUG-260，7c43bef）」。
  - 資料庫測試全部 13 PASS、1 SKIP（pgTAP 沒有安裝）。
- [x] **BUG-262S** `energy` 加 `morning_state`、`morning_state_on`（migration 023；[`docs/bug-262-morning-answer-with-reset.md`](docs/bug-262-morning-answer-with-reset.md) 第 4.1 節；2026-12-19；不升版）
  - 023：`morning_state text`（CHECK 只能是 good／normal／tired，NULL 可以）、`morning_state_on date`，都可為 NULL、沒有預設值，現有的列是 NULL（client 退回 `profiles.morning_state`，與之前相同）。`ADD COLUMN IF NOT EXISTS`，可重複執行；不重寫表（CHECK 會掃描整張表驗證一次，每個帳號一列）。
  - RLS 與權限不變：沿用 002 的四個 owner-only policy，權限是整張表的。刻意不加 trigger（擋住較舊日期的 BUG-258 trigger 會把錯的未來日期固定住，提案第 6 節）、不限制 `morning_state_on` 的範圍、不要求兩欄同時有值（client 讀取時比對日期）。
  - 測試（`tests/database/bug262.test.sql`）：結構（型別、可為 NULL、沒有預設值、一個 CHECK、沒有 trigger、RLS 與四個只給 authenticated 的 policy）；本人以 client 的 upsert 寫回答與日期，三個值與 NULL 可以、其他值（含大小寫與空白不同的）被拒；還沒更新的 client 只送舊欄位時兩欄照舊；別人的列讀不到、改不到、不能以別人的 `user_id` upsert；anon 讀不到、改不到；再跑一次不會多一個 CHECK。
    - 把 023 改壞時都失敗：拿掉 CHECK、加預設值、日期改成 text、日期 NOT NULL、加 FOR ALL policy、加 trigger、沒有 023。
    - 本機演練：023 套用兩次、回滾兩次、回滾後再套用都成功（`tests/database/bug262.rollback.sql`）。全部資料庫測試 13 PASS、1 SKIP（pgTAP 沒有安裝）。
  - client（BUG-262C）之後才會用到；這個 PR 不改 app。
- [x] **BUG-264** #412 review 的 P3（2026-12-19；只改測試與文件，不升版）
  - P3-1：回答紀錄的「今天」是有效日（`newDayHour`），之前沒有測試；把記錄的日期改成固定 `newDayHour` 5 或日曆日都會過。補上：`newDayHour` 8，06:00 回答（有效日是前一天），09:00 另一台回答了，這個頁面存個人資料時不帶 `morning_state`。上面兩種改壞的寫法都失敗。
  - P3-2：一個 main 之前不會送的情況寫進提案第 7 節第 12 點：user 與精力都寫不進去，而且快取裡舊的狀態剛好等於這個頁面今天的回答時，另一台之後的回答會被這個頁面的回答蓋掉（與 7c43bef 相同，後寫者勝）。接受，不修。
  - P3-3：BUG-263 第三個測試的名稱與註解不準（寫不進去是在拉取之後才設，拉到的重置日期有存進去）；第二個測試不需要寫不進去。改名稱與註解，拿掉多餘的設定；拿掉「日期」或「狀態」的比對時仍各自有測試失敗。
  - P3-4：提案第 7 節第 11 點「S 已經寫好」在 #412 時不成立，改成「S 成本低，先做（BUG-262S）」。

- [x] **BUG-263** #411 獨立 review 的 P3：現在選 E、修 BUG-261 的退步、提案的更正（2026-12-19；v1.42.96）
  - P3-1（結論）：BUG-262 提案第 7 節第 11 點寫了「擁有者近期不會套用 migration 時應選 E」，020～022 都還沒套用，條件現在就成立，提案卻引 BUG-207S／C 的先例照 D 實作。改成：現在選 E，停止為這一類補推斷；D 留作設計，順序 S → A → C，BUG-262C 移到 Backlog、BUG-262A 之後才做（不在 023 套用之前上線：每次開啟多一次 PGRST204 的退路，沒有收益）。BUG-262S 照做（成本低，讓擁有者可以和 020～022 一起套用）。
  - P3-1（退步）：#410 review P3-1 不再留在 main。`holdsTodaysMorningState` 也接受這個頁面今天自己的回答：回答紀錄多記 `day`（回答當時的有效日），紀錄是今天的、且狀態與要上傳的相同時放行。拉到的狀態（與紀錄不同）、昨天的回答（相同的狀態）都不算。
    - 情境：什麼都存不進去（連 BUG-218 的 token 也是），拉取進行中回答，拉取看不到這台存過精力，寫入精力（存不進去）並忘掉頁面的重置日期（BUG-261），回答的個人資料那一列等 XP 事件、在拉取寫入之後才組，閘門看到昨天的精力，把回答拿掉。BUG-261 之前（7c43bef）這個情況是對的。
    - 測試（`tests/integration/bug260-morning-answer.test.js` 加 3 個）：上面的情境（main 上失敗）；這個頁面昨天的回答、今天狀態相同，不放行（拿掉日期的比較時失敗）；這個頁面回答之後拉到另一台較晚的狀態，空間不足時不放行（拿掉狀態的比較時失敗，連同 BUG-261 的「拉到較舊的重置」）。改用任何分頁存著的紀錄（不只這個頁面的）沒有測試會失敗：那也是這台今天真的回答，不視為錯。
  - P3-2：提案第 6 節不在 023 加 BUG-258 trigger 的理由改正：早晨視窗只在開啟（`app.js`）與換日（`dayCycle.js`）時出現，不是每次拉取後；更有力的理由是「日期只能往前」會把錯的未來日期固定住到那一天過去，這段期間所有裝置每次開啟都再問。BUG-258 的註記一起改。
  - P3-3：提案第 4.5 節寫明 1～4 不再發生的條件是 023 已套用、且今天的重置是 BUG-262C 之後的 client 寫的；舊版做的重置、舊版 client、更新前存的精力仍退回個人資料，直到 BUG-262R。
  - P3-4：BUG-262 Done 的 M18 理由改成註冊時 auth 的 trigger（004、013）就建立精力那一列；「只改 catalog」改成不重寫表、帶 CHECK 的欄位會掃描驗證一次；方案 C 的「3、4 照舊」改成讀取端能分辨不是今天的回答，只是個人資料送到之前拿不到。
  - review 給 BUG-262C 的實作提醒（單一物件的 upsert、單一物件帶不存在欄位時 PostgREST 的錯誤要先確認、`morningStateOn` 要是合法日期）記在提案第 9 節與 BUG-262C。

- [x] **BUG-262** 早晨的回答與當天的重置分在兩列：提案與 #410 獨立 review 的測試缺口（2026-12-19）
  - 提案：[`docs/bug-262-morning-answer-with-reset.md`](docs/bug-262-morning-answer-with-reset.md)。BUG-259～261 三個 PR 都在推斷「這台的 `morning_state` 是不是今天的」，每一輪 review 都在新的邊界找到同一類的洞，根源是回答（個人資料那一列）和重置日期（精力那一列）不在同一次寫入。建議方案 D：`energy` 加 `morning_state`、`morning_state_on`，回答隨重置的那一列一起上傳；拉取進行中的回答由 BUG-218 既有的精力保護涵蓋；所有 client 更新後刪掉 BUG-259～261 的推斷（BUG-262R）。時機上現在選 E（#411 review，見 BUG-263）。不選 RPC（之後的整列上傳仍會拆開兩列）、繼續補推斷（第四輪）、profile 加 trigger（仍是兩列，且過渡期舊版的回答存不上去）。
  - 自我檢視的結論寫明弱點：023 套用之前 D 不生效，擁有者待套用的已有 020～022；不打算套用時應改為停止處理這一類（第 7 節第 11 點）。BUG-258 不放進 023：client 判斷新的一天用 `!==`，擋住較舊的日期會讓時區不同的裝置每次拉取都再問（#411 review 更正了這個理由，見 BUG-263）。
  - #410 review P3-1（快取完全寫不進去、拉取進行中回答、回答的個人資料那一列在拉取寫入之後才組時，`morning_state` 不見了；BUG-261 造成的窄退步）：不再補推斷，由 D 取代；023 套用之前留在 main。#411 review：不該把已知的退步留在 main，BUG-263 修掉。
  - #410 review P3-2（測試缺口）：`tests/integration/bug260-morning-answer.test.js` 加 1 個：user 與精力寫不進去（token 可以）、拉取進行中回答、回答的個人資料那一列等 XP 事件，BUG-218 留下精力時也留下頁面的重置日期，`morning_state` 照樣上傳。main 上通過；變異 M5（BUG-218 留下精力時也忘掉日期）下失敗。M18（拉取沒有拿到精力那一列時也忘掉）仍存活：只在 server 沒有精力那一列時不同，回答本身就會建立那一列，不另寫測試（#411 review 更正理由：註冊時 auth 的 trigger（004、013）就建立那一列，只有那一列被刪掉時才不同）。
  - 不升版（文件與測試）。

- [x] **BUG-261** #409 獨立 review 的 P3：早晨的回答改由早晨視窗明確記錄、拉取帶來較舊的重置時不再放行、補測試缺口（2026-12-19；v1.42.95）
  - P3-2：BUG-260 從「`saveUser` 改變了存著的早晨狀態」推斷這是回答，記下紀錄讓進行中的拉取留著它。推斷有兩種錯：
    - 和這台快取裡昨天的狀態相同的回答（連兩天選同一個）不記，拉取把另一台的狀態寫回，下一次存個人資料再當作今天的推上去（之前就有，BUG-260 沒涵蓋）。
    - 記憶體還是昨天的分頁在拉取進行中存 user（完成任務）會記，這個分頁的拉取把那個分頁昨天的狀態當作回答留著，再由 BUG-260 的重置日期送出（BUG-260 造成）。
    - 修正：`saveUser(u, ownerId, { morningAnswer: true })`，只有早晨視窗傳這個選項；其他存檔不記。
  - P3-1：`_resetDateSavedHere` 只在 `saveEnergy` 時更新。拉取寫入較舊的重置（舊版 client 把昨天的那一列寫回，BUG-258）之後，它仍是今天，閘門照樣放行，把拉到的舊狀態送上去，蓋掉另一台較晚的回答（#408 會拿掉）。現在拉取寫入精力時把它忘掉，之後由存著的精力決定。第一版改成記下拉到的 `lastResetDate`（#410 Codex review P2）：空間不足時拉取的 user 與精力都寫不進去，快取還是昨天的 user，閘門卻因拉到的今天放行，把昨天的狀態送上去。
  - P3-3：補測試缺口。
    - 拉取開始之前的回答不算（拿掉紀錄的比較時沒有測試失敗）。
    - 拉取進行中存檔但沒有回答時，拿拉到的狀態。
    - BUG-260 新增的兩個「寫不進快取」測試，假 server 的值原本就是預期的回答，完全不留回答也會通過；改成別的值。
  - 測試：`tests/integration/bug260-morning-answer.test.js` 的回答都改成傳 `morningAnswer`，另加 6 個（相同的回答仍是回答、停在昨天的分頁存 user 不算、拉取進行中存檔不改狀態時拿拉到的、拉取開始之前的回答不算、拉到較舊的重置後不帶、拉取全部寫不進去時不帶）；main 上 4 個失敗，第一版下「全部寫不進去」那個失敗。`dayCycle` 加 1 個（存回答時帶 `morningAnswer`，main 上失敗）。變異測試 6 種都抓到（不比紀錄、每次 `saveUser` 都記、改回推斷、拉取不動重置日期、拉取記下拉到的日期、拉取不留回答）。

- [x] **BUG-260** #408 獨立 review 的 P3：空間不足時早晨的回答沒有上傳、拉取期間回答被拉到的舊狀態蓋掉、只有畫面出錯也說儲存失敗（2026-12-19；v1.42.94）
  - P3-1（BUG-259 造成的退步）：空間不足時 `saveEnergy` 存不進今天的重置，但照樣上傳今天的精力那一列；`holdsTodaysMorningState` 只看存著的精力（昨天），把回答的 `morning_state` 拿掉，server 變成今天的精力配舊的狀態。現在 `saveEnergy` 記下這個頁面為每個帳號最後存的 `lastResetDate`（`_resetDateSavedHere`，存進快取與否），是今天也算。
  - P3-2 Q2（之前就有）：這台自己的拉取進行中回答，拉到的個人資料（回答之前讀的）寫進快取蓋掉回答，BUG-218 卻留下今天的精力，下一次存個人資料就把舊的狀態當作今天的推回去。現在 `saveUser` 改變早晨狀態時記下一筆紀錄 `{ token, morningState, at }`（`morningAnswerSavedHere`，與 BUG-218 的 `energySavedHere` 相同：存在 localStorage 讓這台的每個分頁都看得到，再加上這個頁面記在記憶體裡的，存不進時也算），`loadFromRemote` 在拉取開始之後紀錄變了時留著紀錄裡的回答（兩筆都變了取較晚的）。
    - 沒有用「BUG-218 留下精力」當條件：精力等上傳（例如另一台較晚回答、這台的精力那一列沒送成）時，那樣會把另一台較晚的回答蓋回去。
    - 也沒有用「快取的 `morningState` 和拉取開始時不同」（#409 Codex review P3，第一版的做法）：另一個分頁的拉取也會寫它，會把那個分頁讀到的較舊回答當作這台的回答留著。
    - 回答取自紀錄，不是快取的 user（#409 Codex review 第二個 P3）：空間不足時 user 寫不進快取，快取還是舊的回答，留著它會蓋掉拉到的正確回答。
  - P3-2 Q4 與文件：提案第 6 節記下這兩個修正，以及剩下的時間窗（精力那一列先送到的兩個請求之間；個人資料上傳失敗、精力成功時延長到下一次同步）；「上面兩種都不再發生」改成說明是哪兩種。
  - P3-3：早晨視窗的 handler 把儲存（`saveUser`、重置、依回答推算）和重畫（`updateHeader`、`renderPage`）分成兩個 try，重畫出錯只記 log，不再說「今日狀態儲存失敗」。
  - 測試：`tests/integration/bug260-morning-answer.test.js`（8 個，真的 `storage.js`：空間不足時回答照樣上傳、昨天存的重置今天不算、拉取期間回答留著且下次送出、另一個分頁在拉取期間回答也留著、另一個分頁的拉取寫進較舊的狀態不算回答、回答寫不進快取時留著回答、都存不進時取較晚的回答、拉取期間只用了精力仍拿拉到的狀態；main 上 2 個失敗，第一版的做法下「另一個分頁的拉取」那個失敗，第二版下「寫不進快取」那個失敗）；`dayCycle` 加 2 個（別的帳號拒絕時不提示、只有重畫出錯時不提示），storage mock 補上 `getUser`（之前缺它，呼叫丟錯被唯一的 catch 接住，「只是被拒絕」的測試數到的是錯的提示），並檢查空間不足提示的文字。變異測試 8 種都抓到（不看這個頁面存的、不看日期、拉取不留回答、以 BUG-218 留下精力為條件、紀錄不存進 localStorage、`saveUser` 不記紀錄、不取較晚的、紀錄存舊的回答）。

- [x] **BUG-259** 個人資料整列上傳會把較早一天的 `morning_state` 寫回，BUG-257 之後它是每台推算精力的基準（#407 獨立 review P2-1 的剩餘部分與複審；2026-12-19；v1.42.93）
  - 問題：一台裝置在新的一天第一次從快取開機（`processYesterdayStreak` 存 user），或瀏覽器在背景還原分頁時，整列上傳它記憶體裡昨天的早晨狀態，蓋掉另一台今天早上的回答。其他裝置每次拉取都以昨天的基準推算精力，直到這台回答（可能數小時）；其中一台若在這段時間存了個人資料，會再推回去，錯到隔天，而 app 裡沒有其他地方能改早晨狀態。
  - 修正：`upsertProfile` 只在 `holdsTodaysMorningState(ownerId, user)` 時帶 `morning_state`：存著的帳號就是上傳的帳號，而且它存著的精力 `lastResetDate` 是今天（user 的 `newDayHour`，與 `eToday()` 相同）。這台回答早晨視窗時，個人資料的上傳在它的 await 之後才組這一列，那時重置已經存好，所以回答照樣送出；拉到回答那台的重置時，個人資料也是那時拉到的。其他情況拿掉 `morning_state`，server 保留原本的（新的一列用欄位預設 'normal'）。不改 schema。
  - 早晨視窗儲存失敗的提示原本叫使用者「稍後在設定中調整」，設定裡沒有這個選項；改成「重新開啟 app 時若再詢問，請再選一次」（今天的重置沒存到時，下次開啟會再問）。
  - 提案（[`docs/bug-257-energy-from-sessions.md`](docs/bug-257-energy-from-sessions.md)）第 6 節依 #407 複審 P3-1 補上時間窗與無法更正兩點，並記下這次的修正與剩下的時間窗（回答那台的精力那一列比個人資料先送到時，兩個請求之間）。
  - 測試：`tests/integration/bug259-morning-state.test.js`（6 個，真的 `storage.js`：新的一天從快取開機不帶、回答之後帶、拉到今天的重置後帶、離線到隔天才送不帶、`newDayHour` 之前仍是前一天、別的帳號或沒有快取不帶；main 上 4 個失敗）；e2e `tests/e2e/bug259-morning-state.test.js`（兩台裝置，main 上失敗：`expected "tired", received "good"`；`openDevice` 可傳 `cache.user`／`cache.energy`）；`dayCycle` 的儲存失敗測試檢查提示文字。既有的欄位對照測試（`storage-mapping`、`storage`）改成存著今天的重置，仍逐欄檢查 `morning_state`。

- [x] **BUG-257C** 精力由當天的 session 推算（BUG-257 的實作，[`docs/bug-257-energy-from-sessions.md`](docs/bug-257-energy-from-sessions.md)；2026-12-19；v1.42.92）
  - 新模組 `pwa/js/energyFromSessions.js`：`deriveCurrentEnergy(energy, sessions, morningState)`。基準是早晨視窗的 100／90／75（表從 `dayCycle` 搬來共用；沒有是 normal、不認得的是 90，與以前相同，`constructor` 之類的 key 不再讀到原型），加上 `date >= lastResetDate` 的 session，依完成的時間點（`Date.parse`，server 回的是 `+00:00`）、相同時依 id，先扣後加、每步停在 0 與 `maxEnergy` 之間。`lastResetDate` 不是日期時回傳 `null`，呼叫端照舊。
  - 用在：完成（`commitSession`，`_energyDeltaApplied` 照舊記這筆自己的影響）、撤銷（`targetEnergyCurrent` 照舊記進刪除紀錄）、早晨重置、重新讀 central state 之後（`refreshCanonicalStateAndReconcilePersonalSpaceV2`：開 app、每次同步、設定頁的手動同步；和快取的不同時才存、才上傳）。推算用 storage 的 session 清單（另一個分頁的只在快取裡，BUG-210），完成時補上這筆、撤銷時拿掉這筆。`storage.js` 不改。
  - 測試：`tests/unit/bug257-energy-from-sessions.test.js`（21 個：基準、`null`、日期過濾、順序與停住、時間的寫法、id 決勝、上限、settle 與 controller）；`sessionFlowRules` 加 7 個（另一個分頁與裝置的、快取存不下的、停在 100 的、撤銷當作沒做過、撤銷時快取還有它、撤銷昨天的、沒有重置日期照舊）；`dayCycle` 加 1 個（重置算進今天已有的）；e2e `tests/e2e/bug257-energy-from-sessions.test.js`（兩台裝置，main 上失敗：`expected 82, received 86`）。
  - 既有測試的調整：`sessionFlowRules` 的精力規則測試改成沒有重置日期（照舊的算法，推算另外測）；`settings`、`personalSpaceV2Controller` 的測試資料改成 session 解釋得了精力（原本今天已重置、沒有消耗卻是 64、70）；四個檔的 storage mock 加 `getSessions`。
  - 變異測試 17 種都抓到（不排序、`>=` 改 `===`、不停在 0、不停在上限、沒有 `null`、controller 不推算、完成用頁面的清單、撤銷留著那筆、存不下時不補、重置不推算、沒有 id 決勝、時間以字串比、相同仍存、差值用記憶體的、基準以原型讀、撤銷不推算、沒有 user 也推算）。
  - 驗證：vitest 185 個檔、3778 個測試；lint；相關 e2e 19 個檔、95 個測試；PS-243 延後載入預算 +44 B（剩 567 B，新模組不在 `js/personalSpace/` 下不計）。
  - #407 獨立 review（P1 0、P2 1、P3 3）之後的修正（提案第 7.2 節）：
    - P2-1：早晨視窗在拉取帶來另一台今天的重置之後才回答，`resetEnergyIfNewDay` 不做，精力停在別的基準。改成回答之後一定以回答的狀態推算、不同時才存（`dayCycle.js` 的 `rebaseEnergyOnMorningAnswer`）。
    - P3-1：重新讀 central state 在拉取之前就推算，從快取開機（新的一天）會上傳 `{current_energy, last_reset_date: 昨天}`，蓋掉另一台今天的重置。改成只在 `lastResetDate` 是今天（使用者的 `newDayHour`）時推算；`settleEnergyFromSessions` 可傳 `{ today }`。
    - P3-2：提案第 4.2、6、7.1、8 節與程式對齊。
    - P3-3：補測試：`dayCycle` 2 個（今天已重置之後才回答、回答不改變時不存）；`bug257-energy-from-sessions` 3 個（不是今天的不推算、預設的今天依 `newDayHour`、controller 從快取開機不上傳），controller 的測試固定時間。拿掉各個修正時新測試都會失敗。
    - P2-1 的剩餘部分（另一台在這台回答之前拉到舊的 `morning_state`，又整列推回去）記為 BUG-259（v1.42.93 已修，見上）。
  - 留下的（提案第 6 節）：基準依賴整列同步的 `morning_state`（BUG-259，v1.42.93 已修）；`last_reset_date` 仍可能被較舊的裝置寫回（BUG-258，Backlog）；空間不足時這個頁面更早存不進快取的 session 不算；舊版 client 過渡期照舊整列覆寫。

- [x] **BUG-257** 精力（energy）在兩台裝置之間以整列覆寫：提案（2026-12-19，使用者：「寫 energy 提案」「提案後 自我檢視 然後開始實作」）
  - 提案：[`docs/bug-257-energy-from-sessions.md`](docs/bug-257-energy-from-sessions.md)。精力是可以從已同步資料算出的衍生值：那天早上的基準（`morning_state`）加上 `date >= lastResetDate` 的 session，依完成時間逐筆扣加、停在 0 與 100。兩台裝置拉到同樣的 session 就算出同樣的數字；`energy` 那一列只留給舊版 client。
  - 選 B（推算）而不是照抄 BUG-207 的事件帳本：不改 schema、沒有 production 步驟；精力每天都會碰到 0 與 100，server 依收到順序加總的結果會和畫面不同。
  - 自我檢視改了 5 處草稿：推算不放進 `storage.js` 的拉取（十幾個整合測試與 BUG-210～255 的路徑都不動），改在 app 層；日期過濾用 `>=`（還沒做今天的早晨重置時照舊扣昨天的精力）；`lastResetDate` 為空時照舊；放在 `refreshCanonicalStateAndReconcilePersonalSpaceV2`（設定頁的手動同步不經過 `loadStateFromStorage`）；用 storage 的 session 清單（另一個分頁完成的只在快取裡）。
  - 實作：BUG-257C（Next）。依使用者「核准項目先做建議的做法」直接實作；行為改變列在提案第 5 節。

- [x] **BUG-255** #387 獨立 review 的 P3：拉取送出的刪除等另一個分頁的上傳時，整個拉取最多卡 10 秒；BUG-253 依賴的兩個條件沒有測試；BUG-253 Done 的「留下的」第二點不成立（2026-12-19；v1.42.91）
  - P3-3（卡住）：拉取對這個頁面沒在上傳的 session，在寫入任何東西之前就等它的刪除。另一個分頁正在上傳那一筆時，刪除等 BUG-253 的鎖，最多 10 秒，這段期間拉取什麼都不寫（review 的 probe：9,999 ms 時快取仍是舊的 50）。要刪除紀錄裡有一筆未確認的，而另一個分頁的上傳卡住。
  - 修正（`storage.js` 的 `loadFromRemote()`，照 review 的建議）：拉取送出的刪除一律不在主要路徑等，和這個頁面自己在上傳的那些（#383 review）一樣放進 `backfilled`，同步結果在它們之後才讀。寫入不依賴它們：撤銷的 session 由開始時讀的刪除紀錄排除，補傳前 BUG-211 再讀一次。刪除失敗照舊不影響拉取（以前由主要路徑的 `allSettled` 吞掉，現在每一個都 `.catch`），留在紀錄裡、計入同步結果，下一次拉取再送。
  - P3-1（測試缺口）：刪除在拿到鎖之後才檢查帳號（先檢查再等的話，等鎖期間登出或換帳號，刪除仍會送出並回報確認：RLS 下刪掉 0 列，紀錄被清掉，那一筆回到原帳號）；上傳在 `saveSessions()` 裡同步要鎖。
  - P3-2（文件）：BUG-253 Done「留下的」第二點描述的情況不存在，已更正（review 的 probe：拉取停在送另一筆的刪除時另一個分頁撤銷，紀錄保留或已清掉都不補傳）。這次修正之後刪除不再擋在補傳之前，結論不變：補傳之前讀到撤銷就不補傳，之後才撤銷的，刪除等補傳的鎖。
  - 補充：BUG-253 的 duplicate key 說明補上「同步結果顯示失敗一次」；e2e README 記下 bug253 的 e2e 走的路（另一個分頁重新載入時的補傳、23505）：刪除不要鎖由整合測試抓，整段要在 10 秒的鎖等待內完成。
  - 停止規則（照 BUG-240）：這條 session 鎖的路徑，之後的 review 再出現的 P3 記進 Backlog，不再立刻開 PR。
  - #404 的獨立 review：沒有 P1、P2；不等刪除沒有呼叫端依賴（開機、快取使用者同步、重新連線都在 `backfilled` 之後讀，設定頁的手動同步不讀同步結果）；拉取在送出刪除之後 throw 時安全（probe：換帳號時刪除在鎖裡什麼都不送，切回後下一次拉取送出）。2 個 P3 記在 Backlog 的 BUG-256。
  - 測試：`tests/integration/bug253-session-cross-tab.test.js` 加 5 個（共 13 個），main 上 1 個失敗：拉取立刻寫入，刪除等那個上傳回應才送，同步結果在它之後才讀。在 main 上就對的 4 個用來抓變異：上傳同步要鎖；登出、換帳號時刪除在鎖裡檢查帳號、什麼都不送；伺服器拒絕刪除時拉取照樣結束、計入同步結果、下一次拉取再送。
  - 變異測試 5 種都抓到：刪除在等鎖之前檢查帳號、上傳在 await 之後才要鎖、刪除又在主要路徑等、刪除不放進 `backfilled`、刪除沒有 `.catch`。
  - 既有測試的調整（行為不變）：`bug211-pull-races` 有一個測試借「拉取正在送刪除」停在寫入之前，改成停在寫入前的帳號檢查（拿掉補傳前重新讀待送清單，它照樣失敗）；它和 `storage.test.js` 各有一個在 `loadFromRemote()` 一回來就檢查刪除的結果，改成等 `backfilled`（app 也是這樣讀同步結果）；刪除失敗的警告文字統一。全部 184 個檔、3749 個測試通過；e2e（bug253、bug211、bug210、bug207c、bug225、test201、test202、flows）46 個通過。

- [x] **PRO-014E3** 移除舊的 `leaderboard_view`（migration 022 與測試；production 套用是 PRO-014E3A；2026-12-13；v1.42.90）
  - 依提案 §9 第 11 點（E2 上線一個月後，E2 是 v1.41.18、2026-11-13）。擁有者 2026-12-13 說「繼續做其他能做的開發工作」；套用到 production 另行核准。
  - 022：`DROP VIEW IF EXISTS public.leaderboard_view;`，不加 CASCADE（有物件依賴時失敗，而不是一起刪掉；本機沒有）。只鎖 view 本身（本機以 `pg_locks` 看過，不鎖 profiles 與 sessions）。與 020、021 沒有依賴。
  - 影響：E2 之後的 client 不讀這個 view（`pwa/js` 裡沒有，單元測試鎖住）；更舊的 client 排行榜顯示「無法載入排行榜」，PWA 更新後就好。資料、`display_name`、`get_leaderboard()` 都不變。
  - 測試：`tests/database/pro014e3.test.sql`（view 不在、022 可重複執行、`get_leaderboard()` 的欄位與權限不變、已登入照常看到排行榜而不公開的人不在、已登入與未登入讀 view 都只得到「找不到」）；在沒有 022 的資料庫上失敗。`pro014e3.rollback.sql` 演練過：回滾後 `infra110`、`pro014e` 通過，再套 022（兩次）後 `pro014e3` 通過。`infra110` 與 `pro014e` 測的是移除之前，`run.sh` 新增 `-- run.sh: migrations before NNN`，只套用編號較小的 migration（沒有這行時 `infra110` 在 022 之後失敗）。單元：`leaderboardViewDropSql.test.js` 3 個。

- [x] **INFRA-120** 開發用套件更新到 `package.json` 範圍內的最新版（2026-12-13；不改 app，不升版）
  - `npm update`，只改 `package-lock.json`：@playwright/test 1.65.1 → 1.66.0、vitest 與 @vitest/coverage-v8 5.0.5 → 5.1.2、eslint 9.39.4 → 9.39.5、fake-indexeddb 6.2.8 → 6.2.9、jsdom 29.0.2 → 29.1.1，以及它們的間接依賴。app 用的 pixi.js、supabase-js、jspdf、html2canvas 是精確版本，沒有改；部署的檔案不變。
  - 沒做的（major，要另外評估）：eslint 10（npm 已標示 9.x 不再支援）、jsdom 31。
  - 測試：lint、vitest 全部通過（183 個檔、3741 個）；e2e 由 CI 以 Playwright 1.66 的 Chromium 執行。

- [x] **INFRA-119** `npm audit` 的 critical／high：開發用的間接依賴 cross-spawn 與 dompurify（2026-12-13；不改 app，不升版）
  - cross-spawn 7.0.6 → 7.1.2（eslint 的依賴；critical：Windows 上執行 batch 檔時的指令注入）、dompurify 3.4.17 → 3.5.1（jspdf 的依賴；high：`SAFE_FOR_TEMPLATES` 被繞過）。以 `npm audit fix --package-lock-only` 只改 `package-lock.json`，不改 `package.json`，沒有 major 升級。
  - 部署的檔案不變：app 從 cdnjs 載入 jsPDF（`export.js` 與 CSP 寫死 4.2.1），也沒有用 `html()`（只把 canvas 截圖交給 `addImage`），不會用到 DOMPurify；cross-spawn 只在開發與 CI。之後 `npm audit` 為 0。
  - 測試：`npm ci` 後 lint 與 vitest 全部通過（183 個檔、3741 個）。

- [x] **BUG-242** 兩個分頁同時拉取、都在對方拿掉選擇之前讀到帳號專屬的快照：舊的「不上排行榜」選擇送出兩次（#373 的獨立 review，probe R240-C、R240-C2，2026-12-09；同類的競態 main 上就有；P3；2026-12-13；v1.42.89）
  - R240-C：這頁從全域快照拉取，另一個分頁把它搬進帳號專屬的 key、從那裡拉取：BUG-240 之後送 2 次（main 1 次）。R240-C2（兩個分頁都從帳號專屬的 key 拉取）：main 與 BUG-240 都送 2 次。
  - 多送的是同一個 `is_public=false`：最壞是把兩次送出之間剛選的「上排行榜」改回去，不會讓人在不願意時公開。
  - 修正（`storage.js` 的 `loadFromRemote()`，照方向）：送出快照裡的選擇、送出自己 key 裡的選擇，兩處的「判斷＋送出＋清掉」都在 `withOptOutLock()`（Web Locks `orbit-leaderboard-opt-out:<id>`，獨佔）裡做，判斷在拿到鎖之後才讀。鎖裡不再拿別的鎖；沒有 Web Locks 或等超過 10 秒時照舊不鎖（`withLock()`）。
  - 接受：舊版本的分頁不拿這個鎖，和新版本的分頁同時拉取時仍可能送兩次（多送的是同一個 `is_public=false`）。
  - 擁有者 2026-12-13 回覆「1 4 ok」，解除 BUG-240 的停止規則，開 PR。
  - 測試：`tests/integration/bug242-optout-cross-tab.test.js` 6 個，main 上 3 個失敗：R240-C2、R240-C，以及選擇存在自己 key 時兩個分頁都讀到；在 main 上就對的 3 個：一個分頁、沒有 Web Locks、送出失敗後下一次拉取再送。兩處的鎖拿掉各自被測試抓到。

- [x] **BUG-241** 從 v1.21 的全域快照送出、送出選擇期間它才被搬進帳號專屬的 key：搬過去的那一份留著，下一次拉取再上傳一次舊的值（#373 的獨立 review，probe R240-B，2026-12-09；main 上也是，BUG-240 只修了上傳期間搬走的；P3；2026-12-13；v1.42.88）
  - `storedKey` 在送出選擇（`await sendLeaderboardOptOut()`）之前決定；送出期間同步狀態讀取搬走全域的，清掉時仍看全域的 key（已不在）。
  - 下一次拉取再上傳那一份：另一台裝置期間寫入的值被蓋回（probe：total_xp 500 → 100）。BUG-207C 之後 XP 不再整列上傳，剩其他欄位。
  - 條件很窄：v1.21 預覽版留下的全域快照、key 存不下、時間點剛好，還要另一台裝置在兩次拉取之間改動。
  - 修正（`storage.js` 的 `loadFromRemote()`，照方向）：要清的 key 在送出選擇之後以同一條規則重新決定（`heldIn()`）；送出前判斷選擇是否還在，照舊用送出前的 key。
  - 擁有者 2026-12-13 回覆「1 4 ok」，解除 BUG-240 的停止規則，開 PR。
  - 測試：`tests/integration/bug227-legacy-opt-out-storage-full.test.js` 加 2 個：送出選擇期間才搬走的清掉，下一次拉取不再上傳（另一台裝置的 total_xp 500 留著；main 上失敗）；期間被新的儲存取代的留著，由下一次拉取送出。

- [x] **BUG-237** BUG-228 的取代遇到連續兩次存不下：帳號專屬的 key 存不下，存了 30（上傳進行中）又存 20（上傳失敗），全域快照是 20；30 的上傳確認時清掉了全域的 20，伺服器與快取都是 30，20 遺失（#370 的獨立 review，probe R10，2026-12-08；main 上 20 從來沒存下，結果一樣；只影響執行過 v1.21 預覽版的裝置；P3；2026-12-13；v1.42.87）
  - 情況：`settleOwnerPendingSnapshot()` → `dropOwnersLegacySnapshot()` 假設全域快照比之後寫的都舊；`replaceOwnersLegacySnapshot()` 寫進去的全域快照可能比確認的那一份新。`loadOwnerPendingSnapshot()` 有帳號專屬的快照時清掉全域的，也是同一個假設。
  - 修正（`storage.js`，照方向）：`replaceOwnersLegacySnapshot()` 寫進去的全域快照帶 `replacing: true`。`settleOwnerPendingSnapshot()` 把確認的那一份傳給 `dropOwnersLegacySnapshot()`：帶標記、又不是送出的那一份（`isSnapshotAsSent()`，比較時不看標記）就留著，由下一次拉取送出、清掉。原本的 v1.21 快照（沒有標記）照舊清掉；帳號自己的 key 寫成功時照舊清掉；`loadOwnerPendingSnapshot()` 搬到帳號自己的 key 時拿掉標記。帶標記存不下時（標記讓它比舊快照大），照舊不帶標記存，由這個頁面在記憶體裡記得它是這次儲存寫的（#397 review）。之後的儲存連全域快照都存不下時，這個頁面記得全域快照比它舊，確認時照舊清掉（#397 review）。`reloadOnlyForm` 也不看標記，帶標記的「只為重新開啟而帶總 XP」快照照舊不送總 XP（#397 review）。
  - 接受：`loadOwnerPendingSnapshot()` 有帳號專屬的快照時仍清掉全域的，帶標記的也一樣。帶標記的全域快照和帳號專屬的快照同時存在，只發生在帳號專屬的 key 存下一個較舊的、之後又存不下的時候，而帳號專屬的 key 寫成功時全域的已經清掉；同一個頁面由 BUG-246 的記錄、重新開啟後由 BUG-238 的紀錄送出較新的。可能碰到的情況從程式碼推斷，沒有在瀏覽器重現。
  - 測試：`tests/integration/bug237-legacy-replace-confirm.test.js` 10 個，main 上 3 個失敗：較舊儲存的確認之後，下一次拉取送出較新的能量、個人資料，以及沒有空間放標記時的能量。在 main 上就對的 4 個：較新儲存自己的確認清掉全域快照；原本的 v1.21 快照照舊清掉；空間足夠後搬到帳號自己的 key、存成儲存寫的樣子；帳號自己的 key 存得下之後全域快照清掉；沒有空間放標記時，較新儲存自己的確認照舊清掉；較新的儲存哪裡都存不下、上傳成功時，全域快照清掉（帶標記或不帶）。`bug207c-xp-events` 加 1 個：快照寫進全域 key 時，這頁的上傳照舊不送總 XP。

- [x] **BUG-238** 這個帳號較新的待同步快照（個人資料、能量）覆寫不了較舊的那個時（空間不足），較舊的留著，拉取送出它，伺服器與快取回到較舊的值，較新的遺失（#370 的獨立 review，probe R9，2026-12-08；main 上原本就有；P3；2026-12-13；v1.42.86）
  - 情況：能量 40 的上傳失敗，快照存著 40；之後存 30，快取寫得進去、快照覆寫不了。拉取送出 40，再讀回 40，30 遺失。
  - 和 v1.21 無關（BUG-228 只處理全域快照）。和 BUG-232 同一類：空間一直滿時，較新的修改只在頁面上。
  - 更新（2026-12-10，BUG-251 時以 probe 確認）：同一個頁面已由 BUG-246 修好（v1.42.71：拉取以較新的取代較舊的送出，送出後較舊的移除）。剩下重新載入之後：記憶體裡的記錄沒了，拉取仍送較舊的（40），較新的（100）遺失。
  - 「先移除再寫一次」幫不上：瀏覽器以取代後的大小計算配額，覆寫不了的，移除後再寫也寫不進去；只移除較舊的，拉取就什麼都不送、讀回 server 的值，較新的一樣遺失。要記下「已過期」本身也要寫入。和 BUG-232 一樣屬於空間一直滿的情況。
  - 修正（`storage.js`）：「先移除再寫一次」與「標記過期」都要多寫一次較大的內容；改成每次 `saveUser()`、`saveUserAndSync()`、`saveEnergy()` 另外記下（`profileSavedMarks:<id>`、`energySavedMarks:<id>`）這次儲存的序號（比之前記下的都晚，不只依時鐘），以及它實際寫進快取、快照的內容的指紋（FNV-1a）。這筆紀錄固定大小，第一次之後的覆寫不多佔空間，空間不足時也寫得進去。拉取時（`recoverUnstoredSnapshot()`）：這頁沒寫過這個 key、帳號自己的 key、快取的序號比快照的晚、兩者的指紋都和現在存的一樣，就把快取的值當作這頁存不下的那份放回 BUG-246 的紀錄，照 BUG-246 送出、之後移除較舊的；個人資料照 `writeProfileSnapshot()` 帶上總 XP 與 legacy opt-out。
  - 接受：記號不放進快取的值本身（快取的 user、energy 到處被讀）。第一次寫這筆紀錄時空間就已滿，就沒有紀錄，照舊送出已存的快照。快取或快照之後被別的寫過（拉取、其他版本、只存在本機的 `saveUserLocal()`）時指紋不符，也照舊。這頁自己寫過這個 key 時以這頁記憶中的為準（BUG-246、BUG-250）。
  - 測試：`tests/integration/bug238-older-snapshot-after-reload.test.js` 11 個，main 上 5 個失敗：能量、個人資料（`saveUser`、`saveUserAndSync`）重新開啟後拉取送出較新的、較舊的移除；已存的快照帶總 XP 時送出的也帶；以位元組計算空間時也一樣。在 main 上就對的 6 個：快取較舊時送快照；快取沒有記號、快照之後被其他版本寫過、快取之後只在本機寫過時送快照；另一個帳號的快取不採用。

- [x] **BUG-229** 較舊儲存的刪除確認，拿掉同一個任務較新、還沒確認的刪除：兩次刪除之間同一個 id 被重新上傳時，任務復活（#363 的獨立 review，probe P-REORDER-SAMEID，2026-12-08；main 上對沒有快照的儲存原本就有，v1.42.58 擴大到帶快照的儲存；P3；2026-12-13；v1.42.85）
  - 順序：S1 刪除（帶快照）→ S2 以同一個 id 加回 → S3 再刪除（快照存不下、刪除失敗）→ S1 的確認最後到達。`forgetConfirmedTaskDeletes()` 只看 id，拿掉 S3 記住的刪除；之後的拉取不送，伺服器留著 S2 上傳的任務。全部沒有快照時 main 上也一樣（probe P-REORDER-SAMEID-NOSNAP）。
  - app 沒有任務刪除的復原、沒有匯入，id 都是 `uid()`：只有另一個分頁或裝置編輯這裡已刪除的任務時才可能碰到（從程式碼推斷，沒有在瀏覽器重現）。
  - 修正（`storage.js`，照方向）：每次 `saveTasks()` 取一個遞增的序號；`keepUnstoredTaskChanges()` 記住的刪除帶著記下它的那次儲存的序號（`_unstoredTaskDeleteSeqs`；已記住的刪除被之後的儲存再記一次時保留原來的序號）。`forgetConfirmedTaskDeletes()` 多一個送出時的序號：儲存的確認傳那次儲存的序號，`loadFromRemote()` 傳送出前最後一次儲存的序號；序號較晚的刪除不拿掉。
  - 接受：只改記在這頁記憶中的刪除；快照裡的刪除仍照 BUG-231 的紀錄與 `deletedIds` 處理。較晚記下的刪除如果其實是同一次刪除（之間沒有加回），只是多送一次，伺服器本來就沒有那列。
  - 測試：`tests/integration/bug229-delete-confirm-order.test.js` 8 個，main 上 5 個失敗：下一次同步、下一次儲存仍送出較新的刪除（S1 沒有快照、有快照）；同步送出記住的刪除（記憶中的、快照中的）期間加回、再刪除。在 main 上就對的 3 個：送出它的儲存確認後忘掉；同步確認後忘掉；之後的儲存再記一次同一個刪除時第一次的確認仍算數。

- [x] **BUG-230** 伺服器一直拒絕的任務（例如違反 CHECK）：待同步快照一直帶著它，之後每次拉取都在送出快照時失敗；同一個快照裡的其他修改也上傳不了，使用者看不到它、也刪不掉（#363 的第三次獨立 review，probe P-F-POISON-UNLISTED，2026-12-08；v1.42.58 起；P3；2026-12-12；v1.42.84）
  - 情況：頁面讀過沒有它的清單之後，`saveOwnerPendingTasks()` 把快照裡清單沒有的任務留著（BUG-222，避免遺失）；`loadFromRemote()` 先送出快照，upsert 失敗就中止。v1.42.57 以前，下一次儲存就把它丟掉（任務遺失），拉取恢復。
  - 找不到實際會被永久拒絕的任務：名稱有 maxlength 30、欄位是列舉值、id 由 `uid()` 產生。BUG-150 是同類的先例。
  - 修正（`storage.js`，照方向）：`loadFromRemote()` 送出快照（與這頁只記在記憶中的修改）時改用 `upsertTasksKeepingRefused()`：伺服器拒絕資料本身（`refusesRows()`：Postgres 的 22、23 類錯誤，資料錯誤與違反約束）時逐一上傳，接受的照常確認；拒絕的留下，同步繼續。快照沒被別的分頁改過時，`keepOnlyRefusedTasks()` 把它改成只剩被拒絕的任務；它們在等著上傳的 id 裡，同步寫回清單，使用者看得到，可以修正（之後的儲存上傳）或刪除（刪除送出、快照清掉）。離線、權限（RLS，42501）、schema 或其他錯誤不算拒絕，照舊中止同步。
    - #394 Codex P2：逐一上傳期間，這頁的儲存刪除了其中一個任務（刪除已確認），逐一上傳仍從同步讀到的舊清單送出它，任務復活。現在每一個上傳前先確認它仍照讀到時那樣等著（快照沒被改過；這頁記住的修改仍是同一個），不是就中止同步（和其他失敗一樣），現在等著的由下一次同步送出。
  - 接受：被拒絕的任務在清單上和其他任務看起來一樣，沒有標出「伺服器拒絕」（要的話是 UI 的另一件事）；之後每次同步都再送它一次。儲存的上傳仍整批送出，被拒絕時這次儲存的其他修改等下一次同步。找不到實際會被拒絕的任務（見上），測試以假伺服器拒絕名稱為 `bad` 的列。
  - 測試：`tests/integration/bug230-rejected-task-isolated.test.js` 12 個，main 上 8 個失敗：同步上傳其他修改並完成；被拒絕的出現在清單、單獨等著；刪除後清掉；修正後上傳；之後的同步照樣完成；只記在這頁記憶中的也一樣；逐一上傳期間這頁刪除（快照、記憶中的）的不再上傳（#394 review，main 上不逐一上傳，逾時失敗）。在 main 上就對的 4 個：離線（有、沒有刪除）時中止、不逐一重送；權限錯誤時中止；沒有被拒絕時只上傳一次。

- [x] **BUG-231** 另一個分頁刪除了任務，它的快取寫入成功、待同步快照寫入失敗（墓碑沒記下），刪除已確認：這頁快照裡等著的同一個任務，之後的儲存或拉取把它再上傳，任務復活（#363 的第三次獨立 review，probe P-F-XTAB-DELETE-SNAPFAIL-SAVE／-PULL，2026-12-08；拉取的路徑 main 上原本就有，v1.42.58 擴大到儲存；P3；2026-12-12；v1.42.83）
  - 情況：這頁的快照帶著 T 的修改。另一個分頁刪除 T，快取寫入成功、快照寫不進去，刪除送出並確認。之後這頁的拉取送出快照裡的 T（main 上就這樣）；v1.42.58 起，這頁的儲存也把快照裡清單沒有的 T 留著，一樣送出。伺服器上 T 復活，之後的拉取把它帶回各裝置。
  - 只靠空間不足幾乎碰不到：那次儲存的快取與快照寫入都是變小（拿掉 T 的內容、多一個 id），很難只有快照寫不進去。
  - 可能碰到的情況（從程式碼推斷，沒有在瀏覽器重現）：刪除的那個分頁同時帶著之前存不下的修改（這次一起寫進快照、快照變大），或寫入因空間以外的錯誤失敗。測試以讓快照的寫入失敗來重現。
  - 修正（`storage.js`）：快照寫不進去時，被刪除、而存著的快照裡等著上傳的任務 id，另外記在 `taskSyncDeleted:<帳號>`（`rememberTaskTombstones()`，很小）。`saveTasks()` 與 `loadFromRemote()` 讀快照前先 `foldTaskTombstones()`：把它們移出快照的 `value`（與 `aheadOfCache`）、加進 `deletedIds`，寫入成功後清掉那個 key（另一個分頁之後記下的 id 留著）；沒有存著的快照時直接清掉。之後照一般的刪除記錄送出，確認後清掉快照。
    - #393 Codex P2：移進快照的寫入失敗、同一次儲存的快照寫入卻成功時，記錄留著，下一次移進快照時把這次儲存在刪除之後又改的同一個任務移除、送出刪除，修改遺失。現在 `saveOwnerPendingTasks()` 寫快照時也套用記錄（當成快照自己的刪除記錄：這次清單仍有的任務是活的，留著），寫入成功後清掉記錄。
  - 接受：移進快照的寫入與儲存的快照寫入都失敗、之後的同步移進快照也失敗時，記錄留著，那次同步仍會送出快照裡的任務。另一個分頁在刪除之後又改了同一個任務（它的清單仍有它）時，照舊以修改為準，任務上傳（與一般的修改與刪除交錯相同）。
  - 測試：`tests/integration/bug231-delete-tombstone-cross-tab.test.js` 12 個，main 上 9 個失敗：這頁的儲存（刪除前、後讀的清單）、另一個分頁再儲存、這頁的同步都不再上傳；離線時任務在這裡仍是刪除、上線後刪掉；快照裡等著的其他任務照舊上傳；移進快照的寫入失敗時，這頁在刪除之後又改的留著並上傳、沒改的不上傳（#393 review），另一個分頁的清單也寫不進去時一樣不上傳。另外 3 個：快照寫得進去、或快照沒有那個任務時不另外記；別的帳號的記錄不套用。

- [x] **BUG-232** 空間一直滿時，拉取期間的改名仍在下一次儲存遺失：拉取自己寫快取也寫不進去，app 讀到舊版本，下一次儲存以快取目前的版本重送記住的修改（#369 的獨立 review，probe P-R6；main 上也是；2026-12-12；v1.42.82）
  - 情況：BUG-223 讓拉取寫回這頁記住的修改，但寫回的清單和剛失敗的那次儲存差不多大，空間仍滿時一樣寫不進去。app 重讀快取的舊版本；`saveTasks()` 對快取從沒存下的記住修改，送出 `merged` 裡的版本（「sent again, in their current version」），也就是舊名，改名遺失，伺服器與快取都是舊名。
    - 只有快取寫不進去、快照存下時也一樣（補測試時找到）：快照的值由 `saveOwnerPendingTasks()` 從清單（`merged`）重建，記住的修改以清單的舊版本寫進快照並上傳。
  - 修正（`storage.js`，方向一）：重送記住的修改（這次儲存沒改它）時，快取裡這個任務仍是記下時的那個版本（BUG-234 的 `_unstoredTaskCacheRows`，現在記列與 BUG-235 的標記；BUG-234 的寫回只比較列），送記住的版本，疊在清單的版本上；快照存下的修改照快照現在的版本（另一個分頁可能在快照裡又改過），快照已經沒有它時照清單的。快取的版本不同（另一個分頁之後存下較新的）時照舊送清單的。
    - #392 Codex P2：只比較列時，另一個分頁改了又改回原本的列（快取寫得進去、加上標記，快照寫不進去），會被當成沒動過，送出快照較舊的改名。現在連標記一起比較（`sameCacheVersion`）。只有快取與快照都寫不進去時，另一個分頁不知道這頁的修改、不加標記，改回原本的列仍會被當成沒動過（與 BUG-234 接受的情況相同）。`saveOwnerPendingTasks()` 寫快照時，這次送出的任務照 `changed` 裡的版本，不再照清單的。
  - 接受：頁面在空間恢復、下一次拉取之前仍顯示舊名稱（方向二「寫回的清單交給 app」改動 app 的讀取流程，沒做）；伺服器上的是改名。在這段期間，這頁再改同一個任務的其他欄位時，以頁面上的版本（舊名）送出。
  - 測試：`tests/integration/bug232-kept-change-resent.test.js` 7 個，main 上 4 個失敗：空間一直滿時，下一次儲存送出改名、改了別的任務時也送出；只有快取寫不進去時送快照的版本，另一個分頁在快照裡又改過時送它的。在 main 上就對的 3 個：之後在這裡再改的送較晚的；另一個分頁之後存下較新的版本時送它的；另一個分頁改了又改回、快取加上標記時送它的（#392 review，只比較列時失敗）。
  - 變異測試 5 種都抓到（不用記住的版本、不比對快取的版本、不比對標記、快照存下的也用記住的版本、快照照清單的版本）。

- [x] **BUG-233** 拉取一開始送出並確認這頁記住的修改，送出期間這頁又存了一次（只有快取寫不進去，快照列著同一個任務）：寫回取快取的舊版本，下一次儲存以快照重送舊版本，修改遺失（#369 的獨立 review，probe P-R12；main 上也是；2026-12-12；v1.42.81）
  - 情況：確認時 `forgetConfirmedTaskChanges()` 忘掉這頁記住的修改；快照是送出期間那次儲存寫的，帶著同一個任務（以那時頁面的版本）。寫回時快取有它、頁面沒記住修改，照快取的舊版本。
  - 重現（`main` 在 v1.42.80）：伺服器上的修改已不會遺失：BUG-235（v1.42.79）讓快照記下它比快取新（`aheadOfCache`），下一次儲存照快照的版本送出。仍然有的是寫回的舊版本：頁面在下一次拉取前顯示舊名稱，快取也是舊的。
  - 修正（`storage.js`）：寫回時，頁面沒記住修改、快取有的任務，快照記下它比快取新、而且快取仍是記下的那個版本（`sameCacheVersion`）時，照快照的版本（原本的第二個方向）。快照比快取舊（另一個分頁的快取寫得進去、快照寫不進去）時沒有這個記錄，照舊照快取的。
  - 測試：`tests/integration/bug233-confirmed-change-kept.test.js` 2 個（上傳用 `writeMode: 'hold'` 停在送出期間）：上傳期間又存一次時，拉取之後頁面、伺服器都是改名，下一次儲存、拉取也是（main 上失敗）；另一個分頁在之後改了同一個任務時照它的。
  - 變異測試 2 種都抓到（不看快照的記錄、有記錄就照快照不比對快取的版本）。

- [x] **BUG-234** 另一個分頁先在快取改了任務（拉取期間，快取存下），這頁之後改同一個任務、快取與快照都寫不進去：拉取寫回另一個分頁的版本，這頁較晚的修改遺失（#369 的獨立 review，probe P-R5；main 上也是；2026-12-12；v1.42.80）
  - 情況：`loadFromRemote()` 寫回時，拉取期間另一個分頁在快取裡改過的，一律照快取的版本，當成較新的；這頁記住的修改看不出是在它之前還是之後。下一次儲存以快取目前的版本重送記住的修改，這頁的修改就此遺失。
    - 只有快取寫不進去、快照存下時也一樣（補測試時找到）：寫回另一個分頁的版本，下一次儲存把記住的修改以清單目前的版本重送，快照裡的改名被換掉。
  - 修正（`storage.js`）：記住的修改帶著記下時快取裡這個任務的列（`_unstoredTaskCacheRows`；快取沒有它時是 null，快取寫得進去時是這次存下的）。寫回時，拉取期間另一個分頁改過的，快取的列仍和記下的相同，表示另一個分頁的修改在這頁的之前：照等著上傳的版本（`waitingTasks()`，快照存下的照快照現在的）。快取的列不同（另一個分頁在之後改的）時照舊照快取的。
    - 頁面每次儲存整份清單，快取寫不進去時比較的對象不更新，同一個記住的修改會一再被當成這次的修改：內容沒變的，沿用當初記下的列，否則這頁之後改別的任務也會把另一個分頁較晚的修改蓋掉。
    - 只比較列，不比較 BUG-235 的 `_cacheRev`：拉取寫回時不帶它，比較它會讓另一個分頁的拉取被當成較晚的修改。接受：另一個分頁在這頁之後改了兩次、最後剛好改回這頁當時讀到的列時，照這頁的版本。
  - 測試：`tests/integration/bug234-later-change-kept.test.js` 7 個，main 上 4 個失敗：另一個分頁先改、這頁後改（快取與快照都寫不進去）時留下這頁的，下一次儲存送出、下一次拉取也留著；只有快取寫不進去時也一樣；這頁先改、另一個分頁後改時留下另一個分頁的（兩種情況）；這頁改兩次、另一個分頁在中間時留下第二次；這頁之後只改別的任務時留下另一個分頁的。
  - 變異測試 4 種抓到 3 種（不看記下的列、一律以快取目前的列重新記下、快照存下的不適用）。存活的「上一次記下、這次不在清單的修改不帶列」：這種修改的任務多半不在快取（新增時就寫不進去），寫回時不會走到這個比較。

- [x] **BUG-235** 另一個分頁的儲存，把這頁快照裡等著的修改換回舊版本並上傳：這頁改名（快取寫不進去、快照存下），另一個分頁沒動這個任務、改了別的並儲存，改名遺失（#369 的第二次獨立 review，probe Q8-REAL；main 上也是；2026-12-12；v1.42.79）
  - 原因：另一個分頁的清單裡這個任務是快取的舊版本。`saveTasks()` 的 `mergeTasksIntoCache()` 對它沒改的任務取快取的版本；`saveOwnerPendingTasks()` 因為快照裡有這個 id，就以清單裡的版本（舊名）寫進新快照並上傳。這頁之後的拉取也不再送它（快照存著的修改，拉取一律忘掉：#363 review），伺服器與各分頁都是舊名。
  - 修正（`storage.js`）：快取寫不進去時，快照為這次改的任務記下快取還留著的那個版本（`aheadOfCache`：id → 快取的列與標記）。之後的儲存沒改這個任務、清單裡仍是那個版本時，照快照的版本留著，並把記錄帶下去；清單裡是別的版本（之後有分頁存下較新的，或快取追上了）時照清單的版本，記錄拿掉。這次儲存改了它的，照它的。
    - #389 Codex P2：改回原本的名稱、快取寫得進去、快照寫不進去時，快取的列和記下的一樣，另一個分頁的儲存把快照的改名送出，蓋掉較新的改回。現在儲存把快照記著的任務存進快取時，在快取的那一份加上標記（`_cacheRev`，只在快取，不上傳），記下的版本包含標記，所以存過就不相同。另一個分頁只改圖示（只存在這台裝置）而換掉快取的那一份時，沿用快取的標記；列不同時給新的標記。
    - 方向原本寫「快照裡等著、這次儲存沒改的任務，一律照快照的版本」：會把「快照寫不進去、快取寫得進去」時快取裡較新的版本換回快照較舊的（BUG-238 的同一種形狀），所以只在知道快照比快取新時才這樣。
  - 留下的：這個版本之前的分頁照舊（它寫的快照沒有這個記錄，也不帶下去）。
  - 測試：`tests/integration/bug235-pending-task-cross-tab.test.js`（兩份 `storage.js` 共用 localStorage）8 個，main 上 3 個失敗：另一個分頁改別的任務時送出改名、下一次拉取各處都是改名、在改名之後才讀清單並連續兩次等著上傳時也是；在 main 上就對的：另一個分頁改同一個任務時送它的、快取較新時送快取的、快取追上之後送快取的、改回原本的名稱（快照沒寫進去）時送改回的、改回之後另一個分頁只改圖示時仍送改回的（#389 review）。
  - 變異測試 8 種抓到 6 種（一律不留、一律留、留下時不帶記錄、不加標記、不比對標記、只改圖示時不沿用標記）。存活 2 種：這次儲存改的也照快照的版本、快取寫得進去時也記下；只在清單的版本剛好又回到記下的那個版本時才有差別。

- [x] **BUG-225** 還以為是 A 的分頁，把 A 的使用者寫在 B（或訪客）的快取上：`storage.saveUser()`、`saveUserLocal()`、`saveUserAndSync()` 不檢查快取是哪個帳號的（#355 的獨立 review 以 probe S1 確認儲存層的結果，2026-12-07；2026-12-12；v1.42.78）
  - 碰得到（程式追蹤，沒有在真的兩個分頁重現）：分頁一顯示 A，B 的登入連結（確認信）在新分頁開啟。supabase-js 以 BroadcastChannel 把 B 的 SIGNED_IN 傳給分頁一，分頁一 `loadAndStart(B)`：`_currentSession` 已是 B，記憶中的 `state.user` 還是 A，直到它的拉取完成。分頁二的拉取先寫入 B 的快取；分頁一的 `_reloadIfAccountChangedElsewhere` 看到的是自己正在切換的帳號，不重新載入。這段時間裡分頁一的任何 `saveUser(state.user)`（設定的開關、計時、晨間狀態、週獎勵）就把 A 寫在 B 的快取上。分頁一的拉取之後成功的話會蓋回 B；失敗的話快取一直是 A 的使用者配 B 的紀錄，B 標記為等著上傳的紀錄算成 A 的待同步（`getPendingSyncSummary`），A 的下一次拉取以 A 上傳（`cachedSessions`、`isCachedOwner`）。另外，凍結的分頁、storage 事件到達前的那一刻也會（HW-112D(b) 的情況）。
  - 修正：三個函式加上選用的 `expectedOwnerId`，與 `saveTasks()` 等相同（`refusesStoredOwner()`）：帶了而快取是別的帳號、訪客或沒有使用者時，不寫、不送出、不留個人資料的待同步，回傳 `false`，並發出 `orbit:stored-account-changed`（頁面提示「另一個分頁已切換帳號，這裡的變更沒有儲存；請重新整理這個頁面」）；不帶的照舊。`saveUserLocal()` 改為回傳是否寫入。
    - 呼叫端都帶上記憶中的帳號（`dayCycle.js`、`focusTimer.js`、`sessionFlow.js`、`proRollover.js`、設定頁、個人頁、`storage.js` 的連勝解鎖）。`app.js` 的設定（建立使用者）不帶：它本身就是寫入快取的使用者，訪客的設定可以取代另一個帳號留下的快取（#264）。
    - 晨間狀態被拒絕時不再說「空間不足」；個人頁的名稱與頭像被拒絕時改回原本的、不上傳，名稱視窗顯示「沒有儲存：另一個分頁已切換帳號，請重新整理這個頁面」。
    - BUG-224 留下的「寫入使用者的那個分頁之後的儲存」：這個版本的分頁不會寫入另一個帳號的使用者了；還開著這個版本之前的分頁時照舊。
  - 留下的：被拒絕的變更只在記憶中（例如設定的開關），重新整理後就沒有了，與任務、紀錄、能量相同。
  - 測試：`tests/unit/bug225-save-user-owner.test.js` 8 個，main 上 8 個都失敗（4 個是寫上去了、送出或算進 A 的待同步，3 個是 `saveUserLocal()` 原本沒有回傳值，1 個是呼叫端沒有帶帳號）；`tests/e2e/bug225-stale-user-tab.test.js`（另一個分頁切換帳號的那一刻，改設定或名稱，快取仍是另一個帳號的）。6 個單元測試的呼叫斷言加上帳號。
  - 變異測試 3 種（拿掉任一個函式的檢查）都抓到。

- [x] **BUG-253** 另一個分頁撤銷這個分頁剛完成、上傳還在路上的 session：那邊的刪除先落地（沒有那一列，照樣確認），這邊的上傳之後才落地，session 回來（#384 的獨立 review；併入 #386 獨立 review 的 P3；2026-12-10；v1.42.77）
  - 原因：BUG-251 只讓同一個頁面的刪除等自己的上傳（`_sessionInserts` 是各頁面自己的）。另一個分頁重新載入、看到快取裡的那一筆、撤銷：它的刪除先送到，確認之後清掉刪除紀錄，這邊的上傳之後才落地，下一次拉取把那一列帶回各分頁。
  - 修正：一筆 session 的上傳（`insertSession`，含 BUG-151 拿掉任務再送的那一次）與刪除（`deleteSession`，撤銷的與拉取送的）都持有同一把鎖（Web Locks，`orbit-session:<id>`，各分頁共用），從第一個請求到最後一個回應。BUG-243 的 `withXpLock` 改成一般的 `withLock(name, mode, task)`：等超過 10 秒（上傳一直沒回應：fetch 沒有逾時）、沒有 Web Locks（iOS 15.4 以前）或要不到鎖時照舊。上傳在 `saveSessions()` 同步呼叫時就要鎖，另一個分頁要在那之後重新載入才看得到它，所以上傳一定排在前面。
  - 留下的（依 BUG-240 的停止規則記下，不另開 PR）：
    - 上傳等超過 10 秒、沒有 Web Locks，或還開著 BUG-253 之前的分頁（它不要鎖）時，照舊會回來。
    - 更正（#387 的獨立 review，BUG-255）：原本這裡寫「拉取送出刪除的期間撤銷，補傳排在刪除之後，那一列回來」，這種情況不存在。補傳之前同步地重新讀刪除紀錄、快取與待送清單（BUG-211），讀到撤銷就不補傳；讀之前沒撤銷的，補傳同步要鎖，撤銷的刪除排在它之後。剩下的只有另一個行程寫入的刪除紀錄還沒讀到的那一瞬間（一次 IPC 的延遲）。
  - 記下的（不是新問題）：兩個分頁都上傳同一筆等著的 session 時，後到的那一個收到 duplicate key、把它標成待同步，下一次拉取看到 server 上有就清掉。BUG-253 之前誰後到看網路；現在另一個分頁的補傳一定排在後面。這次同步的結果因此顯示失敗一次（待同步 1 筆），下一次拉取歸零（#387 的獨立 review 以 probe 確認）。
  - 測試：`tests/integration/bug253-session-cross-tab.test.js`（兩份 `storage.js` 共用 localStorage 與模擬的 Web Locks：撤銷、BUG-151 的第二次上傳、拉取送出的刪除都等另一個分頁的上傳；上傳失敗也照樣接著刪；另一筆的刪除不等；等超過 10 秒、沒有 Web Locks、要不到鎖時照舊）8 個，main 上 4 個失敗（3 個是那一列回來）；`tests/e2e/bug253-session-cross-tab.test.js`（真的 Chromium，同一個瀏覽器的兩個分頁，main 上那一筆回到伺服器）。模擬的 Web Locks 移到 `tests/support/webLocks.js`。
  - 變異測試 7 種都抓到：上傳不要鎖、刪除不要鎖、所有 session 共用一把鎖、共用模式、等 5 秒、BUG-151 的第二次在鎖外、鎖內的錯誤當成沒拿到鎖（再跑一次）。
  - #386 獨立 review 的 P3：
    - P3-1：拉取回答之後卡 10 分鐘以上才寫入時，期間另一次送出或持鎖的拉取刪掉它要加的紀錄，這次少算（probe：100，應為 140；也蓋掉另一個分頁剛寫入的 140），下一次拉取恢復。方向安全、少見，記在 bug-207 文件第 6 節，不改程式。
    - P3-2：BUG-254 併進的重放測試先檢查寫入順序，R3 死在那一行、重放沒跑到。改成先檢查總數：R3 下「看到 1 次」那一個寫入 100。
    - 文字：「下一次送出就刪掉 10 分鐘以前的紀錄」不準，只有整批都是新記下、會記一筆的送出才刪；程式註解、bug-207 文件與 BUG-252 的 Done 一起改。

- [x] **BUG-254** #385 獨立 review 的 P3：持鎖送出的紀錄只在下一次送出時刪舊的；R3 可以測；BUG-253 的條件寫得不準（2026-12-10；v1.42.76）
  - P3-2（紀錄留著）：BUG-252 的紀錄（`xpEventsConfirmed:<帳號>`）只在下一次持鎖的送出寫紀錄時刪掉 10 分鐘以前的；沒有下一次送出就一直留著，空了也不移除。review 的 probe：一次確認 250 個事件後紀錄 21,541 字元，一週後拉取過仍全部都在。正確性不受影響（看序號，不看時間），文件說「10 分鐘後刪掉」不準。
  - 修正：拉取在回答回來、持有共用鎖時讀序號，順便刪掉 10 分鐘以前的（`pruneXpConfirmations`），序號留著；沒有要刪的就不寫。寫紀錄的只有持獨佔鎖的送出，所以共用鎖期間沒有人同時寫它；兩個拉取同時刪，寫的是同一份。沒拿到鎖的拉取不動它。
  - P3-1（R3 測得出來）：BUG-252 把 R3（先從清單拿掉、再寫紀錄）說成同一條 JS 執行緒上測不到，不成立。另一個行程的分頁一次收到一筆寫入，review 把每一個中間狀態重放給拉取：R3 在「收到 1 筆」時寫入 100（應為 140）。併進測試（也直接檢查寫入順序），BUG-252 的說法更正。
  - 一併收進 review 的其他 probe：拉取被批准之前開始的呼叫（140，不是 180）、兩批的呼叫（250 個，350）、讀序號之後紀錄被刪或讀不了（這次少算，下一次恢復，不會算兩次）、讀序號時讀不了（之後的呼叫只加一次）、確認後又記一次（140）、紀錄寫不進去。
  - P3-3（BUG-253 的條件）：BUG-252 能補上的，要這個分頁的拉取在另一個分頁的刪除確認之前讀到刪除紀錄；那邊的刪除大約一個來回就確認，之後才開始的拉取看不到它。BUG-252 的 Done 與 BUG-253 改寫。
  - 記下的（review 指出，不是新問題）：`backfilled` 也等撤銷了的 session 的上傳（fetch 沒有逾時），上傳卡住時這次同步不會結束；與既有的 `uploading`、backfill 同一類。
  - 變異測試：R3、拉取刪舊的 5 種（沒拿到鎖也刪、序號歸零、沒有要刪的也寫、不刪、`<` 改 `<=`）都抓到；回傳整份紀錄的寫法存活，顯示只用得到序號，改成只回傳序號。

- [x] **BUG-252** #384 獨立 review 的 P3：拉取持鎖時，沒拿到鎖的送出被算兩次；撤銷後略過的刪除讓同步結果誤報失敗（2026-12-10；v1.42.75）
  - P3-1（多算）：#384 寫入時加回「回答時待送、之後從清單拿掉的」全部，前提是那段期間只有持鎖的送出。沒拿到鎖的送出（還開著 BUG-243 之前的分頁、送出等鎖逾時、P0002 的整列寫入）可能在查詢讀到之前就套用了，加回去算兩次：review 的 probe 寫入 180（main 140）。server 拒絕的、回應遺失後重送（已記過）的也被加回。
  - 修正：持鎖的送出整批都是 server 新記下的（`applied` 等於這批的數目）時，在從清單拿掉之前記一筆（`xpEventsConfirmed:<帳號>`，各分頁共用，序號每次加一；超過 10 分鐘的在下一次記一筆的送出時刪掉，BUG-254 起持鎖的拉取也會刪）。拉取在回答回來、放開鎖之前讀序號，寫入時只加上序號比它大、已不在清單裡的：拉取持鎖期間沒有持鎖的送出，它們在查詢讀完之後才套用。順帶補上 #384 留下的少算：回答之後另一個分頁才記下又確認的，現在也算到。
  - 有已記過或被拒絕的事件的那一批不記（回應只給數目，不說是哪幾個），紀錄寫不進去時也一樣：這次少算，下一次拉取恢復。少算比多算安全：拉取的總數也用來結算獎勵。拉取自己沒拿到鎖時什麼都不加（照舊）。
  - P3-2（誤報）：#384 讓拉取略過還有上傳在路上的刪除，`backfilled` 在撤銷的刪除確認之前就結束；同步結果讀到 `deletions: 1`，顯示同步失敗並排定重試（review 以 probe 確認）。
  - 修正：`deleteSession` 記下這個頁面在路上的刪除（`_sessionDeletes`）。拉取略過的那筆：這個頁面有撤銷的刪除在路上就等它（結果照它的），沒有（在另一個分頁撤銷）就自己送（`deleteSession` 等上傳回應才送）；`backfilled` 等到它結束，失敗也不讓它 reject。拉取在另一個分頁的刪除確認之前讀到刪除紀錄，之後那邊才確認、甚至清掉紀錄時，也再刪一次：那一列可能是這個上傳之後才寫進去的（#385 review 更正：要拉取先讀到紀錄才有用；其他情況由 BUG-253 修正）。
  - review 補的測試：失敗的呼叫不在鎖外重送（N1）、沒有 Web Locks 時 Q1 的順序寫入 140（N2）、上傳的處理拋出例外也不擋刪除（N3）。
  - 變異測試（`R1`–`R10`、`D1`–`D7`、`K3`）：存活的 R3（先拿掉再記）當時說成測不到，不成立：#385 的獨立 review 把另一個分頁的每一次寫入分開重放給拉取，R3 在「看到 1 次」時寫入 100（應為 140），BUG-254 補上這個測試。R5（同一個 key 以不同的值再記一次才有差，key 只記一次）等價；D4 存活顯示另外等上傳是多餘的（撤銷的記錄與刪除在同一段同步程式碼裡），已拿掉（D7 跟著不適用）；D6 補上刪除失敗的測試後殺掉。16 種抓到 14 種（BUG-254 之後 15 種）。

- [x] **BUG-243** 同一個瀏覽器的另一個分頁送出 XP 事件時，這個頁面的拉取多算或少算它們＋ #383 獨立 review 的 P3（2026-12-10；v1.42.74）
  - 原因：待送的事件存在 localStorage，各分頁共用；送出的進度（`_xpSends`）各頁面各自記。另一個分頁的呼叫已套用、回應還沒回來時，這個頁面的查詢讀到含它們的總數，又加上清單裡的它們（多算）；查詢讀完之後才套用、寫入前就從清單拿掉的，兩邊都沒有（少算）。以兩份 `storage.js` 確認（main：180、100，應為 140），e2e 以真的 Chromium 的兩個分頁確認（main 寫入 0，應為 10）。
  - 修正：以 Web Locks 讓送出與拉取的查詢輪流（`withXpLock`，鎖名 `orbit-xp-events:<帳號>`）。送出從第一個呼叫到最後一個回應獨佔；拉取從查詢送出到回答都回來共用（兩個分頁的拉取可以同時查詢），回答回來時讀一次待送的事件，寫入時加上這些與當下待送的。送出拿到鎖之後才讀待送的事件，等鎖期間另一個分頁送出的不再送一次。
  - 鎖只包住查詢，不包住之後的處理：拉取之後會等撤銷的刪除（BUG-251 的上傳），包進去可能等到自己的送出。等鎖超過 10 秒（沒有回應的呼叫或查詢）或沒有 Web Locks 時照舊，不會卡住。
  - 留下的（設計文件第 6 節）：等鎖逾時、沒有 Web Locks 或還開著舊版分頁時照舊；呼叫已套用、回應遺失時多算到下一次送出；查詢回來之後、寫入之前另一個分頁才記下又確認的，這次少算；P0002 的整列寫入不在鎖裡。都只影響這台顯示的總數，到下一次拉取恢復。
  - #383 獨立 review 的 P3：
    - P3-1：`_sessionInserts` 每個 id 只記一筆，同時有兩次上傳（儲存的上傳還沒回應時同步又送一次）時，刪除只等最後送出的那次；先送的那次較晚落地時 session 回來（review 以 probe 確認）。改成每個 id 記一組，刪除等全部回應（`Promise.allSettled`：處理出錯也不擋刪除）。
    - P3-2：BUG-251 的 tasks.md 把那個存活的變異說成等價，前提不成立；更正，並補上兩次上傳的測試。
    - 撤銷後、上傳還沒回應時開始的同步，原本在刪除迴圈等那次上傳（fetch 沒有逾時），等到才寫快取；改成略過還有上傳在路上的 id，撤銷自己的刪除在上傳回應後送出，下一次同步也會再試。
    - 測試順序：`bug220` 有一個測試在上傳回應之前就等刪除（BUG-251 之後會一直等）；模擬「上傳期間 app 關掉」的上傳在測試結束後收掉，不留給同一個檔案的下一個測試。
  - 測試：整合 +10（`bug243-xp-cross-tab.test.js`）＋4（`bug211-pull-races.test.js`：兩次上傳、各自先落地，撤銷時兩次都在路上，同步不等上傳）；e2e +1（`bug243-xp-cross-tab.test.js`，在 main 失敗）。變異 14 種抓到 13 種；存活的是拿到鎖之後不清掉等鎖的計時器，依規格拿到鎖之後的 abort 沒有作用，等價。

- [x] **BUG-251** 撤銷剛完成的 session 時，刪除先於它還在路上的上傳落地，session 從 server 回來＋ #382 獨立 review 的 P3（2026-12-10；v1.42.73）
  - #382 獨立 review 的 P3-2（main 就有，只做了程式追蹤）：`db.deleteSession` 刪不到列也算確認。完成後馬上撤銷，上傳還在路上時，刪除先處理，上傳之後才寫進去；撤銷紀錄清掉之後，下一次拉取把它帶回來。以測試確認（在 main 失敗）。
  - 修正：`deleteSession` 先等這個頁面對它的上傳有回應（不管成功或失敗）再送出。`saveSessions` 的上傳原本就記在 `_sessionInserts`；拉取補送等著的 session 時也記進去（`trackSessionInsert`），重新連線後馬上撤銷也一樣。
  - review 提到的另一條「上傳失敗後又排回待送」在 main 不會發生：失敗時以 id 從快取找，撤銷後快取裡已經沒有它。加了測試守住。
  - 沒處理：另一個分頁的上傳（各頁面各自的記錄），伺服器端沒有刪除標記時無法排序。
  - #382 review 的 P3：A→B→A 的測試改成兩次寫入都做完、事件才陸續送到（原本每次寫入後立刻送，看目前值的規則也會通過，變異 R5）；分不出來的情況補上「讀了之後被清空又寫回同一份」（Z1）；只處理 localStorage 的事件（同 `app.js`）。
  - BUG-238 更新：同一個頁面已由 BUG-246 修好，剩下重新載入之後（以 probe 確認）；「先移除再寫一次」幫不上，記下原因。
  - 測試：整合 +4（`bug211-pull-races.test.js`：儲存的上傳、同步補送的上傳、上傳失敗不排回、沒撤銷的照樣排回），`bug207c-xp-events.test.js` 改 2 個（事件排隊、`sessionStorage` 的事件）。變異 6 種抓到 5 種；存活的是 `trackSessionInsert` 結束時不看是不是自己就移除，要同一個 session 同時有兩次上傳才看得出差別，原本以為 app 的流程不會發生、視為等價（#383 獨立 review 更正：儲存的上傳還沒回應時同步再送一次就會發生，BUG-243 時改成每個 id 記一組並補上測試）。BUG-250 的 17 種重跑全部抓到。

- [x] **BUG-250** #381（BUG-246／247）獨立 review 的 2 個 P3 ＋ BUG-249（2026-12-10；v1.42.72）
  - P3-2：較新的快照存不下時，這個頁面記下存著的那份，拉取以較新的取代它送出（BUG-246）。另一個分頁之後把它改成別的、又改回相同的一份（A→B→A）時，拉取仍以這個頁面較舊的取代它。改成收到另一個分頁的 `storage` 事件、舊值是讀到的那份而新值不是時（讀了之後的第一次寫入）移除記錄；清空儲存（事件沒有 key）時，key 已不是讀到的那份的才移除。
  - #382 Codex review 的 P2：第一版看新值，讀之前的寫入事件晚到（寫了 3 再寫 5、讀到 5）時，3 的事件就移除了記錄，較新的 25 遺失。改看舊值。分不出來的：讀之前的 A→B→A、事件都晚到（記錄移除，等於 BUG-246 之前）；讀了之後被清空又寫回同一份、清空的事件在寫回之後才處理（記錄保留，BUG-251 時補記，#382 review）。
  - P3-1：只做了程式追蹤，寫進設計文件第 6 節。A 分頁存著為重新載入帶總數的快照（事件只在記憶體），比 A 早開、總數較舊的 B 分頁儲存一次就取代它，A 送出事件之前重新載入時那些獲得少了，B 的整列寫入也把 server 設回較舊的總數。同一個 key 只留最後寫入的一份，與 BUG-246 無關；根本原因是 B 把 A 的快照當成舊版、以自己的總數整列寫入，需要空間不足、兩個分頁、A 離線又重新載入。
  - BUG-249（#380 review 的 P3-4）：legacy 執行時期（V2 停用）沒有人清掉先被雲端確認、之後才在本機完成的撤銷紀錄。改成 `refreshCanonicalStateAndReconcilePersonalSpaceV2` 在 V2 停用、有帳號時清掉已確認且已完成的（`clearConfirmedSessionDeletions`，一次寫入；V2 的清理也改用它）；V2 啟用時仍由它在存下投影之後清，投影先讀到紀錄。
  - 測試：整合 +7（`bug207c-xp-events.test.js` 共 76），單元 +2（`sessionDeletionLog`、`personalSpaceV2Controller`）。變異 17 種全部抓到；第一輪 3 種存活（另一個前綴的 key、沒有帳號時也清、V2 啟用時先清），改看舊值之後另一個前綴的 key 又存活一次，都補了測試。jsdom 不會把同一個視窗的寫入送成 `storage` 事件，測試手動送出（帶舊值）。

- [x] **BUG-246** + **BUG-247** 存不下的較新快照與只有快取 user 的標記；一併處理 #380（BUG-248）獨立 review 的 P3（2026-12-09；v1.42.71）
  - BUG-246（#378 第三輪的 R8，main 就有）：較新的個人資料或能量快照存不下（空間不足、它比較大）、存著較舊的一份時，這個頁面記下兩者。拉取以較新的那份取代它送出；較新的那份送出後（自己的上傳或拉取），較舊的也移除。原本上傳確認後較舊的仍在，拉取再把它送出：server 1000 → 170；上傳失敗時拉取送的也是較舊的。
    - 較舊的帶總數也移除：這個頁面寫給重新載入用的，裡面的事件在較新那份的資料列之前都已送出（`syncProfile` 先送全部事件）；BUG-207C 之前寫的，讓較新的那份也帶總數。實作時曾留著「總數還需要」的例外，推演後發現它保護不了任何事件，反而讓重新載入後的整列寫入蓋掉已確認的獲得，所以拿掉。
    - 只在存著的還是那一份時：另一個分頁之後存下的較新、不移除也不取代；較新的那份還在等時，先送出的較舊不移除它；之後這個頁面存得下的一份取代記錄（內容剛好和較舊的一樣時，不會改送記錄裡的）。帶著存不下的排行榜退出時留著（BUG-227）。
  - BUG-247（main 就有）：`saveUserAndSync` 的 `_syncPending` 標記照寫給它的快照記下要不要帶總數（不帶時 `'bug207c'`，帶時與舊的標記是 `true`）。事件寫得進去、只有快照存不下時，拉取不再整列寫入（server 170 → 140），重新載入之後也一樣。
  - #380 獨立 review 的 P3-1（b80226e 就有）：`saveSessions` 快取寫不進去仍回傳 true，撤銷的清單沒存下也照樣標記，雲端確認後紀錄被清掉，session 重新出現（E7）。改成回報快取有沒有寫進去；清單沒存下、user 與能量存下時，紀錄只留事件、不標記（也不在事件確認時標記），下次開 app 的重播拿掉 session 後才標記。
  - #380 獨立 review 的 P3-2、P3-3：設計文件寫明「不寫快照」的前提（撤銷當下的能量快照存進去了），以及降版時 session 回到快取會再扣一次。P3-4：Backlog 的 BUG-249。
  - 測試：整合 +14（`bug207c-xp-events.test.js` 共 69），單元 +2（`sessionDeletionLog`、`sessionFlowRules`）；fake server 記下能量的上傳。3 個既有測試隨行為調整（`saveUserAndSync` 的標記值、`sessionFlowSettlement` 的 `settleSessionDeletion` 多一個參數、`sessionFlowRules` 的 storage mock）。變異 20 種全部抓到；第一輪有 7 種存活（換掉任何存著的、能量的取代與移除、記錄沒在存得下時清掉、排行榜退出、清單沒存下也在事件確認時標記），第二輪有 2 種（先送出的較舊移除了、另一個分頁的被移除），都補了測試。

- [x] **BUG-248** #379（BUG-245）獨立 review 的 3 個 P3：撤銷的 XP 事件只在記憶體時的撤銷紀錄（2026-12-09；v1.42.70）
  - P3-A：事件只在記憶體、延後標記完成時，紀錄原本留著目標值，重新載入就重播一次：把之後用掉的能量加回去、寫個人資料與能量的快照（會把這台的推過另一台較新的）。改成延後時把紀錄寫成 `recovery: { applied: true, xpDelta }`（寫入變小，空間不足時也寫得進去），重播只記那個事件；session 又出現時（server 刪掉之前的拉取）照樣濾掉，XP 不再扣一次。`xpDelta` 取自記憶體裡的事件，BUG-207C 之前的紀錄也保留從 session 算出的值。訪客重複重播的限制因此只剩重記事件，XP 與能量不受影響。
  - P3-B：雲端確認刪掉 session 時，`sessionFlow` 原本直接清掉紀錄；事件只在記憶體時重新載入就沒了，撤銷送不到 server。改成 `clearSessionDeletion(…, { onlySettled: true })`，還沒在本機完成的只記下確認時間；個人空間 V2 清理已確認的紀錄時也只清已完成的。
  - P3-C：撤銷本身原本不看寫入結果就標記完成（`saveUser`／`saveEnergy` 寫不進去時回傳 false）；改成三個寫入都成功才標記，與重播相同。
  - 測試：整合 +3（`bug207c-xp-events.test.js` 共 55）、單元 +5（`sessionDeletionLog` 2、`sessionFlowRules` 2、`personalSpaceV2ControllerEdges` 1）；4 個既有測試隨行為調整（controller 的兩個測試先標記完成再確認，與實際流程相同；`sessionFlowRules` 確認後的清除帶 `onlySettled`）。變異 10 種全部抓到（延後不改成只留事件、已套用的重播目標值、不用記憶體裡的 `xpDelta`、讀取丟掉 `applied`、清除不看 `onlySettled`、controller 清掉未完成的、撤銷寫入失敗也標記、撤銷確認時清掉未完成的、已套用的也寫快照、已套用的再寫一次）；第一輪 N2、N9 存活，補了「session 又出現、不寫快照」的測試後抓到。

- [x] **BUG-245** #378（BUG-207C）獨立 review 第三輪的 P3，一併修 BUG-244（2026-12-09；v1.42.69）
  - P3-1（R6、R6b）：重播撤銷紀錄時，本機總數只在那個 session 還在快取裡時設回目標。已經不在時撤銷可能已經存下 user；空間不足後重新載入，快照帶著總數，舊目標會整列寫到 server，蓋掉之後的獲得。XP 的改變仍以事件送出（有 `xpDelta` 或 session 時）。留下的例外：BUG-207C 之前的撤銷剛好在存 sessions 與存 user 之間中斷時，這台與 server 都多留那個 session 的 XP（測試鎖住，寫進設計文件）。
  - BUG-244：撤銷紀錄標記為已在本機完成時，拿掉那一筆的 recovery；舊格式的紀錄不補 `xpDelta: null`。這次寫入因此變小，空間不足時也寫得進去，之後不再重播（原本每次開 app 都把 XP 與能量設回目標）。
    - #379 Codex 的 P2：撤銷的 XP 事件只在記憶體（事件也寫不進去）時，變小的標記寫得進去，`xpDelta` 跟著拿掉，重新載入後撤銷就永遠送不出去（探測：server 停在 140，應為 100；修改前標記寫不進去，紀錄留著重播）。改成由 `storage.settleSessionDeletion` 標記：事件只在記憶體時先不標記，server 確認後（`forgetXpEvents`）再標記；撤銷本身與重播都經過它。
    - #379 獨立 review 的 P3-2：補完時 sessions、user 或能量寫不進去，標記照樣寫入（`set()` 回傳 false、不拋出例外），目標就沒了（Q5：能量停在 5，應為 25）。改成三者都寫進去才標記。
    - #379 獨立 review 的 P3-1（不改，寫進設計文件）：撤銷在存 sessions 與存 user 之間停下時，BUG-207C 之後的紀錄也不設回本機總數；訪客或存著帶總數的快照時會多留那些 XP。只有程式在那一刻被終止才會發生；建議的「user 還是撤銷前的總數就設回」在撤銷後又完成同樣 XP 的任務時會蓋掉獲得，更常見。
    - #379 獨立 review 的 P3（main 就有）：最舊格式的紀錄第一次重寫時會變大，文件與註解改正；`recordSessionDeletion` 寫入時也不再補 `xpDelta: null`，與讀取一致。
  - P3-2（R3）：拉取前，只有快取 user 標著 `_syncPending`（快照存不下）時，一樣以這個頁面寫給它的快照判斷要不要帶總數；原本一律整列寫入，同一頁就蓋掉另一台的獲得。事件寫得進去、只有快照存不下的情況仍整列寫入：Backlog 的 BUG-247。
  - P3-4（R5、R5c）：舊版快照存著、又有存不進去的事件時，它的總數送一次、之後這個頁面的上傳不帶；離線時每次儲存延續帶總數，拉取送出。鎖住 `forReload` 要讓位給 `holdsTotal`。
  - P3-3（R8，main 就有）：Backlog 的 BUG-246。
  - 更正：#378 的設計文件與 1.42.68 的 CHANGELOG 說重播「server 不受影響」、重新載入「不會蓋掉」，R6 證明不對；設計文件第 4、6 節與 CHANGELOG 已改。
  - 測試：整合 +11（`bug207c-xp-events.test.js` 共 52）、單元 +2（`sessionDeletionLog.test.js`、`sessionFlowSettlement.test.js`）；3 個既有測試隨行為調整（標記後 recovery 為 null、舊格式不補 `xpDelta`、撤銷補完的測試讓 session 還在），3 個 `sessionFlow` 測試的 storage mock 加上 `settleSessionDeletion`。變異 10 種全部抓到（標記保留 recovery、讀取保留已完成的 recovery、補 `xpDelta: null`、session 不在也設目標、`_syncPending` 一律整列、`forReload` 不讓位、事件只在記憶體也標記、確認後不標記、已存好的事件也等、`sessionFlow` 不經過 storage 標記）；P3-2 的修正另 1 種（寫入失敗也標記），也抓到。

- [x] **BUG-207C** BUG-207 的 client 端：XP 以事件送出（`apply_xp_events()`），個人資料上傳不再帶 `total_xp`；RPC 不存在時退回整列寫入（2026-12-09；v1.42.68）
  - 事件：完成 `session:<id>`、撤銷 `undo:<id>`（含拉取時重播刪除紀錄；刪除紀錄多存 `xpDelta`）、週獎勵 `weekly:<日期>`。每個帳號一份待送清單（`xpEventsPending:<owner>`）；每批 200 個；確認後只移除還是送出時那個值的事件。
  - 空間不足：存不進去的事件記在記憶體，已存好的留著（重新載入後還在），已確認的從儲存移除；這段期間的個人資料快照帶總數，只為了重新載入：這個頁面自己上傳時不帶（#378 獨立 review 第一輪的 P2-1：原本整份刪掉，重新載入後 XP 永久遺失，舊版不會；第二輪的新 P2-1：第一次修正讓空間不足期間每次儲存都整列寫入，同一頁就會蓋掉另一台的獲得，兩次上傳順序對調時也會少）。
  - RPC 不存在（021 還沒套用）或沒有 profile 那一列：整列寫入，確認後移除它包含的事件；這個頁面記住 RPC 不存在，下次打開 app 再試。BUG-207C 之前寫的個人資料快照帶總數送出，送出前的儲存延續這個標記。
  - 拉取：先送出待送的事件（送不出去就中止）；寫入 server 的總數加上還沒確認的；查詢期間這個頁面送過事件（或有送出還沒回應）時保留快取的總數。
  - PRO-014Q：`syncProfile` 在任何 await 之前檢查開發工具的模擬。先送事件、再 upsert 時，原本在 `upsertProfile` 才檢查，模擬期間的儲存會在還原之後送出（實作時被 `pro014qDevReset` 抓到）。備份存在時也不記事件：「清除殘留」捨棄這段期間的 XP，事件卻會在之後的拉取送出（#378 獨立 review 的 P3-2）。
  - 重播 BUG-207C 之前的撤銷紀錄、session 已經不在、記不出事件時，不記事件也不帶總數（維持原設計）。第一輪的 P3-3 曾改成帶總數，第二輪的 N4 證明更糟（標記寫不進去時每次開 app 都以舊目標整列覆寫），所以撤回；剩下的例外是舊版在兩步之間拋出例外時 server 多留一個 session 的 XP，寫進設計文件。
  - 訪客的 user 有本機 id，也會記事件，永遠送不出去；不在記錄時判斷是不是帳號（判斷依據在空間不足時可能寫不進去，誤判會讓帳號的獲得送不出去）。寫進設計文件（#378 獨立 review 的 P3-1）。
  - e2e：`support/taskDevices.js` 等拉取後的 Pro 檢查改成只認 `my_pro_status`（拉取前送出的 `apply_xp_events` 也是 RPC，會讓它提早放行）；fake 的 `holdRpc` 不擋 `apply_xp_events`。
  - 測試：整合 41 個（`tests/integration/bug207c-xp-events.test.js`）、兩台裝置與退回整列寫入的 e2e（fake 照 021 套用事件）；`storage.js` 的變異：37 種，36 種抓到、1 種等價（`expected_owner` 改成 session 的帳號：送出前剛確認兩者相同）；#378 獨立 review 找到存活的 M2、M8、M9 都補了測試。設計：`docs/bug-207-xp-events.md` 第 4 節。
  - 一起處理 #374（BUG-207S）獨立 review 的 P3：DB 測試第 1 節加上外鍵的斷言（P3-a：拿掉外鍵原本只有單元測試抓得到，「存活的兩種都等價」不精確）；`tests/database/README.md` 列出 `support/bug207-concurrency.sh`（P3-b）。
  - 留下的：同一台裝置的另一個分頁送出中時，拉取可能把那些事件算兩次（只影響這台顯示的總數，BUG-243，Backlog）；新舊版本的分頁混用、跨分頁又空間不足時可能算兩次（設計文件第 6 節，#378 獨立 review 的 P3-5）。BUG-207 本身要等 021 套用到 production（BUG-207A）。

- [x] **BUG-207S** BUG-207 的 server 端：XP 以事件累加（`xp_events` 帳本與 `apply_xp_events()`，migration 021），同一個事件只算一次（2026-12-09；v1.42.67）
  - 為什麼先做 BUG-207，不做 BUG-235 等空間不足的情況：兩台裝置（或開著幾天沒重新載入的 app）很常見，被蓋掉的 XP 不會恢復；空間不足又多個分頁、時間點剛好的情況很少見。
  - 為什麼是事件、不是由 server 重算：週一致性獎勵（+60）沒有對應的 session，也沒有歷史紀錄，重算會讓每個人少掉拿過的獎勵。
  - 021：
    - `xp_events(user_id, event_key, delta, created_at)`，主鍵 `(user_id, event_key)`，`ON DELETE CASCADE`。
    - `apply_xp_events(expected_owner uuid, events jsonb)`（SECURITY DEFINER、空的 search_path、只給 authenticated）：`expected_owner` 不是呼叫者時拒絕（確認帳號之後另一個分頁換了登入的帳號，事件會加到另一個帳號）；記下還沒記過的事件並加到 `profiles.total_xp`，重送不累加；停在 0 與 integer 上限；每批最多 200 個；沒有 profile 時不記。
    - 不合格的事件（key 格式、非整數、超出 ±100000、不是物件）不寫入、不中止整批，只計入 `rejected`。
    - server-owned table：收回 anon／authenticated 的寫入權限，只有「本人讀自己」的 SELECT policy，刻意不建立 INSERT／UPDATE／DELETE policy。
    - 不收回 `total_xp` 的直接寫入（舊版 client 的整列 upsert 會全部失敗）；所有 client 都更新後另案評估。
  - client 不變；套用順序不影響同步（BUG-207C 在 RPC 不存在時退回整列寫入）。設計與 client 計畫：`docs/bug-207-xp-events.md`。
  - 測試：`tests/database/bug207.test.sql`（12 節：權限、沒有登入、重送、兩台裝置、撤銷、上下限、12 種不合格事件、整批拒絕、沒有 profile、帳號隔離、以 authenticated 實際呼叫與直接寫入被拒、`expected_owner` 不是呼叫者）；並行：`tests/database/support/bug207-concurrency.sh`（本機，同一個帳號兩個連線同時送出）；本機整套資料庫測試 11 個通過（pro014d 需要 pgTAP，CI 跑）。021 重複套用、回滾（`tests/database/bug207.rollback.sql`）、回滾後再套用都在本機確認。
  - 變異測試（對 021；獨立 review 試了 32 種）：DB 測試與並行腳本之外存活的兩種等價（`applied_sum` 改成 integer 不會溢位；帳號檢查移到迴圈之後，例外會撤回整個呼叫的寫入）。
    - 「拿掉 `FOR UPDATE`」**不**等價（#374 獨立 review 的 P3-1，原本寫成等價）：存下的總數仍對，但同一個 key 並行時，第二個連線回報已記過、回傳的總數卻還沒算進它（實測 100，應為 110）。並行腳本抓得到。
  - #374 獨立 review 的其他 P3：回滾加上 `lock_timeout`（刪帳本時對 `profiles` 取 ACCESS EXCLUSIVE，連讀取也擋）；第 2 節以 `null` 當 `expected_owner`，「沒有登入」的檢查才測得到（原本先撞上帳號檢查）。
    - 不改：帳號不符與沒有登入同為 42501（client 呼叫前先確認 session，只有確認之後才換帳號的那一刻會遇到，事件保留、下次再送）；舊簽名 `(jsonb)` 只可能留在本機或 CI 的資料庫（021 沒有在 production 套用過）；回傳被拒的 key（client 送出前用同一條規則與上下限檢查，不會送出被拒的事件）。
    - 給 BUG-207C：舊版快照的標記要跟著之後的儲存，上傳的是這台目前的總數、在事件之後；停在 0 讓順序有影響（文件 §6）。
  - 一起處理 #373（BUG-240）獨立 review 的 P3：BUG-240 的註解與 tasks.md 措辭更正（帳號專屬的 key 裡也可能是之後的儲存寫的）；BUG-241（送出選擇期間才搬走的全域快照）、BUG-242（兩個分頁同時拉取送兩次）依停止規則記進 Backlog。

- [x] **TEST-053＋#376 review 的 P3** 佐證照片本機管理（`platform/proofLocal.js`）與雲端孤兒清理（`platform/proofSweep.js`）其餘的路徑（2026-12-09；v1.42.66）
  - 覆蓋率（整個測試套件，前後同一個 main）：`proofLocal.js` 敘述 94.4% → 100%、分支 86.4% → 100%；`proofSweep.js` 敘述 93.9% → 100%、分支 85.5% → 100%。
  - `proofLocal.test.js` 新增 10 個：
    - Session 不是清單、沒有 id、重複時都不算照片。
    - 大小上限以解碼後的位元組計：204 799（`==`）、204 800（`=`，剛好上限）視為已原樣上傳，204 801 不算。
    - 「已排入上傳」標記讀不到（儲存拒絕）時，什麼都不算確定上傳、登出不丟。
    - 刪不掉的照片：登出不算丟掉、清除算保留。
    - 沒有帳號（設定前）：清除只刪本機照片，不碰雲端副本與別人的選擇；「刪除全部」什麼都不動。
    - 「刪除全部」讀登入狀態失敗或沒有資料時不丟出錯誤、不碰雲端；列表沒有清單時回報；第二批刪除被拒時回報已刪的 100 張，且不再清一次下載的副本。
  - `proofSweep.test.js` 新增 8 個（mock 加了 `listAnswer`／`readAnswer`，用來回傳「沒有錯誤也沒有清單」的回應）：
    - 沒有夠舊的候選照片：不查伺服器、記下清理時間、一週內不再跑。
    - 上次清理時間讀不到時當作沒清過。
    - 登入狀態讀不到或沒有資料：跳過（不寫警告）、不列表、不記錄。
    - 列表失敗或沒有清單、Session 查詢沒有清單：停止並寫警告（錯誤內容也確認）、不刪、不記錄。
    - 名稱或 id 缺漏的雲端項目、伺服器列、本機 Session 都跳過；id 不分大小寫比對（大寫的物件名稱、伺服器 id、本機 id）。
  - #376 review 的 P3（`profileEdges.test.js` 新增 2 個、改 1 個；mock 了 `platform/share.js`）：
    - P3-1：還沒有呼吸稱號時，等級卡顯示 `getDisplayTitle(level, user)` 的固定稱號、沒有 “null”（拿掉 `if (displayTitle)` 的變異會失敗）；修練中（`全集中修練中`、沒有流派）時顯示稱號、不推進流派（改成「有流派才換稱號」的變異會失敗）。
    - P3-2：分享成長卡的今日 XP 依有效日（沒存換日時間＝5 點）計算，缺連續天數、總 XP 時帶 0。TEST-052 那一項的「剩下 13 個分支」更正為 istanbul 的 14 個分支臂（能量條那一行就占 3 個）；現在剩 12 個（分享卡的兩個預設值已測）。
  - 變異測試（37 個）：`profile.js` 5 個全部讓測試失敗；`proofLocal.js` 18 個、`proofSweep.js` 14 個中 27 個讓測試失敗，剩下 5 個結果相同：
    - `==` 補位算成 1：上限 204 800 除以 3 餘 2，`==` 結尾的照片解碼後除以 3 餘 1，差一永遠落不到上限上。
    - 沒有帳號時也讀上傳佇列：`pendingProofUploads(null)` 本來就是空的。
    - `proofLocal` 列表沒有清單時不先丟出錯誤：接著讀 `data` 一樣丟出、由外層接住，結果相同。
    - `proofSweep` 讀登入狀態時 `data` 不加 `?.`：同一個 `try` 會接住。
    - 拿掉「沒有候選照片」的提早結束：之後的查詢迴圈一次都不跑，結果也是 `{ removed: 0 }` 並記錄。
  - 記下但不改：訪客清除照片時若 `localStorage.removeItem` 丟出錯誤，`clearAchievementPhotoSelection()` 沒有 try（`removeLocal()` 有）。`removeItem` 實際上不會因為容量丟出錯誤，只有儲存被整個拒絕時才會，那時照片本身也讀不到。

- [x] **TEST-052＋#375 review 的 P3** 個人頁（`pages/profile.js`）其餘的路徑；資料儲存與同步測試的補強（2026-12-09；v1.42.65）
  - TEST-052：`profile.js` 敘述 95.8% → 100%、分支 84.9% → 94.4%（只跑碰到 `profile.js` 的 7 個測試檔，前後同一個 main）。
    - 新檔 `tests/unit/profileEdges.test.js`（13 個）：
      - 動態呼吸稱號：依有效日計算（沒存換日時間時用 5 點，03:00 仍是前一天）、等級卡顯示稱號與資訊按鈕、推進流派；資訊按鈕帶入 `{ profile, level, titleResult }`；還沒有稱號時（換日 0 點、沒有連續天數、沒有前一個流派）不推進；`rpg`／`kny`／沒設定時完全不計算。
      - 稱號主題編輯器：再開一次取代前一個；點背景關閉、點內容不關；`customTemplates` 不存在時新增的主題（`custom_<時間>`、沒填圖示用 🏷️）被保存並選用；同步失敗只記錄 `Profile preference sync failed:`。
      - 改名視窗：開兩次只有一個、點背景關閉；選頭像時檔案清單是空的不上傳。
    - 變異測試（`profile.js`，16 個）：全部讓測試失敗（第一次跑時換日時間的預設值 5 沒被測到，改成讓第一個測試不存換日時間後也會失敗）。
    - 沒有測的（剩下 14 個分支臂（istanbul 的計法，#376 P3-2 更正），都是畫面上的變化）：能量條的中／低顏色、連續 30 天以上的火焰、防護罩待使用的樣式、原生分享時的按鈕文字、XP 表最後一段、分享卡缺連續天數／XP 時的 0、上傳沒回網址時保留原頭像、清空自訂稱號、熱度圖最高一級、改名成功後 0.8 秒內視窗已被關掉。
  - #375 review 的 P3（`storageEdges.test.js` 新增 4 個、改 2 處）：
    - P3-1：原本「訪客的存檔」其實是還沒有本機使用者（設定前），改名為 “no local user yet (before setup)”；新增真正的訪客（本機 id、從未登入）：任務與能量的待上傳快照（`taskSyncPending:<id>`、`energySyncPending:<id>`、`energySavedHere:<id>`）留在訪客的 id 下，有讀 session，但 `supabase.from` 沒被呼叫。
    - P3-2：撤銷時記下的能量變化是 0（已滿）也算有記錄（改成「有值才算」的變異會失敗）；手動同步失敗時歷史與冷卻都不變；伺服器沒有個人資料列（PGRST116）時同步完成、保留本機的個人資料、任務與能量照常寫入；`createSignedUrl` 的有效期是一週（604800 秒）。
    - P3-3：兩個能量測試的名稱對調（−80 是退回記下的消耗、+60 是扣回記下的回復）；TEST-051 的覆蓋率數字更正（見下面那一項）。
    - 隔離：最外層的 `beforeEach` 對 4 個 Supabase mock 做 `mockReset()` 再設預設值（`clearAllMocks` 會留下排好但沒用到的 once 回應）。
    - 變異測試（`storage.js`，9 個）：全部讓測試失敗。
  - 記下但不改：
    - 訪客的待上傳快照會一直留著：訪客沒有 session，快照從來不會送出；`pwa/js` 裡也找不到清掉 `<key>:<訪客 id>` 的地方。訪客看不到待上傳的數字（狀態列看的是 session 的擁有者），所以無害，只是會累積。登入成帳號時要不要清掉，留給同步那邊（BUG-200 系列）判斷。
    - `platform/notifications.js` 沒有任何地方 import；它的測試 mock 的名稱也已經不存在。不補測試。
    - 復原刪除時有目標值的那條路徑，`Math.min(energy.maxEnergy, …)` 沒有檢查快取的上限是不是數字；只有快取壞掉才會碰到，記下不改。

- [x] **TEST-051＋#368 review 的 P3** 資料儲存與同步（`storage.js`）其餘的路徑；頁面切換提早結束時釋放 Pixi 場景；佐證照片格式檢查的錨點（2026-12-09；v1.42.64）
  - TEST-051：`storage.js` 敘述 94.8% → 99.1%、分支 90.2% → 97.0%（整個測試套件，以同一個 main 量前後；#375 review 的 P3-3 更正了原本記的 94.3%→98.9%／89.3%→96%，那是拿不同版本的 main 比的）。
    - 新檔 `tests/integration/storageEdges.test.js`（72 個）：
      - 撤銷被中斷、刪除紀錄沒有存目標值（舊版寫的）時 `recoverPendingSessionDeletions()` 的退路：從那筆 Session 扣回 XP（不低於 0、沒有總數算 0、沒有 XP 不變）；能量用 `legacyUndoEnergyTarget()`（記下的能量變化優先、先還成本再扣獲得、上限與 0、沒有數字時當滿的 100）；只存了一個目標值時另一個用退路；Session 已不在快取時照樣結清；已結清的只拿掉又出現的 Session、不寫待上傳資料；別的帳號的快取與空的紀錄不碰。
      - `loadFromRemote()` 停下的情況：profile／tasks／能量查詢失敗（能量沒有資料列不算失敗）；待上傳的 profile、能量、任務（上傳或刪除）送出前就登出，或伺服器拒絕：同步停下、資料照舊等待；沒有任務清單的舊快照直接清掉、不寫入；頭像路徑簽發一週的網址、簽不出時留空、簽發時換了帳號就停下。
      - 頭像上傳（副檔名轉小寫、去掉符號、沒有就用 jpg；上傳或簽發失敗；沒有網址）與 `resolveAvatarUrl()`（網址直接用、登出時沒有、別的帳號拒絕）。
      - 訪客的開發工具備份 `readGuestDevBackup()`：讀不出、不是自己的、讀 session 失敗或過期、已登入、讀的期間換了使用者時都沒有。
      - 手動同步：一小時 3 次（超過一小時的不算、也不留下）、登出時拒絕且不開始冷卻。
      - `upsertEnergy()` 不送別的帳號的；`deleteSession()` 被拒時回報；`startTrial()` 之後 Pro 更新失敗不影響試用；本機設定的預設值與讀寫；訪客的任務與能量不送出。
    - 其他檔案：試用起始時間不是時間（`storage.test.js`）、起始時間晚於伺服器的結束時間時不顯示進度條（`proSettingsProjection.test.js`）、streak 解鎖回應：拒絕時的 `granted_at` 不是時間、空清單、沒有包在清單裡的一列（`streakUnlock.test.js`）、舊版資料遷移缺的欄位與找不到目標的紀錄（`storage.test.js`）。
    - 變異測試（`storage.js`，53 個）：52 個讓測試失敗；剩下 1 個（找不到目標時改用第一個任務）結果相同，因為遷移出來的任務都是同樣的預設值，改成「找不到就出錯」的版本會失敗。
    - 沒有測的：只有內部呼叫才會走到的防呆（擁有者或 id 是空的）；`saveUserLocal()` 的 `catch` 不會發生（`set()` 不會丟出錯誤）。
  - #368 review 的 P3：
    - P3-1：`routerEdges.test.js` 新增 1 個，延遲載入的頁面在載入中被取代、載入失敗後、首頁被取代時都釋放 Pixi 場景（拿掉這三處的 `release` 的變異都會失敗）。
    - P3-2：`proofStore.test.js` 的格式檢查加 3 個（後面接著別的內容、在網址中間、base64 中有空白），拿掉 `^` 或 `$`、接受任何內容的變異都會失敗。

- [x] **BUG-240** #372 獨立 review 的 P3：key 在拉取期間變得存得下，期間存的快照帶著選擇，送兩次；從 v1.21 的全域快照送出時，它在上傳期間被搬進帳號專屬的 key，選擇延到下一次拉取；文件的限制寫得不準（#372 的獨立 review，2026-12-08；v1.42.63）
  - P3-1（v1.42.62 也是；probe R239-K）：拉取開始時 key 存不下，上傳期間有儲存，新的快照帶著選擇；上傳結束時 key 存得下了，拉取把選擇存進 key、由 key 送出，快照仍帶著它，那次儲存的上傳確認時又存回 key，下一次拉取再送一次。
  - P3-2（v1.42.61 起；R236-OK2）：帳號專屬的 key 存不下，拉取從全域快照送出；上傳期間同步狀態讀取把它搬進帳號專屬的 key，全域的不在了，拉取當成「不在了」不送。這次拉取接著讀回伺服器的 `is_public`（公開），選擇延到下一次拉取，那個快照也再上傳一次。
  - 修正（`storage.js`，拉取）：
    - 從 key 送出選擇之後，也拿掉這個帳號快照裡的選擇（`stripLegacyOptOuts()`，和送出快照帶著的選擇之後一樣）。
    - 從全域快照送出、全域的已不是這個帳號的：看帳號專屬的 key。拉取開始時那裡沒有這個帳號的快照，現在有的是送出的那一份（搬過去的），或之後的儲存寫的：它只帶著它接手的選擇（從搬過去的那一份，或全域的被清掉時存進 key、由 key 送出）。照它決定送不送，是送出的那一份就清掉。（BUG-207S 更正：原本寫成「現在有的都是從送出的那一份來的」，#373 獨立 review 的 P3。）
  - 文件：
    - BUG-239 的限制寫成「v1.42.60 的分頁不讀 BUG-236 的改寫與記錄」，實際上它讀得到選擇記錄，只是不懂改寫與寬鬆比對、看不到只記在記憶體裡的選擇，已更正。
    - 補記限制 R239-V60：v1.42.60 的分頁的上傳在拉取送出、拿掉選擇之後才確認，把選擇存回 key，多送一次、值再上傳一次（無害）。
    - CHANGELOG 1.42.61 的「同一版本的另一個分頁也不再送出」補上例外：那個分頁因寫入錯誤只記在記憶體裡的（R236-E）。
  - 測試（`tests/integration/bug227-legacy-opt-out-storage-full.test.js`，加 4 個，共 42 個；main 上 3 個失敗）：
    - key 在上傳結束時才存得下、期間的儲存保留了選擇：送一次，快照不再帶著它，那次儲存確認後 key 不寫回。
    - 全域快照搬進帳號專屬的 key：這次拉取送出，一次，搬過去的那一份清掉，不再上傳。（上傳期間搬走的；送出選擇期間才搬走的仍留著、下一次拉取再上傳一次，BUG-241。）
    - 搬過去之後被儲存取代（保留了選擇）：這次拉取送出，一次。
    - 搬過去之後被另一個分頁的拉取送出：不再送。main 上也通過，用來抓「不在了就照送出的那一份」的變異。
  - 變異測試：9 種，8 種被抓到：key 送出後不拿掉；永遠看送出時的 key（main）；全域的還在也看帳號專屬的；搬過去的只在是送出的那一份時才看；照送出時的 key 決定、清掉送出時的 key；不在了就照送出的那一份；送出快照帶著的選擇之後不拿掉。
    - 存活的「key 送出前就拿掉」等價：key 留到確認送出為止，送出失敗時選擇仍在 key 裡。
  - 停止規則：這條舊選擇的路徑之後再出現的 P3，一律記進 Backlog，不再立刻開 PR 追；資源轉到 BUG-235。

- [x] **BUG-239** #371 獨立 review 的 P3：拉取決定送不送舊的「不上排行榜」選擇時，用的是開始時讀到的快照；選擇遺失、延到下一次拉取，或送兩次（#371 的獨立 review，2026-12-08；v1.42.62）
  - P3-1（v1.42.61 產生的，main 之前沒有；probe R236-A）：拉取以開始時讀到的快照決定（`optOutKept`），上傳結束時存著的快照之後才帶上選擇，卻被 `isSnapshotAsSent()` 當成送出的那一份清掉，沒有送出。
    - 路徑 a：v1.21 的全域快照在上傳期間被搬進帳號專屬的 key（同步狀態讀取），值相同的儲存寫出帶著 `legacyOptOut` 的快照。
    - 路徑 b：v1.41.17 的分頁寫入 `isPublic: false` 的未標記快照，送出的那一份沒有 `isPublic`。
  - P3-2（v1.42.61 產生的；R236-C）：上傳期間有儲存取代了快照，選擇延到下一次拉取。這次拉取接著讀回伺服器的 `is_public`（公開），設定頁顯示已開啟，伺服器那一列在下一次拉取前一直公開。
  - P3-4（main 上也是；R236-D）：拉取等待送出選擇時有儲存，新的快照帶著選擇，下一次拉取再送一次。
  - 修正（`storage.js`，拉取送出待同步的個人資料後）：
    - 照存著的快照決定（`keepLegacyLeaderboardOptOut(userId, get(pendingProfileKey))`），不看送出的那一份，也不管它是不是送出的那一份：之後才帶上的照樣送出；被取代的，取代它的儲存保留的選擇在這次送出；被設定裡的選擇拿掉的不送。
    - 不在了就不送：拿走它的那方已經處理過選擇（另一個分頁的拉取送出了，或上傳確認時存回 key）；這時補送，可能違反另一個分頁剛做的選擇（記錄存不下時那個分頁只拿掉了快照裡的）。
    - 送出之後，這個帳號的快照不再帶著它（`stripLegacyOptOuts()`，從 BUG-236 設定裡的改寫抽出）：送出期間存的那一份就不會再送一次。
  - 限制（舊版本的分頁同時開著，不修）：
    - v1.42.59 的分頁（還有 BUG-227）在拉取上傳期間儲存，新的快照沒帶著選擇，也沒存進 key：不送出（R236-V59；它的上傳已確認、快照已清掉時也一樣，不在了就不送）。
    - v1.42.60 的分頁讀得到選擇記錄，但不懂 BUG-236 的改寫與寬鬆比對，也看不到只記在記憶體裡的選擇：在它拉取或上傳期間，這裡做出的選擇（記錄存不下）擋不住它（R236-V60，main 上也是）。（BUG-240 更正：原本寫成「不讀改寫與記錄」。）
    - v1.42.60 的分頁的上傳在這裡的拉取送出、拿掉選擇之後才確認：它以上傳開始時的快照把選擇存回 key，快照留著，下一次拉取再送一次、值再上傳一次（R239-V60，BUG-240 補記）。多送的是同一個 `is_public=false` 與相同的值，無害。
    - 理由：舊版本的分頁本身在空間不足時就會在很多路徑弄丟或重送選擇，補其中一條，代價是可能違反同版本分頁裡的明確選擇。
  - 也記下（main 上也是）：另一個分頁在記憶體裡記著選擇（寫入錯誤），這裡的選擇記錄存不下時，那個分頁的拉取仍送出（R236-E）。多送的是 `is_public=false`：最壞是把另一處剛選的「上排行榜」改回去，不會讓人在不願意時公開。
  - CHANGELOG 1.42.61 的「另一個分頁」改為「同一版本的另一個分頁」（P3-3）。
  - 測試（`tests/integration/bug227-legacy-opt-out-storage-full.test.js`，加 4 個、改 1 個，共 38 個；新的與改的在 main 上 4 個失敗）：
    - 之後才帶上選擇的（全域快照搬進來、舊版本的分頁寫入）：送出，一次。
    - 送出期間又存了一次：送出後新的快照不再帶著它，一次。
    - 不在了（另一個分頁的拉取已送出）：不再送。main 上也通過，用來抓「不在了就照送出的那一份」的變異。
    - 改：BUG-236 的「拉取上傳期間又存了一次」原本預期延到下一次拉取，現在這次拉取送出，新的快照不再帶著它，總共一次。
    - 假伺服器：送出選擇可以暫停（`optOutMode: 'held'`）。
  - 變異測試：11 種，10 種被抓到：讀送出的那一份、不在了就照送出的那一份、只在是送出的那一份時（#371 的做法）、送出後不拿掉、送出前就拿掉（送出失敗時選擇遺失）；拿掉時也改另一個帳號的、只改帳號專屬的、只改全域的、不寫入；設定裡的選擇不拿掉。
    - 存活的「上傳前不先存進 key」等價：上傳結束後照存著的快照再存一次；只有存著的被不保留選擇的分頁取代時才有差，同版本的取代一定保留。

- [x] **BUG-236** #370 獨立 review 的 P3：拉取已送出的舊選擇被較早的上傳確認放回 key 再送一次；在設定裡做選擇、記錄存不下時只記在記憶體，重新載入後舊選擇送出；拉取依記錄擋下 key 的那一半沒有測試（#370 的獨立 review 與 delta review，2026-12-08；v1.42.61）
  - P3-1（v1.42.60 產生的，main 之前直接把選擇弄丟；probe R3）：儲存的快照帶著 `legacyOptOut`、上傳進行中；拉取送出選擇並清掉快照（空間因此空出來）。之後那次上傳才確認，`settleOwnerPendingSnapshot()` 以上傳開始時的快照把選擇寫回 key，下一次拉取再送一次。
  - 同一類、補測試時找到：拉取送出快照期間又存了一次（key 存不下），新的快照帶著選擇，拉取照樣以送出時讀到的快照送出它，下一次拉取再送一次。
  - P3-2（v1.42.60 已記為限制）：BUG-227 的情況裡選擇本身存不下，`leaderboardChoiceMade:<owner>` 只短 3 個字元，幾乎一定也存不下，只記在記憶體。重新載入後，開機的 `saveUser()`（設定裡只呼叫 `saveUserLocal()`，不寫快照）把舊選擇搬回來，拉取送出，蓋掉設定的選擇。
  - delta review 的 P3：拉取依選擇記錄丟掉 key 的那一半（#370 的第二次 Codex review），變異「照樣送出」「key 留著」都沒被抓到。
  - 修正（`storage.js`）：
    - `withoutLegacyOptOut()`：快照拿掉它帶著的舊選擇（新欄位，或沒有標記的快照的 `isPublic: false`）。上傳不送 `is_public`，送出的值不變。
    - `isSnapshotAsSent()`：存著的快照是不是送出的那一份，不管舊選擇被拿掉與否。
    - 上傳確認時（`settleOwnerPendingSnapshot()`）：只有存著的仍是送出的那一份才處理，而且看存著的快照有沒有舊選擇。被取代了，取代它的儲存已保留選擇；不在了，拉取已送出。
    - 拉取送出待同步的個人資料後：同樣只看存著的、仍是送出的那一份；清掉時也以 `isSnapshotAsSent()` 比對。
    - 在設定裡做選擇、記錄存不下時（`clearLeaderboardOptOutPending()`）：除了記在記憶體，也從這個帳號的快照（帳號專屬的與全域的）拿掉舊選擇。改寫後比原本小，空間滿也寫得進去；上傳或拉取送出中的那一份仍被當成送出的，確認後照樣清掉。
    - 為什麼不在記錄存得下時也改寫：#370 的 Codex review 就是因為改寫快照，上傳確認時讀到上傳開始時的快照；現在確認時改讀存著的，改寫才安全。但記錄存得下時用不到，只在存不下時才改寫。
  - 測試（`tests/integration/bug227-legacy-opt-out-storage-full.test.js`，加 10 個，共 34 個；main 上新的有 7 個失敗）：
    - 拉取送出選擇之後，較早那次上傳才確認：key 不寫回，只送一次。拉取送出期間又存了一次：只有下一次拉取送出，一次（BUG-239 改為這次拉取送出，新的快照不再帶著它）。
    - key 在選擇之後才被寫入：較舊版本的分頁（記錄存得下）、同版本的另一個分頁（這頁的選擇只在記憶體）：拉取不送、key 清掉。這兩個在 main 上也通過，用來抓 delta review 的變異。
    - 記錄存不下：重新載入之後，儲存與拉取不送（帳號專屬的、全域的）；儲存的上傳進行中，確認後快照清掉，下一次拉取不送選擇、也不再送一次值；另一個分頁的上傳、另一個分頁的拉取都不送；另一個帳號的全域快照不動（main 上也通過，用來抓「也改另一個帳號的」）。
    - 每個分頁用自己的模組（`vi.resetModules()`）：選擇記在記憶體，會帶到之後的測試。第一版的測試共用模組，「上傳進行中」那個在 main 上也通過。
  - 變異測試：17 種（以這個測試檔、BUG-219 的測試與 `storage-mapping` 單元測試跑），16 種被抓到：上傳確認時用 main 的做法、讀上傳開始時的快照、完全相同才算；拉取用 main 的條件、讀送出時的快照、不比對是不是送出的那一份、完全相同才清；不拿掉新欄位、不拿掉沒有標記的 `isPublic`；不改寫、只改帳號專屬的、只改全域的、也改另一個帳號的、不記在記憶體；拉取有選擇時照樣送出 key、key 留著。
    - 存活的「有標記的也拿掉 `isPublic: false`」等價：快照的值只拿來上傳，`is_public` 不上傳；有標記的快照也不以 `isPublic` 判斷舊選擇。
  - 一起記下（main 上原本就有）：BUG-237（probe R10）、BUG-238（probe R9）。

- [x] **BUG-227** 「不上排行榜」的選擇（v1.41.17 以前離線時做的，存在個人資料的待同步快照裡）存不下時（空間滿），仍然覆寫或清掉唯一記著它的快照，選擇遺失（#362 的 Codex review 時從程式碼看到，2026-12-08；main 上原本就有；P3；v1.42.60）
  - `keepLegacyLeaderboardOptOut()` 寫入 `leaderboardOptOutPending:<owner>` 失敗時，呼叫的地方照樣繼續：
    - `writeProfileSnapshot()` 以新的快照覆寫帳號專屬的舊快照（`isPublic: false`、沒有 `fields`）；
    - 拉取（`loadFromRemote()`）送出待同步的個人資料後清掉快照。
  - 之後的個人資料上傳不送 `is_public`，拉取只在有那個 key 時送出選擇：選擇遺失，排行榜照舊公開。
  - 上面兩條只有在那個很小的 key 寫不進去、但快照寫得進去（或上傳成功）時才會碰到，而且只限 v1.41.17 以前離線時做的選擇。
  - 第三條（#362 的第二次獨立 review，probe R4）：v1.21 全域快照的遷移（`loadOwnerPendingSnapshot()`）寫不進帳號專屬的 key 時仍清掉全域的，也不保留選擇；不需要上面的條件，見 BUG-228。
  - 第四條（v1.42.52 的 `dropOwnersLegacySnapshot()` 產生的，#362 的第四次獨立 review，probe A1、A2）：選擇存不下時先移除全域快照、再存一次，仍存不下才放回；若放回也失敗，全域快照與選擇一起遺失。只在寫入錯誤（所有 `setItem` 都失敗、`removeItem` 成功，不是空間不足）時發生：空間不足時放回的是剛騰出的同樣大小，一定成功。這時舊的值也不會再被送出（v1.42.51 會送出，XP 回到舊的）。方向：放回失敗時把選擇記在記憶體裡，由這次執行的下一次拉取送出。
  - 補測試時找到（main 上就有，probe P227-EXPLICIT、P227-EXPLICIT-SCOPED）：在設定裡明確選擇上排行榜（`clearLeaderboardOptOutPending()`）之後，帳號專屬或全域的舊快照仍帶著 `isPublic: false`；之後的儲存或拉取把它移回 key 並送出，蓋掉這個明確的選擇。
  - 修正（`storage.js`）：
    - `holdsLegacyOptOut()`：快照帶著舊的選擇，條件是沒有標記（沒有 `fields: 'pro014e2'`）且 `isPublic: false`，或帶著新欄位 `legacyOptOut: true`。
    - `writeProfileSnapshot()`：選擇存不進 key 時，新的快照帶著 `legacyOptOut: true`，不再隨舊快照遺失。
    - `settleOwnerPendingSnapshot()`：上傳確認後，快照帶著的選擇仍存不下時，不清掉快照（它是唯一記著選擇的），由拉取送出。
    - 拉取送出待同步的個人資料時，選擇存不下就先送出選擇（`sendLeaderboardOptOut()`，從原本的拉取程式抽出），再清掉快照。送出失敗時快照留著，下一次拉取再送。
    - `dropOwnersLegacySnapshot()` 放回全域快照也失敗（寫入錯誤）時，把選擇記在記憶體（`_legacyOptOutsInMemory`），這次執行的下一次拉取送出。
    - 在設定裡做出選擇時（`clearLeaderboardOptOutPending()`），清掉記憶體裡的，並記下這個帳號做過選擇（`leaderboardChoiceMade:<owner>`；存不下時記在記憶體）：之後 `holdsLegacyOptOut()` 對這個帳號一律為否，快照裡的舊選擇不再搬回 key、不再送出，快照的值照樣送出。
      - 記在快照旁邊，不改寫快照（#370 的 Codex review，P2）：PR 第一版改寫快照（標記、拿掉 `legacyOptOut`），但上傳確認時（`settleOwnerPendingSnapshot()`）用的是上傳開始時的快照，又把選擇放回 key，下一次拉取送出，蓋掉剛確認的選擇；拉取在選擇存不下時，也是在上傳個人資料的 await 之後才送出選擇。改寫快照也讓上傳中的快照確認後清不掉，下一次拉取再送一次已送出的值。現在兩處都看這個記錄，快照不動。
      - 拉取送出 key 或記憶體裡的選擇前也看這個記錄（#370 的第二次 Codex review，P2）：另一個分頁在記憶體裡記著的，這裡做出的選擇清不到，那個分頁的拉取原本照樣送出。有記錄時丟掉 key 與記憶體裡的，不送。
    - 限制：記錄存不下時（空間不足）只記在記憶體，重新載入之後，快照裡的舊選擇仍可能送出。BUG-236 已處理：記錄存不下時，也從快照拿掉舊選擇。
  - 測試：新的 `tests/integration/bug227-legacy-opt-out-storage-full.test.js`，24 個，main 上 17 個失敗（BUG-227、BUG-228 一起）。BUG-227 的部分：
    - 帳號的快照帶著選擇、key 存不下：儲存取代快照並上傳失敗時，新的快照帶著它，下一次拉取只送一次；上傳成功時快照留著，直到拉取送出；key 之後存得下時，選擇移到 key、快照清掉；拉取送出快照時 key 仍存不下，先送出選擇（一次）；選擇送出失敗時快照留著，下一次拉取送出。
    - 全域快照帶著選擇、什麼都寫不進去（寫入錯誤）：移除後放不回去，這次執行的下一次拉取送出。
    - 設定裡的選擇取代快照裡的舊選擇：帳號專屬的快照、拉取原樣送出的快照、這個帳號的全域快照、帶著新欄位的、記在記憶體裡的都不再送出；另一個帳號的全域快照不動。
    - 上傳進行中做出選擇（#370 的 Codex review）：儲存的上傳確認後不把選擇放回 key、快照清掉；拉取（key 存不下）不送出選擇、快照清掉；之後的執行（重新載入）仍以選擇為準；另一個分頁記在記憶體裡的，那個分頁的拉取不送（兩個 `storage.js` 實例）；記錄存不下時記在記憶體，這次執行不送。
  - 變異測試：26 種（BUG-227、BUG-228 一起；以新測試檔、BUG-219 的測試與 `storage-mapping` 單元測試跑），24 種被抓到，例如：不讀新欄位、舊規則也套用到有標記的、`writeProfileSnapshot()` 不帶或一律帶新欄位、放回失敗不記在記憶體、上傳確認後照樣清掉（main）、拉取在 key 存不下時不送選擇（main）、拉取在清掉快照之後才送、拉取不讀或不清記憶體、不記下設定的選擇（main）、記錄存不下時不記在記憶體、不讀記錄、只讀記憶體、拉取不看選擇照樣送出、拉取送出選擇取代了的 key 或記憶體裡的。
    - 存活的 2 種等價：「另一個帳號的記錄當成這個帳號的」（記錄的 key 本身就是這個帳號專屬的）；「選擇取代了的不從記憶體丟掉」（記錄在這次執行裡一直都在，記憶體裡的之後不會再被看）。

- [x] **BUG-228** v1.21 全域待同步快照的遷移：空間滿時寫不進帳號專屬的 key，仍清掉全域的；以及帳號專屬的快照存不下、上傳還在進行時開始的拉取，送出舊的值（#362 的第二次獨立 review，2026-12-08；main 上原本就有；只影響執行過 v1.21 預覽版的裝置；P3；v1.42.60）
  - 遷移：`loadOwnerPendingSnapshot()` 不看 `set(key, legacy)` 是否成功，照樣 `clearPendingSnapshot(baseKey, legacy)`。空間滿時（例如離線時同步狀態 `getPendingSyncSummary()`、`energyWaiting()` 讀到），全域快照與裡面「不上排行榜」的選擇都沒了；這次讀取回報有等著的，之後的拉取什麼都不送，以伺服器的值寫回這裡（probe P-OFFLINE-READ）。
  - 順序：這個帳號的快照存不下（空間滿）、它的上傳還在進行時開始拉取，拉取遷移並送出全域的舊值，在新的之後到達，伺服器回到舊的值（probe P-CONCURRENT-PULL；#362 第一版因為先移除全域的，這個順序反而對，但一般的順序兩個值都遺失）。
  - 修正（`storage.js`）：
    - 遷移（`loadOwnerPendingSnapshot()`）只在寫進帳號專屬的 key 之後才清掉全域的；寫不進去時回傳全域的 key 與快照，拉取送出後清掉的是那個 key。
    - `writeOwnerPendingSnapshot()`：帳號專屬的快照存不下時，以新的值取代同一個帳號的全域快照（`replaceOwnersLegacySnapshot()`，大小差不多），保留它帶著的選擇（BUG-227 的新欄位）；舊的值不再被遷移、送出，蓋掉新的。另一個帳號的全域快照不動。
    - 任務：`saveOwnerPendingTasks()` 存下帳號專屬的快照之後，移除同一個帳號的全域快照（它的任務與墓碑已經在 `previous` 裡）；留著的話，之後的拉取會遷移、再送一次。
  - 行為改變：BUG-219 的兩個測試（帳號專屬的快照存不下、上傳失敗）原本預期全域快照被移除，改為「全域快照帶著新的值」，兩次拉取都只送新的值。
  - 測試（同一個新檔案）：只有這個帳號的全域快照、key 存不下時：同步狀態讀到它時它留著，下一次拉取送出；拉取時仍存不下，從原處送出後清掉；個人資料帶著選擇的，兩者都送出。新的快照存不下、有較舊的全域快照時：上傳進行中又拉取，伺服器留著新的值；舊的帶著存不下的選擇，新的帶著它；另一個帳號的全域快照不動。任務：key 存不下時讀到，之後的儲存存下自己的 key，全域的移除。

- [x] **TEST-204** `sw-precache` e2e 的「on Home the page fetches Pixi only after the Orbit Window runtime starts mounting」：時間斷言量到的是 MutationObserver 的延遲，機器忙時會失敗（#354 的本機 e2e，2026-12-07；只改測試；v1.42.60）
  - 情況：`mount()` 設成 loading 後同步呼叫 `import()`，Pixi 的請求在這時開始；observer 的回呼是 microtask，要等這段同步程式跑完才記下時間。斷言容許 5ms，那次差 11ms（同時在跑整套 vitest）；機器空下來重跑就通過。真正要驗證的「Pixi 在 DOMContentLoaded 之後才抓」不受影響。
  - 修正（只改測試）：init script 包住 `HTMLElement.prototype.dataset` 的 getter：對有 `data-orbit-runtime-host` 的元素回傳 Proxy，在 `runtimeStatus` 設為 `loading` 的同一刻記下時間。斷言改為 Pixi 請求的 `startTime` 不早於那一刻，拿掉 5ms 的容許。
  - 驗證：同時跑整套 vitest（`--maxWorkers=3`）的負載下 `--repeat-each=8` 全過。變異：`mount()` 先載入 Pixi、20ms 後才設 loading 時，測試失敗（舊的寫法容許 5ms，量不出這種順序）。

- [x] **BUG-223** 拉取期間、空間滿時新增或修改的任務（快取寫不進去；待同步快照存不下，或存下了）：拉取寫回時不留它，頁面暫時沒有新增的任務，改名在下一次儲存後遺失（#354 的第二次獨立 review 以 probe 確認，2026-12-07；main 上原本就有；v1.42.59）；一起處理 #363 第三次獨立 review 的 P3
  - 情況：快取有任務清單時，`loadFromRemote()` 寫回等著上傳的任務只用快取的版本（`cachedTaskById`）。快取寫不進去時，修改只記在頁面（`_unstoredTaskChanges`）或待同步快照裡，寫回的清單沒有它，或是伺服器上的舊版本，app 接著讀了這份清單：
    - 新增的任務：頁面沒有它，要等它上傳之後的下一次拉取才回來（v1.42.58 起，下一次儲存不再當成刪除送出）。
    - 改名（任何修改）：頁面顯示舊版本；下一次儲存以快取目前的版本重送記住的修改（`saveTasks()` 的「sent again, in their current version」），也就是舊名，改名遺失，伺服器與快取都是舊名（2026-12-08 在 main 上以 probe 確認，比原本記錄的嚴重）。
    - 只有快取寫不進去、只在快照裡的新增任務，拉取送出快照的期間又存了一次（這次上傳在查詢前沒確認）：寫回時也不在快取（#363 第三次獨立 review 的 P-F-PULL-WINDOW-WRITEBACK；v1.42.58 的快照留著清單沒有的任務之後才有的觸發點）。
  - 修正：寫回時，等著上傳的任務（`waitingTasks()`：待同步快照的，再以頁面記住、快照沒存下的修改覆蓋）用這台裝置的版本：
    - 快取有的，除非頁面記住了它的修改，照快取的版本：快照的可能比快取的舊（另一個分頁的快取寫入成功、快照寫入失敗時）。
    - 拉取期間另一個分頁在快取裡改過的，照快取的版本，當成較新的（看不出先後，見 BUG-234）。另一個分頁從快取刪除、這裡改過、快照沒存下的，照這裡的版本：這種記住的修改下一次拉取會送出，寫回時不留只會讓頁面暫時沒有它。
    - 快照存下的修改（只有快取寫不進去；`_unstoredTasksInSnapshot`）照快照現在的版本，快照已經沒有它就不寫回（#369 的獨立 review，P2，這版第一版造成的）：快照是這台裝置共用的，另一個分頁可能已經送出、刪除或再改過它；這種修改由快照送出，下一次拉取一開始就忘掉（在那之前的儲存仍會送出它，見下面 #369 的第二次獨立 review）。第一版把頁面的版本疊上去：另一個分頁刪除了它（刪除已確認，或墓碑還在快照），寫回讓它回到清單，下一次儲存把它重新上傳、丟掉墓碑，任務復活（probe P-R1、P-R2）；另一個分頁在查詢前又改過的，較舊的版本蓋掉它（P-R11）。另一個分頁只存下快照的較晚修改（P-R8，快取有清單）：main 寫回快取的舊版本（等於伺服器的），第一版寫回這頁的，現在照快照的。改在 `waitingTasks()`，快取沒有清單時的寫回也一樣：main 與第一版寫回這頁的版本，另一個分頁刪除的會復活並上傳（第二次 review 的 Q2，v1.42.58 上就有），較晚的快照版本被蓋掉（Q4）。
    - 疊在快取的版本上，快取沒有的疊在伺服器的版本上：等著的只有會上傳的欄位，沒有這台裝置的圖示（`iconImg`）與 `createdAt`。原型（review 的方向）直接取代，改名時把自訂圖示弄丟；它也只看頁面記住的，修不到只在快照裡的。
  - 測試（新的 `tests/integration/bug223-pull-keeps-unstored-change.test.js`，17 個；main 上 9 個失敗，原型 2 個失敗，這版第一版 3 個失敗）：
    - 兩個都寫不進去、上傳失敗：新增的，拉取留著、下一次儲存送出，或下一次拉取送出；改名的，拉取留著新名字；拉取查詢時快取沒有清單、寫回時有，照這頁的版本；刪除的（BUG-217）仍不留；另一個帳號記住的修改不寫進這個帳號的清單。
    - 拉取之後：儲存不丟掉改名，並送出；只有快取寫不進去時新增、改名的，寫回的清單有它；拉取期間另一個分頁刪除、這裡改名的，照這裡的版本，下一次拉取送出。
    - 寫回的版本：改名的保留這台裝置的圖示與 `createdAt`；只在快照裡、拉取送出快照期間又存了一次的，寫回（伺服器的 `createdAt`）；快取有、快照是另一個分頁較舊的，照快取的版本。
    - 快照存下的修改與另一個分頁（#369 的獨立 review）：這裡改名、另一個分頁刪除（刪除已確認）的，拉取不寫回，之後的儲存也不送；墓碑還在快照的，儲存留著墓碑，下一次拉取刪除；拉取送出記住的修改期間這裡改名、查詢前另一個分頁又改名的，照另一個分頁的。
    - 測試的假伺服器在上傳時補上 `created_at`（欄位預設值，上傳不送它）。
  - 變異測試：17 種，16 種被抓到。第一版的 13 種：不留、不看另一個分頁的修改、快照的取代快取的版本、只看頁面記住的（原型）、只補快取沒有的、不疊在快取的版本上、不疊在伺服器的版本上、直接取代（原型）、反過來疊、查詢時沒有快取清單也當成另一個分頁改過、另一個分頁的刪除當成修改、只看快照的。
    - 快照存下的修改（#369 的獨立 review）：4 種全部被抓到：照樣疊上頁面的版本（第一版）、整個不寫回、只在快照沒有它時跳過、只在快照有它時跳過。
    - 存活的「沒有清單時也做」等價：沒有清單時，裝置的任務本來就是 `waitingTasks()`，疊上去結果相同；快取不是這個帳號的時，`localTaskIds` 是空的，不寫回任何一個，變異版只把等著的版本借給伺服器版本的 `withDeviceTaskFields()`（`sSince` 取較晚的一天；那個修改下一次上傳本來就會送出）。
  - #363 第三次獨立 review 的 P3：
    - P-F-PULL-WINDOW-WRITEBACK：見上面，這版修正。
    - 伺服器一直拒絕的任務讓之後每次拉取都失敗：記為 BUG-230。
    - 另一個分頁刪除、快取寫入成功但快照寫入失敗時，這頁再上傳它：記為 BUG-231。
    - BUG-222 的紀錄：被抓到的變異清單（混入前一輪的名稱、漏了「快照留著這裡刪除的內容」）已更正；存活變異「刪除也帶著留下」的理由補上另一個分頁刪除的情況。
  - #369 的第二次獨立 review（488261a，沒有 P1／P2），P3 在 v1.42.60（BUG-227 的 PR）處理：
    - 快照存下的修改，被另一個分頁的拉取原樣送出、快照清掉，這頁的拉取不寫回它，但頁面仍記著它：下一次儲存以快取的舊版本重送，改名遺失（probe Q1、Q1-REAL；main 也一樣，第一版沒有）。v1.42.60：拉取算好寫回的清單之後，忘掉快照已經不帶著的修改（`forgetTaskChangesGoneFromSnapshot()`；刪除除外）。不能更早：伺服器的回答是查詢時讀的，可能還帶著另一個分頁之後刪除的任務，忘掉了就照伺服器的寫回（快取沒有清單時，Q2 的任務在下一次拉取前又顯示出來）。
    - 接受：同一個情況下，頁面在下一次拉取前顯示舊名（快取的版本），新增的任務在下一次拉取前不顯示（Q1c）；快取沒有清單時，改名的任務在下一次拉取前不顯示（Q3，main 寫回這頁的版本）。伺服器上的都正確。
    - 測試補上快取沒有清單時的路徑（Q2、Q4），以及 Q1。忘掉的變異 6 種，2 種被抓到（不忘掉、提早忘掉）；存活的 4 種效果等價：刪除也忘掉（寫回之後，它已經不會被寫回）、快照存下的全部忘掉（還在快照裡的由快照送出，下一次拉取一開始本來就忘掉）、墓碑也算快照帶著（任務不在寫回的清單，之後的儲存也不送它）、不檢查快照的帳號（key 本身是這個帳號的）。CHANGELOG 1.42.59 第二條補上「快取的任務清單讀不到時」的條件：快取有清單時，那是這版第一版造成、488261a 修好的，沒有發行過。
    - 另一個分頁的一般儲存，把這頁快照裡的改名換回舊版本並上傳（Q8-REAL；main 上就有）：記為 BUG-235。
  - #369 的獨立 review 的 P3（main 上原本就有，這版沒擴大）：
    - 空間一直滿、拉取自己寫快取也寫不進去時，改名仍在下一次儲存遺失（P-R6）：這版只在拉取寫得進去時有用（例如失敗的那次儲存較大，或空間已經釋放）。記為 BUG-232；CHANGELOG 寫明這個限制。
    - 拉取送出這頁記住的改名並確認、送出期間只有快取寫不進去又存了一次的：寫回取快取的舊版本，下一次儲存以快照重送舊版本（P-R12）。記為 BUG-233。
    - 另一個分頁先在快取改名、這頁後改名（兩個都寫不進去）：寫回照另一個分頁的，這頁較晚的改名遺失（P-R5）。記為 BUG-234。
    - 資訊性，不是退步：頁面記住的版本來自 `syncableTask()`，頁面副本沒有的欄位是明確的 undefined，疊上去會蓋掉快取的值，例如 `sSince`（P-R13；與快取寫得進去時的一般儲存、以及上傳送出的 `s_since` 一致）。寫回的新增任務沒有 `iconImg`、`createdAt`（今天新增的 S 任務下一次拉取前不計入每日 S 上限），排在其他裝置同時新增的任務之後（P-R10、P-R9；main 上它根本不在清單裡）。

- [x] **BUG-222** 空間滿時新增的任務（快取寫不進去；待同步快照存不下，或存下了），上傳確認後在這裡刪除：刪除不會送出，任務留在伺服器上，之後的拉取把它帶回來（#354 的第二次獨立 review 以 probe 確認，2026-12-07；main 上原本就有；v1.42.58）
  - 情況：`saveTasks()` 的快取寫不進去時不更新頁面記得的清單（`rememberPageTasks()`），讓下一次儲存仍看得到這裡的修改；新增的任務只記在 `_unstoredTaskChanges`。上傳確認後 `forgetConfirmedTaskChanges()` 忘掉它，頁面記得的清單也沒有它：之後在這裡刪除時，`removedIds` 是空的，儲存什麼都不送、不寫快照，同步狀態也顯示沒有等著的。伺服器與其他裝置留著它，空間恢復後的拉取把它寫回這裡。
  - 空間通常就是這樣滿的（新增任務讓快取與快照都變大），所以比 BUG-217 的情況更可能碰到。
  - #363 的獨立 review（probe P-GAP-1、P-GAP-2、P-TWO-c）：只有快取寫不進去、快照存下時也一樣，而且更常見（快照比快取小得多：`syncableTask()` 不存 `iconImg`）。快照存下時不記 `_unstoredTaskChanges`，快照上傳的確認也不看（`.then` 只在沒有快照時呼叫 `forgetConfirmedTaskChanges()`），頁面記得的清單沒有它。兩個都寫不進去時記下的，第一次上傳確認前若有第二次儲存存下快照，也一樣忘掉。
    - 上傳完成前就在這裡刪除時也一樣（補測試時找到）：新的快照拿掉它、不留墓碑，上傳稍後到達，任務留在伺服器上。
  - 修正（`storage.js`）：伺服器確認這頁記住的修改（`forgetConfirmedTaskChanges()`）時，記下這些任務（`_confirmedUnstoredTaskIds`，依帳號）。之後的儲存，清單裡已經沒有的，以刪除送出；和 `_unstoredTaskChanges` 裡的刪除一樣，也不留在快取裡。
    - 頁面再讀或存下清單（`rememberPageTasks()`）時清掉：那時頁面記得的清單已經有它，或頁面根本沒有它（重新讀取的快取沒有它），不是這裡刪除的。
    - 修改記下之後頁面再讀過清單的，確認時不記（#363 的兩次 Codex review，P2）：讀到的快取沒有它，記下的話，下一次儲存（即使只改別的任務）會把它當成刪除送出，刪掉伺服器上剛上傳的任務。不論是上傳進行中再讀，還是上傳失敗、再讀之後由拉取重送。`_pageTaskReads` 計數頁面讀或存清單的次數；儲存記下沒存下的修改時一併記下（`_unstoredTaskReads`），確認時不同就不記。PR 第二版在送出時才記下次數，拉取重送時記到的是再讀之後的。
    - 快取寫不進去時，即使快照存下，也把修改記在 `_unstoredTaskChanges`（原本只在快照也存不下時記；#363 的獨立 review）：之後在這裡刪除時送出它的刪除，快照帶著墓碑，上傳完成前刪除也一樣。快照的上傳確認（儲存送出的，以及拉取送出快照）也交給 `forgetConfirmedTaskChanges()` 比對版本：只確認這頁記住的修改；快照裡另一個分頁的任務不記，這頁沒有它，記下的話下一次儲存會刪掉它（review 建議的第一個方向「快照裡頁面清單沒有的都記」會這樣）。拉取送出快照後先確認，同一個版本不再由這頁送一次。
    - 快照存下的那些，記成快照帶著的（`_unstoredTasksInSnapshot`，#363 的獨立 review，P3，上一條造成的）：快照是這台裝置共用的，另一個分頁可能已經送出它，或之後又改了、刪了那個任務。拉取送出快照（或發現已經沒有）之後就忘掉，不再由這頁送一次自己的版本（不然舊版本蓋掉另一個分頁的新版本，或把它刪掉的任務再上傳）；同步狀態也不再因為它們顯示等著的。頁面讀過清單之後，這些不帶到下一次儲存：快照仍帶著它，或已經由另一個分頁送出、刪除。
    - 待同步快照裡等著的任務，這台裝置的清單沒有、也不是在這裡刪除的，新的快照照樣帶著（`saveOwnerPendingTasks()`，#363 的第四次 Codex review，P2）。原本丟掉它：快取從沒有它（空間滿），加它的頁面又讀過沒有它的清單時，沒有人送出它（main 上只有快取寫不進去時，上傳失敗的任務就這樣遺失，BUG-223）。PR 第五版改由頁面送出，但另一個分頁送出快照、又刪除了它時，頁面的拉取把它再上傳。
    - 記住的修改，頁面在那之後讀過清單的，不在清單裡時不當成刪除（#363 的第三次 Codex review，P2）：讀到的快取可能從沒有它，頁面之後也沒顯示過它。上一版把只有快取寫不進去時的修改也記下，上傳確認前頁面再讀、再存一個無關的修改，就把它當成刪除送出，刪掉伺服器上的任務；兩個都寫不進去時 main 上原本就這樣（BUG-217 的規則）。`_unstoredTaskReads` 改成每筆修改各自記下記錄時的讀取次數；記住的刪除照樣送出。這種修改照樣留著，之後每次拉取前送出，直到伺服器確認（原本下一次儲存就丟掉，上傳失敗的話任務就沒了）。帶到下一次儲存的修改保留原本的次數。
    - 刪除確認（`forgetConfirmedTaskDeletes()`）時也拿掉，下一次儲存不再送一次：不論刪除是帶著快照送出的、沒有快照時送出的，還是由拉取送出快照裡的。原型只在沒有快照時拿掉：只有快取寫不進去（快照存下）時，之後每次儲存都再送一次同一個刪除、再寫一次快照。
  - 測試（新的 `tests/integration/bug222-confirmed-unstored-delete.test.js`，21 個。前 14 個：8 個在 main 上失敗、2 個在原型、3 個在 PR 第一版、1 個在第二版失敗。#363 的獨立 review 後加的 7 個：5 個在 main 與第三版（db3c46f）失敗。第三次 Codex review 後加的 7 個：5 個在第四版（5d4f817）、5 個在 main 失敗。第二次獨立 review 後加的 5 個（另一個分頁）：3 個在第五版（2b35a9a）、3 個在第四版失敗。第四次 Codex review 後加的 3 個：3 個在第六版（e6ce087）、1 個在 main 失敗。整個檔案 36 個，main 上 20 個失敗）：空間恢復或仍滿時刪除，都送出；刪除失敗，等著、下一次拉取送出；由拉取確認的新增，之後的刪除也送出；刪除確認後，下一次儲存不再送（空間仍滿；只有快取寫不進去；刪除失敗、由拉取送出）；另一個分頁同時把它寫進快取，刪除後不留在這裡；上傳進行中（儲存或拉取送出）、或上傳失敗後拉取重送之前，頁面再讀清單，之後的儲存不刪除它。在 main 上就對的：先存一次（空間恢復）再刪除；另一個帳號的儲存不把它當刪除；頁面重新讀取清單、快取沒有它時，儲存不刪除任何任務。
    - 只有快取寫不進去（快照存下）時：上傳確認後刪除（空間恢復，或快取仍滿）、上傳完成前刪除、上傳失敗由拉取送出快照後刪除、兩個都寫不進去之後第二次儲存存下快照再確認，都送出刪除；拉取只送一次。上傳確認前頁面再讀清單，或快照裡另一個分頁的任務一起確認，之後的儲存不刪除它（這兩個防護在第三版就對）。
    - 上傳確認前頁面再讀清單（沒有它）、再存一個無關的修改：只有快取寫不進去、或兩個都寫不進去，上傳進行中或失敗，都不刪除它；失敗的由下一次拉取送出。頁面再讀之後另一個分頁把它寫進快取，之後兩次儲存也不刪除它。再讀之前就在這裡刪除的，刪除照樣送出（上傳進行中，或兩個都寫不進去、刪除失敗後由拉取送出）。
    - 只有快取寫不進去、另一個分頁同時：又改了那個任務，這頁的拉取不在快照之後送出自己的舊版本；送出快照後刪除了它，這頁的拉取不再上傳它，同步狀態在快照送出後不顯示等著的（頁面讀過清單、快照存不下的儲存之後也一樣）；舊快照仍帶著時由拉取送出一次。上傳確認、拉取（頁面沒有再讀）之後刪除，刪除送出。
    - 只有快取寫不進去、上傳失敗，頁面讀過清單之後在空間正常時存一個無關的修改：快照仍帶著它，下一次拉取上傳它；另一個分頁已經送出快照並刪除它，或在快照裡留了它的墓碑時，不再上傳。這裡刪除的任務，快照不再帶著它的內容，只留墓碑。
  - 變異測試：32 種，27 種被抓到（這份清單由 #363 的第三次獨立 review 更正，見 BUG-223）：
    - 確認與刪除：確認時不記、讀或存清單時不清、確認刪除時不拿掉、儲存不看它、不分帳號、只在沒有快照時拿掉（原型）、拉取送出刪除後不拿掉、頁面再讀過也記（PR 第一版）、讀清單不計數。
    - 快照的路徑：快照存下、快取沒存下時不記（main）、快照上傳的確認不看、拉取送出快照的確認不看、快照裡頁面清單沒有的都記（review 的第一個方向）、快取存下時也記。
    - 讀取次數：不在清單裡的都當成刪除（第四版）、再讀之前記住的刪除不送、帶到清單裡的修改改記目前的次數、不帶著留下、留下的改記目前的次數、確認時只要這帳號有任何一筆是這次讀取的就記。
    - 快照帶著的：不記成快照帶著的、拉取在快照之後送出快照帶著的（第四版）、同步狀態也算快照帶著的（第四版）、快照帶著的也帶到下一次儲存（第六版）、帶著留下的記成快照帶著的、快照丟掉清單沒有的（main）、快照留著這裡刪除的內容。
    - 存活的 5 種，伺服器上的結果等價：
      - 「只拿掉記住的刪除」：已確認的集合有某個 id 時，之後沒有存下過快取（存下就清掉集合），所以這頁自己刪除它時，一定也記成 `_unstoredTaskChanges` 裡的刪除。共用快照裡另一個分頁的墓碑由這頁的拉取確認時，變異版只會多送一次刪除（idempotent；#363 第二次獨立 review 的 probe P-MUT-XTAB-TOMBSTONE）。
      - 「這次的修改保留最早的次數」：清單裡有、記錄早於最近一次讀取的任務，那次讀取一定有它，頁面記得的清單也有它，刪除由清單看出。
      - 「忘掉的修改留著次數」、「忘掉的修改留著快照帶著的標記」：兩者都只在那個任務還記著時才查，每次儲存都整份重建。
      - 「刪除也帶著留下」：記住的刪除不是送出（不在清單裡），就是在這次儲存的清單裡。在清單裡、卻因為另一個分頁已從快取刪除它而不在合併後的清單時（`mergeTasksIntoCache()` 丟掉它；#363 第三次獨立 review 的 probe P-S24-NULL-IN-LIST），變異版把這個刪除帶著留下，拉取多送一次 idempotent 的刪除，伺服器上的結果相同。
  - 記下（P3；main 對沒有快照的儲存原本就有，這版擴大到帶快照的儲存）：BUG-229。
  - 一起處理 #362 的第四次獨立 review 留下的 P3（BUG-219 的後續，只改文件）：
    - BUG-227 加上第四條：v1.42.52 的 `dropOwnersLegacySnapshot()` 放回全域快照也失敗時（只在寫入錯誤、不是空間不足時），全域快照與選擇一起遺失。
    - BUG-219 的紀錄：「移除全域的之後才存得下時不放回」的測試是 mock，不是真實空間上限，改歸類。
    - BUG-228 的方向：拉取送出遷移的全域快照後也要清掉全域的 key，否則每次拉取都再送一次。

- [x] **#367 review 的 P3＋TEST-050** 載入失敗的同時按了另一頁，那一頁被蓋掉；頁面切換補的測試；本機佐證照片與照片牆選擇其餘的路徑（2026-12-08；v1.42.57）
  - P3-1（1.42.56 新加的）：頁面載入失敗、改顯示首頁時，`router.js` 一律把網址換成 `#home`。如果載入失敗的同時剛按了另一頁（網址已改、`hashchange` 還沒觸發），那一頁的網址被蓋掉，之後的 `hashchange` 畫的是首頁，按的那一頁沒有出現。
    - 修正：只有網址仍是失敗的那一頁時才換成 `#home`。
    - 測試（`routerEdges.test.js`，在 main 上失敗）：載入中把網址改成 `#review`、同一個 task 裡載入失敗，網址保持 `#review`，畫面接著顯示 Review。
  - P3-2：BUG-166 的測試檢查瀏覽紀錄筆數：按頁籤多一筆，換成首頁不再多一筆（改用 `pushState` 的變異現在會失敗）。
  - P3-3：「首頁較晚畫完、被新頁面取代」的測試檢查網址留在新頁（把換網址移到首頁畫完之後、不檢查是否過期的變異現在會失敗）。
  - P3-4：新增 2 個測試，確認延遲載入的頁面在載入與繪製期間保留 Orbit Window 的 Pixi 場景，畫完、載入失敗或被新頁面取代後都釋放（PS-211B 的 `releaseRuntime()`，原本拿掉它沒有任何測試失敗）。
  - P3-5：CHANGELOG 1.42.56 的「會重新載入」改為「會再試一次」（瀏覽器會不會重新抓模組由瀏覽器決定）。
  - 變異測試（`router.js`，5 個，都讓測試失敗）：`pushState`、換網址移到首頁畫完之後、拿掉 `releaseRuntime()`、網址檢查一律成立、一律不成立。
  - 覆蓋（整個測試套件）：`router.js` 分支 97.6% → 97.7%。
  - TEST-050：`platform/proofStore.js`（本機佐證照片與照片牆的選擇，每次顯示紀錄、照片牆與設定頁都會用到）敘述 93.9% → 100%、分支 71.4% → 100%。
    - `proofStore.test.js` 新增 21 個：
      - 擁有者不是文字或空白時沒有選擇、什麼都不寫入；擁有者與 Session 會去掉前後空白，擁有者在 key 裡經過編碼；
      - Session 空白、不是文字或沒有時不選；存著的選擇去掉空白讀出，空白的算沒有；
      - Session 清單不是陣列、項目沒有 id 時找不到；數字的 Session id 也對得上；名稱與時間不是文字時不帶出，沒有照片時仍帶出名稱與時間；
      - 支援 JPEG／PNG／WebP（大小寫不拘），不接受 GIF、非 base64 與網址；
      - 數量與大小只算佐證照片（不算同步佇列、照片牆選擇與其他資料），KB 四捨五入；清除時保留其他資料。
    - 變異測試 19 個，都讓測試失敗。
    - 沒有找到問題：照片牆按鈕傳入的 Session id 來自 `data-*`，一定是文字。

- [x] **BUG-166～167＋TEST-049** 頁面載入失敗後，按那一頁的按鈕沒有反應；上一頁的清理程式自己切換頁面時兩頁都畫；頁面切換其餘的路徑（2026-12-08；main 上原本就有；v1.42.56）；一起處理 #366 review 的 P3
  - 先跑 coverage 選目標（全套行 92.7%、分支 87.8%）：
    - 分支缺口最大的 `idleWindow/editorRuntime.js`、`pages/personalSpace.js` 的 V1 部分、`personalSpace/sceneRuntime.js`、`unlockRules.js` 的場景選擇，只在 V1（legacy）用到，照 TEST-014 的判斷不補；
    - `notifications.js` 沒有任何地方 import，不補；`rewardLedger.js` 其餘未覆蓋的 `reverseRewardsForSource()` 沒有使用者（見 TEST-041）。
    - 選 `router.js`（敘述 90.8%、分支 82.4%）：每次換頁都會經過。
  - BUG-166：排行榜或個人空間載入失敗（例如離線、還沒快取）時，畫面改顯示首頁並提示「頁面載入失敗，請稍後再試」，但：
    - 網址仍是那一頁（例如 `#leaderboard`）。按那一頁的按鈕只是把網址設成同一個值，不會觸發 `hashchange`，所以沒有任何反應，提示說的「稍後再試」做不到；要先切到別頁再回來。
    - 底部導覽列標著那一頁、`#content` 的 `data-route` 也是那一頁，切換動畫的方向也照那一頁算。
    - 修正（`router.js`）：載入失敗改顯示首頁時，用 `history.replaceState` 把網址換成 `#home`（不觸發 `hashchange`，不會再畫一次），`data-route`、導覽列與動畫都照首頁。再按那一頁的按鈕，網址改變，就會重新載入。
    - 瀏覽器會不會重新抓模組由瀏覽器決定；這裡修的是路由這一層。
    - 連帶的改變：`app.js` 在同步完成、Pro 狀態改變、加入或移除每日計畫後會重畫目前網址的頁面。原本會在背景重試失敗的那一頁（還是離線就再跳一次失敗提示，連上了就突然換頁）；現在重畫的是畫面上的首頁。重新整理也會開在首頁。
  - BUG-167：`createRouteRenderLifecycle().begin()` 先跑上一頁的清理，再回傳當時的 generation。清理程式如果自己又切換頁面（直接呼叫 `renderPage`），generation 已經往前，外層拿到的和內層同一個號碼：兩頁都畫，後畫的覆蓋前一頁的清理，那一頁的清理永遠不會跑。`begin()` 之後的檢查因此永遠不成立。
    - 修正：在跑清理之前先記下號碼。
    - 目前沒有頁面的清理程式會切換頁面，所以使用者還碰不到；是 TEST-049 的測試找到的。
  - 測試：
    - `routerNavigation.test.js`：BUG-166，1 個（在 main 上失敗）：從目標頁按排行榜按鈕、載入失敗後，網址是 `#home`、導覽列與 `data-route` 是首頁、動畫往首頁的方向；再按一次，網址改變並重新載入（第二次提示）。
    - 新增 `routerEdges.test.js`（TEST-049，11 個）：
      - 較晚畫完（回傳 promise）的頁面：清理留到下一次換頁；被新頁面取代時清理立刻跑、導覽列與動畫不變（同步頁、延遲載入的頁、不在清單的網址）；
      - 回傳 `{ cleanup }` 的頁面，以及沒有可用 cleanup 的物件；
      - 清理出錯時記到 console、下一頁照常顯示；清理自己切換頁面時，那一頁為準，原本的切換停下（BUG-167，在 main 上失敗）；
      - 慢的頁面被新頁面取代：載入中的畫面不會蓋住新頁；之後載入失敗也不提示、不換成首頁、不改網址；
      - 載入失敗時首頁較晚畫完：清理留到下一次換頁；被新頁面取代時清理立刻跑；
      - `navigate()` 設定網址，路由跟著顯示那一頁。
    - 原本的滑動測試把 `window.navigate` 換成 mock 而沒有換回來，打亂順序時 BUG-166 的測試會用到 mock；改為每個滑動測試後換回。
  - 變異測試（`router.js`，16 個）：
    - 12 個讓測試失敗：拿掉換網址、導覽列仍標原頁、`data-route` 不改、動畫照原頁算、號碼在清理後才取、拿掉 `begin()` 後的檢查、載入中的畫面不看是否過期、過期的載入失敗照常處理、`{ cleanup }` 不認、清理出錯不攔、不等首頁的 promise、`navigate()` 不做事。
    - 4 個存活但等價：四個分支在 `commit()` 失敗時的 `return`。`commit()` 之後還有一個 `isCurrent()` 檢查，兩者互為備援；把其中一個 `return` 和那個檢查一起拿掉，測試都失敗。
  - 覆蓋（整個測試套件）：`router.js` 敘述 90.8% → 97.8%、分支 82.4% → 97.6%、行 100%。沒有覆蓋到的：
    - 排行榜模組載入成功的 `.then`：這裡的 mock 一律離線（e2e 有載入成功的情況）；
    - `toCleanup()` 包裝裡「已經呼叫過」的檢查，以及 `commit()` 成功後的 `isCurrent()` 檢查：目前沒有路徑走得到，留著當防護。
  - #366 review 的 P3：
    - P3-1：BUG-165 的測試補上「一般的開始不會出現提示」；`_focusAlreadyRunning()` 一律提示的變異原本不會讓任何測試失敗，現在會。
    - P3-2：CHANGELOG 1.42.55 的「就算再按到它」不準確（時長選擇已經收起，按不到），改為「它的按鈕也會先檢查是否已有任務進行中」。

- [x] **BUG-165** Pro 的專注時長選擇留在畫面上時，按它會把正在進行的專注換成另一個任務重新開始：進行中的時間不記錄，並多一個計時器（#365 的獨立 review 的 P3-1，2026-12-08；main 上原本就有；v1.42.55）；一起處理 #365 review 的 P3-2
  - 情況：時長選擇的「開始倒數」「自由計時」直接呼叫 `_launchFocus()`，不看是否已有一段在進行；`_launchFocus()` 也不看。
    - Pro 使用者按「開始專注」開出時長選擇，選擇開著時 Pro 結束（試用或到期，或伺服器取消）。之後開始另一個任務不經過時長選擇，直接開始，時長選擇留著（在專注畫面下面，鍵盤按得到）。
    - 之後按舊的時長選擇：專注畫面換成舊的任務、從 00:00 開始；正在進行的那段的時間不記錄，原本的計時器沒有停，多一個。之後按暫停停不住，結束後也還在跑（BUG-164 的症狀，從另一條路）。
    - 開始倒數還會把選的分鐘存成預設值。
    - 情況少見（要在時長選擇開著時失去 Pro），所以 review 列為 P3。
  - 修正（`focusTimer.js`）：
    - `_focusAlreadyRunning()`：已有一段在進行時顯示「⚡ 已有任務進行中，請先完成或略過」並回傳 true。`startFocus()` 原本的檢查改用它，時長選擇的兩個按鈕也先問它（在存預設值之前）。
    - `_launchFocus()` 開始時收起還開著的時長選擇。
  - 測試（`focusTimerEdges.test.js`，2 個，「開始倒數」「自由計時」各一；在 main 上都失敗）：Pro 開出時長選擇、Pro 結束、開始另一個任務後，時長選擇收起；按舊的按鈕顯示提示、任務名稱不變、不存預設值；計時照常（一個計時器：暫停就停住）；提早結束記錄的是正在進行的那段。
  - 變異測試：拿掉任一個按鈕的檢查、拿掉收起、拿掉提示、把檢查移到存預設值之後，共 5 個，都讓測試失敗。
  - 覆蓋（整個測試套件）：`focusTimer.js` 敘述 99.0% → 99.1%、分支 93.5% → 93.7%、函式與行 100%。
  - #365 review 的 P3-2：BUG-164 那一行把這個 bug 的 P2 和一起處理的 P3 寫在一起，已改寫。

- [x] **BUG-164** 在暫停時結束的專注，讓下一段一開始就是暫停狀態：第一次按暫停反而「繼續」，計時變成負數，並多開一個停不下來的計時器（#364 的獨立 review 發現的 P2，2026-12-08；main 上原本就有；v1.42.54）；一起處理 #364 review 的 P3（#365 review 的 P3-2 更正這行的寫法）
  - 情況：`focus.paused`、`focus.pausedAt` 只在按暫停／繼續時改變，開始新的一段時不重設，暫停鈕的文字也不重設。暫停中按「結束專注」（或略過、提早結束）記錄之後，下一段開始時 `paused` 仍是 true、按鈕顯示「▶ 繼續」，計時照常在跑。
    - 第一次按下走「繼續」：`startTime` 加上「現在減上一段的 `pausedAt`」，計時往前跳，畫面出現負數（例如 `-60:-55`）。
    - 「繼續」又開一個 `setInterval`，沒有先停掉正在跑的那個。之後按暫停只停掉新的，舊的繼續跑，連這段結束之後也在跑。
    - 計時模式下，提早結束記錄的 `elapsedSec`、時長是負的（資料庫的 `duration_minutes` 有 `CHECK (>= 0)`，上傳會被拒）。倒數模式下，留下的計時器每秒都走到「倒數結束」，一直開出結果選擇；稍後在下一段回答其中一個，會把下一段記成完成、倒數的時長。
    - 只要用滑鼠或觸控：暫停、再結束這段，就會發生。
  - 修正（`focusTimer.js`）：
    - `_launchFocus()` 重設 `paused`、`pausedAt` 與暫停鈕的文字「⏸ 暫停」。這是原因的修正。
    - 「繼續」先 `clearInterval` 再開新的；`_submitFocusResult()` 結束這段時也 `clearInterval`。每一種結束方式原本就先停掉計時，這兩行是防呆，現在沒有路徑會走到不同的結果（變異測試的等價變異）。
  - 測試（`focusTimerEdges.test.js`，2 個；在 main 上都失敗）：
    - 計時模式：暫停中結束後，下一段的按鈕是「⏸ 暫停」；第一次按下暫停、第二次繼續、再按一次又暫停（計時停在原處）；提早結束記錄這段自己的時間。在 main 上，下一段的按鈕文字（「▶ 繼續」）就不對。
    - 倒數模式：暫停中略過之後的倒數，中途暫停再繼續，到時間只有一個結果選擇，5 秒後仍是一個，記錄這段的 15 分鐘。在 main 上有 3061 個結果選擇。
    - 變異測試：拿掉 `paused` 的重設、拿掉按鈕文字的重設都讓測試失敗；拿掉 `pausedAt` 的重設、兩個 `clearInterval` 是等價變異（見上）。
  - 記下，沒有改：review 建議的另一個做法「結果選擇帶著這段的編號，留下的不能記錄之後的一段」沒有做：修正之後，結果選擇只在倒數結束（計時器先停）或「結束專注」（專注畫面先收起，按鈕按不到）時開出，不會留到下一段。（#365 review：只有 Pro 時長選擇留著的路徑例外，見 BUG-165，已修正。）
  - #364 review 的 P3：
    - P3-1：BUG-163＋TEST-048 記下的 `personalSpaceV2.js` 沒測到的清單少了兩處：
      - :143，HUD 的 ✦ Pro 標記（Pro 使用者會看到）。現在補上測試（有標記、沒有標記），拿掉它的變異會失敗。分支覆蓋 96.7% → 97.2%。
      - :288，`hideDetail()` 沒有可以回到的控制項時。和 :249 一樣走不到。
    - P3-2（`reviewDetails.test.js`）：review 列出的 9 個存活變異，加上兩個 `Math.ceil`，共 11 個，現在都讓測試失敗。
      - 週長條補上不是整數的百分比：31.25% → 31%、37.5% → 38%。
      - 沒有成長 XP 的一週，七條都是 0%（最多的一天至少算 1，不會除以 0）。
      - 價值分佈補上 66.7% → 67%、33.3% → 33%。
      - 娛樂沒有時長的算 0（原本只測了恢復；BUG-163＋TEST-048 寫「沒有時長的算 0」，現在兩種都測）。
      - 待校準的 emoji 是空字串時 🎯。
      - 月曆：今天有 XP 時顯示 XP、不算未來，今天的日期數字有 `cal-today-num`。
      - 本月有效天數不算只有部分 XP 的日子。
      - 換日時間：使用者設定的 3 點會傳給 `effectiveToday()`，沒有設定時是 5 點。
    - P3-3：1.42.53 的 CHANGELOG 寫「按下舊視窗會用上一段的時長或最低時長記錄」，不準確。舊的「提早結束」視窗把新的一段記成無效（用新的一段的時間），只有顯示的最低時長是上一段的；舊的「略過」視窗才是用上一段預選的時長。已更正。
  - 覆蓋（整個測試套件）：`focusTimer.js` 敘述 99.0%、分支 93.5%、函式與行 100%（不變）；`pages/personalSpaceV2.js` 分支 96.7% → 97.2%；`pages/review.js` 不變（敘述 100%、分支 98.9%）。

- [x] **BUG-163＋TEST-048** 確認視窗開著時，用鍵盤以其他方式結束專注，視窗留到下一段專注；回顧頁與個人空間 V2 頁其餘的路徑；#359 review 的 P3（2026-12-08；v1.42.53）
  - BUG-163（#359 review 的 P3-1；main 上原本就有，BUG-162 讓它出現在下一段）：確認視窗不限制鍵盤焦點。「提早結束」或「略過」的視窗開著時，用 Tab 按「結束專注」（已到最低時長）會開出結果選擇，但確認視窗不關。另一種情況是兩種視窗都開著，回答其中一個，另一個不關。回答之後，這段專注已記錄，留下的視窗卻還在。下一段專注按「結束專注」或「略過」時，BUG-162 看到舊的視窗就不再開新的。舊視窗的「確定結束」會把新的一段記成無效，說明文字還是上一段的最低時長；舊視窗的「確認完成」會用上一段預選的時長記錄。
    - 修正（`focusTimer.js`）：`_closeFocusConfirmations()` 關掉兩種確認視窗。三個地方會呼叫它：倒數結束時（BUG-160，原本就有）、`endFocus()` 開出結果選擇前，以及 `_submitFocusResult()` 開頭。所以每一種結束方式都不會留下確認視窗。
    - 測試（`focusTimerEdges.test.js`，3 個；在 main 上都失敗）：
      - 提早結束的視窗開著，到最低時長時結束：視窗關掉，下一段有自己的視窗與最低時長，記錄的是新的一段。
      - 略過的視窗開著時結束：視窗關掉，下一段略過時預選這段任務自己的時長。
      - 兩種都開著，回答其中一個：另一個關掉（兩種回答順序都測）。
    - 變異測試：拿掉三個呼叫中的任一個、只關掉其中一種視窗，共 5 個變異，都讓測試失敗。
  - #359 review 的其他 P3：
    - P3-2（`homeCards.test.js`）：
      - 補上 A 級徽章的文字與樣式，以及「恢復」「娛樂」兩種性質。
      - 細節補上難度 0.7、阻力 1.2 的「中」。
      - 補上會捨去的四捨五入：平均 20.33 分得到 20，精力 59.4% 得到 59% 的中間色。
      - 計劃卡片補上 emoji 是空字串時的 🎯。
      - review 列出的存活變異裡，除了細節裡不認得的價值（見 P3-4，記下，沒有改），其餘 9 個（A 的文字與樣式、兩種性質、兩個「中」、兩個 `Math.ceil`、計劃卡片的 `??`）現在都讓測試失敗。
    - P3-3：連按兩次「結束專注」只震動一次，測試只數 `warning`（開始專注本身也會震動）。把 BUG-162 的檢查移到震動之後的變異現在會失敗。
    - P3-4：
      - `homeCards.test.js` 與新的 V2 頁測試在每個測試後呼叫 `orbitWindowRuntimeDestroyer.destroyNow()`。頁面的清理會排一個 0 ms 的計時器來銷毀場景，現在立刻做完，偵測留下計時器的設定不再列出它們。
      - 任務細節裡不認得的價值（S／A／B／D 以外）會顯示寫著 `undefined` 的徽章，卡片則不顯示。資料庫的 CHECK 只允許這四種，只有舊的本機資料可能碰到，記下，沒有改。
  - TEST-048：
    - 回顧頁（新的 `reviewDetails.test.js`，16 個）。
      - 週：
        - 每日長條：七天從 01-08 到今天，高度以最多的一天為 100%；有效日、部分、沒有紀錄的樣式與點。
        - 摘要：成長 XP、有效天數、連勝；沒有連勝時 0。
        - 價值分佈：只算本週有成長 XP 的紀錄，沒有價值的算 B；沒有成長 XP 時三列都是 0%。
        - 時間分佈：恢復與娛樂的分鐘數（沒有時長的算 0）、無效次數，只算本週。
        - 最常完成：依次數排序、最多 5 個、不算無效的；名稱以文字顯示。
        - 待校準：只看 A／S 級、可信度低於 80，由低到高；60 以上「需留意」，以下「建議校準」；沒有 emoji 時 🎯；名稱以文字顯示。
      - 月：
        - 1 月往前是前一年的 12 月，12 月往後回到 1 月；12 月有 31 天，1 日是週一，前面沒有空格。
        - 免費使用者可以往前到 3 個月前（鎖住），再往前不行；鎖住時的按鈕前往 Pro 方案。Pro 可以看到更早的月份。
        - 日曆的點：有效、部分（包括只有 1 XP 的一天）、沒有紀錄、未來；成長 XP 只顯示在過去有 XP 的日子；前面的空格。
        - 本月成長 XP 只算本月，最長連勝跨過月底不算；本月最常完成依次數排序、最多 5 個、不算無效與其他月份；沒有紀錄時顯示「本月尚無完成任務」。
    - 個人空間 V2 頁（新的 `personalSpaceV2PageModel.test.js`，18 個）。這個檔案 mock 四個模組：畫面模型的兩個 builder 包一層，讓測試改模型；提醒視窗的 watcher、雲端成就照片、照片原地更新三個換成記錄呼叫的函式。
      - 主線任務：
        - 沒有目標、也沒有任務名稱時，按鈕文字是「開始「專注任務」」，按下去回首頁。
        - 目標沒有任務名稱時，文字相同。
      - 待揭曉事件：
        - 升級關係保留自己的標題與行。
        - 沒有關係階段的標題改成通用的；回復是「世界狀態已回復」，獎勵轉成行。
        - 沒有行也沒有獎勵時沒有行。
        - 沒有事件時顯示「無待處理事件」。
      - 專案：
        - 其他專案保留自己的名稱（跳脫）。
        - 不認得的階段用自己的標籤，沒有標籤時不顯示 `undefined`；認得的階段用頁面的名稱。
        - 已完成時顯示「專案已完成」。
        - 下一步一律是頁面的說明。
      - HUD：沒有等級時 1；不認得的 momentum 原樣顯示（跳脫）。
      - 對帳結果：
        - 沒有紀錄清單時用空的清單。
        - 只有 `reconciliation` 時從它讀，兩者都沒有時從存檔讀。這裡以專案進度 80% 與 50% 區分。
      - `edit_mode_opened` 的件數區間：0（包括不是清單）、1-4、5-9、10+，每個區間的兩端都測。已在編輯模式時再按一次不重送。沒有場景 id 時報 office-corner。
      - 雲端成就照片稍後到達時：
        - 原地更新照片框，不重畫，開著的細節不關。
        - 清理後到達的不處理。
      - 提醒視窗：
        - 清理後的變化不重畫。
        - 從場景開啟的細節，重畫後找不到原本的按鈕，關閉時焦點回到下方的專案按鈕。
    - 變異測試：
      - `review.js` 25 個，都讓測試失敗。
      - `personalSpaceV2.js` 24 個，23 個讓測試失敗。存活的是 `refreshForRemindWindow()` 的 disposed 檢查：`render()` 自己也檢查，拿掉其中一個沒有差別（等價變異）。
  - 覆蓋（整個測試套件）：
    - `pages/review.js`：敘述 95.1% → 100%、分支 87.1% → 98.9%、函式 87.0% → 100%、行 97.8% → 100%。
    - `pages/personalSpaceV2.js`：敘述 95.9% → 97.9%、分支 86.3% → 96.7%、函式 96.7% → 100%、行 97.1% → 98.3%。
    - `focusTimer.js` 不變（敘述 99.0%、分支 93.5%、函式與行 100%）。
    - 沒測到的：
      - `review.js` :211：本週沒有資料時的「本週尚無資料」。三列一定有，這個分支走不到。
      - `personalSpaceV2.js`：
        - :51～54：依剩餘次數的說明。`localizePageModel()` 一定設定 label，走不到。
        - :325：清理後的 `render()`。只有 `refreshForRemindWindow()` 的檢查拿掉時才會走到，見上方的等價變異。
        - :249：沒有任何可以回到的控制項。下方的按鈕一定在，走不到。
  - 記下，沒有改：
    - 回顧頁的月份，免費使用者可以往前到 3 個月前，看到鎖住的畫面，再往前不行。往前的按鈕用 `monthsAgo > FREE_MONTHS` 擋，鎖住用 `>= FREE_MONTHS`。這看起來是刻意的預覽，測試照現況固定。
    - 上面三個走不到的分支。

- [x] **BUG-219** `saveEnergy()`、`writeProfileSnapshot()` 不遷移 v1.21 的全域待同步快照：寫入帳號專屬的快照後，全域的留著，之後的拉取可能送出它（#351 的獨立 review，2026-12-07；main 上原本就有；P3；v1.42.52）
  - 情況：`loadOwnerPendingSnapshot()` 只在沒有帳號專屬的快照時遷移全域的。寫入帳號專屬的、上傳成功後清掉它，下一次讀取（拉取，或同步狀態 `getPendingSyncSummary()`、`energyWaiting()`）就遷移全域的，之後的拉取送出舊的值：伺服器與快取回到舊的。
    - 全域快照只有 v1.21 的預覽版（沒有正式發布）寫過：v1.20.6 沒有這兩個 key，v1.21.0（068af89）一開始就寫帳號專屬的。所以只有執行過預覽版的裝置會有，實際上幾乎碰不到。
    - #362 的獨立 review：v1.21.0 到 v1.42.51 的版本在全域快照還在時寫入帳號專屬的，裝置上就同時有兩個：拉取送出帳號專屬的、清掉它，同一次（能量）或下一次讀取（個人資料）就遷移全域的，再下一次拉取送出舊的（probe P-RESIDUAL-ENERGY／PROFILE；main 與 PR 第一版相同）。
  - 修正（`storage.js`）：這個帳號的全域快照（`dropOwnersLegacySnapshot()`；另一個帳號的留著），在這些時候移除：
    - 這個帳號較新的快照存下時（`writeOwnerPendingSnapshot()`；`writeProfileSnapshot()` 與新的 `writeEnergySnapshot()` 都經過它，`saveUser()`、`saveUserAndSync()`、`saveEnergy()` 與取消的恢復 `recoverPendingSessionDeletions()` 都用這兩個）。存不下（空間滿）時不移除：PR 第一版先移除再寫，兩個都沒留下，下一次拉取不送、以伺服器的值寫回這裡（Codex，#362）。
    - 較新的值上傳成功時（`settleOwnerPendingSnapshot()`）：快照存不下時，靠這個移除。
    - 讀取時已經有這個帳號的快照（`loadOwnerPendingSnapshot()`，只限個人資料與能量）：舊版本留下兩個的情況。
    - 移除的全域快照裡沒送出的「不上排行榜」選擇照樣保留（PRO-014E2，`keepLegacyLeaderboardOptOut()`）。這個選擇存不下時（空間滿），先移除全域快照、騰出空間再存一次；仍存不下才放回去，它是唯一記著選擇的地方（Codex，#362）。`keepLegacyLeaderboardOptOut()` 改為回傳是否存下（沒有要保留的也算）。
      - #362 的第二次獨立 review：PR 第三版（cc6bfc0）在選擇存不下時整個留著全域快照。`isPublic` 預設是 false（v1.21.0 起），快照是整個使用者的副本，所以大部分全域快照都帶著選擇：空間滿時就留著，帳號專屬的清掉後被遷移、送出，XP、連續天數、護盾回到舊的（XP 不會從紀錄重算）。和 main 相同，但能避免：全域快照比選擇大得多，移除它就有空間。
    - 空間滿、新的快照存不下、上傳也失敗時，全域的（舊的值）不由這次修正移除，之後和 main 相同：下一次拉取遷移並送出它；但若在那之前有讀取（例如離線時的同步狀態），遷移在空間滿時寫不進帳號專屬的 key，仍會清掉全域的（main 上原本就有，記為 BUG-228）。最新的值在這種情況本來就會遺失。
  - 測試（新的 `tests/integration/bug219-legacy-snapshots.test.js`，27 個；在 main 上 17 個失敗，PR 第一版 9 個、第二版（9a9d621）6 個、第三版（cc6bfc0）3 個）：
    - 能量與個人資料存在這裡，上傳成功或失敗：之後兩次拉取都只送新的值；取消的恢復（能量與個人資料）也移除它；舊的個人資料裡的「不上排行榜」選擇保留。
    - 空間滿、這個帳號的快照存不下：上傳失敗時全域的不先移除；上傳成功時才移除，之後的拉取不再送。
    - 同時有兩個：之後的拉取只送這個帳號的；同步狀態先讀到時也移除，保留選擇。
    - 只有選擇的 key 寫不進去時：同步狀態讀到、或存下並上傳成功，全域快照都留著；空間恢復後的讀取存下選擇、移除它。
    - 空間真的滿了（jsdom 的實際上限）：個人資料存在這裡並上傳成功、或同步狀態讀到兩個時，移除全域的、存下選擇，之後的拉取送出選擇、不送舊的值。
    - 移除全域的之後選擇才存得下時（mock：選擇的 key 只在全域快照還在時寫不進去；#362 的第四次獨立 review 更正歸類），全域的不再放回。
    - 只有這個帳號的全域快照時：拉取遷移並送出一次（能量；個人資料先由同步狀態讀到）。
    - 另一個帳號的全域快照，各種情況都留著。
  - 變異測試：23 種都被抓到：先移除再寫、存下後不移除、上傳成功後不移除、移除時不保留選擇、選擇存不下也移除（再存一次之後，或不再存）、選擇的寫入一律當成存下、沒有要保留的當成失敗、連另一個帳號的也移除、讀取時不移除（或只移除個人資料、只移除能量）、`saveUser()`／`saveUserAndSync()`／`saveEnergy()` 成功時只清自己的、恢復時直接寫入能量或個人資料；選擇存不下時整個留著（第三版）、移除後不再存一次、存下後仍放回、不移除就再存一次、只有全域快照時讀取直接丟掉、遷移後不清掉全域的。
  - 記下（main 上原本就有，沒有改）：BUG-227、BUG-228。
  - 一起處理 #361 的獨立 review 留下的 P3（BUG-221 的後續）：
    - 空間滿、清單寫不進去時，拉取期間完成的紀錄：拉取的 `backfilled` 只等待同步清單裡新增的上傳（`changed.addedPending`，#339 的規則），不等只在快取標記的；同步狀態從 v1.42.50 起算它，`_reportSyncResult`、開機的 `_reportBootLoadLeftovers` 在上傳結束前讀到 1 筆，顯示同步失敗並設 `_needsResync`，上傳稍後成功也不更新。修正：`backfilled` 也等 `changed.added` 裡的上傳（`_sessionInserts`）。測試 2 個（`bug221-cache-marked-summary.test.js`）：上傳成功，拉取等它、結束時不算；上傳失敗，結束時算 1 筆。兩個在 v1.42.50 都失敗。
    - 測試缺口：已確認（`remoteConfirmedAt`）、還沒清掉的取消紀錄，它的紀錄仍在快取標記或待同步清單時，同步狀態不算它（拉取也不送，`filterDeletedSessions` 排除所有取消紀錄）。補 2 個測試（也確認拉取不送出）；「只排除還沒確認的」變異現在被抓到。

- [x] **BUG-162＋TEST-047** 用鍵盤在確認視窗開著時再按一次「略過」或「結束專注」，會開出第二個同樣的視窗；首頁卡片的內容與任務細節；#358 review 的 P3（2026-12-08）
  - BUG-162（#358 review 的 P3-4；main 上原本就有）：確認視窗沒有限制鍵盤焦點，後面的頁面也不是 inert，用 Tab 可以再按到「略過」或「結束專注」，開出第二個 `#skip-confirm`／`#early-end-confirm`。倒數結束時只關掉第一個，第二個留在結果選擇上面（BUG-160 讓回答它不會再記錄，只是關不掉以外沒有作用）。
    - 修正（`focusTimer.js`）：同一種確認視窗已經開著時，「略過」與還沒到最低時長的「結束專注」不再開一個（也不再震動）。兩種各一個（略過＋提早結束）仍然可以，由 BUG-160 只記錄一次。
    - 測試（`focusTimerEdges.test.js`）：連按兩次略過／結束專注只有一個視窗，倒數結束後都不在（2 個在 main 上失敗）；略過與提早結束各一個。
  - #358 review 的其他 P3：
    - P3-1：BUG-161 的測試補上之後的遺失與恢復：掛載沒有被當成失敗，恢復照常重畫並啟動（在 BUG-161 的 return 前加上 `mountFailed = true` 的變異現在會失敗）。
    - P3-2：倒數中按「確認完成」（略過）或「確定結束」（提早結束）後計時停止：過了目標時間不再出現結果選擇（拿掉任一個 `clearInterval` 的變異現在會失敗；BUG-160 的檢查只擋住第二次記錄）；最低 15 分鐘的任務（難度 0.7）略過時預選 15 分鐘（`>=` 改成 `>` 的變異現在會失敗）。
    - P3-3 記下，沒有改：掛載與恢復的載入都失敗時，BUG-161 讓掛載照常結束（`orbitWindow.js` 標成 ready、不顯示「暫時無法載入」，狀態 fallback、顯示海報）；之後再遺失一次而恢復成功，遺失的處理看到 fallback，記下不啟動，恢復畫出不會動的場景（suspended），`orbitWindow.js` 以為已在運行，直到分頁切走再回來或捲出畫面再回來。main 上原本是海報加說明。ready 的場景恢復失敗、之後恢復成功時，main 上原本就是同樣的結果。要改的話，失敗的恢復要記住場景是否該運行，讓下一次遺失照它判斷。
    - P3-4：見 BUG-162；BUG-160 紀錄裡「不會有兩個」的說法已更正。
  - TEST-047（新的 `homeCards.test.js`，46 個；mock 與 `home.test.js` 相同）：
    - 任務卡片：有價值的任務顯示基礎 XP（專注任務加上「+」與「▶ 專注」），恢復型「回能」，娛樂型與 D 級「娛樂」；在計劃中顯示 📋 而不是「▶ 專注」；價值徽章（D 與不認得的價值不顯示）、性質的中文；依影響類型的色條（不認得的用主色）；圖示圖片（網址整段留在 `src`）、沒有 emoji 時 🎯、自訂任務的樣式；名稱以文字顯示；只算今天的次數；不屬於任何區塊的性質（舊資料）不顯示。
    - 計劃卡片：XP（專注加上「· 專注」）、「回能」、娛樂型與 D 級不顯示；依計劃順序、略過已刪除的任務，全部刪除時顯示空的提示；今天完成過的樣式與次數；圖示與名稱。
    - 任務細節：完成次數與平均時長不算無效紀錄與其他任務（沒有時長的算 0）、四捨五入；上次完成是最新的一筆；沒有完成過時 0 與「—」；標籤信心的顏色門檻（80／60，沒有時 100%）；難度與阻力的標籤（`1` 與 `'1.0'`，不認得的「—」）；徽章（D 沒有等級、專注）；成功標準與原因以文字顯示、沒有時不顯示；圖示；按 ✕ 或外面關閉、點框裡不關閉；點圖示不加入計劃。
    - 統計列：精力的顏色門檻（60％／30％，59.5％ 四捨五入為 60％）；有效日的三個條件與門檻（成長 XP 50、娛樂 120 分鐘）；成長 XP、連勝（沒有時 0）、娛樂分鐘數；保護卡張數（沒有時 0）與非 Pro 的鎖住樣式。
  - 變異測試：`home.js` 30 個、`focusTimer.js` 6 個（review 的 3 個與 BUG-162 的 3 個）、`pixiSceneRuntime.js` 1 個（review 的 P3-1），都讓測試失敗。
  - 覆蓋（整個測試套件）：`pages/home.js` 敘述 96.4% → 97.0%、分支 81.7% → 91.6%、函式 95.1% → 98.0%、行 98.3% → 98.8%；`focusTimer.js` 敘述 99.0%、分支 93.5%、函式與行 100%。
    - `home.js` 沒測到的：:69～71（雲端成就照片下載後更新畫面）、:113、:117、:130、:780、:902、:979（防呆）、:363（點計劃卡片的移除鈕）、:419（找不到對應的任務區塊）、:438～439（照片牆更新失敗的提示）。
  - 記下，沒有改：
    - 卡片與任務細節的性質，不認得時直接放進 HTML（`NATURE_LABEL[...] || task.taskNature`，沒有跳脫）。資料庫的 `task_nature` 有 CHECK 只允許五種，新的任務表單也只有這五種，只有舊的本機資料可能碰到，而且不屬於任何區塊，首頁不會畫出那張卡片。
    - 任務卡片上，D 級的維持／必要任務顯示「娛樂」（D 在任務表單是「放鬆消遣」），計劃卡片則不顯示。

- [x] **BUG-221** 只在快取標記為等著上傳的紀錄（BUG-212、BUG-215），同步狀態不算它：顯示已同步，但它不在伺服器上（#352 的獨立 review，2026-12-07；main 上原本就有；P3；v1.42.50）
  - 情況：`getPendingSyncSummary()` 只數待同步清單（`sessionSyncPending:<owner>`）。清單寫不進去（空間滿）時，紀錄只在快取裡標記 `_syncPending`，下一次拉取會送出（BUG-212），但同步狀態不算它：
    - `_reportSyncResult` 顯示已同步並清掉 `_needsResync`；離線時的待同步數字也少算。
    - 連續天數解鎖（`streakUnlock.js`）在伺服器回答「還不符合」時，以為沒有等著上傳的紀錄，把拒絕記到當天結束：紀錄上傳後，要到隔天才再問。
  - 修正（`storage.js` 的 `getPendingSyncSummary()`）：紀錄數是待同步清單與快取標記的聯集，同一筆只算一次；快取是這個帳號的時候才看快取（訪客或另一個帳號的標記不算）。和拉取一樣，不算這裡取消、還在取消紀錄（`sessionDeletionLog`）裡的：它算在刪除。
    - 待同步清單裡、也在取消紀錄裡的，以前同時算一筆紀錄與一筆刪除，現在只算刪除（拉取只送刪除，`filterDeletedSessions`）。
    - 上傳成功、但清掉快取標記時寫不進去（空間滿）：多算一筆，直到下一次拉取（伺服器已有的，寫回時拿掉標記）。寧可多算，不少算。
  - 測試（新的 `tests/integration/bug221-cache-marked-summary.test.js`，9 個，3 個在 main 上失敗）：空間滿時完成、上傳失敗，同步狀態算它（經由真的 `saveSessions()`）；快取有多筆，只算標記的；待同步清單裡也在取消紀錄裡的，只算刪除。在 main 上就對的：下一次拉取送出後不再算；同時在清單與快取標記裡，只算一次；快取是另一個帳號或訪客的，不算；快取標記但已取消的，只算刪除；沒有帳號時是 0。
  - 變異測試：5 種都被抓到：不看快取標記、看任何人的快取、快取的每一筆都算、取消的也算、清單與標記重複算。
  - 一起處理 #360 的獨立 review 留下的 P3（BUG-226 的後續）：
    - 取消的紀錄可能回來（#360 帶進來的）：失敗的拉取把紀錄放進待同步清單、它的送出還沒完成時，另一次拉取送出它，接著在這裡取消、刪除確認後刪除紀錄被清掉（`sessionFlow.js`）；失敗的拉取的送出這時才失敗，以紀錄本身把它加回清單，下一次拉取又送出它。修正（`storage.js` 的 `loadFromRemote()`）：再寫一次清單之後記下清單裡有哪些（`listedNow`）；送出失敗時，只有清單沒存下的才以紀錄本身加回，清單存下的照舊以 id 找（已經不在清單或快取的，不加回去）。
    - CHANGELOG 1.42.49 說得太廣：1.42.48 在拉取期間清單寫得進去時本來就保留它，只有清單也寫不進去時才遺失；也沒寫清掉快取之後清單仍寫不進去時仍會遺失。1.42.50 的 CHANGELOG 更正。
    - BUG-226 的「幾乎碰不到」理由不完整：登入失敗後再從登入畫面登入，兩次送出可以同時進行。BUG-226 的條目更正。
    - 測試缺口：`tests/integration/bug220-sign-in-storage-full.test.js` 加 3 個（測試的伺服器可以逐一回答送出，也能刪除）：上面的情況（在 main 上失敗）；再寫一次的清單只有還要送的（不含伺服器已有的、沒標記的、這裡取消的）；在訪客的快取上登入成功，期間取消、送出失敗的不加回去。變異測試 7 種都被抓到：清單存下的也以紀錄本身加回（#360 的版本）、一律以 id（#360 之前）、不再寫一次、再寫一次改從 `mergeableLocalSessions`、改從 `localSessions`、與舊清單合併、以 `replacing` 判斷；後 4 種是 review 指出原本存活的。

- [x] **BUG-226** #356 的獨立 review 留下的 P3（BUG-224 的後續，2026-12-08；v1.42.49）
  - 情況：拉取存不下帳號的資料而失敗時，BUG-224 先送出補傳的紀錄。只在快取標記為等著的紀錄（BUG-224 的情況：拉取開始時快取是這個帳號的，期間另一個分頁寫入訪客或另一個帳號的使用者）送出失敗時仍遺失：
    - `catch` 以 id 呼叫 `markSessionSyncPending()`，在已移除的快取裡找不到它，也不加進待同步清單。
    - 待同步清單在快取還有資料時寫不進去，清掉快取之後放得下，但沒有再寫一次；上傳完成前關閉 app 也遺失。
    - 實際的失敗原因之一：它連結的任務已刪除。BUG-151 以 `task_id: null` 重試要靠 `isTaskGoneHere()`，它只在快取是這個帳號的時候成立。
  - 修正（`storage.js` 的 `loadFromRemote()`）：
    - 失敗時清掉快取之後，再寫一次待同步清單（與前面寫的同一組：要補傳的、以及拉取期間加進清單的）。
    - 失敗的拉取送出失敗時，以紀錄本身加回待同步清單。成功寫回快取的拉取照舊以 id 在快取裡找：期間在這裡取消的，快取已經沒有，不加回去。
    - 任務已刪除的，下一次拉取（快取是這個帳號的）照舊重試、不帶連結送出。
  - 測試（`tests/integration/bug220-sign-in-storage-full.test.js` 加 5 個，4 個在 main 上失敗）：空間恢復後送出失敗（留在清單，下一次拉取送出）；清掉快取之後清單放得下、上傳還沒完成（寫進清單）；再寫一次時保留期間加進清單的；任務已刪除、送出因此失敗（留在清單，下一次拉取不帶連結送出）。在 main 上就對的：成功寫回快取的拉取，期間在這裡取消、送出失敗的不加回去。
    - 變異測試：4 種都被抓到（不再寫一次清單、失敗時照舊以 id 找、一律以紀錄本身、再寫一次時不含期間加進清單的）。
  - #356 review 的文件更正：BUG-224 的「兩個在 main 上也會過的斷言」指的是 #355 之前（62db4ed），改寫；「沒有處理的」補上設定頁的手動同步；測試註解同步更正。
  - 沒有處理的：
    - 失敗的拉取開始的送出，`app.js` 的 `_loadRemote()` 不等它（失敗時 `_remoteSync` 立刻結束）。期間的重新連線或手動同步可能同時送同一筆；第二筆因主鍵衝突（`sessions.id`）失敗，又被標記為等著，同步狀態多顯示 1 筆，直到下一次拉取。不會產生重複的資料列。登入失敗後這個帳號已被忘記、不會重新連線，但使用者可以從登入畫面再登入一次：`loadAndStart()` 不等前一次失敗的拉取開始的送出，兩次送出可以同時進行，結果同上；以快取開機或重新連線時這樣失敗，另一個分頁寫入使用者會讓這個分頁重新載入。（#360 review 更正：原本只寫「幾乎碰不到」，漏了再登入一次；這也是 #360 review 找到的「取消的紀錄可能回來」的前提，已在 BUG-221 的 PR 修正。）
    - 待同步清單在清掉快取之後仍寫不進去（空間被其他資料佔滿）：只在快取標記的紀錄，送出失敗時仍遺失。

- [x] **BUG-224** #355 的獨立 review 留下的 P3：拉取存不下帳號的資料而失敗時的後續（BUG-220 的後續，2026-12-07；v1.42.48）
  - 補傳的紀錄：BUG-220 的修正在送出補傳的紀錄之前就讓拉取失敗。拉取開始時快取是這個帳號的、期間另一個舊分頁寫回自己的使用者，而且移除四個鍵之後待同步清單仍寫不進去時，只在快取標記為等著的紀錄（BUG-212）兩邊都沒有了，遺失（main 在 BUG-220 之前會送出）。
    - 修正（`storage.js`）：先開始送出（`sessionsToBackfill` 都是這個帳號的：它的待同步清單，或拉取開始時是它的快取），再讓拉取失敗。送出成功時從待同步清單拿掉，失敗時留在清單裡（快取已不是它的，不寫快取），下一次拉取送出。
    - 拉取失敗時不完成 v1.21 的切換（與 #355 相同），由下一次存得下的拉取完成。
  - 提示：空間一直滿（例如背景圖佔的，不是帳號資料）時每次登入都失敗，提示卻說「請檢查連線後重新整理」。
    - 修正：拉取以具名的錯誤失敗（`AccountCacheNotStoredError`），`app.js` 的 `loadAndStart()` 回到登入畫面時改為「這台裝置的儲存空間不足，無法載入帳號資料；請清出瀏覽器的儲存空間後重新整理。」；其他失敗照舊。
  - CHANGELOG：補上登入失敗時訪客（或上一個帳號）的任務、紀錄、能量已經移除、之後「以訪客繼續」會從設定開始（main 在同樣情況下也蓋掉了訪客的使用者，不是退步）；上一個帳號待同步清單裡的紀錄保留。
  - 測試：
    - `tests/integration/bug220-sign-in-storage-full.test.js` 加 8 個，3 個在 main 上失敗：待同步清單裡的紀錄在拉取失敗前送出；送出也失敗時留在清單、下一次拉取送出；只在快取標記的紀錄、期間另一個分頁寫入使用者時在拉取失敗前送出（review 的 probe R1）。在 main 上就對的：另一個帳號的待同步清單不動、它下次登入時以它的帳號送出；第一次登入（沒有快取）失敗後什麼都不留、下一次拉取存下；沒有使用者的殘留任務與紀錄被取代、不上傳；還沒有個人資料列且任務寫不進去時失敗、什麼都不留；v1.21 的切換留給下一次拉取。原本的失敗情況都改為檢查錯誤的名稱。
    - 兩個在 #355 之前（62db4ed）也會過的斷言：「任務寫不進去」的 `nextPullSends()` 改為檢查重試（空間恢復後存下這個帳號的資料），在 #355 之前失敗的是前面的拉取失敗與快取沒有任何人的；「快取已是這個帳號的」改用伺服器已經沒有的紀錄，寫入成功的話拉取會拿掉它，所以能看出寫入真的失敗、快取保留原本的（它在 #355 之前也通過，不是回歸測試）。（#356 review 更正：原本寫「main」，與這一條其他地方的 main，即 8dff7e9，意思不同。）
    - `tests/unit/appBootSequence.test.js` 加 2 個（沒有快取、只有其他帳號的快取），都在 main 上失敗。
    - 變異測試：storage.js 5 種（先失敗再送出補傳、不是具名的錯誤、不失敗、不移除、失敗時也完成切換）、app.js 3 種（一律原本的提示、一律儲存空間的提示、不記住錯誤），都被抓到；「失敗時也完成切換」原本存活，補了切換的測試。
  - 沒有處理的：
    - 不是登入的拉取（以快取開機後的同步、重新連線、設定頁的手動同步 `storage.syncFromRemote()`）也可能這樣失敗：只有拉取期間快取變成另一個帳號或訪客的（另一個分頁寫入）才會。這時照舊顯示同步失敗（手動同步提示「同步失敗，請確認網路連線」）；另一個分頁寫入使用者的 storage 事件讓這個分頁重新載入（HW-112D(b)）。（#356 review：原本漏了手動同步。）
    - 寫入使用者的那個分頁：拉取失敗、移除快取時，它收到的 storage 事件沒有新的使用者，不會重新載入；它之後的儲存會怎樣，與 BUG-225 一起確認。

- [x] **BUG-160～161＋TEST-046** 專注倒數在「略過」或「提早結束」的確認視窗開著時結束，兩個視窗都回答會記錄兩次 Session；互動場景在恢復重畫期間掛載失敗；專注計時其餘的路徑；#357 review 的 P3（2026-12-08）
  - BUG-160（TEST-046 讀程式時發現；main 上原本就有）：
    - Pro 的倒數到時間時，`_tickFocus` 收起專注畫面、顯示結果選擇，但沒有關掉開著的「略過」或「提早結束」確認視窗（z-index 200，蓋在結果選擇上面）。
    - 使用者先按確認視窗（略過的「確認完成」或「確定結束」），`submitFocusResult` 記錄一次；底下的結果選擇還在，再選一個結果，又記錄一次：兩筆 Session、兩次 XP 與能量。`sessionFlow.submitFocusResult` 不擋重複。
    - 可能的情況：按了略過或結束後放著，或在確認視窗上猶豫到倒數結束。
  - 修正（`focusTimer.js`）：
    - 倒數結束時關掉開著的略過與提早結束確認視窗，由結果選擇結算。
    - `_submitFocusResult()` 在 Session 已經結算（`focus.active` 是 false）時不做事：一個 Session 只結算一次，不論最後回答的是哪個視窗。
  - 測試（新的 `tests/unit/focusTimerEdges.test.js`，12 個；BUG-160 的 3 個在 main 上失敗）：
    - BUG-160：倒數在略過、提早結束的確認視窗開著時結束（視窗關掉、只記錄一次）；兩個視窗都回答（只記錄一次）。
    - 略過：選的時長（45 分鐘）、至少要 25 分鐘的任務先選 30、取消後繼續計時。
    - 提早結束後「繼續加油」：繼續計時，達到最低時間後結束，出現結果選擇。
    - 沒有進行中的 Session 時，結束、略過、暫停、縮小、桌面模式、環境音都不做事；桌面模式不要求動作權限、不加感測器的監聽（只靠 `await` 之後的檢查時，瀏覽器會先跳出 iOS 的權限要求）。
    - 環境音：取消之後才失敗的麥克風要求，不顯示「無法使用麥克風」；頁面回到前景時不關掉。
    - 沒有 emoji 的任務：專注畫面與縮小時都顯示 🎯。
  - 覆蓋（整個測試套件）：`focusTimer.js` 敘述 96.0% → 99.0%、分支 88.2% → 93.4%、函式 92.9% → 100%、行 99.2% → 100%。
  - 變異測試：19 個改動都讓測試失敗（BUG-160 的 3 個，其餘是上面測到的路徑；桌面模式的「沒有 Session」原本存活，補了權限與監聽的測試）。
  - 沒有測到的：
    - :144、:166、:177～178、:299、:418、:507、:513：畫面缺少元素時（`index.html` 都有）。
    - :204、:207、:229：感測器每個畫格只處理一次、停止時取消等著的畫格。拿掉節流時每個事件各排一個畫格，結果相同；畫格在停止後執行時，Session 已結束或專注畫面已收起，直接 return。
    - :443：`webkitAudioContext` 的退路。
    - :570：`|| DURATIONS[...]` 到不了：最低時間最多 25 分鐘，一定有預設時長大於等於它。
  - BUG-161（#357 獨立 review 的 P3-1；BUG-159 的另一條路）：掛載的圖片還在載入時 context 遺失又恢復，掛載在恢復重畫期間失敗。
    - 掛載先失敗：`orbitWindow.js` 顯示海報與「暫時無法載入…」，之後恢復的重畫成功，把不會動的場景蓋在上面（suspended）。main 上也是。
    - 恢復先完成（ready、已啟動），掛載才失敗：狀態改成 fallback，海報蓋住場景，但 ticker 一直在背後跑；`orbitWindow.js` 在掛載失敗後不會 suspend。BUG-158 讓恢復在掛載期間啟動場景之後才有。
    - 修正（`pixiSceneRuntime.js`）：掛載失敗時，期間有恢復的重畫就交給它（與成功時相同），掛載不丟出例外、不改成 fallback；恢復成功時顯示並啟動場景，失敗時保留海報。`restoresBefore` 移到 `try` 之前，繪製前的失敗（init、載入 Pixi）照舊。
  - #357 review 的其他 P3：
    - BUG-157 掛載的 `resumeAfterContextRestore = true` 拿掉：只在「掛載期間遺失、接著 suspend()」時有作用，而且讓恢復在掛載之後時啟動、在掛載期間時不啟動。拿掉後兩種順序都以最後的 suspend()／resume() 為準（不啟動）。`orbitWindow.js` 在掛載完成前不會 suspend，碰不到。
    - BUG-158～159 紀錄的覆蓋數字：敘述與行看第 11 行 `return pixi;` 的時序（review 的兩次執行都沒有算到），改為範圍。BUG-158 紀錄裡 suspend 的那一條也更正。
    - 補測試：被離開的頁面的掛載在下一頁 ready 之後才失敗，之後遺失又恢復照常重畫（`mountFailed` 移到過期檢查之前的改動原本會通過）。
  - 測試（`pixiSceneRuntimeEdges.test.js` 47 → 52 個，3 個在 main 上失敗）：恢復重畫期間掛載失敗（掛載先、恢復先，各一個）；被離開的頁面的掛載晚一點失敗；掛載期間遺失、接著 suspend，恢復在掛載期間與之後（之後的在 main 上失敗）。
  - 變異測試（BUG-161 與上面的改動）：4 個都讓測試失敗（拿掉 BUG-161 的檢查、拿掉 `restoresBefore !== null`、`mountFailed` 移到過期檢查之前、加回 `resumeAfterContextRestore = true`）。
  - 記下，沒有改：
    - 恢復正在重畫時又遺失一次（#357 review，main 上原本就有）：遺失的處理看到狀態是 loading，記下要啟動；第一個恢復的重畫因 `renderRevision` 過期而不畫，但前一個畫面留在畫布上、標成 suspended，直到下一次恢復。
    - 提早結束的確認視窗開著時計時繼續，達到最低時間後再按「確定結束」仍記錄為無效（視窗開啟時的說明是「結束後本次不會累積 XP」）。
    - 測試環境（jsdom）在兩個相同 id 的視窗時，`modal.querySelector('#skip-yes')` 會找不到第二個視窗的按鈕；瀏覽器不會。（#358 review 更正：原本寫「略過的視窗開著時按不到略過，不會有兩個」，只對滑鼠與觸控成立；用鍵盤可以再按一次，見 BUG-162。）

- [x] **BUG-158～159＋TEST-045** 互動場景：載入期間繪圖環境（WebGL context）遺失又恢復時，掛載把恢復前的畫面標成已就緒；載入失敗後恢復時，把不會動的場景蓋在海報上。Pro 換日（`proRollover.js`）與個人空間存檔（`personalSpace/gameState.js`）其餘的路徑（2026-12-08；v1.42.46）
  - BUG-158（#350 review 的 P3，TEST-044 記下；修正前就是這樣）：
    - 掛載的圖片還在載入時 context 遺失、又恢復：恢復時清掉 `contextLost`，開始重畫。掛載只看 `contextLost`，載入完成後照常 `app.render()`、啟動、標成 ready（is-runtime-ready 蓋住海報）。恢復的重畫還沒完成時，畫面是上一頁的房間或空白；恢復的重畫失敗時，掛載仍是 ready。
    - 掛載期間的狀態是掛載前的（第一次是 idle，release 之後是 suspended），不是 ready 或 loading，所以掛載期間遺失時，恢復也不會啟動場景；原本由掛載啟動，現在交給恢復。
  - 修正（`pixiSceneRuntime.js`）：
    - 掛載在繪製前記下恢復的次數（`restoreCount`）；繪製完成時期間有恢復的重畫，就交給它顯示與啟動（失敗時保留海報），掛載直接 return。
    - 遺失的處理把「掛載進行中」（`isMounting()`：目前的掛載還沒結束）也算成恢復後要啟動；掛載開始時 context 已經遺失也一樣。
    - 掛載的 `finally` 只清自己的記號：被取代的掛載晚一點結束時，不清掉新的掛載的。
  - BUG-159（TEST-044 記下的「掛載時圖片都載不到之後 context 遺失又回來」）：掛載失敗後 `orbitWindow.js` 顯示海報與「互動場景暫時無法載入…」，不會再 resume。context 回來時原本重畫、加上 is-runtime-ready（蓋住海報），但不啟動，場景一直不動。修正：記下最後一次掛載失敗（`mountFailed`），之後 context 回來只記下 context 能用了（`contextLost = false`），保留海報與 fallback；下一次掛載清掉記號，照常畫。
  - 測試（`pixiSceneRuntimeEdges.test.js` 39 → 47 個；改之前 6 個失敗）：
    - BUG-158：掛載先完成（交給恢復，恢復後 ready、啟動一次）、恢復先完成（掛載不再畫、不再啟動）、恢復失敗（保留海報）、在兩個頁面之間遺失、掛載期間恢復（啟動），4 個都失敗；被取代的掛載在新的掛載期間結束，之後遺失又恢復（啟動；`finally` 不分是誰的時會失敗）。
    - 掛載完成後 suspend、遺失又恢復：保持 suspended（`finally` 不清記號時會失敗）。在 main 上就對。
    - BUG-159：掛載失敗後遺失又恢復：保留海報、不載入、不畫；下一次掛載照常 ready，之後的恢復照常重畫。
    - #350 review 的 P3：減少動態下 BUG-157 的掛載，恢復後 ready、不啟動（`resumeAfterContextRestore = animating` 的改動現在會失敗）。
  - 變異測試（BUG-158～159）：14 個改動中 12 個讓測試失敗（BUG-158 的 `finally` 兩種原本存活，補了上面兩個測試）。剩下的 2 個等價：
    - `isMounting()` 不比對 revision：只差在掛載期間 release 或 destroy、它的 `finally` 還沒執行時；這時沒有容器，恢復走沒有容器的分支，不看記號；新的掛載會自己設定記號。
    - `isMounting()` 不檢查 `> 0`：監聽在掛載時才加，之後 `lifecycleRevision` 至少是 1，不在掛載時記號是 0。
  - 覆蓋（整個測試套件）：`pixiSceneRuntime.js` 敘述 99.6～99.8%（:528 `disposeApplication` 的 `if (!application) return;`：呼叫的地方都先確認有 Application；:11 看時序，#357 review 更正：原本寫 99.8%）、分支 92.7% → 93.0%、函式 100%、行 99.7～100%（同 :11；原本寫 100%）。
  - TEST-045（新的 `proRolloverEdges.test.js` 26 個、`personalSpaceGameStateEdges.test.js` 15 個）：
    - `proRollover.js`：敘述 88.4% → 100%、分支 91.2% → 98.9%、行 91.9% → 100%。測到：解析不了的結束時間；護盾提示存的是 null、數字、字串；護盾提示寫不進去（警告、回傳 false）；清除時移除丟出例外；等著的換日紀錄是垃圾、讀取丟出例外；`prevStreak` 不是有限數字時是 null；沒有帳號；紀錄寫不進去；套用時沒有使用者或 id；移除丟出例外或沒有效果；`newDayHour` 沒有設定（05:00）與 0（以 2026-12-01 03:00 確認月份是 2026-11 與 2026-12）。
    - `gameState.js`：敘述 90.7% → 100%、分支 86.6% → 100%、行 97.0% → 100%。測到：擁有的物品、擺放的物品（沒有 id 時用 layoutItemId、hidden、影子、位置夾在表面內）、閒置視窗的版面（物件的陣列不算、空白的名稱、cameraProfileId）、檢視中的回憶場景、回憶場景紀錄；存的不是 JSON、是數字、字串、null 時載入預設狀態；hiddenStats 是字串。
    - 變異測試：51 個改動中 44 個讓測試失敗（原本存活的 3 個改用較強的輸入：物件的陣列、陣列的擺放、字串的存檔，並比對整個預設狀態）。剩下的 7 個等價：讀取等著的紀錄時拿掉 `!parsed`（null 讀屬性丟出例外，被 try/catch 接住，一樣回傳 null）；套用時 `!user?.id` 改成 `!user`（等著的紀錄的 ownerId 一定是非空字串，不會等於 undefined）；擁有的物品、影子、擺放的物品拿掉 `typeof … !== 'object'`（存檔是 JSON，原始值沒有這些欄位，結果相同）；擺放的 layoutItemId、sceneId 拿掉 `.trim()` 的檢查（空白字串之後 trim 成空字串，一樣被丟掉）。
    - 沒有測到的：`proRollover.js` :60 的 `ends.length` 是 0：與 `isProFromSnapshot` 用同樣的解析，沒有解析得了的結束時間就是無期限，前面已經回傳 'pro'。
  - 記下，沒有改：
    - `readShieldOffer()` 不檢查 `prevStreak`：`useStreakShield` 用它設定連續天數，首頁的護盾提示也直接顯示它（`home.js` :219）。只有損毀或被同一個網站改過的儲存才會碰到；它只由 `writeShieldOffer()` 寫入，寫入的是換日時的連續天數。
    - 掛載期間的 `suspend()` 不影響掛載結束時的啟動（原本就是）。`orbitWindow.js` 在掛載完成前不會 suspend（`runtimeReady` 是 false）。（#357 review 更正：原本還寫「掛載期間遺失又恢復時，恢復也照樣啟動」，只在 suspend 早於遺失時成立；遺失之後的 suspend 在恢復於掛載期間時不啟動、於掛載之後時啟動，BUG-161 的 PR 統一為不啟動。）
  - 在 `Pacific/Kiritimati`、`America/Los_Angeles`、`Asia/Taipei` 與 3 個亂序種子下都通過，不留計時器。

- [x] **BUG-220** `loadFromRemote()` 寫回時先寫使用者，再寫任務、紀錄、能量，而且不看寫入是否成功：空間滿時，快取是這個帳號的使用者、訪客或另一個帳號的資料，下一次拉取以這個帳號上傳它們標記為等著的紀錄（#352 的獨立 review 發現，#353 的兩次獨立 review 以 probe 確認，2026-12-07；main 上原本就有；v1.42.45）
  - 情況：訪客或另一個帳號的快取上登入（訪客在這個分頁登入是較常見的路徑），`set('sessions')` 寫不進去（空間滿）時只回傳 false：快取的使用者已是這個帳號，紀錄仍是對方的，訪客的紀錄也標記為等著上傳（沒有登入時上傳不會成功）。下一次拉取把它們當成這個帳號的，不需要使用者做任何事就以這個帳號的 `user_id` 上傳。任務、能量寫不進去時，對方的也留在這個帳號底下。
  - 修正（`storage.js` 的寫回）：快取不是這個帳號的時候（登入、換帳號），先移除對方的使用者、任務、紀錄、能量（`ACCOUNT_CACHE_KEYS`；登入本來就取代對方的資料、不接收，BUG-155；也騰出空間），再寫這個帳號的。有任何一項寫不進去：全部移除，拉取失敗。快取沒有這個帳號的使用者，app 回到登入畫面、重新整理時再試（BUG-141），不會在這個帳號底下顯示對方或殘缺的資料，也不會進入設定（重建預設任務並上傳）。
    - 快取已是這個帳號的：照舊，寫不進去的保留這個帳號原本的（同一個帳號，下一次拉取補上）。
    - 這個帳號還沒有個人資料列或能量列：照舊不留對方的。
    - 對方的待同步清單（帳號專屬的鍵）不動，對方下次登入時照舊送出。
  - 測試（新的 `tests/integration/bug220-sign-in-storage-full.test.js`，15 個，8 個在 main 上失敗）：訪客的、另一個帳號的快取上登入，各自紀錄、任務、能量、使用者寫不進去：拉取失敗、快取沒有任何人的，下一次拉取不送出對方的紀錄；在 main 上就對的：全部寫進去（這個帳號的資料）、還沒有個人資料列、還沒有能量列（不留對方的），以及快取已是這個帳號時紀錄寫不進去（照舊）。
    - 變異測試：不先移除對方的、寫不進去時不移除、拉取不失敗、不看能量／使用者／任務／紀錄的寫入結果、快取是這個帳號的也這樣處理，8 種都被抓到。原型先寫其他的、最後才寫使用者；先移除對方的之後，順序看不出差別（兩個只改順序的變異存活），改為照原本的順序寫。
  - BUG-215 的路徑（另一個分頁登入時只寫進了使用者）不會再由這個版本的分頁造成；`othersIds` 保留，涵蓋舊版本的分頁。

- [x] **BUG-217** 空間滿時在這裡刪除任務，刪除的上傳失敗或晚於拉取的查詢：沒有東西記住這個刪除，任務回來（#349 的獨立 review 以 probe 確認，2026-12-07；main 上原本就有；v1.42.44）
  - 情況：空間滿時待同步快照寫不進去，這個頁面只記住改變的任務（`_unstoredTaskChanges`，#335 review），不記刪除。
    - 拉取不送出這個刪除，寫回較早的回應時把任務放回快取；沒有清單時的退路（BUG-216）也看不到它。
    - 下一次儲存不再送出它：頁面記得的清單已經沒有這個任務。
    - 同步狀態顯示沒有等著的。
  - 修正（`storage.js`）：這個頁面也記住等著的刪除，在 `_unstoredTaskChanges` 裡以 `null` 表示。
    - 儲存：快照寫不進去時，這次與之前還沒確認的刪除都記住；刪除確認後忘掉（`forgetConfirmedTaskDeletes()`）。之後又加回來的（復原）改記為任務。
    - 拉取：在查詢前與記住的修改一起送出（只有有的時候才送），確認後忘掉；送不出去時拉取失敗，與修改相同。
    - 等著的任務（`pendingTaskIds()`）包含它們；沒有清單時的退路（`waitingTasks()`）以頁面的刪除為準，蓋過快照裡較早的版本。
    - 同步狀態因此也算它們（`getPendingSyncSummary()` 本來就看 `_unstoredTaskChanges`）。
    - 儲存時，這個頁面記住的變更裡、清單已經沒有的（這次以刪除送出的；`removedIds` 的後半也用這一組），即使另一個分頁的拉取把它寫回了快取，也不算存在的任務：不留在快取、不當成修改上傳，快照也保留它的刪除（#354 review：否則同一次儲存會同時上傳又刪除它，或空間恢復後快照把它當成存在的、丟掉刪除）。第一版只看等著的刪除；#354 第二次 review 指出，記住的修改（例如空間滿時新增、上傳還沒確認）也一樣，改為同一組。
    - 拉取寫回時，這裡等著刪除的任務不從快取保留（#354 第二次 review：另一個分頁的拉取在這次拉取期間把它寫回快取，拉取把它當成這裡等著上傳的留下，app 重新讀取後又顯示它，下一次儲存把它上傳，刪除就不見了）。
  - 測試（新的 `tests/integration/bug217-storage-full-delete.test.js`，15 個，12 個在 main 上失敗）：刪除失敗時同步狀態顯示等著、下一次拉取送出、拉取送不出去（期間另一個帳號登入）時拉取失敗且仍等著、拉取送出等著的期間刪除、空間仍滿時再改一次、沒有清單時不寫回、快照存著較早的改名後又刪除；在 main 上就對的 2 個：加回來（復原）、刪除已確認（之後不再送）。#354 review 後補 4 個：另一個分頁把它寫回快取後，這裡在空間恢復時、仍滿時儲存（仍是刪除，不上傳；在 684ae69 上失敗）；拉取送出刪除期間又加回來（保留、等著上傳）；任務清單也寫不進去時刪除、再加回來（以任務送出，下一次拉取不刪除；在 main 上就對）。#354 第二次 review 後補 2 個，都在 7930c09 與 main 上失敗：這次拉取期間另一個分頁把它寫回快取（拉取不留它，下一次儲存送出刪除）；空間滿時新增、上傳還沒確認時另一個分頁把它寫進快取，然後在這裡刪除（只送刪除，不上傳）。
  - 變異測試：10 種都被抓到（沒有清單時的退路不看刪除、儲存不忘掉已確認的刪除、拉取不送刪除、拉取不忘掉送出的刪除、頁面不記刪除、只有刪除的儲存把等著的忘掉、拉取忽略送不出去的刪除、儲存留著另一個分頁寫回的、確認的刪除也忘掉之後加回來的、刪除沒存下時加回來的不送出）；「拉取忽略送不出去的刪除」原本存活，加了「拉取送不出去」的測試；後三種是 #354 review 的。#354 第二次 review 後再加 3 種，都被抓到：拉取從快取留下這裡等著的刪除、儲存只拿掉等著的刪除（不是同一組）、儲存留著另一個分頁寫回的。兩種是等價的：把刪除記在修改之後（刪除優先），因為同一個 id 不會同時是刪除與修改（清單裡有的才算修改、沒有的才算刪除，合併後的清單也拿掉了刪除）；沒有清單時的退路不看刪除，因為拉取現在也不從退路留下這裡等著的刪除。`waitingTasks()` 只有拉取在用，仍讓它自己回傳正確的清單。
  - 沒有處理的：
    - 刪除只記在這個頁面的記憶體裡：關閉、重新載入 app，或另一個分頁的儲存與拉取，都看不到它；空間滿時沒有地方可以存（與 main 對修改的處理相同）。另一個分頁的拉取寫回它時，這個頁面的下一次儲存或拉取才再拿掉它、送出刪除；其他分頁在刪除送出、它們下一次同步之前仍顯示這個任務。
    - 空間滿時新增、上傳已確認後再刪除，刪除不會送出：BUG-222（原本就有，#354 第二次 review）。
    - 刪除還在上傳時以同一個 id 加回來、再刪除且上傳失敗：第一次刪除的確認會忘掉第二次（只比對 id）。UI 新增任務一律用新的 id，碰不到。

- [x] **BUG-218** 拉取送出查詢後、寫回前這台裝置用了能量：較早的回應把快取的能量蓋回去，下一次儲存再把它上傳（#351 的獨立 review 以 probe 確認，2026-12-07；main 上原本就有；v1.42.43）
  - 情況：`loadFromRemote()` 寫回能量時以伺服器的回應 `set('energy', …)`，不看拉取期間的儲存（任務的對應問題是 BUG-214）。回應早於這台裝置用掉的能量時，快取變回較多的能量；app 從快取重新讀取，下一次能量儲存以它計算並上傳，用掉的能量在伺服器上也被還原，不會自己恢復。上傳失敗時，待同步快照仍是新的，但快取與畫面是舊的。
  - 修正（`storage.js`，與 BUG-214 同一類）：
    - `saveEnergy()` 每次儲存都寫一個新的標記（`energySavedHere:<owner>`，這台裝置的任何分頁）。拉取自己的寫回不動它。
    - 送出查詢時記下 `energySnapshot()`：當時的標記，以及能量是否等著上傳（待同步快照）。
    - 寫回時（快取現在是這個帳號的、而且有能量），`energyChangedDuringPull()` 判斷快取的能量是不是以這台裝置為準：查詢時或現在等著上傳的，或查詢之後這台裝置存過（標記變了）。是的話保留快取，它的上傳會讓伺服器跟上。
    - 這台裝置另一個寫能量的地方：載入時完成中斷的取消（`recoverPendingSessionDeletions()`）也寫標記（#353 獨立 review）。它也寫待同步快照，但另一個分頁的拉取可能在這次寫回前就送出並清掉快照。
    - 不以「快取變了」判斷：另一個分頁的拉取也會寫快取，寫的可能是較舊或較新的回應（#353 Codex review：第一版這樣判斷，兩個分頁同時拉取、較舊的先寫回時，保留了較舊的）。
    - 快取現在沒有能量、或不是這個帳號的：照舊寫伺服器的。
  - 測試（新的 `tests/integration/bug218-energy-pull-race.test.js`，14 個，5 個在 main 上失敗）：
    - 等回應期間用了能量：上傳成功（快取留著，下一次儲存不會把用掉的放回去）；上傳失敗（快取留著、仍等著，下一次拉取送出）。
    - 查詢前用了能量，上傳在查詢讀取後才確認：留著。
    - 等回應期間另一個分頁載入時完成中斷的取消，它的拉取在回應寫回前就確認：留著還回來的能量（#353 review；在 7463f6a 上也失敗）。
    - 另一個分頁在期間登入同一個帳號，它的能量等著上傳：留著。
    - 其餘 9 個在 main 上就對，確認沒有保留不該保留的：載入時的恢復只有已完成的取消（每次載入都會執行，不算這裡存過，#353 review）、別台裝置在拉取前改的、等回應期間別台才改的（照回應的）、這裡用掉並確認後查詢前別台又改的（別台的，固定比較基準是送出查詢時記下的）、兩個分頁同時拉取而較舊的先寫回（較新的，#353 Codex review）、寫回時快取沒有能量（也包括等著上傳時：伺服器的，不留空）、寫回時快取是別人的、另一個分頁登入但沒有等著的。
    - 變異測試：不看查詢時等著的、不看現在等著的、不看這裡存過的、儲存不寫標記、快取沒有能量也保留、快取是別人的也保留、標記在拉取開始時記下、完成中斷的取消不寫標記、只有已完成的取消也寫標記（#353 review），9 種都被抓到；第一版（比較快取）被兩個分頁的測試抓到。
  - 沒有處理的：
    - 兩個分頁同時拉取，較新的回應先寫回、較舊的後寫回：寫回較舊的（與 main 相同；沒有伺服器的時間可以比較）。
    - 空間滿時標記寫不進去：查詢後存過、上傳也已確認的，看不出來，寫回較早的（與 main 相同）。
    - 查詢送出後這裡存過、上傳在伺服器讀取之前就確認，而兩者之間別台裝置又改了：保留這裡的，下一次儲存蓋掉別台的（main 寫伺服器的）。三件事要在一次查詢的網路延遲內發生，極少見；沒有伺服器的時間，看不出回應是否晚於這裡的上傳（#353 review）。
    - 1.42.42 以前的分頁存能量不寫標記：新分頁的拉取寫回較早的回應（與 main 相同），只在舊分頁還開著時。
    - 個人資料（XP、連勝）是 BUG-207。
  - 一起改的（#352 獨立 review 的 P3）：
    - 快取標記為等著上傳的紀錄（BUG-215）：標記不記錄是誰的。訪客或另一個帳號的快取裡等著的紀錄也有標記（訪客的使用者有本機 id；沒有登入時上傳不會成功，標記一直留著）；另一個分頁登入這個帳號時，若只寫進了使用者（其他的寫不進去，空間滿），拉取會把它們當成這個帳號新增的，下一次拉取以這個帳號上傳。現在 `sessionSnapshot()` 也記下快取不是這個帳號時有的紀錄（`othersIds`），開始時或送出查詢時有的都不算。登入會取代訪客或別的帳號的資料、不會接收（BUG-155），所以它們不可能是這個帳號的分頁新增的。這只涵蓋另一個分頁在拉取期間登入；這個分頁自己登入、紀錄寫不進去（空間滿）時仍會以這個帳號上傳，是 BUG-220（#353 review）。
    - 測試（`bug211-pull-races.test.js` 的 BUG-215 區塊）：另一個帳號的紀錄在拉取開始時、開始時且另一個分頁在查詢前就寫了使用者、只在送出查詢時；訪客的（#353 review 後改為快取的使用者是訪客的本機 id，與真正的訪客相同，並確認下一次拉取不送出）；另一個分頁取消的（在刪除紀錄裡，原本沒有測試，review 的變異會通過）。4 個在 main 上失敗，取消的那個在 main 上就對。
    - 變異測試：拿掉 `othersIds`（main）、只看開始時的、只看查詢時的、快取是這個帳號的時也記、新增的不看刪除紀錄，5 種都被抓到。
    - BUG-215 紀錄的寫法：新出現在待同步清單裡的由這次拉取保留，不是下一次。
    - 原本就有的，記入 Backlog：BUG-220、BUG-221。

- [x] **BUG-215** 拉取開始時快取是另一個帳號的，期間另一個分頁存了這個帳號只在快取標記為等著上傳的紀錄：拉取後遺失（#347 的獨立 review 以 probe 發現，2026-12-07；main 上原本就有；v1.42.42）
  - 情況：`loadFromRemote()` 在開始時記下快取的紀錄（`sessionSnapshot()`），快取不是這個帳號的就不記（`cacheIds` 是 null）。寫回時 `sessionsChangedDuringPull()` 只在開始時快取就是這個帳號的時候，才把快取裡新出現的紀錄當成這裡新增的。期間另一個分頁登入同一個帳號、完成一筆紀錄，待同步清單寫不進去（空間滿）、上傳又失敗（離線）：這筆紀錄只在快取裡標記為等著（`_syncPending`），寫回後快取、清單、伺服器都沒有它。需要同時滿足空間滿、離線、第一次拉取的競態，很少見。
  - 修正（`storage.js` 的 `sessionsChangedDuringPull()`）：開始時快取不是這個帳號的、寫回時是的：快取裡新出現、伺服器回應沒有、而且標記為等著上傳的紀錄，算在這裡新增的，保留並維持等著，下一次拉取補傳。沒有標記的照舊不保留：它們已上傳，下一次拉取帶回來（`bug211-pull-races.test.js` 的設計；新出現在待同步清單裡的由這次拉取保留）。BUG-218 時加上：快取還不是這個帳號時就有的不算（#352 review）。
  - 測試（`bug211-pull-races.test.js`，2 個，在 main 上都失敗）：等回應期間、拉取送出等著的能量期間，另一個分頁存了只在快取標記的紀錄：保留、仍等著；下一次拉取補傳並拿掉標記。
    - 變異測試：拿掉新條件（main 的行為）、不看標記（快取裡新出現的都保留）都被抓到。`=== true` 改成只看 truthy 是等價的（`_syncPending` 只會被設成 `true`）。
  - 一起改的（#351 獨立 review 的 P3，只改 `bug214-task-pull-races.test.js`）：
    - 補測試：空間滿時，頁面暫存的修改比已存的待同步快照新：寫回較新的（`waitingTasks()` 的順序）；沒有任務清單時，查詢時等著、寫回前已確認的任務照伺服器的，不會從快取消失。review 留下的兩個變異都被抓到。
    - 頁面暫存的修改（`_unstoredTaskChanges`）是模組狀態：一個測試在最後的拉取之前失敗，會留給下一個測試 → `afterEach` 以正常的儲存空間存一次空清單，讓頁面忘掉它（以注入失敗確認：沒有時下一個測試看得到，有時看不到）。

- [x] **BUG-216** 拉取開始時就在等上傳的任務（或能量），在拉取送出它之前又被刪除或修改：拉取送出開始時讀的舊快照，把它還原（#349 的獨立 review 以 probe 確認，2026-12-07；main 上原本就有；v1.42.41）
  - 情況：`loadFromRemote()` 在開頭讀能量與任務的待同步快照，等個人資料（與排行榜退出、能量）送出後才送出。期間這台裝置的儲存先上傳成功，接著舊快照的上傳蓋過它，伺服器與快取都變回舊的：刪掉的任務回來、改的名稱變回去、能量變回去。能量不會自己恢復：新的快照在它的上傳確認時已經清掉。可能的情況：離線一陣子後重新連線，個人資料、能量也在等上傳。
  - 修正（`storage.js`）：能量與任務的快照改在送出前才讀（`loadOwnerPendingSnapshot`），不在拉取開始時讀。個人資料的快照在開頭讀、立刻送出，不變。
  - 測試（新的 `tests/integration/bug216-pull-pending-push.test.js`，5 個，4 個在 main 上失敗）：等能量送出時，等著的任務被刪除、改名（上傳先成功）、改名但上傳失敗（拉取送出最新的，之後沒有等著的）、沒有再存（照樣送出）；等個人資料送出時能量又存了一次（上傳先成功）。
    - BUG-214 的「查詢前存、查詢後才確認」兩個測試原本在等能量送出時存；現在拉取會自己送出那次儲存的快照，所以改成在拉取送出等著的刪除時存（剩下的時間窗）。在 BUG-214 之前的 main 上仍然失敗。
  - 沒有處理的：
    - 拉取送出任務的同時又存一次，兩個上傳同時在路上，後送的先到時，先送的仍會蓋過它（與兩次接連的儲存相同）。每個快照讀完後，`upsert*` 還要等 `_session()`（重新連線時可能要換 token），這段期間的儲存也一樣。
    - 送出查詢時沒有任務清單、使用者仍是這個帳號，期間另一個分頁寫入任務並改名，上傳在查詢讀取之後、寫回之前確認：寫回較早的名稱（main 保留改名）。與「當成快取不是這個帳號的」是取捨；「清除本機快取」也清掉使用者，幾乎碰不到（#351 獨立 review 的 probe）。
    - 沒有清單時的退路用待同步快照裡的版本（`syncableTask`）：`createdAt` 是 null、沒有圖示、排在最後。S 級任務每日上限依 `createdAt` 計算，這個情況下當天可能多加一個 S 級任務。仍比 main 好（main 遺失修改）。
  - 一起改的（#349 第二次獨立 review 的 P3，都在 `storage.js` 與 `bug214-task-pull-races.test.js`）：
    - 寫回時快取沒有任務清單、使用者仍是這個帳號（任務被拿掉、讀不出來，或是損毀的清單，例如 `[null, 'x']`、`{}`）：原本沒有清單、讀不出來或不是陣列時寫伺服器的，損毀的陣列寫 `[]`（每個任務都像在這裡刪掉）；下一次儲存把等著上傳的新增當成這裡刪掉的、把等著的刪除當成又出現的任務，兩者都永遠遺失。設定頁的「清除本機快取」（`storage.clearAll()`）也清掉使用者，寫回時快取不是這個帳號的，不走這條路（#351 獨立 review）。現在只有等著上傳的（待同步快照與這個頁面因空間滿暫存的）以這台裝置儲存的版本為準，其他照伺服器的。新的 `isTaskList()`：每一項都是有 id 的任務才算任務清單。
    - 送出查詢時沒有任務清單（而不是寫回時）：原本記下空的比較基準，之後快取裡的每個任務都像是在這裡新增的，另一個分頁寫回的較早回應會蓋掉別台裝置的改名。現在當成快取不是這個帳號的（只保留伺服器回應沒有的，與另一個分頁登入時相同）。
    - 補測試：上面各一個；以及「這裡改名並確認後、查詢前別台裝置又改名：別台的名稱」，釘住快取的比較基準是送出查詢時記下的，不是拉取開始時。
    - 文件：`AGENTS.md` 少一個逗號；INFRA-118 紀錄的範圍寫法（`v2/` 底下全部都算）。
    - 變異測試：新加的 7 種（`isTaskList` 只看陣列、只看非 null；沒有清單時不用等著的 id、不用等著的版本、不看空間滿暫存的；查詢時的基準不看是不是清單；比較基準在拉取開始時記下）都被抓到。

- [x] **BUG-214** 拉取期間這台裝置新增、修改或刪除的任務，被伺服器較早的回應蓋掉；新帳號第一次同步時，另一個分頁剛建立的任務也被蓋掉，設定再顯示一次（#347 的獨立 review 以 probe 發現，2026-12-07；main 上原本就有；v1.42.40）
  - 情況：`loadFromRemote()` 寫回時以伺服器的回應 `set('tasks', …)`（只帶上這台裝置的 `iconImg`、`sSince`）。回應可能早於拉取期間這台裝置做的事：新增的任務從快取消失、改的名稱變回去、刪掉的任務回來（上傳晚於查詢時）。拉取後 app 從快取重新讀取（`loadStateFromStorage`），畫面跟著變；回來的任務再被編輯，會再上傳到伺服器。第一次登入時，另一個分頁在期間完成設定，它的任務全部被蓋掉：這個分頁再顯示設定，送出後以新的 id 建立第二組預設任務（`app.js` 約 400 行），兩組都上傳。
  - 修正（`storage.js`，與 BUG-211 的紀錄同一類）：
    - 送出查詢時記下 `taskSnapshot()`：快取是這個帳號的時，每個任務的列與圖示（`taskView`）；以及等著上傳的任務（`pendingTaskIds()`：待同步快照裡新增、修改、刪除的，和這個頁面因空間滿暫存的）。
    - 寫回時（快取現在是這個帳號的），`tasksChangedDuringPull()` 列出以這台裝置為準的任務：查詢時或現在等著上傳的；查詢之後在快取裡新增、改變、拿掉的（查詢時快取是這個帳號的；改變指同步的列變了：只改圖示不會上傳，不該蓋過別台裝置的改名或刪除，圖示照舊由 `withDeviceTaskFields` 帶上，#349 Codex review）；查詢時快取不是這個帳號的（期間另一個分頁登入同一個帳號）時，快取裡有、伺服器回應沒有的。這些任務：快取裡有的用快取的版本，沒有的（刪掉的）不寫回。其他照舊：伺服器的版本加上這台裝置的欄位，順序照這台裝置的（BUG-208）。
    - 快取現在不是這個帳號的：只寫伺服器的（不變）。快取現在沒有任務清單（另一個分頁清除了本機快取，或讀不出來）時也只寫伺服器的：沒有可以比較的，否則每個任務都像是在這裡刪掉的（#349 獨立 review）；等著上傳的由下一次拉取送出。（BUG-216 時改為：只有等著上傳的以這台裝置儲存的版本為準，其他照伺服器的）
  - 測試（新的 `tests/integration/bug214-task-pull-races.test.js`，19 個，9 個在 main 上失敗；其餘 10 個在 main 上就對，確認沒有保留不該保留的）：等回應期間新增、改名、刪除（刪除失敗時仍刪除並等著）；查詢之前改名、刪除，上傳在查詢之後才確認；空間滿時再改一次名（第一次由拉取送出）；查詢時快取是訪客的，另一個分頁完成設定、改名（上傳失敗）、什麼都沒做；沒有動過的：別台裝置改名、刪除（這台裝置在等回應期間只改了圖示時也一樣，圖示保留）、等回應期間別台裝置才改的、寫回時快取是別人的（即使這個帳號有等著上傳的）；拉取開始時等著上傳、由拉取送出並確認後，查詢之前別台裝置改了名：別台的名稱（記下等著上傳的時間點是送出查詢時，不是拉取開始時）；寫回時快取沒有任務清單（清除、讀不出來）：伺服器的。
    - 變異測試 16 種都被抓到（比較列與圖示、而不只比較列的，由只改圖示的 2 個與既有的 #286 review 測試抓到；快取沒有清單時仍比較的、在拉取開始時記下的，各由上面最後兩類測試抓到）。
  - 審查（#349）：Codex 一個 P2：原本比較列與圖示，只改圖示（不會上傳）時整個任務以這台裝置為準，蓋掉別台裝置的改名、讓別台刪掉的任務回來 → 改為只比較列，補 2 個測試（以原本的比較會失敗）。原本為此改過的 #286 review 測試的斷言改回原樣。獨立 review：同一個 P2（只改圖示），另一個 P2：寫回時快取沒有任務清單、使用者仍是這個帳號（另一個分頁清除本機快取後又存了使用者），每個任務都算在這裡刪掉，寫回 `[]`（main 寫伺服器的），開啟時再顯示設定 → 只寫伺服器的，補 2 個測試；P3：記下等著上傳的時間點沒有測試釘住（移到拉取開始時不會失敗）→ 補 1 個；P3：另一個分頁的拉取寫回較早的回應，看起來像這裡改的（見「沒有處理的」）；`AGENTS.md` 的範圍寫法（`v2/` 底下全部都算，不只載入的）→ 更正。原本就有的：拉取送出的待同步快照是開始時讀的（P1）→ BUG-216；空間滿時在查詢前刪除，刪除晚於查詢時任務回來（P3）→ BUG-217。
  - 沒有處理的：
    - 拉取期間另一台裝置改了、這台裝置也改了的同一個任務，以這台裝置的為準（它的上傳之後也會蓋過伺服器的，與原本相同）。
    - 同一台裝置兩個分頁同時拉取（例如重新連線時）：另一個分頁在這次查詢之後才寫回它較早的回應，裡面有別台裝置剛刪掉的任務，這次拉取會把它當成這裡改的而保留；下一次拉取才拿掉（期間再編輯會重新上傳）。範圍很窄。
    - 寫回時快取沒有任務清單：等著刪除的任務也照伺服器的顯示，下一次拉取送出刪除後才拿掉（BUG-216 時處理）。
    - BUG-216、BUG-217（原本就有，記入 Backlog）。
  - 一起改的（#348 INFRA-118 的獨立 review，見 INFRA-118）：`AGENTS.md` 的基準範圍、`bump.mjs` 印出 signal、從 `pwa/` 執行 bump 的測試。

- [x] **BUG-157＋TEST-044** 互動場景在載入期間失去繪圖環境（WebGL context）時一直空白；#346 review 的 P3（2026-12-07）
  - 問題（#346 的獨立 review 找到）：
    - 第一次掛載在載入圖片時 context 遺失：遺失的處理把狀態改成 fallback，進行中的繪製也因此過期，什麼都沒畫。但掛載接著照常 `app.render()`、啟動、`contextLost = false`、狀態 ready，再加上 is-runtime-ready（is-runtime-fallback 還在）。
    - 之後 context 回來的通知因為 `contextLost` 已經是 false 被忽略，畫面一直空白，直到下一次掛載。
    - context 已經遺失時才掛載（例如首頁 release 之後才遺失，接著進完整世界）也一樣：掛載先清掉兩個 class，最後設成 ready。
  - 修正（`pixiSceneRuntime.js` 的 `mount`）：
    - 繪製之後 context 已經遺失的話，保留海報（fallback 的狀態與 class），記下 context 回來時要啟動，然後 return。
    - 拿掉之後已經多餘的 `contextLost = false`。
    - context 回來時照原本的流程重畫，並依最後一次的 suspend／resume 決定要不要啟動。
    - #350 review（Codex 與獨立 review 都找到的 P2）：在兩個頁面之間（沒有容器時）context 遺失又回來，原本回來的通知因為沒有容器被忽略，`contextLost` 一直是 true，下一次掛載就因為上面的修正一直停在海報。現在沒有容器時回來的通知只記下 context 能用了（`contextLost = false`、狀態回到 suspended），下一次掛載照常畫。
  - 測試（`pixiSceneRuntimeEdges.test.js` 25 → 39 個）：
    - BUG-157 的 4 個，改之前都失敗：
      - 載入中遺失：掛載結束時是 fallback，沒有畫也沒有啟動；context 回來後畫出場景、ready、啟動一次。
      - 同上，但掛載後 suspend：回來後畫好場景、狀態 suspended、不啟動。
      - 在兩個頁面之間（release 之後）遺失，再掛載到另一個容器：保留海報；回來後 ready 並啟動。
      - release 之前遺失（release 把狀態改成 suspended），再掛載到另一個容器：狀態改回 fallback，所以這時的 resume 也等 context 回來，不在遺失的 context 上啟動。
    - #350 review 的 P2：在兩個頁面之間遺失又回來（release 之後、之前遺失各一個），下一次掛載照常畫出、ready、啟動。只有 BUG-157 的修正時 2 個都失敗。
    - #346 review 的 P3：
      - 假的 Pixi 改得和 Pixi 8 一樣：
        - init 之前沒有 canvas，讀取會丟例外；render 與 destroy 需要 renderer。
        - ticker 與 start／stop 由 init 加上，ticker 自己啟動。
      - init 還沒完成時 suspend 與 release：沒有 ticker 可停。init 完成後由被取代的掛載停掉 ticker；下一次掛載用同一個 Application 並啟動。
      - destroy 後換了新的 Application，它的 init 還沒完成：舊的 init 完成時不清掉新的等待，第三次掛載仍然等新的 init（:70 的 `finally`）。
      - 重畫時拿掉舊的 ticker callback、換新的；減少動態時不加 callback，直接畫一次。
      - release 已經離開的容器：不做事。
      - context 回來時重畫失敗，之後 resume：保持 fallback。
      - context 遺失時停掉 ticker。
      - 每個 Application 只聽一次 context 的事件：掛載兩次再 destroy 後，遺失與回來都不改變狀態。
      - 延後的銷毀：有兩個持有時，同一個放開兩次只算一次，兩個都放開才銷毀。
      - 夥伴 approach／remind 的位置改用確切的值，走到定位後只剩擺動。原本拿掉 `Math.max(0, …)` 的改動會通過，現在會失敗。
      - 檢視中的主角傾斜 −0.025，並以它為中心擺動。
      - 掛載前的 suspend；release 之後才遺失（`if (host)` 的另一邊）。
  - 覆蓋（整個測試套件）：敘述 99.5%（第 11 行看時序，同 TEST-043）、分支 92.0% → 92.7%、函式 100%、行 99.7%。
  - 25 個改動中 23 個讓測試失敗（#350 review 的修正另外 3 個：拿掉沒有容器的分支、不清 `contextLost`、不改回 suspended，都會失敗）。剩下的 2 個等價：
    - init 進行中的 release 改成呼叫 `suspend()`：只差在已經 release 的容器上留下的 `data-runtime-status`（'idle' 或 'loading'），那個容器已經不用了。
    - `disposeApplication` 移除 ticker callback 前不檢查 `application.ticker`：有 callback 就一定畫過，畫過就一定 init 完成、有 ticker。
  - 記下，沒有改（app 程式不會走到）：
    - `release()` 不帶容器（或 `release(null)`）會 release 目前的容器，不論是誰掛載的。`orbitWindow.js` 傳自己的容器，而它的 markup 一定有容器，不會傳 null。
    - 已經 release 之後再 `release()` 不帶容器：`previousHost` 是 null，canvas 也不在任何容器裡，`null === null` 成立，`previousHost.removeChild` 丟出例外。
    - 掛載時圖片都載不到（fallback）之後 context 遺失又回來：回來時重畫成功的話，畫好場景、加上 is-runtime-ready（蓋住海報）但不啟動（suspended）。`orbitWindow.js` 在掛載失敗後不會再 resume（`runtimeReady` 是 false，`syncRuntimeActivity` 直接 return），所以場景一直不動，說明文字仍是「互動場景暫時無法載入…」（#350 review 更正：原本寫「下一次 resume 才啟動」）。TEST-045 修正（BUG-159）。
    - 掛載的圖片還在載入時 context 遺失、回來的重畫也已經開始（#350 review 的 P3，修正前就是這樣）：回來時先清掉 `contextLost`，掛載只看它，所以掛載先標成 ready；兩個繪製都成功時結果正確，但回來的重畫還沒完成時畫面是上一頁的房間，重畫失敗時掛載仍是 ready。建議讓 `render()` 回報有沒有畫，留給 TEST-045。TEST-045 修正（BUG-158，改為記下期間有沒有恢復的重畫）。
    - 遙測：BUG-157 的掛載仍送出 Pixi 的 `orbit_window_viewed`，和原本一樣；context 回來後場景就出現。
    - init 期間的 context 遺失：監聽在 init 之後才加，看不到。
  - 沒有測到的（行號是現在的檔案）：
    - :90（容器裡已經有 canvas）、:124（`render()` 不帶 model）。
    - :116 的 `if (host)` 永遠成立：release 與 destroy 會讓 revision 不符，先 return。
    - :367 永遠成立：前面沒有容器時已經 return。
    - :381（上面記下的 `release()`）。
    - :431：遺失的監聽只在 init 之後才加，destroy 時移除，所以一定有 ticker。
    - 其餘同 TEST-043 的防禦與一般的輸入。
  - 在 `Pacific/Kiritimati`、`America/Los_Angeles`、`Asia/Taipei` 與 3 個亂序種子下都通過，不留計時器。
  - 審查（#346）：Codex 沒有問題；獨立 review 沒有 P1，P2 是和 main 的衝突（merge main 解決）。P3 都在上面處理，並找到 BUG-157；TEST-043 的覆蓋數字與 :215 的理由已更正。
  - 審查（#350）：Codex 與獨立 review 都找到上面那個 P2（在頁面之間遺失又回來），已修正並補測試。獨立 review 的 P3：上面兩個「記下」（留給 TEST-045）、TEST-043 的行號註明是當時的檔案、減少動態下 BUG-157 的掛載（`resumeAfterContextRestore = animating` 的改動會通過，留給 TEST-045；TEST-045 補上）。

- [x] **TEST-043** 個人空間 V2 的 Pixi 場景（`personalSpace/v2/runtime/pixiSceneRuntime.js`）其餘還沒有測試的路徑（2026-12-07）
  - 整個測試套件下，`pixiSceneRuntime.js` 原本敘述 92.0%、分支 82.6%、函式 94.2%、行 93.8%；新的 `pixiSceneRuntimeEdges.test.js`（25 個）之後，敘述 99.5～99.8%、分支 92.0%、函式 100%、行 99.7～100%（#346 review 更正：原本寫「敘述 99.8%、函式與行 100%」，但第 11 行 `return pixi;` 有沒有算到看時序，見下面「沒有測到的」）：
    - 掛載：
      - 沒有容器時先丟出例外，不載入 Pixi。
      - Pixi 還在載入時又有新的掛載：只載入一次，只建一個 Application，畫在新的容器。
      - init 還沒完成時又有新的掛載：等 init 完成才載入圖片、才畫；被取代的掛載停掉 init 啟動的 ticker，新的再啟動。
      - init 失敗：銷毀那個 Application，狀態與畫面改為 fallback；下一次掛載建新的。
      - init 進行中被 destroy、之後 init 失敗：掛載安靜結束，Application 只銷毀一次（由 destroy），不顯示 fallback。
    - 繪製：
      - 掛載前、release 後、destroy 後、init 失敗後都不載入也不畫。
      - 圖片載入中被 release：什麼都不畫，不啟動。
      - 兩次重疊的繪製只畫後一次。
    - 暫停與繼續：
      - 掛載前、release 後、destroy 後的 resume 不做事。
      - context 失去時 resume：等 context 回來才啟動。
      - context 連續失去兩次：回來時照第一次失去前的狀態。
    - context 回來：
      - 沒有失去過、或已經 release 時不重畫。
      - 重畫時被 release：保持 release 的狀態，不改成 ready；重畫失敗時也不改成 fallback。
    - 畫面：
      - 解析度最多 2，沒有 devicePixelRatio 時是 1。
      - 休息中的主角與夥伴變淡，其他狀態不變。
      - 夥伴 approach／remind 時從 20 px 外走過來。
      - 工作中的主角左右晃，閒置的不動。
      - 圖片尺寸不能用（0、負數、NaN、Infinity）時用舞台的尺寸。
    - 延後的銷毀：
      - 已排定時不再排一次。
      - `destroyNow()` 取消計時器、只銷毀一次；等待持有的銷毀也立刻執行，放開持有時不再銷毀。
  - 41 個改動中 40 個讓測試失敗。剩下的一個看起來等價：繪製檢查的 `expectedLifecycleRevision`（:215）。原因（#346 review 補完；這一項的行號是 TEST-043 時的檔案）：
    - release 時也加 `renderRevision`（:366），和 :215 互相保護，拿掉其中一個時另一個擋住（和 Orbit Window 的 :322／:388 一樣）。
    - destroy 換掉 Application，由 `activeApp !== app` 擋住。
    - 新的掛載如果在等還沒完成的 init（:80-83），這段時間沒有繪製：init 完成前，只有從外面直接呼叫 `render()` 才會畫，而 app 程式沒有地方這樣呼叫；之後新的掛載同步開始自己的繪製，舊的繪製也因此過期。
  - 沒有測到的：
    - 防禦或舊的 manifest：沒有天氣圖、擺放沒有 x／y 或是數字字串、`disposeApplication(null)`、載入結果裡沒有那張圖。
    - 預設的 `loadVendoredPixi()`：沒有直接的測試（`pixiUnsafeEval.test.js` 另外檢查 add-on）。首頁的測試會用到預設的場景，呼叫它載入真的 Pixi，所以函式算有覆蓋；第 11 行 `return pixi;` 要在那個測試檔結束前載入完才算到，所以行與敘述的數字每次不同。
    - #346 review 補列（行號是 TEST-043 時的檔案）：容器裡已經有 canvas 時不再加（:90）、`render()` 不帶 model（:115）、`if (host)` 的另一邊（:107、:346、:424）、release 時 canvas 不在容器裡（:372）；resume 的 `if (host)`（:358）永遠成立，因為前面沒有容器時已經 return。
    - 一般的輸入：舊的 `project` 欄位、像素風格只有部分退回預設時哪些圖用 nearest、幾個狀態的擺動幅度（慶祝與休息的速度、夥伴 congratulate 與 work）。
  - 在 `Pacific/Kiritimati`、`America/Los_Angeles`、`Asia/Taipei` 與 3 個亂序種子下都通過，不留計時器。
  - 審查（#345）：Codex 沒有問題；獨立 review 沒有 P1／P2，確認了 TEST-042 的 3 個等價改動。P3 一起處理：
    - 場景只啟動一次：載入失敗後、以及掛載還在進行時，切換分頁都不再掛載（`orbitWindowEdges.test.js`）。原本拿掉 `started ||` 的改動，整個測試套件都會通過。
    - 沒有場景容器的測試改用遙測接受的階段，這樣多送出的 `orbit_window_viewed` 才會被看到。
    - 補上不認得的頁面、不認得的 momentum、沒有任務名稱的展示照片；TEST-042 的「沒有測到的分支」改為也列出一般的輸入。
    - 記下：`revealTimer !== null`（:322）與同一個可見狀態的過濾（:388）互相保護，拿掉其中一個時另一個擋住，所以各自看起來都等價。
  - `orbitWindow.js` 的分支由 95.9% 到 96.6%。

- [x] **INFRA-118** `npm run bump` 一併重新產生 `docs/ps243/asset-baseline.json`（2026-12-05，#335 CI；完成 2026-12-07）
  - 原因：baseline 記著 app 的版本號，bump 之後要另外跑 `npm run ps243:assets`，忘了的話 CI 的 `test`（`ps243AssetBudget.test.js`）失敗（#335 第一次就是）。
  - 修改（既有的開發腳本 `scripts/bump.mjs`，在 PR 說明）：寫完版本檔之後，以子程序執行 `scripts/ps243-asset-baseline.mjs`。失敗時版本維持已 bump、印出錯誤與「修好後跑 `npm run ps243:assets`」，以非 0 結束；版本標記缺少時（什麼都不寫）也不重新產生。
  - `AGENTS.md` §14 補上這一步，並註明 baseline 也記著個人空間 V2 的頁面、`pwa/js/personalSpace/v2/` 底下的每個檔案（載入與否），以及那個頁面載入的其他 `pwa/js/personalSpace/` 檔案（`economy.js`、`gameState.js`、`unlockRules.js`，與 V1 頁面共用）、它的美術、vendored Pixi（`pwa/vendor/pixi*.js`）：改了這些，不論有沒有 bump，都要跑 `npm run ps243:assets`；美術的大小變了，`ps243AssetBudget.test.js` 寫明的位元組總數也要改（#348 review 後更正，原本只寫「V2 的程式與美術」；`v2/` 底下全部都算，#349 review 後更正）。
  - 測試（`tests/unit/bumpLib.test.js`，3 個，前 2 個在 main 上失敗）：bump 後重新產生，內容是 bump 後的版本與檔案；重新產生失敗：版本維持已 bump、以非 0 結束並說要跑什麼；版本標記缺少：不重新產生。實際在 repo 跑一次 `npm run bump -- patch`，`ps243:assets -- --check` 通過（之後還原）。
  - 沒有處理的：改了上面這些檔案時，仍要自己跑 `npm run ps243:assets`（CI 的 `test` 會擋）。
  - 審查（#348）：Codex 沒有問題。獨立 review 沒有 P1、P2（沒有 CI 執行 `bump.mjs`；實際 bump、路徑含空白、失敗路徑都試過），三個 P3，在 BUG-214 的 PR 處理：(1) `AGENTS.md` 寫的範圍太窄（漏了 V2 頁面、與 V1 共用的三個檔案、`pixi-unsafe-eval.js`），也沒提美術大小要改測試的數字 → 更正；(2) 基準腳本被 signal 停掉時，bump 以非 0 結束但沒說原因（「Fix the error above」上面什麼都沒有）→ 印出 signal，加測試；(3) 測試看不出子程序的 cwd → 從 `pwa/` 執行 bump 的測試。三個 review 留下的變異（`status === 1`、拿掉 `cwd`、拿掉 signal 的訊息）都被抓到。

- [x] **BUG-213** 伺服器沒有個人資料時，拉取刪掉另一個分頁剛存好的使用者與能量（#342 的獨立 review 發現，2026-12-07；main 上原本就有；v1.42.38）
  - 情況：`loadFromRemote()` 在伺服器沒有 profile 列（或 energy 列，例如新帳號）時，快取不是這個帳號的就 `remove('user')`／`remove('energy')`，判斷用的是拉取開始時讀的 `localUser`。開始時快取是另一個帳號（訪客）的，同步期間另一個分頁登入同一個帳號、完成設定（存了使用者與能量），寫回時仍以開始時為準，把它們刪掉。
  - 修正（`storage.js`）：改在寫回前判斷（最後一次 `_assertOwner()` 之後，寫回前沒有其他 await）快取現在是不是這個帳號的（`cacheIsOwners`），任務的 `cachedTasks`（#341 review）也用同一個。開始時是這個帳號的、寫回時快取已沒有使用者（期間登出又登入）的，也刪掉能量：它沒有屬於誰的標記，伺服器也沒有。
  - 測試（`tests/unit/storage-mapping.test.js` 的 BUG-213 區塊，3 個，1 個在 main 上失敗）：期間另一個分頁存了這個帳號的：保留；另一個帳號的：刪掉；這個帳號的：保留。#347 review 之後加 2 個：開始時是這個帳號的，寫回時是別人的：刪掉；寫回時沒有使用者：能量刪掉。
  - 一起改的（#342 BUG-212 的 review，見 BUG-212）：補測試（只有快取標記的，查詢期間另一個分頁登出時仍加入清單；變異測試確認只有它抓得到）、BUG-212「沒有處理的」補三項、改寫 1.42.37 的 CHANGELOG。
  - 審查（#347）：Codex 沒有問題。獨立 review 沒有 P1、P2（以變異測試確認修正），P3 在 INFRA-118 的 PR 處理：(1) 行為上的差異（開始時是這個帳號的、寫回時是別人的或沒有使用者）沒有測試 → 補 2 個（review 留下的變異 `|| localUser?.id === userId` 被抓到）；(2) BUG-212 區塊的測試數、(3)「main 上」指的是 v1.42.37 之前、(4) CHANGELOG 1.42.38 的「資料」不夠精確 → 更正；原本就有的問題：(5) 任務也會被蓋掉 → BUG-214；(6) `cachedSessions` 也用拉取開始時的 `localUser` → BUG-215。

- [x] **BUG-212** 只有快取標記為等著上傳的紀錄，被下一次拉取丟掉（#339 第二次 review 以 probe 確認，2026-12-05；main 上原本就有；v1.42.37）
  - 情況：完成任務時待同步清單寫不進去（空間滿），上傳又失敗（離線），這筆紀錄只在快取裡標記為等著。`loadFromRemote()` 以 `mergeSessionsById(快取, 待同步清單)` 合併，快取在這裡是「遠端」那一方，合併時拿掉它的標記；它不在清單也不在伺服器上，所以不保留也不補傳，寫回後就遺失（v1.21 切換還沒完成的裝置例外）。
  - 修正（`storage.js`）：
    - 合併後，快取標記為等著的與清單裡的一樣算等著：保留、補傳、加入清單（寫得進去時；寫不進去時照樣補傳，失敗時快取的標記留著，下一次拉取再補）。
    - 拉取期間它的上傳被確認（還在快取裡、標記被清掉）：算是已上傳，不重送。`sessionSnapshot()` 多記開始時快取標記的 id，`sessionsChangedDuringPull()` 的 `uploadedIds` 加上這種；不在快取裡的不算（被拿掉的，仍以清單為準）。
  - 測試（`tests/integration/bug211-pull-races.test.js` 的 BUG-212 區塊，8 個，4 個在當時的 main 上失敗；BUG-213 時加了第 9 個）：空間滿時完成、上傳失敗，下一次拉取補傳並保留；拉取時上傳又失敗：保留並加入清單；清單仍寫不進去：保留、快取仍標記；拉取等回應時上傳被確認：不重送；期間從快取拿掉、仍在清單裡的：照樣補傳；伺服器已有的：不送；撤銷的：不送也不保留；另一個帳號的快取：不採用。後四個原本就對。
    - 變異測試 8 種中 7 種被抓到；留下的（`uploadedIds` 不排除 `goneIds`）等價：撤銷的在後面以 `kept` 排除。
  - 沒有處理的（清單一直寫不進去時；開啟時的提示、連續天數解鎖、登出是 #342 review 補上的）：
    - 「檢查同步」的筆數（HW-110）與開啟時「還有 N 筆沒上傳」的提示（BUG-142，`app.js` 的 `_reportBootLoadLeftovers()`）只讀待同步清單，不算這筆紀錄。
    - 連續天數解鎖（`streakUnlock.js` 的 `hasPendingSessions()`）也只讀待同步清單：伺服器回答不符合時，以為沒有等著上傳的紀錄，記住今天的拒絕，今天不再詢問。
    - 登出（`storage.clearAll()`）會清掉快取的紀錄，待同步清單留著：從沒加入清單、只有快取標記的，登出就遺失（v1.42.37 之前在下一次拉取就遺失）。
  - 一起改的（#341 BUG-208 的獨立 review，沒有 P1、P2，四個 P3）：(1) 拉取寫回任務時，快取是不是這個帳號的改在寫回前判斷（原本用拉取開始時的），同步期間另一個分頁登入同一個帳號時也沿用這台裝置的順序與 `iconImg`、`sSince`（單元測試 1 個，main 上失敗）；(2) `bug208` (a) 也用 `test.slow()`，與其他多裝置的測試一致；(3) BUG-208「沒有處理的」補上登出、清除網站資料後再登入；(4) `bug208` (a) 最後一個檢查的註解更正。
  - 審查（#342）：Codex 沒有問題。獨立 review 沒有 P1、P2，四個 P3，在下一個 PR 處理：(1) 測試缺口：只有快取標記的，查詢期間另一個分頁登出（清掉快取）時仍加入清單，拿掉這個情況（變異測試）沒有測試抓得到 → 補測試；(2)「沒有處理的」漏了開啟時的提示、連續天數解鎖、登出三項 → 補上；(3) CHANGELOG「同步期間它的上傳剛好完成的，不會再送一次」只在寫回前完成時成立 → 改寫；(4) 原本就有的問題：伺服器沒有個人資料時，以拉取開始時的快取判斷要不要刪掉使用者與能量 → 另開 BUG-213。

- [x] **TEST-042** 個人空間 V2 的 Orbit Window（`personalSpace/v2/ui/orbitWindow.js`）其餘還沒有測試的路徑（2026-12-07）
  - 整個測試套件下，`orbitWindow.js` 原本敘述 94.0%、分支 92.9%、函式 95.9%、行 97.4%；新的 `orbitWindowEdges.test.js`（23 個）之後，敘述 98.1%、分支 95.9%、函式與行 100%：
    - 掛載：沒有 root 時回傳什麼都不做的清理；缺少的按鈕不綁、其他按鈕照常；沒有場景容器時不啟動場景，清理時照樣 release。
    - 啟動場景：有 `requestIdleCallback` 時等瀏覽器閒置（最多 1.2 秒），清理時取消；沒有時用計時器，清理時清掉。
    - 場景載入：成功時回報 `pixi`；失敗時保留靜態畫面、說明文字換成「互動場景暫時無法載入…」、回報一次 `poster-fallback`，頁面沒有說明文字時也不出錯。清理後才成功或失敗時都不動頁面、不回報。
    - 清理：runtime 沒有 `release` 時改呼叫一次 `suspend`；只有 `mount` 的 runtime 也能清理。
    - 提醒：被暫停時時間已經用完（裝置睡眠，時鐘走了但計時器沒觸發），回來時立刻完成並回報一次；撤銷的提醒依自己的類型、頁面與減少動態的長度回報（舊版的 major 撤銷算 medium，750 ms）。
    - 遮罩：沒有 `requestAnimationFrame` 時等 32 ms 才算移開，期間又打開就重新等；沒有 `MutationObserver` 時不追蹤遮罩，提醒照常播放。
    - 成就照片：找不到相框時不改任何東西，回 false。
    - 獎勵文字：先用 `lines`，再用獎勵（有 label 用 label，沒有時用名稱），再用 message，最後是「世界狀態已同步」；`lines`／`rewards` 不是陣列時不用；message 會跳脫。
  - 39 個改動中 36 個讓測試失敗。剩下 3 個等價：
    - `revealTimer !== null` 時直接返回：計時器在跑時，能呼叫 `syncRevealClock()` 的變化（分頁、可視、遮罩）都會先暫停它，到不了這一行。
    - 暫停時剩下的時間的 `Math.max(0, …)`：之後以 `<= 0` 判斷，負數與 0 一樣。
    - 清理時的 `runtimeReleased`：清理一開頭已經以 `disposed` 擋掉第二次。
  - 沒有測到的分支多是防禦：`emitWindowViewed()` 的重複檢查（場景只會啟動一次）、`renderAchievementPhoto()` 一定有內容時的 `!next`。#345 review 指出也有幾個一般的輸入沒測到：
    - 不認得的頁面改用 Home、沒有任務名稱的展示照片、不認得的 momentum：TEST-043 已補。
    - 擺放的旋轉與縮放：目前沒有任何擺放有這兩個值，使用者的調整只改位置。
    - 可視範圍觀察器回報相同的值：和 :322 互相保護，見 TEST-043。
  - 記下：沒有 `currentPhase` 的 model 預設 `bare`，不在遙測的階段清單裡，所以 `orbit_window_viewed` 會被丟掉；正式的快照都有階段（`empty-work-corner` 起），測試改給 `basic-desk`。
  - 在 `Pacific/Kiritimati`、`America/Los_Angeles`、`Asia/Taipei` 與 3 個亂序種子下都通過，不留計時器。
  - 審查（#344）：Codex 沒有問題；獨立 review 沒有 P1／P2。P3 一起處理：
    - 刪除紀錄的型別檢查改用「是真值但型別不對」的值（物件、數字、`true`），只用 null 或空字串時拿掉 `typeof` 的改動也會通過；新紀錄的 `deletedAt` 也是。
    - `projectEngineEdges.test.js` 的獎勵 id 改成和 Source 不同（`reward:<sourceId>`），證明記下的是 Source（Session）不是獎勵 id。
    - `docs/personal-space-state-flow.md` 的 tombstone 說明改為實際的位置：`reconciler.js` 的 `reconcileRewardLedger()`，由 `rewardLedger.js` 的 `createRewardTombstone()`／`createSourceTombstone()` 建立。
    - TEST-041 的記錄改為：`reverseRewardsForSource()` 沒有地方使用，因為 reconciler 自己建立 tombstone。

- [x] **TEST-041** Session 刪除紀錄（`platform/sessionDeletionLog.js`）與 V2 專案進度（`personalSpace/v2/projectEngine.js`）其餘還沒有測試的路徑（2026-12-06）
  - 整個測試套件下，`sessionDeletionLog.js` 原本行 98.2%、分支 79.2%，之後行 100%、分支 99.0%；`projectEngine.js` 原本分支 67.4%，之後 95.7%（行原本就是 100%）。
  - `sessionDeletionLog.test.js` 由 5 個增加到 12 個：
    - 帳號與 session id 不可空白，前後空白去掉；帳號 id 在 key 裡編碼。
    - 新的紀錄只留可用的時間與復原目標（負數變 0、不是數字變 null、不是物件不留）。
    - 存著的值壞掉（不是 JSON、陣列、文字、數字、null）時當作空的。
    - 逐筆整理存著的紀錄：沒有 id 時用 key、id 去掉空白、不是物件或沒有 id 的丟掉、欄位型別不對的重設。
    - 不在紀錄裡的 session：三種更新都回 null，不寫入。沒有給時間時保留原本的。
    - 清掉最後一筆時移除整份紀錄；移除被拒絕時丟出例外，紀錄留著。
    - `filterDeletedSessions()`：Set 或紀錄物件都可以；沒有給時只濾掉沒有 id 的 session；不是陣列時回空的。
  - 新的 `projectEngineEdges.test.js`（8 個）：
    - 一天只算一筆：最早建立的，再依 id。沒有 session 日期時每個 Source 算一次，排在有日期的前面。
    - 只算這個專案、還有效的進度（收回的、有 tombstone 的、別的專案、別種獎勵都不算）。
    - 進度只加數字，限制在 0～100；階段無條件捨去（65% 是第 2 階段）。
    - 四天而且滿 100% 才完成，由第四天完成（第五天不會改變）；三天各 50% 不算完成。完成的那一筆沒有建立時間時 `completedAt` 是 null。
    - 完成前沒有完成的觸發；完成後指向第四天與完成的獎勵。
  - 29 個改動全部讓測試失敗（一開始 3 個沒被抓到：階段的捨去、只有四天時的「第四天」、陣列形式的紀錄，都已補測試）。
  - 在 `Pacific/Kiritimati`、`America/Los_Angeles` 與亂序下都通過，不留計時器。
  - 記下：`rewardLedger.js` 的 `reverseRewardsForSource()` 沒有任何地方使用（reconciler 自己建立 tombstone），沒有為它寫測試；同一批沒有用到的 export 見 TEST-032 的紀錄。

- [x] **TEST-040** 個人空間 V2 的 controller（`personalSpace/v2/controller.js`）其餘還沒有測試的路徑（2026-12-05）
  - 整個測試套件下，`controller.js` 原本行 97.2%、分支 85.0%。新的 `personalSpaceV2ControllerEdges.test.js`（20 個）之後，行 100%、分支 92.6%：
    - 同步後的入口（`refreshCanonicalStateAndReconcilePersonalSpaceV2`）：
      - 沒有狀態物件或 storage 物件時先丟出自己的 TypeError。
      - V2 關閉、沒有帳號 id（空白、不是字串）時只更新狀態，不對帳。帳號 id 也可以是 `userId`、`user_id`。
      - 只傳有給的選項（沒給的不會變成 `undefined`）；不是權威的讀取不完成移轉。
      - 對帳丟出例外：交給 `onReconcileError`，預設是 `console.warn`，設成 null 也不丟出；狀態照樣更新。
    - 帳號 id 前後的空白去掉，沒有 id 時丟出例外。移轉的起始金幣只扣掉 epoch 之後、沒刪掉、XP 是正數的 session。
    - 提醒佇列：
      - 沒有可用 id 的丟掉，同一個 id 留第一個；先依 Source 的時間（沒有的排最前面），再依建立時間排序。播放不存在的 id 不存檔。
      - 舊格式的「收回」提醒（沒有 id 清單）：獎勵還收回著時留著，回來了就丟掉。
      - BUG-114：只顯示超過 100% 進度的舊提醒丟掉；還有金幣的只留金幣，沒有 id 清單的不補上。
      - 世界變化的「最重要的獎勵」：依類型，再來增加優先於收回，最後 id 小的。
    - 里程碑（AI-202B2）：
      - 存著的基準不是是／否、或階段不認得時，當作第一次執行重新讀佇列：放錯提醒的里程碑移回達成的那一天。
      - 同步時，世界已經沒有的解鎖與階段從留下的提醒上拿掉；專案再次完成時，「收回解鎖」也拿掉。
      - 比 `projectCompleted` 欄位更舊的提醒：由專案完成獎勵的 tier 判斷還沒播放的完成。
      - 播放只有解鎖的提醒，保留已看過的階段。
    - `deletedSourceIds` 不是陣列（文字、像陣列的物件）時不理。伺服器確認的刪除在存檔後清掉；清不掉時警告、下次再清，沒確認的留著。
    - 存著的帳本快照只算這套規則的獎勵：先看獎勵的 `metadata.rulesetId`、`rulesetId`，再看狀態的。缺少的陣列當作空的。
  - 31 個改動中 29 個讓測試失敗（其中 4 個是 #343 review 找到、原本沒被抓到的：佇列不排序、排序不看 Source 的時間、先比建立時間、負的 XP 不歸零；已補測試）。剩下 2 個等價：
    - 帳號 id 的 `trim()`：存檔與刪除紀錄的 key 都會再去掉一次。
    - BUG-114 裁掉進度後重算的世界變化：每個會顯示的提醒之後都由 `presentReveal()` 再算一次。
  - 沒有測到的分支多是防禦：`|| []`、帳本裡找不到的獎勵、沒有獎勵時的世界變化。
  - 在 `Pacific/Kiritimati`、`America/Los_Angeles` 兩個時區與 3 個亂序種子下都通過，不留計時器。
  - 審查（#343）：Codex 沒有問題。獨立 review 沒有 P1；P2：佇列的測試沒有真的檢查排序（去掉重複後只有被播放的那個不在位置上），已加上一個 Source 時間較早的提醒。P3 一起處理：負的 XP 換成足以改變等級的 −1000；不再測 Set（會把「靜靜丟掉」鎖成規格）；計時器檢查的說明改為「呼叫 `setTimeout` 的那一層」。
  - 順帶（#338 review 的 P3）：
    - 「約 11 分鐘」改為「約 10 分鐘」：沒有最近的「找不到」時，重試等 10 分鐘又 1 秒（CHANGELOG 1.42.34、BUG-156、`holdLongTimers` 的註解）。
    - `getTimeBand(12)` 之外加回 `getTimeBand(22)` → night：只用 12 時，拿掉小時路徑的改動在 UTC 會失敗，在洛杉磯、雪梨卻會通過；兩個一起，在任何時區 12 ms 與 22 ms 都是同一個小時，不會給出兩個時段。
    - TEST-039 的「等待與重試同時存在」：BUG-156 之前也不會發生（登記一個時都會刪掉另一個）。
    - 記下：留下計時器的檢查（`tests/support/pendingTimers.config.js`）以呼叫 `setTimeout` 的那一層（堆疊字串的第 3 行）判斷是誰設的計時器；`holdLongTimers()` 的測試裡那一層是測試自己的 `setTimeout` spy，所以看不到 app 經過 spy 設的計時器。review 以搜尋整個堆疊的版本重跑，TEST-039 沒有留下計時器。

- [x] **BUG-208** 任務的拖曳排序在下一次拉取後回到建立時間的順序（BUG-206 時從程式碼看到，2026-12-05；v1.42.36）
  - 問題：`home.js` 的拖曳只改這台裝置清單的順序（`reorderTasks()`），`tasks` 沒有順序的欄位；`loadFromRemote()` 以伺服器的列（依 `created_at`）整份取代本機的清單，所以登入的帳號每次開啟、連線恢復或手動同步後，順序都回到建立的先後。訪客不受影響。e2e（`bug208-task-order.test.js`）在 main 上確認：拖曳後重新開啟，順序變回建立的先後；另一台新增任務後也一樣。
  - 修正：`loadFromRemote()` 寫回任務時照這台裝置快取的順序（同一個帳號才用），快取沒有的（別台新增的）接在後面，依伺服器的順序（`inDeviceOrder()`）。快取在寫回前才讀，所以拉取期間拖曳的順序也保留。不改 schema。
  - 沒有處理的：(1) 順序不跨裝置（要加欄位，schema 需核准）；(2) 同一台裝置的兩個分頁：一個分頁拖曳後，另一個分頁還沒重新讀快取就儲存任務時，會照它記憶體裡的順序寫回快取（BUG-209 的合併沿用儲存的清單順序），拖曳的順序被蓋掉，內容不受影響。(3) 登出（`clearAll()` 清掉任務）、清除網站資料或重新安裝後再登入：這台裝置沒有順序可用，回到建立的先後（#341 review）。
  - 測試：e2e 2 個（main 上都失敗）；單元 4 個（`storage-mapping.test.js`，main 上 3 個失敗，「不用別的帳號的順序」原本就通過）。變異測試 7 種全部被抓到。

- [x] **TEST-203** 多裝置、多分頁的 e2e 在 CI 上偶爾逾時（#339 的 CI 發現，2026-12-05；只改測試）
  - 現象：#339 跑了三次 CI，其中兩次各有不同的測試失敗，重試後仍失敗：
    - `bug206` 離線的那一個：5 秒內等不到 service worker 接管；
    - `bug210` (a)：整個測試超過 45 秒，停在最後關閉 context；
    - `bug209` (b)：開啟分頁後 5 秒內等不到拉取之後的 Pro 檢查。
  - 同一份程式碼的另一次 CI 全部通過。`bug206` 離線那一個在 #338（不含 #339 的改動）的 CI 上也要重試才通過。本機都通過。
  - 原因（推斷，CI 的截圖這個環境下載不到）：
    - 這些測試同時開兩三個 app 頁面，每頁以軟體繪製個人空間的場景，CI 又以兩個 worker 同時跑。
    - 本機在安靜的機器上，BUG-210 的三個測試要 12～14 秒。完成一次任務約 2.8 秒，多半是 app 的動畫（佐證照片的視窗 700 ms 後才打開）。
    - CI 慢兩三倍時，開啟時的 5 秒、`test.slow()` 的 45 秒都不夠。
  - 修正（只改測試，斷言不變；等待的上限不是這些測試要檢查的）：
    - `support/taskDevices.js` 開啟與重新開啟（含 `restartHeld()`）時，等 app、拉取後的 Pro 檢查與同步橫幅，上限改為 20 秒（`SLOW`）。`bug206` 等 service worker 接管也一樣。
    - 用它的四個檔案，每個測試的上限是 30 秒，`test.slow()` 之後 90 秒（`DEVICE_TEST_TIMEOUT`）。
    - 測試裡自己寫的重新開啟（`bug209`、`bug210` 的 (a) 擋住 Pro 檢查的那段，改用 `restartHoldingProCheck()`）、重新開啟後等拉取的 poll，與 `bug206` 等「✓ 已更新」的 10 秒，也改為 `SLOW`（獨立 review 的 P2：1 核心、CPU 降速 3 倍下，`restart()` 的 Pro 檢查要 5.9 秒，這些等的是同一件事）。
  - 試過、沒有採用的：讓這些頁面「減少動態效果」（場景只畫一次，不跑繪圖迴圈）。
    - 只開一個分頁時快一點。
    - 同一台裝置開兩個分頁時，對前一個分頁的操作反而慢三倍：完成兩次任務從 5.8 秒變成 16.7 秒，Playwright 每次點擊等元素穩定要 1～2 秒。
  - 驗證：本機這四個檔案 12 個（2 個 worker）通過，上限確實是 90 秒；完整 e2e 166 個通過、1 個略過（`infra115-pdf`，原本就有條件略過）。
  - 獨立 review（8ca7cd0）：沒有 P1。確認 Playwright 1.65.1 的 `describe.configure({ timeout })` 加 `test.slow()` 是 90 秒；在 1 核心、CPU 降速 3 倍下重現了 `bug209` (b) 的失敗，頁面主執行緒被占滿、RPC 最後仍會到，不是卡死；`bug210` (a) 在 CI 上的失敗也是一路慢，最後一行關閉 context 時用完 45 秒。上限只加在等開啟完成的地方，檢查結果的斷言都沒有動，所以不會掩蓋回歸，真的卡住時仍會失敗（最多 2 × 90 秒，比原本多 2 × 45 秒）。P2（測試裡自己寫的開啟等待仍是 5 秒）已修正；P3：(1) 這裡的測試數 13 → 12，已更正；(2) `bug206` 等「✓ 已更新」的 10 秒 → `SLOW`，已修正；(3) 把關閉 context 移到 `afterEach`，讓它有自己的時間，沒有做：90 秒已經是 CI 上那次的兩倍，要改的是十幾個測試的結構；(4) 完成任務、撤銷後的 poll 仍是 5 秒，沒有改：降速下也不慢，時間花在點擊（點擊沒有 expect 的上限）。
  - 第二次審查（de1fd4f）：Codex 沒有問題。獨立 review 沒有 P1、P2，確認 `restartHoldingProCheck()` 與原本手寫的檢查相同；P3：(1) 另外兩處等 app 讀取快取的檢查（`bug206`、`bug209` (a) 的 X 不再列出）→ `SLOW`；(2) 同步橫幅常常本來就隱藏（經過登入的開機成功時不顯示，BUG-142），所以等它隱藏不代表 app 已讀取快取 → helper 的註解與 README 註明；(3)「最多多花 2 × 90 秒」→ 最多 2 × 90 秒，比原本多 2 × 45 秒；(4) 兩個分頁原本的時間與 PR 的表一致（5.8 秒）。四項都在 BUG-208 的 PR 一起改（#340 已合併）。

- [x] **BUG-211** 拉取進行中撤銷或完成紀錄：拉取以開始時讀到的快取、待同步清單與刪除紀錄合併，在多次 await 之後才寫回，所以會放回撤銷的紀錄（還沒上傳的會被送上伺服器）、拿掉新完成的紀錄（BUG-210 的 e2e 在完整跑時偶發失敗而發現，#337 review 以 probe 確認，2026-12-05；main 上原本就有）
  - 問題：`loadFromRemote()` 在開始時讀這台裝置的紀錄，伺服器回應之後才寫回快取與待同步清單、補傳等著的紀錄。以 e2e 在 main 上重現四種情況（`net.holdSessionReads` 讓拉取停在查詢之後）：
    - (a) 拉取進行中撤銷（已上傳）：寫回快取，刪除確認、刪除紀錄清掉後回到畫面與這台裝置的計算（XP 已扣回），直到下一次拉取。
    - (b) 拉取進行中撤銷（還沒上傳，例如離線完成後開機或連線恢復的拉取）：撤銷對伺服器上還不存在的列刪除，回應為已確認；之後補傳照開始時的清單把它 insert 回去。補傳不看刪除紀錄，所以刪除紀錄留著（`remoteConfirmedAt`，世界還沒結算）時也一樣：它永遠留在伺服器上，帳號的其他裝置看得到，這台裝置則隱藏（刪除紀錄只決定這台裝置是否再顯示；#337 re-review 的更正）。
    - (c) 拉取進行中完成、上傳失敗：拉取寫回時把它從快取與待同步清單拿掉，頁面重新讀取後永遠遺失。
    - (d) 拉取進行中完成、上傳成功：從這台裝置消失，直到下一次拉取。
  - 完成（v1.42.35，`storage.js`）：寫回前（最後一次確認帳號之後，沒有再 await）重新讀這台裝置現在的快取、待同步清單與刪除紀錄，和拉取開始時、送出查詢前的兩份記錄比對（`sessionsChangedDuringPull()`）：
    - **期間撤銷的**（開始時或送出查詢前在快取或待同步清單、現在都不在，或在刪除紀錄裡）：不寫回、不補傳，伺服器回應裡有也一樣。只重新讀刪除紀錄不夠：刪除確認、刪除紀錄清掉可能在寫回之前。送出查詢前的那份是為了查詢之前（推送等著的能量、個人資料時）完成、上傳、被查詢看到、再撤銷的紀錄。
    - **期間上傳的**（離開待同步清單、仍在快取：它的 insert 已確認）：不再補傳（原本重送會撞主鍵、失敗後又排入待同步，直到下一次拉取），寫回時拿掉待同步的標記。
    - **期間新增的**（待同步清單裡、開始時不在清單裡；或快取在開始時與現在都是這個帳號的，快取裡、開始時沒有；兩者都不在伺服器回應裡）：寫回時保留；在待同步清單的照樣留著，由它的儲存上傳，失敗的由下一次拉取補傳。
    - **快取只比對同一個帳號的**：拉取開始時或現在不是這個帳號的快取不比對，只比對待同步清單；開始時不是的，快取裡的也不算新增（別的帳號、訪客的不會被當成這個帳號的）。現在是這個帳號的快取（例如另一個分頁的拉取剛寫好），用來判斷「仍在」與「已上傳」。
    - 待同步清單在寫回時一起寫，內容是要補傳的加上期間新增的。原本在查詢之後就以要補傳的取代整份；改為那時只**加入**要補傳、清單裡沒有的（v1.21 切換還沒完成的裝置上的），拉取在寫回前停下（帳號變了）時它們仍留在清單裡，登出清掉快取後也不會遺失。期間撤銷的不加入：快取仍是這個帳號的時看快取，另一個分頁登出、快取已清掉時看刪除紀錄。清單寫不進去（空間滿）時不算已加入，照樣由這次拉取補傳。
    - **同步結果等期間新增的上傳**：`saveSessions()` 記下進行中的上傳；拉取的 `backfilled` 也等期間新增、還在上傳的，app 讀待同步數量時才不會把它們算成沒送出（否則會顯示「同步暫停 · N 筆待同步」，連線正常時直到下一次同步才消失）。
  - 一起處理 #337 re-review 的兩個 P3：`saveSessions()` 濾掉刪除紀錄改用自己的鍵（原本 `deleted[id]` 會查到 prototype，id 是 UUID 所以不會發生）；補「快取裡等著上傳、但在刪除紀錄裡的不再排入」的測試（只濾共用清單的改動原本沒被抓到）。
  - 與 BUG-210 的關係：BUG-210 的合併假設「記住的有、快取沒有」是別處撤銷的、「快取有、沒記住」是別處新增的；拉取寫回的舊資料打破這兩個假設。拉取不再寫回舊資料後，兩者一致。
  - 沒有處理的（除了註明的，都只到下一次拉取為止）：
    - 拉取開始時與送出查詢前，這台裝置的快取與待同步清單都沒有、伺服器回應裡有的紀錄，在寫回前（包括取得頭像、重試刪除的時間）撤銷並確認刪除：仍會寫回。要另一個分頁在這段時間把它寫進快取，或在送出查詢、伺服器讀取之間的一瞬間完成並上傳。再撤銷一次會再扣一次 XP，扣過兩次的 XP 會上傳到伺服器（不只到下一次拉取）。
    - 另一個分頁的拉取寫進快取、之後在另一台裝置刪掉的紀錄，被當成期間新增的保留。
    - 空間滿、快取寫不進去的紀錄，在拉取期間上傳成功：看起來像撤銷，從這台裝置拿掉（拉取自己的寫入通常也會失敗）。
    - 快取在拉取開始時不是這個帳號的（兩個分頁同時登入），另一個分頁在期間完成並上傳、或拉取到較新的紀錄寫進快取，而這次的回應沒有它：從這台裝置拿掉（main 上也一樣，#339 第二次 review）。
    - 第三、四項：伺服器上有的紀錄在拉取寫回後不在快取，`app.js` 接著同步佐證照片時，它排著的照片上傳被移出佇列（`proofSync.js` 視為已刪除的紀錄），下一次拉取不會補回。
    - 另一個分頁在查詢期間登出（清掉快取），而 v1.21 切換還沒完成的紀錄在這之前撤銷、刪除已確認、刪除紀錄已清掉：仍加入待同步清單，帳號回來時再上傳（main 上也一樣）。
  - 測試：
    - e2e（`tests/e2e/bug211-pull-in-flight.test.js`，(a)～(d)，在 main 上都失敗）。`support/fakeSupabase.js` 新增 `net.holdSessionReads`；`support/taskDevices.js` 新增 `restartHeld()`（重新載入、讓拉取停在查詢之後，`release(banner)` 放行並等拉取、Pro 檢查與同步橫幅）與讀刪除紀錄。(c) 放行後同步橫幅顯示錯誤（還有一筆沒上傳），main 上則收起（那一筆被拉取丟掉了）。
    - 整合（`tests/integration/storage.test.js` 新增 10 個，7 個在 main 上失敗）：拉取進行中撤銷（已上傳、還沒上傳、另一個分頁撤銷而刪除紀錄還在）、完成（上傳失敗、成功、拉取寫回之後才確認）、期間上傳的不重送也不再標記。在 main 上也會通過的 3 個防止這次的合併出錯：另一個分頁寫回的撤銷紀錄不保留也不排入、在查詢之前就到伺服器的不列為等著、別的帳號的紀錄不被當成這個帳號的。BUG-210 那組另加 1 個（P3，main 上也通過）。
    - 整合（`tests/integration/bug211-pull-races.test.js`，#339 review 之後，16 個，12 個在 main 上失敗、第一次 review 前的版本上 7 個、第二次 review 前 3 個）：一個能在查詢時讀取、能延後回應與能量推送的小型紀錄表。查詢之前（推送能量時）完成又撤銷、完成而上傳失敗、開始時等著的被撤銷；快取在開始時不是這個帳號的（兩個分頁同時登入）時，另一個分頁上傳了或撤銷了等著的、另一個分頁的快取不算新增；空間滿時完成、期間被標記為等著的照樣等著、同步結果等期間新增的上傳；拉取在寫回前停下時只有快取標記的仍在清單裡（另一個分頁登出、清掉快取時也一樣，但不含期間撤銷的）、拉取自己排入的被另一個分頁上傳後不再送、清單寫不進去時照樣補傳；查詢之前完成、查詢之後才確認上傳的保留且不重送。
    - 改動驗證：`storage.js` 這段試了 18 個改動，18 個都讓測試失敗（「新增的不排除刪除紀錄裡的」與「新增的不排除伺服器回應裡的」起初沒被抓到，補了兩個測試）；review 之後改為 30 個，29 個讓測試失敗；第二次 review 之後共 35 個，34 個讓測試失敗。剩下的「上傳結束後不從記錄中拿掉」只多佔記憶體（已結束的上傳，等它立即完成）。
  - 審查（#339）：Codex 沒有問題（75250db、ce81b30）。獨立 review 沒有 P1；P2：快取在拉取開始時不是這個帳號的（兩個分頁同時登入），另一個分頁的拉取在期間上傳了等著的紀錄：只比對待同步清單，當成撤銷，從這台裝置拿掉直到下一次拉取（main 保留），佐證照片的上傳也可能因此被丟掉 → 現在是這個帳號的快取就用來判斷「仍在」，開始時不是的不用來判斷新增。P3：(1) 「不變」寫得太窄：單一分頁、查詢之前完成並上傳、回應前撤銷也會寫回 → 加上送出查詢前的記錄；(2) 待同步清單延後寫入後，拉取在寫回前停下、登出清掉快取時，只有快取標記的等著的紀錄遺失 → 查詢後先加入它們；(3) 另一個分頁寫進快取、之後在別處刪掉的紀錄被當成新增 → 記在「沒有處理的」；(4) 期間新增、還在上傳的被同步結果算成沒送出 → 同步結果等它們；(5) 測試缺口（查詢之前、只在待同步清單的）→ 新的測試檔；(6) e2e README 的順序。
  - 第二次審查（516920b）：Codex 沒有問題。獨立 review 沒有 P1；P2：查詢之後加入待同步清單時，寫入失敗（空間滿）也回報已加入 → 被當成「期間上傳的」，拿掉標記、不補傳；切換的標記寫好後，下一次拉取就丟掉它（v1.21 切換還沒完成、空間滿、連線正常時；main 會補傳）→ 只回報清單裡真的有的。P3：(1) 另一個分頁在查詢期間登出（清掉快取）時什麼都不加入（main 會）→ 快取不是這個帳號的時，從開始時的紀錄加入，以刪除紀錄排除撤銷的；(2) 註解與這裡說「待同步清單寫不進去時的」也會加入，不對：快取裡的紀錄合併時會拿掉待同步標記，只有 v1.21 切換的會加入（原本就有的問題，另開 BUG-212）；(3)「沒有處理的」漏了兩個分頁同時登入、期間新增的情況，「伺服器正確」寫得太滿（佐證照片的上傳、扣兩次的 XP），第一項的時間窗是到寫回前 → 已更正；(4) `backfilled` 也等儲存的上傳：卡住的上傳會讓「同步中…」等著，與拉取自己的補傳是同一條路，不改；(5) 測試缺口：查詢之前完成、查詢之後才確認上傳的 → 補測試。
  - CI 的 e2e 在 516920b 上有兩個失敗（BUG-206 離線的那一個等不到 service worker 接管；BUG-210 (a) 關閉 browser context 時逾時），重試後仍失敗；本機以 `CI=1`、2 個 worker 各跑 3 次都通過，失敗的地方也與這次的改動無關，以下一個 commit 的 CI 確認。
  - 第三次審查（2f8f72b）：Codex 沒有問題。獨立 review 沒有 P1、P2；兩個 P3 都是這裡的文字（review 前版本的失敗數、「第三、四項」的指稱），已更正。

- [x] **TEST-039** 雲端佐證照片（`platform/proofCloud.js`）其餘還沒有測試的路徑（2026-12-05）
  - 編號：TEST-038 已由 `gallant-wozniak` 用掉（#333 review 的 P3，#334），本項改用 TEST-039；`zen-edison` 之後從 TEST-040、BUG-157 起取。
  - `proofCloud.js` 原本行 95.7%、分支 84.6%。`proofCloud.test.js` 由 59 個增加到 100 個，行 100%、分支 95.6%：
    - 下載：
      - 算是「找不到」的：`NoSuchKey`、`not_found` 代碼、只有 404 的 status、數字的 statusCode、只有 error 文字的 "Not Found"。不算的：什麼都讀不到的錯誤、沒有說明的 400。
      - Storage 回空的答覆。下載以意料外的方式出錯時讓出位子，後面的照片照樣下載。
      - 沒有標類型的照片當作 JPEG。瀏覽器做不出 `blob:` 網址時回 null，不丟例外。
      - SDK 已沒有登入、這台裝置還記著帳號時不下載。切到背景不會忘掉「找不到」。
    - 快取：
      - 讀快取時帳號登出了：不顯示也不下載。
      - 讀快取的請求失敗、寫入時請求失敗、交易被中止：都不會卡住，照樣顯示，什麼都沒存。
      - 連線無聲無息斷掉後馬上登出：換一個新連線再刪一次。
      - 沒有帳號 id 的登出什麼都不清，也不打開快取。
    - 列表：
      - 沒有 IntersectionObserver 時每列馬上載入，找不到的之後直接再找。
      - 不在畫面裡的項目、不是監看中的列不理。照片標記不在 `.log-item` 裡時監看上一層。
      - 下載中列離開畫面或列表重畫時，不通知舊的。
      - 列表離開畫面或帳號登出後放掉觀察者、不再重找；回來後也不會，下一次畫列表才重新監看。離開畫面的列不再重找。
    - 成就照片：
      - 轉成 data URL 失敗（讀取失敗、無法開始、給的不是文字、不是圖片）時先不顯示，下次同步從記憶體再轉、不再下載；同步時再轉一次還是失敗，頁面下次重畫時再轉。
      - 紀錄清單不是陣列、項目沒有 id 時照常判斷。
      - 下載中帳號登出（沒經過登出流程）：不通知，也不排下一次。頁面的更新丟出例外：不留下未處理的錯誤。
      - 「找不到」到期時再試，還沒到期時繼續等。帳號登出後、登出時，都取消那個帳號的下一次嘗試。
    - 清掉一個帳號時（切換帳號），另一個帳號的「找不到」、下一次嘗試與正在等的頁面都留著。
  - 43 個改動中 40 個讓測試失敗。剩下 3 個等價：
    - 下載的答覆是空的（`result ?? {}`）：拿掉後的例外由 `withSlot()` 接住，結果相同。
    - `FileReader` 的結果不是文字：後面的 data URL 檢查同樣擋下。
    - 交易的 `onerror`：之後一定接著 `onabort`。
  - 沒有測到的分支都是防禦：沒有 `document` 的環境、資料庫的版本升級、舊版沒有類型或大小的快取（這個模組一直都寫入兩者）、照片標記沒有上一層、等待與重試同時存在（兩者一向互斥：登記一個時都會刪掉另一個，BUG-156 之前也是）。
  - 寫測試時找到 BUG-156（見下）。
  - 順帶（#331 review 的 P3）：
    - 最近的世界變化加上一筆時間較舊、id 最大的獎勵。真的 id 是 `reward:<ruleset>:<source>:…`，不依時間排序；之前只比 id 也會通過。
    - `getTimeBand(22)` 改成 `getTimeBand(12)`：22 毫秒在 UTC 也是午夜的 night，數字當時間戳也會通過。
    - 對應的 2 個改動都會讓測試失敗。

- [x] **BUG-156** 登出後馬上以同一個帳號登入，登出前的成就照片下載晚一步完成時，新頁面收不到照片的通知（TEST-039 寫測試時找到，2026-12-05，main 上原本就有）
  - `awaitAchievementPhoto()` 在下載結束時取出等待中的頁面（`achievementWaiters`）並刪掉。
    - 登出（`clearCloudProofs()`）會清掉等待，但登出前的那次下載還在跑。同一個帳號再登入、頁面重畫時，開始新的下載並登記新的等待。
    - 舊的下載先結束時（它的結果因為登出而不算），會把新頁面的等待拿走，改排成稍後再試。新的下載結束時已找不到等待，頁面不更新。
    - 成就相框停在「無法顯示」，直到下一次同步、回到 App，或約 10 分鐘後的重試。
  - 完成（v1.42.34）：記下開始時的 generation（登出時加一）；登出前開始的下載結束時，什麼都不動。不涉及 auth 或 schema。
  - 測試：登出前的下載先到、新的後到，新頁面收到通知（在 main 上失敗）。拿掉這個檢查會讓測試失敗。

- [x] **BUG-210** 記憶體中的紀錄（sessions）比這台裝置的快取舊時，完成任務會把別處撤銷的紀錄重新 insert 回伺服器；同一個帳號開兩個分頁時，另一個分頁還沒上傳成功的紀錄會永遠遺失（BUG-209 時從程式碼看到，#336 review 以 probe 確認，2026-12-05；main 上原本就有）
  - 問題：`saveSessions()` 以快取判斷哪些是新的（記憶體有、快取沒有），新的以 `insert` 上傳，再以記憶體的整份寫回快取，並以這個頁面待同步的紀錄取代共用的待同步清單。記憶體比快取舊時（拉取剛寫完快取、app 還沒讀；同一台裝置的另一個分頁存過或拉取過），以 e2e 在 main 上重現三種情況：
    - (a) 另一台撤銷的紀錄：拉取已從快取拿掉，這個頁面完成任務時它看起來是新的，被重新 insert（伺服器收到 2 筆）。
    - (b) 另一個分頁還沒上傳成功的紀錄：從快取與待同步清單都消失，之後永遠不會送出。
    - (c) 另一個分頁撤銷的紀錄：同 (a)，被重新 insert。
  - 完成（v1.42.33，`storage.js`；`controller.js` 一行）：與 BUG-209 相同的作法。
    - **記住這個頁面的紀錄**：只有 app 把紀錄載入記憶體的那次讀取（`getSessions({ forPage: true })`，`controller.js`）與這個頁面成功寫入快取的儲存才記住；匯出、佐證照片的同步等其他讀取不改變它（否則一讀就變成最新的快取，修正無效）。還沒讀過這個帳號的資料時（例如剛換帳號）與快取比對，與之前相同。
    - **新增與移除**：這個頁面有、記住的沒有的，是這裡新增的（標記待同步、`insert`）；記住的有、這個頁面沒有的，是這裡撤銷的。
    - **寫回快取時合併**：這個頁面的清單順序；這裡沒動的紀錄用快取的版本（同步狀態可能已經變了），快取已經沒有的不放回去（別處撤銷，或伺服器已經沒有）；快取有、這個頁面從沒有過的（別處新增，可能還沒上傳）接在後面；這裡撤銷的拿掉。紀錄存下後不會再改，所以不需要像任務那樣比對內容。
    - **待同步清單**：與共用的清單合併（另一個分頁的照樣留著，包括它快取寫不進去、只在待同步清單的），拿掉這裡撤銷的，以及這個帳號在這台裝置撤銷的（刪除紀錄裡的）。
    - **快取寫不進去時**：不更新記住的紀錄，下一次儲存仍把那一筆當成新的（再寫一次、再送一次）。
  - 不變：撤銷仍以刪除紀錄（tombstone）送出直到確認；這個畫面在重新載入或下一次同步前仍顯示舊的紀錄。
  - 已知限制：兩個分頁跑不同版本時（更新後還沒重新整理的舊分頁），舊版本的儲存仍會把另一個分頁還沒上傳的紀錄從快取與待同步清單拿掉；新版本把它當成別處撤銷的，不再送出（main 則因為快取沒有而重送）。不以記憶體中的 `_syncPending` 補救：那可能是舊的，會讓 (c) 撤銷的紀錄回來。只在更新後、舊分頁重新整理前。
  - 測試：
    - e2e（`tests/e2e/bug210-stale-session-list.test.js`，(a)(b)(c)，在 main 上都失敗）：(a) 以 `net.holdRpc` 讓拉取後的 Pro 檢查等著，先確認畫面仍列著撤銷的紀錄；(b) 第二個分頁以 `net.failSessionWrites` 讓上傳失敗，第一個分頁完成任務後，快取與待同步清單仍有它，下一次拉取送出；(c) 第二個分頁撤銷。`support/taskDevices.js` 新增完成任務（從首頁，並跳過佐證照片的面板）、撤銷紀錄、讀伺服器／快取／待同步清單的紀錄。
    - 整合（`tests/integration/storage.test.js` 新增 10 個，8 個在 main 上失敗；review 之後 11 個）：別處撤銷的不再 insert 也不寫回、另一個分頁還沒上傳的留在快取與待同步清單、只在待同步清單的照樣等著、這裡撤銷的從快取與待同步清單拿掉而另一個分頁的留著、沒動的紀錄沿用快取的同步狀態（已確認的不再排入）、其他讀取不改變比對的對象、存下的就是下一次比對的對象、訪客同樣合併且不送出；在 main 上也會通過的 2 個確認行為不變：沒讀過這個帳號時與快取比對、快取寫不進去時下一次仍當成新的。
    - `personalSpaceV2Controller.test.js`：載入記憶體時傳 `{ forPage: true }`。
    - 各測試檔的全域 `beforeEach` 先讓頁面讀一次空的紀錄，記住的不會帶到下一個測試；`storageOwnerGuard.test.js` 的「訪客儲存」照實模擬登出（`clearAll()` 也清掉紀錄），否則留在快取、沒有帳號的 B 的紀錄會被當成另一個訪客分頁的而保留。
    - 審查（#337）：Codex 沒有問題（f6d42ce、8f9c0f6）。獨立 review 沒有 P1/P2；P3：(1) 「儲存後記住合併後的快取、不是這個頁面的清單」的改動沒被抓到（同一個頁面第二次儲存會把另一個分頁的拿掉）→ 「另一個分頁還沒上傳的」測試加上第二次儲存；(2) 與 main 相比的窄回歸：快取寫不進去、待同步清單寫進去、上傳也失敗的紀錄，在同一頁撤銷後留在待同步清單（這個頁面沒記住它，不算這裡撤銷的），刪除確認、刪除紀錄清掉後，下一次拉取會補傳 → 待同步清單也濾掉刪除紀錄裡的，補測試（main 通過、修正前失敗）；(3) BUG-211 的描述不正確（還沒上傳的撤銷紀錄會被送上伺服器、修法要重新讀快取，以及拉取進行中完成的紀錄會遺失）→ 已改寫；(4) 訪客測試照實模擬（本機的 id、沒有登入的 session）。改動驗證改為 19 個，都讓測試失敗。
    - e2e 的 (c) 在完整跑時偶發失敗一次：第二個分頁重新載入後，只等畫面出現那筆紀錄就撤銷，它開機的拉取還在進行，把撤銷的紀錄寫回快取（伺服器正確）。改為重新載入後等拉取與 Pro 檢查完成（`support/taskDevices.js` 的 `restart()`，(a) 也用），4 個 worker 重複 4 次都通過，在 main 上仍都失敗。拉取寫回撤銷的紀錄是 main 上原本就有的，另記為 BUG-211。
    - 改動驗證：storage.js 的處理試了 16 個改動，16 個都讓測試失敗（「待同步清單直接取代」起初沒被抓到，補了「只在待同步清單」的測試；review 之後為 19 個）；`controller.js` 不傳 `forPage` 時 controller 的測試失敗。

- [x] **BUG-209** 記憶體中的任務清單比這台裝置的快取舊時，儲存會送回另一台刪掉的、改回另一台改過的，並刪掉另一台新增的任務（#335 獨立 review 的 P2，2026-12-05；main 上原本就有）
  - 問題：`saveTasks()` 以呼叫者記憶體中的清單與快取比對（BUG-206 起只送差異），並以那份清單整份寫回快取。記憶體比快取舊時，另一台刪掉的看起來是新的、另一台改過的看起來是這裡改的，另一台新增的（在快取、不在記憶體）被當成這裡刪掉的，在伺服器上刪除。兩種情況，都以 e2e 在 main 上重現（結果相同：刪掉的回來、改過的被改回去、新增的被刪掉）：
    - (a) 每次拉取之後：開機（快取的使用者）與連線恢復時，`loadFromRemote()` 寫完快取後，app 先等 Pro 檢查（`my_pro_status` RPC），之後才 `loadStateFromStorage()`；這段時間內的儲存。
    - (b) 同一台裝置、同一個帳號開兩個分頁：另一個分頁拉取過，這個分頁沒有重新載入。
  - 修正（v1.42.32，`pwa/js/storage.js`）：
    - 記住這個頁面上次讀到（`getTasks()`，app 載入記憶體只經過這裡）或存下的清單與它屬於哪個帳號；儲存時與它比對，而不是與快取比對，所以只送這個頁面新增、修改或刪除的。還沒讀過這個帳號的（例如剛換帳號）才與快取比對，與之前相同。
    - 寫回快取時合併：這個頁面改過或新增的用它的內容（依它的順序）；沒改的用快取的內容（拉取或另一個分頁可能改過），快取已經沒有的不放回去（別處刪掉的）；快取有而這個頁面從沒有過的接在後面（別處新增的）；這個頁面刪掉的拿掉。只存在這台裝置的欄位（上傳的圖示）也算改過。
    - 待同步的快照與 BUG-206 記在記憶體裡的改動，都以合併後的清單取最新的內容；另一個分頁還在等的改動照樣帶著。
    - 快取寫不進去（儲存空間滿）時不更新記住的清單：這次的改動下一次儲存仍算改動、再送一次，不會被快取裡的舊內容蓋掉。
  - 沒有改的：這個畫面在重新載入之前仍顯示舊的清單（另一個分頁的改動要重新整理或下一次同步後才看到），在這裡改了另一台已刪掉的任務，那個任務會回來（以最後送出的為準，與兩台裝置相同）。
  - 測試：
    - e2e `bug209-stale-task-list.test.js`（(a)、(b) 在 main 上都失敗；(c) 見下面的審查）：(a) 用假伺服器新的 `net.holdRpc` 讓拉取之後的 Pro 檢查等著，在這段時間改名；(b) 同一個 browser context 開兩個分頁。兩台裝置與分頁的共用函式移到 `support/taskDevices.js`（`bug206` 改用它）。
    - 整合（`tests/integration/storage.test.js` 新增 12 個）：拉取之後只送這裡改的、快取保留帶進來的；同一頁面的下一次儲存只送它的下一個改動；這裡刪的會刪、別處新增的不會；別處刪掉而這裡改的會送；拖曳保留順序與帶進來的、什麼都不送；只存在這台裝置的改動會存、不送；另一個分頁還在等的照樣帶著；重新讀取後以讀到的比對；別的帳號讀到的不拿來比對；空間滿時，另一個分頁的版本才是再送的；快取也寫不進去時下一次儲存再送、有空間時存進去；原樣存檔的重建物件不會把舊內容放回去。9 個在 main 上失敗；另外 3 個（重新讀取後、別的帳號、快取也寫不進去）在 main 上本來就是那樣，確認修正沒有改變它們。全域的 `beforeEach` 先讓頁面讀一次空的快取（記住的清單在測試之間不保留）。
    - 改動驗證：BUG-209 的處理試了 17 個改動，17 個都讓測試失敗；BUG-206 那組重跑（12 個）也都失敗。拿掉的 `.filter(Boolean)` 已多餘（記住的清單只有有 id 的任務）。#335 第三輪 review 的 P3 一併補上：拖曳的測試確認沒有送出刪除。
  - 審查（#336）：Codex 沒有問題。獨立 review 沒有 P1；P2：(1) 同一個新帳號開兩個分頁、兩邊都完成初始設定時，預設任務變成兩份（合併保留這個頁面沒看過的；main 上第二次設定會刪掉第一份）→ 設定在建立預設任務前，若儲存的仍是這個帳號，先重新讀取快取，已有任務就沿用（訪客不讀，快取可能是別的帳號的），e2e (c) 在沒有這個修正時失敗；(2) BUG-210 的說法低估了兩個分頁時的遺失 → 已改寫。P3：合併判斷「這裡改過」原本比對整個物件，設定頁重建物件（鍵的順序、預設任務的固定欄位）後原樣存檔會把舊內容寫進快取 → 改為比對寫到伺服器的欄位與只在這台裝置的圖示，補測試；兩段過時的註解；「另一個分頁還在等的」測試原本分不出版本 → 改了資料。改動驗證：BUG-209 那組改為 17 個，都讓測試失敗。
  - 查到、沒有在這裡改的：紀錄有同樣的時間窗（BUG-210，已在 #337 修正）；個人資料是整列上傳（Backlog 的 BUG-207）。空間滿、快取寫不進去時，這個頁面較舊、還沒確認的改動之後會蓋過另一個分頁較新的改動（main 上相同，#336 review）。

- [x] **BUG-206** 同一個帳號用兩台裝置：一台儲存任務時把整份清單送上去，另一台刪掉的任務會回來、改過的任務被改回去（2026-12-05，`gallant-wozniak` 列出的完善項目；同步，不涉及 auth／schema）
  - 問題：`saveTasks()` 每次都 upsert 這台裝置的整份清單，待同步的快照也是整份。app 只在開啟、連線恢復與手動同步時拉取（回到前景不拉），所以一台開著沒重新整理、或離線的裝置，清單是它上次拉取時的樣子：只要它改了或新增任何一個任務（拖曳排序也會儲存），另一台已經刪掉的任務就以舊的內容回到伺服器，另一台改過的其他任務也被改回舊的。以 e2e 在 main 上重現（兩台裝置、同一個假伺服器，開著與離線兩種都會）。
  - 完成（v1.42.31，`storage.js`）：
    - 只送出這次新增或改變的任務：寫入的列（`toRow(TASK_FIELDS)`）與這台裝置快取中的不同、或快取沒有的。只改了沒有雲端欄位的東西（上傳的圖示）、或寫入時預設值相同的，不送。
    - 待同步的快照只記這些任務（最新的內容），之前還沒確認的會一起帶著、每次儲存再送一次，直到伺服器確認；之後才刪掉的任務不再送，改送刪除。1.42.31 之前留下的整份清單快照也這樣帶著（各任務的最新內容、去掉之後刪掉的）：確認之前每次儲存都送整份，確認之後只送改變的。
    - 什麼都沒有改變、也沒有等著送的（例如只拖曳排序）：不送、也不留待同步的快照（原本會短暫顯示一筆待同步，沒有 session 時一直留著）。
    - 快照存不進去（儲存空間滿）時：這次的改動，連同之前存不進去、伺服器還沒確認的，記在這個頁面的記憶體裡（`_unstoredTaskChanges`），之後每次儲存（包括只拖曳排序）與每次拉取之前都再送一次（拉取前送不出去就中止這次拉取，與快照相同），直到伺服器確認了那個版本，或有空間時一起存進快照。原因：快取已經是改過的樣子，只比對快取的話，上傳失敗的改動下一次儲存就看不到了（#335 review 的 P3、Codex 的 P2；f758127 曾改為送整份清單，但只在空間一直滿、而且下一次儲存有改東西時才有效，也讓 BUG-206 在這時回來）。記在記憶體裡的任務之後被刪掉時，改送它的刪除（快取可能從沒存進它：新增時快取也寫不進去，不然下一次拉取會把它送回來）；離線時「N 筆待同步」也算進這些改動。重新整理或關掉頁面就沒了，與快照出現之前相同；空間滿時沒確認的刪除也只送一次，與 main 相同。沒有 id 的任務（不會產生）不再送出刪除。
    - 沒有處理（main 上原本就有，#335 第三輪 review 的 P3）：空間滿時，之前存下的快照（包括 1.42.31 之前的整份）換不掉，下一次拉取會先送它的舊內容，把之後已確認的改動改回去；要等下一次有空間的儲存才換成最新的內容。可改為寫不進去時刪掉舊快照、把內容移到記憶體裡；很少發生，之後需要再列任務。
    - 傳入的不是清單時，什麼都不存、不送、不刪（原本會丟出錯誤；只改成「當成空清單」的話會把快取裡的每個任務都在伺服器上刪掉）。
  - 不變：同一個任務在兩台裝置都改時，以最後送出的為準（整列）；刪除照舊以 tombstone 送出、直到確認。
  - 測試：
    - e2e（`tests/e2e/bug206-task-sync-two-devices.test.js`，兩個 browser context 共用一個假伺服器；`support/fakeSupabase.js` 加上 `db` 選項）：裝置 1 刪掉 X、改了 Z，開著的裝置 2 改 Y，伺服器上 X 不會回來、Z 保留裝置 1 的改動，裝置 2 只送一次；重新開啟後兩台一致。裝置 2 離線時改 Y、新增任務，連線後送出這兩個，X 不回來、Z 不被改回。兩個在 main 上都失敗（X 回來、Z 被改回）。
    - 整合（`tests/integration/storage.test.js` 新增 12 個）：只送改變與新增的、刪除只送刪除、排序不送也不留快照、沒有雲端欄位或預設值相同的不送、沒確認的下次再送（最新內容）、改了又刪掉只送刪除、刪了又回來的會送、舊版的整份快照確認前每次都送之後只送改變的、別的帳號的快照不帶入、不是清單時什麼都不做、沒有 session 時不留快照；快照存不進去時（6 個）：只拖曳也再送一次直到確認（「待同步」也算它）、有空間時連同新的改動存進快照、舊版本的確認不會讓較新、失敗的版本被忘掉、還沒送出就刪掉的只送刪除、快取也寫不進去時新增後刪掉的只送刪除且下一次拉取不送回來、下一次拉取先送它。共 17 個，在 main 上都失敗（「不是清單」在 main 上丟出錯誤；空間滿的在 main 上失敗，是因為 main 每次都送整份清單）。
    - 改動驗證：16 個改動中 15 個讓測試失敗；留下的「帶入別的帳號的快照」與原本等價（`loadOwnerPendingSnapshot()` 已依帳號篩選）。空間滿的處理另外試了 12 個改動（不合併記憶體裡的改動、不記、儲存或拉取後不忘掉、拉取前不送、快照存進去後不清掉、只送這次的、送整份、確認任何版本都忘掉、送出沒有 id 的刪除、刪掉記憶體裡的任務不送刪除、「待同步」不算它），12 個都讓測試失敗。
    - 跟著改的既有測試：`bug128-s-since.test.js` 原本以「整份清單送出」確認沒改成 S 的任務是 `s_since: null`，改為確認只送出改變的那個、被拒的改動什麼都不送；`storage-mapping.test.js` 的「移除教學任務不刪除伺服器上的東西」改為確認連刪除都沒有呼叫、伺服器什麼都沒收到（把沒過濾的清單存進快取時會失敗）。
  - 這裡修的是「快取過時」：比對的是記憶體中的清單與這台裝置的快取。記憶體比快取還舊時（拉取剛寫完快取、還沒載入記憶體的那段時間；同一台裝置同一個帳號開兩個分頁）仍會發生，而且另一台新增的任務會被刪掉：BUG-209（main 上原本就有，#335 review 的 P2），v1.42.32 已修正。
  - 不再順帶修補的：只在快取裡、伺服器沒有的差異，原本會隨下一次儲存（整份清單）送上去，現在只在那個任務再被儲存時才送。例如 020 套用前記下、只留在這台裝置的 S 級日期（`withDeviceTaskFields()` 保留較晚的那天），套用後要等那個任務再被改過才會到雲端（#335 review 的 P3；BUG-128A 的「套用後各裝置一致」因此稍弱）。
  - 審查（#335）：Codex 沒有問題。獨立 review 沒有 P1；P2 是上面 main 上原本就有的 BUG-209；P3：儲存空間滿時的回退、不是清單時、教學任務的測試、舊快照的說法，都已處理（見上）。第二輪（f758127）：Codex P2——快照存不進去時重試的狀態會遺失；獨立 review 沒有 P1／P2，P3 是同一件事（空間恢復後的下一次儲存、或只拖曳時，那個改動就不再送）與 CHANGELOG 的說法 → 都已改（見上）。第三輪（7194ba7）：Codex 沒有問題；獨立 review 沒有 P1、沒有新的 P2，P3：快取與快照都寫不進去時新增、上傳失敗、再刪掉的任務會在下一次拉取回來、「待同步」沒算記憶體裡的改動、測試之間記憶體的狀態沒有清 → 已改；舊快照換不掉 → 記在上面，未處理。
  - 查到、沒有在這裡改的（見 Backlog 的 BUG-207；BUG-208、BUG-209 已修正）：個人資料（含 XP、連勝）也是整列上傳，有同樣的問題；拖曳排序只存在這台裝置，下一次拉取就變回建立時間的順序。

- [x] **TEST-038** #333 第三次 review 的兩個 P3（2026-12-05，只改測試與說明，不 bump）
  - e2e 的假伺服器（`support/fakeSupabase.js`）每次密碼登入、更新都給同一個 access token（`access-<id>`）。BUG-155 以開機時存著的 token 認出留下的 session，之後若有 e2e 讓同一個帳號登入兩次，第二次會被當成留下的那個。改為每次給新的 token（`access-<id>-<n>`，與 GoTrue 的 JWT 一樣每次不同），`sessionFor()` 預設的 `access-<id>` 仍有效，給測試自己存進去的 session 用。refresh token 不輪替；每個 `fakeSupabase()`（每個分頁一個）各自記發出的 token，另一個分頁的假伺服器不認得（寫在檔頭）。
  - 新的 e2e（`bug155-stored-session-guest.test.js`）：存著 A 的 session、連結再登入 A（新的 token）時照舊載入 A。把 token 的比對改成比對帳號時這個測試失敗。
  - 「不讀寫那個帳號」只對開啟的那個分頁成立：另一個開著的訪客分頁會短暫載入那個帳號（讀取；這台裝置上那個帳號排著的同步會在讀取前送出，訪客的資料不會寫出去），記在 BUG-155 的已知情況；`tests/e2e/README.md` 跟著改。
  - 審查（#334）：Codex 沒有問題。獨立 review 沒有 P1／P2（以舊的假伺服器跑也全部通過：這是預防，沒有測試被削弱；把 token 比對改成帳號比對時新測試失敗；不需要 bump）；三個 P3 都是說明：另一個分頁的短暫載入會先送出那個帳號在這台裝置排著的同步（上面原本寫「不寫入」，已更正）、記號留著的另一個情況（最後 90 秒）、每個假伺服器各自記 token（寫進檔頭）。

- [x] **BUG-155** 存著訪客的資料、又存著某個帳號的 session 時，下次開啟的結果依 token 的新舊而不同（#328 獨立 review 的 P3，2026-12-03，main 上原本就有；auth 流程，擁有者 2026-12-04 以「持續完成任務 不用停下來問我」核准，見 Next 開頭；`zen-edison` 到 12-05 沒有接手，由 `gallant-wozniak` 做）
  - BUG-200 之後：token 已過期時結束那個 session、保留訪客；token 還有效（約一小時內再開）時，啟動時的 `SIGNED_IN` 照舊載入那個帳號、取代訪客的資料（沒有雲端副本，等於遺失）。離線開啟時 session 也會留下，之後由 SDK 自動更新成有效的 token。
  - 這個狀態怎麼來的：設定頁的「登出」會清掉訪客的資料，所以正常不會同時存在；只在帳號載入失敗回到登入畫面後直接關掉 app、1.42.21 之前的版本留下的、或離線開啟時留下。
  - 完成（v1.42.30，照建議中保守的一種）：
    - 啟動時：開機時存著的那個 session（新模組 `storedSessionOwner.js` 在開機時讀出它屬於哪個帳號；INFRA-105：新的 export 放在新模組，加入 SHELL）在 `getSession()` 之前送出的 `SIGNED_IN`，若落在訪客的資料上，先不載入，交給 `getSession()`：比照 BUG-200 在這台裝置結束它、訪客照常使用、完成遷移；`getSession()` 失敗時也結束。兩個事件都沒有送的情況（token 只剩最後 90 秒、更新失敗：離線，或 refresh token 已被撤銷；supabase-js 留著還有效的 session，`getSession()` 原樣回傳）也一樣結束：以開機時存著的 access token 認出它（連結帶回、更新過、另一個分頁剛登入的，token 都是新的）。
    - 不受影響：別的帳號的 `SIGNED_IN`（例如另一個分頁剛登入，不是開機時存著的）、快取是同步過的帳號（照舊換成存著的帳號）、`getSession()` 之後才到的 `SIGNED_IN`（連結帶回、或在登入畫面登入），都照舊載入。
    - 執行中：訪客使用中（主畫面顯示、沒有帳號顯示或載入中）收到存著的 session 的 `TOKEN_REFRESHED`，在這台裝置結束它。在登入畫面時不結束（BUG-141 在那裡回到 app 時重新載入要用它）。
    - 例外：這個分頁正在重試的登入（#333 review 的 P2）。帳號載入失敗回到登入畫面時，畫面請使用者「重新整理」；BUG-141 也說「存著的 session 留著，重新整理就會重試」。只依上面的規則，重新整理會把那個 session 當成留下的舊 session 結束、回到訪客，沒有任何說明。改為：`loadAndStart()` 一開始就在 `sessionStorage`（`orbit_sign_in_retry`）記下那個帳號（載入中重新整理也算重試，review 的 P3），失敗時留著；開機時存著的 session 正是它時，照舊載入（token 有效或啟動時更新過都一樣），重試又失敗就再記一次。會走到 `loadAndStart()` 而落在訪客資料上的，只有有人做的登入（連結、登入畫面、另一個分頁、重試）：開機時留下的 session 在那之前就結束了，所以記號不會記到它（re-review 的 P2，下面）。`sessionStorage` 重新整理還在、關掉 app 通常就沒有，所以關掉再開照上面保留訪客；會連同 `sessionStorage` 一起恢復分頁的瀏覽器（桌面 Chrome 的「從上次中斷的地方繼續」、Safari 恢復的分頁），重新開啟時會重試那個登入（仍是使用者自己做的登入）。帳號顯示後、選擇訪客、登出、或那個帳號在這個分頁被放下（`_forgetCurrentAccount`）時清掉；開機時存著的不是它（那個 session 已經不在）也清掉。
  - 測試：
    - 單元（`appShell`，9 個新的，#333 review 後再加 12 個，共 133）：token 有效時保留訪客、只結束一次、不清資料、不顯示橫幅、完成遷移；`getSession()` 失敗也結束；別的帳號、同步過的帳號（含 `getSession()` 失敗）、啟動後才到的 `SIGNED_IN` 照舊載入；訪客使用中的更新結束；登入畫面上、帳號載入中、顯示中的帳號自己的更新不結束。BUG-200 的兩個測試改名為「不是開機時存著的 session」（行為不變）。mutation：12 個全部被擋下。#333 review 後：重試的記號（失敗時記下、成功／選擇訪客／登出時清掉、開機時不是它就清掉）；重新整理後 token 有效與更新過兩種都照舊載入、不結束；重試又失敗再記一次；記號是別的帳號時照舊結束；`getSession()` 失敗後才到的 `SIGNED_IN` 不再等（review 指出這行沒有測試）；載入中就記下、完成時清掉；兩個事件都沒有送、`getSession()` 回傳開機時的 token 時結束，同一個帳號但 token 是新的（連結）照舊載入。mutation：13 個全部被擋下。`storedSessionOwner.js`（export 改為 `storedSessionIdentity()`：擁有者與 access token）有自己的單元測試（11 個）；只認 supabase-js 2 的格式，拿掉 1.x 格式的分支（client 開始時會刪掉那種值，不會送出它的事件）。
    - e2e（`tests/e2e/bug155-stored-session-guest.test.js`，真的 supabase-js）：訪客的資料加上存著的帳號 session，token 有效與已過期兩種，都保留訪客、session 從這台裝置移除、沒有任何對那個帳號的讀寫。token 有效的那個在 main 上失敗（確認了真的 client 在 `getSession()` 之前送出 `SIGNED_IN`）。#333 review 後加兩個：訪客的資料上以連結登入、伺服器讓載入失敗（登入畫面與「請重新整理」的提示）後，重新整理同一個分頁會載入那個帳號（在 312fce0 上失敗）；改為關掉 app 再開，保留訪客、結束那個 session。re-review 後再加一個：token 只剩 60 秒、refresh token 已被撤銷（兩個事件都沒有送），保留訪客、結束 session、沒有讀寫那個帳號（在 d20cb77 上失敗）。
  - 已知的極端情況：
    - 開機的那幾毫秒內，另一個分頁剛好登入「開機時存著的同一個帳號」，會被當成舊的 session 結束（需要同一個帳號、同一瞬間）。
    - 一個分頁停在載入失敗的登入畫面時，開新的分頁：新分頁沒有那個記號，會結束那個 session，原來的分頁回到 app 時就不會重試（要重新登入）。
    - `getSession()` 本身失敗（reject）、而開機時沒有收到 `SIGNED_IN` 時，存著的 session 不會在這次結束；之後 SDK 更新它時，執行中的規則結束它。
    - 另一個開著的訪客分頁：新開啟的分頁啟動時的 `SIGNED_IN` 會由 SDK 廣播過去，那個分頁開始載入那個帳號（讀取四張表、記下重試的記號），隨後新分頁結束 session 的 `SIGNED_OUT` 讓它放下並清掉記號，訪客保留。訪客的資料不會寫出去；但 `loadFromRemote` 在讀取前會先送出這台裝置上那個帳號排著的同步（登出時刻意留著的 profile、Energy、任務快照），所以那些可能在這時送出：是那個帳號自己的資料、寫到它自己的列，與它下次在這台裝置登入時送出的相同。這次載入也會關掉那個分頁開著的佐證照片（`replacesShown`）。e2e 與說明裡「不讀寫那個帳號」指的是開啟的那個分頁（#333 第三次 review 的 P3）。
    - 重試的開機若快取已經是那個帳號，而 token 啟動時更新過、或只剩最後 90 秒而更新失敗（啟動時沒有事件），走同一個帳號的同步路徑，不會清掉記號；只在訪客的資料上才有作用，登出時清掉，沒有影響。
  - 審查（#333）：Codex 沒有問題。獨立 review 以真的 supabase-js 確認事件順序、儲存格式、INFRA-105、bump、e2e 在 main 上失敗、執行中的更新（離線開啟、約 60 秒後連上線）；P2：載入失敗後照提示重新整理，312fce0 會結束那個登入、回到訪客（上面的「例外」）。P3：「不論 token 新舊」在最後 90 秒且更新失敗時不成立（改了說明，記在上面）；`.catch` 裡的 `startSettled = true` 沒有測試（已補）；`storedSessionOwner.js` 沒有單元測試、1.x 格式的分支用不到（已補、已拿掉）；單元測試預設的 `showLoginScreen` mock 不會藏起主畫面（只有需要的測試換成真的行為，沒有改預設）；開新分頁的情況（記在上面）。Codex 重看 d20cb77 沒有問題。
  - 重看（d20cb77）：原本的 P2 修好了（重試又失敗、載入中再重新整理、選擇訪客、登出、另一個帳號、複製分頁、重設密碼的連結都照預期）；新的 P2：最後 90 秒且更新失敗的情況，開機時留下的 session 被 `getSession()` 交給 `loadAndStart()`，離線時載入失敗，記號記到它，之後重新整理（連上線、token 啟動時更新過）就略過結束、以那個帳號取代訪客的資料（main 與 312fce0 都保留訪客）。改為直接補上這個缺口（上面的「啟動時」：以開機時的 access token 認出它、結束它），它就不會走到 `loadAndStart()`。P3：記號只在失敗時才記，第一次載入中重新整理會結束那個登入（改為一開始就記）；「關掉 app 就沒有」在會恢復分頁的瀏覽器不成立（改了說明，記在上面）。
  - 第三次（4a84b8b）：沒有 P1／P2，合併（#333）。以真的 supabase-js 確認 90 秒的缺口補上（離線與連線、refresh token 被撤銷都保留訪客，`getSession()` 回傳的就是開機時存著的那個物件、token 相同）；連結、重設密碼、登入畫面、另一個分頁的登入都帶新的 token，不會被當成留下的 session；記號一開始就記不會記到沒人登入的 session；上一輪的情境照舊。兩個 P3 由 TEST-038 處理。

- [x] **BUG-128** 把任務改成 S 級的日期跨裝置保留（BUG-127 留下的部分；schema，擁有者 2026-12-04 以「持續完成任務 不用停下來問我」核准，見 Next 開頭）
  - BUG-127 以這台裝置的 `sSince` 記錄任務改成 S 級的那一天（S 級每天最多新增 2 個，改成 S 也算），但 `tasks` 沒有這個欄位：另一台裝置看不到，同一天在另一台裝置可以再改兩個。
  - 完成（v1.42.29）：
    - migration `pwa/db/020_task_s_since.sql`：`tasks.s_since`（date，可為 NULL，沒有預設值）。RLS 沿用 002 的四個 owner-only policy；權限是整張表的，不需要另外 GRANT。刻意不加 `CHECK (s_since IS NULL OR value = 'S')`：還沒更新的 client 把任務從 S 改成別的等級時不送 `s_since`，CHECK 會讓它整批寫入失敗。
    - client（`storage.js`）：`TASK_FIELDS` 加上 `sSince` ↔ `s_since`，只有 S 級的任務送出那一天、其他送 NULL；從雲端讀回時保留雲端與這台裝置兩者中較晚的那一天（雲端沒有的，例如 020 之前寫的、或舊版寫的，保留這台裝置的；不送這個欄位的寫入者把任務 S→A→S 時，雲端可能留著較早的那一天），不是 S 級的不留。
    - 部署順序：client 會先上線、020 之後才由擁有者套用（BUG-128A）。這段期間 PostgREST 拒絕帶 `s_since` 的寫入（PGRST204）：`upsertTasks` 改為不帶它重送一次，這次開啟之後不再帶；只認訊息裡寫 `'s_since'` 的 PGRST204（PostgREST 12.0.3 起是 "Could not find the 's_since' column…"，11.0～12.0.2 是 "Column 's_since' … does not exist"，都含 `'s_since'`），其他錯誤照舊拋出。同時送出的兩筆都被拒時，兩筆都重送（是否帶欄位在送出時決定）。
  - 審查（#332）：Codex 沒有問題。獨立 review 沒有 P1／P2（確認所有寫入都經過 `upsertTasks`、真的 PostgREST 對 `columns=` 裡不存在的欄位回 PGRST204 且訊息含 `'s_since'`）；依 P3：同時兩筆寫入時第二筆不重送 → 改為送出時決定；不送欄位的寫入者留下的較早日期會蓋掉正確的 → 改為取較晚的；BUG-128A 的步驟補上 `lock_timeout`。
  - 測試：
    - 資料庫（`tests/database/bug128.test.sql`）：欄位的型別、可為 NULL、沒有預設值、沒有限制它的 CHECK；RLS 與四個 policy 還在；本人可以設定與清掉自己的 `s_since`、改不到也讀不到別人的；不送 `s_since` 的舊版寫入照樣成功；anon 讀不到。
    - 單元：寫入（S 級送那一天、其他送 NULL）、讀回（保留雲端與本機中較晚的那一天、雲端沒有的保留本機、非 S 級不留）、沒有欄位時的重送（只重送一次、之後不再帶、重新開啟再試、同時兩筆都被拒時兩筆都重送、其他錯誤不重送、重送也失敗時拋出那個錯誤）。mutation：9 個全部被擋下。
    - e2e（`tests/e2e/bug128-s-since.test.js`，`support/fakeSupabase.js` 的欄位取自 `pwa/db`，所以有 020；加上 `missingColumns` 模擬還沒套用的伺服器）：另一台裝置今天改成 S 的任務算進這台的每日上限（第二個跳出「今日已新增 2 個 S 級任務」），這台改成 S 的任務送出那一天；伺服器沒有這個欄位時，改成 S 照樣存進雲端（一次被拒、一次不帶重送），沒有同步錯誤，之後的寫入一開始就不帶。兩個情境在 main 的 `storage.js` 上都失敗。
    - 寫 e2e 時注意到（不是 bug）：任務視窗開啟 80 ms 後把焦點移到名稱欄，測試在那之前打字會打到名稱欄；測試先等焦點。

- [x] **TEST-202** 登入與同一台裝置換帳號的 e2e（2026-12-04）
  - 登入、換帳號只有 mock 掉 client 的單元測試；BUG-200（12-03）剛改過這段。新的 `tests/e2e/test202-sign-in-switch.test.js` 以真的 vendored supabase-js 對 `tests/e2e/support/fakeSupabase.js`：
    - 從 TEST-201 抽出、與它共用。加上 GoTrue（密碼登入、refresh、登出、`/user`；登出撤銷 refresh token，access token 到期前仍有效，與 GoTrue 相同）與 RLS：依 `pwa/db/002_rls_policies.sql`（四張表都是 `auth.uid() = user_id`），登入的使用者只能讀寫 `user_id` 是自己的列，寫入別人的列被拒（42501）並記在 `violations`；用 anon key 時讀不到、寫入被拒，不認得的 token 回 401；RPC 要登入。一個寫入要嘛全部成功、要嘛都不寫。
    - 欄位解析改為不限型別與縮排，並處理 `ADD`／`DROP`（有沒有 `COLUMN` 都可）與 `RENAME COLUMN`（#319 re-review 的 P3）。TEST-201 改用它，RLS 下照樣通過。
    - 注意：app 的每個寫入都蓋上它剛檢查過的擁有者，所以帳號之間的外洩通常會以「目前帳號的列、但值是另一個帳號的」出現，而不是 RLS 違規；測試因此也檢查各帳號列上的值，`violations` 為空只是額外的檢查。
  - 四個情境（都檢查 `violations` 為空；後三個檢查各帳號列上的值）：
    - 密碼錯誤：「帳號或密碼錯誤…」，沒有存任何資料；新裝置登入：從伺服器載入那個帳號，沒有設定畫面、沒有橫幅。
    - A 完成任務（存在 A 名下）→ 登出：本機的使用者、任務、紀錄都清掉 → B 登入：只看到 B 的任務，A 的卡片不在；伺服器上 B 名下沒有 A 的紀錄，B 的名稱、XP、精力仍是 B 的。
    - A 離線完成任務 → 離線登出：A 的「3 筆待同步」（紀錄、XP、精力）留在這台裝置（依擁有者保存）但看不到 → 連線、B 登入：B 沒有送出 A 的紀錄，B 的名稱、XP、精力仍是 B 的 → B 登出、A 登入：待同步歸零後，A 的紀錄只送出一次，A 名下的 XP 與精力等於 A 離線完成後（登出前）本機的值，B 的列不變。
    - 伺服器上沒有任務的帳號：登入後進入設定，設定寫入的任務與名稱都在那個帳號名下。
  - 沒有找到問題。以下改動都讓測試失敗：登出不清本機資料；登出時連同各帳號的待同步一起刪掉（離線的紀錄會遺失）；設定用新的 id 而不是那個帳號的；載入時送出別的帳號待同步的紀錄；載入時把別的帳號待同步的個人資料與精力當成目前帳號的送出（不論清不清掉）；載入時把別的帳號待同步的紀錄以那個帳號的 id 送出（拿掉擁有者檢查）；把 A 待同步的精力或個人資料當成已送出而沒有送。只拿掉送出紀錄時的擁有者檢查不會失敗：每個呼叫者本來就傳入目前的擁有者。
  - 審查（#330）：Codex 沒有問題。獨立 review 沒有 P1；P2：第一版說「B 沒有送出 A 的任何東西」只檢查了紀錄，把 A 的個人資料與精力寫到 B 名下的改動仍會通過 → 加上各帳號列上的值的檢查。依 P3：`violations` 的說法修正（見上）；登出改為與 GoTrue 相同；一個寫入全有或全無；欄位解析不限縮排、`ADD`／`DROP` 可省略 `COLUMN`；「只送出一次」改在待同步歸零後檢查；RPC 要登入。
  - 寫測試時注意到（不是 bug）：剛開啟、service worker 還沒接管頁面就離線時，佐證視窗的模組（`proofCapture.js`，用到才載入）載不到，視窗依設計直接略過；已安裝的 app 不會遇到（SHELL 已快取）。測試在離線前等 service worker 接管。

- [x] **TEST-037** 個人空間 V2 的畫面快照（`viewModels.js`）：還沒有測試的路徑（2026-12-03）
  - 只改測試。`viewModels.js` 原本行 98.1%、分支 83.8%。新的 `personalSpaceV2SnapshotEdges.test.js` 20 個：
    - 哪一天是今天：明確給的日期（去掉空白）→ 核心狀態的日期 → 時鐘與使用者的新的一天開始時間（預設 5 點、0 點、3 點）；讀不出或沒有給的時間用真的時鐘。時段依給的時間（Date、時間字串或小時）。
    - 專案進度：自訂專案讀自己的 key；summary 裡已知的 key（`workspace-upgrade-v1`、`main-focus`）、`project_progress` 的數字、`aggregates`；`progress`／`amount`／`value`；四捨五入、限制在 0～100、對應的階段與下一步，100 時完成、沒有下一步並保留完成時間。
    - 主線任務：S 級 25 分鐘的 session 算；只由當天的 summary 完成時（三種寫法）按鈕寫已完成、任務名稱取今天計畫的任務；0 的任務獎勵不算完成，也不擋住當天的得獎 session；大於 1 仍算一次；完成的 session 有自己的任務時以它為準。
    - 待播的揭曉：第一個還沒播的（略過 `consumed`、`consumedAt`、空的）、它的 session 的獎勵；依 id 清單（缺的、已收回的略過）、依自己的 id 或照給的；直接給的勝過佇列。
    - 最近的世界變化：存下的 → 待播揭曉的 → 記住的獎勵 → 最新的獎勵（同一時間取 id 大的）；記住的獎勵已不在時不顯示。
    - 主角：Momentum strong／peak 時工作，其他時間待著；最近的休息仍優先、略過 invalid。今天最近的 session：完成時間最晚、同時間取 id 大的；昨天的休息不算。
    - 輸入：依位置傳的參數與 `personalSpaceState` 的寫法結果相同；沒有輸入時的預設；快照是凍結的複本（含 Date、同一個物件出現兩次仍是一個），之後改輸入不影響。
  - 行覆蓋率 100%、分支 91.5%。40 個改動都會讓測試失敗（第一版有 2 個沒擋住，測試不夠精確：負數的進度不分 `amount`，0 的任務獎勵沒有和得獎 session 一起測；已改）。
  - 沒有找到問題。
  - 順帶（#329 review 的 P3）：`exportContent.test.js` 加一週 2 XP（5.3 → 5 px），四捨五入與無條件進位、捨去分得出來；`personalSpaceV2RewardEdges.test.js` 加 `x2026-07-21…`（日期必須在開頭）；`personalSpaceV2Page.test.js` 的 edges 每個畫出的頁面在測試結束時清掉，不再留下 Companion 提醒的計時器（7 個；之前就有的 5 個不在這次範圍）。對應的 3 個改動都會讓測試失敗。
  - 審查（#331）：Codex 沒有問題；獨立 review 沒有 P1／P2，合併。它以 106 個改動確認，7 個時區與打亂順序都通過，V2 頁的 edges 不再留下提醒的計時器。P3 併入 TEST-039：「最新的獎勵依時間」沒有真的測到、`getTimeBand(22)` 在 UTC 測不到小時的路徑。
- [x] **TEST-036** 個人空間 V2 獎勵：session 的轉換與帳本對帳的邊界情況（2026-12-03）
  - 只改測試。coverage 中 V2 獎勵的兩個檔案分支最低：`sessionAdapter.js` 73%、`reconciler.js` 74%（`personalSpaceV2Rewards.test.js` 只用 camelCase、沒有刪除標記的 session）。新的 `personalSpaceV2RewardEdges.test.js` 19 個：
    - 日期與時間的來源：Session 的日期 → 完成時間 → 開始時間（兩種拼法都讀）；不是以日期開頭的字串、數字都不算；沒有時間時用日期的 UTC 午夜。
    - 獎勵起始日：完成時間讀得出來就以它為準，否則看日期；讀不出起始日時全部放行。
    - 刪除：各種刪除標記、`deleted`／`reversed` 結果；`cancelled` 不是刪除。
    - 可給獎勵的 session：三種 id 拼法、要有日期（只有讀得出的時間、沒有日期也不算）、結果在允許的清單內；snake_case 的紀錄；標籤轉小寫（大寫的 `High-Resistance` 也給勇氣）。
    - 同一個 id 的多份紀錄：刪除的 > 不能給獎勵的 > 能給獎勵的（fail closed），同樣安全時取讀得出時間的、較早的，再依內容固定排序；輸入順序不影響結果。
    - 最早的排序：時間 → 讀不出時間時看日期 → id；同一刻完成的兩個主線任務候選，id 小的得獎，與順序無關。
    - 對帳：快照中已刪除的 session 依它自己的刪除時間收回獎勵並留下墓碑；刪除從未得過獎勵的來源只留一個來源墓碑（時間依序是對帳時間、設定的起始日），之後出現也不給獎勵；被較早的 session 擠掉的當日主線任務，在那個 session 刪除後拿回原本的獎勵（`restoredIds`，同樣的 id，不新增）；其他規則版本的紀錄原樣保留，沒有規則版本的紀錄當作目前的版本。
    - `reconcileRewards` 的兩種呼叫方式、`reconcileRewardState` 保留其餘狀態、不改原本的紀錄。
  - 兩個檔案的行覆蓋率都到 100%（分支 99.4%、95%）。32 個改動中 31 個讓測試失敗；沒擋住的是 `reconciler.js` 跳過空的來源 id（之後的 `dedupeRewardTombstones` 也會丟掉沒有來源的墓碑，等價）。
  - 沒有找到問題。記下：`isSessionDeleted` 以 `??` 取第一個非 null 的標記，`deletedAt: ''` 這類空值會擋住後面的 `is_deleted: true`；app 的 session 沒有這些欄位（刪除走 `sessionDeletionLog` → `deletedSourceIds`），沒有影響，不改。
- [x] **TEST-035** 個人空間 V2 頁、首頁的 Orbit Window 與週圖長條高度：還沒有測試的路徑（2026-12-03）
  - 只改測試。先跑 coverage 選目標（main 上全套行 92.6%、分支 83.1%）：`pages/personalSpace.js` 沒測到的 41 行是舊版個人空間（只在切回 legacy 時使用，app 裡沒有切換的地方），照 TEST-014 的判斷不補；改補預設的 V2 頁與首頁。
  - `exportContent.test.js`（#326 review 的 P3）：週圖每週長條的高度是該週 XP 對最高一週的比例（80 px），四捨五入、至少 3 px；只有 0 XP 的週不會除以 0。
  - `personalSpaceV2Page.test.js` 新增 10 個：
    - 主線任務按鈕：沒有 A／S 專注任務 → 設定頁；有任務但這裡沒辦法開始專注 → 首頁；今天已完成 → 不做事。
    - Orbit Window 的世界、專案、夥伴與主線任務（編輯模式沒有這些）。
    - 沒有玩家 id；重新整理與存下的快照都讀不到時顯示的訊息。
    - 沒有存下的揭曉不重畫；沒有 id 或清掉之後不處理。
    - 存不了的外觀（還沒有存檔、儲存空間滿）不重畫。
    - Escape 以外的按鍵、面板關著時的 Escape 與關閉鈕；沒有視窗位置時不掛上視窗。
  - `homeInteractions.test.js` 新增 8 個：
    - 首頁 Orbit Window 的世界與專案打開個人空間，夥伴顯示它那句話；今天已完成的主線任務只提示。
    - 揭曉的確認存不了，或已被另一個分頁處理時，不換掉視窗。
    - 重新整理與存下的快照都讀不到時，首頁照常、沒有視窗。
    - 保護卡：按提示重新顯示，按「?」只說明、不會也重新顯示；沒有待用的保護卡時不做事。
    - 從個人頁的保護卡回來時，下一格畫面捲到最上面一次。
    - 計畫卡的 ✕ 與拖曳把手不會順便完成任務。
  - 改動驗證：週圖 7 個、V2 頁 19 個中 18 個、首頁 17 個中 16 個改動會讓測試失敗。沒擋住的兩個是等價的：面板關著時 `hideDetail` 的 `panel.hidden` 判斷（這時記住的按鈕不是 null 就已不在頁面上）；計畫卡的 ✕（它自己的 handler 已 `stopPropagation()`）。
  - 沒有補：`describeNextRequirement` 的 `remainingCompletions` 分支（`localizePageModel` 一定會給 label，走不到）；雲端佐證照片下載後更新視窗（要模擬雲端下載，留待之後）。
  - 審查（#329，TEST-035＋036＋#328 的 P3）：Codex 沒有問題；獨立 review 以 50 個改動確認測試檢查的是真的行為、沒有固定住 bug（帳本拿回獎勵、重複的 id 取安全的那份都符合設計），也確認三個等價的改動。P3 併入 TEST-037：週圖的四捨五入沒有測到（每個比例都超過 .5，改成無條件進位也通過）、日期必須在字串開頭沒有測到、V2 頁的新測試沒有清掉畫面，留下提醒的計時器（測試不再留下，見 TEST-037）；PR 說明的全套覆蓋率數字不對、計時器檢查寫「乾淨」不精確（已更正說明）；BUG-155 的時間（已補）。
- [x] **BUG-200** 快取開機時以 `TOKEN_REFRESHED` 接上 session，訪客的畫面仍以那個帳號同步（#313 獨立 review 發現，2026-11-28，main 上原本就有；屬 auth 流程，擁有者 2026-12-03 核准）
  - 現況：`init()` 的快取分支以 `getSession()` 拿到的 session 設定 `_currentSession`，不檢查它是不是快取的那個使用者。這台裝置存著訪客的資料、又存著某個帳號的 session（例如 1.42.21 之前在「載入失敗」的登入畫面改用訪客，或載入失敗後依提示重新整理），而 token 已過期時，啟動時 SDK 送出 `TOKEN_REFRESHED` 而不是 `SIGNED_IN`，不經過 `loadAndStart()` 的 fail-closed：訪客的畫面出現那個帳號的「同步暫停」（review 以真的 supabase-js 重現），也會以那個帳號 `loadFromRemote()`，與 BUG-141 的 (a)(e) 相同。
  - 建議：快取分支在 `getSession()` 的帳號與快取的使用者不同時，比照 `loadAndStart()`（同步過的帳號：照舊載入；訪客的資料：不以它為目前的帳號，並提示或改走 BUG-141 的訪客流程）。屬 auth 流程，核准後再做。
  - 完成（v1.42.27，照建議）：`init()` 的快取分支在 `getSession()` 的帳號不是快取的使用者時：
    - 記下啟動時 token 被更新的帳號：supabase-js 在 `getSession()` 回來之前送出 `TOKEN_REFRESHED`。由連結帶回的 session（Google 登入導回、確認信或重設密碼的連結）則是在 `getSession()` 之後才送出 `SIGNED_IN`／`PASSWORD_RECOVERY`（`setTimeout(0)`，內建的 2.112.4 確認過）。
    - 是啟動時更新過 token 的舊 session、快取是訪客的資料（沒有雲端副本）：不接上這個 session，比照 BUG-141 改用訪客的流程，在這台裝置結束它（`forgetLocalSession`，不清掉訪客的資料），訪客照常使用並完成遷移；不顯示同步橫幅，也不以那個帳號同步。
    - 其他（快取是另一個同步過的帳號、快取的使用者已被清掉，或由連結帶回的新登入）：交給 `loadAndStart()`，載入失敗時照它的 fail-closed 回到登入畫面；之後才到的 `SIGNED_IN` 看到它正在載入就不再處理，`PASSWORD_RECOVERY` 照常打開設定新密碼的視窗（沒有快取時本來就是這樣）。
    - 啟動後已有另一次登入或登出開始過（還在載入，或已失敗回到登入畫面）：以它為準，不再載入一次、也不結束任何 session。同一個帳號照舊；啟動時的 `SIGNED_IN` 路徑不變。
    - 沒有改：存著訪客的資料、又存著 token 還有效的帳號 session（一小時內再開）時，啟動時的 `SIGNED_IN` 照舊載入那個帳號、取代訪客的資料；token 過期後才開則保留訪客。離線開啟時 session 也會留下，之後由 SDK 自動更新成有效的 token。同一個裝置狀態依 token 的新舊有兩種結果，另記為 BUG-155（需核准，#328 review P3）。
  - 測試：`appShell.test.js` 新增 13 個：
    - 訪客的快取、token 更新過（不載入遠端、只結束一次 session、不清資料、不顯示橫幅、完成遷移、重新連線時不同步）。
    - 同步過的帳號的快取（token 更新過也照常載入目前的帳號；載入失敗時回到登入畫面並提示）；快取的使用者已被清掉。
    - 依真的事件順序（`getSession()` 先回）：Google 登入導回、重設密碼的連結都不結束 session，載入一次、打開設定新密碼的視窗；更新過 token 的是另一個帳號。
    - 存著、token 還有效的 session（`SIGNED_IN` 先到）；它載入失敗回到登入畫面後不再載入一次；另一個帳號正在載入（訪客、同步過的帳號的快取各一）；`getSession()` 之前另一次登入已開始又失敗；同一個帳號照舊。
    - 在 main 的程式上 6 個失敗；在 #328 第一版上連結的 3 個失敗；9 個改動都會讓測試失敗。
  - 審查（#328）：Codex 沒有問題。獨立 review 以真的 supabase-js 找到 P2：第一版以為新的登入都會在 `getSession()` 之前送出 `SIGNED_IN`，但由連結帶回的 session 是之後才送，Google 登入導回或重設密碼的連結會被當成舊 session 結束（重設密碼因此失敗）。改為只結束啟動時更新過 token 的 session（上面）。P3：`authOperationGuard` 的檢查沒有測試（已補，並改為涵蓋所有不同帳號的情況：存著的 session 載入失敗後，`getSession()` 不會再載入一次）；token 新舊不同結果的說明（已記在上面）；在 main 上失敗的測試數、BUG-120 審查那一行的位置（已更正）。重看（697afdd）：以真的 supabase-js 逐一確認存著有效／過期的 session、Google 導回（implicit 與 PKCE）、確認信、重設密碼的連結、存著 B 而網址帶回 C、取消的 Google 導回，都照上面的說明；guard 只在真的登入或登出時才變。沒有 P1／P2；三個 P3 併入 TEST-035／036 的 PR：只記下 `TOKEN_REFRESHED` 的帳號（Google 導回與重設密碼的測試在 `getSession()` 之前先送 `INITIAL_SESSION`）與快取的使用者已被清掉（那個測試先送 `TOKEN_REFRESHED`）這兩個條件沒有測試（已補，對應的 3 個改動都會讓測試失敗）；token 新舊的說明漏了離線開啟（已補，另記為 BUG-155）。
  - 順帶（#327 review 的兩個 P3）：註冊錯誤沒有 `message` 時改為「註冊失敗，請稍後再試」（原本會丟出例外、什麼都不顯示）；`signIn`／`signUp` 丟出例外時，按鈕恢復可按並顯示錯誤（原本停在「登入中…」／「註冊中…」）。`authFlowForms.test.js` 新增 3 個，在 main 的程式上都失敗。
- [x] **BUG-120** 註冊後自動登入失敗時，畫面沒有任何說明（TEST-004 寫測試時發現，2026-11-26；#277 獨立 review 更正；屬 auth UI，擁有者 2026-12-03 核准）
  - 現況：`authFlow.js` 註冊成功後立刻自動登入。自動登入失敗時，先把「註冊成功！請用剛設定的密碼登入。」寫進 `#auth-error`，接著 `switchAuthTab('signin')` 又把 `#auth-error` 隱藏——**這段訊息從來不會出現**，使用者只看到畫面跳回登入分頁。現在「確認 email」關閉，很少走到這裡。
  - PRO-017RA-Auth 開啟「確認 email」之後：**每一個新註冊**都會走到這裡（Supabase 對還沒確認的帳號回 `Email not confirmed`），使用者沒有任何提示，再登入只會看到英文錯誤，不知道要先到信箱點確認連結。另外，依 Supabase 文件，開啟後用已註冊的 email 再註冊不會回 `User already registered`（回傳看起來成功的結果，以免洩漏帳號是否存在），「此 Email 已註冊，請直接登入」不會再出現，也會落到同一段。
  - 建議：`signUp` 成功但 `data.session` 為 null（需要確認 email）時不自動登入，切到登入分頁**之後**再顯示「確認信已寄到 …，點信中的連結後再登入；若這個 Email 已註冊過，請直接登入或重設密碼」；登入遇到 `Email not confirmed` 時顯示同樣的說明。`tests/unit/authFlowForms.test.js` 目前固定了現況（訊息被隱藏），改的時候一起改。
  - 順序：在 PRO-017RA-Auth 開啟「確認 email」之前完成。
  - 完成（v1.42.26，照建議）：
    - 註冊成功但沒有 session（需要確認 email；開啟後已註冊的 Email 也是這樣回）：不再自動登入，切到登入分頁**之後**才顯示「確認信已寄到 {email}，請點信中的連結後再登入（沒收到的話，看看垃圾郵件匣）。若這個 Email 已註冊過，請直接登入或重設密碼。」，按鈕恢復可按。
    - 註冊時已有 session（「確認 email」關閉）：supabase-js 已存下 session 並送出 `SIGNED_IN`（內建的 2.112.4 的 `signUp` 確認過），不再多呼叫一次 `signIn`。
    - 登入遇到 `Email not confirmed`（以 `code: 'email_not_confirmed'` 或訊息判斷）：「這個 Email 還沒確認：請點確認信中的連結後再登入（沒收到的話，看看垃圾郵件匣）。」
    - 順帶：沒有 `message` 的登入錯誤原本會在 `error.message.includes()` 丟出例外、什麼都不顯示，改為「登入失敗，請稍後再試」。
  - 測試：`authFlowForms.test.js` 原本固定錯誤行為的測試改為：有 session 時不再登入、不顯示訊息；沒有 session 時在登入分頁看得到說明（含 email 與已註冊的提示）；完全沒有 data 也當作需要確認；登入時 code 或訊息任一個表示未確認都會說明；沒有訊息的錯誤。`authFlow.test.js`（BUG-110）的註冊改為回傳 session（「確認 email」關閉時的真實行為）。在 main 的程式上新的 4 個測試都失敗；7 個改動（訊息在切換分頁前寫、按鈕不恢復、沒有 data 時出錯、只看 code、只看訊息、訊息不含 email、仍然再登入）都會讓測試失敗。
  - 不影響：PRO-017RA-Auth 仍要擁有者在 Supabase 開啟「確認 email」（在 INFRA-101 之後）；這個修正讓開啟後的註冊有說明。
  - 審查（#327）：Codex 沒有問題；獨立 review 以真的 supabase-js 確認沒有 P1／P2。兩個 P3（註冊錯誤沒有訊息、SDK 丟出例外時按鈕停住）併入 BUG-200 的 PR（v1.42.27）。

- [x] **TEST-201** 帳號離線再連線的同步 e2e（2026-11-28）
  - 單元測試都 mock 了 `network.js` 與 Supabase client：真的 vendored supabase-js 經過瀏覽器自己的 offline／online 事件、離線排隊、連線後送出，沒有在瀏覽器裡跑過。
  - 新的 `tests/e2e/test201-offline-sync.test.js`：真的 client 對一個小的 PostgREST 假伺服器（`profiles`、`tasks`、`sessions`、`energy` 的 GET／POST（含 upsert 與 `on_conflict`）／PATCH／DELETE、`.single()`、RPC），以 `context.setOffline()` 切換連線。假伺服器的欄位取自 `pwa/db/*.sql`（`CREATE TABLE` 與之後的 `ADD COLUMN`）：寫入資料庫沒有的欄位、或對不存在的欄位 `on_conflict`，回 PostgREST 的錯誤；型別、NOT NULL、外鍵、RLS 沒有檢查。
    - 帳號開機（遠端載入四張表、不顯示橫幅）→ 離線（「📴 離線中」）→ 完成任務：「3 筆待同步」（紀錄、個人資料的 XP、精力）；app 仍會嘗試送出（storage 的寫入不看連線），都失敗，伺服器沒有收到 → 連線（紀錄的上傳故意慢 1.5 秒）：個人資料與精力 upsert、紀錄只送出一次（id、`user_id`、`task_id`、XP 與本機相同），上傳完成後橫幅才「✓ 已更新」並消失，待同步歸零（以 app 自己的 `getPendingSyncSummary` 計算）。
    - 離線時重新開啟（service worker 提供頁面）：佇列與「3 筆待同步」還在 → 連線但伺服器 500：「⚠️ 同步暫停，將於下次連線重試 · 3 筆待同步」，伺服器沒有存到 → 下次連線：送出一次，待同步歸零。
    - 連線時遠端載入成功、只有紀錄的上傳失敗：「⚠️ 同步暫停，將於下次連線重試 · 1 筆待同步」（個人資料與精力已送出）→ 下次連線：送出一次。
  - 沒有找到問題。以下改動都讓測試失敗：拿掉 `app.js` 的連線恢復同步；同步後不檢查剩下的待同步；不等紀錄的上傳完成就檢查；每筆紀錄送出兩次（伺服器拒絕重複的那次被忽略）；精力的 upsert 改用不存在的 `on_conflict` 欄位；紀錄多送一個資料庫沒有的欄位。
  - 另把 `bug203-day-watcher-login`、`test200-tour`、`test201-offline-sync` 加進 `tests/e2e/README.md` 的清單。
  - 審查（#319）：Codex 沒有問題。獨立 review 沒有 P1；P2：第一版說「沒有送出任何 request」不正確（app 離線時仍會嘗試，假伺服器在記錄前就擋掉，那個檢查不可能失敗），改為記下離線時的嘗試並檢查伺服器沒有收到。依 P3：檢查紀錄只送出一次（不靠伺服器拒絕重複）、欄位與 `on_conflict` 依資料庫檢查、加上「只有紀錄的上傳失敗」與「上傳較慢」兩種情況（第一版的 mutation 說明只有一半成立）、等待時間放寬。

- [x] **TEST-200＋BUG-205** 新手導覽的 e2e，以及它找到的問題（2026-11-28，main 上原本就有）
  - TEST-200：`tour.js` 只有 jsdom 的單元測試，jsdom 沒有版面：每一步聚光的目標是否真的在畫面上、有沒有被 header／底部導覽列或別的東西蓋住，從沒檢查過（BUG-152 就是手機版面的問題）。新的 `tests/e2e/test200-tour.test.js` 以新訪客走完設定、晨間狀態與整個導覽（360×640、390×844、1280×800；安裝後的 PWA 只有直向，`manifest.json`），每一步檢查目標在畫面上（在 `#content` 裡的不在 header 或底部導覽列下）、目標中心最上層（撇開導覽自己的圖層）是目標本身、聚光框在目標上、提示框在畫面上且沒蓋住目標。另有第 2、3 步跳過、重新整理後重新開始、同一天完成後重新開始。手機橫放（844×390、640×360）時第 2 步的提示框會蓋住練習任務卡上緣 22～37 px（卡片仍點得到），PWA 不會橫放，沒有改。
  - BUG-205（e2e 找到，皆為 main 原本就有）：
    - 完成練習任務會跳出「附上佐證」（`sessionFlow.js` 的 `offerProofSheet`）：它蓋住底部導覽列，第 4、5 步聚光的「週回顧」「設定」實際上是它的按鈕，導覽結束後它還開著。改為練習任務（`isTutorial` 或 `tour-task`）不問佐證。
    - 第 2、3 步按「跳過」：練習任務從記憶體移除，但首頁上它的任務卡與計畫卡留著，點了沒反應（`completeInstant` 找不到任務），要等頁面重畫。改為移除了練習任務時重畫目前的頁面（`router.js` 既有的 `renderPage`、`currentHash`，INFRA-105 不受影響）。
    - 今日計畫：導覽只在記憶體裡把練習任務移出計畫，儲存的計畫留著 `tour-task` 到那一天結束。改為 `storage.saveDailyPlan()` 與 `getDailyPlan()` 都不含它（比照 BUG-151 的 `saveTasks`；讀取時也清掉之前存下的）。
    - 同一天從設定重新開始：第 3 步等的是計畫卡上的次數，前一次完成留下的次數已經在，那一步 600 ms 後自己跳過。改為等這次導覽開始後練習任務多了一筆紀錄（`doneWhen`）且次數已畫出；第 2 步還在顯示時就點了計畫卡完成也算，不必再完成一次。今天已完成 3 次（`completeInstant` 的上限，再點也不會記）時，次數畫出來就換下一步，和之前一樣（#318 Codex P2：否則第 3 步沒有「下一步」，只能跳過）。
  - 測試：單元測試（`tour`：跳過時重畫目前頁面、在別頁跳過重畫那一頁、沒有練習任務時不重畫、同一天重新開始等這次完成、第 2 步時就完成也算、完成別的任務不算、次數畫出來才換、第 2 步沒動作時停著；`sessionFlowSettlement`：練習任務不問佐證；`hw113DailyPlanDate`：儲存與讀取都不含練習任務）。單元測試的首頁 mock 依今天的有效紀錄畫出次數（同 `home.js`）。e2e 共 10 個：前 9 個在 main 的程式上 8 個失敗（今天已達上限的那個在 main 上本來就會換下一步）；在 #318 的第一版上 2 個、第二版上 1 個失敗；第 10 個（成功畫面裡再點一次不多記）在第三版上失敗。mutation：導覽的條件、上限與清除時機（共 13 個變異），以及佐證視窗與今日計畫的過濾，全部被測試擋下。
  - 審查（#318）：Codex 的 P2（今天已達上限時重新開始，第 3 步沒有「下一步」只能跳過）已修。獨立 review 沒有 P1，P2 同上；依它的 P3：完成後 600 ms 內按跳過（練習任務已移除、原本不重畫，卡片又留下），改為還在等換下一步時跳過也重畫（第一版改成換下一步時才移除，re-review 發現這 600 ms 內再點一次會多記一筆、扣精力，改回完成就移除）；第 3 步改看這次導覽開始後新出現的紀錄 id，不看筆數（前一次的紀錄在導覽中被復原或被同步改寫時，筆數不會超過起點）。沒有改的：換日計時器在換日後 60 秒內才放入的練習任務會被它重讀今日計畫時拿掉（極小，main 上換日前放入的本來就會掉）；e2e 用 `elementsFromPoint` 檢查遮擋，`pointer-events: none` 的東西（toast、XP 浮字）擋住也看不出來。

- [x] **BUG-204** 收起前一天留下的晨間視窗時，BUG-201 的記號記成失敗當天，那一天的日報不出現（#316 獨立 re-review 的 P3，2026-11-28，main 與 #316 之前都一樣）
  - 前一天的「今天的狀態？」沒回答、隔天回到 app，換日計時器還沒檢查（最多 60 秒）就有帳號的雲端資料載入失敗：記號是 `{ at: 'morning', day: 失敗當天 }`，改用訪客時只問晨間狀態，新的一天的日報不會出現。
  - 完成（v1.42.24）：記號的日期取自被收起的晨間視窗的 `data-day`（BUG-203 的 `mountModal()` 記下的；沒有時才用 `eToday()`）。日報的記號不記日期：不論哪一天都從日報問起。
  - 測試：`appShell` 收起前一天的晨間視窗 → 從日報問起；收起今天的晨間視窗 → 只問晨間狀態（對照）。e2e（`bug203-day-watcher-login`）以 `page.clock.setSystemTime` 讓時間過午夜而計時器還沒觸發，再讓載入失敗：在 main 上失敗。mutation：忽略 `data-day`、沒有退回 `eToday()`、晨間視窗優先，全部被測試擋下（另有兩個等價的變異：日報的日期，以及記號沒有日期時 `at === 'report'` 的判斷）。

- [x] **BUG-203** 載入失敗回到登入畫面後，換日計時器把訪客的日報掛在登入畫面上（#315 獨立 review 發現，2026-11-28，main 上原本就有）
  - fail-closed 之後 `state.user` 仍是快取的訪客，`startDayWatcher()` 也還在跑：到了換日時間，`dayCycle.js` 的計時器把訪客的日報掛在登入畫面上，蓋住「以遊客身份繼續」（review 以 Playwright 重現）。
  - 完成（v1.42.23）：只改 `dayCycle.js` 的計時器，不涉及 auth。記憶體裡有使用者而 `#main-app` 隱藏時，計時器不處理換日，也不記下新的一天：app 再顯示（改用訪客，或再登入成功）後的第一次檢查才換日並問。記憶體裡沒有使用者（已登出）時照舊，那一天算看過了。另外，畫面上已經有為今天掛上的 `#daily-report-modal` 或 `#morning-modal` 時不再掛日報：BUG-201 在訪客回來時已經再問，或日報剛關掉、晨間視窗開著（#315 記下的 60 秒時間窗）。`mountModal()` 在每個視窗記下它問的是哪一天（`data-day`），前一天留下沒點的日報或晨間視窗照舊換成今天的日報。BUG-201 的記號也記下收起時是哪一天：之後換了日才改用訪客，從新的一天的日報問起（原本收起的是晨間視窗時只問晨間狀態，那一天的日報就不會出現）。
  - 測試（新的 `dayWatcherHidden.test.js`，每個測試重新載入 `dayCycle.js`、清掉前一個測試的計時器）：app 隱藏時換日不掛日報、不換主題、不重讀今日計畫；app 再顯示後下一次檢查問一次；已登出時照舊；今天的日報已在畫面上不再掛；今天的晨間視窗開著不掛日報；前一天的日報還開著時換成今天的；前一天沒回答的晨間視窗開著時照樣掛日報、關掉後問今天的狀態；今天已回答不問。另補 #315 review 留下的兩個測試缺口（`appShell`）：日報與晨間視窗都開著時失敗，再問的是日報；在登入畫面再失敗一次（畫面上已沒有日報），記號留著、改用訪客時照樣再問；以及收起晨間視窗、換日後才改用訪客，從日報問起。新的 e2e（`bug203-day-watcher-login.test.js`，可登入的 Supabase stub、`page.clock`）實際跑計時器與 BUG-201 兩邊（單元測試裡 `appShell` mock 了 `dayCycle.js`）：登入畫面上不掛日報、改用訪客後只問一次；收起日報／晨間視窗後隔天才改用訪客；前一天的日報在午夜換成今天的。在 main 上前三個失敗，在這個 PR 的第一版上後兩個失敗。mutation：計時器的條件與 `data-day`（8 個變異）、`app.js` 的記號（4 個）全部被測試擋下。
  - 審查（#316）：Codex 沒有問題。獨立 review 沒有 P1／P2，以 Playwright 確認修正有效；依 P3 修正第一版帶進來的兩個退步：前一天留下的視窗擋住今天的日報、收起晨間視窗後隔天改用訪客時那一天的日報不出現（上面的 `data-day` 與記號的日期）。仍留著（main 上原本就有）：計時器只看日報與晨間視窗，`#streak-unlock-modal` 或 Streak Shield 的確認視窗開著時，日報仍會疊在上面（BUG-201 看的是 `DAY_CYCLE_OVERLAYS`，兩邊的清單不同）。

- [x] **BUG-201** 帳號載入失敗時收起的日報，改用訪客後今天就不再問（#313 獨立 review 的 P3，2026-11-28）
  - 快取的訪客開機時日報已出現；之後帳號的 `SIGNED_IN`（另一個分頁或啟動時）載入失敗，fail-closed 收起日報（BUG-141）；這時改用訪客，`bootWithLocalState()` 因為這次開啟已經為這個訪客開過機（BUG-106），只顯示首頁：日報與「今天的狀態？」都不再出現，精力要到下次開啟才重設（review 以真的 supabase-js 重現）。不涉及 auth 流程（只補回畫面上的詢問），接著修正。
  - 完成（v1.42.22）：fail-closed 收起 `dayCycle.js` 的視窗時記下收起的是日報還是晨間視窗（`_dayCycleInterrupted`）；之後同一次開啟的重複開機只在有這個記號、今天還沒問過（`energy.lastResetDate` 不是今天）、畫面上沒有任何 `dayCycle.js` 的視窗時，從被收起的地方再問一次（日報 → 晨間狀態，或只問晨間狀態），並清掉記號；新的一次開機（另一個帳號、登出後）也清掉。沒有記號時重複開機照舊不問（BUG-106）。
  - 測試的 `showDailyReport` mock 改為與真的一樣掛上 `#daily-report-modal`（`appShell`、`appBootSequence`）。測試：失敗後改用訪客日報再出現一次、關掉後問晨間狀態、不重跑連勝與週獎勵；收起的是晨間視窗時只問晨間狀態；換日計時器已掛上日報時不疊；只問一次；另一個分頁已回答（共用的儲存）不問；今天已回答不問；沒有被收起過的重複開機（BUG-106 的帳號路徑，拉回較舊的精力）不問；fail-closed 之後登入另一個帳號，那個帳號的重複開機不問。以 Playwright 實際走一次：登入畫面時日報已收起、改用訪客後日報出現、關掉後出現晨間視窗、回答後今天的精力重設。以 main 的 `app.js` 跑，新測試中 3 個失敗（其餘是不該問的情況，修正前也不問）；12 個改動都會讓測試失敗。
  - 審查（#315）：Codex 沒有問題。獨立 review 沒有 P1／P2；依 P3 把再問一次限縮為 fail-closed 確實收起過的情況（第一版只看「今天沒問、畫面上沒有視窗」，BUG-106 的帳號路徑在回答後被較舊的拉取改回昨天時也會再問，tasks.md 原本寫「不受影響」不正確）；收起的是晨間視窗時只問晨間狀態；補上週獎勵只跑一次、設定畫面開著時不切到登入畫面的測試。仍可能的：換日後 60 秒內才改用訪客時，換日計時器也會再掛一次日報（計時器的 `_lastDate` 在它開始時記下；時間窗很小）。另一個原本就有的同類問題記為 BUG-203。

- [x] **BUG-202** 另一個分頁的訪客流程打斷這個分頁的登入，按鈕停在「登入中…」（#313 獨立 review 的 P3，2026-11-28）
  - 這個分頁停在登入畫面、自己的登入正在載入時，另一個分頁的訪客流程結束 session：#313 的略過分支只忘掉帳號、讓那次載入作廢，沒有還原登入表單，按鈕停在「登入中…」到重新整理。接著修正。
  - 完成（v1.42.22）：那個分支在登入畫面顯示中時呼叫 `showLoginScreen()`（還原按鈕）；顯示著訪客的畫面或設定畫面時不切換。改的是 `onAuthStateChange` 裡 BUG-141 加的略過分支，屬擁有者 2026-11-28 核准的 BUG-141 (A) 的範圍（auth 流程）。測試：登入畫面上被打斷時還原（以 main 的 `app.js` 跑會失敗）、顯示訪客畫面或設定畫面時不切到登入畫面。2 個改動都會讓測試失敗。沒有加上「登入被中斷」的提示（review 的選擇性建議）。
  - #313 review 的第三個 P3 沒有改：兩個分頁的載入結果不同時（另一個分頁之後寫入了同步過的帳號的快取），訪客流程會開到那份快取。要清掉它可能刪掉那個帳號還沒上傳的寫入，風險比這個很少見的情況大。

- [x] **BUG-141** 帳號載入失敗後改用訪客，app 仍以那個帳號同步（TEST-013 檢查 `app.js` 時發現，2026-11-27，main 上原本就有；屬 auth 流程，擁有者 2026-11-28 核准 (A)）
  - 根本原因：登入後雲端資料載入失敗（例如離線或 500），而這台裝置沒有這個帳號的快取時，`loadAndStart()` 回到登入畫面並提示「無法載入雲端資料，請檢查連線後重新整理。」（`app.js` 的 fail-closed return），但 `_currentSession` 仍是那個帳號，Supabase 的 session 也還在，`_showSyncFailure()` 也已設定 `_needsResync`。之後：
    - (a) 按「以遊客身份繼續」：訪客的畫面上方一打開就是**那個帳號**的同步失敗橫幅（線上時也是，來自 `_showSyncFailure()`）；離線時完成紀錄，橫幅是那個帳號的「N 筆待同步」（`_refreshOfflineHint()` 只看 `_currentSession`）。
    - (b) 連線恢復時 `_syncAfterReconnect()` 以那個帳號 `loadFromRemote()`（`_assertOwner` 看的是 Supabase 的 session，所以會通過）；`storage.js` 以帳號的雲端資料取代這台裝置的 `user`、`tasks`、`sessions`、`energy`（本機的 user 不是這個帳號，所以訪客的紀錄與任務不會被合併），訪客在這段期間記下的資料就不見了，畫面也悄悄變成那個帳號。訪客的寫入不會到帳號的雲端（`db.*` 的擁有者檢查會拒絕），只留在以訪客 id 區分的待同步資料裡。
    - (c) 沒有選訪客、停在登入畫面：連線恢復時一樣在背景以那個帳號同步（隱藏的 `#main-app` 後面重畫，橫幅顯示「✓ 已更新」）。
    - (d) 在那個登入畫面再登入同一個帳號：`SIGNED_IN` 因為 `_currentSession` 已是它而被略過，按鈕停在「登入中…」，要重新整理（提示也是這樣說）。
    - (e) 下次打開 app：快取分支的 `getSession()` 拿到那個帳號，以它載入（同 (b)）。
    - 登入另一個帳號時上一個帳號的橫幅已由 BUG-140 收起（#296 review）。
    - 確認方式：寫 TEST-013 時以 `appShell.test.js` 的 mock 暫時測過 (a)(b)，#296 的獨立 review 另外測過 (b)(c)(d)；這些暫時的測試**沒有提交**（會固定錯誤的行為）。資料被取代是依 `storage.js` 的程式碼。
  - 建議（都屬 auth 流程，需核准）：(A) fail-closed return 時忘掉 `_currentSession`（`authOperationGuard.invalidate()`、清掉 `_needsResync` 與橫幅），解決 (c)(d)，並讓這次開啟期間不再以帳號同步；再加上：有帳號 session 時選「以遊客身份繼續」，先結束這台裝置上的 Supabase session（`signOut({ scope: 'local' })`），解決 (a)(b)(e)。這和設定頁的登出不同：不跑 `storage.clearAll()` 與 `signOutProofCleanup()`（快取不是這個帳號的，訪客要用的是這台裝置的本機資料）。注意（#296 第二輪 review）：`signOut({ scope: 'local' })` 會送出 `SIGNED_OUT`（`auth.js` 的 `forgetLocalSession` 註解），`onAuthStateChange` 會因此跑 `handleSignOut()`；這台裝置有本機使用者時，它會跑 `signOutProofCleanup()`、`storage.clearAll()` 並回到登入畫面——正好是不要的。所以要能分辨這次的 `SIGNED_OUT`（例如呼叫前設一個旗標，`handleSignOut()` 看到就只清 `_currentSession`）。(B) 有帳號 session 時不提供訪客，改為「重試」。agent 建議 (A)（訪客本來就只存在本機；要回到帳號就重新登入）。只做 (A) 的第一半（不登出）只能擋住這次開啟期間，下次開啟仍會以帳號載入，所以沒有先做。
  - 改的時候一併確認：`tests/unit/appBootSequence.test.js` 的「帳號載入失敗後改用遊客，設定頁不會沿用該帳號的 id」等測試仍成立。
  - 完成（v1.42.21，(A)）：
    - `loadAndStart()` 的 fail-closed return 改為先忘掉這個帳號（`authOperationGuard.invalidate()`、`_currentSession = null`、收起同步橫幅並清掉 `_needsResync`），不登出：存著的 session 留著，重新整理或再登入會重試。解決 (c)(d)：停在登入畫面時連線恢復不再以帳號同步；再登入同一個帳號會重新載入。
    - 「以遊客身份繼續」時這台裝置還存著 Supabase session（`hasStoredSession()`），先忘掉這個帳號，再只在這台裝置結束 session（`forgetLocalSession()`：刪掉存著的 key 後 `signOut({ scope: 'local' })`，不發請求）；它在這個分頁送出的 `SIGNED_OUT` 以旗標略過（supabase-js 在 `signOut()` 結束前就通知；每個呼叫都先等 client 啟動完成，所以不會排到之後），不跑 `handleSignOut()` 的清資料與回到登入畫面。解決 (a)(b)(e)：訪客不再看到帳號的同步狀態，連線恢復與下次開啟都不再以帳號載入。結束失敗只記警告，訪客照常開機。
    - `forgetLocalSession()` 從 `auth.js` 搬到新模組 `localSession.js`（INFRA-105：SHELL 模組不 import 既有 SHELL 模組的新 export），`auth.js` 的登出改為 import 它，行為不變；`sw.js` 的 SHELL 加上新模組。
    - 測試（`appShell.test.js`）：(c) 連線恢復不同步；(d) 再登入重新載入並開機；(a)(b)(e) 改用訪客只結束這台裝置的 session（不是設定頁的登出）、它造成的 `SIGNED_OUT` 不清資料也不回到登入畫面、訪客照常開機、沒有帳號的待同步、連線恢復不載入；之後真的登出照常處理；結束失敗不擋住訪客；一般訪客不呼叫；同一個帳號有快取時照舊離線開機並在連線恢復後同步；再登入那個帳號、載入還沒完成時改用訪客，那次載入作廢。BUG-140 的一個測試原本檢查載入失敗後橫幅還在，現在失敗當下就收起。修正前 6 個測試失敗（5 個新的、加上改過的 BUG-140 那一個）；開 PR 前以改動原始碼驗證：11 個改動都會讓測試失敗。`appBootSequence.test.js` 的「帳號載入失敗後改用遊客」等測試仍通過，但它們的 jsdom 裡沒有存著的 session，不經過結束 session 的那一段（那段由 `appShell.test.js` 測）。
    - 行為的改變：忘掉之後，SDK 在回到前景與其他分頁啟動時送出的 `SIGNED_IN`（之前因為 `_currentSession` 相同而被略過）會重試載入：連線恢復後回到 app 就會載入成功；仍失敗時再提示一次「無法載入雲端資料」。
  - 審查（#313）：Codex 沒有問題。獨立 review（以真的 supabase-js 2.112.4 確認 `SIGNED_OUT` 在 `signOut()` 結束前送到、不發請求、自動更新不會存回 session）沒有 P1；兩個 P2 已修：
    - 訪客流程送出的 `SIGNED_OUT` 會經 BroadcastChannel 送到其他分頁；其他分頁通常也停在同一個「載入失敗」的登入畫面（每個分頁都會收到登入），它們照一般登出 `clearAll()`，刪掉訪客自己的資料（沒有雲端的副本）。改為 `SIGNED_OUT` 送到沒有 `_currentSession`、存著的是沒同步過的使用者（訪客）的分頁時不清資料；同步過的帳號的快取（快取開機、session 在 `getSession()` 之前失效）照舊清掉，有 `_currentSession` 時也照舊。訪客自己在設定頁登出仍會清（`window.signOut` 直接呼叫 `handleSignOut()`）。
    - 登入已載入成功、還在查 Pro 狀態時按「以遊客身份繼續」，帳號剛存下的資料會被當成訪客的資料顯示（之後每次開啟都是）。改為訪客流程結束的帳號已把資料存在這台裝置時，先比照登出清掉（`signOutProofCleanup()` 與 `clearAll()`），訪客從頭設定。
    - P3：載入失敗回到登入畫面時，前一次快取開機留下的日報、晨間視窗會蓋住登入畫面與訪客按鈕，改為一併收起；「修正前失敗的測試數」與 `appBootSequence` 的說明更正；回到前景會重試記在上面；快取開機以 `TOKEN_REFRESHED` 接上 session 的同類問題（main 上原本就有）記為 BUG-200。
    - 新的測試：訪客的分頁收到另一個分頁的 `SIGNED_OUT` 不清；同一個「載入失敗」畫面的分頁不清；同步過的帳號的快取照舊清；查 Pro 狀態時改用訪客清掉帳號的資料、從頭設定、之後不開機，且它造成的 `SIGNED_OUT` 不再清一次也不回到登入畫面（帳號已同步，只有旗標擋得住）；載入失敗時收起日報。改動驗證：新加的 10 個改動中 9 個會讓測試失敗，剩下的（失敗時也收起佐證照片大圖）多餘，已拿掉（fail-closed 前 `loadAndStart()` 開頭已收起）；原本的 11 個仍全部會失敗。
    - 複查（以真的 supabase-js 確認上面兩個 P2 已修）又找到兩個 P2，已修：
      - 另一個分頁如果正在重新載入那個帳號（回到前景或剛開啟的分頁會重試，網路慢時這次載入還沒結束），它的 `_currentSession` 就是那個帳號，上面的「沒有 `_currentSession`」條件不成立，仍會清掉訪客的資料。改為比較存著的使用者是不是 `_currentSession` 的帳號：存著的是沒同步過、且不是目前帳號的使用者時，不清資料，並忘掉那個帳號（那次載入作廢）。這個分頁顯示著帳號（存著的就是它）時照常登出。
      - 上一輪為了收起日報而呼叫的 `clearDayCycleModals()` 會移除所有 `body > .modal-overlay`，包括從重設密碼連結打開的「設定新密碼」表單：沒有快取的裝置（忘記密碼時常見的新瀏覽器）上載入失敗，表單就不見了。改為只移除 `dayCycle.js` 掛上的那幾個（`#daily-report-modal`、`#morning-modal`、`#streak-unlock-modal`、`.shield-confirm-overlay`；`app.js` 不能 import `dayCycle.js` 的新 export，所以在 `app.js` 列出）。測試的 `clearDayCycleModals` mock 改為與真的一樣移除所有 overlay，再呼叫它就會讓「設定新密碼」的測試失敗。
      - P3：查 Pro 狀態時改用訪客的測試改為檢查傳給 `signOutProofCleanup` 的是那個帳號存著的紀錄；2026-11-28 那段說明裡的編號分法改註明是 agent 的安排；`_guestEndingSession` 旗標在真的 SDK 下多半已由上面的條件涵蓋，仍在訪客開到另一個同步過的帳號的快取時有用，保留。
      - 新的測試：重新載入中的分頁收到 `SIGNED_OUT` 不清、那次載入作廢；顯示著帳號的分頁照常登出；只收起日報類的視窗，重設密碼與忘記密碼的表單留著；`PASSWORD_RECOVERY` 後載入失敗表單留著。改動驗證：這一輪的 9 個改動都會讓測試失敗。
  - 一併做 #302 第三輪獨立 review 的兩個 P3：`tour.test.js` 的 `appendChild` spy 在 `finally` 還原；「剛好貼著上緣或下緣」的測試名稱改為只寫下緣（上緣另有測試）。

- [x] **TEST-034** #325 獨立 review 的 P3：`exportContent.test.js` 還沒擋住的報告細節（2026-12-02）
  - 只改測試。#325 review 對 `export.js` 的改動中，這些在所有 import 它的測試下都不會失敗：
    - 報告明細表的任務名稱沒有跳脫（報告的 HTML 掛在 `document.body` 上，真的瀏覽器裡 `<img onerror>` 會執行；Top 5 的跳脫已有測試，明細表的沒有）。新增：明細表依日期排序、結果是中文、XP 是「+N」（沒有時 +0），名稱跳脫、表格裡沒有 `<img>`。
    - `&` 的跳脫：名字是「A &lt; B」時照樣顯示（沒有跳脫會變成「A < B」）。`"` 的跳脫在文字裡看不出差別（名字、稱號都在文字節點），沒有補。
    - 週圖的排序（原本資料已依日期排好）：資料改為倒序。
    - 「近 12 週」的邊界：84 筆沒有、85 筆才有。
    - 剛好兩頁高的報告不多一頁空白頁（`>` 與 `>=`）：畫布 210×594。
    - 頁首的「Lv.」與範圍標籤；Top 5 的「N 次」與沒有任何名稱時的「暫無資料」；只有上個月有紀錄時才有「上個月」；CSV 的完成、略過、必要、恢復、娛樂等標籤。
  - 一併：`afterEach` 還原測試改過的 `window.URL.createObjectURL`／`revokeObjectURL`，刪掉 `window.html2canvas`／`jspdf`。
  - 改動驗證：上面 17 個改動都會讓測試失敗（`exportContent.test.js` 21 個）。

- [x] **TEST-033** 匯出 CSV 與成長報告 PDF 的內容（`export.js`）的測試（2026-12-02）
  - 依 coverage 選：`export.js` 行 92.5%、分支 64.7%。`exportWeeks.test.js` 測週的標籤與檔名的本地日期、`exportPdf.test.js` 測 CDN 函式庫與選單的月份，CSV 的內容與跳脫、報告的數字與表格都沒有測試。
  - 新的 `exportContent.test.js`（15 個）：
    - CSV：沒有紀錄時提示且不下載；檔案開頭有 UTF-8 BOM（Excel 才讀得出中文；`Blob.text()` 會去掉 BOM，所以看位元組）、標題列、依日期排序、類型（即時／專注）、結果與性質的中文標籤；未知的結果與性質照原樣寫、缺少的欄位留空（沒有日期的排最前）；含逗號、引號或換行的格子加引號、引號變兩個；下載後收回網址、移除連結。
    - 成長報告：總 XP、打卡次數、活躍天數（有 XP 的日子）與連勝（沒有時是 0）；名字與稱號跳脫（`<img>`、`<b>` 不會變成元素），沒有名字時「使用者」；最常打卡 Top 5（次數多的在前、名字跳脫、沒有名稱的不算）；150 筆以內有明細表，超過時改為提示用 CSV；每週 XP 只顯示最近 12 週，紀錄多時標「近 12 週」；沒有日期的紀錄不進圖表；長的報告分成多頁 A4（每頁往上移一頁高）、月份的檔名；所選月份沒有紀錄時提示、不產生 PDF 並關閉；失敗時提示、選單留著、按鈕恢復，畫面外的副本移除。
    - 選單：只開一個；✕ 與點外面關閉（點裡面不會）；選下拉的月份會選「選擇月份」；沒有紀錄時下拉選單是本月；全部時間顯示筆數。
  - 改動驗證：`export.js` 的 40 個改動都會讓測試失敗（第一版留下「沒有連勝時是 0」，已補）。`export.js` 的 coverage 變為行 100%、分支 90.2%。打亂順序 3 個 seed（含另外兩個匯出的測試檔）通過；掃描沒有留下計時器。

- [x] **TEST-032** 頁首（`ui/header.js`）與 V2 獎勵帳本（`personalSpace/v2/rewardLedger.js`）的測試（2026-12-02）
  - 依 coverage 選：`header.js` 分支 40.9%（動態呼吸稱號 `kny_dynamic` 整段沒有測試），`rewardLedger.js` 分支 57.8%。
  - 新的 `headerTitle.test.js`（15 個；`titleBreathing.js` 以 mock 代替，它自己的規則在 `titleBreathing.test.js`）：動態稱號以有效日（凌晨 2 點、換日 5 點時是前一天；使用者自己的換日時間）、等級與連續天數計算，沿用上一次的流派；沒有連續天數或流派時是 0 與 null；還沒有呼吸稱號時用等級的稱號；說明按鈕顯示、按下時開啟這個稱號的說明；只讀不存流派（存由個人頁負責；以 `setItem` 與 mock 的 `saveBreathingFlowState` 都沒有被呼叫確認，#324 review）；一般稱號隱藏按鈕（從動態換回時也是），沒有模板時是 rpg；等級與 XP；沒有名字時「使用者」與「?」；能量條 60% 以上、30% 以上與以下三種顏色，文字是能量本身（不是百分比）；沒有上限時以 100 計；沒有使用者時不動；頁首缺少頭像、名字、稱號或能量元素時照樣顯示等級與 XP。
  - 新的 `rewardLedgerEdges.test.js`（13 個；`personalSpaceV2Rewards.test.js` 經 reconciler 測整體規則，這裡單獨測帳本）：建立獎勵需要來源、類型與鍵；金額不是數字時是 0、沒有時間時是獎勵起點；Session 獎勵的時間依序取 Session 的（`occurredAt` 優先於 `completedAt`）、原始（資料庫）紀錄的、日期的午夜、起點（或傳入的起點）；隱藏屬性依層級（預設 ordinary）分開；另一個規則版本給出另一個 id；指紋讀原始紀錄的 camelCase 或 snake_case 欄位，結果與直接的欄位相同；重複的獎勵：沒有 id 或不是陣列的略過，已撤銷的那份優先，否則較早的那份；重複的墓碑取較早的、沒有 id 或來源的略過；獎勵墓碑的時間與原因、來源墓碑會擋住那個來源的所有獎勵且 id 會跳脫；摘要略過未知的隱藏屬性、金額不是正數的解鎖、未知類型與已撤銷的獎勵（`rewardCount` 只算有效的），隱藏屬性沒有 `statKey` 時讀鍵；獎勵墓碑沒有指定規則版本時取那個獎勵自己的。
  - 審查（#324）：Codex 沒有問題。獨立 review 一個 P2：「只讀不存流派」的測試比較前後的 `localStorage`，但 `beforeEach` 沒有清，之前的測試已存過同樣的值，每次重畫都存一次也看不出來（單獨跑才會失敗）。改為 `beforeEach` 清掉 `localStorage`，並確認 `setItem` 與 `saveBreathingFlowState` 都沒有被呼叫。P3（一併做）：能量文字以上限 150 確認是能量本身；`occurredAt` 優先；指紋也以 camelCase 的原始紀錄確認；墓碑取獎勵自己的規則版本；「不是陣列」改用物件與數字（字串原本就迭代不出東西）；摘要加入已撤銷的獎勵。review 列出的這 9 個留下的改動現在都會讓測試失敗。review 也確認了兩個等價的改動（`reversedAt` 只由 reconciler 的 `stableReversalTime` 寫入，都是 ISO 或資料庫時間）與四個沒有使用的 export。
  - 改動驗證：兩個檔案 34 個改動中 32 個會讓測試失敗。留下的 2 個（重複時「已撤銷的優先」的兩行各自拿掉）與原本等價：其後的時間比較字串以 `reversedAt|…` 開頭，ISO 時間的數字排在空字串後的 `|` 之前，已撤銷的那份本來就會勝出。
  - 記下（沒有改程式）：`rewardLedger.js` 的 `reverseRewardsForSource`、`makeRewardId`、`appendUniqueRewards`、`getActiveRewards` 沒有任何程式使用（reconciler 自己組墓碑），所以沒有補測試；要不要刪掉留給之後整理。
  - 一併處理 #323 review 的兩個 P3：`sessionFlowRules.test.js` 的 `beforeEach` 註解寫明 vitest 5 的 reset 會恢復 `vi.fn(impl)` 的預設；立即完成的連續天數測試名稱改為「10 天：×1.04」（×1.12 的上限是 engine 的行為）。

- [x] **TEST-031** #322 獨立 review 的 P3：`sessionFlowRules.test.js` 還沒擋住的規則（2026-12-02）
  - 只改測試。#322 review 對 `sessionFlow.js` 的改動中，這些在所有 import 它的測試下都不會失敗：
    - 連續天數加成（最多 ×1.12）：立即完成與專注都忽略 `streakDays` 時（所有測試的連續天數都是 0）。新增兩個測試：立即完成照加成；專注的加成在時間倍率之前。
    - 紀錄的欄位：拿掉 `value`、`taskNature`、`resistance`（每日報告、V2 獎勵、匯出與資料庫都會讀），改掉 `taskEmoji`／`taskIconImg` 的預設或 `streakMultiplier: 1`。新增一個以 `toEqual` 比對整筆專注紀錄的測試，以及立即完成時帶上任務的 emoji 與圖示（或預設）。
    - 今天的娛樂分鐘：一律當作 0 時（原本今天的 30 分鐘未滿 60，算不算都一樣）。同一個測試再加上今天的 40 分鐘，超過 60 後增加的能量變少。
    - 沒有能量數字時從 0 算：改成從 50 算時（原本 +150 兩者都到 100）。改為先 +30（得 30），再 +150（到上限 100）。
  - 一併：能量不低於 0 的測試改用有效的阻力值（1.4，原本是不存在的 3）；`beforeEach` 改用 `vi.resetAllMocks()` 並重設預設行為（`clearAllMocks` 會留下沒用到的 `*Once`）。
  - 改動驗證：上面 11 個改動都會讓測試失敗；TEST-030 的 18 個仍是 16 個失敗、2 個等價。
  - TEST-030 的說明「娛樂只算今天之前的娛樂分鐘」與「沒有能量數字時以 0 計」原本測得不完整（#322 review），由這一項補上。

- [x] **TEST-030** 完成任務的規則（`sessionFlow.js`）的測試（2026-12-02）
  - 先跑 coverage 選目標（全套行 92.2%、分支 81.7%）：最大的缺口 `personalSpace/idleWindow/editorRuntime.js`（33%）照 TEST-014 的判斷不補（只在切回 legacy 時使用）；`platform/notifications.js`（0%）沒有任何地方 import，不補。`sessionFlow.js`（行 88.8%、分支 74.5%）是完成任務與撤銷的核心，而每天 3 次、B 級的每日上限等規則沒有直接的測試。
  - 新的 `sessionFlowRules.test.js`（23 個；`sessionFlowSettlement.test.js` 測的是另一個分頁換帳號、重複、刪除紀錄與 V2 帳本的安全性，這裡測規則；預期值用真的 `engine.js` 算，固定的是 `sessionFlow.js` 怎麼組合規則，不是公式）：
    - 立即完成：找不到任務或沒有使用者時不做事；同一個任務每天最多 3 次（無效的、別天的、別的任務不算）；B 級只給到每日上限剩下的（無效的與昨天的 XP 不算），之後 0 XP 且不算產出、顯示「完成」；不是 B 級不設上限；立即的恢復與娛樂以 15 分鐘計能量，娛樂只算今天之前的娛樂分鐘；能量不超過上限、不低於 0（記下實際變動）。
    - 專注：XP 依分鐘數乘上倍率（最多 4 倍），B 級的上限在倍率之後；無效的沒有倍率、不扣能量、不算產出、顯示「無效 0 XP」、警告的震動、不給佐證照片；恢復依分鐘數給能量；記下開始時間（由經過的秒數）與筆記，700 ms 後才給佐證照片；沒有筆記時沒有 `note`。
    - 完成之後：升級在 600 ms 後才顯示（含稱號）、沒升級不顯示；`app.js` 設定的徽章更新在完成與撤銷後都會跑；沒有能量數字時以 0 與上限 100 計。
    - 撤銷：找不到或取消確認時不做事；之前（沒有精確變動）的紀錄：退回消耗（不超過上限）、扣回增加（不低於 0）、XP 不低於 0；之後兩個檢查點寫入失敗仍完成撤銷；雲端確認後清掉紀錄，V2 世界沒存成時改為記下確認；訪客沒有刪除紀錄、照片只刪這台裝置的；這台裝置沒有登入的 session 時不刪雲端的照片。
  - 改動驗證：`sessionFlow.js` 的 18 個改動中 16 個會讓測試失敗。留下的 2 個與原本等價：時間倍率的條件拿掉「是任務」（不是任務的基本 XP 本來就是 0）或「不是無效」（無效的倍數是 0）。打亂順序 3 個 seed 通過；掃描（`pendingTimers.config.js`）沒有留下計時器。
  - 一併處理 #321 review 的兩個 P3：`appShell.test.js` 的那個測試最後跑完 260 ms；TEST-029 裡 `homeInteractions` 的 `afterEach` 維持原樣的理由更正。

- [x] **TEST-029** 打亂順序時才留下、會讀全域的兩個計時器（#314 獨立 review 找到，2026-12-02，main 上原本就有）
  - 和 TEST-027／028 同一類（照預設順序時它們在之後的測試裡觸發，所以預設順序的掃描看不到）：
    - `settings.test.js` 的「locked theme cards…」（約第 206 行）：`settings.js` 以 `goToProCard({ navigate: false, delayMs: 50 })` 留下 `proNav.js` 的 50 ms `window._scrollToProCard?.()`；seed 3、8、13 時檔案結束仍在等。
    - `appShell.test.js` 的「鍵盤編輯中…」（約第 923 行）：`app.js` 約第 761 行的 260 ms 計時器讀 `document.documentElement`；seed 8 時檔案結束仍在等。
  - 一併考慮（#314 review 的 P3，選擇性）：`homeInteractions.test.js` 的 `afterEach` 以 `vi.runOnlyPendingTimers()` 跑完等著的，現在多了 Orbit Window 的 `startRuntime`（真的載入 Pixi，`Application.init` 失敗後被丟棄）與 `remindWindow` 的邊界計時器（把假時鐘往後跳約 1.5 小時並重畫 Orbit Window）；沒有出錯也不影響斷言，但可改為只前進 50 ms 再 `vi.clearAllTimers()`；檔案裡各測試自己的 `vi.useFakeTimers()` 也已多餘。
  - 完成（只改測試）：
    - `settings.test.js`：那個測試改用 fake timers，並確認 50 ms 後才捲到 Pro 卡片（`window._scrollToProCard` 換成 spy；之前沒有檢查）。把 `settings.js` 的 50 ms 改成 0 時這個測試會失敗。
    - `appShell.test.js`：那個測試在開機後改用 fake timers（和上一個「離開 260 ms 後取消」的測試一樣；`afterEach` 本來就 `vi.useRealTimers()`）。TEST-030 一併讓它最後跑完 260 ms（#321 review 的 P3：否則 `<html>` 上的 `keyboard-editing` 會留到之後的測試；沒有測試依賴它）。
    - `homeInteractions.test.js` 的 `afterEach` 不改：跑完等著的計時器會把拖曳留下的模組狀態（`wasDragging` 等）在測試之間歸位；只前進 50 ms 再清掉也一樣會跑到每個拖曳的 50 ms 歸位（#321 review 試過，打亂順序也通過），兩者都可以，維持原樣是因為較簡單、現在也沒有出錯或影響斷言（#321 review 更正原本「可能讓狀態留到下一個測試」的理由）。各測試自己的 `vi.useFakeTimers()` 雖然多餘，但無害，也標明那個測試要用 fake timers，留著。
  - 驗證：兩個檔案通過（190 個）；這兩個檔案以 5 個 seed 打亂順序，掃描不再列出這兩個計時器；全套以 3 個 seed（3、8、13）打亂順序都通過（2506 個），掃描只列出已知無害的（`feedback.js`、`proofSheet.js`、`settings.js` 的 `focus()` 與卡片強調、`proofCloud.js`、`remindWindow.js`、`pixiSceneRuntime.js`）。

- [x] **TEST-028** 其他單元測試留下的計時器，在 jsdom 拆掉後觸發會讀不到 `window`（TEST-027 掃描時發現，2026-11-28，main 上原本就有）
  - 和 TEST-027 同一類：測試結束時仍在等的真計時器。不讓出 event loop 的測試（同步或只用 microtask）留下的計時器要等整個檔案跑完才有機會觸發；不論長短（0 ms 也一樣）都可能在 jsdom 拆掉之後才觸發，callback 讀到已被移除的全域變數時 vitest 回報 unhandled error，整個 `test` job 失敗（測試本身都通過）。
  - 會讀全域、可能出錯的（掃描找到）：
    - `app.js` 完成設定後的 `setTimeout(() => window.startTour(), 600)`：`appBootSequence.test.js` 的 7 個（`PRO-014Q Q6`、`HW-112D` 兩組），另外「初始設定只更新表單欄位…」（`app boot sequencing`）1 個：照預設順序它在之後的測試裡觸發、載入真的 `tour.js` 開始導覽，所以掃描看不到；打亂順序時 12 個 seed 有 10 個在檔案結束時仍在等（#314 獨立 review 找到）。
    - `home.js` 拖曳結束的 `window._isDragging = false`（50 ms）：`homeInteractions.test.js` 的 8 個；同一個檔案的 `orbitWindow.js` 延後啟動（0 ms，讀 `document.hidden`，#312 review 指出）1 個。
    - `proNav.js` 的 `window._scrollToProCard?.()`（300 ms）：`profile.test.js` 的 1 個。
  - 修正（只改測試）：
    - `appBootSequence.test.js`：完成設定的三組 describe（含 `app boot sequencing`，#314 review）以 fake timers 取代 `setTimeout`，每個測試後清掉（`fakeTimersForSetup()`）；`flush()` 與等 jsdom 的 `FileReader` 的那一處改用檔案開頭留下的真 `setTimeout`。
    - `homeInteractions.test.js`：`beforeEach` 一律 `vi.useFakeTimers()`（`afterEach` 本來就把等著的跑完，原本的註解也提到拖曳的 50 ms 可能還在真計時器上）。
    - `profile.test.js`：鎖住的模板導到 Pro 卡片的測試改用 fake timers，並確認 300 ms 後才捲到 Pro 卡片（之前沒有檢查）。
  - 掃描工具提交為 `tests/support/pendingTimers.config.js`（不在 CI，用法見檔頭）：`setTimeout` 由 `pwa/js/` 直接呼叫、檔案結束時還沒觸發也沒清掉的，連同建立它的測試列出。照預設順序，修正後全套剩下的都只動已拿到的元素（toast、同步橫幅、sheet、卡片的強調、`settings.js` 的 `focus()`）、時間長到不會在測試期間觸發（`proofCloud.js` 的重試 600 s 與下載逾時 20 s；`remindWindow.js` 的下一個邊界通常是幾小時，但時間剛好在邊界前時最短約 1 s，callback 會讀 `document.activeElement`；review 觀察到 `afterAll` 之後 worker 最多再活約 200 ms，風險很低），或是 0 ms 且直接 return 的 `pixiSceneRuntime.js` 的 `destroy`。打亂順序時另有兩個會讀全域的（main 上原本就有，記為 TEST-029）。
  - 驗證：三個檔案與全套單元測試通過；三個檔案以 3 個 seed 打亂順序通過；掃描在這三個檔案不再列出任何計時器（`appBootSequence.test.js` 另以 6 個 seed 打亂順序確認；拿掉 `app boot sequencing` 的那一行時 seed 3、8 會列出導覽的計時器）。掃描只看得到檔案結束時還在等的，在之後的測試裡觸發的看不到，所以檔頭建議也以幾個 seed 打亂順序跑。
  - 審查（#314）：Codex 沒有問題。獨立 review 一個 P2（上面的第 8 個導覽計時器，已修）；P3：掃描工具的檔頭補上「0 ms 也可能在拆掉之後觸發」、「也以打亂順序跑」、「不追蹤 `setInterval`」；`remindWindow` 的說明改正；打亂順序時的兩個與 `homeInteractions` 的 `afterEach` 記為 TEST-029。review 另外確認：`homeInteractions` 的日期都經 mock，改用 fake timers（含 `Date`）不影響測試，未來時鐘 4 個時間都通過；`realSetTimeout` 在 setupFile 之後取得；`window.setTimeout` 與 `globalThis.setTimeout` 是同一個；改動驗證（`proNav.js` 的 300 ms 改 0／301、`profile.js` 的 800 ms 改 0／799／801）都會讓測試失敗。
  - 一併處理 #312 review 的 P3：TEST-019 的說明（兩次啟動是固定的、「59 次有 1 次」量的是什麼、review 沒有重現那 5 次）；TEST-027 的測試固定 800 ms 的延遲。

- [x] **TEST-027** `profileActions.test.js` 留下的計時器讓 #312 的 `test` job 失敗（2026-11-28，main 上原本就有）
  - 現象：2447 個測試都通過，但 vitest 回報 1 個 unhandled error：`ReferenceError: document is not defined`，在 `pages/profile.js:760` 的 `Timeout._onTimeout`，來自 `profileActions.test.js`。
  - 根本原因：「does not draw Profile over the page shown when the sync ends (BUG-138)」以真的計時器跑，名稱同步成功後 `profile.js` 排了 800 ms 後關掉視窗的 `setTimeout`（callback 讀 `document.body`）。檔案在 800 ms 內跑完時 jsdom 已拆掉，計時器之後才觸發。以 TEST-028 的掃描確認：這個檔案只留下這一個會讀全域的計時器。
  - 修正（只改測試）：這個測試改用 fake timers，最後把 800 ms 跑完，並確認視窗關掉、另一頁仍不被 Profile 蓋掉。掃描確認不再留下；全套單元測試與打亂順序都通過。
  - 其餘同類的計時器見 TEST-028。#312 review 的 P3（TEST-028 一併做）：視窗若立刻關掉測試仍會通過，改為 799 ms 時還開著、800 ms 時關掉（「saves, says it synced, and closes after 800 ms」同樣）；改成立刻關掉時這 2 個測試都會失敗。

- [x] **TEST-019** `hw112c2-cloud-proof` 的 e2e 偶爾在重新載入後失敗（TEST-018 跑 e2e 時發現，2026-11-27，main 上原本就有）
  - 現象：`page.reload()` 之後等到 `#main-app` 出現就 `scrollIntoViewIfNeeded()` 那一列，偶爾得到 `Element is not attached to the DOM`（本機 6 個 worker 時 60 次、90 次各失敗 1 次，都在第 116 行）。CI 會重跑一次，所以沒有擋住合併。
  - 根本原因（以暫時的探針確認，沒有提交）：這個測試每次開啟都啟動兩次——快取的使用者先畫出首頁，之後 `SIGNED_IN` 跑 `loadAndStart()`，它的 `showMainApp()` 再畫一次首頁（BUG-106 認為再顯示一次無害），那一列被換掉。兩次是固定的（#312 review）：supabase-js 2.112.4 把啟動時的 auth 事件留到啟動完成才送（`_pendingInitNotifications`），而且排在 `getSession()` 之前，所以 `SIGNED_IN` 一定先到、先設定 `_currentSession`。這個測試的使用者沒有 `trialStartedAt`，`loadAndStart()` 先等 `start_trial`（REST 回 500）才畫，所以第二次畫出**總是**在「同步暫停」橫幅之後的另一個 task（review 的探針以 DOM 變動的順序記錄：沒有 `trialStartedAt` 時 120 次都是）；只等橫幅（原本的建議）不夠。原本的失敗之所以少見，是這次重畫要剛好晚於測試自己找到那一列（`start_trial` 回應的時間）；agent 的探針記到的「59 次有 1 次」量的就是這個，不是重畫在橫幅之後的比例。
  - 修正（只改測試）：測試的使用者加上 `trialStartedAt`（60 天前；登入過的帳號都有，已過期所以不是 Pro），`goto` 與 `reload` 之後都先等同步橫幅變成 `sync-error`（`bootSettled()`）再找那一列。兩條路徑都以這個橫幅結束，而 `loadAndStart()` 的重畫與橫幅在同一個 task 裡（中間沒有 await），之後不會再換掉那一列；快取路徑先設定 `_currentSession`，之後的 `SIGNED_IN` 會被略過。
  - 驗證：探針（橫幅之後首頁是否再被畫）300 次開啟都沒有；修正後的測試 6 個 worker 跑 300 次都通過。另一次 150 次的探針有 5 次失敗，當時沒有留下記錄，重跑同樣的 150 次沒有失敗，原因不明（見 PR 說明）。#312 的獨立 review 另外跑了 180 次（都通過）與 420 次探針（有 `trialStartedAt` 時重畫都和橫幅在同一批 DOM 變動裡，4 倍 CPU 節流下也是），也沒有重現那 5 次。
  - 快取路徑先拿到 session（`SIGNED_IN` 被略過）的情況依程式碼也成立，但這個測試走不到（見上面的固定順序）。

- [x] **TEST-026** #310 第二輪 review 的 P3：`dropConnection()` 的兩個分支沒有測試（2026-11-27）
  - 只改測試，`proofCloud.test.js` 新增 2 個：(1) 慢的寫入先拿到連線 1、等資料時連線 1 無聲失效，另一張照片已換上連線 2，之後那個寫入在連線 1 上失敗——連線 2 照樣使用（不再打開第三個），只留一個打開的連線；(2) 讀取在正常的連線上出錯（不是失效）時那個連線會關掉，不會留著。拿掉「只清目前的連線」、讀取或寫入改回不關閉也不檢查的 `dbPromise = null`，都會讓測試失敗；打亂順序 6 個 seed 通過。
  - 一併把 #310 記下的誤名測試改名為「讀取時打開失敗，同一張照片寫入時照樣存進快取」。

- [x] **BUG-154** 快取打不開一次後，登出沒有刪掉這台裝置上的雲端照片（#309 獨立 review 找到，2026-11-27，main 上原本就有）
  - `proofCloud.js` 的 `openDb()` 把打開失敗（error、blocked、丟出例外）的結果留到這次開啟結束：之後的讀寫都略過，登出與每次同步的清理（`deleteCached()`）也直接跳過。例如：前一次開啟時存了照片，這次第一次打開失敗，接著登出，下一次打開時那張照片仍從這台裝置的快取顯示（不用下載）。佐證照片屬個人資料，共用裝置上應在登出時刪掉。另外，連線無聲無息失效（沒有 close 事件）時讀寫都會失敗，但不會重新連線，已在快取的照片要重新下載、新的也存不進去，直到下次同步或登出。
  - 完成（v1.42.20）：打開失敗不再留住（下一次使用重新打開）；`deleteCached()` 拿不到連線時再試一次（原本只在交易失敗時重試）；讀或寫快取失敗時丟掉連線，下一次重新打開。不涉及 schema 或 auth。
  - 測試（`proofCloud.test.js`）：打開失敗過一次後登出仍刪掉、登出時那一次打開失敗再試一次、讀取時打開失敗，同一張照片寫入時照樣存進快取（TEST-026 改的名稱）、連線無聲失效後重新連線。在 main 的程式上這 4 個都失敗；拿掉「不留住失敗」、刪除不重試、讀取失敗不丟掉連線，都會讓測試失敗。寫入失敗時也丟掉連線是多一層保險（下一次讀取已會重新連線），拿掉它測試看不出差別。
  - #310 review 的 P3（這個 PR 自己帶進來的）：讀寫失敗時把連線丟掉卻沒有關掉，而且即使已經換成新的連線也會被清掉：寫入一直失敗（例如空間不足）時每次都留下一個打開的連線；打開被擋住、放棄後又成功的連線也一直開著。改為 `dropConnection()`：關掉失敗的那個連線，只有它還是目前的連線時才清掉；放棄後才成功的連線直接關掉。測試：寫入一直失敗時最多留一個打開的連線、晚到的成功會被關掉（在前一版 95a3722 上這 2 個失敗）。拿掉 `close()` 會讓整個檔案卡住（之後的測試刪不掉資料庫）；「只清目前的連線」保護的是舊連線晚失敗、已有新連線的情況，沒有測試（拿掉看不出差別）。測試名稱「打開失敗後，下一張照片照樣存進快取」實際是同一張照片（讀取時打開失敗、寫入時打開），TEST-026 改名。
  - 一併處理 #309 的 P3：瀏覽器關掉資料庫改用 fake-indexeddb 的 `forceCloseDatabase()`（真的關掉並送出事件，不是手動呼叫 `onclose`）；`getSession()` 出錯的測試確認真的呼叫了、而且不會被記成「找不到」（之後照樣再要求）。

- [x] **TEST-025** 雲端佐證照片（`platform/proofCloud.js`）在這台裝置的快取（IndexedDB）沒有或打不開時（2026-11-27）
  - 只改測試，`proofCloud.test.js` 新增 7 個：沒有 IndexedDB 的瀏覽器、打開時丟出例外（例如私密瀏覽）、打開失敗（error、blocked）時照樣下載並顯示、只留在記憶體（已載入的不再要求、重新開啟後重新下載）；讀寫快取出錯時照樣顯示；瀏覽器關掉資料庫（iOS 記憶體不足）後下一次重新打開；取得 session 出錯時不下載。改動驗證：拿掉打開失敗時的 `resolve(null)`（會卡住）、不處理 error／blocked、關掉後不重開、讀取出錯時丟出、已載入仍要求，都會讓測試失敗；拿掉「沒有 IndexedDB」的檢查與原本等價（同一個 try 會接住）。

- [x] **TEST-024** #307 review 的兩個 P3（2026-11-27）
  - 只改測試。`<canvas>` 轉 JPEG 的測試以 `expect.objectContaining({ width: 4, height: 3 })` 檢查 `drawImage` 的第一個參數，4×3 的 canvas 本身也符合，改成畫 canvas 也會通過；改為確認是 bitmap 本身。雲端刪除丟出例外的測試改為確認完全沒有警告（之前比對訊息文字，改了措辭就會悄悄通過）。改成 `drawImage(canvas, 0, 0)`、拿掉刪除的 catch，都會讓測試失敗。

- [x] **TEST-018** 導覽在手機上的情況、教學任務與刪掉的任務的紀錄上傳（2026-11-27）
  - 與另一個工作階段的 TEST-014（#298，導覽、DOM 動作、auth 包裝與 utils 的測試）同時進行，兩邊都寫了 `tour.test.js`，也都用了 BUG-142～144、TEST-014～015 的編號；之後它又開了 #301（TEST-016），接下來可能用 BUG-147、TEST-017。合併 main 時本項改用 TEST-018、BUG-150～152、TEST-019（跳過的號碼留給另一個工作階段），導覽的測試以 #298 的 `tour.test.js` 為準，只加上它沒有的（BUG-152）。
  - `tour.test.js`（BUG-152）：目標在第一屏以下時先捲到中間再聚光與放提示框（以教學任務卡走第 2 步）；目標在上方之外也捲回來；已在畫面裡或剛好貼著下緣不捲；沒有 `scrollIntoView` 時聚光到畫面下緣為止；晨間視窗關掉才開始（其他畫面變化不算）；等待中再開始只有一組；進行中晨間視窗出現又重新開始時先收起。`storage-mapping.test.js`（BUG-150、148；supabase 的 mock 像 Postgres 一樣拒絕不是 uuid 的 `task_id`）；`tests/integration/storage.test.js` 的 `insertSession` 測試原本用 `taskId: 't1'`，改為 uuid。
  - 開 PR 前以改動原始碼驗證：`tour.js` 的 10 個改動、`storage.js` 的 11 個改動都會讓測試失敗；#302 review 的修正另外 23 個改動中 22 個會失敗，剩下的（只以 id 辨認教學任務）等價：教學任務的 id 一定是 `'tour-task'`。
  - 一併做 #296 第二輪 review 的 P3：`loadAndStart()` 換帳號時收起佐證照片大圖的那一行原本沒有測試（main 上就是如此），`appShell.test.js` 補上（另一個帳號登入時收起、同一個帳號早到的 `SIGNED_IN` 不收）；BUG-141 的建議補上 `signOut({ scope: 'local' })` 會觸發 `handleSignOut()` 的注意事項。
  - 沒有改的兩個小地方：同一天第二次走導覽時，教學任務今天已有次數標記，第 3 步一出現就前進（只停 600 ms）；教學任務卡顯示「+10 XP」，實際只有 1 XP（每日上限 1）。

- [x] **BUG-150** 完成導覽的教學任務後，那筆紀錄永遠上傳不了（TEST-018 檢查導覽時發現，2026-11-27，main 上原本就有）
  - 教學任務的 id 是 `'tour-task'`，完成它的紀錄以這個 `taskId` 上傳；`sessions.task_id` 是 uuid（`pwa/db/001_schema.sql`），每次都被拒（`invalid input syntax for type uuid`，以本機 PostgreSQL 套用 repo 的 migration 確認）。這筆紀錄一直是待同步，每次同步後都顯示「同步暫停 · 1 筆待同步」。所有在登入狀態下完成導覽的新使用者都會遇到（以 Playwright 實際走一次確認紀錄的 `taskId` 是 `'tour-task'`）。另外，導覽進行中若存了任務清單（首頁拖曳、編輯任務），教學任務會被存進去並以 `'tour-task'` 上傳，任務的待上傳資料從此每次都失敗，整個同步（拉取之前會先推送）都會失敗。不涉及 auth／schema，接著修正。
  - 完成（v1.42.19）：`db.insertSession()` 上傳不是 uuid 的 `taskId` 時改為 `null`（這種 id 不可能對應到雲端的任務；已經卡住的會在下次同步補上）；`storage.saveTasks()` 不存、不上傳教學任務（`isTutorial`，它只存在記憶體裡）。本機的紀錄在下一次拉取之前仍保留 `'tour-task'`（首頁的次數標記以它計算）；拉取後以雲端的那一列（`task_id` 為 null）為準，影響只有同一天重新走導覽時看不到原本的次數標記（教學任務每日上限 1 XP）。沒有新增 export（INFRA-105）。測試：教學任務的紀錄只上傳一次、`task_id` 為 null，完成後不再待同步；包含 uuid 但不是 uuid 的 id 也是 null；任務清單與待上傳資料不含教學任務，從記憶體拿掉它也不會要求刪除。既有的「Session 補傳」測試原本用不是 uuid 的 id，在新的 mock 下修正前會失敗。
  - 審查（#302）：獨立 review 的 P2：1.42.19 之前已經把教學任務存進任務清單的裝置（導覽中拖曳或編輯任務），待上傳的任務快照仍有 `'tour-task'`，拉取前的推送每次都失敗，卡住的紀錄也補不上。改為 `upsertTasks()` 不送教學任務、`deleteTasks()` 不送它的 id（它不可能是資料庫裡的一列），快照可以送出並清掉，下次同步就恢復。P3：設定頁編輯任務時會拿掉 `isTutorial`，所以也以 id（`'tour-task'`）辨認教學任務。測試（supabase 的 mock 對任務的 upsert 與刪除也像 Postgres 一樣拒絕不是 uuid 的 id）：舊快照的拉取成功、卡住的紀錄補上；快取還有教學任務時存檔只刪真的被移除的任務；設定頁編輯過的教學任務不存也不送。

- [x] **BUG-151** 離線時完成任務再刪掉它，那筆紀錄永遠上傳不了（TEST-018 檢查同步時發現，2026-11-27，main 上原本就有）
  - `sessions.task_id` 參照 `tasks(id)`。離線時完成任務 X、再刪掉 X：連線後 `loadFromRemote()` 先推送任務的刪除，再補傳那筆紀錄，`task_id` 已不存在而被外鍵擋下（以本機 PostgreSQL 確認），每次都一樣。不涉及 auth／schema，接著修正。
  - 完成（v1.42.19）：`db.insertSession()` 遇到 `task_id` 的外鍵錯誤（`23503`，訊息或細節提到 `task_id`），而且這台裝置上這個帳號的任務清單已沒有這個任務時，以 `task_id: null` 再送一次（與之後才刪任務時資料庫的 `ON DELETE SET NULL` 相同）。任務還在這台裝置上（只是還沒上傳）時不重送，等它上傳；這台裝置是另一個帳號、或沒有任務清單時也不重送。測試：刪掉的任務重送一次且只有 `task_id` 不同；還在的任務、另一個帳號、沒有清單、profile 的外鍵錯誤、權限錯誤都不重送；只在細節提到也算；重送也失敗時丟出那個錯誤、不送第三次。
  - 審查（#302）：P3：判斷「這台裝置已沒有這個任務」原本只看快取的任務清單；快取寫入失敗（空間不足）而上傳仍送出那個任務時會誤判。改為待上傳的任務快照裡有它也不算刪掉。另補一個經由 `loadFromRemote()` 補傳的測試，既有的 HW-110 補傳測試改用 uuid 的 `taskId`（原本會走到 BUG-150 的 null）。

- [x] **BUG-152** 新使用者導覽在手機上看不到要點的教學任務卡，且疊在「今天的狀態？」上面（TEST-018 以 Playwright 實際走一次時發現，2026-11-27，main 上原本就有）
  - 以真的 app（訪客、建立 profile）在 375×667、390×844、430×932 量：教學任務卡（維持／必要區）在畫面頂端以下約 1150–1190 px，第 2 步量到的聚光在畫面外、高度 0，整個畫面變暗，提示寫「點擊這個任務小卡 👇」卻看不到卡片；使用者捲動時聚光（`position: fixed`）也不會跟著。另外建立 profile 後 `showMorningModal()` 與 600 ms 後的導覽同時出現，導覽疊在還沒回答的晨間視窗上。不涉及 auth／schema，接著修正。
  - 完成（v1.42.19，只改 `tour.js`）：要聚光的元素不完全在畫面內時，先把 `#content` 捲到它在中間再量（#302 review 後不用 `scrollIntoView()`，見下）；`#morning-modal` 還在時等它關掉才開始（新的開始會取代還在等的那一次，並先收起畫面上的導覽）。以 Playwright 再走一次：回答晨間視窗前沒有導覽；第 2 步卡片在畫面中間（390×844：364–484 px）、聚光 132 px 高；加入計畫、完成、前進到週回顧都正常，任務清單沒有存進教學任務。仍未處理：使用者自己捲動時聚光不跟著（目標已在中間，通常不需要捲）。
  - 審查（#302）：Codex P2：等待晨間視窗時登出，`handleSignOut()` 收起晨間視窗，導覽就在登入畫面上開始。已改為晨間視窗關掉時 `#main-app` 已隱藏就不開始、也不再等（測試：等待中登出不開始、之後再顯示也不開始；回答後照常開始）。獨立 review 的 P2：`scrollIntoView()` 會捲動每一個能捲的上層元素；app 外框比視窗高時（`appHeight.js` 加上下方安全區，例如舊的 iOS 透明狀態列圖示），連 `overflow: hidden` 的根元素也被捲動、header 被切掉且沒有東西捲回來（review 以 Playwright 把外框加高 34 px 重現）。改為只調整 `#content` 的 `scrollTop`，不在 `#content` 裡的目標（header、底部導覽列，本來就固定在畫面上）不捲。複查的 P2：「已在畫面上」原本比的是視窗，被 header 或底部導覽列蓋住的卡片不會捲（430×932 第 3 步的計畫卡只露出約 24 px，聚光落在 header 上，點了不會前進）；改為比 `#content` 的範圍，並補上被 header、底部導覽列蓋住與剛好貼著邊緣的測試。P3：「等待中再開始一次」的測試改為檢查只畫一次（原本拿掉取消前一次等待也會通過）。沒有改：沒有登出而直接換帳號時，前一個帳號的晨間視窗被新帳號的取代，回答後導覽會為新帳號開始（很少見）；main 上原本就有的兩點——導覽顯示時登出，導覽留在登入畫面上；從設定頁重新開始時，第 2 步在頁面滑入的動畫中量位置（聚光差十幾 px）。

- [x] **TEST-023** #306 review 的 P3：`proofSync.test.js` 的隔離與斷言（2026-11-27）
  - 只改測試。(1) `beforeEach` 改用 `vi.resetAllMocks()`（`clearAllMocks()` 不清掉排隊的 `*Once`，失敗的測試會把它交給下一個）、`afterEach` 加上 `vi.restoreAllMocks()`（Storage／canvas 的 spy 在測試中途失敗時也會還原）。(2)「上傳丟出例外」確認真的有送出，並經過佇列確認之後仍在等待。(3) 雲端刪除丟出例外由刪除本身處理（不是讓整次同步停下）：確認沒有「Proof sync stopped」。(4) 轉 JPEG 的兩條路（`OffscreenCanvas`、`<canvas>`）把參數記下、呼叫後再檢查（之前寫在 mock 裡的 `expect` 失敗會被轉檔的 catch 吞掉），並確認 `drawImage(bitmap, 0, 0)`、尺寸與品質（`<canvas>` 那條在 TEST-024 才改為確認是 bitmap 本身）。#306 留下沒被抓到的兩個改動（拿掉刪除的 catch、`drawImage` 偏移）與另外 4 個（尺寸對調、寬度、品質）都會讓測試失敗。
  - 記下（沒有改，屬設計判斷）：讀不到照片或轉檔失敗回傳 `skipped`，同步當作永久而從佇列移除，補傳的標記也已設定，那張照片之後不會再排入。對壞掉的圖片是對的；若只是暫時的 `createImageBitmap` 失敗（例如記憶體不足），較舊的 PNG／WebP 照片就不會備份到雲端。要改成可重試，需要區分暫時與永久的失敗。

- [x] **TEST-022** 佐證照片雲端同步（`platform/proofSync.js`）出錯與退而求其次的路徑（2026-11-27）
  - 只改測試，`proofSync.test.js` 新增 9 個：壞掉的佇列資料當作空的、取得 session 出錯時不上傳、準備照片時換了帳號不上傳、上傳丟出例外（不是回傳錯誤）算失敗、讀不到這台裝置上的照片就略過、沒有 `OffscreenCanvas` 時用 `<canvas>` 轉成 JPEG（並釋放 bitmap）、轉檔出錯就略過、雲端刪除丟出例外時留著下次再試、讀不到「已補傳過」的標記時不再補傳。之前這些 catch 與退路都沒有測試；9 個改動（各自改掉一個退路的回傳值或拿掉檢查）都會讓測試失敗，打亂順序 5 個 seed 也通過。

- [x] **TEST-021** 縮小期間才允許方向感測器（#304 第三輪 review 的 P3，2026-11-27）
  - 只改測試。BUG-153 以 `deskGeneration` 擋住「停止之後才到的允許」；縮小不是停止（回來後桌面模式還要能用），但沒有測試：之後若有人在縮小時也遞增，縮小期間才到的允許就會被丟掉。新增：詢問中縮小、允許、回到畫面、平放 1.2 秒後開啟。縮小時也遞增會讓它失敗。

- [x] **BUG-153** 專注計時的桌面模式：4 個問題（#304 獨立 review 找到，2026-11-27，main 上原本就有）
  - (1) 方向感測器沒有讀數時事件的 beta／gamma 是 `null`，`Number(null)` 是 0，被當成平放：一直送這種事件的瀏覽器 1.2 秒後自動開啟。改為 null 不算。(2) 縮小專注畫面只關閉桌面模式、沒有停止判斷：手機平放時下一個方向事件就在隱藏的畫面後面再開啟。改為縮小期間不判斷並重新計時。(3) iOS 詢問權限期間（例如倒數剛好結束）專注已結束，允許後仍開始監看（`_startFocusDeskSensors()` 不再檢查），也會切換桌面模式並震動；留下的監聽讓下一次專注即使拒絕權限也會自動開啟。改為記下詢問前的 `deskGeneration`（停止桌面模式時遞增，與麥克風的 `ambientRequest` 相同），回覆後不一致就不開始也不切換；只看 `active` 不夠：按「結束」與倒數結束在選結果之前 `active` 仍是 true（#304 第二輪 review 的 P2）。(4) 第二次以後的專注對同一個按鈕另外設定 `onclick`，每次點擊跑四個處理（靠共用的防重複時間才只切換一次）；拿掉。另外把名為 `flatLandscape` 的條件改名（它其實是直立的直向）。沒有改變行為：直立放在支架上的橫向手機仍不算（屬產品判斷）。
  - 測試在 `focusDeskMode.test.js`（見 TEST-020）：null 讀數（兩個或其中一個）、縮小與回來、iOS 詢問中略過與按「結束」（倒數結束走同一個停止）；拿掉任一修正、只看 `active`、只檢查 beta 或 gamma，都會失敗。

- [x] **TEST-020** 專注計時的桌面模式與主線任務的輔助函式（2026-11-27；編號跳過 TEST-018／019，另一個 session 的 #302 使用中）
  - 只改測試。新的 `focusDeskMode.test.js`：按鈕放在「略過」之前、一次點擊（pointerup＋touchend＋click）只切換一次、下一次專注沿用同一個按鈕、沒有在專注時不切換；手機平放（螢幕朝上或立起來）1.2 秒後自動開啟且不震動、拿在手上不開啟、中途拿起來重新計時、手動關閉後要拿起來再放下才會再開、結束專注時關閉並停止監看、沒有 beta／gamma 的事件不算；iOS 允許權限才監看、拒絕或出錯時不監看（按鈕照樣可用）、沒有方向感測器的瀏覽器不監看。點擊的 350 ms 防重複是模組狀態，測試之間把時鐘各往後一分鐘（不然下一個測試開始時的點擊會被當成上一個測試的）。
  - `personalSpaceV2Rewards.test.js`：`questEngine.js` 其餘的輔助函式（winner id、`isDailyMainQuestWinner()`（含轉換後的 `original`、同一個 id 在另一天不算）、當天的主線任務狀態）。目前 app 只用到 `selectDailyMainQuestWinners`（`reconciler.js`）。
  - #304 review：P2——「沒有 beta／gamma」的測試送 `undefined`（`Number(undefined)` 是 NaN，有沒有檢查都不會算平放），改送瀏覽器實際送的 `null`，因此發現 BUG-153 (1)；「結束時停止監看」只確認有移除某個監聽，改為確認移除的就是加上的那個，並在下一次專注拒絕權限時確認沒有東西還在監聽。P3：click 比 touchend 晚 300 ms 仍只切換一次（防重複的下限）、spy 一律在 `afterEach` 還原、結束專注的 helper 先把縮小的畫面帶回來、winner 同一個 id 在另一天。改動驗證又加 8 個（null 檢查、縮小、詢問中結束兩處、移除錯的監聽、防重複 20 ms、winner 不看日期）都會失敗；拿掉 `isFinite` 檢查與原本等價（NaN 的比較本來就不成立）。
  - `routerNavigation.test.js`：#303 review 的 P3，滑動反方向再換回來（之前只清掉其中一個方向也會通過）。
  - 改動驗證：13 個改動（拿掉防重複、1.2 秒、手動關閉後的暫停與恢復、忽略權限被拒或出錯、立起來不算、不移除監聽、每次切換都震動、按鈕位置、只清掉一個方向的滑動、winner 檢查放寬、進度固定為 1）都會讓測試失敗（照原本順序與兩個打亂順序的 seed）。

- [x] **TEST-017** #301 的後續：兩個沒有測試的地方與 P3（2026-11-27）
  - 只改測試。#301 獨立 review 指出兩處拿掉也不會被發現（main 上原本就沒有測試）：換頁時先清掉前一次的滑動（`router.js`，前一次還沒結束就換頁時只留新的方向）、慶祝視窗出現前帳號已換就不顯示（`streakUnlock.js` 的計時器觸發時再檢查 `isCurrent()`）。各加一個測試，拿掉後以 5 個打亂順序的 seed 都會失敗。
  - #301 的 P3：`proofSheetFlow.test.js` 還原 `window._showProofLightbox` 時改回測試前的值（之前寫回 `showProofLightbox`，打亂順序時燈箱測試在 `proofSheet.js` 沒有設定它時也會通過；改後 `proofSheet.js` 設錯會在 5 個 seed 都失敗）；`review.test.js` 開頭的說明、`routerNavigation.test.js` 多餘的一行；TEST-016 的紀錄更正為 5 個檔案（`profile.test.js` 在 seed 11、16、27 才失敗）。

- [x] **TEST-016** 依執行順序才會通過的測試（#300 獨立 review 發現，2026-11-27，main 上原本就有）
  - 以 `npx vitest run --sequence.shuffle --sequence.seed=N` 打亂測試順序（檔案內與檔案間），seed 1～8 有 1～14 個失敗，來自 5 個檔案；`profile.test.js` 在 seed 11、16、27 才失敗（#301 review 更正）。都是測試之間互相影響，app 程式沒有問題：
    - `streakUnlock.test.js`：兩個授權成功的測試沒有等 `delayMs: 0` 的慶祝視窗，計時器在下一個測試裡觸發，使它的視窗次數多一次。改為 `afterEach` 先等一輪再還原時鐘。
    - `proofSheetFlow.test.js`（TEST-008 寫的）：「沒有照片處理模組」的測試 `vi.doUnmock()` 拿掉了照片處理模組的 mock（第一份 `proofSheet.js` 延後載入它，之後的測試拿到真的），新載入的模組也取代了 `window._showProofLightbox`；改為還原 mock 與 window 函式。另一個測試把 `orbit:proof-added` 的 listener 留在 `<body>` 上，之後的測試都像頁面已接手縮圖；改為測試結束時移除。
    - `review.test.js`：模組記住目前看的月份，測試以 `afterAll` 補回自己往前翻的月數，換了順序就錯；改為每個測試開始時回到本月（`resetToCurrentMonth()`）。
    - `routerNavigation.test.js`：「第一次畫面不滑動」只在它剛好第一個跑時成立（router 記住上一頁）；移到新的 `routerFirstRender.test.js`（每個檔案各有一份模組），原本的測試從已知的頁面開始。
    - `appShell.test.js`：「導覽載入失敗」靠 mock factory 讀旗標，但 mock 的模組在任何測試載入過一次後就留在快取（`vi.resetModules()` 也不會重跑 factory）；改為在測試裡 `vi.doMock()` 換成會失敗的模組，結束時換回。
    - `profile.test.js`：`vi.clearAllMocks()` 不清掉 `mockReturnValue()`，前一個測試的 Pro 狀態留到後面；改為每個測試開始時是免費，「新增自訂主題」的測試自己設成 Pro。
  - 修正後以 seed 1～24 打亂整套全部通過（2371 個），照原本順序也通過。之後新增測試時可以用同一個指令跑幾個 seed 檢查；要不要在 CI 加一個打亂順序的工作屬 CI 設定，沒有改（需要時再提出）。
  - 一併處理 #300 的 P3：`futureClock.config.js` 的範例加上 `TZ=UTC`（`03:00Z` 在台灣是 11 點，碰不到換日前的時段）；`futureClock.setup.js` 註明不會被移動的地方（不加 `new` 的 `Date()`、不帶日期的 `Intl.DateTimeFormat().format()`、`performance.timeOrigin`、`vi.getRealSystemTime()`、`structuredClone(date)`）；`exportPdf.test.js` 的選單測試還原整個 user，而不只是 `newDayHour`。

- [x] **TEST-015** 測試裡寫死的日期：到期後 CI 會變紅（#299 獨立 review 發現，2026-11-27，main 上原本就有）
  - `streakUnlock.test.js` 的「server source（PRO-014H）：付費授權後重新整理的 projection 讓帳號成為 Pro」以 `SERVER_END = '2026-12-10T08:00:00.000Z'` 當作伺服器的到期時間，卻用真的時鐘判斷是否還在 Pro：**2026-12-10 08:00 UTC 之後每個 PR 的 CI 都會失敗**。改為整個檔案把時鐘固定在 `2026-11-10T09:00Z`（與檔案中 mock 的日期 `2026-11-10` 一致；只假 `Date`，計時器照常）。
  - 為了找出其他同樣的測試，新增 `tests/support/futureClock.config.js`（＋`futureClock.setup.js`）：以 `FUTURE_NOW=… npx vitest run --config tests/support/futureClock.config.js` 把整套單元測試的時鐘移到之後的日期（假計時器仍可在其上使用；沒有設定 `FUTURE_NOW` 時直接報錯）。不在 CI 中跑；之後加了寫死日期的測試時手動跑一次。修正前在 2026-12-11、2027-03-02、2027-11-30、2028-07-15 跑整套，都只有上面那一個失敗；修正後在 2026-12-11、2027-06-01、2029-02-28 跑整套全部通過（2370 個）。沒有改 `package.json` 或既有的設定檔。
  - 一併處理 #299 的 P3：`exportPdf.test.js` 的成長報告選單測試同時確認「上個月」與使用者的換日時間（0 點換日時凌晨 2 點已是新月份；之前改成固定 5 點或從日曆日期算上個月都不會被抓到）。

- [x] **BUG-146** 週回顧、個人頁的近 30 天與首頁的日期仍以日曆日期計算（#298 獨立 review 列出，2026-11-27，main 上原本就有；與 BUG-145 同一類）
  - 紀錄的日期是有效日（`effectiveToday(newDayHour)`，預設早上 5 點換日）。午夜到換日時間之間日曆日期已經是下一天：週視圖的 7 天以日曆今天結尾（最後一天一定是空的，最早那個有效日的紀錄被漏掉，連帶週 XP、有效日數與任務分佈）；月曆的「今天」標在日曆今天；月初凌晨打開時是新的月份，免費版的月份限制也從那裡算；個人頁 Pro「任務效率」的近 30 天少一天；首頁的日期是日曆日期，下方的統計卻是有效日。
  - 完成（v1.42.17）：`review.js` 以有效日計算週的 7 天、月曆的今天與月份限制；打開時的月份在第一次使用時才決定（需要使用者的換日時間；之前在 import 時以日曆日期決定）。`profile.js` 的近 30 天與 `home.js` 的日期也從有效日算起。都用既有的 `effectiveToday`（INFRA-105）。
  - #299 review：P2——`profile.test.js` 的「完成率」測試以日曆日期建立紀錄，近 30 天改從有效日算起後，每天 0～5 點（CI 是 UTC，台灣 8～13 點）會失敗；改為把時間固定在中午，並以 `TZ=Pacific/Kiritimati`（當時當地 01:57）跑完整套確認沒有別的。P3 也一併處理：`export.js` 成長報告的「本月」／「上個月」也改以有效日（`exportPdf.test.js` 的紀錄日期一併改為有效日，以免月初凌晨失敗）；月視圖在本月時不能往後的按鈕、打開的月份在第一次畫出時才決定，這兩處補上測試（之前改回去不會被抓到）；`review.test.js` 拿掉沒用到的 `today` mock、更新說明；CHANGELOG 的導覽項目只寫「重新開始」（收起導覽時畫面上已沒有提示框，碰不到）。留下的：打開的月份在 app 開著時不會隨日期改變（之前在 import 時決定，現在在第一次打開時，原本就有）。
  - 沒有改（刻意以日曆日期，或與紀錄無關）：`profile.js` 的加入天數（註解寫明）、`theme.js` 的每日隨機主題、`app.js` 試用橫幅的「今天已關閉」、`defaultTasks.js` 的預設任務建立日（S 級每日限制不看預設任務）。
  - 測試：新的 `reviewEffectiveDay.test.js`（用真的 `utils.js`；`review.test.js` 把 `effectiveToday` mock 成日曆日期）：凌晨 2 點週視圖的 7 天與週 XP、換日時間 0 點照日曆、月曆的今天、月初凌晨打開上個月、免費版的月份限制；`profile.test.js` 近 30 天的邊界；`home.test.js` 的日期。改動驗證：每一處改回日曆日期、忽略換日時間，都會讓測試失敗。
  - 一併處理 #298 的 P3：(3) 離線時登入補傳失敗的待同步數算全部（離線時 profile 是排隊中、不是送出中，之後 `_refreshOfflineHint()` 也算全部，之前數字會跳）；(4) 導覽在換頁等兩個畫面更新時重新開始或收起，之前會晚一步再畫一層（兩個遮罩、收起一個後留下一層擋住畫面；UI 上幾乎碰不到），改以 `_generation` 檢查；(6) 測試：`goals.test.js` 拿掉沒用到的 `today` mock、`isProUser` 在 `finally` 還原，`utils.test.js` 確認沒傳入時以日曆日期為今天，`authApi.test.js` 確認先刪 session 再以 local 登出。(2) CHANGELOG 1.42.16「與首頁一致」：首頁的日期這次改為有效日後成立。沒有改的：(5) 在導覽的互動步驟按「跳過」後，首頁上的教學任務卡要等下一次重畫才消失（點了沒有反應；原本就有，`window.navigate` 到同一頁不會重畫）。

- [x] **TEST-014** 導覽、DOM 動作、auth 包裝與 utils 的測試（2026-11-27）
  - 先跑 coverage 選目標：最大的缺口 `personalSpace/idleWindow/editorRuntime.js`（33%）只在 Personal Space 切回 legacy 時使用（預設 V2，app 裡沒有切換的地方），暫不補；改補小模組。
  - 新的 `tour.test.js`：逐步走完導覽（聚光燈夾在畫面內、提示框在下方或上方、放不下時換邊、上下都放不下時夾在邊界、靠邊時不超出）、兩個要使用者操作的步驟（加入計畫、完成；MutationObserver 偵測，600 ms 後換步，完成後移除教學任務與計畫）、找不到目標時略過、計畫卡已在畫面上時照樣換步、跳過、重新開始時移除上次留下的教學任務、最後一步置中並記下已完成、跳過後不再監看。每個測試各自 import 一份 `tour.js`，`afterEach` 先按「跳過」，以免上一個測試的 observer 在下一個測試裡換步（寫測試時發生過）。
  - `csp.test.js`：每個 `data-action` 都呼叫自己的 window 函式（含參數），另一個測試確認表格涵蓋全部 action；沒有 `closest` 的 target 不出錯。
  - 新的 `authApi.test.js`：註冊、登入、Google 登入與重設密碼的導回網址（不帶 #）、更新密碼、`getSession()`、`onAuthStateChange()`，以及登出時 SDK 丟出錯誤（離線與線上）、刪除 session 失敗仍以 local 登出、線上成功時不再刪。
  - `utils.test.js`：`formatDate()`（今天、昨天、跨月跨年與閏年、BUG-145 傳入有效日）、`uid()` 沒有 `randomUUID` 或沒有 `crypto` 時的 v4 格式、同一時間的紀錄依 id 排序、合併時略過沒有 id 的雲端紀錄。
  - 改動驗證：14 個改動中 13 個讓測試失敗，留下的一個與原本等價（計時器觸發後不清掉 id：之後的 `clearTimeout` 不做事）。
  - 找到的問題：BUG-144、BUG-145（已修，見下）。
  - 一併處理 #297 的 P3：(1) BUG-142 的測試以帳號區分待同步摘要（傳錯帳號會被抓到）；(2) 登入時補傳失敗的橫幅數量只算補傳與刪除（之前算進還在送出的 profile，線上時送出後也不會更新）；(4) BUG-143 的說明改為「只有連線恢復同步彼此等待；`loadAndStart()` 不等，同一個帳號重新登入時仍可能同時載入兩次（原本就有）」；(6) 1.42.15 的 CHANGELOG 補上「或下一次斷線再連上」、BUG-142 的範圍補上快取開機時 `SIGNED_IN` 先到；(7) 測試的待同步資料改名為 profile。沒有改的：(3) 連線恢復與登入時的補傳重疊時橫幅會先後顯示「同步中…」、「同步暫停」、「✓ 已更新」（最後正確）；(5) 補傳期間使用者自己新增或刪除的紀錄會被算進去（與快取開機的 `_reportSyncResult()` 相同）。
  - 已知、沒有修（原本就有，很少見）：同一個帳號在連線恢復同步進行中重新登入，兩次載入同時進行，同一筆補傳會插入兩次；第二次因主鍵重複失敗、標記待同步，BUG-142 的橫幅會顯示「同步暫停 · 1 筆」，下一次載入時發現雲端已有而清掉。

- [x] **BUG-144** 導覽：自動換步的 600 ms 內按「跳過」，導覽又跳出來（TEST-014 寫測試時發現，2026-11-27，main 上原本就有）
  - 加入計畫、完成教學任務這兩步偵測到操作後，提示框留在畫面上 600 ms 才換下一步；這段時間按「跳過」會收起並記下已完成，但計時器照樣觸發，導覽從下一步（週回顧）繼續。
  - 完成（v1.42.16）：計時器記在 `_advanceTimer`，`_clear()`（跳過、重新開始與換步都會呼叫）一併取消。測試：兩個步驟各在 600 ms 內跳過，之後不再出現；拿掉取消會失敗。

- [x] **BUG-145** 完成紀錄：午夜到換日時間之間，「今天」的紀錄標成「昨天」（TEST-014 檢查 `utils.js` 時發現，2026-11-27，main 上原本就有）
  - 紀錄的日期是有效日（`effectiveToday(newDayHour)`，預設早上 5 點換日），完成紀錄頁卻以日曆日期判斷「今天」、「昨天」：凌晨 2 點剛完成的紀錄標成「昨天」，真正的前一天顯示日期。免費版的 30 天也從日曆日期算，這段時間少顯示一天。
  - 完成（v1.42.16）：`formatDate(dateStr, todayStr = today())` 可傳入「今天」，昨天從它往前一天；`goals.js` 傳入有效日，免費版的起算日也用它（沒有新增 export，INFRA-105）。測試：凌晨 2 點的標籤、換日時間 0 點、沒有使用者設定時以 5 點換日、免費版的邊界那天；改回日曆日期或忽略換日時間都會失敗。

- [x] **BUG-142** 登入時補傳失敗沒有提示（#296 記下的既有問題，2026-11-27）
  - `loadAndStart()`（這台裝置沒有這個帳號的快取時登入、換成另一個帳號，或快取開機時 `SIGNED_IN` 比 `getSession()` 先到）載入成功時不顯示任何同步狀態，也不等 Session 的補傳結束：補傳失敗（或 Session 的刪除沒有確認）時沒有橫幅、也沒有 `_needsResync`，紀錄要等下次打開 app、到設定頁「檢查同步」或下一次斷線再連上才會再送出。快取開機的背景同步已經用 `_reportSyncResult()` 回報。不涉及 auth 流程（只多顯示橫幅、設定連線恢復後同步的標記）。
  - 完成（v1.42.15）：補傳結束後、還是同一次登入時，若這個帳號還有待補傳的 Session 或沒有確認的刪除，就 `_showSyncFailure()`（線上「同步暫停 · N 筆待同步」、離線「離線中」，並在連線恢復時同步）；成功時仍不顯示（與之前相同）。只看這兩種：profile、任務與 Energy 的待同步資料在載入前送出，失敗時載入本身就失敗（已有的 catch）；載入之後才出現的是這次開機自己寫的（換日），還在送出，算進去會每次換日都誤報。不用 `_reportSyncResult()` 是因為它看全部的待同步資料、成功時還會顯示「✓ 已更新」。
  - 測試（`appShell.test.js`）：補傳失敗時的橫幅與連線恢復後同步、刪除沒有確認、離線時、等補傳結束才讀（補傳成功不顯示）、只剩這次開機寫的 profile 時不顯示、補傳結束前已登出不顯示也不詢問 SUB-16。改動驗證：拿掉回報、改看全部、不等補傳、不檢查是否同一次登入、只看 Session、只看刪除，都會讓測試失敗。

- [x] **BUG-143** 前一個帳號的連線恢復同步擋住新帳號的（#296 記下的既有問題，2026-11-27）
  - `_syncAfterReconnect()` 在已有同步進行時直接略過。前一個帳號的同步還在等網路時登出（或換帳號），新帳號之後斷線再連上的同步就被略過：前一個帳號的同步醒來後發現帳號換了就結束，不替新帳號同步，新帳號的待同步資料要等下一次斷線再連上。登出後再登入同一個帳號也一樣（是新的 session）。
  - 完成（v1.42.15）：`_reconnectSync` 記下它屬於哪個 session；只有同一個 session 的同步進行中才略過。另一個 session 的還在進行時，新的一個先等它結束（不讓兩次載入同時進行，見 `_loadRemote()` 的說明），再照常同步；結束時只清掉自己的那一筆。
  - 測試（`appShell.test.js`）：換成另一個帳號、登出後再登入同一個帳號（先等前一個停下，再以新的 session 同步）；同一個 session 進行中不再開一個；等待時又登出不同步；前一個結束時不清掉新帳號進行中的同步；之後的連線恢復照常同步。改動驗證：改回只要有同步就略過、不等前一個、結束時一律清掉、永遠不清，都會讓測試失敗。
  - 一併處理 #295 的 P3（測試整理）：`profileActions.test.js` 稱號主題編輯的測試以 `vi.spyOn(window, 'confirm')` 取代直接指定 `window.confirm`，並在 `afterEach` 還原 mock 與 `isProUser`；「仍在個人頁時照常重畫」同時檢查儲存與刪除。

- [x] **TEST-013** 補上 `app.js` 的測試（2026-11-27）
  - 新的 `appShell.test.js`（與 `appBootSequence.test.js` 相同的 mock，另外 mock 暖身載入的導覽、徽章與排行榜；同步橫幅用真的 `feedback.js` 畫在畫面上；每次 import 加上的 window／document listener 在測試結束時移除）：試用橫幅（剩 5 天以內才顯示、不是試用、今天已關閉、✕ 記下今天、refresh 之後才變成試用）；登出（清掉資料與登入欄位、auth 登出失敗仍在這台裝置登出、已經登出時不再清、登出中途載入才完成不開機）；連線恢復同步與換帳號（同步途中或載入完成前登出、OwnerSessionChangedError、refresh 之後才換帳號；loadAndStart 的同樣情況與 refresh 期間換成另一個帳號）；SUB-16 狀態改變時更新 header、正在輸入時不重畫；清理雲端照片出錯不影響同步；今日計畫（重複不加入、加入時存檔並重畫）；導覽載入失敗的提示；App 圖示的徽章（今天的有效紀錄、完成後重算、登出時清掉、沒有 `requestIdleCallback` 時 500 ms 後）；離線時待同步數量跟著更新；點 header 回到頂端；文字欄位的鍵盤編輯狀態與高度；另一個分頁換了帳號（提示 3 秒內只一次、bfcache 回來與回到前景重新載入、自己正在換成它時不會、無法解析的資料、重新載入後只提示一次）；啟動（沒有快取也沒有 session、沒有快取但有 session、`getSession()` 失敗或沒有 session 時以本機完成移轉、失敗前已換帳號不覆蓋）；`PASSWORD_RECOVERY`；沒有 session 的 `SIGNED_IN`；遊客直接開機；沒有快取時 `SIGNED_IN` 比 `getSession()` 先到只載入一次、refresh 之後才套用隨機主題；啟動同步還沒結束時恢復連線又登出、不再以前一個帳號載入；遊客離線時不顯示待同步。共 52 個測試。`app.js` 69% → 80%（行）；剩下的主要是狀態列提示的畫面（BUG-118，`tests/e2e/bug118-status-bar-notice.test.js` 涵蓋）與設定頁的頭像。
  - 開 PR 前以改動原始碼驗證：53 個改動都會讓測試失敗（一開始沒被抓到的兩個——連線恢復同步在載入完成後才發現登出、loadAndStart 在 refresh 之後換帳號時不再套用主題——已補上測試）。
  - 找到的問題：BUG-140（已修，見下）；BUG-141（帳號載入失敗後改用訪客，仍以帳號同步，屬 auth 流程，需核准，見 Next）。
  - 審查（#296）：Codex 沒有問題。獨立 review 沒有 P1；P2：BUG-140 漏了「帳號沒有快取、載入失敗回到登入畫面，再登入另一個帳號」（畫面上沒有使用者，只有 `_currentSession` 還是前一個帳號），已修並加測試。P3 也一併處理：`_needsResync` 的說明（瀏覽器只在 offline 之後送 online，清掉這個標記使用者看不出差別，CHANGELOG 與這裡已更正，測試也改為直接檢查標記）；BUG-141 的紀錄補上 (a)～(e) 與根本原因；3 個沒被抓到的改動（上一段新增的三個測試）；測試名稱「遊客與線上時不顯示」只測了線上（遊客另成一個測試）；`clearAllMocks()` 不清掉排隊的 `*Once`，改為先 `mockReset()` db 與 auth 的 mock。review 的 40 個改動與這次新增的 7 個中，存活的都與原本等價（例如換帳號時只看「畫面上的使用者」那一半：沒有 `_currentSession` 時不會有同步橫幅）。沒有在這裡改的既有問題：`loadAndStart()` 不回報 Session 補傳的失敗（沒有 `_reportSyncResult`，補傳失敗時沒有橫幅也沒有標記）；前一個帳號還在進行的連線恢復同步，會擋住新帳號的連線恢復同步直到它結束。
  - 下一步：`dayCycle.js`、`focusTimer.js` 等其他覆蓋率低的模組（先跑 `npm run test:coverage` 看最新的數字）。

- [x] **BUG-140** 登出或換帳號後，同步橫幅仍顯示上一個帳號的狀態（TEST-013 檢查 `app.js` 時發現，2026-11-27，main 上原本就有）
  - `#sync-banner` 的「離線中 · N 筆待同步」、「同步暫停」、「同步中…」會一直留到下一次狀態更新，而 `loadAndStart()` 載入成功時不顯示任何狀態：離線或同步失敗時登出、再登入另一個帳號（或同一個帳號），新帳號的畫面上方仍是上一個帳號的同步狀態與待同步數量。`_needsResync` 也留著（瀏覽器只在 offline 之後送 online，offline 會再設定一次，所以使用者看不出差別）。不涉及 auth 流程（只收起畫面上的橫幅、不改登入或登出的行為），接著修正。
  - 完成（v1.42.14）：`handleSignOut()` 與 `loadAndStart()` 換成另一個帳號時（畫面上的使用者或 `_currentSession` 是另一個帳號：後者是帳號載入失敗回到登入畫面的情況，#296 review）收起同步橫幅並清掉 `_needsResync`。沒有新增 export（INFRA-105；直接改 `#sync-banner`，與 `feedback.js` 的寫法相同）。測試在 `appShell.test.js`：離線時登出再登入另一個帳號、同步失敗後登出再登入同一個帳號、沒有登出直接換帳號、帳號載入失敗回到登入畫面後登入另一個帳號、登出時清掉標記、同一個帳號照常保留橫幅並在連線恢復後同步、同步途中登出時橫幅收起。修正前其中 6 個測試失敗。

- [x] **TEST-012** 稱號主題編輯視窗在換頁後的儲存與刪除（2026-11-27）
  - 只加測試、不改 app 程式：`profileActions.test.js` 加上稱號主題編輯視窗在換頁後才按「儲存」與「刪除」：個人頁不會畫到那一頁上、主題照常存下或刪除（刪除選中的主題時改回 RPG）；仍在個人頁時照常重畫。#294 獨立 review 指出 BUG-139 的這兩個檢查沒有測試（把檢查拿掉也會通過），補上後兩個改動都會讓測試失敗。
  - 下一步：`app.js`（69%，啟動流程、狀態列提示、試用橫幅、同步失敗提示）。

- [x] **BUG-139** 個人頁的後續問題（#293 獨立 review 發現，2026-11-27）
  - (a) 頭像的帳號在讀完照片（`reader.onload`）時才記下，第一次重畫也沒有檢查：選照片後、讀取完成前換了帳號，照片會上傳並同步到新帳號；這段期間換頁，個人頁會蓋掉那一頁。(b) 改名與編輯稱號主題的視窗在換頁後仍留著，按下儲存時直接 `renderProfile`，個人頁會畫到別的頁面上。(c) `storage.saveUserAndSync` 同步失敗時把 `_syncPending` 的使用者寫回這台裝置，沒有檢查這台裝置上現在是不是同一個帳號。(d) review 找到 9 個沒被抓到的改動（「尚未登入」與失敗的分支、header 的更新、登出中途、容器不在畫面上）。不涉及 auth／schema，接著修正。
  - 完成（v1.42.13）：選照片時就記下帳號，讀完時已換帳號就不做任何事；之後的重畫都只在個人頁還在時進行（改名、稱號主題的儲存與刪除也一樣）；`saveUserAndSync` 只在這台裝置上仍是同一個帳號時標記待上傳。測試：讀取期間換帳號不上傳、換頁不重畫；「尚未登入」後換帳號不在新帳號的頁面顯示狀態也不存檔；失敗與「尚未登入」時換頁不重畫（頭像與改名）；視窗留著時換頁再儲存不重畫；失敗後 header 也更新；登出中途安靜結束；容器不在畫面上時不畫；`storage-mapping.test.js` 換帳號後不寫回、同一個帳號仍標記。開 PR 前以改動原始碼驗證：10 個改動都會讓測試失敗。「尚未登入」分支裡的 `saveUserLocal` 與前面的寫入重複，拿掉也沒有差別，保留。

- [x] **TEST-011** 補上個人頁的測試（2026-11-27）
  - 新的 `profileActions.test.js`（與 `profile.test.js` 相同的 mock，另外 mock 分享、提示與 Pro 卡片連結）：點頭像開啟選擇照片；上傳時立刻顯示、完成後保留上傳的網址並顯示「頭像已同步」、失敗時放回原本的頭像並顯示錯誤；改名（同步完成後 800 ms 關閉、沒有帳號時顯示存在此裝置、失敗時放回原名、空白不存、✕／點外面關閉）；分享成長卡（複製、失敗、成功與取消不提示）；升等 XP 表（每次多 10 級、到 Lv.100 為止，起始等級不是整十也一樣）；熱力圖與儀表板的 Pro 按鈕。`pages/profile.js` 71% → 97%（行）。
  - 一併補上 #292 review 的兩個檢查：同一個清單裡第二根手指的移動不會帶動第一個拖曳（計畫與任務各一）。

- [x] **BUG-138** 個人頁的頭像上傳與改名同步，結果可能寫進另一個帳號或畫到別的頁面（TEST-011 檢查個人頁時發現，2026-11-27，main 上原本就有）
  - 頭像上傳（`db.uploadAvatar` 之後再 `saveUserAndSync`）與改名同步都在網路請求完成後直接改 `state.user` 並 `renderProfile(container)`：這段期間切到其他頁，個人頁會蓋掉那一頁（router 重用 `#content`）；這段期間登出並換成另一個帳號，上傳的網址、或失敗時的「放回原本的頭像／名稱」會寫進新帳號的 `state.user` 並存到這台裝置。不涉及 auth／schema（只是不寫），接著修正。
  - 完成（v1.42.12）：開始時記下帳號 id，請求完成後若已不是同一個帳號就不改任何資料（改名視窗直接關閉）；同一個帳號（例如同步後 `state.user` 換成新物件）照常保留結果。只在個人頁還在畫面上時重畫。沒有新增 export（INFRA-105）。測試：上傳／同步完成或失敗時已換帳號，新帳號的頭像、名稱與存檔都不變；已換頁時那一頁不變、同一個帳號的頭像仍保留；同一個帳號換了物件仍拿到結果。修正前 8 個測試失敗（「同一個帳號換了物件」本來就會通過）。開 PR 前以改動原始碼驗證：18 個改動都會讓測試失敗。

- [x] **BUG-137** 首頁拖曳的後續問題（#291 獨立 review 發現，2026-11-27）
  - (a) 拖曳中離開首頁（例如滑鼠拖曳時按返回）：`renderHome` 回傳的 cleanup 沒有結束拖曳，浮動的複本留在新頁面上、`window._isDragging` 一直是 true（每一頁的左右滑動都失效，直到首頁再畫一次）。(b) 兩根手指同時按在計畫與任務的把手上會同時開始兩個拖曳，先結束的那個 50 ms 後把 `_isDragging` 改回 false，另一個還在拖；同時按兩個計畫把手會遺失第一個浮動的複本（之後 `renderHome` 也清不掉）。(c) BUG-136 的「舊把手的 pointerup 不會移動任何東西」測試沒有先移動，放下的位置是原本那張卡片，拖曳沒結束也會通過。不涉及 auth／schema，接著修正。
  - 完成（v1.42.11）：cleanup 也呼叫 `_abandonDrags()`；兩個把手的 `pointerdown` 在已經有拖曳時不開始；拖曳記下開始它的 `pointerId`，其他手指的 move／up／cancel 不影響它；兩個 50 ms 的重設只在沒有拖曳進行時把 `_isDragging` 改回 false。測試：離開首頁時結束拖曳；任務先、計畫先各自擋掉第二個拖曳；同一個清單裡第二根手指不開始、不移動、不結束第一個拖曳（計畫與任務各一）；同類或另一類的拖曳在 50 ms 內開始仍擋頁面滑動；舊把手先移動再放開。開 PR 前以改動原始碼驗證：7 個改動都會讓測試失敗（包括 review 指出 `_abandonDrags` 沒把拖曳設為結束的兩個）。
  - 審查（#292）：Codex 沒有問題。獨立 review 沒有 P1／P2；P3：「一次只能拖曳一項」只擋了兩個清單之間，同一個清單裡第二根手指的 move／up 仍會移動並結束第一個拖曳——已改為依 `pointerId` 判斷；另外 4 個沒被抓到的改動（同一個清單的兩個把手、同類拖曳 50 ms 內再開始）已補上測試，這 8 個改動都會讓測試失敗。

- [x] **BUG-136** 首頁拖曳排序的幾個邊界情況（#290 獨立 review 發現，2026-11-27，main 上原本就有）
  - (a) 拖曳中首頁被重畫（例如同步完成），把手已不在畫面上，收不到 `pointerup`：浮動的複本留在畫面上，`window._isDragging` 一直是 true（頁面左右滑動失效），要重新整理。(b) `pointercancel` 會照一般放下處理，移到最後經過的卡片；取消應該放回原位。(c) 今日計畫的拖曳沒有設定 `_isDragging`（水平拖超過 60 px 會同時換頁）、沒有擋右鍵與右鍵選單。(d) 把卡片拖到另一個分類的卡片上，會改變它在自己分類裡的順序。不涉及 auth／schema，接著修正：`renderHome` 開始時取消進行中的拖曳（或處理 `lostpointercapture`）、取消時不重排、計畫拖曳比照任務拖曳、只在同一分類內重排。
  - 完成（v1.42.10）：(a) `renderHome` 開始時結束還在進行的拖曳（移除浮動的複本、`window._isDragging` 回到 false），舊把手之後的 `pointerup` 不會再移動任何東西；放下時自己造成的重畫不受影響（拖曳在重畫前就標為結束，頁面左右滑動仍會擋 50 ms）。(b) `pointercancel` 不重排，放回原位（今日計畫與任務清單）。(c) 今日計畫的把手比照任務清單：拖曳時設定 `_isDragging`（50 ms 後清除）、右鍵不開始、沒有右鍵選單。(d) 任務清單只在被拖的卡片所在的分類裡找目標（標示與放下都是），拖到其他分類不會動。測試在 `homeInteractions.test.js`：重畫中斷任務／計畫拖曳、放下重畫後仍擋 50 ms、取消放回原位、計畫把手的右鍵、跨分類不放下。開 PR 前以改動原始碼驗證：12 個改動都會讓測試失敗。

- [x] **TEST-010** 補上首頁的測試（2026-11-27）
  - 新的 `homeInteractions.test.js`（與 `home.test.js` 相同的 mock，再加上拖曳會用到的 storage 呼叫）：今日計畫以把手拖曳排序（放在另一項的下半／上半、放回原處或清單外不變、拖曳後的點擊不算完成、沒有點擊時 50 ms 後恢復、取消拖曳不吃掉下一次點擊）；任務清單以把手拖曳排序（震動、浮動的複本、重排後存檔並保持編輯模式、放在自己或空隙不變、右鍵不開始、把手沒有右鍵選單）；卡片滑動（短的或偏垂直的不打開、水平滑動不會同時切換頁面、點外面關閉並離開編輯模式）；任務細節與今日計畫說明視窗（點裡面不關、✕ 或點外面關閉）；沒有 A／S 專注任務時 Main Quest 前往設定頁。`pages/home.js` 60% → 95%（行）。
  - 開 PR 前以改動原始碼驗證：25 個改動中 24 個會讓測試失敗；剩下的（拖曳時略過被拖的那一張）在卡片不重疊時與原本等價，放下時本來就不會把自己當目標。Main Quest 已完成的提示沒有在這裡測：獎勵只從 2026-07-17 起算，這個測試環境的「今天」是 2026-04-11。
  - 審查（#290）：Codex 沒有問題。獨立 review 試了 51 個改動，找到 8 個沒被抓到的（3 個等價）：今日計畫拖曳不經過 `currentDailyPlan`（HW-113：前一天的計畫拖曳後從空的開始，已加測試）、拖曳時沒清除上一個標示、一次手勢只判斷一次、把手的 `preventDefault`／`setPointerCapture`／`stopPropagation`；兩個測試沒有先確認卡片真的打開；一個測試的說明沒有對應的檢查；`afterEach` 會丟掉還沒跑的計時器、`navigator.vibrate` 只有通過時才刪除。已全部補上（10 個改動都會讓測試失敗），「點另一張卡片時已打開的卡片不關」是既有的行為，沒有另外鎖定。P2 記為 BUG-135（已修，見上）；離開首頁時移除監聽也一併做了；其他拖曳的問題記為 BUG-136（見 Next）。

- [x] **BUG-134** 首頁每次重畫都在頁面容器上多加一個點擊監聽（TEST-010 檢查首頁時發現，2026-11-27，main 上原本就有）
  - `_setupCardSwipe` 對 `container`（router 一直重用的 `#content`）加上「點外面關閉滑開的卡片、離開編輯模式」的 click 監聽，每次 `renderHome` 都再加一個、從不移除；完成任務、換頁回來都會重畫，點一下就跑很多次。不涉及 auth／schema，接著修正。
  - 完成（v1.42.9）：以 `WeakMap` 依容器記住上一次的監聽，重畫時先移除再加上（與 BUG-124 的做法相同），離開首頁（`renderHome` 回傳的 cleanup）時也移除；沒有新增 export（INFRA-105）。測試：畫 5 次後點一下只處理一次；重畫後仍能關閉滑開的卡片（先確認有打開）、離開編輯模式；離開首頁後在同一個容器點擊不再處理。修正前第一個測試會失敗。

- [x] **BUG-135** 任務清單拖曳排序後，下一次點任務卡片沒有反應（#290 獨立 review 發現，2026-11-27，main 上原本就有）
  - `_drag.wasDragging` 用來擋掉放下後緊接著的那次點擊，但只有「點到卡片且不是把手」才會清除，沒有像今日計畫那樣 50 ms 後清除。放下後的點擊落在把手上、重排會重畫清單、觸控拖曳通常沒有點擊，所以旗標留著，下一次點任務卡片（幾秒後也一樣）被吃掉。TEST-010 第一版的測試把這當成正確行為。不涉及 auth／schema，接著修正。
  - 完成（v1.42.9）：拖曳結束 50 ms 後一併清除 `_drag.wasDragging`（與 `window._isDragging`、今日計畫的做法相同）。測試：放下後緊接著的點擊不加入、50 ms 後的點擊會加入；放下後沒有點擊、5 秒後點任務卡片會加入（修正前失敗）。

- [x] **BUG-133** 設定頁的手動同步可以同時跑兩次（#288 獨立 review 發現，2026-11-27，main 上原本就有）
  - 「同步中」只記在按鈕上：同步時離開設定頁再回來，或設定頁重畫（例如存了一個任務），新的按鈕可以再按，`syncFromRemote()` 會再跑一次（冷卻時間在 `loadFromRemote` 完成後才記下）。手動同步也沒有經過 `app.js` 的排隊（那裡的註解說兩次同時載入可能重複補上傳打卡紀錄）。改為模組層級記住進行中的同步，重畫時按鈕維持停用、完成後恢復。不涉及 auth／schema，接著修正。
  - 完成（v1.42.8）：`storage.syncFromRemote()` 記住進行中的同步，期間再要求同步會拿到同一個結果（不會再載入一次；失敗也一樣，且不記冷卻時間，可以馬上再試），結果出來前就清除。設定頁重畫時若有進行中的同步，按鈕顯示「同步中…」並停用，同步結束後（成功或失敗）若設定頁還在就重畫。舊的按鈕在失敗時只會恢復自己（已不在畫面上），所以這一步也處理失敗的情況。`storage.js` 沒有新增具名 export（新方法在既有的 `storage` 物件上，設定頁以 `?.()` 呼叫），符合 INFRA-105。與 `app.js` 啟動／重新連線的載入仍可能同時進行：`sessions.id` 是主鍵，重複補上傳只會失敗並留到下次，影響很小，沒有在這裡改。
  - 一併做 #288 review 的 P3：首頁今日計畫的 D 級恢復型任務也顯示「回能」（任務清單本來就是）；卡在 0 的 B 級上限測試改為檢查剛好是 B 級的 100（今天已有 95 時只再給 5）；`antigrind.test.js` 裡的上限邏輯副本改成與 `applyDailyCap` 相同。
  - 測試：`storage-mapping.test.js`（同時兩次只載入一次、同一個 promise、之後在冷卻時間內；失敗也共用、沒有冷卻、可再試；立即丟出的錯誤也清除；換帳號後不共用、A 結束不清 B；結果出來時已清除）；`settingsControls.test.js`（重畫時停用與「同步中…」、成功或失敗後恢復、重畫多次也只再畫一次、離開頁面後不重畫）；`home.test.js`（計畫卡的回能）；`sessionFlowSettlement.test.js`（95 + 5）。開 PR 前以改動原始碼驗證：BUG-133 的 7 個改動與上限、計畫卡的改動都會讓測試失敗（一開始沒被抓到的「重畫後同步失敗」已補上測試）。
  - 審查（#289）：Codex 沒有問題。獨立 review 沒有 P1／P2；P3 也一併處理：同步若同步地丟出錯誤，記號會永遠留著（改為 `Promise.resolve().then(...)` 開始，任何錯誤都是失敗並清除）；帳號 A 的同步還沒結束就換成帳號 B，B 的按鈕也會被停用（記號改為記下開始時這台裝置的帳號，只對同一個帳號有效，A 的同步結束也不會清掉 B 的）；重畫時同步結束只重畫一次（`?.disabled` 原本沒有測試）；tasks.md 兩處說明更正。請求一直沒有回應時按鈕會維持「同步中…」到重新整理（supabase 沒有 fetch timeout）；之前離開再回來可以再按，現在不行，這是預期的取捨。這 5 個改動都會讓測試失敗。

- [x] **BUG-129** 手動同步完成時，可能把設定頁畫到別的頁面上（#287 獨立 review 發現，2026-11-27，main 上原本就有）
  - `pages/settings.js` 的同步按鈕在 `syncFromRemote()` 成功後直接 `_renderView(container)`；router 會重用 `#content`，按下同步後換到其他頁，同步完成時設定頁會蓋掉那一頁。「刪除所有佐證照片」（`container.isConnected && …`）與位置情境已有同樣的檢查。改為只在設定頁還在時重畫。不涉及 auth／schema，接著修正。
  - 完成（v1.42.7）：同步成功後只在設定頁還在（`container.isConnected` 且有 `#sync-btn`）時重畫。測試：同步期間換頁，完成後那一頁不變；仍在設定頁時重畫。

- [x] **BUG-130** 編輯任務視窗沒有跳脫儲存的 Emoji 與圖示（#287 獨立 review 發現，2026-11-27，main 上原本就有）
  - 任務清單會跳脫（AUDIT-001），但 `_showTaskModal` 的圖示預覽與 Emoji 預覽直接把 `task.emoji`／`task.iconImg` 放進 HTML，儲存的值若含 HTML 會變成元素（只影響使用者自己的資料）。改為跳脫，並加上與 AUDIT-001 相同的測試。不涉及 auth／schema，接著修正。
  - 完成（v1.42.7）：圖示預覽、Emoji 預覽以 `escHtml` 輸出。測試：含 HTML 的 Emoji 以文字顯示、含引號的圖示留在 `src` 裡，沒有產生 `[onerror]` 元素。

- [x] **BUG-131** 編輯任務改了價值等級，每日 XP 上限仍是原本的（#287 獨立 review 發現，2026-11-27，main 上原本就有）
  - `saved.dailyXpCap` 為 `task?.dailyXpCap ?? capMap[value]`：改成 D（上限 0）後再改回 B 就永遠沒有 XP；S 改成 B 仍保留 300。改為價值等級改變時用新的上限，沒變時保留原本的（自訂值不動）。不涉及 auth／schema，接著修正。
  - 完成（v1.42.7）：等級改變時用新等級的上限（S 300、A 200、B 100、D 0），沒變時保留原本的（沒有上限時用等級的）。已經卡在 0 的 B 級任務：結算時（`sessionFlow.js` 的 `applyDailyCap`，上限只對 B 級有作用）把 0 當成沒有上限（B 級的 100），編輯時也改存 100；沒有任何介面或內建任務會給 B 級 0。注意：內建的 B 級（上限 50）若改成其他等級再改回 B，會變成 100（「保留原本的」只在等級不變時）。測試：B → D → B → S → A、保留自訂的 1、沒有上限時補上、卡在 0 的 B 級編輯後恢復；`sessionFlowSettlement.test.js` 卡在 0 的 B 級仍有 XP、自訂的 1 仍是上限。

- [x] **BUG-132** 任務視窗的 XP 預覽對「恢復」性質的任務顯示會得到 XP（#287 獨立 review 發現，2026-11-27，main 上原本就有）
  - `previewBaseXP` 只看價值、難度與抗拒感，`calcBaseXP` 對 impactType 不是 `task` 的任務給 0（首頁 `home.js` 也刻意不顯示）；恢復／B 在視窗裡顯示「+17」。改為恢復與娛樂都顯示「此任務不提供 XP」。不涉及 auth／schema，接著修正。
  - 完成（v1.42.7）：恢復、娛樂性質不預覽 XP；恢復型顯示「此任務不提供 XP，完成後回能」（`calcEnergyGain` 與等級無關，D 級也會回能；內建的散步、午休都是 D）。測試：恢復的 B／A／D、娛樂、儲存為娛樂但等級不是 D 的任務、改回必要性質後恢復預覽。
  - 開 PR 前以改動原始碼驗證：BUG-129～132 的 10 個改動都會讓測試失敗。
  - 審查（#288）：Codex 沒有問題。獨立 review 沒有 P1；P2：之前已經卡在 0 的 B 級任務仍然卡住（只修了之後的編輯）——已改為結算與編輯都會恢復。P3：恢復型 D 級也會回能（已改為也顯示）、儲存為娛樂但等級不是 D 的預覽（已補測試）、CHANGELOG 用詞；同時在跑兩次同步記為 BUG-133（已完成，見上方）。新的 5 個改動都會讓測試失敗；沒被抓到的 `container.isConnected` 與原本等價（router 一直重用已掛上的 `#content`）。

- [x] **TEST-009** 補上設定頁的測試（2026-11-27）
  - 只加測試、不改 app 程式：新的 `settingsControls.test.js`（與 `settings.test.js` 相同的 mock，另外 mock 佐證照片與匯出模組，只檢查頁面呼叫了什麼）——Pro 功能說明（位置不超出畫面、換一個說明會取代、點別處 180 ms 後關閉）與方案面板（三個方案、不重複開、點方案提示金流即將上線、點外面關閉、280 ms 後移除）；從鎖住的功能前往 Pro 卡片（捲動、scroll 結束或 600 ms 後高亮 2 秒，之後再捲動不會再高亮）；Pro 的 CSV／PDF；偏好設定（完成音效、預設分鐘、新的一天開始時間、進階模式，沒有使用者時不存）；任務清單展開；背景圖片上傳與移除、重啟教學；手動同步的四種失敗提示與按鈕恢復、未登入、同步中再按；佐證照片按鈕（登入與訪客的說明、保留還沒上傳的、沒有照片時不能按、取消、刪除全部要問兩次、雲端沒刪完的提示、離開頁面後不重畫）；登出與清除本機快取；任務視窗（名稱必填、XP 預覽、性質與價值的限制、A 級確認、S 級的原因／成功標準／性質、有效分鐘數、影響類型與每日上限、編輯保留自己的設定、Emoji 與說明、改回 Emoji、關閉）。`pages/settings.js` 80% → 99%（行）。
  - `storage-mapping.test.js`：同步期間（查詢之後、寫入之前）在這台裝置改的任務（拿掉圖示、改成 S 級），寫入時以當下的為準（#286 review 建議；把讀取移回查詢之後就會失敗）。
  - 修正 #285 的 BUG-126 測試在機器忙時會失敗：jsdom 的 `FileReader` 真的讀檔，可能超過測試等待的 20 ms。改為 `FileReader` 與 `Image` 都以 microtask 回應，整個選圖流程在任何計時器之前完成（#287 review 指出第一版改用 `setTimeout(0)` 仍然會在忙的時候失敗；改用 microtask 後，8 份同時跑、有／沒有 coverage 各兩次都通過）。
  - 開 PR 前以改動原始碼驗證：31 個改動中 29 個會讓測試失敗；沒被抓到的兩個與原本等價（說明按鈕本身會 `stopPropagation`，所以延後加上關閉的 listener 不影響；停用的按鈕不會觸發 click）。jsdom 的 selector 不會比對屬性值裡 BMP 以外的 emoji（例如 🚀），測試改用 `dataset` 找按鈕。
  - 審查（#287）：Codex 沒有問題。獨立 review 試了 111 個改動，23 個沒被抓到（10 個等價）。P1：BUG-126 測試的第一版修正仍會在忙的時候失敗（見上）。P2：「只高亮一次」與高亮 2 秒沒有檢查；整個測試沒有檢查照片圖示有被存下。P3：沒有使用者時的進階模式測試沒有真的走到檢查（`confirm` 沒有回答）；任務視窗存檔沒有檢查 `saveTasks`；預覽 4 項、預設開啟音效、清除照片後重畫、難度的 listener、維持性質的編輯、編輯 A 級不再詢問、捲動後的位置。已全部補上，這 12 個改動都會讓測試失敗。review 另外找到 4 個 main 上原本就有的問題，記為 BUG-129～132（見 Next）。

- [x] **BUG-127** S 級任務每日上限的另外兩個繞過方式（#285 獨立 review 發現，2026-11-26，main 上原本就有）
  - (a) 把既有的 A 級任務編輯成 S 級不受上限限制（`settings.js` 只在新增時檢查）。(b) 上限以日曆日（`today()`）計算，但打卡紀錄與每日計畫以 `effectiveToday(newDayHour)` 為一天：23:00 新增 2 個、00:30 再新增 2 個仍在同一個「一天」裡。不涉及 auth／schema，接著修正。
  - 完成（v1.42.6）：(a) 新增 S 級任務或把任務改成 S 級（原本不是 S）都要檢查上限；改成 S 級的任務記下 `sSince`（那一天），之後當天就算在上限裡，改回其他等級時移除，只改名稱等不變。(b) 上限、新任務的建立日期與雲端時間戳記都以 `effectiveToday(newDayHour)` 的一天計算（`_dayOf()`：時間在新的一天開始時間之前算前一天），使用者自己的設定為準。`sSince` 不是雲端欄位：`storage.js` 的 `loadFromRemote` 依 id 把同一個擁有者在這台裝置上的 `sSince`（任務仍是 S 級時）與 `iconImg` 帶回拉下來的任務，所以同步後仍保留（`iconImg` 原本每次同步都會被清掉，一併修正）；跨裝置保留另記為 BUG-128（需核准）。編輯內建任務時保留 `isDefault`（原本會被拿掉並同步成 `is_default = false`，之後就算在上限裡）。
  - 測試：`settings.test.js` 改用固定的時間與時區：23:00 兩個、00:30 被擋、05:30 是新的一天；新的一天開始時間之前的雲端任務算前一天；`newDayHour: 0` 時以午夜為界（午夜前不算、午夜後算）、剛好 05:00 算新的一天、只算 S 級；新任務在 01:30 仍以前一天建立；兩次改成 S 級後第三次（改或新增）被擋、隔天可以；有空間時可以改、隔天改名保留原本的 `sSince`、改回 A 級移除；新任務沒有 `sSince`；編輯內建任務仍是內建，把內建任務改成 S 級也算在上限裡。`storage-mapping.test.js`：同一個擁有者同步後保留 `sSince`（任務已改回 A 級時不保留）與 `iconImg`，其他擁有者（例如訪客）的不帶入，本機的任務清單損壞時仍能同步。開 PR 前以改動原始碼驗證：試了 16 個改動，15 個會讓測試失敗（一開始沒被抓到的兩個——新任務的建立日期在 01:30 的情況、新任務也加上 `sSince`——已補上測試）；剩下的是無法讀取的時間戳記回傳 null 的判斷，拿掉後結果是 "Invalid Date"，同樣不會被算到，為了清楚保留。
  - 審查（#286）：Codex 沒有問題。獨立 review 沒有 P1；P2：每次從雲端同步（開 app、重新連線、設定頁的同步按鈕）都會拿掉 `sSince`，同一台裝置同步一次就能再改 2 個——已改為同步時帶回。P3：三個沒被抓到的改動（`_dayOf` 寫死 5、`<` 改 `<=`、拿掉只算 S 級）已補上測試；編輯內建任務會拿掉 `isDefault`（main 上原本就有，現在會影響上限）已修正；兩處文件說明已更正。新的 9 個改動都會讓測試失敗。第二輪（3aee35a）：保留 `isDefault` 之後，進階模式把內建任務改成 S 級就不會被算到（P2）——改為內建任務只在「建立日期」那一項不算，改成 S 級的 `sSince` 一律算；同步時改在寫入前才讀本機的任務（中間沒有 await，同步期間的編輯不會被蓋掉）、本機清單損壞時不讓同步失敗、`syncableTask` 的註解移回原位。

- [x] **BUG-125** S 級任務的每日上限算錯日期（TEST-009 檢查設定頁時發現，2026-11-26）
  - `pages/settings.js` 以 `t.createdAt === today()`（當地日期）計算今天新增的 S 級任務，但新任務的 `createdAt` 是 `toISOString().slice(0, 10)`（UTC 日期，台灣 00:00–08:00 是前一天），從雲端拉下來的任務則是 `tasks.created_at`（timestamptz，完整時間戳記）。兩者都不會被算到，登入帳號同步後每天都能再新增 S 級任務。`defaultTasks.js` 的建立日期與 `export.js` 的 CSV 檔名也用 UTC 日期。不涉及 auth／schema（只讀 `created_at`，不寫入），接著修正。
  - 完成（v1.42.5）：`settings.js` 的 `_localDateOf()`：`YYYY-MM-DD` 照用，時間戳記取當地日期，無法讀取時不算；內建的預設任務（`isDefault`）不算（它們現在以當天日期建立，否則新帳號第一天只能再新增 1 個；main 上訪客在台灣 08:00 後本來就會這樣）；新任務與預設任務的建立日期用 `today()`，CSV 檔名用 `toLocaleDateString('sv')`。`settings.test.js` 在台北與洛杉磯檢查：雲端時間戳記依當地日期計算（UTC 已是隔天但當地還是前一天的不算）、本機日期在 UTC 以西也照算、新任務以當地日期建立並計入上限、編輯任務保留原本的日期（今天已有 2 個 S 級時仍可編輯）、內建任務不算；`defaultTasks.test.js`、`exportWeeks.test.js` 檢查台北、UTC、洛杉磯的日期。helper 留在 `settings.js` 內，沒有新增 export（INFRA-105）。

- [x] **BUG-126** 設定頁的背景圖片與任務圖示選到無法讀取的照片時沒有任何反應（TEST-009 檢查設定頁時發現，2026-11-26）
  - `settings.js` 的 `_compressImage()` 沒有 `onerror`：照片無法解碼（例如電腦版 Chrome 的 HEIC）或讀取失敗時 Promise 永遠不會結束，畫面沒有任何提示。背景圖片寫入 localStorage 失敗（空間不足）時也會丟出未處理的例外。
  - 完成（v1.42.5）：讀取、解碼或繪製失敗時 reject，兩個選擇器都提示「圖片處理失敗，請換一張照片」，任務圖示維持 Emoji；背景圖片存不下來時提示「這台裝置的空間不足，背景圖片沒有存下來」；失敗後清空 input，可以再選同一個檔案。任務視窗的 z-index 是 50，toast 是 200，所以 toast 看得到（與 BUG-124 的面板不同）。`settings.test.js` 檢查成功（正方形、最多 900／200 px、品質 0.72／0.82）、無法解碼、無法讀取、無法繪製、空間不足；e2e `bug126-settings-image.test.js` 在真的瀏覽器用無法解碼的檔案與真的 JPEG 檢查背景與任務圖示，並確認 input 已清空（修正前找不到提示而失敗）。
  - 開 PR 前以改動原始碼驗證：12 個改動都會讓測試失敗。其中兩個一開始沒被抓到：日期字串的捷徑在台北拿掉也會通過（UTC 午夜在台北同一天），已加上洛杉磯；編輯任務的測試因為 S 級缺少原因而沒有真的存檔，已補上原因並檢查有存。另一個沒被抓到的是多餘的型別檢查，已移除。
  - 審查（#285）：Codex 沒有問題。獨立 review 沒有 P1；兩個 P2：e2e 的任務圖示那一半檢查到的是背景圖片留下的 toast（2.5 秒），圖示選擇器卡住也會通過；「可以再選同一個檔案」完全沒有測試（jsdom 看不到）。已改為先移除舊的 toast、檢查 `input.files.length` 為 0，並補上真的 JPEG 成為圖示；兩者拿掉後 e2e 都會失敗。P3 也補上：編輯測試加上今天已有 2 個 S 級（抓得到拿掉 `!isEdit`）、`img.onload` 裡出錯（例如沒有 2D context）也 reject、測試用 PostgREST 的 6 位小數時間戳記、內建任務不算。另外兩個既有的繞過方式記為 BUG-127（已於 #286 完成，見上方）。

- [x] **BUG-124** 佐證面板確認後的兩個問題（#283 獨立 review 發現，2026-11-26，已在 main 上）
  - (a) `ui/proofSheet.js` 把新縮圖綁定時以該列為範圍（`bindProofThumbs(logItem, …)`），之後把這張照片設為個人空間展示，其他列原本的 ✓ 不會清掉，首頁 Orbit Window 的成就照片也不會更新（首頁自己的 `onPhotoWallChange` 沒有被呼叫），要等頁面重畫。要改需要讓 `sessionRow.js` 提供「只綁這一個縮圖、範圍是整個列表」的方式，並讓首頁的更新也被呼叫；兩者都是 SHELL 模組，要注意 INFRA-105（不能讓既有 SHELL 模組 import 另一個的新 export），接著設計並修正。
  - (b) `saveProof()` 寫入 localStorage 失敗（空間不足）時會丟出例外，面板停在那裡、沒有任何提示。應該提示「這台裝置的空間不足，照片沒有存下來」並保留面板讓使用者跳過。
  - 完成（v1.42.4）：(a) 面板放入縮圖後，從縮圖發出可取消的 `orbit:proof-added` 事件；`sessionRow.js` 的 `bindProofThumbs` 在它綁定的列表上接住（每個列表一個 listener，最新一次 render 的設定為準），以整個列表為範圍、用頁面自己的 `onPhotoWallChange` 綁定這個縮圖（首頁因此也會更新 Orbit Window 的成就照片）。沒有頁面接住時（舊的快取 `sessionRow.js`），面板照原本的方式只綁這一列。沒有新增 export，符合 INFRA-105。(b) `saveProof()` 失敗時在面板裡的 `#proof-msg`（`role="status"`）顯示「這台裝置的空間不足，照片沒有存下來」，不排入雲端、不放縮圖，面板留著；照片處理失敗的提示也改在這裡（「圖片處理失敗，請換一張照片」），選下一張照片時清除。
  - 測試：`sessionRowProofAdded.test.js`（新照片的開關會清掉其他列的 ✓、呼叫頁面的 handler、預覽可開；重複 render 只用最新的 handler 一次；沒有列表時不接）、`proofSheetFlow.test.js`（頁面接住時面板不自己綁定；空間不足時的提示與面板留著）、e2e `bug124-proof-wall.test.js`（首頁實際流程；修正前其他列的 ✓ 不會清掉）。
  - 審查（#284）：Codex 沒有問題。獨立 review 的 P1：空間不足的 toast（z-index 200、離底部約 84 px）被面板（z-index 500）蓋住，使用者仍然看不到說明，因此改為在面板裡顯示（處理失敗的提示同樣如此）。P3 也補上：已被內層列表接住的事件不再處理（`defaultPrevented`）；測試加上點舊列的開關只切換一次（抓得到重新綁定整個列表）、非縮圖發出的事件不接；空間不足的測試改為 `mockImplementationOnce`，並確認下一張照片會清除訊息後存下；e2e 改為檢查 Orbit Window 的成就照片換成新照片（原本的 toast 檢查在修正前也會通過），並加上空間不足的情況（訊息在 `elementFromPoint` 是最上層、面板留著、略過可關閉）。開 PR 前以改動原始碼驗證，10 個改動都會讓測試失敗。

- [x] **TEST-008** 補上照片佐證的測試（2026-11-26）
  - 只加測試、不改 app 程式：`proofSheetFlow.test.js`——全螢幕照片（點一下淡出後移除）；佐證面板（任務名稱以文字顯示、選照片前不能確認、固定在畫面底部）；選照片（壓縮後預覽、處理失敗的提示、取消選擇）；確認（存在這台裝置；只有登入且有已存 session 的帳號才排入雲端備份；縮圖放進該筆紀錄、在 XP 之前、取代雲端的佔位、不重複，以及個人空間照片牆的提示）；略過或點面板外關閉；拍照模組載入失敗時不開面板。`ui/proofSheet.js` 57% → 100%。
  - 開 PR 前以改動原始碼驗證：17 個改動都會讓測試失敗。jsdom 的 `element.querySelector('#id')` 在文件有重複 id 時會回傳 null（瀏覽器不會），測試因此等前一個面板關閉後再開下一個，與 app 的實際情況相同。
  - 審查（#283）：Codex 沒有問題。獨立 review 再試了 27 個改動，17 個沒被抓到，三個 P2：照片與面板移除的時間只在點擊後立刻檢查（改成 0 ms 也會通過）；只有一筆紀錄，縮圖放錯列也不會失敗；「蓋在最上層」「固定在底部」只檢查了 position。已補上：199／200 ms、299／300 ms 的前後檢查、三筆紀錄（上方有另一個雲端佔位、下方已有縮圖）只改目標列、z-index 600 高於面板的 500、inset 與 bottom；P3 也補上（等待照片處理的結果而不是呼叫、拍照模組載入失敗時不顯示提示、錯誤時的完整參數）。這些改動都會讓測試失敗。另外發現 BUG-124（見 Next）。

- [x] **BUG-123** 成長報告 PDF 的每週圖表標籤在 UTC 以東（包括台灣）早一天（#281 獨立 review 發現，2026-11-26）
  - `export.js` 的 `_weekStart()` 以當地午夜算出週一，再用 `toISOString()` 轉回日期——那是 UTC 日期，在台灣（UTC+8）變成前一天週日（11-25 那週標成 11/22）。每週的總數正確，只有標籤錯。改為以當地日期格式化（`toLocaleDateString('sv')`）。不涉及 auth／schema，接著修正。
  - 完成（v1.42.3）：`_weekStart()` 與「全部時間」報告的檔名改用當地日期（`toLocaleDateString('sv')`）。`exportWeeks.test.js` 以台北、Kiritimati、UTC、洛杉磯各自產生報告（每次清空上一次的結果），檢查每週標籤都是週一（11/2、11/23、11/30）與檔名的當地日期；修正前台北標成 11/1、11/22、11/29。

- [x] **BUG-122** 登入帳號的個人頁「使用天數」顯示 NaN、「加入於」顯示原始時間戳記（#281 獨立 review 發現，2026-11-26）
  - `pages/profile.js:50` 以 `user.createdAt + 'T00:00:00'` 計算加入至今的天數；登入帳號的 `createdAt` 來自 `profiles.created_at`（timestamptz，例如 `2026-10-01T12:34:56+00:00`），接上後是無效日期，天數變成 NaN。第 118 行也直接顯示這個時間戳記。訪客的 `createdAt` 是 `YYYY-MM-DD`，沒有問題。改為：先取當地的加入日期（時間戳記用 `new Date(...)` 再轉當地日期，日期字串用當地午夜），天數與顯示都用它。不涉及 auth／schema，接著修正。
  - 完成（v1.42.3）：`profile.js` 的 `_localDateOf()`：日期字串照用，時間戳記取當地日期，缺少或無法讀取時用今天；天數與「加入於」都用它。天數改為日曆天數（含加入當天，DST 前後不會差一天），不存在的日期（例如 2026-13-45）也改用今天。`profile.test.js` 在台北與洛杉磯檢查訪客日期與帳號時間戳記（微秒、跨日的 20:30 UTC），以及缺少、無法讀取、不存在的日期與 DST 後一小時；修正前顯示 NaN。#282 獨立 review 指出訪客日期原本只在台北檢查（UTC 午夜在台北剛好同一天，拿掉判斷也不會失敗），已補上洛杉磯。

- [x] **BUG-121** 晨間報告的日期在 UTC 以西的時區少一天（#280 獨立 review 發現，2026-11-26）
  - `dayCycle.js` 的 `showDailyReport()` 以 `new Date(yStr)` 顯示昨天的日期；`'YYYY-MM-DD'` 會被當成 UTC 午夜，在 UTC 以西（例如美洲）顯示成前一天（昨天是 11-25 卻顯示 11月24日）。台灣（UTC+8）不受影響。改為 `new Date(yStr + 'T00:00:00')`（當地午夜），並在測試中以 UTC 以西的時區檢查標題。不涉及 auth／schema，不需核准，下一個 PR 修正。
  - 完成（v1.42.2）：改為 `new Date(`${yStr}T00:00:00`)`。`dayCycleRhythm.test.js` 在洛杉磯、帕果帕果、UTC、台北、基里巴斯 Kiritimati（UTC+14）五個時區檢查標題都是昨天（並確認時區真的切換了）；修正前在洛杉磯會顯示「11月24日」。#281 獨立 review 以 418 個時區、1990–2035 每一天驗證，包含午夜被跳過或重複的日子。同一次 review 找到另外兩個日期問題（已在 main 上）：BUG-122、BUG-123（見 Next）。

- [x] **TEST-007** 補上跨日流程的測試（TEST-006 之後的下一項，2026-11-26）
  - 只加測試、不改 app 程式：`dayCycleRhythm.test.js`，以真的 engine 計算每一天——每週一致性獎勵（週一、前 7 天有 5 個有效日給 60 XP 且只給一次；4 天、當天與第 8 天不算；其他日子不檢查；以使用者自己的換日時間判斷週一）、跨日監看（只啟動一次；換日時重新載入計畫、套用當天主題、顯示報告；能量已重設或已登出時不顯示）、晨間報告（休息日／成長中／有效日、每一條建議與最多三條、XP、有效任務數、價值分布、XP 前三的任務、依換日時間判斷昨天）、保護卡的確認（取消與放棄）、從連勝區重新顯示、說明氣泡（同時一個、位置、下一次點擊關閉）、45 天解鎖慶祝。`dayCycle.js` 72% → 100%。
  - 開 PR 前以改動原始碼驗證：22 個改動都會讓測試失敗（第一輪有三個沒被抓到：登出後的換日要在預設的 05:00 之後、只有娛樂的一天、任務原本就依 XP 排好，已補強）。
  - 審查（#280）：Codex 沒有問題。獨立 review 再找到四個 P2（16 個沒被抓到的改動）：上週領過獎勵後這週不能再領也不會失敗；換日監看的週期、登出時日期仍往前、報告之後的晨間視窗；連勝 1 天與「連勝中但非有效日」的建議、需要四捨五入的娛樂時數；同一任務的 XP 相加、無效的紀錄不列入前三。都已補上，12 個改動都會讓測試失敗；P3 補上說明氣泡的 z-index 與未被夾住的位置、沒有 totalXP 時從 0 起算。另外發現 BUG-121（見 Next）。

- [x] **TEST-006** 補上 Pro 專注計時的測試（TEST-005 之後的下一項，2026-11-26）
  - 只加測試、不改 app 程式：`focusTimerPro.test.js`——Pro 的時長選擇（任務建議的最少分鐘、低於建議時的提醒、預設時長與自訂時長互相清除、記住上次的時長〔預設或自訂〕、不是正數的時長視為沒有選）、倒數到選定時長自動結束並響結束音、詢問結果、Pro 的備註隨結果送出（免費使用者沒有）、達到最低有效時間時響兩聲且只響一次（關閉聲音、免費使用者、沒有 Web Audio 時不響）、不存在的任務與已在進行中。`focusTimer.js` 67% → 89%。
  - 開 PR 前以改動原始碼驗證：14 個改動都會讓測試失敗（第一輪有兩個沒被抓到：自訂時長 0 測不到「必須是正數」、第二次開始時沒檢查選擇視窗；已補強）。
  - 審查（#279）：Codex 沒有問題。獨立 review 找到三個 P2（斷言沒有作用）：「計時已停止」在拿掉 `clearInterval` 時仍通過（之後每秒重複結束、響聲、開結果視窗，只是沒人按）；小視窗原本就是隱藏的；按「自由計時」時沒有先選時長。已改為：倒數途中縮成小視窗、分頁睡過目標時間、結束後不再響也不再開第二個結果視窗、結果的分鐘數是目標而不是實際經過、選了時長仍按自由計時。P3 也補上：10 分鐘以下的顯示、提醒的邊界（剛好等於建議時間不提醒）、自訂改回預設時清掉提醒、倒數結束時立刻停止桌面模式的感測器（不是等選完結果）。7 個改動都會讓測試失敗；環境音在 jsdom 沒有麥克風，無法測。

- [x] **TEST-005** 補上呼吸稱號的狀態與路由的導覽測試（TEST-004 之後的下一項，2026-11-26）
  - 只加測試、不改 app 程式：`titleBreathingState.test.js`（Lv.50 起日之呼吸的解鎖：每個條件各自不成立時都不解鎖——有效日 70%、S／A XP 60%、前三流派 75%、單一流派未滿 45%；新流派要連續三天領先才換上、狀態存在這台裝置；說明視窗的主／副流派、未解鎖說明、文字跳脫、關閉）、`routerNavigation.test.js`（底部列與滑動方向、超過 200 ms 才顯示載入中、頁面載入失敗時回首頁並提示、左右滑動換頁與不換頁的情況：太短或偏垂直、第一頁與最後一頁、輸入框與剛打完字、拖曳中、全螢幕照片）。`titleBreathing.js` 54% → 98%、`router.js` 69% → 99%。
  - 依 #277 的經驗，開 PR 前先以改動原始碼驗證：19 個改動中 17 個會讓測試失敗；剩下兩個無法觀察（「至少 5 筆」被 70% 有效日涵蓋、文字中的 `>` 本來就會被序列化為 `&gt;`），刪掉了對應的空測試。
  - 審查（#278）：Codex 沒有問題。獨立 review 找到兩個 P2：載入中提示只測了慢的情況（拿掉 `clearTimeout` 時，200 ms 內載完的頁面與失敗後的首頁會被提示蓋掉，沒有測試失敗）；輸入框裡的滑動因起點被重設為 (0, 0) 而變成垂直移動，防護沒有真的被測到。已補上快速載入與失敗後計時器的檢查、改從畫面上方開始滑動，並補上 P3（同一頁不滑動、不在順序裡的頁面、☆、兩列標示、🔒、`&` 的跳脫）；11 個改動都會讓測試失敗。沒做的 P3：門檻的精確邊界（各條件已能單獨擋下解鎖）、亂序執行時第一個測試依賴「第一次轉場」。

- [x] **TEST-004** 補上幾乎沒有單元測試的小模組（擁有者 2026-11-26：「不用停 能做就一直做吧」）
  - 起因：以 `vitest --coverage` 量 `pwa/js` 全部模組（原本設定只量 3 個檔案）：行覆蓋率 80.3%，`theme.js` 8%、`platform/share.js` 6%、`platform/badge.js` 與 `swUpdate.js` 0%、`authFlow.js` 42%。
  - 只加測試、不改 app 程式：`theme.test.js`（主題與外觀、Pro 每日隨機主題、背景圖、Liquid Glass 反光：指標緩動、傾斜上限、觸控螢幕 280 ms、iOS Chrome 靜止、iOS 動作權限只問一次）、`platformShareBadge.test.js`（分享與剪貼簿退回、App 徽章、本機提醒）、`swUpdate.test.js`（註冊、首次安裝不顯示、每次更新一個重新整理橫幅）、`authFlowForms.test.js`（登入／註冊訊息、密碼顯示、Google 登入錯誤、忘記密碼與設定新密碼的對話框）。四個模組分別到 99%／100%／100%／100%，`authFlow.js` 到 100%；整體行覆蓋率 82.4%。
  - 審查（#277）：Codex 沒有問題。獨立 review 以改動原始碼驗證測試，找到兩個 P2：SW 註冊失敗的測試在拿掉 `.catch` 後仍會通過（`vi.fn` 自己處理了回傳的 promise，改用一般函式）；BUG-120 原本寫成「顯示誤導的訊息」，實際上訊息被切換分頁隱藏、完全不出現（已更正，測試也改為固定現況）。P3：節流、缺少感測值、提醒延遲、橫幅插在最前面等斷言補強到改動原始碼會失敗。
  - `vitest.config.js` 的 coverage 改為 `pwa/js/**/*.js`，`npm run test:coverage` 才看得到全部模組。
  - 發現：BUG-120（註冊後自動登入失敗時畫面沒有任何說明，開啟「確認 email」後每個新註冊都會遇到；需核准，見 Next）。

- [x] **PS-260** 主題套組：10 個 3D 角色（男女各 5）與各自的房間、裝飾（使用者 2026-11-25：「接著請新增3D角色 需要至少10個不同的風格 男女各半 背景等物件也要有對應角色的整套設計 每次完成一個段落就請開PR 並merge避免任務中斷 也讓任何agent可以接手繼續開發 然後持續繼續開發 不用特別問我除非必要」）
  - 完成（2026-11-26，A–E 共 7 個 PR，v1.41.33–v1.42.0）。提案與分段：[`docs/ps-260-character-sets-proposal.md`](docs/ps-260-character-sets-proposal.md)。每段一個 PR，合併後才開始下一段；任何 agent 都可以從下一個未完成的段落接手。
  - 十套：太空人／武士／偵探／主廚／探險家（男），魔法師／偶像／園藝師／駭客／海洋學家（女）；房間與裝飾見提案 §2，id 在 `art-pipeline/ps260-sets/sets_catalog.py`。
  - [x] **PS-260A** 提案＋10 個主角的 Q 版 sprite（120 張）、`outputs.json`、預覽、測試（runtime 還不使用）。完成（#269，v1.41.33）：每張 15.6–22.5 KB、共 2.25 MB；試渲染時修正了胸前印花透出、圍裙浮空、鞋底讓人站低、帽尖碰到畫布上緣。
  - [x] **PS-260B** 10 套房間風格（Q 版＋像素版，白天＋夜晚）＋各自的窗外；B1（男性 5 套）、B2（女性 5 套）各一個 PR
    - [x] **PS-260B1** 太空站、劍道場、偵探事務所、法式廚房、叢林營地（#271，v1.41.35）。風格可指定自己的窗外（`scene.build_exterior`：星空＋行星、竹林、叢林、花園、海底，或換顏色的城市），植物與星點沿著穿過窗戶的視線放置，地面是只在窗內看得到的楔形；`render_pack.py --prop-boxes` 只渲染家具會留下的框，每個光線從約 30 分鐘降到約 10 分鐘。家具裁切掉的像素最多 140（限制 400）。#271 的獨立 review 指出只渲染框時看不到框外：`process_pack.py` 現在會讓碰到渲染外圈邊緣的家具失敗，改用整張重新渲染（書架在 4 張中如此）；整張渲染顯示劍道場白天書架的淡影子在框外有 617 像素，所以劍道場的 `shadow_floor` 改為 72（降到 66）。
    - [x] **PS-260B2** 魔法塔、偶像練習室、溫室花房、賽博空間、海底研究站（v1.41.36）。沒有家具碰到渲染外圈邊緣，裁切掉的像素最多 120。
  - [x] **PS-260C** 裝飾（Q 版＋像素版，白天＋夜晚）：每個房間的 6 件 PS-250F 裝飾＋該套組自己的 2 件（20 件新模型）
    - [x] **PS-260C1** 男性 5 套房間的裝飾（太空站、劍道場、偵探事務所、法式廚房、叢林營地）（v1.41.37）。10 件新模型在 `ps244-blender/decor_sets.py`，兩個固定位置（後牆、右前方地板 z 32；後牆的 z 在 #274 review 改為 23，畫在書架之上，避免書架夜晚的淡影子蓋在上面）；夜晚會發光的部分只用自發光材質，不改共用的房間渲染。6 件 PS-250F 裝飾以 `--decor-boxes` 渲染、裁到預設框，裁掉的像素最多 757（法式廚房夜晚懶骨頭的淡影子尾端，與 PS-250F2 夜貓工作室落地燈的 729 同類；上限 1000）。`previews/sets/` 有每套主角＋房間＋裝飾的完整預覽。
    - [x] **PS-260C2** 女性 5 套房間的裝飾（魔法塔、偶像練習室、溫室花房、賽博空間、海底研究站）（v1.41.38）。#273 review 修正的魔藥瓶與水族箱在渲染前就修好；魔法塔的 2 件在修正後重新渲染。溫室花房夜晚懶骨頭的淡影子在框外裁掉 1092 像素，溫室的 `shadow_floor` 改為 72（降到 454，與劍道場相同做法），並用原本的渲染重新處理溫室房間的家具；最大的裁切是賽博空間夜晚落地燈的 908（燈桿影子落在框外近黑的牆上，看不到；PS-250F2 夜貓工作室的落地燈同樣是 729）。
  - [x] **PS-260D** 10 個主角的像素版（選擇介面列出的都要有兩種畫風，所以在 runtime 之前）。完成（#270，v1.41.34）：不需要渲染，由 PS-260A 的 sprite 依 PS-250D 的方式縮小（92 格、32 色、1 px 描邊、×4），每張 5.7–8.2 KB、共 829 KB；只依賴 A，所以比 B、C 先合併。`pixel-outputs.json` 記錄每張的 Q 版來源與 SHA-256，Q 版重新渲染而沒有重做像素版時測試會失敗。
  - [x] **PS-260E** runtime（v1.42.0）：10 個主角加入角色目錄（`characterCatalog.js`），10 個房間加入房間清單（`SET_ROOM_IDS`），每個房間的 2 件裝飾只在自己的房間出現（`ROOM_DECORATIONS`，白天與夜晚的位置取自 `decor-placements.json`，測試會比對；載入失敗時不畫，因為預設房間沒有對應的裝飾）。Edit Mode 新增「主題套組」：一鍵換成該套的主角與房間、並顯示房間的 2 件裝飾，畫風與 Companion 不變；主角、房間、裝飾也都能分開選，列在 PS-250 的選項之後。有自己窗外的房間不疊 PS-251B 的晨昏窗景。房間縮圖由 `thumbnails.py` 產生（Q 版與像素版各 10 張）。都不預先快取，第一次顯示時才下載。
    - PS-243 延後載入 JS 預算：擁有者 2026-11-26 同意放寬 4 KB（304 → 308 KB，315,392 B）。提案 §4 建議把套組資料放 JSON，實作時套組資料與介面共 +2,799 B gzip，放在 JS 模組裡不需要另外下載、離線也能用，所以沒有拆成 JSON；目前 313,662 B，剩 1,730 B，下一個加大個人空間 JS 的任務仍要先看預算。
  - 實機上看 10 套的效果（iPhone、Android、主畫面 PWA）屬於 PS-243 的人工驗收。
  - [x] **PS-260F** 離線時的套組房間（#275 獨立 review 的兩個 P3，使用者 2026-11-26：「好啊 繼續做」）（v1.42.1）：首頁與個人空間的圖片在套組房間載入失敗、退回預設房間時，早晨／傍晚會顯示預設房間的城市窗景（先放隱藏、不下載的窗景圖），並拿掉套組的專屬裝飾（`data-room-only`），與 Pixi 場景相同；Edit Mode 裡沒有預設圖的專屬裝飾在離線時顯示空的虛線框（`data-unavailable`，以 CSS `content` 換掉瀏覽器的破圖示），外觀說明補上一句。PS-243 延後載入 JS 313,946 / 315,392 B，剩 1,446 B。

- [x] **UI-205** 主畫面圖示換回 UI-203 的版本（擁有者 2026-11-29 在選圖單上選了舊版；v1.42.28）
  - `art-pipeline/app-icon/icon.svg` 與 `pwa/assets/` 的四個 PNG 直接從 UI-204 前一個 commit（7de6c48^）還原，逐位元組與 UI-203 上線時相同，沒有重新產生（`npm run icons` 換一個 Chromium 版本可能有些微差異，見 make-icons.mjs）。移除只為 UI-204 產生螺旋用的 `art-pipeline/app-icon/generate-icon.mjs`；它沒有被其他檔案引用。
  - `npm run bump`（patch）：service worker 的快取名稱跟著改，已安裝的使用者才會拿到舊版 PNG（cache-first）。iPhone 仍要刪掉主畫面圖示、重新加入。

- [x] **UI-204** 主畫面圖示改為「上升的軌道」（擁有者 2026-11-21：「都有開PR 並merge吧」；v1.41.32）
  - 起因：以 iPhone 圖示 skill（yoyoCadence/Iphone_Icon_AI-skill）實測 Orbit。UI-203 的圖示在 29pt 辨識度沒問題，但「紫色行星加環」是任何叫 Orbit 的 app 都能用的圖（VPN、瀏覽器、天文），看不出 Orbit 的核心「成長」；三顆星在 40pt 以下只是雜點，環伸到圖示的 88%。
  - 新設計：同樣的紫金配色、行星與軌道；軌道改成越轉越寬、越亮的螺旋（1.75 圈，看得到內圈細、外圈粗兩段），代表每天的努力累積成軌跡；末端的金色衛星是光源，從右上照亮行星。三輪修改：只看得到一圈、成長讀不出來且分段有條紋 → 1.75 圈、不透明的分段；環的影子在行星上像土星的條紋 → 淡化；亮芯太早開始、左下搶過金色衛星 → 只在最後四分之一。
  - 來源：`art-pipeline/app-icon/generate-icon.mjs` 產生 `icon.svg`（SVG 無法沿著路徑改變線寬與顏色，所以把螺旋取樣成互相重疊一個取樣點的不透明小多邊形；後半段畫在行星之前，前半段之後）。輸出與審過的設計逐位元組相同（只有開頭註解不同）。`npm run icons` 照舊產生 `pwa/assets/` 的四個 PNG。
  - 測試：`tests/e2e/ui203-app-icon.test.js` 通過（滿版 reach 0.469、maskable 0.375）。第一版因為金色衛星的光暈尾端超出範圍而**失敗**（maskable 0.419 > 0.4），改小光暈後通過——這個測試擋住了一個肉眼看不出的問題。
  - `npm run bump`：service worker 的快取名稱跟著改（圖片是 cache-first，不換快取名稱的話已安裝的使用者會一直拿到舊 PNG）。iPhone 仍要刪掉主畫面圖示、重新加入才會換新圖示（同 UI-203）。
  - 取捨（已在 PR 說明）：意義與動態感更強；小尺寸下兩版都仍讀作「有環的行星」，品牌辨識沿用；行星變小、被遮住得比較多。

- [x] **HW-112D 後續 2** 訪客設定不沿用帳號的快取資料；#265 審查 P3（v1.41.31）
  - 帳號 A 的遠端讀取失敗、這台裝置快取的是另一個帳號 B 的使用者時，登入畫面可選「以遊客身分繼續」；B 沒有任務就會開訪客設定，之前沿用 B 的 id、名字、經驗值，把訪客寫進 B（`upsertProfile` 因登入的不是 B 而留下待同步，B 之後登入時就把訪客名字送上去）。現在訪客設定若發現快取的使用者是這台裝置同步過的帳號（storage.js 在帳號第一次遠端讀取成功時寫入的 session sync cutover 標記 `yoyo_sessionSyncCutover:v1.21:<帳號>`），就以全新的訪客資料開始。遊客自己的本機使用者沒有這個標記，照舊沿用（含 PRO-014Q Q6 重建 profile 的情境）。標記的 key 不從 storage.js 匯入（INFRA-105），測試比對兩邊一致。
  - 未處理（既有，不急）：同樣情境下 B 的快取**有**任務時，「以遊客身分繼續」會直接用 B 的本機資料進入訪客模式（顯示與寫入 B 的快取，雲端寫入因登入帳號不同而被擋下、留待 B 登入時同步）。要改需決定此時訪客應看到什麼（空白開始或拒絕），先記錄。
  - 審查（#266）：Codex 沒有問題；獨立審查沒有 P1／P2。P3 #1 於 #267 補測試：登入帳號自己的設定（有同步標記）照舊沿用自己的資料（拿掉「只限訪客」的條件時，帳號的經驗值、連續天數與試用會被歸零並同步上去，這個測試會失敗）。未改（記錄）：(2) `storage.getSessions()` 不依擁有者過濾，上述情境中新的訪客仍會看到 B 快取的紀錄、精力與今日計畫（只在本機，不會上傳），與「B 的快取有任務」一併待決定；(3) 另一個分頁存入的是訪客（不是帳號）時，重新載入後仍顯示「另一個分頁切換了帳號」（僅文字）。
  - #265 審查 P3：頭像讀取（`FileReader.onload`）也檢查是否仍是最新一次開啟的設定；訪客設定重新載入時，只有已儲存的是一個帳號才設「切換了帳號」的提示旗標（另一個分頁登出時不設）。
  - 測試（`appBootSequence`）：快取同步過的帳號 → 新的訪客 id、經驗值歸零；遊客自己的使用者 → 沿用；標記 key 與 storage.js 一致；讀取中重新開啟 → 預覽維持預設；另一個分頁登出 → 重新載入但不設提示。三項修正各自移除時對應測試都會失敗。

- [x] **HW-112D 後續** 初次設定畫面與另一個分頁、backfill 後補傳照片（v1.41.29；#262 第二輪審查 P3 #2、#263 獨立審查 P3 #1）
  - `showSetup()` 每次開啟都在同一個表單上多加一組 listener（頭像按鈕、頭像檔案、送出），較早的仍會執行並用它開啟時的帳號再存一次。現在以 `_setupGeneration` 計數，只有最新一次開啟的 listener 動作。
  - 訪客設定（`ownerId` 為 null）開啟時記下已儲存的帳號；送出時若已改變（另一個分頁登入了帳號、這個分頁沒收到 SIGNED_IN），改為重新載入，不寫入：之前會沿用那個帳號的 id，把訪客名字上傳到它的 profile，`saveTasks(預設任務, 那個帳號)` 也會把它快取的任務當成刪除送出。登入帳號的設定沿用原本的 `_currentSession` 比對。
  - `_loadRemote()`：`loadFromRemote` 的 backfill insert 在它 resolve 之後才完成；完成後再 `flushProofSync()` 一次，讓等待紀錄的照片（HW-112D (c) 的重新上傳清單）立刻排入上傳。讀取失敗時不送。
  - 審查（#264）：Codex 沒有問題；獨立審查沒有 P1／P2。P3 於 #265 改：額外的 flush 只在真的有 backfill 時才送（`Promise.all([])` 是 `[]`，原本每次同步都多送一次）；訪客設定重新載入前設定提示旗標；重新開啟設定時清掉頭像預覽與檔案欄位；`_setupGeneration` 移到 `showSetup()` 的 JSDoc 上方。
  - ~~待辦（#264 審查 P3 #5）：訪客設定沿用另一個帳號快取的 id~~ 已於 #266 完成（v1.41.31，見 Done）。
  - 測試（`appBootSequence`）：兩次開啟只存一次、不重新載入；訪客設定開著時另一個分頁存入帳號 → 重新載入、不存使用者也不存任務；backfill 完成後再 flush 一次。三項各自移除時對應測試都會失敗。

- [x] **HW-112D (c)** 清理雲端遺留的佐證照片（v1.41.28；擁有者 2026-11-19 同意「安全地做」）
  - 來源：刪除紀錄時，雲端照片的刪除排不進佇列（儲存空間滿），或離線時關掉 app，照片就留在雲端。
  - 新模組 `platform/proofSweep.js`（SHELL）：`sweepOrphanCloudProofs(ownerId, { sessions })`，在 `app.js` 的 `_loadRemote()` 成功、`flushProofSync()` 之後執行，`sessions` 是這個帳號在這台裝置已儲存的紀錄（已儲存的使用者不是這個帳號時不跑）。每個帳號在這台裝置每 7 天最多一次（`orbit_proofsweep_at:<帳號>`，完成才記錄）。
  - 刪除條件（全部成立）：物件滿 30 天（別台裝置剛上傳、紀錄還在路上的照片很新）；這台裝置沒有這個紀錄、也不在上傳佇列；伺服器 `sessions` 沒有這個 id（`select('id').eq('user_id', 帳號).in('id', 每批 100 個)`）。物件時間讀不到的不刪。
  - 安全檢查：伺服器查詢同時帶入最多 5 個這台裝置「已確認在伺服器」的紀錄（沒有 `_syncPending`、不在待同步名單）當作證明，任何一個沒回來就停止（RLS 或 token 問題讓查詢靜默回傳空集合時，不會把每張照片都當成孤兒）；沒有可用的證明就不跑。查詢、列出、刪除任何錯誤都停止且不記錄；刪除前再確認登入的帳號；每次最多刪 100 張。
  - 重新上傳（#263 Codex P2）：裝置 A 的照片已上傳、紀錄卻一直沒上伺服器時，B 的清理可能在 30 天後刪掉雲端那份；A 的紀錄之後同步時原本不會重新上傳照片，之後 A 登出就會清掉最後一份。現在 `proofSync` 每次 flush 記下「紀錄還沒上伺服器、本機有照片」的 id（`orbit_proofsync_recheck:<帳號>`，在 `sessionsNotOnServer.js`），紀錄確認上伺服器後重新排入上傳（雲端還在就是「已存在」）；在那之前 `uploadedLocalProofIds()`／`unsureProofPhotos()` 都把它算成還在等，登出與「清除這台裝置」都會保留本機這份。上傳佇列寫入失敗時清單保留，下次再試。
  - 審查（#263 第三輪）：Codex P2（與獨立審查 P3 #2 相同）已改：儲存空間滿、重新上傳清單寫不進去時，紀錄還沒上伺服器的照片這一輪不上傳、留在上傳佇列（之前會照樣上傳並移出佇列，之後就沒有任何記號會再上傳）。補測試：寫入清單失敗時不上傳、空間恢復後先記錄再上傳；`unsureProofPhotos()` 把清單中的照片算成還在等。
  - e2e `hw112d-proof-sweep` 在本機平行連跑時偶發失敗，原因都在測試替身：(1) 測試在攔截到 DELETE 時就檢查「已清理」記號，但記號在刪除回應回來後才寫，改成輪詢；(2) 替身的伺服器沒有 profile／任務，SIGNED_IN 路徑先跑時會進設定畫面，補上 profile 與任務；(3) 「一週內不再清理」改由單元測試涵蓋，移除 e2e 中的重新載入。修正後平行連跑 24 次全過。
  - 獨立審查第三輪沒有 P1／P2；未改的 P3（不急，記在這裡）：(1) ~~backfill 完成後再 flush 一次~~ 已於 #264 完成；(2) v1.41.27 以前的裝置登出時會丟掉紀錄未上伺服器的本機照片，若那筆紀錄 30 天後才到，新裝置的清理可能刪掉雲端那份；(3) 帳號在這台裝置第一次 `loadFromRemote` 成功之前（session sync cutover 未完成），沒有旗標也不在待同步名單的紀錄不會被記入重新上傳清單；(4) 同一台裝置兩個分頁可能同時清理（重複刪除無害）。
  - 獨立審查（#263）：P1 與 Codex P2 是同一條路徑（照片先上傳、紀錄晚到超過 30 天），已由上一點的重新上傳解決。P3 一併改：每一批伺服器查詢都帶證明紀錄（之前只有第一批，token 中途變成匿名時後面的批次會被當成「沒有紀錄」）；補「列出後到刪除前登入帳號改變」的測試。未改（不急）：30 天以裝置時鐘計算（時鐘調快會提早清理，但有重新上傳與本機保留，不會遺失）；同一台裝置兩個分頁可能同時清理（重複刪除無害）。
  - `app.js` 以 `_sweepOrphanProofs()` 呼叫，永不拋錯（在每次同步的背景執行；#263 第一次 CI：`appBootSequence` 的 storage 替身沒有 `getSessions`，造成未處理的 rejection，本機只看了測試數字而漏看 vitest 另外列出的 Errors；之後本機驗證一律看 vitest 的結束碼）。
  - 補強：新模組 `platform/sessionsNotOnServer.js` 讀 storage.js 的待同步紀錄（`yoyo_sessionSyncPending:<帳號>`）與 `_syncPending` 旗標。`uploadedLocalProofIds()` 不再把「紀錄還沒上伺服器」的照片算成確定已上傳，所以登出與「清除這台裝置的佐證照片」會把它留在本機——雲端那份可能因為沒有紀錄而被清掉，本機這份就不會是最後一份被刪。`unsureProofPhotos()`（(a)）也把它們算成「還在等」。
  - 測試：`tests/unit/proofSweep.test.js`（只刪舊孤兒、保留本機／伺服器有／太新／在佇列／待同步／時間不明／非 UUID；查不到證明紀錄或沒有證明就不刪；錯誤、別的帳號、沒有 sessions 都不刪也不記錄；每週一次；每次 100 張、每批查詢 100 個；`sessionsNotOnServer` 讀真的 storage.js 寫的待同步名單）、`proofLocal`／`proofUnsure` 補強的案例、e2e `hw112d-proof-sweep.test.js`（真的 supabase-js：列出、REST 查詢的參數、只刪孤兒的那一張、一週內不再跑）。移除證明檢查或補強，對應的測試都會失敗。

- [x] **HW-112D (b)** 跨分頁切換帳號時，舊分頁不再把資料寫到另一個帳號底下（v1.41.27；擁有者 2026-11-19 同意）
  - 問題：分頁 1 的記憶體是帳號 A，分頁 2 登出並登入 B（localStorage 換成 B）。分頁 1 完成一筆紀錄時，`saveSessions()` 以已儲存的使用者（B）為擁有者，把 A 的整份紀錄寫進 B 的快取，並把新紀錄以 B 的身分 insert 到伺服器（auth 在分頁間共用，所以會成功）。任務、精力同理。
  - `storage.saveSessions()`／`saveTasks()`／`saveEnergy()` 多一個參數：呼叫端記憶體中資料的擁有者（`state.user?.id ?? null`）。與已儲存的使用者不同就不寫入（回傳 false、`console.warn`），並發出 `orbit:stored-account-changed` 事件，`app.js` 顯示「另一個分頁已切換帳號，這裡的變更沒有儲存；請重新整理這個頁面」（3 秒內只一次）。不傳參數的舊呼叫維持原行為（新舊版本混用時不會壞）。事件名稱不從 storage.js 匯出（INFRA-105），兩邊各寫一次，測試確認一致。
  - `sessionFlow.js`：`commitSession()` 與撤銷（`window.deleteSession`）在改動任何狀態之前先比對 `storage.getUser()?.id` 與 `state.user?.id`，不同就提示並停止（撤銷不會先寫刪除紀錄）；之後的寫入也帶擁有者。其他呼叫端（`dayCycle.js` 的精力重設、`home.js` 拖曳排序、`settings.js` 任務編輯／刪除、`app.js` 初次設定）都帶擁有者。
  - 舊分頁重新載入（#262 獨立審查 P2）：`saveUser()`／`saveUserLocal()` 等寫入目前使用者的地方很多（早晨視窗、專注時長、設定開關、每週獎勵、連續天數保護…），舊分頁一呼叫就把 A 寫回成已儲存的帳號，之後的保護都失效。所以 `app.js` 在知道「已儲存的帳號被別的分頁換成另一個帳號」時直接重新載入：跨分頁的 `storage` 事件（`yoyo_user` 寫入另一個帳號；被移除＝登出，交給 SIGNED_OUT）、從 bfcache 回來（`pageshow` persisted）、回到前景（`visibilitychange`）。這個視窗自己正在切換（它的 session 已經是已儲存的帳號）時不動。重新載入後提示「另一個分頁切換了帳號，這裡已重新載入」。storage 層的拒絕寫入保留，作為事件送達前那一瞬間的保險。
  - 第二輪獨立審查（#262，92aaf47）沒有 P1／P2（沒有重新載入迴圈、自己切換帳號時不誤觸發、e2e 連跑 16 次穩定）。P3 #1（重新載入後若停在登入畫面，提示旗標會留到之後的登入）於 #263 改成頁面一啟動就讀取並清除。P3 #2 另列待辦（見 Next 的 HW-112D）。
  - 審查（#262）：獨立審查 P2 見上一點；P3 一併改：拒絕時的提示改成「這筆變更沒有儲存」、`submitFocusResult()` 的提前返回補單元測試；未改：初次設定時 `saveUser()` 因儲存空間滿而失敗，接著的 `saveTasks()` 會顯示「另一個分頁已切換帳號」的提示（不正確但罕見）。Codex P2 已改：`completeInstant()` 與 `submitFocusResult()` 在 `commitSession()` 回傳 false 時不再跳出拍佐證照片的畫面（原本會替沒有儲存的紀錄存一張沒有紀錄可找的照片）。
  - 測試：`tests/unit/storageOwnerGuard.test.js`（真的 storage.js、Supabase 以 B 登入的 spy：A 的分頁寫入不寫、不 insert、發事件；B 自己、訪客、沒帶參數照舊）、`sessionFlowSettlement`（完成與撤銷都不改狀態、不寫入、提示）、e2e `hw112d-stale-account-tab.test.js`（兩個分頁：另一個分頁換帳號後完成任務 → 提示、不寫入；重新整理後顯示新帳號）。

- [x] **HW-112D (a)** 「檢查同步」分開說明無法確認已上傳的佐證照片（v1.41.26；擁有者 2026-11-19 同意）
  - 新模組 `platform/proofUnsure.js`（SHELL）：`unsureProofPhotos(ownerId, sessions)` 列出這個帳號在這台裝置、同步已處理過（backfill 完成、不在上傳佇列）卻不是「確定已上傳」的照片：舊版本的 PNG／WebP（重新編碼後可能有送、可能沒有，無法確認）、超過 200 KB（被略過）、紀錄 id 不是 UUID（永遠不會上傳）。backfill 之前不列（照片還在等）。只用既有的 export（INFRA-105）；backfill 標記的 key 與 `proofLocal.js` 一樣自行讀取，測試用真的 `proofSync.js` 寫的標記確認一致。
  - `statusBarSyncCheckText()` 多一個 `unsure` 數量（`photos` 仍是全部未確定上傳的張數，`unsure` 不會超過它）：在等的照片照舊說「還沒上傳」；這些另外說「無法確認已上傳（多半是舊版本存的，再等也不會改變）」並說明怎麼另存。只剩這些時 `ok` 仍是 false，文字說存好就可以移除舊圖示。新舊版本混用時（舊的 `app.js` 不傳 `unsure`）行為與之前一樣。
  - 新模組 `ui/proofKeepSheet.js`（SHELL）：結果下方的「查看這 N 張照片」打開一個列出這些照片的畫面（DOM 建立，任務名稱只當文字），長按照片即可存到相簿或分享；免費版的完成紀錄只顯示 30 天，較舊的照片只能從這裡看到。帶 `.proof-lightbox` class，Orbit Window 會在它下面暫停（PS-249A）；Escape 或「完成」關閉並把焦點還給按鈕。
  - 測試：`tests/unit/proofUnsure.test.js`（真的 proofSync／proofLocal；文字；畫面）、`ps249aOverlayCover` 認得新的全螢幕規則、e2e `bug118-status-bar-notice` 新增一個（舊 PNG＋一張在等的 JPEG：分開的文字、只有一個按鈕、畫面中的照片沒有被 `pointer-events`／`-webkit-touch-callout` 擋住、焦點）；320px 截圖確認。
  - 可再評估（不急）：重新編碼後成功送出的 PNG 其實已在雲端，若 `proofSync` 記下「已確認送出」就能不列；目前照實說「無法確認」，建議另存，較安全。
  - 審查（#261）：Codex P2 已改：照片畫面只列這些照片，其他資料可能還在等，所以不再說「存好就可以移除舊圖示」，改成存好後再按一次「檢查同步」，其他資料也同步了才移除。
  - 審查（#261 第二輪）：Codex P2 已改：登出（含其他分頁登出經由 SIGNED_OUT）或換成另一個帳號時，關閉開著的照片畫面與原本的佐證照片燈箱（掛在 `<body>`，原本會留在登入畫面上方）；`proofKeepSheet.js` 多一個 `closeProofKeepSheet()`（新模組，app.js 匯入不違反 INFRA-105）。
  - 獨立審查（#261）沒有 P1／P2；P3 一併改：按鈕張數取自文字（`statusBarSyncCheckText()` 回傳 `unsure`，新舊版本混用時舊模組不回傳就不出按鈕）；照片畫面 z-index 1100，蓋過「新版本已就緒」橫幅（1000，舊圖示更新後會看到），低於大型揭曉（1200）與導覽、登入；按下時帳號已變就重新檢查；全螢幕照片（燈箱或這個畫面）開著時左右滑不換頁；文字改成「例如舊版本存的或太大的照片」。未改（P3，不急）：焦點鎖定在畫面內、Escape 只關最上層的對話框；登入但沒有已儲存 session 時存的照片在 backfill 之後不會排入上傳（可再評估重新排入）。
  - **擁有者驗收（真機）**：iPhone 主畫面 app 裡長按照片，確認選單出現「儲存到照片」或「分享」（`data:` 圖片在 standalone 模式的長按選單 agent 無法驗證；不出現的話改用 `navigator.share` 傳檔案）。

- [x] **PRO-014F2 F2A** 個人空間的 Pro 呈現（v1.41.25；擁有者 2026-11-19 決定 §9 全部照建議；提案 `docs/pro-014f2-personal-space-pro-proposal.md`）
  - 新模組 `personalSpace/v2/proPresence.js`（SHELL）：以 `getProRolloverStatus()` 判斷（`pro`／`not-pro`／`unknown`），只有已知的 Pro 顯示標記；`unknown` 不顯示、不說話、不記錄。每個帳號在這台裝置記 `orbit_ps_pro_seen:<帳號>` = `{ status, changedOn }`：第一次記錄不說話；已知狀態改變時記下當天，`status === 'pro'` 且是當天才說那句話；結束時不說。
  - 首頁（`home.js`）與個人空間頁算好後當成 `coreState.proPresence` 傳給 `buildPersonalSpaceV2Snapshot()`（builder 維持純函式）；只換夥伴的 `dialogueKey`（狀態、動畫、world action 不變），有揭曉事件時不換。快照與 view model 帶出 `proMark`。
  - 標記：個人空間狀態列「等級」之後（`.personal-space-v2-hud-stats .personal-space-v2-pro`，比狀態列的 span 規則更具體，主色背景＋`--on-primary` 文字）；首頁 Orbit Window 標題列 Momentum 旁（只在 `home-window`，個人空間頁不重複）。文案 `companion.pro.started` 加進夥伴文案表與 telemetry 的 allowlist。
  - 純顯示：沒有新增任何有價值的資料或操作，不需要 server 端強制；新的 Pro 判斷位置 3 處（狀態列標記、Orbit Window 標記、夥伴的話），都用 `getProRolloverStatus()`，沒有新增 `storage.isProUser()` 呼叫。
  - 測試：`tests/unit/pro014f2PersonalSpacePro.test.js`（8）、e2e `pro014f2-personal-space-pro.test.js`（首頁與狀態列的標記與實際計算樣式、個人空間頁只出現一次、當天的那句話、狀態不確定時都不顯示）；320px 截圖確認。
  - 注意：PS-243 的延遲載入預算（V2 ＋ Pixi，304 KB gzip）剩約 0.5 KB；之後在個人空間加程式前要先處理預算（另列任務或擁有者調整）。
  - 審查（#260）：Codex 沒有問題；獨立審查沒有 P1／P2。P3 於 #261 一併改：成為 Pro 那天不蓋過使用者自己的目標提醒（AI-203B 的 `remind` 狀態，提案 §5.2 原本只說換台詞）；首頁標記加 `role="img"`（有 `aria-label` 的 span 需要 role）；個人空間頁以 `options.effectiveDate` 判斷當天；CHANGELOG 改成「從非 Pro 變成 Pro 的那一天」（第一次記錄不說話，重新訂閱會再說一次）；INFRA-116 的 Done 說明改成現在的 TCP 等待；`run.sh` 的拒絕訊息只給第一個原因（換行不會進到訊息）。

- [x] **INFRA-116** CI 跑資料庫測試（擁有者 2026-11-19 核准）
  - `ci.yml` 新增 `database` job：PostgreSQL 16 官方容器（已含 PGDG apt，裝上 `postgresql-16-pgtap`），把 repo 唯讀掛進容器，以 `postgres` 使用者在容器內執行 `tests/database/run.sh`（`REQUIRE_PGTAP=1`，走本機 socket）。不接觸 production、不需要任何 secret；容器的第一次啟動會先開只聽 socket 的暫時 server 再重啟，所以用 TCP 的 `pg_isready -h 127.0.0.1` 等到正式的 server（#260 起）。
  - 一併處理 #252 第二輪審查的 P3：`run.sh` 拒絕任何可能連到別處的設定——`PGHOST` 逗號清單中任何一個非本機主機、非 loopback 的 `PGHOSTADDR`、或設了 `PGSERVICE`（`ORBIT_DB_TEST_ALLOW_REMOTE=1` 才略過）。本機以 `REQUIRE_PGTAP=1` 跑 10 份全部通過；四種遠端設定都以結束碼 2 拒絕。
  - `tests/database/README.md` 更新。
  - 審查（#259）：Codex 沒有問題；獨立審查沒有 P1／P2（在本機 Docker 照 CI 步驟以真的 `postgres:16` 跑過，10 份通過、失敗時結束碼正確傳回）。CI 上實際跑了 10 份（含 pgTAP 的 pro014d）。P3 於 #260 一併改：等待改用 TCP 的 `pg_isready`（第一次啟動的暫時 server 只聽 socket），等不到時印出容器 log；pgTAP 以 `--no-install-recommends` 安裝並重試三次；checkout 不保留憑證（repo 掛進容器）；`run.sh` 拒絕含換行的 `PGHOST`／`PGHOSTADDR`（`read` 會在換行處停下，藏住後面的主機）。

- [x] **HW-112C2b** 佐證照片：設定頁、登出、狀態列文字（v1.41.24）
  - 新模組 `pwa/js/platform/proofLocal.js`（SHELL；INFRA-105：`proofSync.js`、`proofCloud.js` 都已發佈，新的 export 放在新模組；`settings.js`、`app.js` 只 import 它的新 export，它只 import 既有的 export）：
    - 「確定已上傳」：這個帳號的照片已補傳過（backfill 標記，與 `proofSync.js` 寫的同一個 key，測試以真的 `proofSync.js` 確認）、不在待傳清單、是 bucket 會照原樣收的 JPEG（≤ 200 KB；舊版的 PNG／WebP 上傳時要重新編碼，不能確定成功，不算）、session id 合乎 bucket 規則。不確定的都保留。
    - 登出（§9.5 B）：`handleSignOut()` 在清掉 `state.sessions` 之前，移除這個帳號「確定已上傳」的本機照片與下載的照片；其他保留。
    - 設定頁（§9.4 A）：登入時「清除這台裝置的佐證照片（N 張）」只清這個帳號的本機照片（待傳的保留）與下載的照片，成就照片的選擇保留（之後從雲端顯示）；「刪除所有佐證照片（包括雲端）」問兩次，先刪本機（包括待傳的）、選擇與下載的照片，等正在跑的同步結束（沒有本機照片，待傳清單只會清空，不會再上傳），再以 `list()` 分頁（每頁 100）列出這個帳號的雲端資料夾、每 100 個一批刪除（也會刪掉沒有對應紀錄的檔案）；失敗時提示連線後再按一次。訪客只有「刪除佐證照片」（沒有雲端備份，問一次並說明無法復原），並清掉成就照片的選擇。其他帳號的照片不動（原本的按鈕會刪掉這台裝置上所有帳號的照片與選擇）。
  - `statusBarNotice.js`（BUG-118）：登入時的警告改成「還沒上傳的佐證照片…只存在舊圖示」；「檢查同步」把還沒上傳的照片（`pendingProofUploads`）也算進去，都清空才說可以移除。
  - 審查（#257，a3f8293）：Codex P1——「清除這台裝置」只跳過待傳清單裡的照片，但第一次以新版離線開啟時補傳還沒跑、清單是空的，會刪掉唯一的那份；`proofSaved` 存不進清單時也一樣 → 改用和登出相同的「確定已上傳」判斷（補傳已完成、不在待傳清單、照原樣可收的 JPEG），其他都保留並在提示中說明。Codex P2——只有下載副本的裝置，按鈕因本機張數為 0 被停用 → 登入時按鈕一直可用（清下載的副本）。e2e 加上「補傳還沒跑時清除，兩張都保留」。
  - 審查（#257，獨立審查 c59ba6c）：沒有 P1（a3f8293 的 P1 已由 c59ba6c 修好）；P2 (1)「刪除所有」等雲端時使用者換頁，完成後把設定頁畫在別的頁面上（router 共用 `#content`）→ 只在設定頁還在時重畫；(2) 「檢查同步」只算待傳清單，補傳還沒跑、存不進清單、或無法照原樣上傳的照片會被說成「都上傳了」→ 改算「這個帳號在這台裝置、還沒確定上傳的照片」（`photosNotSurelyUploaded`）；(3)「刪除所有」的確認說「其他裝置也不會再看到」不正確 → 改成說明其他裝置已下載的副本留到那台裝置登出或清除、那裡還沒上傳的仍會上傳。P3 一併改：刪除雲端不再等 IndexedDB 清除（iOS 可能卡住）；被當成訪客的帳號（儲存的 session 不見了）清除時仍保留待傳的照片；登出時以這個分頁的 `state.user` 配這個分頁的紀錄。e2e 加上「刪除中換頁不會被蓋回設定頁」；新測試在前一版都會失敗。
  - 審查（#257，獨立審查 248b5b9）：沒有 P1／P2。P3 一併改：「刪除所有」雲端刪完後再清一次下載副本（期間顯示的列可能又從雲端抓回來）；「檢查同步」用的紀錄清單只在屬於同一個帳號時採用。留下的 P3：永遠上傳不了的照片（轉檔失敗的 PNG、超過 200 KB）會讓「檢查同步」一直說還有照片沒上傳，提示文字可另外說明（不急）。
  - 審查（#257，cdc1a8f）：Codex P1——換帳號時 `_currentSession` 已是 B、記憶體中的紀錄仍是 A 的；這時登出會用 B 的補傳標記與待傳清單判斷 A 的照片，A 從未上傳的照片可能被當成已上傳而刪掉 → 新的 `signOutProofCleanup()`：本機照片一律以「記憶體中紀錄的帳號」（`state.user`）判斷，已登入的另一個帳號只清它下載的副本；測試在舊的配對方式下會失敗。
  - #256 最後一輪獨立審查的 P3（`proofCloud.js`）：選中的紀錄被刪除後不再重試它的照片；重試的計時改成「最早到期的『沒有照片』」再 1 秒（原本從現在起算整整 10 分鐘，最久要等近 20 分鐘）；成就相框正在用的照片（有 data URL）不會被記憶體上限放掉（避免相框閃回預留圖）。各有測試，在前一版會失敗。
  - #254 第四輪獨立審查的 P3：上傳期間被刪、刪除清單又存不進去時，雲端檔案也會刪（補測試）；上傳迴圈遇到失敗提早結束前先送出排進來的刪除；`unsavedRemovals` 的註解。
  - 測試：`tests/unit/proofLocal.test.js`（10），`statusBarNotice.test.js`（+2），`proofSync.test.js`（+2，在舊程式上會失敗）；e2e `hw112c2b-proof-settings.test.js`（清除這台裝置時保留待傳的、刪除全部清空本機與雲端資料夾且不再上傳、登出只移除已上傳的）。

- [x] **HW-112C2a** 佐證照片在其他裝置顯示（v1.41.23）
  - 新模組 `pwa/js/platform/proofCloud.js`（SHELL；INFRA-105：`sessionRow.js`、`home.js`、`personalSpaceV2.js`、`app.js` 只 import 它的新 export，它只 import 依賴既有的 export，含 `proofSync.js` 的 `PROOF_BUCKET`／`proofObjectPath`）：
    - 登入的帳號、這台裝置沒有本機照片的紀錄列，先放一個隱藏的預留元素（沒有照片的列看起來和以前一樣）；列進入畫面（IntersectionObserver，上下 200px）才下載 `proofs/{uid}/{session}.jpg`，同時最多 3 個，同一張只發一次；下載完成後換成一般的縮圖（檢視、展示到個人空間都可用，展示的選擇會更新整個清單）。
    - 不用 `list()`：「沒有雲端照片」（404、或 400 帶 statusCode 404／not_found）記 10 分鐘，每次同步（`_loadRemote`）與回到前景時清掉；離線、逾時、過期的 token（400 `InvalidJWT`）、伺服器錯誤不記，之後再試；回來的不是 JPEG（例如代理的錯誤頁）不顯示。
    - 下載前後都確認登入的還是同一個帳號，換了就不顯示也不存。
    - 下載的照片不放 localStorage：存在 IndexedDB `orbit-proofs`（照片與「最後看到的時間」分開存，清理時不必讀照片），每個帳號最多 300 張或 15 MB，最久沒看的先刪；重新開啟時從這裡顯示，不再下載。以 `blob:` URL 顯示。
    - 成就照片（首頁的 Orbit Window 與個人空間）：選中的照片這台裝置沒有時，下載雲端那份，轉成 data URL（`orbitWindow.js` 只接受 data URL，不改它），下載完更新相框（首頁就地更新、個人空間重畫一次）。
    - 登出（`handleSignOut`）時清掉這個帳號下載的照片（記憶體、「沒有照片」的記錄、IndexedDB），其他帳號的不動（§5.5）。
    - 拍照存檔後，那一列的預留元素換成剛拍的照片（`proofSheet.js`）。
  - **與提案的差異**：§5.3 建議 Cache API 的 `orbit-proofs-<ownerId>`，但 `sw.js` 在每次更新 activate 時刪掉自己以外的所有 cache，照片會在每次版本更新後消失；改 `sw.js` 的清除規則屬部署行為（需核准），所以改用 IndexedDB（service worker 不碰），一個資料庫、以帳號分開。
  - 測試：`tests/unit/proofCloud.test.js`（41：誰會下載、路徑與 bucket、「沒有照片」10 分鐘後過期、三種 not found 的形式、同步與回到前景時清掉、離線／過期 token／伺服器錯誤不記、不是 JPEG 不顯示、同時最多 3 個且同一張只發一次、下載期間換帳號、登出時不送、重新開啟從 IndexedDB 顯示、15 MB 上限先刪最久沒看的、登出只清這個帳號、只下載進入畫面的列、訪客不觀察、重畫時換掉 observer、成就照片下載後以 data URL 顯示、訪客／紀錄不在／已有照片時不動），`fake-indexeddb` 為新的 devDependency；`tests/unit/sessionRowCloud.test.js`（7）；e2e `hw112c2-cloud-proof.test.js`（真的 supabase-js 與 Chromium 的 IndexedDB：畫面外不下載、捲到時顯示、沒有的不顯示、不寫 localStorage、選為成就照片、重新載入不再下載、登出清掉）；`hw112c-proof-upload.test.js` 加上拍照後那一列顯示剛拍的照片。
  - 另：#255 獨立審查的 P3——疊加組合符號的 e2e 先確認不裁切時上一列真的會不同（字型不疊加時不會空過）。
  - 審查（#256，6f5cdfb）：Codex 兩個 P2——(1) 下載的照片在轉成位元組（`arrayBuffer()`）時登出，登出清掉快取之後這張又被寫回 IndexedDB（共用裝置上留下私人照片）→ 每個帳號一個「清除代數」，`clearCloudProofs()` 時加一；下載開始時記下，寫進記憶體與快取前（與寫入同一個 task）再比對，不同就不寫；(2) 進入畫面時就停止觀察那一列，下載得到「沒有照片」或離線失敗後，那一列再也不會重試（直到整頁重畫）→ 沒找到的列記下來，「沒有照片」被清掉（同步、回到前景）或 10 分鐘到期時重新觀察（還沒到期的下次再排）。新增 4 個測試，在舊程式上都會失敗。
  - 審查（#256，獨立審查 6f5cdfb）：P2 (1) 同上（已修），另外 iOS 會在記憶體不足時關掉 IndexedDB 連線，舊的 handle 讓登出時的清除默默失敗 → `onclose` 時下次重新開啟，刪除失敗時換新連線再試一次；每次同步（`_loadRemote`）也刪掉其他帳號留下的下載照片（`keepCloudProofsOf`：同時只會有一個帳號登入，沒經過登出就換帳號、session 過期時留下的也會清掉）。P2 (2) 個人空間的照片下載完成時整頁重畫，會關掉正在看的詳情、重掛場景，下載期間每次重畫還會多一個回呼 → 改成和首頁一樣就地更新相框；同一張照片下載中再問，只通知最後一個呼叫者一次。P3 一併改：下載 20 秒沒回應就放棄（不再卡住 3 個名額）；IntersectionObserver 以 `<main>`（實際捲動的容器）為 root，200px 的提前載入才有作用；記憶體中的照片超過 200 張時放掉最舊、不在畫面上的（之後從 IndexedDB 回來）。測試 30 個；e2e 加上個人空間的相框。
  - 審查（#256，d931682）：Codex P2——成就照片第一次找不到（還沒上傳、離線）後不會再試（不在列的追蹤裡），另一台裝置上傳後相框仍是預留圖，直到別的原因重畫 → 和列一樣記下，「沒有照片」被清掉或到期時再試，通知最後畫的那一頁；若列在這期間已載入，直接更新相框、不再下載。CI：#255 P3 加的自我檢查在 CI 失敗——CI 的字型不會把組合符號疊高到上一列，代表原本的比對在那裡沒有作用 → 改成也在頭像裡放一條確定伸到上一列的色條：裁切時上一列不變、不裁切時改變（與字型無關；把裁切拿掉時失敗）。
  - 審查（#256，獨立審查 9c4d337）：P2——記憶體上限會放掉剛加入、還沒畫上頁面的那張：畫面上已有 200 張時，之後的照片都不會顯示（Pro 的完成紀錄頁會畫出所有紀錄）→ 剛加入的永遠保留，其他都在畫面上時允許超過上限。P3 一併改：下載中的請求以「清除代數」區分（登出又以同一帳號登入時不會接上舊的、注定落空的下載）；`keepCloudProofsOf` 只在那個帳號仍登入時清別的帳號（換帳號後才完成的舊同步不會清掉新帳號的）；重新查看沒找到的列時，若照片已由別處（成就照片）載入，直接顯示。測試 36 個，新增的 6 個在前一版都會失敗。
  - 審查（#256，aa2af8b）：Codex P2——「沒有照片」還沒到期時重畫的列不會有預留元素，之後到期、回到前景都不會再找（只追蹤既有的預留元素）→ 預留元素只看「登入、這台裝置沒有、還沒載入」，「沒有照片」只延後下載（`wantsCloudProof(…, { evenIfMissed: true })`）；成就照片遇到列剛記下的「沒有照片」時也排進重試。獨立審查 P2——記憶體上限仍會放掉同時下載、還沒畫上頁面的照片（只保護剛加入的那張）→ 30 秒內載入的都不放。P3：重試只針對目前選的那張（選擇改了或清掉就不再試）；登出時也清掉等待中的成就照片回呼。測試 41 個，新增的 5 個在前一版都會失敗。
- [x] **PRO-014F1 收尾** 排行榜 Pro 標記的可讀性、光環效能與測試精確度（v1.41.22，#253 獨立審查的 P3）
  - Pro 標記（`.pro-badge`、`--inline`、`--corner`，各頁共用）、排行榜的「你」標記與字母頭像都是主色底：白字在主色很亮的主題只有 1.1–3.6:1。新增 `--on-primary`，只在白字未達 4.5:1 的 8 個主題設定為該主題自己的深色（liquid-galss、像素、cyberpunk、Material、aurora-blue、emerald、flame 用背景色；anime 是淺色主題，用它的文字色 `#2d1b2e`），其他主題維持白字；`tests/unit/badgeContrast.test.js` 從 style.css 逐一算每個主題的對比（≥ 4.5:1），拿掉任一個設定就失敗。其他用主色底的元件（按鈕等）不在這次範圍。
  - 光環：外圈仍是頭像自己的 `box-shadow`（靜止），會呼吸的光暈改成 `::after` 一層、動畫只改 `opacity`（合成層，不重畫）；Pro 頭像不再 `overflow: hidden`，照片自己切圓。減少動態時光暈靜止（opacity .75）。e2e 改查 `::after` 的動畫，並新增 liquid-galss 下標記文字是深色的檢查；4 個主題（dark-purple、liquid-galss、像素、anime）截圖確認外觀。
  - `proGateCallSites`：`pages/leaderboard.js` 不再整檔豁免，單獨的測試只放行一處 `r.is_pro === true`（拿掉它與註解後不能再有任何 Pro 欄位讀取；改壞時測試失敗）。
  - `leaderboard.test.js` 沒有 `Intl.Segmenter` 的測試：改用 `Object.create(Intl, { Segmenter: { value: undefined } })`（繼承所有成員），容器在 `afterEach` 移除。
  - 審查（#255，4a60e6b）：獨立審查 P2——Pro 頭像為了光暈不再 `overflow: hidden`，字母頭像（別人取的公開名稱的第一個字素）若帶 19 個疊加的組合符號（名稱規則允許），會往上畫進上一列（PRO-014E2 刻意擋掉的）→ 頭像內容包進 `.lb-avatar-face`（圓形、`overflow: hidden`），只有外層不裁切；e2e 把這種名稱放在第二列，比對上一列的截圖與換成普通「Z」時相同（拿掉裁切時失敗）。P3 一併改：對比測試改以 `theme.js` 的 `_ALL_THEME_IDS` 為準，任何主題找不到 hex 主色就失敗（原本會默默略過）；`proGateCallSites` 的允許讀取改成錨定的 `r.is_pro`（`user.is_pro === true` 不能冒充）；排行榜選中的分頁（`.lb-tab.active`）也用 `--on-primary`；`.lb-info` 設 `position: relative`，名字畫在光暈上面。

- [x] **HW-112C1** 佐證照片上傳到雲端（v1.41.21，#254）
  - 新模組 `pwa/js/platform/proofSync.js`（SHELL；INFRA-105：既有模組只 import 它的新 export，它只 import 依賴既有的 export）：
    - 拍照存檔後（`proofSheet.js`），登入的帳號把照片排進上傳清單並在背景送出：`proofs/{user_id}/{session_id}.jpg`、JPEG Blob、`upsert: false`（沒有重拍，「已存在」當作完成）；上傳前後都確認登入的還是同一個帳號。PNG／WebP 的舊照片先重新編碼成 JPEG（不支援時跳過、留在本機）；超過 200 KB 的不送（bucket 會拒絕）。訪客不上傳。
    - 上傳清單 `orbit_proofsync_upload:<帳號>`（存 session id，不存圖片），每次遠端讀取成功後（開機、重新連線，`app.js` 的 `_loadRemote`）在背景補傳，一次最多 10 張，遇到失敗（通常是離線）就停、其餘留到下次；同一個帳號同時只跑一次。
    - 第一次（每個帳號一次）把這台裝置上屬於這個帳號紀錄的舊照片排進清單（§9.6）；別的帳號或訪客留下的照片不上傳；帳號的紀錄還沒載入時下次再試。
    - 撤銷紀錄時（`sessionFlow.js`）：刪掉這台裝置上的照片（原本會留下）、從上傳清單移除；登入時把雲端那份排進刪除清單 `orbit_proofsync_remove:<帳號>`，直到伺服器確認才移除（`remove()` 對不存在的檔案也回成功）。上傳期間被刪掉的紀錄，上傳完成後立刻刪掉雲端的檔案。
    - key 都以 `orbit_proofsync_` 開頭：`proofStore` 把所有 `orbit_proof_*` 當成照片（計數、`clearAllProofs()` 會刪），不能共用前綴。
  - **與提案的差異**：§5.4 建議雲端刪除沿用 session 刪除紀錄（加 `proofRemovedAt`）。那份紀錄的「完成」條件同時給 Personal Space 的重算用，分散在三處（`sessionFlow.js`、`storage.js` 的重試、V2 controller）；照片與兩者無關，改用 `proofSync.js` 自己的刪除清單，保證相同（重試到伺服器確認）、不動那三處。
  - 上傳以 multipart 送出（supabase-js 對 Blob 的做法，和頭像相同）：Storage 檢查的是檔案那一段的類型（`image/jpeg`），e2e 確認。
  - 不算進同步橫幅的待同步數字（照片是背景備份）。
  - 測試：`tests/unit/proofSync.test.js`（18：上傳的路徑、格式與不覆寫、「已存在」、失敗時保留並停止、換帳號不送、超過 200 KB、紀錄不在或不屬於這個帳號、一次 10 張、同時只跑一次、PNG 重新編碼與不支援時跳過、上傳期間被刪、不合 policy 的 id、補傳只限這個帳號且只一次、紀錄還沒載入時等待、key 不算進照片數、撤銷時本機與雲端都刪、刪除重試、訪客只刪本機）；`tests/unit/proofSyncHooks.test.js`（拍照存檔與撤銷紀錄的接點，登入與訪客）；`appBootSequence` 加上「遠端讀取成功後才補傳、失敗時不送」；e2e `tests/e2e/hw112c-proof-upload.test.js`（真的 Supabase client、攔截 Storage：存檔後送到自己資料夾的 JPEG、`x-upsert: false`；撤銷後 DELETE 那一個檔案、本機的照片也刪掉）。把三個接點各自拿掉時測試都會失敗。
  - 下一步 HW-112C2（Next）：其他裝置的顯示、設定頁、登出。
  - 審查（#254，42512d9）：Codex P2 與獨立審查的 P2 相同——同步進行中登出（或換帳號）時，`handleSignOut()` 清掉本機的 user 與紀錄，舊程式把「這台裝置沒有這個帳號的紀錄」當成「紀錄被刪了」：剛上傳完的照片被排進刪除清單（下次登入時刪掉有效的備份），其餘排隊的照片被丟掉（補傳已標記完成，不會再補）→ `ownSessionIds()` 在這台裝置沒有這個帳號的資料時回傳 null（未知，不是「刪了」），同步立刻停下、兩個清單都不動；只有帳號的資料還在而這一筆不在（或在刪除紀錄裡）才算刪除。獨立審查的 P3 一併改：同步進行中新排的照片或刪除，結束後再跑一次（原本要等下次開機）；壞掉的 data URL 不再卡住整個清單；伺服器明確拒絕（400／413／415／422）的那一張丟掉、不擋後面的（401／403 等保留重試）；補傳的清單存不進去（儲存空間滿）時不標記完成；同步結束前再處理一次期間排進來的刪除。測試從 18 個增加到 28 個，把每一項修正改壞時都會失敗。第二輪（0f6c962）：獨立審查的 P2——「明確拒絕」原本以 HTTP 400 判斷，但 Storage 對過期或無效的 token 也回 400（`InvalidJWT`），會把整個清單當成永久拒絕而丟掉 → 改以 Storage 的錯誤代碼判斷（supabase-js 保留在 `error.code`）：只有 `EntityTooLarge`、`InvalidMimeType`、`InvalidKey`（與沒有代碼的 413）丟掉，其他 400 停下並保留清單；「已存在」也認 `Duplicate`／`ResourceAlreadyExists` 代碼（測試 30 個）。第三輪（6fae449）：獨立審查沒有 P1／P2；Codex P2——補傳完成之後，新拍的照片若因儲存空間滿而排不進上傳清單，之後再也不會被找到 → 排不進時清掉「補傳已完成」的標記（刪除 key 在空間滿時也做得到），下次同步重新找這個帳號的所有照片（已在雲端的回「已存在」）；刪除排不進清單時直接試一次（測試 32 個）。記錄不改：照片在快取開機時（遠端讀取之前）存檔，而那筆紀錄已在別台裝置刪除，可能上傳後留下沒人用的雲端檔案；舊版 client 也不會刪雲端的檔案——都很少見，之後若要清可另列任務。第四輪（ec3ced8）：獨立審查沒有 P1／P2；Codex P2——刪除排不進清單（儲存空間滿）而直接那一次也失敗（離線）時，這筆刪除就被忘了：之後的同步只看存下來的清單，而 session 刪除紀錄在資料庫那列刪掉後就清掉 → 排不進清單的刪除留在記憶體裡（app 執行期間），每次同步都重試，並在有空間時寫回清單；直接試一次改成走同一個同步（測試 34 個，新增的兩個在舊程式上會失敗）。剩下的情況：儲存空間滿、離線，而且在空間或網路恢復之前就關掉 app——不另外做（先刪本機照片已騰出 10–40 KB，清單只要幾十個位元組）；HW-112C2 會讀這個帳號的雲端資料夾，到時可評估清掉沒有對應紀錄的檔案。
  - **CI（INFRA-117，併入 #254）**：GitHub Actions 的 `ubuntu-latest` 在 2026-11-18 換成 Ubuntu 26.04，Playwright 1.59.1 不支援（`npx playwright install --with-deps chromium` 直接失敗：`Playwright does not support chromium on ubuntu26.04-x64`），e2e 在跑任何測試之前就紅了，之後每個 PR 都會遇到（CI 不在 main 的 push 上跑）。devDependency `@playwright/test` 升到 1.65.1（套件裡有 `ubuntu26.04-x64`；1.59.1 只到 24.04）；不改 CI 設定。本機以容器預裝的 Chromium 跑完整 e2e 仍全部通過。

- [x] **PRO-014F1** 排行榜的 Pro 光環與標記（SUB-14 的排行榜部分，v1.41.20，#253）
  - `get_leaderboard()` 的 `is_pro` 為 `true` 的列：頭像外圍一圈主題強調色的光環（`.lb-avatar--pro`，3.2 秒緩慢明暗；`prefers-reduced-motion: reduce` 時靜止、光環仍在），名稱後面「✦ Pro」（沿用 app 既有的 `pro-badge--inline` 樣式），排在「你」之前；只認嚴格的 `true`（字串 `'true'`、缺少都不算）；不影響排名。
  - **Pro 入口的授權**（PRO-014F 的完成條件）：本次沒有新增任何取得資料、觸發運算或解鎖功能的 Pro 入口，只有顯示。`is_pro` 由 018 的 `get_leaderboard()`（SECURITY DEFINER）在 server 以 `is_pro_active()` 對 `pro_entitlements` 判定，client 不傳任何 Pro 狀態；排行榜的其他資料對所有登入者相同。
  - 一併處理 #251 審查的 P3：沒有 `Intl.Segmenter` 時的首字退回加上測試（`vi.stubGlobal` 後重新載入模組；把退回改壞時會失敗）、無法建立時記住不再重試；`clearLeaderboardOptOutPending` 的說明改成「加入或離開」。
  - 審查（#253）：Codex 沒有問題；獨立審查沒有 P1／P2（在 6 個主題、兩種外觀、320px 寬截圖確認；把退回改壞或拿掉 `vi.resetModules()` 時測試會失敗），P3 由「PRO-014F1 收尾」完成（v1.41.22，見 Done）。合併（2026-11-18，a305822）。
  - 測試：單元（Pro／非 Pro／`'true'`／缺少、標記位置、不影響排名、退回）；e2e `tests/e2e/pro014f-leaderboard-pro.test.js`（只有 Pro 列有光環與標記、計算後的 `box-shadow` 與動畫名稱；減少動態效果時動畫為 `none`）。截圖確認預設與純白光兩種主題。`proGateCallSites` 的允許清單加上 `pages/leaderboard.js`（讀的是 RPC 回傳的 `is_pro`，不是 profile 欄位，只用於顯示）。

- [x] **DEV-001** 讓任何 agent 在雲端容器裡都能直接跑完整的檢查（#252，只改測試工具與文件，不 bump）
  - `playwright.config.js`：環境變數 `PLAYWRIGHT_CHROMIUM_EXECUTABLE` 指定 Chromium（容器裡是 `/opt/pw-browsers/chromium`）；沒設定時行為不變。不必再寫暫時的設定檔。
  - `tests/database/run.sh`：每份 `*.test.sql` 一個新的本機資料庫（替身 → `pwa/db/0*.sql` → 測試，`plpgsql.check_asserts = on`），輸出 PASS／FAIL／SKIP，有失敗時結束碼 1；pgTAP 的 `not ok` 與「planned N but ran M」也算失敗（故意改壞的純 SQL、pgTAP 斷言與計畫數三種情況都確認會失敗）；沒有 pgtap 時 `pro014d` 跳過。本機 10 份全部通過。
  - `support/supabase-standin.sql` 加上 Supabase 的 `extensions` schema（`pro014d` 用 `create extension pgtap with schema extensions`），`pro014d` 在這條鏈上也能跑。
  - `support/name-rule-parity.mjs`：公開名稱規則的 client／server 比對（2026-11-13 只在 scratchpad 裡的工具），輸出 SQL 給 psql（先寫成檔案再 `psql -f`，腳本出錯時才不會被當成成功），不一致或比對少於 500 個名稱時失敗，`--count` 不是 1000 以上的整數時直接報錯；`--mutate` 故意改壞 client 的結尾空白規則，用來確認比對有效（48,114 個名稱：正常 0 個不同，改壞後 434 個）。
  - 審查（#252）：Codex 沒有問題。獨立審查：沒有 P1；P2 兩個都在比對工具（`--count 0` 等會比對 0 個名稱仍然通過；`node … | psql` 在腳本出錯時仍回傳 0）→ 已修。P3 一併改：`run.sh` 列出 pgTAP 失敗的項目、測試路徑以執行的目錄為準並先確認存在、中斷時刪掉測試資料庫、以 `create extension … pgtap` 判斷 pgTAP 測試、`REQUIRE_PGTAP=1`、`not ok` 不限行首、拒絕非本機的 `PGHOST`。
  - 文件：新的 `tests/database/README.md`；`tests/e2e/README.md` 與 `docs/agent-handoff.md` §8 改成環境變數與 `run.sh` 的跑法、容器被換掉時要重裝什麼；§2 記下 2026-11-18 使用者的工作方式。

- [x] **PRO-014E2 收尾**（v1.41.19，#251）
  - 設定頁：只有加入或離開排行榜（`isPublic` 有變）才清掉舊版留下的「關閉」；只改名稱時保留，讓它照樣送出（E2 第三輪審查的 P3）。
  - 排行榜的頭像首字改以字素（grapheme）取：帶重音符號的字母、國旗、帶膚色的 emoji 都完整顯示；沒有 `Intl.Segmenter` 的舊瀏覽器仍取第一個 code point。
  - 記錄 E2 第三輪審查與合併；在 Next 列出 2026-11-18 的完善清單（DEV-001、PRO-014F、HW-112C、INFRA-116）。

- [x] **PRO-014E2** client 改用 `get_leaderboard()` 與公開名稱（v1.41.18）
  - 完成（2026-11-13，#250）：
    - `pwa/js/leaderboardPublic.js`（新模組；INFRA-105：既有的 SHELL 模組只 import 新模組的 export）：
      - 公開名稱的規則 `displayNameProblem()` 與 018 的 `profiles_display_name_check` 相同：1–20 個 code point、27 段任何位置都不行的字元、開頭不能是空白／variation selector／tag、結尾的空白後面只接 variation selector／tag 也不行。
      - `fetchLeaderboardRows()` 呼叫 `get_leaderboard()`；自己的快取 `yoyo_leaderboardCacheV2`（寫入時刪掉舊的 `yoyo_leaderboardCache`，兩種列的格式不會混用）。快取記下是哪個帳號的（`is_me` 因人而異），只給同一個帳號讀；請求進行中換了帳號，或設定頁存了名稱（清快取時遞增的 generation），回來的列都不寫入快取。
      - `savePublicSettings()`：`update(...).eq('user_id', 本人).select('display_name, is_public').single()`，等伺服器回應；名稱不符規則時伺服器回 23514。
    - 排行榜：改用 RPC；「你」只看 `is_me`；名稱用 `display_name`；成長率與「新使用者」用 `joined_on`；頭像只簽 `avatar_path`（NULL 顯示首字，首字以 code point 取，emoji 不會被切半）；只截斷名稱文字、「你」標記保留，堆疊的組合符號裁在一行內。
    - 設定頁：
      - 訪客只顯示「登入帳號後才能加入排行榜」。
      - 開啟時沒有公開名稱 → 先出現輸入框（預設空白，不帶入帳號名稱），按「儲存並加入排行榜」時一次寫入名稱與開啟；已有名稱 → 直接開啟。名稱前後的半形空白（手機鍵盤選字後常會補上）直接去掉；再點一次開關不會清掉打到一半的名稱；Enter 不會在選字時（含 Safari 的 keyCode 229）送出；錯誤訊息以 `aria-describedby`／`aria-invalid` 連到輸入框。
      - 關閉保留名稱；「修改名稱」只改名稱；公開但沒有名稱（E2 之前用舊版開啟的人）會提示並可設定。
      - 寫入期間停用整張卡片；失敗時開關恢復原狀並說明原因（名稱不符規則／網路）；回應回來時已切換帳號則丟棄；成功後只更新本機的 user（`saveUserLocal`）並清掉排行榜快取。離開設定頁再回來時輸入框重新開始。
    - `storage.js`：`is_public` 與新的 `display_name` 在 `PROFILE_FIELDS` 只讀不寫（整份 profile 的上傳不再帶這兩欄，其他裝置的舊資料不會把設定蓋回去）；移除不再使用的 `getLeaderboardCache`／`saveLeaderboardCache`；登出時清掉兩個排行榜快取。這一版寫的 profile 待同步快照帶 `fields: 'pro014e2'`；沒有這個標記的快照來自 v1.41.17 以前（那一版離線關掉排行榜時，關閉是跟著 profile 上傳的）。任何要取代或上傳這種快照的地方（`saveUser`、`saveUserAndSync`、刪除紀錄的復原、`loadFromRemote`），若它的 `isPublic` 是 false，先把「關閉」移到另一個 key `leaderboardOptOutPending:<帳號>`（開機時 `processYesterdayStreak()` 的 `saveUser` 比讀取伺服器早，快照會先被換掉）；`loadFromRemote` 在讀取之前送 `update({ is_public: false })`，確認有一列被更新才刪掉這個 key（失敗或 0 列時保留、中止這次讀取）。只照做關閉、不照做開啟；設定頁存檔成功時刪掉這個 key（使用者最新的選擇優先）。
    - 測試：
      - `tests/unit/leaderboardPublic.test.js`：從 018 讀出字元範圍與長度上限比對；可以與不可以的名稱（含 BMP 以外的字元、英格蘭旗、各類看不見的字元）；RPC、快取、寫入。
      - 排行榜、設定頁、storage 對映、整合測試與 `leaderboardViewGrantsSql` 更新（client 不再讀 view）。
      - 新的 e2e `tests/e2e/pro014e2-leaderboard-name.test.js`：真的 Supabase client、攔截 REST；開啟 → 不合規則的名稱被擋 → 輸入名稱 → 只有一次 PATCH（`display_name` 與 `is_public`，限本人）→ 排行榜顯示公開名稱、標記「你」、畫面上沒有帳號名稱。
    - 驗證：單元與整合測試 1724 個、e2e 100 個全部通過（另 1 個原本就略過），lint 通過；兩輪審查修正的 13 種改壞情況都會讓測試失敗。名稱規則以本機 PostgreSQL 的 018 CHECK 對 55,224 個隨機名稱（集中在每段字元範圍的兩側）比對，0 個不同；把結尾空白的規則改壞時有 520 個不同，把兩段字元範圍改壞時單元測試會失敗。截圖確認設定頁三種狀態與排行榜（含 20 個全形字與堆疊組合符號的名稱）。
    - 審查（#250，89f4848）：Codex P2——快取沒有綁帳號，A 登出時還在進行的請求會在清快取之後寫回，同一天 B 開排行榜會看到 A 的列標成「你」→ 快取記下帳號、換帳號後的回應不寫入也不顯示。獨立審查：沒有 P1；P2 同上，另加「設定頁存名稱之後，之前送出的請求把舊名稱寫回快取」→ generation；P2：v1.41.17 離線關掉排行榜、還沒上傳就更新到這一版，關閉會遺失（新版上傳不帶 `is_public`，接著讀回 true）→ 上述的舊快照處理。P3 已改：Safari 選字的 Enter、前後空白、「不能有」的訊息（全形空白、組合的 emoji）、再點一次開關保留草稿、aria。沒改（記錄）：NUL 或單獨的 surrogate（打不出來）會被伺服器拒絕並顯示網路錯誤；頭像首字以 code point 取（以組合符號開頭的名稱，首字會是單獨的符號，只影響外觀）；開機的讀取若比設定頁的儲存晚回來，開關會短暫顯示舊狀態，下一次讀取就恢復。
    - 第二輪（1c821eb）：Codex 沒有問題。獨立審查：沒有 P1；P2：舊快照裡的「關閉」通常在 `loadFromRemote` 看到之前就被開機的 `saveUser` 換掉（之後上傳不帶 `is_public`，讀回 true）→ 改成上述的另一個 key，並以 0 列視為失敗。P3（記錄、不改）：沒有標記的快照是整份 user 的副本，`isPublic: false` 不一定是使用者剛關掉——一台離線很久、停在舊版的裝置更新後，可能把之後在別台裝置開啟的人關掉一次（偏向不公開，設定頁看得到，v1.41.17 本來也會這樣）。
    - 第三輪（f1d7aef）：Codex 沒有問題；獨立審查沒有 P1／P2。P3：只改名稱時也會清掉舊版留下的「關閉」（改名不是加入與否的選擇）→ #251 改成只有 `isPublic` 有變時才清；開啟時另一個裝置的舊「關閉」可能正在送出、讓剛開啟的人又被關掉（偏向不公開，設定頁看得到，記錄不改）；profile 列不存在時 0 列會讓同步一直失敗（client 不會刪 profile 列，碰不到，記錄不改）。CI 全綠後合併（2026-11-16，d4f7077）。

- [x] **2026-11-13 production 套用（BUG-119A、HW-112B、PRO-014EA、PRO-017RA）**：擁有者 2026-11-13 回覆「可以送了 依序即可」，agent 以 Supabase MCP 依序執行，每一項都是只讀檢查 → production 乾跑（完整的資料庫測試，單一 transaction、結尾 rollback；四項都另以只讀查詢確認沒有留下任何東西）→ 套用（`begin; set local lock_timeout = '5s';` … `commit;`，MCP 的確認即擁有者核准）→ 事後檢查（只讀的定義、權限、md5 與可見性檢查；需要合成帳號的部分在 transaction 裡做、結尾 rollback；019 套用後另跑完整的 pro014l）。
  - **BUG-119A（017）**：套用前 policy 仍是 010（`foldername(p.name)`）、`is_public_leaderboard_avatar` 不存在；公開使用者 2 位、有頭像且檔案存在 1 位。乾跑 bug119 測試全部通過。套用後：policy 為 `bucket avatars AND is_public_leaderboard_avatar(name)`，函式的 `pg_get_functiondef` md5 與本機以檔案套用的相同（`d7dacbf3…`），只給 authenticated（加上 postgres、service_role）；以合成帳號確認旁人只看得到公開使用者現在的頭像，已登入的旁人看得到那 1 位真的公開使用者的頭像，anon 看不到。
  - **HW-112B（016）**：套用前沒有 `proofs` bucket 與 policy。乾跑 hw112 測試（含 12 種壞檔名、UPDATE／DELETE 的 USING、`storage.protect_delete`）在真的 Storage 表上全部通過。套用後：bucket 私有、200 KB、只收 `image/jpeg`；四個 `proofs_*` policy 只給 authenticated，定義（`pg_policies`）的 md5 與本機以檔案套用的相同（`7afa17ea…`）；以合成帳號確認本人看得到自己的、別人與 anon 看不到。**還沒做**：以測試帳號經 Storage API 上傳，確認大小與 MIME 的限制——併入 HW-112C 的驗收（見 Backlog 的 HW-112）。
  - **PRO-014EA（018）**：套用前 view 與 010 相同、權限與 015 相同，`get_leaderboard` 與 `display_name` 不存在；公開使用者 2 位、頭像不在自己資料夾的 0 位。乾跑 1（018 ＋ pro014e，3894 個不允許的字元逐一檢查）與乾跑 2（backfill，62 個案例）都通過；2 位公開使用者都會補上公開名稱、0 位留空。套用後：CHECK 的 `pg_get_constraintdef` md5 與 repo 相同（`46e980e2…`），`get_leaderboard()`（`e00fdf13…`）與 view（`4a95f577…`）的定義 md5 與本機以檔案套用的相同；2 位公開使用者都有公開名稱、不公開而有公開名稱的 0 位；舊 view 不再顯示原本的名稱；RPC 只給 authenticated（加上 postgres、service_role）；以一位真的公開使用者的身分呼叫 RPC，列數等於公開且有公開名稱的人數、`is_me` 恰好一列、沒有 NULL 名稱，anon 被拒。**套用之後不要再 commit 重新執行 018**（018 開頭有說明）：擁有者清掉的不當名稱會被從 name 補回來。
  - **PRO-017RA（019）**：套用前 `set_pro_entitlement_updated_at()` 是 012 的版本（md5 `5f393e3e…`，回滾時比對），兩張表、三個 RPC 與新欄位都不存在，postgres 可以 UPDATE `auth.users`（測試需要）。乾跑 019 ＋ pro017 全部通過。套用後：四個函式（`set_pro_entitlement_updated_at`、`get_my_referral_code`、`redeem_referral`、`claim_referral_reward`）的 `pg_get_functiondef` 合起來的 md5 與本機以檔案套用的相同（`90b9e473…`）；兩張表都開 RLS，`referral_codes` 只有一個 SELECT policy、`referrals` 沒有 policy，client 只有 authenticated 對 `referral_codes` 的 SELECT；三個 RPC 只給 authenticated（加上 postgres、service_role）；兩張表都是空的。另外在套用後的 production 跑 pro014l（SUB-16）全部通過。「確認 email」由擁有者另外做（Next 的 PRO-017RA-Auth）。
  - **送出 SQL 的方法**：工具的輸入會把小寫的 `\uXXXX`、`\t`、`\r`、`\n` 等反斜線逸出轉成字元本身，直接送出會讓 production 存下看不見的字元、與 repo 不同。做法：把含逸出的那一句放進 `EXECUTE replace($q$ … $q$, '<佔位字>', chr(92) …)`，佔位字在 server 端換回反斜線——018 的 regex 用 `#u`／`#U` 換成 `chr(92) || 'u'`／`'U'`，019 的 `E' \t\r\n'` 用 `#BS` 換成 `chr(92)`。本機先比對這樣套用與直接執行檔案的 `pg_get_constraintdef`／`pg_get_functiondef` md5 完全相同，套用後再以 production 的 md5 確認。另外，函式內的註解是函式內容的一部分，送出時不能刪（本機第一次組 019 的乾跑 SQL 時刪了註解，md5 不同，改正後才送到 production）。016 的 `\.jpg$` 不是 JSON 逸出、不受影響（policy 的 md5 相同）。之後的 migration 若含反斜線逸出，沿用這個方法。
  - 乾跑、套用與事後檢查都沒有讀出任何使用者的名稱或 email（回傳的只有計數、布林值、md5、policy 定義與權限清單）。

- [x] **PRO-017R1** migration 019：邀請朋友解鎖 Pro（SUB-17）的資料表與三個 RPC，加上資料庫測試
  - 完成（2026-11-12，#248；production 套用為 PRO-017RA）：
    - `pwa/db/019_referrals.sql`：
      - `pro_entitlements.referral_reward_granted_at`（一次性標記）；`set_pro_entitlement_updated_at()` 把它算進去。
      - `referral_codes`（`user_id` 主鍵、8 碼的 `code` 唯一並以 CHECK 限定字元）與 `referrals`（`invitee_id` 主鍵、`inviter_id`、不能是自己）：server-owned，RLS 開啟，`REVOKE ALL … FROM public, anon, authenticated`；`referral_codes` 只給 authenticated 讀自己的（一個 SELECT policy），`referrals` 不給任何權限、不建立 policy；檔案裡寫明刻意不建立寫入 policy。
      - `get_my_referral_code()`：沒有就建立（亂數取自 `gen_random_uuid()` 完全隨機的 8 個 byte，撞碼重試）。
      - `redeem_referral(p_code)`：格式、碼存在、不是自己、還沒綁定、帳號建立 7 天內（`auth.users.created_at`，不是本人改得到的 `profiles.created_at`）。
      - `claim_referral_reward()`：已有 7 個有效日的被邀請者人數（有效日同 012；只算被邀請者帳號建立當天到 UTC 今天）；3 位 → 30 天 Pro，一生一次；已是 Pro（含試用、終身）時不發、不消耗；`FOR UPDATE` ＋ `WHERE … IS NULL`，同 012。
      - 三個 RPC 都是 `SECURITY DEFINER`、`search_path = ''`，只給 authenticated。
    - `tests/database/pro017.test.sql`：表與函式的結構、RLS、policy 與權限（含 PUBLIC 與 anon 的七種權限）；邀請碼的格式、同一人相同、不同人不同、只讀得到自己的、client 不能寫；綁定：五種狀態、全形的碼、全形空白、小寫加 tab 與換行、改綁別人的碼、7 天又 1 分鐘與 created_at 是 NULL 的帳號被拒（不存在的碼也回 `too_late`）、6 天 23 小時可以、client 讀寫 `referrals` 被拒；達成的條件（連線的 TimeZone 設成 UTC+14 與 UTC−12）：建立當天就有紀錄的 F、今天才湊滿的 B（另有娛樂剛好 120 分鐘）算；建立前與未來的日期、娛樂 121 分鐘、生產 XP 49、只有 B 級任務、A 級但 invalid、不算生產力、`base_xp` 60 但 `final_xp` 40 各少一天的不算；7 個日期齊但帳號只存在 6 天的不算；2 位達成不發放（付費已過期時 `paid_active` 是 false）、付費中、終身、試用中都不發放也不消耗、付費已過期時發放 30 天、第二次不延長；updated_at trigger；沒有 sub 與 anon 都被拒。
    - `tests/database/pro017.rollback.sql`：刪除三個 RPC 與兩張表、還原 012 的 trigger 函式、刪除欄位（已發放的 Pro 保留）；設 `lock_timeout`（刪除表會以 AccessExclusiveLock 鎖住 `auth.users`）。
    - `tests/database/support/pro017-concurrency.sh`：本機兩個連線同時領取，兩個情境都要只發一次、兩邊期限相同：(1) 第一個領取後 2 秒才 commit；(2) 另一個連線先鎖住邀請者的 entitlement 列，兩個領取同時開始。019 有兩道防線（`FOR UPDATE` 與 `WHERE … IS NULL`）；兩道都拿掉時情境 2 發放兩次（本機實測），只拿掉一道時仍然通過。暫存檔用 `mktemp -d`，結束時刪除。
    - 替身的 `auth.users` 加上 `created_at`。
    - 本機 PG16（001～019）：`pro017` 與其他 8 份測試都通過；回滾後 trigger 函式與套用 019 前的 `pg_get_functiondef` 相同、`pro014l` 仍通過；再套用兩次（可重複執行）後 `pro017` 仍通過；並行腳本兩個情境都通過；改壞 019 的 43 種情況都會失敗（含兩輪審查發現存活的全部：有效日的每個條件、試用中、過期付費、帳號年齡與它的兩側（6 天 1 小時、8 天）、兩個時區、120 分鐘與 2 位的邊界、綁定期限、NULL 的建立時間、正規化（NFKC、空白、零寬空白）、已綁定與太舊的人都先回答、回傳的 `paid_active`）；乾跑的兩種切法（從 `begin;` 或從第一個 `do $$`，接著跑 pro014l）在 10:00 UTC 之後也都通過。
    - 審查（#248）：Codex 沒有問題（e251769）。獨立審查：沒有 P1；P2：有效日的條件只測到娛樂、試用中與過期付費沒有測、「每個假帳號至少要存在 7 天」不成立（只看日期時 5 天多就能湊滿）→ 測試補齊，並在 `claim_referral_reward()` 加上「被邀請者的帳號要存在滿 7 天」，讓提案核准的說法成立；第二輪（ff2f6fe）：Codex 沒有問題；獨立審查沒有 P1，P2：乾跑時 pro017 把 TimeZone 留在 UTC+14、pro014l 的 UTC 設定又被切掉，10:00 UTC 之後誤報失敗 → 測試在第 0 節固定 UTC、時區段落結束後放回 UTC，乾跑說明改成保留 pro014l 的 timezone 那一行；P3：已綁定的人不能試探碼的斷言、帳號年齡卡在 168 小時的兩側（6 天 23 小時 59 分、7 天 1 分）、「7 天」改成 168 小時（不受日光節約時間影響）、去掉零寬空白與 BOM；P3：NFKC 正規化與去掉 tab／換行、已經綁定或太舊的人不查碼、並行腳本加鎖住列的情境與 `mktemp`、回滾設 `lock_timeout`、套用時 `auth.users` 的鎖、匿名登入維持關閉、pro014l 在同一個乾跑 transaction 裡跑、兩個時區、各種邊界。

- [x] **PRO-014E1** migration 018：排行榜的公開名稱（`profiles.display_name`）與 `get_leaderboard()`，加上資料庫測試
  - 完成（2026-11-12，#247；production 套用為 PRO-014EA）：
    - `pwa/db/018_leaderboard_display_name.sql`：
      - `profiles.display_name`（NULL 或 1–20 字；任何位置都不能有控制字元、半形空白以外的空白類字元、零寬與方向控制字元、常被拿來做「看不見的名稱」的字元〔Hangul／Braille 的空白、U+1D159、U+1D173–U+1D17A、U+1BCA0–U+1BCA3、U+13430–U+1343F、U+16FE4，與 tag／variation selector 旁邊未指派的 default-ignorable U+E0080–U+E00FF、U+E01F0–U+E0FFF〕、BOM、軟連字號；開頭不能是空白、variation selector 或 tag，結尾不能是空白〔後面只接 variation selector／tag 也不行〕）。只允許半形空白，檢查不依賴 locale。只有組合符號、私人使用區、U+FFFC、其他未指派的字元等仍可通過（也可能用來藏起前後空白），由擁有者清除（§9 第 8 點）。RLS 不變（002 的四個 owner-only policy）。
      - 既有公開使用者（§9 第 2 點 B）：name 整理後補進 display_name（空白類字元換成半形空白 → 拿掉其他不允許的字元 → 去掉開頭的空白／variation selector／tag 與結尾的空白 → 前 20 字 → 再去掉一次）；WHERE 以和 CHECK 相同的條件再檢查，整理完仍不符合的不補，所以不會讓 migration 失敗。只補 `is_public` 且 `display_name` 為 NULL 的人，可重複執行（但 EA 之後不要 commit 重新執行，見 018 開頭）。
      - `get_leaderboard()`：`SECURITY DEFINER`、`STABLE`、`search_path = ''`，只回傳九個欄位（`display_name, avatar_path, total_xp, week_xp, streak_days, mode, joined_on, is_me, is_pro`），只列公開且有公開名稱的人；`is_me` 取代 `user_id`；`avatar_path` 只在是本人資料夾裡的路徑時才有值（017 只讓別人讀這種檔案）；`is_pro` 來自 `pro_entitlements`（含試用，§9 第 5 點），不看 profile 的 `is_pro`；日期以 UTC 計算；沒有 `auth.uid()` 的呼叫者拿不到資料。`REVOKE ALL … FROM public, anon` 後只給 authenticated。
      - `leaderboard_view`（§9 第 4 點 A）：`name` 改為 `COALESCE(display_name, '匿名')`，其他與 010 相同；`CREATE OR REPLACE VIEW` 保留 015 的權限。
      - 回滾步驟寫在檔案開頭（不刪 `display_name` 欄位）。
    - `tests/database/pro014e.test.sql`：欄位、constraint、函式的結構與權限（含 PUBLIC）、回傳的九個欄位、view 的欄位與權限不變；名稱規則：018 列出的 27 段不允許的字元，每一個（共 3894 個 code point）都被擋、每段兩端外面的鄰居允許；variation selector 與 tag 每一段的兩端不能在開頭、不能藏起結尾的空白；另有 12 種邊界（空字串、21 字、前後空白、只有 variation selector 或 tag、用它們藏起前後空白）被擋、10 種好名稱（中文、emoji、加 VS16 的 emoji、英格蘭旗、20 個 emoji 等）可以，特殊字元都以 `chr()` 寫出；六個合成帳號，連線的 TimeZone 設成 UTC+14 與 UTC−12 各跑一次（不管現在 UTC 幾點，兩者至少一個的日期與 UTC 不同）：只列公開且有公開名稱的人、`is_me` 只有自己、本週 XP 只算 UTC 最近 7 天的生產力 `final_xp`（`base_xp` 故意不同）、`joined_on` 是 UTC 日期、別人的 `avatar_path` 正確、含有自己 user_id 的任意網址與別人的路徑回傳 NULL、試用與終身付費是 Pro、過期付費與只有 profile `is_pro` 的不是；沒有 sub 拿不到資料、anon 不能呼叫；view 顯示公開名稱與「匿名」、不再有 email 前段，其他欄位以 UTC 與 010 的定義比對；本人能改自己的公開名稱、改不到別人的。
    - `tests/database/pro014e.backfill.test.sql`：先建立合成帳號，再以 `\ir` 套用 018，檢查補上的名稱：19 種名稱（長度、前後空白、開頭空白要先去掉才取 20 字、全形空白、tab、BOM、方向控制、只有零寬字元、只有 VS16 或 tag、用 VS16 藏起的前後空白、中間的 VS16 保留、不公開）＋ 018 列出的 27 段不允許的字元各一個（兩端各放一個，空白類換成半形空白、其他拿掉）＋ 空白類每一段的兩端（都換成半形空白）；再改一個、套用第二次，確認只補 NULL。018 已套用過的資料庫也能跑。
    - `tests/database/support/supabase-standin.sql`：讓 pwa/db 的 001～018 能依序套用在空的 PostgreSQL（角色、Supabase 的 public 預設權限、`auth.users`／`auth.uid()`、Storage 的最小替身）。現有的 infra110、pro014r、pro014l、bug109、bug119、hw112 測試在這條鏈上也都通過（bug119 與 hw112 原本只在 storage-standin.sql 上跑過，這裡是真的 002／004／013 的 RLS 與 trigger）。
    - 本機 PG16：替身 → 001～017 → backfill 測試（套用前）→ 018 → 兩份測試與 infra110、pro014r、pro014l、bug109、bug119、hw112 都通過；改壞 018 的 63 種情況都會失敗：CHECK 少任何一段字元（27 種）或段中間少一個（2 種）、補名稱的清單少一段（3 種）、空白類清單少一個（4 種）、開頭／結尾的 VS 與 tag 規則拿掉或縮小（7 種）、30 字、補名稱不先去掉開頭空白、RPC 十一種（含用連線的日期、加總 `base_xp`、`avatar_path` 原樣回傳或只要「含有」user_id）、view 五種（含 7 天、頭像 NULL、不過濾生產力、總 XP 0）、補名稱兩種。
    - 審查（#247）：Codex 沒有問題（75f398f）。獨立審查：沒有 P1／P2；P3 全部處理：只由 variation selector 或 tag 組成的名稱、U+1D159 等「看不見的名稱」字元、用 VS16 藏起前後空白（CHECK 加上，補名稱同步）；測試每段字元都檢查、補名稱每段一個案例、開頭空白的去除、兩個時區、view 的其他欄位、`base_xp`；`avatar_path` 只回傳本人資料夾的路徑；乾跑分成兩個 transaction 的寫法、真的套用也加 `lock_timeout`、lint 0029、EA 後不要 commit 重新執行、EA 到 E2 之間的行為改變、ZWNJ、替身加 `\set ON_ERROR_STOP on`。
    - 第二輪（a2bba58）：Codex 沒有問題。獨立審查：沒有 P1／P2；P3：再擋 U+13430–U+1343F、U+16FE4 與 tag／variation selector 旁邊未指派的 default-ignorable（也能藏起前後空白）；測試改成每一個 code point、VS 與 tag 每一段的兩端、空白類每一段的兩端、含有自己 user_id 的網址（審查中存活的 10 種改壞方式現在都會失敗）；EA 的套用前檢查加上頭像計數。5353031：Codex 沒有問題，CI 通過後合併。
    - 編號：017 是 BUG-119（#246），所以這裡是 018。

- [x] **BUG-119** 排行榜頭像的 Storage policy 讀錯欄位：功能從來沒生效（2026-11-11 寫 HW-112A 時發現；擁有者 2026-11-11 核准修正：「ok」）
  - 位置：`pwa/db/010_leaderboard_avatars.sql` 的 `avatars_select_public_leaderboard_profiles`。子查詢 `from profiles p where p.user_id::text = (storage.foldername(name))[1]` 裡沒加表名的 `name` 會先找最內層的 `profiles.name`（顯示名稱），不是 `storage.objects.name`（檔案路徑）。production 的 `pg_policies` 也顯示為 `storage.foldername(p.name)`（2026-11-11 只讀查詢）。
  - 子查詢在呼叫者的權限下執行，受 profiles 的 RLS 限制（002：只看得到自己那一列）。所以：
    - 原本的功能（已登入的人看得到公開排行榜使用者的頭像）從來沒生效。
    - 外洩的路走不通：要讓條件成立，名稱必須是「自己的 user_id/任意字」（至少 37 字），但 `profiles.name` 有 30 字的上限（001 的 CHECK；BUG-109 證實 production 有這個限制）。2026-11-11 先寫成「任何人都能讓自己讀到所有頭像」，是在沒有這個限制的替身上重現的；#246 的審查前發現並改正。修正後也不再依賴名稱長度的上限。
  - 修正：**只把 `name` 改成 `objects.name` 不夠**：子查詢仍受 profiles 的 RLS 限制，旁人看不到別人那一列，公開使用者的頭像還是讀不到（本機替身重現：Z 看到 0）。所以改用 `SECURITY DEFINER` 的小函式繞過呼叫者的 RLS，只回答布林值（不採用從 `leaderboard_view` 讀：PRO-014E 之後要拿掉這個 view）。
  - 只讀查詢（2026-11-12，只回傳計數）：8 個 profile、2 個公開、**0 個觸發**（名稱的第一段等於自己 user_id）、0 個名稱含 `/`；`avatars` 有 10 個檔案、公開且有頭像的 1 個。目前沒有人利用過這個漏洞（只看得到現在的狀態，看不到過去）。
  - 完成（2026-11-12，#246；production 套用為 BUG-119A）：
    - `pwa/db/017_avatar_public_policy_fix.sql`：`public.is_public_leaderboard_avatar(object_name text)`（`SECURITY DEFINER`、`STABLE`、`search_path = ''`、只回傳布林值；`REVOKE ALL … FROM public, anon` 後只 `GRANT EXECUTE` 給 authenticated）回答「這個檔案是不是某個公開使用者現在的頭像」：檔案的第一層資料夾（確認是小寫 UUID 後以主鍵查詢）是那個 profile 的 user_id、`is_public`、而且 `avatar_url` 等於檔案路徑。`avatars_select_public_leaderboard_profiles` 改成 `bucket_id = 'avatars' and public.is_public_leaderboard_avatar(name)`（policy 裡沒有子查詢，`name` 就是物件名稱）。只開放現在的頭像、不是整個資料夾：`uploadAvatar()` 每次上傳都用新檔名、舊檔不刪，開放整個資料夾會讓別人列出並下載換掉的舊照片。回滾步驟與「不要收回 authenticated 的執行權」寫在檔案開頭。
    - `tests/database/bug119.test.sql`：函式與 policy 的結構與權限；四個合成帳號（X 想利用 010 的人、Y 公開、P 不公開、Z 旁人），Y 另有一張換掉的舊頭像，另一個只在 transaction 裡的 bucket 有和 Y 的頭像同名的檔案：Z 只看得到 Y 現在的頭像（看不到舊頭像、另一個 bucket 的檔案、P 與 X）；X 把名稱改成「自己的 user_id/x」被 30 字上限擋下，把 `avatar_url` 指向 P 的檔案或 Y 的舊頭像並改成公開也打不開，之後只看到自己與 Y 現在的頭像；P 看得到自己與 Y 現在的頭像；anon 看不到、不能呼叫函式；函式對舊頭像、不公開、不存在、沒有資料夾、大寫或非 UUID 的資料夾、NULL 都回 false。
    - 本機替身加上 `auth.users` 與建立 profile 的 trigger（同 004／013），profiles.name 加上 001 的 30 字上限。本機 PG16：替身 → 003 → 016 → 017 → BUG-119 與 HW-112 的測試都通過；改壞 017 的九種情況都會失敗：留著 010 的 policy、開放整個資料夾、不檢查資料夾是不是本人、不看 `is_public`、函式不是 SECURITY DEFINER、函式給 anon、沒給 authenticated、policy 也開放別的 bucket、policy 不限 authenticated。
    - 審查（#246）：Codex 沒有問題（404fb97、05113bb）。獨立審查：沒有 P1；P2 017 開放了公開使用者的整個頭像資料夾（含換掉的舊照片）→ 改成只開放現在的頭像（`avatar_url` 等於檔案路徑，且資料夾是那個 profile 本人）；P3：收回 authenticated 的執行權會讓所有 Storage 讀取失敗 → 017 與 BUG-119A 註明；測試沒有以行為檢查 bucket 的範圍 → 加另一個 bucket 的同名檔案；`user_id::text = folder` 用不到主鍵 → 先確認是 UUID 再轉型；過時的「提案」與「下一步」改寫。第二輪（404fb97）：沒有 P1／P2；P3：policy 的 bucket 檢查改成整個條件的完全比對（原本的文字比對讓 `avatars OR proofs` 通過）、收回執行權的影響寫完整（讀取、移動、刪除）、7 天簽名網址的限制與 BUG-119A 的頭像檔案計數寫進文件。函式在 public schema，已登入的人可以以 RPC 呼叫，只回答「這個路徑是不是公開使用者現在的頭像」，與 `leaderboard_view` 已公開的 `avatar_url` 相同；PRO-014E 移除 view 之後仍只回答布林值（要知道 user_id 與檔名才問得出 true）。

- [x] **BUG-118A**（擁有者）確認重新加入的主畫面圖示
  - 結果（2026-11-11）：重新加入的圖示打開後**沒有**出現 BUG-118 的提示，頂部也沒有模糊。偵測的前提（`default` 下頂部 safe area 為 0）在真機上成立，其他使用者不會被誤提示。
  - 同時發現：重新加入後**沒有**出現 UI-203 的新圖示（v1.41.17 已於 2026-11-11 13:20 UTC 部署成功）。原因推定為 Safari 裡的 Orbit 仍由舊版的 service worker 提供舊的 `index.html`（沒有 `apple-touch-icon` 的連結，manifest 與圖示也是舊快取）。已請擁有者：用 Safari 打開 Orbit → 設定頁確認 v1.41.17（出現「新版本已就緒」就按「重新整理」，沒出現就關掉分頁重開）→ 加入主畫面前看預覽是不是紫色行星；預覽仍是舊圖示就回報。

- [x] **HW-112A** migration 016：佐證照片的私有 bucket `proofs` 與四個 policy，加上資料庫測試
  - 完成（2026-11-11，#245）：
    - `pwa/db/016_proof_storage.sql`：bucket `proofs`（私有、每個檔案 200 KB、只收 `image/jpeg`）；`proofs_select`／`proofs_insert`／`proofs_update`／`proofs_delete` 都只給 `authenticated`，以 `storage.foldername(name)[1]` 限定自己的資料夾；INSERT 與 UPDATE 的 WITH CHECK 另外要求名稱剛好是 `{user_id}/{小寫 UUID}.jpg`。可重複執行（bucket `on conflict`、policy 先 drop）。回滾步驟寫在檔案開頭（HW-112C 前後不同）。
    - `tests/database/hw112.test.sql`：bucket 設定；四個 policy 的指令、角色與子句；其他 policy 都限定自己的 bucket（permissive policy 是 OR 起來的）；以兩個合成帳號與 anon 模擬 Storage API：上傳（別人的資料夾、大寫、別的副檔名、子資料夾、不是 UUID、只有前綴相同的資料夾都被拒）、讀取、修改（別人改不到、不能搬到別人的資料夾或不合規則的名稱）、刪除（需 `storage.allow_delete_query`，別人與 anon 刪不到）。單一 transaction，結尾 rollback。
    - 本機演練：這個雲端環境的 Docker daemon 可以啟動，但拉 Supabase 的 image 被網路政策擋下（public.ecr.aws 的 blob 403、Docker Hub 429），`supabase start` 不能用；直接執行下載的 Supabase Storage migration 也被環境的安全規則擋下。改用自己寫的最小替身 `tests/database/support/storage-standin.sql`（依 production 的 Storage 版本 0079 照抄 `storage.foldername()`、兩張表的欄位與 RLS、權限、`protect_delete`，加上 003 與 010 的頭像 policy）。本機 PG16：替身 → 003 → 016 → 測試，全部通過；故意改壞 016 的五種情況（拿掉名稱規則、SELECT 不看資料夾、UPDATE 的 WITH CHECK 改成 true、DELETE 不看資料夾、加一個不限 bucket 的 policy）都會失敗。
    - 替身與真的 Storage 的差異由 HW-112B 的 production 乾跑補上（同一份測試）。
    - 審查（#245）：Codex 沒有問題。獨立審查：016 本身沒有 P1／P2（17 種路徑技巧只有正確的名稱能上傳）；P2 測試測不到 UPDATE／DELETE 的 USING（加了 WHERE 就也套用 SELECT policy，`proofs_select` 先把別人的檔案藏起來）→ 第 5 節前加一個只在 transaction 裡、看得到所有 proofs 的 SELECT policy；P2 BUG-119 的影響與修正寫錯（profiles 的 RLS）→ 改寫，替身加上 002 的 profiles RLS；P3：名稱規則再加四種壞名稱（沒有 `^`、`.` 沒跳脫、結尾換行、結尾 `/`），其他 policy 的檢查改成 USING 與 WITH CHECK 分開比對且只給 authenticated，替身的說明與權限改正，乾跑加 `lock_timeout`，移動／複製會繞過大小與類型的限制寫進 016 與 HW-112B。改壞 016 的八種情況（含審查發現原本測不到的五種）現在都會失敗。
    - 寫測試時發現 BUG-119（010 的頭像 policy 讀錯欄位），記在 Backlog，等擁有者核准。

- [x] **UI-203** 重新設計主畫面的 app 圖示（擁有者 2026-11-11：「加入主畫面的 LOGO 太醜 請你重新設計」）
  - 舊圖示：紫橘漸層加白色「O」與圓環；PNG 的四角是透明的圓角，iOS 會把透明處補成黑色；manifest 只有兩個 `any maskable` 圖示，沒有 `apple-touch-icon`。
  - 完成（2026-11-11，v1.41.17，#244）：
    - 來源 `art-pipeline/app-icon/icon.svg`（放在 `pwa/` 以外，網站上不多一個沒有 CSP 的 SVG 文件）：紫色漸層的背景、行星、環（環的前半段在行星前面）與軌道上的金色衛星、三顆星；不透明的滿版方形。
    - `npm run icons`（`scripts/make-icons.mjs`，共用 `scripts/appIconLib.mjs`；用 Playwright 的 Chromium 輸出，找不到 Playwright 預期的瀏覽器時以 `CHROMIUM_PATH` 指定；同一個 Chromium 輸出完全相同，換版本可能有反鋸齒的差異，所以只在 SVG 改了才重新產生）產生 `pwa/assets/` 的 `icon-192.png`、`icon-512.png`（`purpose: any`）、`icon-maskable-512.png`（主體 `<g id="art">` 縮到 80%）、`apple-touch-icon.png`（180×180，`index.html` 以 `<link rel="apple-touch-icon">` 提供）。
    - 刪除舊的產生器 `pwa/make-icons.html`（部署在網站上、沒有 CSP 的開發頁面；`docs/infra-113-csp.md`、`docs/infra-107-html-cache.md` 已更新）。
    - 測試：`tests/e2e/ui203-app-icon.test.js`：manifest 的圖示與 `apple-touch-icon` 的尺寸、用途，四角與中心都不透明（舊圖示的角是透明的，會失敗）；maskable 的主體不超出 Android 的安全範圍（中心 40% 半徑的圓，量得約 0.37；縮放改成 1 會失敗），滿版的主體不碰到 iOS 裁掉的角。
    - iPhone 沿用加入主畫面當時的圖示：要看到新圖示必須重新加入（BUG-118 的步驟：先加新的、確認後再移除舊的）。Android 只有從 Chrome 安裝的 app 會更新，在 Chrome 之後檢查 app 時（可能會請使用者確認）。
    - 審查（#244）：Codex 沒有問題。獨立審查沒有 P1／P2；P3：UI-001 與既有任務撞號 → 改為 UI-203；Android 更新的說法太肯定；沒有東西守住安全範圍 → 加測試；不同 Chromium 版本的輸出差異 → 寫在腳本開頭；`icon.svg` 部署在網站上 → 移到 `art-pipeline/`；單元測試的範例網址仍是 `make-icons.html` → 改名；深色桌布上圖示的邊緣看不出來 → 背景最暗處調亮（`#120a2e` → `#26135a`），星星改成三顆較大的。

- [x] **BUG-118** 1.41.14 之前加入的主畫面圖示，更新後頂部仍模糊（擁有者 2026-11-11 回報）
  - 現象：BUG-117A 時，擁有者更新到最新版後頂部仍模糊；刪掉主畫面圖示、從 Safari 重新加入後才正常。擁有者：要使用者重新加入才會好，是程式的 bug，要修正。
  - 原因：iOS 把 `apple-mobile-web-app-status-bar-style` 存在主畫面圖示裡（加入當時的值）。BUG-117 把 index.html 改成 `default`，但舊圖示仍以 `black-translucent` 開啟，而 BUG-117 的 CSS 只在不透明狀態列下有效（style.css 的註解已寫明）。頁面裡沒有任何 CSS 或程式能改這個設定：其他專案在 header 下方加留白，真機上只多了一條空白，模糊仍在狀態列（Folio #999 被 #1003 還原）。有一份 iOS 27 的回報說更新後完全關閉再開就會套用，多數回報則說只能重新加入。我們的 BUG-117A 步驟也把「完全關閉再開」放在更新之前，可能從沒在更新後重開過。
  - 完成（2026-11-11，v1.41.16）：
    - 新模組 `pwa/js/statusBarNotice.js`（INFRA-105，加入 SHELL）：以 `navigator.standalone` 與頂部 safe area（`--sat`；`default` 下為 0，BUG-118A 在真機確認）判斷仍是半透明狀態列的舊圖示（只看直向、螢幕短邊 475px 以下〔看螢幕不看視窗：iPad 的分割畫面可能很窄〕：BUG-117 的 header 蓋不滿 iPad，新圖示在 iPad 上不一定有效）。
      - 第一次：請使用者完全關閉再打開（含有 Home 鍵的 iPhone）；app 內的重新載入（更新橫幅）不算啟動，關閉前每次都提示。
      - 之後的啟動仍是半透明：請使用者重新加入主畫面，順序是「Safari 打開網址（出現「新版本已就緒」先重新整理，否則舊快取的頁面會再加入一個舊設定的圖示）→ 加入主畫面 → 打開新圖示確認頂部正常（已登入時確認紀錄都在；仍模糊就移除新的、在 Safari 重新整理後再加）→ 已登入時先在舊圖示連網打開、按「檢查同步」確認沒有還沒同步的資料（離線時新增的紀錄只在舊圖示裡；按下時讀待同步佇列，上傳失敗的也還在佇列裡，只有連線時佇列是空的才說可以移除）→ 最後才移除舊圖示（打開後還會出現提示的那個）」。橫幅只顯示標題與一行說明，步驟與舊圖示裡只存在這台裝置的資料（訪客的所有資料；已登入時的佐證照片、背景圖片、主題、今天的計畫與個人空間）在「怎麼做」裡。不依賴可能變動的同步狀態：使用者在新圖示裡確認。
      - 到了重新加入這一步，之後的重新載入也維持這一步（`readdShownAtMs`）；每一步按 ✕ 後不再出現；狀態列不透明時不顯示、也不清除記錄（單次讀到 0 不會讓關掉的提示重來）。標題以「頂部如果…」開頭（iOS 26.1 之前沒有模糊）。狀態存在 `orbit_status_bar_notice`。
    - `app.js`：`showMainApp()` 在 header 下方顯示（`#status-bar-notice`，`role="region"`，文字以 `textContent` 放入，✕ 44px）；是否登入看 `_currentSession` 或裝置上存的 session（`sessionPresence.js` 的 `hasStoredSession()`：快取開機時 `getSession()` 還沒回來，離線且 token 過期時 BUG-116 的 `getSession()` 約 25 秒後回傳沒有 session）；`_applyProDependentUi()` 時重畫，文字不變就不重建（不重唸、不丟失焦點）。`domActions.js` 加上 `dismissStatusBarNotice`。
    - 測試：`tests/unit/statusBarNotice.test.js`（22 個）；`tests/e2e/bug118-status-bar-notice.test.js`（7 個：舊圖示依序看到重開與重新加入、重新載入維持所在的步驟、關閉後不再出現；已登入的舊圖示在離線且 token 過期時仍顯示帳號的文字〔拿掉 `hasStoredSession()` 會失敗〕；不透明狀態列保留記錄；瀏覽器分頁、窄視窗的 iPad 看不到；用鍵盤關閉後焦點移到頁面；「檢查同步」依按下時的佇列回答，訪客沒有這個按鈕；320×568 打開「怎麼做」時橫幅自己捲動，按鈕與回答都拿得到〔拿掉高度限制會失敗〕）。
    - 審查（#243）：
      - Codex：P1 已同步的帳號仍有只存在裝置上的資料 → 一律提醒；P2 快取開機時先以訪客的文字顯示 → 重畫；P2 橫幅開著時新增的紀錄會讓「都已同步」變成錯的 → 不再聲稱同步狀態，改在新圖示裡確認。
      - 獨立審查：P1 離線且 token 過期時整段都是訪客的文字 → 以裝置上存的 session 判斷；P2 重新加入之後的重新載入回到「完全關閉」→ `readdShownAtMs`；P2 先刪後加可能刪了資料又加回舊設定的圖示（舊的 service worker 仍提供舊 HTML）→ 先加新圖示、確認後再移除舊的；P2 `app.js` 的接線沒有測試 → 已登入的 e2e。P3：橫幅太長 → 標題加一行、細節收在「怎麼做」；`role="status"` 重唸 → `region`；✕ 太小；iPad；iOS 26.1 之前；有 Home 鍵的 iPhone；只存在裝置上的資料列得更完整；單次讀到 0 清掉記錄 → 保留。
      - 獨立審查第二輪（bae6be5，前一輪全部修正）：P2 新的步驟少了「舊圖示裡還沒同步的紀錄」的保護（離線新增後直接去 Safari）→ 移除前先在舊圖示連網打開、確認沒有「離線中」或「同步暫停」；Codex 再指出 P2：只看沒有錯誤提示不夠（慢速連線時還在「同步中」）→ 改成「檢查同步」按鈕，依按下時的待同步佇列回答；P2：小 iPhone 上打開「怎麼做」會超出畫面且無法捲動 → 橫幅最高 55% 畫面、內容自己捲動。P3：App 切換器的開法；兩個同名圖示怎麼分；新圖示仍模糊時怎麼辦；iPad 改看螢幕短邊；關閉後焦點移到頁面。
    - BUG-117A 的步驟改寫為 BUG-118A（Next）。

- [x] **BUG-117A**（擁有者）真機確認 BUG-117 的修正
  - 結果（2026-11-11）：更新到最新版後頂部仍模糊，重新加入主畫面後正常 → BUG-118。底部導覽列與狀態列顏色的檢查移到 BUG-118A。

- [x] **PRO-014H** Production Pro entitlement client cutover
  - 目標：把 `REPO_PRO_ENTITLEMENT_SOURCE` 由 `legacy` 切到 `server`，讓 production 的 `isProUser()` 實際改用 server-derived UI projection
  - 範圍：repo 常數變更、付費／非付費／trial／離線／切換帳號的實機驗證、rollback 程序；不含新功能
  - 完成條件：切換後付費使用者維持 Pro、非付費不會誤授權、離線在 grace window 內維持、超出後 fail closed
  - （2026-11-11 前的計畫，已由下方「完成」取代：相容層先保留，回退見 `docs/pro-014h-cutover.md` §4）**rollback 是「旗標＋相容層」兩件事，不能只切回 `legacy`**：本任務會移除 `PRO-014C` 的 legacy 寫回相容層，而 `legacy` gate 的 `isTrialUser()` 只讀 `user.trialStartedAt`。若只把旗標切回 `legacy` 而不還原相容層，trial 使用者會直接失去 Pro —— rollback 本身變成一次故障。演練與記錄需涵蓋兩者同時還原。
  - **前置：`PRO-014J` 完成（因此 C／D／I 皆已完成且 client 已上線），以及 `PRO-014L`、`PRO-014P` 完成。** 依 AGENTS.md §3 高風險規則，production rollout 需另行取得明確核准
  - **為什麼 `PRO-014L` 是前置**：SUB-16 連勝解鎖目前在 client 端寫 `state.user.isPro`。切到 `server` source 後那個寫入不再有任何效果，連勝解鎖會靜默失效 —— cutover 不該挾帶一個功能迴歸。
  - （已取代，改列 PRO-014HB）一併移除 `PRO-014C` 建立的 legacy 相容層（client 寫回 `trial_started_at`）—— cutover 後 legacy gate 不再被使用。**移除與旗標切換應在同一次變更內**，rollback 時也一起還原。
  - 依賴：`PRO-014J`、`PRO-014L`、`PRO-014O`（已於 v1.25.5 完成：cached-user 啟動也會 refresh projection）、`PRO-014P`（**擋 cutover**；2026-11-01 完成，#221）；`PRO-014Q` 已完成（2026-10-31），實機驗證使用 [`docs/pro-test-accounts.md`](docs/pro-test-accounts.md) 的 5 個測試帳號，測試前先重跑其中的 SQL。
  - 前置 `PRO-014RA`（014 套用到 production）：**已完成**（2026-11-01）。`server` source 下終身付費不再被試用日期限制。
  - **cutover 前（PRO-014L）**：再跑一次 012 的回填（L2 普及前舊版 client 仍以 profile 發放 SUB-16，回報的筆數是新標記的帳號）；並查 profile 顯示 SUB-16 還有效、但 server 的付費授權沒有涵蓋到同一天的帳號（查詢見 `docs/pro-014l-streak-unlock-server.md` §7），由擁有者決定。L2 的 legacy 寫回與 PRO-014C 的相容層一起移除；`showMainApp()` 處理 `FLAG_STREAK_UNLOCK_NEW` 的舊版相容（只有 1.41.13 以前快取的 `dayCycle.js` 會設這個旗標）也一起移除。
  - **切換前要決定核准名單**（2026-10-31 發現）：PRO-014I 套用 011 時核准名單為 0 筆，沒有把 legacy 的 Pro 搬到 `pro_entitlements`。專案擁有者自己的帳號在 `profiles` 是終身 Pro（`is_pro = true`、`pro_expires_at` 為 NULL），但 `pro_entitlements` 沒有資料列；切到 `server` source 當天就會失去 Pro。切換前要由擁有者決定哪些帳號列入核准名單並寫入 `pro_entitlements`。
  - **核准名單已寫入並對帳（2026-11-02）**：
    - 決定（2026-11-01，使用者）：只有專案擁有者的主帳號，授權為終身。
    - 覆核：擁有者以只讀查詢確認帳號（1 列，`profiles.is_pro = true`、`pro_expires_at` 為 NULL），agent 覆核 UUID、授權類型與到期日。
    - 寫入：擁有者在 SQL Editor 執行，寫入前有三道檢查（email 恰好 1 個帳號、UUID 與覆核的一致、`pro_entitlements` 尚無資料列），任一不符就中止且不寫入。
    - 寫入內容：`is_pro = true`、`pro_expires_at = NULL`、`trial_started_at = NULL`。來源是擁有者的核准，不是 profile 的欄位；profile 的試用起點不搬移。
    - 對帳：以該帳號身份呼叫 `my_pro_status()`，結果 `is_active = true`、`expires_at = NULL`、`trial_ends_at = NULL`，即終身付費。
    - 紀錄（依 `docs/sub-14-leaderboard-pro.md` 的對帳規則）：核准 1 筆、成功 1 筆、拒絕／重複 0 筆，執行人為專案擁有者。email 與 UUID 不寫進 repo。
    - 撤回：刪除該帳號在 `pro_entitlements` 的資料列。`legacy` source 下這筆資料沒有作用，切換到 `server` 後才生效。
  - In progress（2026-11-11）：使用者回覆「ok 核准」，BUG-117（#237）合併後開始（Backlog → In Progress）。
    - 只讀檢查（2026-11-11，Supabase connector，只看筆數）：`profiles.streak_unlock_used` 0 筆，012 回填重跑會新標記 0 筆、提案 §7 的不一致帳號 0 筆——這次不需要任何寫入（cutover 前若有變再跑一次）。8 個 profile 中，legacy 規則（`is_pro_active()` 套在 profile 欄位上，client 的試用也是 15 天）與 server 規則各有 4 個有效；切換後失去權限 0、多出權限 0。`profiles.is_pro` 6 筆與 server 4 筆的差是已過期的 Pro。
    - 做法（同一個 PR）：`REPO_PRO_ENTITLEMENT_SOURCE` 改為 `server`；移除兩個 legacy 相容層（`startTrial()` 寫回 `profiles.trial_started_at`、`grantStreakUnlock()` 把 SUB-16 寫回 profile 的 `isPro`／`proExpiresAt`）與 `showMainApp()` 的 `FLAG_STREAK_UNLOCK_NEW` 處理（實作時改為保留，見下方「完成」）；測試改為以 `server` 為預設；rollback 程序（旗標、相容層與期間資料一起還原）寫進文件。
    - 部署後：擁有者以 `docs/pro-test-accounts.md` 的 5 個測試帳號做真機驗證（先重跑該文件的 SQL）。
  - 完成（2026-11-11，v1.41.15，#238）：
    - `REPO_PRO_ENTITLEMENT_SOURCE` 改為 `server`：Pro 與試用的判定都讀 `my_pro_status()` 的 projection，profile 的 `is_pro`／`pro_expires_at`／`trial_started_at` 不再決定 Pro；裝置無法降回 `legacy`。
    - `db.startTrial()` 成功後立刻 `refreshProEntitlement()`：開機是先 refresh 再開始試用，沒有這一步新帳號要到下一次 refresh 才看得到試用（`legacy` 下由相容層掩蓋）。
    - **與原計畫不同：兩個 legacy 相容層與 `FLAG_STREAK_UNLOCK_NEW` 的處理先保留**（`docs/pro-014h-cutover.md` §3）。它們寫的是 server 的值，`server` 下不參與判定；開機「profile 沒有試用開始時間才呼叫 `start_trial()`」與設定頁的試用進度條還在用試用開始時間；保留後回退時期間的試用與 SUB-16 都在 profile 裡（回退前仍要以只讀查詢對帳：直接改 `pro_entitlements` 或舊裝置蓋回 profile 的情況不會出現在 profile）。移除改列 `PRO-014HB`。
    - 回退程序與真機驗證步驟：`docs/pro-014h-cutover.md`。
    - 測試：預設改為 `server`；legacy 的測試保留為「回退路徑」，以 mock `isServerProEntitlementEnabled()` 強制（`storage.test.js`、`pro014pRollover`、`proEntitlementGate`、`proGateCallSites`、`proSettingsProjection`、`proTrialRpc`）；新增「profile 欄位在 server 下不算 Pro」「預設不需裝置設定」「開始試用後立刻是 Pro」「start_trial 失敗不 refresh」（拿掉 refresh 時兩項失敗）；`streakUnlock.test.js` 的已知 Pro 改由 snapshot 決定；e2e 的 Pro 使用者改以 `seedProSnapshot()` 寫入 projection（隨機主題、成長報告 PDF）。
    - 審查（#238）：Codex 沒有問題。獨立審查沒有 P1；P2：app 留在記憶體超過 24 小時會在線上失去 Pro → 新模組 `pwa/js/proResume.js`（INFRA-105，加入 SHELL），回到前景時上次結果超過一小時（或沒有）就 refresh；P2：隨機主題與試用到期提示只在 refresh 之前跑 → `_applyProDependentUi()` 在三條 refresh 路徑之後重跑（換日補做、隨機主題、試用提示、header、頁面）。P3：`startTrial()` 只替同一帳號 refresh、拋錯不影響結果；回退程序加上對帳、改為改旗標並 bump 而非 revert；更新後第一次離線開啟與開發者殘留資料列入 PRO-014HA；一項 legacy 檢查原本在 server 下空跑（補上 `proSource.legacy`）；新增 server 下 SUB-16 發放後是 Pro 的測試。各新測試在拿掉對應修正時都會失敗。

- [x] **BUG-117** iPhone 上 header（頭像、名稱、XP／能量條）被模糊蓋住（擁有者 2026-11-04 回報，附截圖）
  - 現象：排行榜頁最上方從狀態列往下約到 header 底部，內容被由上而下漸弱的模糊蓋住；下面的內容清楚。`modern` skin（`data-ui-skin`）的深色畫面。
  - 已查（2026-11-04）：`#header`（`modern` skin：`padding: calc(env(safe-area-inset-top) + var(--space-3)) …`）預設沒有 `backdrop-filter`（只有設定背景圖〔`html.has-bg`〕或 liquid-glass 主題時才有），而且 `backdrop-filter` 只模糊元素後面的東西，不會模糊 header 自己的內容；app 沒有其他蓋在 header 上的模糊層。推測是 iOS 在狀態列底下的模糊（scroll edge effect），而 header 的一部分在那個範圍內，尚未確認。
  - 擁有者回答（2026-11-11）：從主畫面圖示開（standalone）；iOS 已更新到最新仍一樣；不確定何時開始；每一頁都一樣（最上面是同一個置頂的狀態列），捲動也一樣。
  - 原因（2026-11-11 查）：iOS 26.1 起，主畫面 web app 用 `apple-mobile-web-app-status-bar-style=black-translucent` 時，系統會在頁面最上方約 40pt 疊一層由上而下漸弱的模糊（Liquid Glass 的 scroll edge effect），頁面無法關掉；`black-translucent` 會讓 WebKit 不做頂部的顏色延伸（顏色延伸就是 WebKit 跳過這層模糊的條件）。沒有 Apple 文件，依據是多個專案的回報與一個真機確認（nesquena/hermes-webui#8365：改成 `default`、把不透明的標題列設為 sticky 後，從主畫面重開不再模糊）。
  - In progress（2026-11-11）：擁有者回答後開始（Backlog → In Progress）。做法：狀態列改為 `default`（頁面從不透明的狀態列下方開始）；在 iOS 的主畫面 app 裡讓 `#header` 為 sticky、不透明、沒有 `backdrop-filter`，當作頂部的顏色來源。需要擁有者在真機確認；iOS 可能在加入主畫面時記住狀態列樣式，舊的圖示也許要刪掉重加。
  - 完成（2026-11-11，v1.41.14，#237）：
    - `pwa/index.html`：`apple-mobile-web-app-status-bar-style` 由 `black-translucent` 改為 `default`。app 從不透明的狀態列下方開始，`env(safe-area-inset-top)` 變成 0，header 的上方留白自動縮回；`viewport-fit=cover` 保留（橫向的左右 safe area）。
    - `pwa/assets/style.css` 最後的 BUG-117 區塊，只在 iOS 的主畫面 app（`@media (display-mode: standalone)` 加 `@supports (-webkit-touch-callout: none)`）生效：`#header` 為 `position: sticky; top: 0`（`#main-app` 不捲動、`<main>` 才捲動，所以版面不變）、`z-index: 2`（WebKit 以忽略 pointer-events 的點擊測試在頂端找固定／sticky 的元素；一直存在的時段色調 `body::after` 是全螢幕 fixed、z-index 1，沒有這一行會先被找到）、背景不透明（modern 用 `--modern-bg`、liquid-glass 用 `--bg`、其他主題用 `--surface`）、沒有 `backdrop-filter`、隱藏 `::before`／`::after` 的光澤。header 因此不再有 3–13% 的時段色調。WebKit 接受寬度達 90% 的元素，430px 的欄寬在約 475px 以下的手機都夠；iPad 上 header 較窄，模糊可能還在。瀏覽器、Android 與桌面不變。
    - 新模組 `pwa/js/appHeight.js`（INFRA-105，加入 SHELL）：`--app-height` 原本是可視高度加上底部 safe area（`--sab`，舊的 `black-translucent` 下 iOS 主畫面 app 量到的高度少了這一段）。狀態列改為 `default` 後，其他專案量到 `innerHeight` 就是螢幕減狀態列、已到底部，再加 `--sab` 會把底部導覽列的 home indicator 留白推出畫面（body 隱藏溢出）。所以 iOS 主畫面 app（`navigator.standalone`）且上方 safe area 為 0 時不加；其他情況（瀏覽器、Android、仍以 translucent 開啟的舊圖示）不變。沒有真機量測，是依其他專案的回報推定，BUG-117A 要確認。
    - 測試：`tests/e2e/bug117-ios-header.test.js`：狀態列只有一個 `default`；iOS 以外 header 維持 static；以 iOS 主畫面 app 的條件提供 `style.css`（規則留在檔案中的原位置），14 個主題 × 兩種 skin × 有無背景圖 × 四個時段全部是 sticky、不透明、沒有背景圖、沒有 backdrop filter、沒有 `::after`，而且頂端的點擊測試（強制 pointer-events）找到的是 header（拿掉 `z-index: 2` 時 224 種組合都找到 `BODY`）。`tests/unit/appHeight.test.js`：三種情況的高度與接線。Chromium 不會畫 iOS 的模糊，是否真的消失要真機確認（BUG-117A）。
    - 審查（#237）：Codex 沒有問題；CI 的 lint 失敗（e2e 在頁面中的 `getComputedStyle` 被當成 Node 全域）以 `window.getComputedStyle` 修正。獨立審查 P1：時段色調層讓 WebKit 找不到 header → `z-index: 2`；P2：`--app-height` 加 `--sab` 在 `default` 下可能溢出 → `appHeight.js`；P2：測試改為原位置的規則與點擊測試；P3：拿掉 `#app` 的滿版（90% 已足夠），`theme-color` 列入 BUG-117A 檢查。


- [x] **PRO-014L2** client 改走 `grant_streak_unlock()`（新模組，INFRA-105）
  - 依提案 §5.3：只在本機連勝 ≥ 45、遠端載入與 Sessions 上傳之後詢問（`loadAndStart()`、cached-user 背景同步、連線恢復同步）；依 `paid_active` 寫回 legacy profile，只延長、不縮短、不取消；刪除換日裡的 SUB-16；訪客的進度條改為「需要登入帳號」；測試與 bump。
  - 依賴：`PRO-014LA`（**012 必須先在 production**，否則 legacy 下 SUB-16 失效）。
  - 2026-11-10：PRO-014LA 完成（012 已在 production），可以開始，移入 Next。
  - In progress（2026-11-10）：#234 合併後開始（Next → In Progress）。依提案 §5.3（使用者核准 §10，全部照建議）。
  - 完成（2026-11-10，v1.41.13，#235）：
    - `db.grantStreakUnlock(userId, getUser)`（`storage.js`，既有物件的新方法）：呼叫 `grant_streak_unlock()`，嚴格驗證回傳（只接受一列；status 在四種之內；`granted` 與 status 一致；`paid_active` 為 true 時 `is_active` 必為 true；`granted` 必為付費且有期限與時間；`already_granted` 必有標記時間；時間欄位必須能解析），不符合就不採用。`granted`／`already_granted` 時寫 `streakUnlockUsed = true`；`paid_active` 為 true 時把 legacy profile 的 Pro 延長到 server 的期限（profile 已是終身、或已是 Pro 且期限更晚時不寫；免費 profile 的 `proExpiresAt` 也是 null，只有 `isPro === true` 時沒有期限才算終身；server 是終身時寫終身），永遠不寫 `isPro = false`、永遠不看 `is_active`。回應回來之後才以 `getUser()` 取目前的 `state.user`、直接修改再 `storage.saveUser()`，記憶體與儲存一致（請求期間同步換掉了 profile 時，寫到新的 profile、保留同步的變更；改了帳號或登出時不寫）。之後 `refreshProEntitlement()`（legacy 下 no-op）。回報 `recovered`：付費的 `already_granted` 而本機原本不知道。
    - 新模組 `pwa/js/streakUnlock.js`（INFRA-105，加入 SHELL）：只在已登入、本機連勝 ≥ 45、`streakUnlockUsed` 為 false、Pro 狀態不是 `pro`（`unknown` 也問）時詢問；`not_eligible`／`active_entitlement` 依 owner 記住當天（`orbit_streak_unlock_asked`），隔天才再問；但還有 Session 等著上傳時不記住 `not_eligible`（server 還沒看到那幾天，上傳的那次同步會再問；`active_entitlement` 與 Session 無關，照樣記住）；失敗不記住；同一 owner 的並行詢問共用一個請求；`granted` 或 `recovered` 時更新畫面並顯示原本的慶祝視窗；`db.grantStreakUnlock` 不存在（新舊版本混用）時不做事。
    - `app.js` 的三個位置（遠端載入與 Session 補傳之後）：`loadAndStart()`（`bootWithLocalState()` 之後、等 `loaded.backfilled`；BUG-106 的第二次開機只有這裡）、cached-user 背景同步（`_reportSyncResult()` 之後）、連線恢復同步（同上）。不在開機的第一次 `bootWithLocalState()` 詢問。
    - 刪除 `processYesterdayStreak()` 的 SUB-16 區塊：換日不再有任何 client 端的 Pro 寫入。`FLAG_STREAK_UNLOCK_NEW` 與 `showStreakUnlockModal` 保留 export（INFRA-105：移除既有 export 也會讓混用的舊模組載入失敗）。
    - 訪客：新模組 `pwa/js/sessionPresence.js` 的 `hasStoredSession()`（讀 Supabase client 的 session key，同排行榜；只 import supabase.js，避免 router → 頁面 → dayCycle 的循環）。設定頁與個人頁的「連勝解鎖 Pro」對沒有 session 的人顯示「需要登入帳號」。
    - 測試：`tests/unit/streakUnlock.test.js`（41 項：寫回規則〔免費 profile 發放、回應遺失後補上並 `recovered`、試用中回填的帳號不變終身、付費到期不取消、終身不縮短、期限更晚不縮短／較早延長、server 終身寫終身〕、拒絕與錯誤不寫、9 種不合規回傳、多列、別的帳號、詢問條件、當天記住與隔天再問、並行合併、登出時不更新、混用版本、訪客判斷；審查後加上：有 Session 待上傳時不記住 `not_eligible`、請求期間 profile 被換掉、回應後換帳號〔profile 已換／未換〕、記憶體中是別人的 profile、回應後登出；每項都在拿掉對應的修正或檢查時失敗）；`appBootSequence.test.js` 4 項（補傳完成後才詢問、BUG-106 路徑在換日之後、離線不問而連線恢復後才問、補傳前登出不問；把詢問移到補傳之前的突變會失敗）；`pro014pRollover.test.js` 的 SUB-16 項目改寫為換日不發放、不消耗；`proGateCallSites.test.js` 改為除 `storage.js` 外沒有 client 端 Pro 寫入；`profile.test.js`／`settings.test.js` 加訪客情境。
    - 審查（#235）：Codex 2 項 P2（待上傳時記住拒絕、寫回到舊的 profile 物件）於 ee304a5 修正；獨立審查沒有 P1，P2（回應後換帳號的測試）與註解於 1ada380 補上（`dayCycle.js`／`proRollover.js` 的 SUB-16 說明、`showMainApp()` 的 `FLAG_STREAK_UNLOCK_NEW` 標為舊版相容、隨 PRO-014H 移除）。Codex 複審沒有問題。


- [x] **PRO-014L** SUB-16 連勝解鎖改由 server 授權
  - 目標：45 天連勝換 30 天 Pro 的授權由 server 發放，而不是 client 自行寫入
  - 現況（`PRO-014C` 實作時發現）：`pwa/js/dayCycle.js` 直接寫 `state.user.isPro = true` 與 `proExpiresAt`，再經 `saveUser()` 同步上雲。這是 client 決定的 Pro 授權 —— 與 `startTrial()` 原本的問題同一類，只是沒被 `PRO-014C` 的範圍涵蓋。
  - **在 `server` source 下會直接失效**：`isProUser()` 改讀 projection 後，寫 `state.user.isPro` 不再有任何效果，連勝解鎖等於靜默消失。因此這項必須在 `PRO-014H` cutover 前完成，否則就是一個功能迴歸。
  - 範圍：新的 `grant_streak_unlock()` RPC（migration 變更）、`dayCycle.js` 的授權路徑、once-per-account 的 server 端強制、相關測試
  - 完成條件：同一帳號無法重複領取；連勝條件由 server 驗證而非 client 傳入；`server` 與 `legacy` 兩種 source 下都正確
  - **前置：屬 RPC／schema 變更，依 AGENTS.md §3 需先取得核准**。（原本「與 `PRO-014I` 的 production 套用一併規劃」已過時：011 已套用；改依提案 §5 的 L1／LA／L2。）
  - 依賴：`PRO-014C`
  - In progress（2026-11-02）：使用者同意先寫提案（只寫文件，不改程式碼、不動資料庫）。草稿 PR #154（2026-09-01，另一個工作階段）以 v1.25.2 為基礎，提案對照目前的 main 檢視它的設計。從 Backlog 移入 Next，再移入 In Progress。
  - 提案（2026-11-02，#224）：[`docs/pro-014l-streak-unlock-server.md`](docs/pro-014l-streak-unlock-server.md)。**使用者核准 §10**（#226 的工作階段記錄 2026-11-02 的回覆「可以照你建議」；2026-11-04 在本工作階段再次確認「PRO-014L 可以照建議」）：拆成 L1／LA／L2；資格維持「任何一段 45 天」、client 只在連勝 ≥ 45 時詢問；回填已用過的帳號；訪客不再有 SUB-16、進度條改為「需要登入帳號」；L1 合併後關閉 #154。拆成 PRO-014L1（Done，#226 實作、#233 合併）、PRO-014LA（Done，2026-11-10，#234）、PRO-014L2（Next）。
    - 實測：#154 的 012 在本機（production 已有的相關 migration，含 013、014）可以套用。另外確認：資格是「歷史上任何一段 45 天」；不符合也會建立資料列；與 014 配合正確。獨立 review 另發現 #154 在「已領過」時把 `is_active`（含試用）寫回 legacy 的 `is_pro`，會授予終身或取消 Pro。
    - **2026-11-04 使用者核准 §10（全部照建議）**，見 Next 的 2026-11-04 核准。
    - 建議：保留 #154 的 SQL 主體（含 `date <= current_date`），只加回填已用過的帳號；拆成 L1（migration 012＋ASSERT 測試）→ LA（擁有者套用）→ L2（client 改走 RPC，新模組，INFRA-105）；只在本機連勝 ≥ 45 時、遠端載入之後詢問（同 PRO-014P 的三個補做位置）；RPC 多回傳只代表付費的 `paid_active`，`granted`／`already_granted` 依它寫回（只延長、不縮短、不取消，回應遺失後重試可補上）；訪客不再有 SUB-16；L1 合併後關閉 #154。
  - 完成（2026-11-10）：L1（#233）、LA（2026-11-10 擁有者套用，#234）、L2（#235，v1.41.13）。PRO-014H cutover 前仍要再跑一次 012 的回填並比對 profile 與 server 的付費（見 PRO-014H 與提案 §7）。


- [x] **PRO-014LA** 在 production 套用 012（專案擁有者執行）
  - 依提案 §5.2：套用前確認（函式與欄位不存在、trigger 與 011 相同並存下、回填的預期筆數）→ `begin;`＋012＋測試＋`rollback;` 乾跑 → 正式套用（`begin;` 後先 `LOCK TABLE public.pro_entitlements IN EXCLUSIVE MODE;` 再計數）→ 檢查權限、`SECURITY DEFINER`、`search_path`、owner、回填筆數、`pro_entitlements` 中 `is_pro` 為 true 與有試用起點的筆數在套用前後不變（在套用的同一個 transaction 內比對，不同就中止）、擁有者帳號的 `my_pro_status()` 仍為 `true／NULL／NULL`（DO block）→ 再跑一次 ASSERT 測試 → 以只改文件的 PR 記錄。
  - agent 不具 production 權限；每一步提供完整 SQL，擁有者執行並截圖。
  - 依賴：`PRO-014L1`。擋：`PRO-014L2`。
  - 2026-11-04：L1（#233）合併後即可執行，移入 Next。
  - 完成（2026-11-10，擁有者在 Supabase SQL Editor 執行；agent 提供每一步的 SQL，並先在本機 PostgreSQL 16 完整演練）：
    - 步驟 0（套用前確認）：`grant_streak_unlock()` 不存在、`streak_unlock_granted_at` 不存在；`profiles.streak_unlock_used = true` 0 筆（回填預期 0）；`pro_entitlements` 中 `is_pro` 4 筆、有試用起點 5 筆。
      - `set_pro_entitlement_updated_at()` 的 `md5(prosrc)` 是 `bb45d52b0e23f6e3d6ddce483699877c`，不是 repo 011 的 `e25d391b8488c3ca1022a27f28bfadaa`：正好是 011 那段本文改成 CRLF 換行的 md5（推測是當初貼上時帶入 CRLF），內容一字不差。012 以 `CREATE OR REPLACE` 換掉它；之後若以 `pro014l.rollback.sql` 回滾，還原後的換行取決於貼上的來源（repo 檔是 LF），行為相同；比對 md5 前先把 `\r\n` 換成 `\n`。
    - 步驟 1（`begin;`＋012＋`pro014l.test.sql`，測試結尾的 rollback 一併還原）：Success。SQL Editor 因測試的暫存表跳出「建表沒有開 RLS」的確認，選 Run without RLS（暫存表只存在該連線、rollback 時消失；012 本身不建表）。
    - 步驟 2（`begin;` → `lock table public.pro_entitlements in exclusive mode` → 存下 `is_pro`／試用筆數與回填預期 → 012 → DO block 比對 → `commit;`）：Success。
    - 步驟 3（套用後）：anon 不可執行、authenticated 可執行；`SECURITY DEFINER`；`search_path=""`；owner `postgres`；authenticated 不能 UPDATE `streak_unlock_granted_at`；已標記 0 筆（與回填預期相同）。
    - 步驟 4（rollback）：每個 `is_pro` 且沒有到期日的帳號（擁有者主帳號依 PRO-014H 為終身，因此在內）以本人身分呼叫 `my_pro_status()` 仍為 `true／NULL／NULL`：Success。
    - 步驟 5（`pro014l.test.sql` 原樣，結尾 rollback）：Success。
    - `012` 開頭的「執行日期」已改為 2026-11-10。PRO-014L2 移入 Next。
    - agent 另以 Supabase connector（2026-11-10 起可用）唯讀查詢 production 覆核：步驟 3 的七項全部相同；套用後 `set_pro_entitlement_updated_at()` 的 `md5(prosrc)` 是 `ea7112f4e63d6d8b85620457c785baf8`，即 012 那段本文的 CRLF 版本（內容與 012 相同）。

- [x] **PRO-014L1** migration 012（`grant_streak_unlock()`、一次性標記、`paid_active`、回填）與 ASSERT 測試，不改 client
  - 依提案 §5.1。沿用 #154 的資格、鎖、一次性、30 天、試用中不消耗；加 `paid_active` 與回填。
  - 完成條件：本機 PostgreSQL 依 production 的相關 migration 套用後，012、`tests/database/pro014l.test.sql`、回滾、重套都通過；改壞關鍵條件時測試會失敗；SQL 契約測試鎖住權限、輸入面、`paid_active` 與回填只寫標記。
  - 不改 `pwa/js`，不需要 bump。屬 schema 變更，已由提案核准實作；production 套用另立 `PRO-014LA`。
  - In progress（2026-11-02）。
  - 完成（2026-11-02，#226；2026-11-04 由本工作階段帶到目前的 main，#233）：
    - `pwa/db/012_streak_unlock_server.sql`、`tests/database/pro014l.test.sql`（ASSERT）、`tests/database/pro014l.rollback.sql`、`tests/unit/streakUnlockSql.test.js`、`docs/pro-014l-local-validation.md`（從 #154 帶入並加註記）。
    - 本機 PostgreSQL 16：套用 001、002、004、005_profiles_extra_cols、006–009、011、013、014 後套用 012（先建 2 個已用過 legacy SUB-16 的帳號、終身的擁有者、免費帳號：回填只標記那 2 個，擁有者的 `my_pro_status()` 仍為 `true／NULL／NULL`）；測試通過且沒有留下資料；重套、回滾、回滾後重套再測都通過。
    - 測試涵蓋：權限（含欄位層級）、未登入、17 種資格情境（含 B 任務、A 任務 invalid、非生產 XP、49 XP、整段 B 任務）、已領過與 `my_pro_status()`、付費已到期時 `paid_active` 為 false（已領過已到期、付費到期但試用中、終身＋已領過）、只對 fixture 重跑的回填、trigger、以 `authenticated` 身份呼叫。
    - 突變（DB 測試會失敗）：`already_granted` 或 `active_entitlement` 的 `paid_active` 不看到期日、`already_granted` 回傳含試用的 `paid_active`、門檻 44 天、拿掉 A／S、invalid、生產 XP、日期條件、XP 改 40、trigger 不看新欄位。資料列鎖與回填的語句由 SQL 契約測試鎖住（DB 測試重跑的回填必須與 012 的語句相同；migration 在 RPC 之外只能以這一句寫入 `pro_entitlements`）。
    - 獨立 review（#226，兩輪）：沒有 P1；P2（付費到期的 `paid_active` 未測）已補；P3 已處理（回填改為只更新尚未標記的資料列，重跑回報新標記的筆數，測試以 `GET DIAGNOSTICS` 斷言 2 筆、0 筆；migration 在 RPC 之外對 `pro_entitlements` 的寫入只允許回填這一句，含不寫 `public.`、`ONLY`、`TRUNCATE`、`MERGE` 的寫法；以 authenticated 呼叫後還原原本的角色；檔頭註明不含 BEGIN／COMMIT；回滾留下的資料列；LA 的筆數比對放在套用的 transaction 內；文件）。
    - lint、`npm test`（90 files／1503 tests）通過；不需要 bump。
  - 2026-11-04 重新驗證（#233，合併到目前的 main 之後；#226 的工作階段已不存在，使用者選擇由本工作階段接手）：
    - 本機 PostgreSQL 16（以最小的 Supabase 替身：`anon`／`authenticated`／`service_role` 角色、`auth.users`、從 `request.jwt.claim(s)` 讀取的 `auth.uid()`、Supabase 式的預設權限）依序套用 001、002、004、005_profiles_extra_cols、006–009、011、013、014。
    - 套用 012 之前建立 4 個帳號（2 個已用過 legacy SUB-16、其中 1 個有試用；終身的擁有者；免費）。套用後只有那 2 個被標記，`is_pro`、`pro_expires_at`、`trial_started_at` 不變；擁有者的 `my_pro_status()` 前後都是 `true／NULL／NULL`。
    - `pro014l.test.sql` 通過，前後 `auth.users`／`pro_entitlements`／`sessions` 筆數相同；重套 012、回滾（函式與欄位都已移除）、回滾後重套再測都通過。
    - 突變（測試都會失敗）：門檻改 44 天、`already_granted` 的 `paid_active` 改用含試用的 `is_pro_active()`、拿掉 `date <= current_date`。
    - lint、`npm test`（95 files／1536 tests）通過；`check-version-bump` 不需要 bump。
  - 獨立 review（#233）：沒有 P1。P2（核准日期寫成事實、PRO-014L 一行過時）已修。P3 也在套用前一併處理（012 尚未套用到任何地方）：
    - 資格以 `(now() AT TIME ZONE 'UTC')::date` 為界，不再用 `current_date`（跟著呼叫者的 `TimeZone`；review 實測 `Pacific/Kiritimati` 下 UTC 明天的第 45 天被發放）。
    - 發放的 `UPDATE` 加 `AND e.streak_unlock_granted_at IS NULL`，`NOT FOUND` 時回 `already_granted`：`FOR UPDATE` 之外的第二道防線。本機並行實測：拿掉 `FOR UPDATE`（並在 `UPDATE` 前 `pg_sleep`）時，有這個條件只發放一次，沒有時兩次都 `granted`。
    - DB 測試加 4 個情境（共 21）：某天只有 S 任務（發放）、某天的 A 是 recovery 不是 task（不發放）、娛樂剛好 120 分鐘（發放）、以 UTC+14 的 `TimeZone` 呼叫時 UTC 明天的第 45 天（不發放）；測試開頭 `set local timezone = 'UTC'`。突變（DB 測試都會失敗）：門檻 44、`already_granted` 的 `paid_active` 含試用、拿掉日期條件、改回 `current_date`（UTC 10:00 之後執行時）、`IN ('A')`、拿掉 `impact_type = 'task'`、`< 120`。
    - 回滾腳本：011 的函式本文逐字複製（prosrc 的 md5 與 011 相同），整份包在 `begin;`／`commit;` 內。
    - 提案 §5.2 第 3 步、PRO-014LA：套用前先 `LOCK TABLE … IN EXCLUSIVE MODE` 再計數（READ COMMITTED 下同一個 transaction 擋不住並行的 `start_trial()`）。

- [x] **INFRA-114** 去掉 CSP 的 `'unsafe-eval'`（INFRA-113 發現）
  - Pixi 8 以 `new Function` 產生 shader／uniform 程式碼，CSP 沒有 `'unsafe-eval'` 時拒絕啟動（Orbit Window 退回 poster）。Pixi 的 `pixi.js/unsafe-eval` 外掛可取代，但它是給全域 `PIXI` 的 classic script，要改 `scripts/vendor-pixi.mjs` 把它接到 ESM 的 class 上（它只改 class 的 prototype），而且 gzip 後 4,004 B，超過 PS-243 延後載入 JS 預算剩下的 2,223 B。
  - 2026-11-04 決定：放寬 JS 預算，去掉 `'unsafe-eval'`。
  - In progress（2026-11-04）：#231 合併後開始（Next → In Progress）。做法：`scripts/vendor-pixi.mjs` 另外產生 `pwa/vendor/pixi-unsafe-eval.js`（ESM：import vendored pixi，把外掛的 classic script 包在函式裡、以 pixi 的 export 作為它的 `PIXI`），runtime 載入 Pixi 時一起載入；PS-243 延後載入 JS 預算 300 → 304 KB；CSP 拿掉 `'unsafe-eval'`。
  - 完成（2026-11-04，v1.41.12）：CSP 的 `script-src` 只剩 `'self'` 與 PDF 的兩個 cdnjs 網址。
    - `scripts/vendor-pixi.mjs`（純函式在 `scripts/vendorPixiLib.mjs`）另外產生 `pwa/vendor/pixi-unsafe-eval.js`：`import * as pixi from './pixi.js'`，把 `pixi.js/dist/packages/unsafe-eval.min.js` 包在函式裡、以 `{ ...pixi }` 作為它的 `PIXI` 執行一次，不設全域。外掛用到的 17 個名稱都是 vendored pixi.js 的 export，修改的是同一批 class 的 prototype（shader、uniform、UBO 的 sync 產生器，`_unsafeEvalCheck` 改為不檢查）；外掛只修改它自己打包的 ParticleBuffer 副本，所以包裝後再把 vendored pixi 的 `ParticleBuffer.prototype.generateParticleUpdate` 換成外掛的 `generateParticleUpdatePolyfill`（與套件的 ESM 入口 `pixi.js/unsafe-eval` 相同；獨立 review 在瀏覽器實測：不換時 `ParticleContainer` 會被 CSP 擋下，換了之後正常）。app 目前沒有用 particle。外掛的格式改變時腳本拒絕產生。
    - `pixiSceneRuntime.js` 載入 Pixi 時一起載入外掛（`Promise.all`），外掛在任何 renderer 建立前執行；`sw.js` 的 SHELL 預先快取它（與 `pixi.js` 同一處）。
    - PS-243 延後載入 JS 預算 300 → 304 KB（311,296 B），baseline 另列外掛：V2 JS 79,728＋Pixi 225,428＋外掛 4,332＝309,488 B，剩 1,808 B。
    - 畫面：同一時段下，舊版（有 `'unsafe-eval'`）與新版的 Orbit Window canvas 截圖逐像素相同。
    - 測試：`tests/unit/pixiUnsafeEval.test.js`（vendored 檔＝腳本從已安裝的 pixi.js 產生的結果、格式改變時拒絕、外掛用到的名稱都有 export、import 後 prototype 被替換且沒有全域、runtime 與 SHELL 都載入它）、`csp.test.js`（`script-src` 沒有 `'unsafe-eval'`／`'wasm-unsafe-eval'`）、`tests/e2e/infra114-no-eval.test.js`（有外掛：場景 `ready`、沒有違規；場景以外的 Pixi 功能〔Text、BitmapText、Blur／ColorMatrix filter、MeshPlane、RenderTexture、ParticleContainer〕在 CSP 下都能 render、沒有違規，不換真的 ParticleBuffer 時 particle 這項失敗；外掛換成空的模組：違規 `script-src`／`eval`、場景退回 poster）、`infra113-csp.test.js`（各畫面與場景沒有違規）。

- [x] **INFRA-110A** 在 production 套用 015（`leaderboard_view` 只給已登入的使用者讀）
  - **需專案擁有者執行**：production 資料庫操作，Claude 不具權限。先讓 v1.41.9（遊客顯示登入提示）部署，再套用 015。順序相反時遊客會看到「無法載入排行榜」；順序正確時，還沒更新到 v1.41.9 的舊分頁或 PWA（INFRA-107：要等新的 service worker 接手）裡沒有快取的遊客也會暫時看到，更新後即改為登入提示。
  - 步驟（Supabase SQL Editor）：
    0. 確認 view 的擁有者：`select pg_get_userbyid(relowner) from pg_class where oid = 'public.leaderboard_view'::regclass;` 預期 `postgres`（若不是，REVOKE 不會生效，先回報）。
    1. 乾跑：`begin;` ＋ `015_leaderboard_view_grants.sql` 的內容 ＋ `tests/database/infra110.test.sql` 從第一個 `do $$` 到 `rollback;` 之前的內容 ＋ `rollback;`，預期 Success（任何 ASSERT 失敗會中止並顯示原因）。
    2. 套用 `015_leaderboard_view_grants.sql`。
    3. 檢查：`select grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = 'leaderboard_view' order by 1, 2;` 預期 `authenticated` 只有 `SELECT`，沒有 `anon`（`postgres`、`service_role` 不變）。
    4. 在 app 確認：登入的帳號看得到排行榜；遊客看到「登入帳號後才能看排行榜」。
  - 完成後在本項記錄執行日期與結果，並把 015 開頭的「執行日期」改為實際日期。
  - 依賴：`INFRA-110`
  - 完成（2026-11-04，擁有者執行〔步驟 1、2 在 Supabase SQL Editor〕；套用時 production 已是 v1.41.9 之後的版本）：
    - 步驟 1（乾跑：`begin;`＋015＋`tests/database/infra110.test.sql` 的 ASSERT＋`rollback;`）：Success. No rows returned。agent 給過完整版與精簡版，不確定擁有者跑的是哪一個；兩者都包含 `check_asserts` 的檢查、anon／authenticated 的 `has_table_privilege` 迴圈（anon 沒有 7 種權限的任何一種〔含經由 PUBLIC 的〕、authenticated 沒有 SELECT 以外的權限）、以 anon 讀取被拒、以 authenticated 讀取成功；精簡版不含 `role_table_grants`「沒有 PUBLIC／anon 的 grant」與欄位清單兩項。
    - anon 的權限 ASSERT 與 anon 讀取被拒都通過，代表以 postgres 執行的 REVOKE 確實生效（view 的擁有者若是 postgres 不能代為操作的角色，例如 supabase_admin，REVOKE 只會出現 WARNING，這兩項會失敗），所以步驟 0 未執行；view 的擁有者本身沒有查。
    - 步驟 2（套用）：Success。
    - 步驟 3 未執行（production 沒有查 `role_table_grants`）：實際權限由步驟 1 的 `has_table_privilege` ASSERT 與下面的 REST 檢查確認。
    - 步驟 4（在 app 確認）：未登入時在網站的 Console 以 anon key（只帶 `apikey` header）`GET /rest/v1/leaderboard_view?select=user_id&limit=1` → `401`，`{"code":"42501",…,"message":"permission denied for view leaderboard_view"}`；擁有者的帳號在 iPhone 上登入後照常看到排行榜。遊客畫面的登入提示沒有另外看（`tests/unit/leaderboard.test.js` 涵蓋）。
    - `015` 開頭的「執行日期」已改為 2026-11-04。

- [x] **INFRA-115A** 部署 v1.41.11 後確認成長報告 PDF（jsPDF 4.2.1 從 cdnjs 載入）
  - cdnjs 的檔案與 SRI 相符由 CI 的 e2e 確認（見 INFRA-115）；這一項是部署後在真的瀏覽器走一次完整流程。需要能連到 cdnjs 的環境：Claude 的工作環境連不到。
  - 步驟：以 Pro 帳號（或 `+orbit-paid` 測試帳號）在設定頁按「產生 PDF 報告」→「產生 PDF」，預期下載 PDF、沒有「PDF 產生失敗」。若失敗，瀏覽器 Console 會顯示 SRI 或 404 的錯誤，回報給 agent。
  - 或（不需部署）：`curl -fsS https://cdnjs.cloudflare.com/ajax/libs/jspdf/4.2.1/jspdf.umd.min.js | openssl dgst -sha512 -binary | openssl base64 -A` 應等於 `export.js` 中 `integrity` 的 `sha512-` 之後的部分。只看檔案開頭的版本註解不夠：重新壓縮的檔案也會保留它。
  - 依賴：`INFRA-115`
  - 完成（2026-11-04，由 CI 確認，不需擁有者操作）：#230 的 CI（head `a00ad05`）e2e 86 passed、沒有 skipped，其中只在 CI 執行的 `cdnjs serves the bytes the SRI names` 以網路取得 cdnjs 上的 jsPDF 4.2.1 與 html2canvas 1.4.1：都是 200、`Access-Control-Allow-Origin: *`、sha512 與 SRI 相同。瀏覽器中的完整流程（CSP、SRI、下載 PDF）由同一檔案的 e2e 以相同的檔案驗證。之後若實際產生 PDF 失敗，再回報。部署後的網站沒有實際產生過 PDF。

- [x] **INFRA-115** 升級成長報告 PDF 的 jsPDF（INFRA-113 發現）
  - `export.js` 從 cdnjs 載入 jsPDF 2.5.1：`npm audit` 列出 critical／high（`addImage` 的 ReDoS 與 DoS、Node.js 才有的檔案讀取、選用的 DOMPurify 的 XSS）。app 只在瀏覽器中把自己的 canvas 截圖交給 `addImage`，沒有用 `html()`，實際風險低。
  - 方向：改用 jsPDF 4.x（cdnjs 網址與 SRI、CSP 的 `script-src` 一起改，`csp.test.js` 會檢查一致），確認 API 變更與 PDF 輸出。
  - 2026-11-04 核准。
  - In progress（2026-11-04）：BUG-116（#229）合併後開始（Next → In Progress）。目標 jsPDF 4.2.1（npm 最新）。這個工作環境連不到 cdnjs，SRI 以 npm 套件的 dist 檔計算；同一方法算出的 2.5.1 與 html2canvas 1.4.1 的 hash 與 cdnjs 公布的 SRI 相同。
  - 完成（2026-11-04，v1.41.11）：`export.js` 改載入 `https://cdnjs.cloudflare.com/ajax/libs/jspdf/4.2.1/jspdf.umd.min.js`（SRI `sha512-plOdvi…`），`index.html` 的 CSP `script-src` 同步改；html2canvas 1.4.1 不變。
    - API：app 只用 `new jsPDF('p', 'mm', 'a4')`、`internal.pageSize`、`addImage(JPEG)`、`addPage()`、`save()`，4.x 都沒有變更；UMD 仍是 `window.jspdf.jsPDF`。jsPDF 4.2.1 與 html2canvas 1.4.1 都不使用 `eval`／`new Function`（INFRA-114 拿掉 `'unsafe-eval'` 不影響 PDF）。
    - `jspdf`、`html2canvas` 以精確版本列為 devDependencies，`npm audit` 只剩 INFRA-112 記錄的 eslint／minimatch（moderate）。
    - 測試：`tests/unit/exportPdfLibs.test.js`（`export.js` 的網址版本＝devDependency、SRI＝npm dist 檔的 sha512、用到的 API 在 4.x 存在）；`tests/e2e/infra115-pdf.test.js`（以 devDependency 的檔案回應 cdnjs 網址：60 筆打卡的報告下載為多頁的 A4 PDF（實測 3 頁）、`/Producer (jsPDF 4.2.1)`、沒有 CSP 違規；檔案與 SRI 不符時瀏覽器拒絕〔Console 的 integrity 錯誤〕、顯示「PDF 產生失敗」、不下載；只在 CI 執行的一項以網路取得 cdnjs 上的兩個檔案，比對 sha512 與 SRI、CORS header）。PDF 轉成圖片看過：統計卡、圖表、明細表正常。
    - cdnjs 上的檔案：這個工作環境連不到 cdnjs，改由 CI 確認：e2e 的 `cdnjs serves the bytes the SRI names` 只在 CI（`process.env.CI`）執行，以網路取得兩個網址，比對 sha512 與 SRI、`Access-Control-Allow-Origin: *`；之後每個 PR 也會檢查。在此之前的依據：cdnjs 從 npm 複製檔案，2.5.1 與 html2canvas 1.4.1 的 npm 檔 hash 都與 cdnjs 公布的 SRI 相同；4.2.1 在 npm 發布已約 7 個月（2026-03-17）。部署後實際產生一次 PDF 的確認另立 INFRA-115A；INFRA-115A 以該項「或（不需部署）」的方式結案（#230 的 CI 比對 cdnjs 的檔案與 SRI），部署後的網站沒有實際產生過 PDF。

- [x] **BUG-116** 離線且 token 過期時登出，Supabase 的 session 留在裝置上（INFRA-110 獨立 review 發現，原本就有）
  - 現象：`supabase.auth.signOut()` 在 token 過期又離線時約 25 秒後回傳 `AuthRetryableFetchError`，`sb-<project>-auth-token` 沒有被刪除（SDK 讀 session 失敗就提前結束）。app 照樣回到登入畫面，`storage.clearAll()` 只清 `yoyo_*`。之後以遊客繼續時，排行榜（INFRA-110 以這個 key 判斷是否登入）把它當成已登入，連上網後 refresh 成功會以剛登出的帳號查詢；下次啟動也會回到那個帳號。
  - 影響：只在同一台裝置，裝置上本來就有那個帳號的 refresh token，沒有資料外流；但「登出」沒有真正登出。
  - 方向：`signOut` 回傳錯誤時改用 `signOut({ scope: 'local' })` 或自行刪除本機的 session key。屬 auth 流程，實作前需核准。
  - 另：storage 寫入測試失敗時 supabase-js 把 session 只放在記憶體，key 不存在，已登入的使用者在排行榜會看到登入提示（少見，偏向隱藏資料）。
  - In progress（2026-11-04）：使用者核准（見 Next 的 2026-11-04 核准）。supabase-js 2.112.4 的原始碼：讀 session 失敗時 `signOut()` 不論 `scope` 都在刪除前就結束，所以 `scope: 'local'` 本身不夠，要先刪掉本機的 session key。
  - 完成（2026-11-04，v1.41.10）：`pwa/js/auth.js` 的 `signOut()`。
    - 連線時照舊呼叫 SDK 的 `signOut()`（同時在 server 撤銷 session）；回傳錯誤或 throw 時，從 SDK 自己的 storage（`supabase.auth.storage`，localStorage 不能用時是記憶體）刪除 `supabase.auth.storageKey`，再呼叫 `signOut({ scope: 'local' })`：沒有儲存的 session 時 SDK 不發 request，執行自己的清理（`-user` 與 PKCE 的 key、快取的 refresh 失敗、遞增 `_sessionRemovalEpoch` 讓同時進行中的 refresh 不會把 session 寫回）並發出 `SIGNED_OUT`。
    - `navigator.onLine === false`（`platform/network.js` 的 `isOnline()`）時不呼叫會等網路的那一次，直接走上面的本機清理：key 立即刪除；開著 app 時 token 才過期的情況，立即回到登入畫面（以前約 25 秒）。2.112.4 預設不使用 lock，進行中的 refresh 不會擋住它。
    - 例外：每個 SDK 呼叫都先等 `initializePromise`。離線打開 app、token 已過期時，client 啟動時的 refresh 也要重試約 25 秒，這段期間登出要等它結束才回到登入畫面（key 已先刪除，進行中的 refresh 不會寫回）。要不等它，得在 SDK 還沒發出 `SIGNED_OUT` 前就顯示登入畫面，之後再到的 `SIGNED_OUT` 會讓 `handleSignOut()` 清掉期間建立的遊客資料，所以不做。
    - 離線登出只結束這台裝置的 session（server 上的 refresh token 沒有撤銷，裝置上已刪除）；連線時照舊以 `scope: global` 結束所有裝置的 session。
    - `onLine` 為 true 但連不到伺服器時，仍要等 SDK 的 refresh 重試（約 25 秒）才登出；之後一樣刪除本機的 session。
    - 已知的窄窗（獨立 review）：離線登出時若有進行中的 refresh（啟動的遠端載入、自動 refresh），它會在登入畫面出現後繼續重試最多約 25 秒；期間恢復連線而 server **拒絕**這個 refresh token（400／500）時，SDK 會發出 `SIGNED_OUT`，若使用者已以遊客完成設定，`handleSignOut()` 會清掉這個新的遊客資料。需要同時發生數個條件（token 沒被撤銷，server 通常會接受，接受時 commit guard 丟棄新 token、不發事件），不另外處理。
    - 測試：`tests/unit/bug116SignOut.test.js`（真的 vendored client＋mock fetch：離線、連線但連不到伺服器〔fake timers 走完 SDK 的重試〕、連線成功、SDK throw、離線打開 app 後立即登出〔key 立即刪除，登出等啟動的 refresh 結束〕）；`tests/e2e/bug116-signout.test.js`（Chromium、真的 client；資料庫回 PostgREST 不重試的 500、其他 Supabase 請求擋下，等啟動的遠端載入失敗後 token 才過期、`context.setOffline(true)`：3 秒內回到登入畫面、key 被刪除、沒有任何 request）。兩者在修正前的 `auth.js` 上都會失敗。教訓：e2e 在遠端載入還在重試時讓 token 過期，重試會自己發出 refresh，2 個 worker 時約一半失敗；要先等遠端載入結束。
    - 未變更：上面「另」的情況（storage 寫入測試失敗時 session 只在記憶體）排行榜仍以 localStorage 的 key 判斷，已登入者會看到登入提示；登出本身已涵蓋記憶體的 storage。

- [x] **INFRA-110** `leaderboard_view` 的權限（AUDIT-001 發現）
  - 問題：Postgres 的 view 預設以擁有者的權限執行，不受 `profiles`／`sessions` 的 RLS 限制（`005_leaderboard.sql` 的註解「Views inherit table RLS by default」不正確）。view 只靠 `WHERE p.is_public = true` 限制列；migration 只 `GRANT SELECT ... TO authenticated`，但 Supabase 的預設權限（`ALTER DEFAULT PRIVILEGES ... TO anon, authenticated`）可能也讓 `anon` 讀得到，屆時未登入者可讀所有公開使用者的 `user_id`、名稱、XP、連勝、`created_at`、`avatar_url`。
  - 需要擁有者確認（agent 沒有連線正式資料庫）：在 Supabase SQL editor 執行 `select grantee, privilege_type from information_schema.role_table_grants where table_name = 'leaderboard_view';`，看 `anon` 是否有 `SELECT`。
  - 方向（改 schema，需核准）：`REVOKE ALL ON leaderboard_view FROM anon, public`；考慮 `security_invoker = true`（需要另一條讓 authenticated 讀公開 profile 的 policy）或改為 `SECURITY DEFINER` RPC；是否還要回傳 `user_id`（目前只用來標示「你」，可改為回傳 `is_me`）。相關：PRO-014E。
  - **2026-11-02 使用者核准**（AUDIT-001 後的 AskUserQuestion，INFRA-110～113 全部核准，各自一個 PR）。
  - 順序：最後做；需要擁有者先在 Supabase 執行上面的查詢並提供結果（2026-11-03 使用者：之後提供）。
  - **2026-11-03 擁有者提供查詢結果**：`anon` 與 `authenticated` 都有 SELECT、INSERT、UPDATE、DELETE、TRUNCATE、REFERENCES、TRIGGER（Supabase 的預設權限），另有 `service_role`、`postgres`。確認未登入者只要有 anon key（公開在 `config.js`）就能以 `GET /rest/v1/leaderboard_view` 讀取。view 有 JOIN 與子查詢，不能被寫入，所以 INSERT 等實際上無效。
  - In progress（2026-11-03）：INFRA-113（#227）合併後開始（Backlog → In Progress）。
  - 完成（2026-11-03，repo 部分，v1.41.9；production 套用另立 INFRA-110A）：
    - `pwa/db/015_leaderboard_view_grants.sql`：`REVOKE ALL ON TABLE public.leaderboard_view FROM PUBLIC, anon, authenticated;` 後 `GRANT SELECT ... TO authenticated;`。只改權限，view 的定義與欄位不變；`service_role`、`postgres` 不變；可重複執行。
    - client（`pages/leaderboard.js`）：Supabase client 沒有儲存的 session（遊客）時顯示「登入帳號後才能看排行榜」，不查詢、也不顯示舊的快取。直接讀 client 的預設 key（`sb-<project>-auth-token`，測試檢查與 vendored client 一致），不用 `getSession()`：token 過期又離線時 `getSession()` 會先嘗試 refresh（約 25 秒）並回報沒有 session，已登入的帳號會被當成遊客（獨立 review 的 P2）。已登入時與以前相同（新的快取立即顯示）。以前遊客以 anon key 讀得到排行榜，015 之後會被拒絕。
    - 測試：`tests/database/infra110.test.sql`（ASSERT：authenticated 只有 SELECT、anon 與 PUBLIC 沒有任何權限；以 anon 讀取被拒、以 authenticated 讀取成功；view 的欄位與 010 相同）。在本機 PostgreSQL 16 以 Supabase 的預設權限重現擁有者查到的 grant（anon 讀得到公開的那一列），套用 015 前測試失敗、套用後通過，anon 讀取為 permission denied，authenticated 仍只讀到公開的使用者。Unit：`leaderboardViewGrantsSql.test.js`（migration 內容）、`leaderboard.test.js`（遊客、token 過期又離線的已登入帳號仍顯示快取、讀不到 storage 時照舊查詢、key 與 app 的 Supabase client 一致）。
    - 不在此變更：`user_id` 是否仍回傳（頭像路徑本身以 user_id 開頭）、`security_invoker`／RPC，見 PRO-014E。**PRO-014E 若以 DROP VIEW 重建 view，Supabase 的預設權限會再給 anon，要再執行 015**（015 開頭有註記）。
    - 獨立 review：在模擬 Supabase 角色（`supabase_admin`、`authenticator`、NOINHERIT 的 anon／authenticated、`postgres` 的預設權限）的 PostgreSQL 16 上跑 001–014，重現擁有者查到的權限；015 後 anon 被拒、authenticated 只讀到公開的使用者，乾跑步驟照字面在 SQL Editor 的方式可用。P2（離線過期 token 被當成遊客）已修正；P3 已處理（文件與註解、view 擁有者的檢查、部署順序的說明）。

- [x] **INFRA-113** 部署內容與 CSP（AUDIT-001 發現）
  - `deploy.yml` 上傳整個 `pwa/`，GitHub Pages 也公開 `pwa/db/*.sql`（migration）與 `pwa/server.cjs`。repo 本身是公開的，影響小；可改為上傳前排除。
  - `index.html` 沒有 Content-Security-Policy。可加 `<meta http-equiv="Content-Security-Policy">`，限制 script 只來自自己與 cdnjs、連線只到 Supabase，作為 XSS 的第二層防護。要先列出 app 用到的所有來源（Supabase、cdnjs、Pixi、data:/blob: 圖片），並以 e2e 確認。
  - 改部署設定，需核准。
  - **2026-11-02 使用者核准**（AUDIT-001 後的 AskUserQuestion，INFRA-110～113 全部核准，各自一個 PR）。
  - **2026-11-03 使用者決定**（AskUserQuestion）：嚴格的 CSP，先重構：把 `index.html` 的 22 個 `onclick`、JS 模板中的 10 個 inline handler 與 inline `<script>` 改為 `addEventListener`，CSP 的 `script-src` 只允許自己與 cdnjs，注入的 inline 程式碼不會執行。部署範圍（排除 `pwa/db`、`server.cjs`）與 `deploy.yml` 改用 Node 24 的 action 照原計畫。
  - In progress（2026-11-03）：INFRA-112（#225）合併後開始（Backlog → In Progress）。
  - 完成（2026-11-03，v1.41.8）：變更說明 [`docs/infra-113-csp.md`](docs/infra-113-csp.md)。
    - 頁面不再有 inline 程式碼：`index.html` 的 20 個 `onclick` 與 JS 模板的 8 個改為 `data-action`（新模組 `pwa/js/domActions.js`，只執行清單中的動作、只執行最內層的）；保護卡確認框的「取消」改為 `.onclick =`、重設密碼的顯示密碼改為 `addEventListener`；inline `<script>` 搬到 `pwa/js/swUpdate.js`（第一個 module script）。兩個新模組加入 SHELL；`app.js` 也 import `domActions.js`。
    - CSP（`<meta http-equiv>`）：`default-src 'self'`；`script-src 'self' 'unsafe-eval'` 加上 jsPDF 與 html2canvas 兩個檔案的完整網址（不是整個 cdnjs）；`style-src 'self' 'unsafe-inline'`；`img-src`／`connect-src` 只多 Supabase 主機（與 `config.js` 一致，測試檢查）；`worker-src`／`child-src 'self' blob:`（`child-src` 給 Safari 15.4）；`object-src 'none'`；`base-uri 'none'`；`form-action 'self'`。
    - `'unsafe-eval'`：Pixi 8 需要，去掉時 Orbit Window 退回 poster（已實測）。改用 Pixi 的外掛要超出 JS 預算，記為 INFRA-114。
    - `deploy.yml`：上傳前排除 `pwa/db/` 與 `pwa/server.cjs`（802 個檔案中上傳 787 個）；action 換成以 Node 24 執行的版本（`checkout@v5`、`configure-pages@v6`、`upload-pages-artifact@v5`、`deploy-pages@v5`）。部署只在合併後執行，合併後要確認 deploy 成功。
    - AGENTS.md §6：不可再加入 inline 程式碼，按鈕用 `data-action`；新的外部來源要一起改 CSP。
    - 獨立 review：沒有 P1／P2。P3 已處理：`app.js` 也 import `domActions.js`、`swUpdate.js` 提前、`child-src`、`router.js` 只查自己的 route（`navigate('__proto__')` 以前會丟錯誤）、測試更嚴格、`deploy.yml` 的複製方式、文件更正。仍在 v1.41.0 以前的 service worker 的使用者第一次開啟可能新 HTML 配舊 JS（部分舊模板按鈕無效），重新整理後正常，寫在變更說明 §3。
    - 測試：unit `csp.test.js`（10 項）；e2e `infra113-csp.test.js`（各畫面與 Pixi 場景沒有任何 CSP 違規；注入的 `onerror`／`onclick` 與清單外的 `data-action` 不執行，沒有 CSP 時失敗）。成長報告 PDF 以與 cdnjs 相同的檔案在 CSP 下一次性確認成功（SRI 通過、沒有違規）。

- [x] **INFRA-112** CI 加固與 Node 版本（AUDIT-001 發現）
  - `ci.yml` 沒有 `permissions:`，`GITHUB_TOKEN` 用 repo 預設權限；改為 `permissions: contents: read`（`deploy.yml` 已有）。
  - Node 20 → 22：vitest 1.6 有 critical 的 advisory（vitest、tinypool、vite、esbuild，只在開發與 CI，不會部署），修正版 vitest 5 需要 Node ≥ 22.12。升級 vitest 是 major，`environmentMatchGlobs` 等設定要改。GitHub Actions 也已警告 Node 20 的 action 將停用。
  - eslint 相關的 moderate advisory（minimatch、`@eslint/*`）一併看是否需要升級 eslint。
  - 改 CI 設定，需核准。
  - **2026-11-02 使用者核准**（AUDIT-001 後的 AskUserQuestion，INFRA-110～113 全部核准，各自一個 PR）。
  - In progress（2026-11-02）：INFRA-111（#223）合併後開始（Backlog → In Progress）。
  - 完成（2026-11-02；CI、測試與 devDependencies，不 bump）：
    - `ci.yml`：`permissions: contents: read`（artifact 用 runner 自己的 token）；Node 20 → 22；`actions/checkout@v5`、`actions/setup-node@v5`、`actions/upload-artifact@v6`（都以 Node 24 執行，消除 GitHub Actions 的 Node 20 停用警告；對 GitHub-hosted runner 沒有其他破壞性變更）。`deploy.yml` 的 action 留給 INFRA-113 一起改。
    - vitest 1.6 → 5.0.5、`@vitest/coverage-v8` 1.6 → 5.0.5：critical 的 advisory（vitest、tinypool、vite、esbuild）全部消失。`package.json` 加上 `engines.node`：`^22.13.0 || ^24.0.0 || >=26.0.0`（vitest 5 與 jsdom 29 兩者的需求：22.13 以上的 22.x、24.x，或 26 以上，不含 23、25）。
      - vitest 4 起移除 `environmentMatchGlobs`（vitest 3 已標為 deprecated）：原本列出的 18 個測試檔中 17 個在第一行加上 `// @vitest-environment jsdom`（`proofCapture.test.js` 原本就有），設定檔不再列。
      - vitest 4 起，arrow function 實作的 `vi.fn()` 不能以 `new` 呼叫：`ambientNoise.test.js` 的兩個 `AudioContext` mock 改為一般 function（獨立 review 發現第二個「建立失敗」的測試原本只因 V8 的 TypeError 訊息含有 arrow 的原始碼才通過）。
      - Unit 1493 全部通過，89 個檔案每個的測試數都與升級前相同（獨立 review 以 JSON reporter 逐檔比對）；e2e 80 通過；`npm ci` 從新的 lockfile 安裝成功。coverage 的數字改變（coverage-v8 4 起的量測方式不同，例如全部 Statements 96.7% → 91.9%，`utils.js` 82.4% → 65.9%），範圍與設定不變，也沒有門檻。
      - vitest 5 的預設 `clearMocks: true`：`appBootSequence.test.js` 一個 `toHaveBeenCalledWith` 以前會被前面測試留下的呼叫滿足，現在是真的檢查（獨立 review 發現，仍通過）。
    - eslint 相關的 moderate advisory（minimatch < 11.0.1，eslint 9 直接依賴，也經 `@eslint/config-array`、`@eslint/eslintrc`）**沒有修正**：最新的 eslint 10 仍用 minimatch 10，沒有可用的修正版；改用 eslint 10 還會帶來新的規則（`no-useless-assignment`、`preserve-caught-error`）要改 app 程式。只在開發與 CI 執行，glob 都是 repo 自己的設定，不受外部輸入影響。等 eslint 改用 minimatch ≥ 11.0.1 後再升級。
    - 文件：README 本地開發（Node 版本、測試指令、jsdom 的寫法）、`docs/test-plan.md` 的 `environmentMatchGlobs` 說明。

- [x] **INFRA-111** service worker 的圖片分支：下載時不用 HTTP cache 的舊檔（AUDIT-001 發現）
  - 問題：圖片走 cache-first，快取沒有時直接 `fetch(e.request)`。按需下載的素材（房間風格、裝飾、角色）若瀏覽器的 HTTP cache 還有上一版的同名檔（GitHub Pages `max-age=600`），會把舊圖存進這一版的快取，直到下一次 bump。JS／CSS 已改為 `cache: 'no-cache'`（INFRA-105／107）。
  - 方向：圖片快取沒有時也以 `cache: 'no-cache'` 取得（代價：每張圖第一次多一次 revalidation，304 時很小）。屬 service worker 的快取行為（部署行為），實作前附變更說明。
  - **2026-11-02 使用者核准**（AUDIT-001 後的 AskUserQuestion，INFRA-110～113 全部核准，各自一個 PR）。
  - In progress（2026-11-02）：AUDIT-001（#214）合併後開始（Backlog → In Progress）。
  - 完成（2026-11-02，v1.41.7）：變更說明 [`docs/infra-111-image-revalidate.md`](docs/infra-111-image-revalidate.md)。
    - `pwa/sw.js` 的圖片分支：快取中沒有時以 `fetch(e.request, { cache: 'no-cache' })` 取得（條件請求；GitHub Pages 的 ETag 每次部署都變，所以改版後通常重新下載一次），與 JS／CSS 相同；快取中有的照舊直接回傳。代價（變更說明 §3）：改版後 10 分鐘內、這一版還沒存過的圖，離線時改為顯示預設圖；poster 與 Pixi 同時要同一張圖時多一個請求。
    - 獨立 review：沒有 P1／P2；`<img>`、CSS 背景、`<img crossorigin>`、Pixi（blob worker 也受 service worker 控制）、`fetch()` 實測都正確，舊的 `sw.js` 上都拿到舊圖。P3（離線行為有改變、304 的說法、同時請求多一次）都寫進變更說明。
    - Unit：`serviceWorkerImageCache.test.js` 檢查 `{ cache: 'no-cache' }`。e2e：`infra111-sw-image.test.js`（這一版看過的圖在伺服器上換掉並部署下一版後，新的 service worker 存的是伺服器上的新圖；之後從快取回傳）。修改前兩項都失敗；e2e 連跑 3 次通過。

- [x] **PRO-014P** `server` source 下，換日處理只依權威的 entitlement 結果執行
  - 問題（PR #160 Codex review 指出，2026-10-18 對照 `dayCycle.js` 確認）：
    - 缺天時的連勝歸零本身與 Pro 無關。
    - 依賴 `isProUser()` 的是三件事：每月補滿保護卡、歸零後的保護卡 offer、SUB-16 解鎖（非 Pro 且連勝 ≥45 時發放並消耗一次性的 `streakUnlockUsed`）。
    - cached-user 啟動先跑 `bootWithLocalState()`，`db.refreshProEntitlement()` 在背景同步後才跑；`loadAndStart()` 在 `loadFromRemote()` 失敗時也會跳過 refresh 直接開機。
    - 結果：projection 過期的付費使用者會被當成非 Pro。他們拿不到保護卡、拿不到 offer，還可能把 `streakUnlockUsed` 用掉。同時 `lastStreakDate` 已推進，之後無法補救。
  - 影響：`legacy` source（目前 production）下不會發生；只影響已 opt-in `server` 的裝置。cutover 後會直接傷害付費使用者。
  - 現況（對照 `storage.refreshProEntitlement()` 與 `applyProStatusResponse()`）：所有非 Pro 的情況都回 `false`，目前的呼叫端也都忽略回傳值。各情況的 snapshot 處理：
    - **網路例外**（`supabase.rpc()` throw）：保留舊 snapshot
      - 2026-11-01 更正：repo 內的 Supabase client 遇到網路失敗或逾時不會 throw，而是回傳 `{ error, status: 0 }`，走下一條的「RPC 回傳 `error`」而**清除** snapshot（實測見提案 §3）。這條實際上只在 client 本身出錯時發生。
    - **RPC 回傳 `error`、資料格式不符、沒有 session 或 owner 不符**：清除 snapshot
    - **snapshot 寫入失敗**：`writeProEntitlementSnapshot()` 設定 lost-write latch 並立即 `removeItem()`，所以通常會**刪除**舊 snapshot；只有刪除也失敗時，舊 snapshot 才留在磁碟上（由 `SNAPSHOT_TTL_MS` 兜底）
    - **`FLAG_DEV_BACKUP` 存在**：直接略過，不呼叫 RPC
    - **明確非 Pro**：寫入非 Pro 的 snapshot
  - 方向（2026-11-01 使用者核准提案 [`docs/pro-014p-day-rollover-entitlement.md`](docs/pro-014p-day-rollover-entitlement.md) 方案 D；原本的方案 T 與改寫的逐條對照見提案 §7.1）：
    - `getProStatusFromSnapshot()` 由 snapshot 判斷 `pro`／`not-pro`／`unknown`；`isProFromSnapshot()` 改為它 `=== 'pro'`。`refreshProEntitlement()` 的回傳值不變。
    - `unknown`：沒有 owner、寫入 latch、snapshot 不存在或無法解析、owner 不符、超過 `SNAPSHOT_TTL_MS`、時鐘倒退、`isActive` 但取得後才到期。訪客（本機 `uid()`、沒有 snapshot）是 `unknown`，不新增訪客標記。`legacy` source 永遠已知。
    - 連勝計算與推進 `lastStreakDate` 一律照常。只有補卡、offer、SUB-16 依狀態：補卡與 offer 在 `unknown` 時寫入 owner-scoped 的待補做紀錄，取得權威結果後補做一次；SUB-16 只在 `not-pro` 時執行，`unknown` 略過、不消耗 `streakUnlockUsed`（`PRO-014L` 之後整段移出換日）。
    - 暫時性失敗（`status: 0`、408、429、5xx、PostgREST JWT 錯誤）不刪 snapshot。
  - 完成條件（提案 §7.2）：
    - `unknown` 的每種來源：連勝照常計算與歸零、`lastStreakDate` 照常推進；不補保護卡、不提供 offer，改寫入待補做紀錄，之後第一次取得權威結果時補做，最多一次；不做 SUB-16、不消耗 `streakUnlockUsed`
    - TTL 內的 snapshot 在離線時照常判定
    - 跨日：第一天 `unknown`、隔天才得到權威結果時，第一天的 Sessions 仍被評估（有效則延續連勝），第一天的待補做也被補上
    - `pro` 時補卡並提供保護 offer；`not-pro` 時照常重設，SUB-16 條件照舊
    - 每個情況各有測試；`refreshProEntitlement()` 的回傳值不變，三個呼叫端在 refresh 之後多呼叫一次補做，除此之外行為不變
    - 暫時性失敗與 throw 相同，保留 snapshot；權威的錯誤維持清除
    - `legacy` source 下永遠不寫待補做紀錄，換日行為與現在相同；以重構前寫好的特性測試證明
    - `unknown` 時按「使用保護卡」顯示「目前無法確認 Pro 狀態，連線後再試一次」
    - 併入 `BUG-115` 的完成條件（見下）
  - **擋 `PRO-014H`**
  - 依賴：`PRO-014O`；與 `PRO-014L`（草稿 PR #154）改的是同一段 SUB-16 路徑，需協調先後
  - In progress（2026-11-01）：使用者決定 PRO-014P 先於 PRO-014L（草稿 PR #154）。第一步是提案（只寫文件、不改程式碼）；屬 entitlement 啟動流程，核准前不實作。從 Backlog 移入 Next，再移入 In Progress。
  - 提案（2026-11-01，#220）：[`docs/pro-014p-day-rollover-entitlement.md`](docs/pro-014p-day-rollover-entitlement.md)。**使用者 2026-11-01 回覆「可以全部照建議」核准 §10**：方案 D、改寫方向與完成條件、暫時性失敗不刪 snapshot 併入、`BUG-115` 併入、提示文字照建議。實作一個 PR。
    - 實測：回訪使用者走 cached-user 路徑，漏一天時 snapshot 幾乎一定過期，付費使用者的保護卡 offer 永久遺失（不是邊界情況）。另外發現既有缺陷：Supabase client 的網路失敗回傳 `{ error, status: 0 }` 而不是 throw，`refreshProEntitlement()` 因此刪除 snapshot。
  - 完成（2026-11-01，#221，v1.41.5）：
    - 新模組 `pwa/js/proRollover.js`（INFRA-105：新的 export 都放在新模組，並加入 SHELL）：`getProStatusFromSnapshot()`、`getProRolloverStatus()`、待補做紀錄 `orbit_pro_rollover_pending`、`resolvePendingProRollover()`、owner-scoped 的 offer 讀寫。
    - `dayCycle.js` 的換日：狀態只算一次；`unknown` 時記錄待補做，否則由 `applyProOnlyRolloverEffects()` 補卡與給 offer；SUB-16 只在 `not-pro`。開頭先補做之前延後的部分。
    - `app.js`：`loadAndStart()`（`startTrial()` 之後、`hideLoading()` 之前）、cached-user 背景同步、`_syncAfterReconnect()` 在 refresh 之後補做。
    - `storage.refreshProEntitlement()`：`status: 0`、408、429、5xx、`PGRST301`／`PGRST303` 保留 snapshot。
    - 與提案的差異：提案寫「`isProFromSnapshot()` 改為 `getProStatusFromSnapshot() === 'pro'`」；為了不在既有 SHELL 模組新增 export，改為新函式的 `pro` 直接沿用 `isProFromSnapshot()`，保證相同且有測試逐案比對。
    - 驗證：先在未修改的程式碼上寫好 9 個 `legacy` 特性測試，重構後不改仍通過；`pro014pRollover.test.js` 共 50 個測試；`appBootSequence.test.js` 4 個呼叫點測試（移除呼叫即失敗）；lint、`npm test`（86 files／1481 tests）、e2e 79/79、`ps242:manifest`／`ps243:assets --check` 通過。

- [x] **BUG-115** 保護卡 offer（`orbit_shield_pending`）沒有 owner，登出也不刪除
  - 發現：寫 PRO-014P 提案時（2026-11-01），對照 `dayCycle.js`、`pages/home.js`、`pages/profile.js` 與 `storage.clearAll()`。
  - 問題：offer 只存 `{ prevStreak }`，`clearAll()` 不刪除。同一台裝置上 A 帳號留下的 offer 會出現在 B 帳號的首頁；B 若是 Pro（新帳號都有試用，`legacy` 下試用就是 Pro）按下使用，B 的連勝就變成 A 的 `prevStreak`。連勝會影響 SUB-16 的 45 天解鎖。production（`legacy`）現在就會發生，需要共用裝置。
  - 方向：
    - offer 加上 `ownerId`；首頁、個人頁與 `useStreakShield()` 在 owner 不符時忽略（不刪除，A 回來時仍可使用）。
    - 升級前留下、沒有 `ownerId` 的 offer 無法分辨屬於誰：登入中照常使用，登出時（`clearAll()`）刪除。這樣可以擋住「A 登出、B 登入」這條主要路徑。
    - offer 仍只有一格，B 寫入自己的 offer 會覆蓋 A 的。
  - 完成條件（各有測試）：
    - 升級後寫入的 A 的 offer 不出現在 B，B 也無法使用；
    - A 重新登入後仍看得到自己的 offer（期間 B 沒有寫入自己的 offer 時）；
    - 升級前留下的 offer 在登入中照常使用，登出後被刪除。
  - 使用者 2026-11-01 核准併入 PRO-014P 的實作 PR（提案 §10 第 4 點）。從 Backlog 移入 In Progress。
  - 完成（2026-11-01，併入 PRO-014P 的 #221，v1.41.5）：offer 寫入 `{ ownerId, prevStreak }`；`readShieldOffer()` 只回傳自己的或沒有 owner 的；首頁、個人頁與 `useStreakShield()` 都經由它；`storage.clearAll()` 刪除沒有 owner 或無法解析的 offer。**production（`legacy`）也適用。**

- [x] **PRO-014RA** 在 production 套用 014（`my_pro_status()` 的試用日期回報條件）
  - 目標：讓 production 的 `my_pro_status()` 在付費已涵蓋整段試用時不回報 `trial_ends_at`，`server` source 下終身付費不再被誤判為非 Pro。
  - 步驟（與 BUG-109A 相同，見 [`docs/pro-014r-my-pro-status-trial-cap.md`](docs/pro-014r-my-pro-status-trial-cap.md) §7）：以 `pg_get_functiondef` 比對 production 與 011 並保存回滾來源；在同一個 transaction 內套用 014、跑 `tests/database/pro014r.test.sql`、`ROLLBACK`（乾跑）；正式套用；檢查權限（anon 不可執行）、`SECURITY DEFINER`、`search_path`、owner；以本機覆寫改用 `server` source，確認 `+orbit-lifetime` 顯示終身付費 Pro、其餘 4 個測試帳號沒有回歸。
  - **需專案擁有者執行**：production 資料庫操作，Claude 不具權限。`legacy` source 下一般使用者不呼叫這個 RPC，套用時機不受 `PRO-014H` 限制。
  - 依賴：`PRO-014R`
  - 擋：`PRO-014H`
  - In progress（2026-11-01）：專案擁有者依提案 §7 在 production 套用。
  - 完成（2026-11-01，專案擁有者於 production 套用；紀錄 #219）：
    - 比對：production 的函式與 011 相同（只差 Postgres 輸出格式），owner `postgres`；輸出保存為回滾來源。
    - 乾跑：`begin;`＋014＋`pro014r.test.sql`＋`rollback;` 為 Success。
    - 套用後檢查：新規則生效、anon 不可執行、authenticated 可執行、`SECURITY DEFINER`、`search_path=""`、owner `postgres`。
    - 驗證：重設 5 個測試帳號後，以各帳號身份呼叫 `my_pro_status()` 並以 client 規則判讀：free 非 Pro、trial 試用、paid 付費、**lifetime 終身**、expired 非 Pro。

- [x] **PRO-014R** `server` source 下，終身付費但試用已過期的帳號被判定為非 Pro
  - 問題（2026-10-31，PR #216 的獨立 review 以 `+orbit-lifetime` 測試帳號發現）：`my_pro_status()` 對終身帳號回傳 `is_active = true`、`expires_at = NULL`，以及只要曾開始試用就有的 `trial_ends_at`（已過去）。client 的 `entitlementExpiryMs()`（`pwa/js/platform/proEntitlement.js`）取兩者中較晚的日期當上限，只剩過期的試用日，`isProFromSnapshot()` 因此回傳 false。
  - 影響：切到 `server` source 後，所有「先試用、後買終身方案」的使用者都會失去 Pro。目前 production 是 `legacy`，尚未受影響。
  - 方向：`PRO-014N`（RPC 回傳 `is_pro`）可從根本消除歧義；或 RPC 對付費帳號不回傳 `trial_ends_at`；或 client 忽略在取得 snapshot 時就已結束的試用。RPC 變更屬 AGENTS.md §3 高風險，需先核准。
  - 驗證：`docs/pro-test-accounts.md` 的 `+orbit-lifetime` 在 `server` source 下應顯示為付費 Pro。
  - 擋：`PRO-014H`
  - In progress（2026-10-31）：使用者要求把 PRO-014R 與 PRO-014N 合併成一份提案（只寫文件、不改程式碼、不動 production）。從 Backlog 移入 Next，再移入 In Progress；核准前不實作。
  - 提案：[`docs/pro-014r-my-pro-status-trial-cap.md`](docs/pro-014r-my-pro-status-trial-cap.md)（#217）。**2026-11-01 使用者核准方案 A**，開始實作。建議方案 A：`my_pro_status()` 在付費已涵蓋整段試用時不回報 `trial_ends_at`（`CREATE OR REPLACE`，回傳欄位不變、client 不需改邏輯）；12 個情境實測全部正確（獨立 review 另驗 19 個邊界情境）；建議以 A 結案 PRO-014N，但這代表重新定義它（推斷保留且精確，原本「不需推斷」改由可選的方案 B 承接），需使用者明確同意。
  - 完成（2026-11-01，repo 部分，#218）：新增 `pwa/db/014_my_pro_status_trial_cap.sql`（`CREATE OR REPLACE` 只改 `trial_ends_at` 的回報條件，重述 `REVOKE`／`GRANT`）；`tests/database/pro014r.test.sql`（純 SQL `ASSERT`，15 個情境＋`start_trial()` 補試用起點，失敗即中止，可與 014 一起乾跑後 rollback）；client 判讀測試 `pro014rClientDecisions.test.js` 與 SQL 契約測試；`proEntitlement.js` 只更新註解。已在 PostgreSQL 16 驗證：只套 011 時測試在第 4 個情境失敗；乾跑後函式仍是 011；套用 014 後通過、可重複套用、函式不存在時套用也不會讓 anon 取得執行權。
  - production 套用另立 `PRO-014RA`（專案擁有者執行）。

- [x] **PRO-014N** `my_pro_status()` 回傳 `is_pro`，消除 `expires_at` 的歧義
  - 問題（`PRO-014C` 實作時發現）：RPC 的 `CASE WHEN e.is_pro = true THEN e.pro_expires_at ELSE NULL END` 讓 `expires_at = null` 同時代表「沒有付費」與「終身付費」。client 因此無法在「終身付費」與「試用中」之間可靠區分。
  - 目前的處理：`getPaidProStateFromSnapshot()` 用「還有什麼能解釋這個 active」來推斷 —— 未到期的 `expires_at` ⇒ 付費；沒有 `expires_at` 且沒有生效中的試用 ⇒ 終身付費；沒有 `expires_at` 但試用生效中 ⇒ 算試用。最後一條是保守讀法：在試用期間購買終身方案的人會被顯示成試用中。
  - ~~範圍：`my_pro_status()` 增加 `is_pro boolean` 回傳欄位、client 改讀該欄位、移除推斷邏輯與其測試~~（2026-11-01 重新定義，見下方結案說明；原範圍移到 `PRO-014S`）
  - ~~完成條件：終身付費與試用可明確區分，不需推斷；試用期間購買終身方案顯示為付費~~（重新定義為：區分正確、推斷精確；「不需推斷」移到 `PRO-014S`）
  - **前置：屬 RPC contract 變更，依 AGENTS.md §3 需先取得核准**（`PRO-014I` 已於 2026-08-30 完成；改與 `PRO-014R` 合併提案）
  - 影響：~~純呈現層的正確性，不影響授權判定~~（2026-10-31 更正）：終身付費且試用已過期時，`isProUser()` 在 `server` source 下會是 **false**，見 `PRO-014R`。
  - 依賴：`PRO-014C`
  - In progress（2026-10-31）：與 PRO-014R 合併提案（改的是同一個 RPC），見 PRO-014R。核准前不實作。
  - 結案（2026-11-01，使用者核准，#218）：以 PRO-014R 的方案 A 結案並重新定義。014 之後 `trial_ends_at` 只在試用還能延長存取時回報，終身付費（含試用期間購買）與試用可正確區分，`getPaidProStateFromSnapshot()` 的推斷變得精確；原本「不需推斷、明確回傳 `is_pro`」改列可選的 `PRO-014S`。

- [x] **PRO-014Q** 開發者面板的 backup 不應擋住其他帳號或非 Pro 模擬的 entitlement refresh
  - 問題（PR #158 Codex review 指出，2026-10-18 確認）：`storage.refreshProEntitlement()` 只要 `FLAG_DEV_BACKUP` 存在就直接 return。這個 backup 也由等級模擬器建立，且 `storage.clearAll()` 登出時不會清除。開發者登出後換另一個帳號，該帳號的 refresh 會一直被跳過，在 `server` source 下 fail closed，直到手動重設。
  - 影響：只影響使用過開發者面板的裝置。
  - 同一個旗標也讓 `upsertProfile()` 對新帳號直接 return；`settings.js` 的 `_devReset()` 會把 backup 裡**前一個帳號**的 user 還原回去。
  - 方向：改用 owner-scoped、專屬 Pro 模擬的標記；或在 owner 改變時清除或驗證 backup。屬 entitlement 路徑，實作前附變更說明。
  - 依賴：`PRO-014M`
  - In progress（2026-10-18）：變更說明 [`docs/pro-014q-dev-backup-owner-scope.md`](docs/pro-014q-dev-backup-owner-scope.md) 已完成（經四輪獨立 review 後重寫），**等待使用者核准**。核准前不改程式碼。
    - review 發現 main 上已存在的兩個問題（只影響開發者模式的裝置）：模擬的 `totalXP`（`legacy` 下還有 `isPro`）可能被推到真實帳號；模擬中的帳號登出後在同一台裝置上無法再登入。
    - 結論：逐條修補 backup（Q2–Q4）與讀取時 overlay（Q5）都被找到新的外流路徑。overlay 會改變 `isProUser()`，而 `dayCycle.js` 依它寫入真實資料。
    - 建議：S0（「還原」改為完整清理：刪除 backup、所有 pending profile、本機 user、projection，以及這台裝置所有帳號的 V2 state〔保留 legacy-claim key〕後重新載入）＋ Q6（移除開發者面板的等級與 Pro 模擬，改用 preview 專案的測試帳號；舊 backup 照舊 fail closed，並提供同一套一次性清理）。
    - S0／Q6 清理的代價（只在開發者裝置、按下前有確認對話框）：模擬期間記錄真實 Session 所得的 XP 與連勝變動會被捨棄（Session 本身保留），因此重新遷移的個人空間開場 Gold 可能偏低；本機擺放微調與未播放的 reveal 會遺失。詳見變更說明 §4 S0。
    - 待使用者決定：S0、Q6（或 Q5 改良）、測試帳號由誰建立、高風險項目的變更說明是否也要先問再排程；並自行檢查自己帳號的 `profiles` 是否被模擬值覆寫。
  - **2026-10-18 使用者核准**：S0＋Q6。先做 S0（patch），再做 Q6（移除開發者面板的等級與 Pro 模擬；舊 backup fail closed 與一次性清理；`docs/` 寫測試帳號說明）。preview 專案的測試帳號需由專案擁有者建立，或授權給 agent。另提醒擁有者自行檢查自己帳號的 `profiles`。
  - S0 完成（2026-10-19，[#178](https://github.com/yoyoCadence/Orbit/pull/178)，v1.31.2）。獨立 review 找到 P1（多視窗外流，main 上原本就有）與 P2（遊客按「還原」會失去唯一的本機 profile）；**2026-10-19 使用者核准 A1＋B1**，同一個 PR 補上：其他視窗移除 backup 或清空 localStorage 時重新載入（A1）；沒有 session 且 backup 屬於本機 user 時視為遊客，把 backup 寫回本機 user（B1）。複查後再修：讀取 session 出錯時不當成遊客（避免舊備份蓋掉雲端資料）、重新載入前的重複點擊不再作用。仍未涵蓋：在別的帳號模擬後才建立的遊客等已知限制，見變更說明 §4 S0「review 後的補充」，Q6 前要決定。實作內容：「↩ 還原原始資料並重啟」先確認，再刪除備份、所有帳號的 pending profile（含無 owner 的舊 key）、本機 user、projection 與所有帳號的 V2 state（保留 legacy claim 與 legacy state）後重新載入。清理函式為 `storage.discardDevSimulation()` 與 `v2/store.removeAllPersonalSpaceV2States()`，Q6 的「清除殘留」沿用。
  - 剩下 Q6：**需先在 preview Supabase 專案建立測試帳號**（免費、試用中、付費、終身、不同等級），由專案擁有者建立或授權給 agent。
  - Q6（2026-10-31）：
    - 測試帳號：preview 專案並不存在（PRO-014D 用的是本機 Docker，app 連線寫死 production），使用者同意改在 production 建立 5 個專屬帳號（免費、試用中、付費、終身、付費已過期，Lv.1／5／10／20／30），2026-10-31 建立並以 SQL 設定完成，`server_pro_active` 與兩張表一致性皆經驗證。
    - 使用者決定（2026-10-31，AskUserQuestion）：在別的帳號模擬後才建立的遊客，「清除殘留」照舊刪除本機 user，`continueAsGuest` 在有任務、沒有 user 時導向設定頁，不再卡住。
  - 完成（2026-10-31，Q6，#216，v1.41.2）：
    - 移除開發者面板的「模擬等級」與「模擬 Pro」（`_devXpForLevel`、`_devBackupOnce`、`_devApplyLevel`、`_devProSnapshot`、`_devApplyPro`）；程式中已沒有任何地方寫入 `orbit_dev_backup`。面板只剩唯讀的會員狀態與 source、指向測試帳號文件，以及 backup 存在時的「清除殘留的模擬資料」（沿用 S0 清理與 B1）。
    - 舊 backup 照舊 fail closed，直到清除殘留。`continueAsGuest` 在有任務、沒有 user 時進入設定頁。
    - 新增 [`docs/pro-test-accounts.md`](docs/pro-test-accounts.md)：5 個測試帳號的角色、可重複執行的設定 SQL（只依完整 email 比對、剛好 5 個才寫入；已在 PostgreSQL 16 以真實 migration 驗證，含同後綴的外部帳號不受影響）、建立步驟與注意事項；不含 email 與密碼。
    - 獨立 review 的修正：設定 SQL 原本只比對後綴（公開 repo 下任何人註冊同後綴帳號就會被給 Pro）；遊客設定頁原本會沿用載入失敗帳號的 `_currentSession` id（`showSetup(ownerId)` 改為明確傳入）。終身帳號在 `server` source 被誤判為非 Pro 屬既有 bug，另立 `PRO-014R`。
    - 測試：面板沒有模擬、渲染不寫入；殘留時顯示清除，`upsertProfile`／`refreshProEntitlement` 照舊 fail closed，清除後回到非 Pro；S0／B1 的測試改為直接寫入舊版留下的殘留；`proGateCallSites` 的 client Pro 寫入點只剩 SUB-16，且沒有任何地方寫入 `orbit_dev_backup`；遊客有任務沒有 user 時進入設定頁，且不沿用載入失敗帳號的 id。

- [x] **BUG-109A** 在 production 套用 013 signup trigger migration
  - 目標：讓 production 的 `handle_new_user()` 截斷超過 30 字元的名稱來源，長 email local-part 與長 Google 顯示名稱都能註冊。
  - 步驟：依 [`docs/bug-109-signup-name-truncation.md`](docs/bug-109-signup-name-truncation.md) 的 runbook：先以 `pg_get_functiondef` 比對 production 函式與 004、記錄回滾來源，在非 production 環境跑 `tests/database/bug109.test.sql`，再套用並驗證。
  - **需專案擁有者執行**：production 資料庫操作，Claude 不具權限；依 AGENTS.md §3 屬 schema 變更的套用。
  - 依賴：`BUG-109`
  - In progress（2026-10-31）：專案擁有者依 runbook 在 production 套用。
  - 完成（2026-10-31，專案擁有者於 production 套用；紀錄見 PR #215）：
    - 套用前 `pg_get_functiondef` 的輸出與 `004_triggers.sql` 相同（只差空白與 Postgres 輸出時的格式），沒有未入庫的修改；原版定義保存為回滾來源，與 004 的函式定義等價。
    - 以 production 乾跑取代 runbook 第 3 步：在同一個 transaction 內套用 013、跑 `tests/database/bug109.test.sql` 的 6 項檢查，最後 ROLLBACK。乾跑通過（此做法事先在 PostgreSQL 16 驗證過：未套 013 會重現 `profiles_name_check`，乾跑後函式與資料都不變）。
    - 正式套用後重新查詢，函式已含 `left(…, 30)`，驗證成功。

- [x] **AUDIT-001** 整體性的完整檢查
  - 來源：使用者 2026-10-29 要求（「做整體性的完整檢查 token時間不限制」）。
  - 範圍：安全（XSS、外部 script、Supabase RLS 與 grant、service worker、開發用 server）、依賴套件、測試涵蓋、CI、部署內容、文件與實際程式是否一致。低風險的直接修正；需要核准的（schema／migration、CI、部署、auth）記為 Backlog，不在這裡改。
  - In progress（2026-10-29）：INFRA-108（#213）合併後開始。
  - 完成（2026-10-29，v1.41.6）：
    - XSS：`dayCycle.js` 的昨日報告（任務名稱與 emoji）與 `profile.js` 的稱號主題按鈕（自訂主題的 key、圖示、名稱）沒有 escape，改用 `escHtml`。獨立 review 再找到同類的：任務 emoji（首頁、設定的任務列表、回顧的待校準）、任務圖示 `iconImg`、自訂背景圖、頭像（個人頁、頁首）放進 HTML 前沒有 escape。這些在 UI 上是選單或 app 產生的 data URL，但 localStorage 與資料庫裡是任意文字（`profiles_update` 不限制欄位，使用者可把自己的 `avatar_url` 改成 `https://x" onerror="…`），一併改用 `escHtml`。都只影響使用者自己的帳號與裝置；其他使用者的資料（排行榜的名稱、頭像）原本就有 escape。
    - 外部 script：成長報告 PDF 從 cdnjs 載入的 jsPDF 2.5.1 與 html2canvas 1.4.1 加上 SRI（`integrity` sha512＋`crossorigin`；值與 npm 套件 dist 檔的 hash 相同，也與 cdnjs 公布的 SRI 相同）。載入失敗時移除 `<script>` 並忘掉這次載入，再按一次會重新下載（以前留下的 tag 讓第二次直接 resolve，函式庫卻不存在，要重新開啟 app）；同時進行的兩次只載入一次。
    - `pwa/server.cjs`（只在本機）：`path.join` 之後檢查仍在 `pwa/` 底下，`GET /../package.json`（curl `--path-as-is`）以前會回傳 repo 的檔案；補上 `.webp`、`.gif` 的 Content-Type（以前是 `text/plain`）。
    - Supabase：每張表都 `ENABLE ROW LEVEL SECURITY`，四種 policy 都只給 `authenticated`，INSERT 有 `WITH CHECK`、UPDATE 有 `USING`＋`WITH CHECK`；`pro_entitlements` 是 CLAUDE.md 的 server-owned 例外（REVOKE＋只有 SELECT，migration 有註解）；Storage 的 policy 都檢查 `storage.foldername(name)[1]`（排行榜頭像的公開讀取限 `is_public` 的使用者）；沒有 `FOR ALL`；client 只有 publishable key，沒有 `service_role`。發現的問題記為 INFRA-110（需核准）。
    - 依賴：`npm audit fix --package-lock-only`（不需 major 升級的部分）：@humanfs/node、@xmldom/xmldom、brace-expansion、js-yaml、nanoid、postcss、source-map-js、undici。除了 @xmldom/xmldom（`pixi.js` 的依賴）都是 devDependencies 的間接依賴；app 用的是 `pwa/vendor/` 裡打包好的 Pixi（沒有 xmldom，這次沒有改），所以部署的檔案都不變（`npm audit --omit=dev` 為 0）。剩下的：vitest 1.6 → 5（critical，只在開發與 CI）需要 Node ≥ 22，以及 eslint 相關的 moderate（minimatch、`@eslint/*`），記為 INFRA-112。
    - 文件：README（不再寫死版本號、`pwa/db/` 不再列到 009、排行榜「不暴露 `user_id`」不正確、基礎建設加上 E2E 與 INFRA-108）、ROADMAP（「近期（v1.23.x）」、已完成補上 v1.31–v1.41）、AGENTS.md §17 補上 V2 的模組表（原本只有 legacy）、兩份 V2 設計文件的檔案規劃加上「as built」說明。`scripts/bump.mjs` 開頭的說明改正（INFRA-108 review 的 P3）。
    - 測試：`dayCycle.test.js`、`profile.test.js`、`home.test.js`、`settings.test.js`、`review.test.js`、`headerAvatar.test.js`（名稱、emoji、圖示與頭像含 markup 時以文字顯示或留在 `src` 裡）、`exportPdf.test.js`（SRI 屬性、失敗後重試、產生 PDF）、`devServer.test.js`（不回傳 `pwa/` 以外的檔案、圖片類型）。修改前的程式上新的測試都失敗。Unit 1413、e2e 79 全部通過（e2e 會用修改後的 `server.cjs`）。
    - 其他觀察（沒有改）：unit 的 coverage 83.5%，較低的是 `header`、`proofSheet`、`tour`、`export`、`theme`、`authFlow`；延後載入的 JS 預算剩 2,223 B（這次的修改不在預算內）；測試輸出中的錯誤堆疊是刻意測試錯誤路徑的預期輸出。

- [x] **INFRA-108** CI 檢查改了 `pwa/` 的 PR 有沒有 bump
  - 問題（TEST-003 獨立 review 發現，2026-10-28）：INFRA-107 之後新的 `CACHE` 名稱是新的 HTML 與程式到達使用者的唯一方式。改了 `pwa/` 卻沒有 `npm run bump`，或兩個 PR 從同一個版本 bump 後在 CHANGELOG 衝突時併成同一個版本，已安裝的使用者都拿不到。`bumpLib.test.js` 只能檢查版本一致與 CHANGELOG 不重複，看不到「沒有 bump」。
  - 方向：CI 比對 PR 與 base：`pwa/` 有變更時 `sw.js` 的 `CACHE` 必須與 base 不同（純文件、測試的 PR 不受影響）。
  - **改 CI 設定，實作前需使用者核准**（AGENTS.md §3）。
  - **2026-10-29 使用者核准**（「INFRA-108 ok 請做」）。
  - In progress（2026-10-29）：TEST-003（#212）合併後開始（Backlog → In Progress）。
  - 完成（2026-10-29；CI 與工具，不 bump）：
    - `scripts/versionCheckLib.mjs`（規則）＋`scripts/check-version-bump.mjs`（讀 git）：PR 相對 base（`origin/<base>...HEAD`，不偵測 rename、以 `-z` 讀檔名）改到 app 會載入的 `pwa/` 檔案（開發用的 `pwa/server.cjs` 與手動套用的 migration `pwa/db/` 除外）時，`sw.js` 的 `CACHE` 必須與 base 不同、版本必須比 base 新、`CACHE` 必須是 `orbit-v<package.json 版本>`。沒有改到 `pwa/` 的 PR（文件、測試、CI）不受影響。失敗訊息列出改到的檔案與修正方法（`npm run bump`）。
    - `.github/workflows/ci.yml`：`build-check` job 以 `fetch-depth: 0`＋`filter: blob:none` checkout（只下載 tree，避免每次下載約 145 MB 的完整歷史），pull request 時執行檢查（base 分支名稱經由環境變數傳入，不直接嵌在指令裡）。仍是原本的四個 CI 項目。
    - 兩邊都從 git 讀（`HEAD`，不是工作目錄），本機與 CI 結果相同；失敗訊息以 Actions toolkit 的方式跳脫，檔名不能產生另一個 workflow command；版本不是 `x.y.z` 時以 `::error::` 回報。
    - 兩個 PR 從同一個版本 bump：先合併的一個讓 main 前進，另一個的 CI 重新執行時版本不比 main 新而失敗，要再 bump 一次（GitHub 在 base 改變時會重新計算 merge commit；沒有重新執行的舊結果仍可能是綠的，合併前確認 CI 是針對目前的 main）。
    - Unit：`versionCheck.test.js`（不需要 bump 的變更、沒有 bump 時失敗並列出檔案、patch／minor／major、版本倒退、`CACHE` 與 `package.json` 不一致、部署檔案的判斷、版本比較，以及在暫存的 git repo 中照 CI 的方式執行腳本）。
    - 獨立 review（Codex 額度用完）：沒有 P1；P2（rename 移出 `pwa/` 與非 ASCII 檔名會漏掉）以 `--no-renames -z` 修正並補 unit test；P3 都已處理（AGENTS.md 兩處不正確的敘述、訊息加上「先合併最新的 base」、prerelease 版本、測試不受開發者 git 設定影響、從 `HEAD` 讀、`blob:none`、migration 不需 bump）。
    - 第二輪獨立 review：沒有 P1；P2 兩項已修正並補 unit test：
      - 讀不到 base 的檔案時（CI 的 partial clone 下載失敗）原本當成「沒有這個檔案」，以版本 0.0.0 比對而讓沒有 bump 的 PR 通過；改為讀不到就以 `::error::` 失敗。
      - AGENTS.md 寫 bump 失敗時以 `git checkout -- .` 復原，會連同還沒 commit 的修改一起丟掉；改為 `scripts/bump.mjs` 先算出所有檔案的新內容、全部成功才寫入，失敗時什麼都不寫（`bumpLib.test.js` 在暫存目錄執行腳本確認）。
      - P3：`git diff` 加上 `--no-relative`，本機設定 `diff.relative` 並在 `pwa/` 底下執行時也讀到完整路徑。
    - 回測：對最近 40 個合併的 PR 執行（PR 的 commit 對合併前的 main），全部通過：改到 `pwa/` 的都有 bump，文件與 CI 的 PR 都不需要。
    - 文件：AGENTS.md §14（原本寫 `APP_VERSION` 在 `app.js`、只列三個檔案；改為 bump 的所有位置、什麼 PR 要 bump、CI 的檢查）、INFRA-107 變更說明。


- [x] **TEST-003** 檢視最近的 PR（#207–#211），補上遺漏的測試與測試文件
  - 來源：使用者 2026-10-28 要求檢視最近的 PR、檢查遺漏，必要時更新測試相關程式。
  - 範圍：對照 AI-202B2、INFRA-105、PS-251B、INFRA-107 的驗收條件與 review 的意見，補上沒有測試的行為；確認測試不受執行時段影響；更新過時的 `tests/e2e/README.md`。不改 app 的行為。
  - In progress（2026-10-28）：使用者要求後開始。
  - 完成（2026-10-28，只改測試與測試文件，不 bump）：
    - 檢查結果：
      - AI-202B2：提案 §8 的每一項 reveal 驗收都有對應的 unit test（`ai202b2MilestoneReveals.test.js`），沒有遺漏。
      - 時段：整套 unit test 在晨間、白天、傍晚、深夜四個時區都通過，整套 e2e 在晨間、傍晚、深夜也通過（白天是平常的 CI），沒有依賴執行時刻的測試。
      - main 上 #207–#211 的部署都成功；沒有 `skip`／`only` 的測試。
    - 獨立 review：沒有 P1／P2；依 P3 補上 CSS 不在快取時的測試、CHANGELOG 版本不重複、README 的檔案表與時區範例、`playwright.config.js` 指向不存在檔案的註解。
    - 補上的測試：
      - `serviceWorkerImageCache.test.js`（INFRA-107）：不是 `.html` 的開啟頁面（例如在分頁開啟 manifest）與 script 取得的 `.html` 都走快取的 HTML 分支；`cache.put` 失敗（儲存空間滿）時頁面與模組仍照常回傳。
      - `personalSpacePixiRuntime.test.js`（PS-251B）：窗外載入失敗時，選擇的房間風格照常畫出；房間風格在兩種畫風都共用預設房間的窗外（像素版為 nearest）。
      - `bumpLib.test.js`（INFRA-107）：`package.json`、`version.js`、`sw.js` 的 `CACHE`、`package-lock.json`、ROADMAP 與 CHANGELOG 最新一筆的版本一致。INFRA-107 之後新的 `CACHE` 是新版本到達使用者的唯一方式，只改了一部分的 bump 會讓使用者停在舊版。
    - CHANGELOG 每個版本只出現一次（`bumpLib.test.js`）：兩個 PR 從同一個版本 bump 時，只有 CHANGELOG 會衝突；把兩者併在同一個標題下會讓第二個 PR 的檔案用已安裝的 `CACHE` 名稱發佈，使用者拿不到。
    - 檔案不在快取中時，JS 與 CSS 都以 `cache: 'no-cache'` 向伺服器取得（`serviceWorkerImageCache.test.js` 對 `js/app.js` 與 `assets/style.css` 各一次）。
    - 仍然測不到的：改了 `pwa/` 卻完全沒有 bump。要在 CI 比對 PR 與 base 的差異，改 CI 設定需核准，記為 Backlog INFRA-108。
    - `tests/e2e/README.md` 重寫：原本寫「E2E 無法在此環境執行」、`node pwa/server.js` 等過時內容。改為執行方式、每個檔案涵蓋的範圍、`support/` 的工具，以及這幾個 PR 學到的注意事項（service worker 與 routing、HTTP cache、減少動態效果、開新分頁檢查程式版本、`page.clock`、在其他時段執行）。


- [x] **INFRA-107** service worker 的 HTML network-first 在 GitHub Pages 的根目錄不成立
  - 問題（INFRA-105 獨立 review 發現，2026-10-23；原本就有）：`sw.js` 以 `url.pathname.endsWith('.html') || url.pathname === '/'` 判斷 HTML。網站在 `/Orbit/` 底下，`https://yoyocadence.github.io/Orbit/` 的 pathname 是 `/Orbit/`，不符合，所以根目錄走圖片的 cache-first。
  - 影響：目前沒有可見的錯誤，因為 INFRA-105 起 install 時重新驗證 `./`，新版的快取裡是新版的根目錄頁面；但根目錄不會走 network-first（例如離線時的退回順序與註解所述不同）。
  - 方向：以 service worker 的 registration scope 判斷根目錄（`url.href === self.registration.scope`），或判斷 `e.request.mode === 'navigate'`；加 unit test。屬 service worker 的快取行為（部署行為），**實作前先說明並取得使用者核准**。
  - **2026-10-23 使用者決定**（AskUserQuestion）：根目錄與 `index.html` **都回傳 service worker 快取中的 HTML**（離線也一樣），新版本照現在的流程：安裝時重新驗證 → 「新版本已就緒」→ 重新整理，HTML 與程式永遠同一版。比對時忽略網址的查詢字串；不快取錯誤回應。先寫變更說明＋e2e，**PR 合併前給使用者看**。
  - In progress（2026-10-23）：PS-251B（#210）合併後開始（Backlog → In Progress）。
  - **2026-10-24 使用者決定**（AskUserQuestion，獨立 review 的 P2 之後）：JS／CSS 也固定同一版，背景不再更新快取中已有的檔案。
  - 完成（2026-10-24，#211，v1.41.1；使用者要求完成後合併）：
    - 變更說明 [`docs/infra-107-html-cache.md`](docs/infra-107-html-cache.md)。
    - `sw.js`：開啟頁面（`request.mode === 'navigate'`）或 `.html` 一律以 `ignoreSearch` 回傳這個版本快取中的 HTML，不問網路；快取中沒有的頁面向網路取得，只存成功且沒有經過 redirect 的回應，存在去掉查詢字串的網址下。修正「network-first 才能偵測新的 service worker」的錯誤註解（瀏覽器每次開啟頁面都會檢查 `sw.js`）。
    - Unit：`serviceWorkerImageCache.test.js` 加 5 項（修改前 5 項失敗）。e2e `infra107-sw-html.test.js`：伺服器把 `pwa/` 放在 `/Orbit/` 底下；只改 `index.html` 時兩個入口都還是這個版本的 HTML、不向伺服器要頁面；下一版的 service worker 接手、出現「新版本已就緒」後才是新的 HTML 與 `APP_VERSION`；帶查詢字串與斷線時照樣開啟（修改前兩項都失敗，修改後連跑 3 次通過）。HTML 以 `max-age=0` 回應，代表瀏覽器的那一份已超過 10 分鐘，否則修改前的 network-first 會從 HTTP cache 拿到舊的一份，看不出差別。
    - INFRA-105 的 e2e 伺服器抽成 `tests/e2e/support/pagesServer.js`（可設定 `base` 與每個路徑的 `Cache-Control`、記錄完整網址、模擬斷線），兩個 e2e 共用。
    - JS／CSS（2026-10-24）：快取中有的直接回傳、不在背景更新；沒有的以 `cache: 'no-cache'` 向伺服器取得，只存成功的回應。全部 109 個 JS／CSS 都在 SHELL，所以新程式只隨新的 service worker 出現。`sw.js` 開頭註解：bump 是新 HTML 與程式到達使用者的唯一方式。
    - e2e 補上：只開啟頁面就讓瀏覽器找到新的 service worker、按橫幅的「重新整理」；下一版的 service worker 裝不起來（一個 SHELL 檔案回 500）時新分頁連開三次都是這個版本的 HTML 與程式（只固定 HTML 的版本上失敗）。INFRA-105 的第二項 e2e 改為「快取中有的模組不向伺服器要，沒有的才從伺服器（不是 HTTP cache）取得」。
    - 文件：technical design §12.2、`refactor-handoff.md` 的快取策略、INFRA-105 變更說明的後續、README 本機開發（Shift＋重新整理或 DevTools 的「Update on reload」）。
    - 獨立 review：沒有 P1；P2（只固定 HTML 時，下一版裝不起來會變成舊 HTML 配新程式）依使用者決定以固定 JS／CSS 修正。P3 都已處理：沒有快取的頁面存入時等 `cache.put` 完成並吞掉錯誤；註解與文件改為「每次開啟頁面與任何 `.html`」；本機開發的說明；e2e 改以一般的開啟頁面觸發更新並按橫幅。
    - Codex：對 836e272 沒有 finding；對 0895247 額度用完，依規則以獨立 review 代替。
    - 獨立 review 複查 0895247：沒有 P1／P2（P2 已解決，移除背景更新沒有回歸，新測試在 836e272 上失敗）。依 P3 補上：`sw.js` 註解的決定日期、「每次開啟頁面」的措辭（已開著的頁面在新的 service worker 接手後仍可能延遲載入新版模組）、變更說明加上「安裝時存到錯的檔案會留到下一次 bump」、unit test 檢查 `pwa/` 裡每個 JS／CSS 都在 SHELL（新的保證依賴它）。

- [x] **PS-251B** 實作 PS-248A2：窗外依時段變化
  - 依據：[`docs/ps-251b-window-view-proposal.md`](docs/ps-251b-window-view-proposal.md)（#208），使用者 2026-10-23 決定 §8：S1（天際線不變，換建築的顏色、亮度與亮窗）、W2（只做晨間與傍晚的疊層）、T1（時段邊界準時重新 render）、其餘照建議（房間內的光不變；Q 版疊層預先快取、像素版第一次顯示時下載；更新 art bible 與 asset pipeline 的「一張 exterior」上限）。
  - 預覽（2026-10-23）：以提案 §4 的初稿配色渲染晨間、傍晚的疊層，合成五個房間 × 兩種畫風 × 兩個時段的預覽；**使用者確認配色可以**。
  - 範圍與驗收：提案 §4、§5、§9。
  - 依賴：`INFRA-105`（已合併）
  - In progress（2026-10-23）：INFRA-105（#209）合併、使用者確認預覽後開始。
  - 完成（2026-10-23，v1.41.0）：
    - 素材（`art-pipeline/ps251-window/`）：`render_window.py` 以 PS-244 場景渲染只有窗外的 RGBA 疊層（房間物件設 `is_holdout`，家具與裝飾隱藏，不用會被 Freestyle 描邊的 Holdout 材質），`process_window.py` 檢查只有窗戶範圍不透明並輸出：Q 版 `workspace/window/exterior-{morning,evening}.webp`（有 alpha 的 lossy WebP）、像素版 `workspace/pixel/window/exterior-{morning,evening}.png`（32 色、硬邊 alpha、4 倍放大），每張約 12–13 KB；`outputs.json` 記錄大小與 SHA-256。日式和風與夜貓工作室的疊層 alpha 與預設只差 3 個邊緣像素（8/255），五個房間共用。
    - `assetManifest.js`：`getWorkspaceSceneAssets()` 回傳多一個 `exterior`（只從 `timeBand` 選項讀，晨間與傍晚有、白天與深夜是 `null`，與房間風格無關）；Q 版疊層加入 `getWorkspaceAssetManifestPaths()`（52 個）與 PS-242 manifest（`build-manifest.mjs` 的 exterior 分支）。沒有新增 export（INFRA-105）。
    - 首頁 poster：背景之後、家具之前的 `<img class="orbit-window-exterior">`（自己的 class、inline 定位，舊的 `style.css` 也能放對位置）。疊層載入失敗就移除；背景退回 Q 版預設房間時，像素疊層換成 Q 版；夜晚房間退回白天房間時，傍晚仍畫傍晚的疊層。
    - Pixi：`orbit-exterior` sprite（`zIndex` 1，家具最小是 10），像素版用 nearest；疊層跟著實際畫出的房間，載入失敗就不畫，房間照常。
    - T1：`watchRemindWindow()` 也追蹤時段（邊界 05、10、12、14、17、21 時），首頁與個人空間頁準時重新 render，保留開著的詳細資訊面板與焦點（沿用 AI-203B）。
    - 快取：Q 版疊層加入 SHELL（PS-211A 推導 45 個，e2e 46 個含 Pixi），像素版第一次顯示時下載。開發者的素材總覽加上兩種畫風的疊層。
    - 文件：art bible §6.1、§7.2；asset pipeline 的素材上限；technical design §12.2 與時段的說明；`ps244-blender`、`ps250-rooms` README；`art-pipeline/ps251-window/README.md`；提案狀態。
    - 測試：`ps251bWindowView.test.js`（manifest、素材與 `outputs.json`、poster 疊層與退回、舊 manifest）、`personalSpacePixiRuntime.test.js`（疊層的位置、順序、退回、載入失敗）、`personalSpaceV2RemindWindow.test.js`（每個時段邊界、時段內不重新 render、睡眠跨時段）；e2e `ps251b-window-view.test.js`（晨間與傍晚的疊層與圖層順序；開著 app 跨過 17 時房間換夜晚、窗外換傍晚、只重新 render 一次、保留焦點；跨過 21 時保留詳細資訊面板與焦點；不改 `remindWindow.js` 時失敗）、`sw-precache.test.js` 加上晨間與傍晚的離線 poster。全部 e2e 也在晨間（America/Los_Angeles）與傍晚（Asia/Kolkata）的時區各跑一次，既有以 `.orbit-window-background` 找背景的測試都通過。
    - 延後載入的 JS gzip 304,977 / 307,200 B，只剩 2,223 B。
    - 獨立 review：沒有 P1／P2（逐項確認退回邏輯、新舊模組混用、時段邊界與 DST、Pixi 的順序與材質、測試在修改前會失敗、文件數字）。依 P3 修正：poster 上窗外的錯誤比背景先到時（離線、像素檔沒有快取），背景退回 Q 版房間時把 Q 版窗外放回去；開發者素材總覽搭配舊的 `assetManifest.js` 不再拋錯；technical design §12.2 的段落順序。刻意不處理的 P3：重新 render 恰好跨過時段邊界的幾毫秒內，watcher 讀到的時間比 model 晚，會等到下一個邊界才更新（AI-203B 的 12／14 時原本就如此）；疊層材質是整張畫面大小（約 6.3 MB GPU 記憶體，與房間背景相同），裁成窗戶範圍可省約 10 倍，留待之後需要時再做。

- [x] **PS-251** PS-248 提案 §9 中 PS-250 沒有涵蓋的項目
  - 來源：PS-248 結案時（#202 獨立 review 的 P2）。使用者的 PS-250 決定取代了 PS-248 §9 的範圍、擴充前提、順序、做法與快取，但沒有決定下面兩項。
  - **§9.3 PS-248A2 窗外依時段變化**（可選；超出 art bible §6.1「一張 exterior」的上限）：使用者 2026-10-23 決定**做**。第一步是實作提案（窗戶遮罩、圖層、素材預算與快取），核准後再渲染。
    - 實作提案（2026-10-23）：[`docs/ps-251b-window-view-proposal.md`](docs/ps-251b-window-view-proposal.md)。建議 E-A：晨間與傍晚各一張「只有窗外」的 RGBA 疊層（Blender holdout），疊在房間背景之上、家具之下，五個房間共用，兩種畫風共 4 張圖；不重新渲染房間、不改房間背景的格式；只在 `getWorkspaceSceneAssets()` 的回傳加一個屬性（INFRA-105）。窗內幾乎都是建築（天空約 0.1%），所以看得出差別的是建築的顏色、亮度與亮窗，或讓天際線低一點（§8.2）；實作第一步是預覽，確認後才產生正式素材。**等待使用者決定 §8**（時段、窗外的樣子與預覽、房間內的光、開著 app 跨過時段、快取、文件上限）。核准後實作為 PS-251B，驗收條件見提案 §9。
    - **2026-10-23 使用者決定 §8**：S1（天際線不變，換建築的顏色、亮度與亮窗）、W2（只做晨間與傍晚的疊層）、T1（時段邊界準時重新 render）、其餘照建議（房間內的光不變；Q 版疊層預先快取、像素版第一次顯示時下載；更新 art bible 與 asset pipeline 的「一張 exterior」上限）。下一步：PS-251B 的第一步是**預覽**（五個房間 × 兩種畫風 × 晨間與傍晚的合成圖），使用者確認配色後才產生正式素材與實作，驗收條件見提案 §9。使用者已確認預覽的配色，實作為 PS-251B（In Progress）。
  - **§9.8 順帶整理**：使用者 2026-10-23 核准三項都做，拆成 PS-251A。
  - 完成（2026-10-23）：§9.3 由 PS-251B（#210，v1.41.0）完成，§9.8 由 PS-251A（#204）完成。

- [x] **INFRA-105** service worker 安裝時，SHELL 的 JS／CSS／HTML 也要重新驗證，避免改版後先跑舊程式
  - 問題（PS-211A 獨立 review 發現，2026-10-20；修改前就存在）：`sw.js` 的 install 只對圖片與 `pixi.js` 使用 `cache: 'no-cache'`。JS、CSS、HTML 仍走瀏覽器的 HTTP cache。GitHub Pages 的 `max-age=600` 內，新版本的快取會存到**舊的** `version.js` 等模組。
  - 影響：
    - 「新版本已就緒」後的第一次載入，最多約 10 分鐘內仍執行舊程式。stale-while-revalidate 的背景更新也會讀到仍然有效的 HTTP cache。
    - 改版若改了素材檔名，舊的 `assetManifest.js` 會要求不在 SHELL 中的舊檔名：線上 404、離線缺圖。
    - 新模組使用舊模組沒有的 export 時，可能無法 link。
  - 方向：SHELL 的所有項目都以 `new Request(path, { cache: 'no-cache' })` 取得（沒變的檔案只需 304），並以 e2e 模擬改版驗證。
  - **改 service worker 的快取行為（部署行為），需使用者核准**。
  - 使用者 2026-10-23 核准：先寫一份短的變更說明（做法、風險、以 e2e 模擬改版的驗證），**PR 合併前讓使用者看過**，再實作。
  - In progress（2026-10-23）：PS-251B 的提案（#208）合併後開始（Next → In Progress）。
  - 完成（2026-10-23，#209，v1.40.1；使用者看過變更說明與結果後核准合併）：
    - 變更說明 [`docs/infra-105-shell-revalidate.md`](docs/infra-105-shell-revalidate.md)。
    - `sw.js`：install 時 SHELL 的每一項都以 `cache: 'no-cache'` 重新驗證（沒變的只回 304）；JS／CSS 的背景更新也是。導覽請求（HTML）的 network-first 不變（理由見變更說明 §2）。
    - e2e `infra105-sw-update.test.js`：自己的靜態伺服器回應 `max-age=600` 與 ETag，模擬「舊檔仍在 HTTP cache 有效期內就部署新版」。修改前兩項都失敗（新快取是舊的 `version.js`；背景更新仍是舊檔），修改後通過。
    - 「SHELL 模組不 import 既有 SHELL 模組的新 export」的規則**仍保留**：已開著的頁面在重新整理前、延遲載入的模組仍可能新舊混用。
    - 獨立 review（Codex 額度用完時的替代）：沒有 P1／P2；依 P3 補上背景更新不快取錯誤回應（unit test）、e2e 確認 HTTP cache 有作用、304 說明改為「伺服器保留 `ETag` 時」（GitHub Pages 部署後 `ETag` 是否不變未驗證，最差與現在相同）；根目錄 `isHtml` 的舊問題記為 INFRA-107。

- [x] **AI-202B2** 實作 AI-202：里程碑（專案完成與關係階段）的 reveal
  - 依據：[`docs/ai-202-companion-relationship-proposal.md`](docs/ai-202-companion-relationship-proposal.md) §3.4、§8（reveal 與 Companion 的驗收條件），使用者 2026-10-23 的決定。
  - 範圍：`presentedMilestones`（新的本機欄位）與淨變化的放置；第 12、30 天的階段提升是 `major`，標題與行「夥伴關係：合作夥伴」，Companion `congratulate`＋`companion.relationship.stage-up`；階段退回不是 `major`、`observe`；`queueReveal: false` 只移除或縮小；舊格式 reveal 的重新計算；消耗帶里程碑的 reveal 時前進基準。與 BUG-113 的專案完成判斷整合。
  - 依賴：`AI-202B1`
  - In progress（2026-10-23）：AI-202B1 合併後開始（Next → In Progress）。
  - 完成（2026-10-23，v1.40.0）：
    - `controller.js`：`presentedMilestones = { projectCompleted, relationshipStage, pending }`；淨變化＝目前狀態 − 基準，整個佇列最多一個 reveal 帶 `milestone: { project, stage }`。放置順序：錨點 Session（第 4／12／30 個 Main Quest 日；同一個 Session 有兩個 reveal 時用本次加入的）→ 本次 `main-focus` 有變化的 reveal → 最新一個不是只含撤銷的 reveal → 併入基準；完成與階段提升不放在只含撤銷的 reveal。
    - 記錄或撤銷 Session、第一次以新規則計算時放置；舊版分頁排入的 reveal 只在它就是錨點時接收；其他 reconcile 只縮小或移除（階段只在 `from` 與原本的 `to` 之間縮小，超過 `to` 或反向就移除，例如同步帶入第 12 天時第 4 天待播放的 reveal 只移除「熟悉夥伴」）。
    - 初始值：以目前規則從 reconcile 之前的 ledger 計算，扣掉仍有效的舊格式 reveal 中加入的 `world_unlock`（完成設為 `false`）與 `relationship`（階段不加推導的 milestone）。`pending` 指的 reveal 已不在佇列時（舊版分頁播放了它）基準設為 `pending.to`。
    - 每次 reconcile 由 reward 與里程碑重新計算 reveal 的 `lines`、`kind`、`title`、`projectCompleted`、`relationshipStage`、`worldChange`；解鎖行與「夥伴關係：<階段>」只來自里程碑；`major` 只來自完成或階段提升；只有階段提升時 `title` 是新階段；沒有行的 reveal 不排入。移除 BUG-113 的 `completedSourceId`。
    - `consumePersonalSpaceV2Reveal()`：消耗帶里程碑的 reveal 時把基準前進到它的 `to`。
    - `companionEngine.js`：完成 → `companion.relationship.stage-up`（新台詞「我們一起走過的日子，又多了一些。」，加入文案表與 telemetry allowlist）→ 階段退回 `observe`＋目前階段的台詞。主角在階段退回的 reveal 不慶祝。完整頁面使用 reveal 的 `lines` 與階段提升的標題。
    - 文件：vertical slice §4.3、§5.1、§7.2（Companion 優先順序）、`personal-space-state-flow.md`。
    - 測試：`ai202b2MilestoneReveals.test.js`（41 項，涵蓋提案 §8 reveal 的每一項，另加舊版分頁排入的 reveal、「最近的世界變化」跟著里程碑、重複套用相同）；e2e `ai202b2-stage-reveal.test.js`（341 px 記錄第 12 天：Major、標題與台詞、標題一行、重新載入不重播）。BUG-113／BUG-114 的測試不變並通過。
    - 獨立 review（P1、P2 已修）：
      - P1：之後記錄的 Session（包括沒有 ledger 變化的無效 Session）或重複套用同一次 reconcile，會把由放置第 2、3 步放上的里程碑搬走或未播放就併入基準。改為錨點之後先保留已帶著同方向里程碑的 reveal；第 2 步只看與淨變化同方向的 Main Quest 日變化（複查的 P2：退回的階段不會放到剛新增的 Main Quest 日）。
      - P2：第一次以新規則計算時若是同步，同步帶入的第 12 天會被放到不相干的舊 reveal。改為只放回 reconcile 之前就保留的部分，其餘照同步縮小。
      - P3：佇列中 `rewards` 不是陣列的 reveal 不再讓第一次計算拋錯；主角在階段提升的 reveal 上一律慶祝。
      - 提案 §3.4 加上兩條實作補充。
      - 已知、可接受（複查的 P3）：第一次以新規則計算的同步若也刪掉了保留中完成的錨點（另一台裝置刪除第 4 天、加入第 5 天），完成依第 3 步放到最新的 reveal（仍只顯示一次）。
    - 預算：延後載入的 JS gzip 303,269 / 307,200 B（剩 3,931 B）。

- [x] **AI-202B1** 實作 AI-202：關係階段的推導與顯示
  - 依據：[`docs/ai-202-companion-relationship-proposal.md`](docs/ai-202-companion-relationship-proposal.md) §3.2、§3.3、§5–§7，使用者 2026-10-23 的決定（N1、只算 Main Quest 日、K4＋R1、S1、H1、T0）。
  - 範圍：
    - 推導：點數＝`max(legacy 點數, ledger 的 relationship ＋ 推導的 milestone)`；第 12、30 個 Main Quest 日各加 1。新的本機欄位 `companion.legacyRelationshipPoints`（只寫一次）與 `companion.relationshipPolicyId`。`rulesetId` 與 ledger 不變。
    - 顯示：首頁 COMPANION 卡顯示階段（與完整頁面共用名稱表）；`companion.observe` 與 `companion.momentum.strong` 依階段（6 句新台詞）；撤銷的 reveal 用目前階段的 `observe` 台詞。
    - H1：首頁與完整頁面的 reward 行共用一份中文名稱表，不再顯示原始 key。
    - 文件：README 註明以 4 個階段為準；vertical slice §4.3、§5.1、§6.1、§7.2、§13.1 與 `docs/personal-space-state-flow.md`。
    - 不在範圍（AI-202B2）：階段變化的 reveal。本任務之後，第 12、30 天只改變卡片上的階段，沒有專屬的 reveal。
  - 驗收：提案 §8 的「推進」、「與舊版程式碼並存」、「顯示」各項（reveal 的項目在 AI-202B2）。
  - In progress（2026-10-23）。
  - 完成（2026-10-23，v1.39.0）：
    - `controller.js`：`countMainQuestDays()`（不同的 `main-focus:<date>` key）、`derivedRelationshipMilestones()`（12、30）、`legacyRelationshipPoints()`（欄位不存在時以 reconcile 之前的 ledger 算一次，之後只讀、無效值為 0）。點數＝`max(legacy, ledger 的 relationship ＋ milestone)`；寫入 `relationshipPolicyId`。
    - `content/worldLabels.js`（新模組，加入 SHELL）：階段名稱、hidden stats 名稱、`formatRewardLine()`、`formatWorldChange()`；首頁、完整頁面與 view model 共用。提案原本寫放在既有模組，但依 INFRA-105 的規則，SHELL 模組不能 import 既有 SHELL 模組的新 export，所以另立新模組。
    - `companionEngine.js`：`observe`（含撤銷的 reveal）與 `momentum.strong` 依階段；`companionDialogue.js` 與 telemetry allowlist 加 6 句。
    - `viewModels.js`：`resolveRelationshipStage()` 只讀儲存的階段（不再加上 ledger 的 relationship）。
    - 首頁卡片「COMPANION · <階段>」：這張卡的標籤字距 .06em、階段名稱不加字距、單行。實測 341 px 時最長的「陌生觀察者」從只剩 0.7 px 變成留 9.9 px。
    - 文件：README（以 4 個階段為準）、vertical slice §4.3（實際的 key）、§5.1（新欄位）、§6.1、§7.2、§13.1（`rulesetId` 只標示 ledger entry，推導的規則用 policy id）、`personal-space-state-flow.md`（新舊公式）。§7.2 的 Companion 優先順序（階段提升）留給 AI-202B2。
    - 階段清單與名稱表都只有一份（`content/worldLabels.js` 的 `RELATIONSHIP_STAGES`／`RELATIONSHIP_STAGE_LABELS`），`controller.js` 與 `viewModels.js` 改為 import（獨立 review 的 P2）。查表只看自身的 key（`constructor`、`toString` 不會查到 Object 的成員）。
    - 測試：`ai202b1RelationshipStage.test.js`（21 項，含以舊版的關係算法處理新版 state、非 authoritative 的部分快照、view model 不再把 ledger 的 relationship 加到儲存的階段）；e2e `companion-dialogue.test.js` 加上階段標籤（341–1024 px、200% 縮放，至少留 4 px）與儲存的階段。
    - 預算：延後載入的 JS gzip 298,589 / 307,200 B（剩 8,611 B）。

- [x] **AI-202** 定義 companion relationship stage 與 hidden stats 的最小映射規則
  - 目標：讓 companion 關係變化可由真實行為驅動，而不是聊天次數
  - 對應 roadmap：Phase 2 / Phase 4
  - 2026-10-20 排程（使用者指定為下一個）：第一步是提案（Mode A，只寫文件、不改程式碼），核准前不實作。不涉及 auth／schema；若映射需要新的持久化欄位，提案中列為需核准事項。
  - In progress（2026-10-20）：提案 [`docs/ai-202-companion-relationship-proposal.md`](docs/ai-202-companion-relationship-proposal.md)（Mode A，只寫文件）。建議：
    - 關係階段只由 Main Quest 天數推進：第 4 天 `familiar`（即現有的 Workspace Upgrade 完成，不改）、第 12 天 `partner`、第 30 天 `trusted-companion`。新的 milestone 由 active ledger 推導，**不寫成 ledger entry**：仍在執行舊版程式碼的分頁會撤銷它不認得的同 ruleset entry（Codex review 指出）。另存一個本機欄位 `companion.legacyRelationshipPoints`，讓舊版分頁寫入的過時點數不會汙染計算（需核准）；legacy 點數是下限而不是加分，門檻對所有使用者相同（Codex review 指出）。
      - 現況：唯一的來源是專案完成，所以階段最多到 `familiar`；`companionEngine` 完全不讀階段。
    - hidden stats 不決定階段：沒有每日上限、instant 也算，容易刷。AI-202B 只把它們的顯示改為中文名稱。
    - 不因缺席降級；只有 Main Quest 日被撤銷、數量跌破門檻時退回。
    - 階段變化的 reveal 由前後的階段決定：只有提升是 `major`；退回不恭喜；換一天承接時沒有關係的 reveal。第 4 天沿用已核准的專案完成台詞。
    - 首頁顯示階段；依階段改變最常看到的兩句預設台詞（`observe`、`momentum.strong`）。
    - `rulesetId` 與 ledger 都不變。換 ruleset 在現有程式碼下會讓 hidden stats 與關係重複計算（Gold 不會）。另存 `companion.relationshipPolicyId` 替推導的規則標版本；vertical slice §6.1、§13.1「改規則要換 `rulesetId`」需改為只適用於 ledger entry（Codex review 指出，需核准）。
  - **等待使用者決定**提案 §9：門檻、輸入、機制與既有歷史（需同意新增三個本機欄位並修改 vertical slice §6.1、§7.2、§13.1）、顯示、hidden stats 名稱、台詞、README、telemetry、BUG-113 的處理。核准後比照 AI-204：AI-202 移到 Done，另立 AI-202B 實作。
  - 完成（2026-10-23）：使用者決定 §9，全部採用建議（N1 第 4／12／30 個 Main Quest 日、只算 Main Quest 日、K4＋R1、S1、H1、T0、README 註明以 4 個階段為準；BUG-113 已在 #192 修正）。實作拆成 AI-202B1（推導與顯示）與 AI-202B2（里程碑的 reveal）。

- [x] **PS-249A** 實作 PS-249：Orbit Window 被 overlay 蓋住時暫停 reveal 與場景
  - 依據：[`docs/ps-249-overlay-scene-proposal.md`](docs/ps-249-overlay-scene-proposal.md)，使用者 2026-10-23 的 §6 決定（見上方核准紀錄）。
  - 範圍：
    - C1：`orbitWindow.js` 以 `MutationObserver` 判斷「被蓋住」：常駐的 `#focus-overlay`、`#levelup-overlay`、`#focus-duration-picker` 看 `hidden`；`body` 的直接子元素中不帶 `hidden` 的 `.modal-overlay`、`.pro-sheet-overlay`、`.shield-confirm-overlay`、`.tour-backdrop` 與佐證大圖（`proofSheet.js` 加 class）。「沒被蓋住」等兩個 animation frame 才生效。
    - R-A＋重播：reveal 用自己的 `rootMargin: 0` 可視判斷；held 時計時與 CSS 動畫（含 `::after`、`major` 橫幅）暫停，橫幅隱藏；被 overlay 蓋住後從頭重播。
    - P1：被蓋住時 `suspend()` 場景，沿用 INFRA-106。
    - 首頁與個人空間頁都套用。
  - 驗收：提案 §7（單元測試、e2e、`flows.test.js` 改成先關閉佐證 sheet 再等 reveal 結束、INFRA-105 新舊混用、reduced motion）。
  - 依賴：`PS-249`
  - In progress（2026-10-23）：PS-251A 合併後開始（Next → In Progress）。
  - 完成（2026-10-23，v1.38.3）：
    - `orbitWindow.js`：
      - 「被蓋住」：常駐的 `#focus-overlay`、`#levelup-overlay`、`#focus-duration-picker` 看 `hidden`；`body` 的直接子元素中不帶 `hidden` 的 `.modal-overlay`、`.pro-sheet-overlay`、`.shield-confirm-overlay`、`.tour-backdrop`、`.proof-lightbox`。一個 `MutationObserver` 觀察 `body` 的子元素與常駐三者的 class；「沒被蓋住」等兩個 animation frame 才生效。
      - Reveal 另建 `rootMargin: 0` 的 `IntersectionObserver`；被蓋住、不在畫面、分頁隱藏時 held（`is-reveal-held`），計時暫停。被蓋住過就在恢復時重設計時並把 reveal 的動畫（`getAnimations({ subtree: true })`）倒回 0。`reward_reveal_started` 仍只送一次。
      - 場景：被蓋住時 `suspend()`（取代 INFRA-106 只看 Focus overlay 的判斷）。
    - `style.css`：`is-reveal-held` 時以較高權重的選擇器（含 `::after`）暫停 reveal 的動畫，`major` 橫幅 `visibility: hidden`。
    - `proofSheet.js`：佐證大圖加 `proof-lightbox` class。
    - 測試：`ps249aOverlayCover.test.js`（27 項）；e2e `ps249a-overlay.test.js`（佐證 sheet 下的暫停與重播、reveal 後段才開的 modal、`major` 橫幅捲出畫面時隱藏）；`flows.test.js` 改成先關閉佐證 sheet 再等 reveal 結束。
    - 稽核：加在 `body` 底下的 overlay 關閉時都會移除，常駐的三個以 `hidden` 開關，不會留下「一直被蓋住」的情況。之後加在 `body` 底下的 overlay 也必須移除（原地加 `hidden` 不會被察覺）。
    - 獨立 review 的 P2：overlay 在 reveal 後段才開時，沒有 fill mode、已播完的動畫（慶祝、medium 外框的 `::after`）不在 `getAnimations()` 中，倒回 0 無效；改成移除再加回 reveal 的 class 重新開始，`major` 橫幅（fill both）仍倒回 0。
    - INFRA-105：沒有新增 import 或 export。舊 `style.css`＋新 JS：只有計時延後；舊 `proofSheet.js`：大圖不被偵測（與以前相同）。
    - 預算：延後載入的 JS gzip 296,893 / 307,200 B（剩 10,307 B）。

- [x] **PS-251A** PS-248 §9.8 的順帶整理
  - 使用者 2026-10-23 核准（見 Next 的核准紀錄）。三項都不改程式行為：
    - 刪除未被引用的 `pwa/assets/personal-space/v2/workspace/backgrounds/building-formal-workstation-room-v1.webp`（159,396 B）：只在 v1.22.0～PS-244 之間被引用、從未在 SHELL；原始檔 `art-pipeline/ps242/source/building-formal-workstation-room-v1.png` 保留。修正 `art-pipeline/ps242/companion-state-pack-metadata.json` 中指向不存在的 `…/room-v1.png`。
    - 更新 `docs/ps-243-production-acceptance.md` 的預算表為目前提交的 `docs/ps243/asset-baseline.json`，並保留 PS-242 時（v1.22.0）記錄的數字。
    - 根目錄 `README.md` 的專案階段改成實際的 `WORKSPACE_PROJECT_PHASES`。
  - In progress（2026-10-23）。
  - 完成（2026-10-23，v1.38.2）：
    - 刪除 `room-v1.webp`；`companion-state-pack-metadata.json` 的參考改為 `art-pipeline/ps242/source/building-formal-workstation-room-v1.png`。`npm run ps243:assets` 的結果不變（目前的場景不使用它）。
      - 舊版本：它是 v1.22.0～v1.28.2 的背景，當時的 service worker 會在第一次取用時快取圖片。很久沒開、仍是這些版本的裝置，部署後第一次開啟若舊快取中沒有它，會拿到 404：舊程式退回 poster（沒有背景圖，其他圖照常）並顯示「互動場景暫時無法載入」，只到下次重新載入（屬 INFRA-105 的範圍）。
    - PS-243 驗收紀錄的預算表改為 v1.38.2 的 baseline（數字與 v1.38.1 相同）：JS gzip 70,153＋225,428＝295,581 B（預算 307,200 B，剩 11,619 B，約 11.3 KB）、首屏 122,433 B、夜晚首屏 104,205 B、完整場景 50 個檔案 1,409,958 B；PS-242 時記錄的數字保留在表下的說明。
    - README：Active Project 每完成一次今日 Main Quest 推進 25%（`DAILY_PROJECT_PROGRESS`），階段為基本書桌 → 燈具與收納 → 單螢幕工作站 → 雙螢幕正式工作站；房間風格與角色可在 Edit Mode 選擇，已出現的裝飾可個別開關（書架、桌上的裝飾要到 50%、25% 才出現）。
    - 版本 v1.38.2：刪除的是已部署的檔案，依 AGENTS.md §14 每個 PR bump 一次（Codex 的 P1；原本打算比照純文件 PR 不 bump）。

- [x] **PS-249** Orbit Window 在其他蓋住畫面的 overlay 下仍重畫、reveal 計時照走
  - 背景（INFRA-106 獨立 review 發現，2026-10-20）：INFRA-106 只在 Focus overlay 開啟時暫停 Pixi 場景。其他 overlay 也會蓋住首頁：
    - `#levelup-overlay`：85% 黑，z 100（`feedback.js`），升級後顯示到使用者關閉；
    - `.modal-overlay`：65% 黑，用於早晨、每日報告、連勝解鎖、Focus 的結果選擇等 modal；
    - `.shield-confirm-overlay`、`.pro-sheet-overlay`：55% 黑。
  - 另外：reveal 的計時（`orbitWindow.js` 的 reveal clock）不看 Focus overlay，待播放的 reveal 可能在 overlay 底下播完；`.orbit-window-major-reveal`（fixed、z 1200）會畫在 Focus overlay（z 80）之上。
    - 更正（PS-249 提案量測）：`.orbit-window` 設了 `isolation: isolate`，橫幅的 z 1200 只在 Orbit Window 之內有效，不會畫在 overlay 之上；真正的問題是 Orbit Window 不在可視區時橫幅仍蓋滿畫面。
  - 方向：決定哪些 overlay 要暫停場景（半透明的 modal 底下仍看得到場景，不一定要暫停）、reveal 是否要等 overlay 關閉再播；可選的最佳化：overlay 開著時延後掛載、`app.init` 傳 `autoStart: false`。
  - 屬於效能與呈現的調整，先提案再實作。
  - In progress（2026-10-22，Backlog → Next → In Progress，見 Next 的排程記錄）：PS-250 完成後，Backlog 中不需核准就能開始的只剩本項的提案。第一步是提案（Mode A，只寫文件、不改程式碼），核准前不實作。
    - 提案：[`docs/ps-249-overlay-scene-proposal.md`](docs/ps-249-overlay-scene-proposal.md)。在實際 app 量到：
      - Session 結束後 reveal 立刻開始（此時還沒被蓋住），0.6 秒後升級畫面、0.7 秒後佐證 sheet 蓋上；4.2 秒的 reveal 約 3.6 秒在底下播完，接著被標記為已看過、不再重播。
      - Reveal 的 CSS 動畫不看計時：Orbit Window 不在可視區時照播，`major` 橫幅（fixed）在可視區外也蓋滿畫面。
      - 場景在 modal 與升級畫面底下照常重畫：量測環境中 CPU 與沒有 overlay 時相同，Focus overlay 底下暫停時少約 93%（軟體繪圖，只能比較相對值）。
    - 建議：C1（在 `orbitWindow.js` 以 `MutationObserver` 判斷被蓋住；`proofSheet.js` 的佐證大圖加一個 class）＋R-A（被蓋住、不在可視區、分頁隱藏時，reveal 的計時與 CSS 動畫都暫停，`major` 橫幅隱藏；overlay 關閉後從頭重播）＋P1（所有全螢幕 overlay 都暫停場景）。不建議延後第一次掛載 Pixi。核准後拆成 PS-249A，並調整 `flows.test.js` 中等 reveal 結束的順序。
  - 完成（2026-10-23）：提案 #203 合併；使用者決定 §6（R-A＋重播、P1、導覽算被蓋住、佐證大圖加 class、個人空間頁也套用、不延後掛載）。實作拆成 PS-249A（Next）。

- [x] **PS-250G** 選擇介面的房間縮圖改用小檔案，並在離線時退回
  - 來源：#200 獨立 review 的 P3。房間縮圖目前是完整的 1536×1024 背景：打開 Edit Mode 的「房間」會下載 4 張其他風格的背景（Q 版約 280 KB、像素約 350 KB），離線時沒下載過的縮圖是空白，但說明寫「離線時暫時以預設顯示」。
  - 做法候選：處理腳本另外輸出小的縮圖（例如 216×144 WebP）並列入 `outputs.json`；縮圖 `<img>` 加 `data-fallback-src`（預設房間的縮圖），沿用 poster 的退回機制。
  - PS-250F2（#201 獨立 review 的 P3）：「裝飾」開關的圖片是所選房間的裝飾，離線時沒下載過的房間同樣是空白；一併加上 `data-fallback-src`（預設房間、已預先快取的裝飾）。
  - 不影響場景本身與預先快取。
  - In progress（2026-10-22）：PS-250F 合併後，PS-250 只剩這一項後續。不涉及 auth／schema／部署（`sw.js` 只隨版本號換 CACHE 名稱），直接開始。
  - 完成（2026-10-22，v1.38.1）：
    - `art-pipeline/ps250-rooms/thumbnails.py`：由已提交的白天背景產生每個房間 216×144 的 WebP 縮圖（顯示大小的兩倍），Q 版與像素各 5 張，共 10 張、約 39.8 KB，大小與 SHA-256 記在 `thumbnails.json`。房間重新渲染後重跑。
    - 選擇介面的「房間」改用縮圖：打開時不再下載其他房間完整的背景（Q 版約 280 KB、像素約 350 KB）。
    - 選擇介面的每張圖都有預先快取的退回（`data-fallback-src`）：房間縮圖退回藍色工作室的背景、裝飾退回藍色工作室白天的裝飾、主角與 AI 夥伴退回上班族與 Orbit。`personalSpaceV2.js` 在容器上以 capture 監聽 `error`（不會冒泡），只處理選擇介面的圖；poster 的圖維持自己的退回步驟。退回的是 Q 版圖，去掉 `data-pixel-art`。已是預設的圖不加退回。
    - INFRA-105：沒有新增 import 或 export；舊頁面配新選擇介面時只是沒有退回（與以前相同），新頁面配舊選擇介面時監聽不到 `data-fallback-src`，不做事。
    - 測試：`ps250gPickerThumbnails.test.js`（檔案與雜湊、尺寸、縮圖路徑、每張圖的退回都在 SHELL）、`personalSpaceV2Page.test.js`（退回、不重複、不碰 poster、cleanup 後不再處理）、e2e（縮圖載入、不下載完整背景、擋下縮圖與風格裝飾時顯示預設）。

- [x] **PS-250** 以 Blender 大量擴充「空間」素材：全像素與全 Q 版兩套可切換（epic）
  - 使用者 2026-10-21 要求：「請用 blender 開始製作更多主角、場景、小家具、AI 形象的選擇等等，盡可能的豐富，並可製作一個開發者用的選項，打勾可以看全部 3D 資產」。
  - 使用者的決定（2026-10-21）：
    - 風格：Q 版（3D 卡通）與像素化兩種都要，可以切換；把缺的補齊，成為兩套完整的素材：「全像素」與「全 Q 版」。有其他推薦的風格也可以做。
    - 現有的像素主角與藍色球形 Orbit 夥伴：改為可切換的選項之一。
    - 快取：只預先快取預設的素材；其他選項第一次使用時下載並快取，離線缺圖時退回預設。這會修改 `sw.js` 的快取規則（部署行為），**使用者已核准**。
    - 順序：開發者總覽 → 角色 → 場景 → 小家具。
    - 預設風格：**全 Q 版**。房間與家具已是 Blender 卡通，主角與 AI 夥伴改為 Q 版；現有的像素角色在「全像素」中可選。
    - 外觀：原型的 Q 版主角 6 套（上班族、帽 T、毛衣長髮、運動馬尾、科學家、畫家）與 AI 夥伴 6 種（Orbit、貓型機器人、貓頭鷹、方塊無人機、果凍、狐狸），照這個方向做完。
  - 範圍與 PS-248 提案的關係：使用者的決定取代 PS-248 §9 的「範圍」（角色與 AI 形象在範圍內）、「擴充前提」（同意擴充）、「順序」三點。PS-248A（夜晚版本）與 PS-248B（房間風格）併入 PS-250E，PS-248C（裝飾小物）併入 PS-250F。
  - 子任務（每項一個 PR，核准的範圍內不再另行提案）：
    - **PS-250A 開發者選項「顯示全部 3D 資產」**：設定頁的開發者工具加一個勾選框，勾選後「空間」頁面列出全部素材（依類別、來源）。
    - **PS-250B 風格與選擇的基礎**：素材登錄表支援多種風格與多個角色／AI 形象；V2 state 新增本機欄位（風格、主角、AI 形象的選擇，不動 Supabase）；完整頁面的 Edit Mode 加上選擇介面；`sw.js` 只預先快取預設，其他按需快取並在離線時退回預設。
      - `getWorkspaceAssetManifestPaths()` 是預設素材的契約（PS-243 預算、`ps211aPrecache` 與數量測試都依賴它），其他風格與選項不要加進去，改由新的登錄表列出；開發者總覽也改讀登錄表。
      - 預設改為全 Q 版後，SHELL 換成 Q 版角色；現有的像素角色改為按需快取。
    - **PS-250C Q 版角色（Blender）**：以程式建模的 Q 版主角（多套外觀 × 6 個動作 × 左右兩個方向）與 AI 夥伴（Orbit 3D 版與其他形象 × 6 個狀態）。與房間共用卡通材質、描邊與光線方向。
    - **PS-250D 像素版素材**：把現有的 Blender 房間、家具與 Q 版角色像素化，補齊「全像素」；現有的像素主角與 Orbit 夥伴保留在像素組。PS-250E／F 新增的場景與小家具，像素版在各自的任務中一起做。
    - **PS-250E 場景**：夜晚版本（PS-248A 的做法）與房間風格（PS-248B），兩種風格各一套。
      - 使用者的決定（2026-10-21）：
        - 房間風格：除了現在的房間，新增**明亮北歐、日式和風、夜貓工作室、深木書房**四套。相機、家具造型與燈光不變，只換材質與色票。每套都做 Q 版＋像素、白天＋夜晚。
          - 深木書房的色票在 art bible §5 原本保留給 Mastery 階段；使用者明確選擇現在就提供，art bible 要一併更新。
        - 夜晚版本的時段：**傍晚也用**，即傍晚與深夜（17:00–05:00，`timeBand.js` 的 `evening`、`night`）。早晨與白天用白天版本。
        - 成就相框：夜晚版本時，以 JS 把相框與照片一起調暗。
        - 快取：預設組合（全 Q 版＋目前的房間）的夜晚版本**預先快取**（加入 SHELL，修改 `sw.js` 的 SHELL 清單，使用者已核准）；其他風格與像素版維持 PS-250B 的按需快取，離線缺圖時退回預設。
      - 拆成三個 PR：
        - **PS-250E1 夜晚版本**：目前房間的夜晚版本（Q 版＋像素）、時段參數、較弱的夜晚色層、相框調暗、SHELL。
        - **PS-250E2 房間風格的基礎＋明亮北歐**：風格登錄表、`world.appearance` 的房間欄位、Edit Mode 的選擇介面，與第一套風格（白天＋夜晚、Q 版＋像素）。
        - **PS-250E3 其他三套房間風格**：日式和風、夜貓工作室、深木書房。
    - **PS-250F 小家具**：裝飾小物（PS-248C），兩種風格各一套。
      - 使用者的決定（2026-10-22）：
        - 取得方式：**Edit Mode 自由開關**。完整頁面的「風格、房間與角色」新增「裝飾」，每件可以顯示或隱藏，免費、只存在本機，不碰獎勵、經濟與 ledger。
        - 項目（每組 2 件，共 6 件）：書架小物（獎盃＋地球儀）、地板（懶骨頭＋落地燈）、桌面（多肉盆栽＋咖啡杯組）。
        - 位置固定在 Blender 場景中，和現有家具一樣不能拖動；放在支撐物上的裝飾（書架 50%、書桌 25% 起）在支撐物出現前不顯示。
        - 每件都做全 Q 版＋全像素、白天＋夜晚、五種房間風格。
      - 設計：
        - 預設全部顯示；本機只記錄隱藏的（`world.hiddenDecorations`），之後新增的裝飾預設會出現。
        - 預設組合（全 Q 版＋藍色工作室）的裝飾白天與夜晚都預先快取（依已核准的「只預先快取預設」）；其他風格按需下載。
      - 拆成兩個 PR：
        - **PS-250F1**：6 件裝飾在預設的藍色工作室（Q 版＋像素、白天＋夜晚）、Edit Mode 的「裝飾」開關、預先快取。
        - **PS-250F2**：同樣 6 件在其他四套房間風格。
      - 順帶（#200 獨立 review 的 P3）：
        - `room_styles.py` 與 `ps250-rooms/README.md` 的「只有淺色房間」用詞改為「每個非預設風格都設」（淺色 56、深色 40），README 補上最多 107（夜貓工作室）。
        - handoff 的渲染時間改為每套 Q 版房間（白天＋夜晚）約 90 分鐘。
        - 選擇介面的房間縮圖用的是完整的 1536×1024 背景，而且沒有離線退回：打開「房間」會下載 4 張背景（約 280–350 KB），離線時沒下載過的縮圖是空白。另立 **PS-250G**（Backlog）處理。PS-250F2 之後「裝飾」開關的圖片也是所選房間的裝飾，離線時沒下載過的房間同樣是空白，一併在 PS-250G 處理。
    - 文件：art bible §6.1 與 asset pipeline 的 vertical slice 上限，在各子任務中依實際新增的素材更新。
  - 已確認可行（2026-10-21 原型）：Q 版主角 6 個動作、Orbit 3D 版 6 個狀態、像素化流程，都以 `bpy 5.2.2` 在 CPU 上每張約 5–10 秒。
  - 原型（Blender 腳本）在 PS-250C 提交到 `art-pipeline/ps250-characters/`；在那之前只存在於做原型的 session，接手時依上述外觀重新建立即可。
  - In progress（2026-10-21）：
    - PS-250A 完成（v1.32.0）：`pwa/js/personalSpace/v2/ui/assetGallery.js`（新模組，只讀取 asset manifest 既有的 export）；設定頁開發者工具的勾選框寫入 `localStorage` 的 `orbit_dev_asset_gallery`；設定頁直接用這個 key，不 import 新模組（設定頁在啟動路徑上，INFRA-105）；「空間」頁面在勾選且為開發者模式時列出全部素材。
    - PS-250C 完成（2026-10-21）：先做 Q 版角色，PS-250B 再接，因為 PS-250B 要把預設改成全 Q 版，需要先有素材。
      - 管線與預覽圖在 `art-pipeline/ps250-characters/`；108 張 WebP（品質 90、alpha 無損）在 `pwa/assets/personal-space/v2/characters/toon/`：主角 6 套 × 6 個動作 × 左右，AI 夥伴 6 種 × 6 個狀態。
      - 主角畫布 512×512，地面點在 241/256，與像素主角相同；AI 夥伴畫布 256×256，置中。所以 placement 不用改。
      - `content/characterCatalog.js`（新模組）列出全部路徑，開發者總覽讀它。場景還不使用，也不預先快取。
    - PS-250B 完成（2026-10-21，v1.33.0）：
      - `assetManifest.js` 依 `{ style, protagonistId, companionId }` 解析角色路徑（自己寫，不 import `characterCatalog.js`，以測試確保一致）；不認得的風格或角色退回預設。
      - 預設是全 Q 版的上班族與 Orbit：`getWorkspaceAssetManifestPaths()`、`manifest.json`、SHELL 與 PS-243 都改為 Q 版；像素角色只在選擇時下載。
      - V2 state 新增 `world.appearance`（只存在本機）；view model 帶到 Orbit Window 與 Pixi。
      - 離線：poster 的 `<img>` 載入失敗時換成預設（`data-fallback-src`），Pixi 的 `Assets.load` 失敗時改載入預設。
      - 完整頁面的 Edit Mode 新增「風格與角色」（新模組 `ui/appearancePicker.js`，只讀既有 export；還沒有 V2 state 時不寫入，避免跳過遷移）。
      - 開發者總覽改以場景解析列出像素角色。
      - 使用者選擇前 `world.appearance` 是 `null`，以預設顯示；預設以後若改變，沒選過的人會跟著改。
      - 已知限制：
        - 新舊版本混用時選擇可能遺失：舊版 `stateSchema.js` 會丟掉 `world.appearance`。見 `docs/personal-space-state-flow.md` §7。
        - 離線時，沒下載過的角色縮圖在選擇介面中是空白。
        - 離線退回預設只有單元測試與 e2e 的「圖片載入失敗」模擬，沒有真正的 service worker 離線測試。
    - 給 PS-250B 的備註（已處理）：
      - `sw.js` 的圖片本來就是 cache-first，第一次 fetch 時存入快取，所以「其他選項按需快取」已經成立。PS-250B 要改的是：把 SHELL 的預設角色換成 Q 版；在 JS 端處理離線缺圖時退回預設（Pixi `Assets.load` 失敗、poster 的 `<img>` 載入失敗）。
      - 每次改版 activate 時會刪除舊的快取，所以按需快取的選項在改版後要重新下載；離線時會退回預設。
      - 預設改成 Q 版時，`build-manifest.mjs`、`ps211aPrecache` 與 PS-243 預算都會讀到 Q 版的 WebP：要確認 lossy＋alpha 的 WebP 能被 `build-manifest.mjs` 解析（提案記錄 lossless 會拋錯）。
      - `ps211aPrecache.test.js` 的「只讀取 facing」名單整個放行了 `characterCatalog.js`；若 PS-250B 在那裡加入設定 facing 的邏輯，要重新檢查這個名單。
      - INFRA-105：`app.js`、`router.js` 直接 import `pixiSceneRuntime.js`（它再 import `assetManifest.js`），`home.js` import `controller.js` 與 `viewModels.js`，都在啟動路徑上。這些模組不能新增對其他模組的 import：跳過版本的使用者，舊快取中可能沒有那個模組（連 PS-250C 的 `characterCatalog.js` 也可能沒有），離線時整個 app 無法啟動。角色路徑的解析要寫在 `assetManifest.js` 自己裡面，以測試確保與 `characterCatalog.js` 一致；或由不在啟動路徑上的模組算好，當資料放進 model。
    - PS-250D 完成（2026-10-21，v1.34.0）：
      - **管線**：`art-pipeline/ps250-pixel/`，共 117 張 PNG，約 637 KB。
        - 房間與 8 件家具以 PS-244 的場景在 384×256 渲染（不反鋸齒、1 px 描邊），每張圖各自的色盤，×4 放大。
        - 家具裁成與 Q 版相同的框，所以共用同一個 placement。
        - 角色由 PS-250C 的圖縮成房間的像素大小（主角 92、夥伴 50 像素），加對比、銳利化與 1 px 深色描邊，再 ×4 放大。直接以小尺寸渲染會讓臉糊掉。
      - **全像素的範圍**：風格現在也包括房間與家具。像素版的 6 套主角與 6 種夥伴與 Q 版共用 id，切換風格時角色不變。
      - **經典角色**：PS-242 的像素角色成為「經典像素主角」「經典 Orbit」。在 Q 版中，它們對應上班族與 Orbit。
      - **離線**：
        - poster 的房間與家具也帶 `data-fallback-src`。
        - Pixi 把房間（含家具）、主角、夥伴分成三部分載入，只把載入失敗的部分換成 Q 版。
      - **預先快取**：全像素都不預先快取。
    - PS-250E2 完成（2026-10-22，v1.36.0）：
      - **風格表**：`art-pipeline/ps244-blender/room_styles.py`。每個房間風格是同一個場景、相機、家具造型與燈光，只換材質（顏色、粗糙度、金屬、光澤或發光）、地板、描邊色、白天的環境光與背景色。`default` 不變。
      - **管線**：`render_pack.py`／`process_pack.py`／`render_pixel.py`／`process_pixel.py` 新增 `--style`；路徑與 `outputs.json` 在 `art-pipeline/ps250-rooms/`。
        - 家具裁成預設房間同一時段的框，所以所有風格共用 `PROP_DEFINITIONS`。
        - 淺色房間的家具在亮的環境光與牆面反光下，周圍會有一大片很淡的陰影（alpha 30–55），在共用的框邊緣變成灰色的長方形。`shadow_floor`（北歐 56）去掉這層，接觸陰影保留；沒有它，夜晚會裁掉約 13.5 萬個像素。
        - 淺色房間的像素陰影用較淡的暖灰（`pixel_shadow`）；夜晚用深色的背景色（`backdrop_night`）。
      - **明亮北歐**：Q 版＋像素、白天＋夜晚，36 個檔案，約 1.04 MB。
      - **執行時**：
        - `getWorkspaceSceneAssets()` 的第四個參數加上 `roomStyle`，回傳 `roomStyle`；不認得的值（包括 legacy 的 `night`）畫預設房間。
        - poster 與 Pixi 從 model 的 `selectedThemeId`（view model 本來就有）傳入；退回對象是預設房間。
        - 沒有新增 import；開發者總覽自己列出風格 id，不 import 選擇介面的新 export（INFRA-105）。
      - **選擇**：Edit Mode 的「風格、房間與角色」新增「房間」（3:2 縮圖），寫入既有的 `world.selectedThemeId`。這個欄位舊版本也保留，所以混用時不會遺失。
      - **快取**：房間風格不預先快取，第一次顯示時下載。
    - PS-250E3 完成（2026-10-22，v1.37.0）：
      - 日式和風、夜貓工作室、深木書房，各有 Q 版＋像素、白天＋夜晚。四套房間風格共 144 個檔案，約 4.2 MB。
      - 深色房間也設 `shadow_floor`（40）：沒有它，夜貓工作室的夜晚會被共用的框裁掉約 2.8 萬個像素。淺色房間是 56。最多 107 個貼著家具邊緣的淡像素被裁掉。
      - 深木書房使用 Mastery 的色票，使用者明確選擇現在提供；art bible 註明未來的 Mastery 階段要以密度、輪廓、材質與房間功能區隔，不能只靠這組色票。
      - 已知限制：渲染中容器重新啟動過一次，日式和風的夜晚是分兩次渲染的（`--only` 補上 3 件）。每件家具本來就是同一個場景、同樣設定下各自渲染的，所以分兩次不影響結果。
    - PS-250F1 完成（2026-10-22，v1.38.0）：
      - **模型**：`ps244-blender/scene.py` 的 6 件裝飾（`DECOR_IDS`），與家具共用場景、相機、燈光與卡通材質。獎盃與地球儀在書架頂（時鐘兩側），懶骨頭在左前方的地板，落地燈在左後角，多肉盆栽與咖啡杯組（胡桃木托盤、手沖壺、兩個杯子）在書桌上。落地燈的燈罩夜晚發光，但不照亮房間：房間是共用的一張渲染，裝飾關掉時也不能改變它。
      - **管線**：`render_pack.py --only decor` 逐件渲染，支撐的家具當 shadow catcher，其他家具隱藏；房間與家具的渲染隱藏所有裝飾，所以既有檔案不變。`art-pipeline/ps250-decor/process_decor.py` 依家具的方式裁切，寫入 placement（`placements.json`，夜晚各有自己的框）、`DECOR_DEFINITIONS`、`outputs.json` 與預覽圖；像素版裁成 Q 版的框。24 個檔案，約 131 KB。
      - **draw order**：只有支撐的家具與裝飾重疊，所以各放在支撐物上一層：書架上 23、書桌上 25、落地燈 21、懶骨頭 31（椅子前、角色下）。
      - **執行時**：`getWorkspaceSceneAssets()` 回傳獨立的 `decorations`（舊的呼叫端不畫），第四個參數加上 `hiddenDecorations`。書架、書桌上的裝飾在支撐物出現時才顯示，也跟著支撐物的 placement 移動。poster 用家具的 class 與同樣的退回步驟；Pixi 每件各自載入，載入失敗的略過，房間不會因此退回預設。
      - **開關**：Edit Mode 的「風格、房間與角色」新增「裝飾」，每件一個開關（以裝飾本身當縮圖）。本機只記錄關掉的（`world.hiddenDecorations`），預設全部顯示；疊在最新已存的 state 上加入或移除一個 id，不認得的 id 保留。不碰獎勵、經濟與 ledger。舊頁面（不傳 `hiddenDecorations`）或舊 `assetManifest.js` 時不顯示開關（INFRA-105）。
      - **快取**：預設（全 Q 版＋藍色工作室）的 6 件裝飾白天與夜晚在 SHELL（+12 個檔案，約 119 KB）；manifest 38 → 50 個檔案；PS-243 完整場景 1,288,625 → 1,409,958 B。像素版按需下載。
    - PS-250F2 完成（2026-10-22，與 F1 同一個 PR #201、v1.38.0）：Codex 指出 F1 單獨合併時，選了房間風格又離線時 poster 退回預設房間卻沒有裝飾（Pixi 有），F2 讓每個房間都有自己的裝飾才是正解，所以兩者合併為一個 PR。
      - 四套房間風格各 6 件裝飾（Q 版＋像素、白天＋夜晚），換成該風格的材質；像房間風格的家具一樣，在 `shadow_floor` 之後裁成預設裝飾同一時段的框，所以共用 `DECOR_DEFINITIONS`。被裁掉的像素記在 `ps250-decor/outputs.json` 的 `clipped`（多半是很淡的陰影尾端，最多 366；夜貓工作室的落地燈夜晚 729，大多是霓虹燈條投在近乎全黑牆上的燈桿影子，並排比較看不出差別，其餘是燈座的接觸陰影超出框的下緣幾個像素，執行時約 1 px 的硬邊。只計算渲染的範圍（框加 48 px），影子碰到那一圈邊緣時管線會提示，目前沒有）。檔案在 `workspace/[pixel/]decor/styles/<style>/`，開發者總覽列在「裝飾」「像素裝飾」。不預先快取。
      - `render_pack.py --decor-boxes`：只渲染預設的框加 48 px（render border），每個時段約 5 分鐘（整個畫面約 35 分鐘）；與整個畫面的渲染只差取樣雜訊。`render_pack.py` 只在 `--only` 指名時渲染裝飾，完整的渲染仍只有房間與家具。
      - 獨立 review（F1 無 P1／P2）的 P3 一併處理：Pixi 的裝飾改為與 poster 相同的退回步驟（預設房間的 Q 版、白天），都無法載入才略過；補上測試（退回時保留收起的裝飾、舊 manifest 沒有 `decorations`、三處的支撐物一致）；標題改為「風格、房間、裝飾與角色」，開關以 `aria-describedby` 連到說明。
      - Codex 對 F2 的 P2：「裝飾」開關的圖片原本固定是藍色工作室的裝飾，改為所選房間的。複查（無 P1／P2）的 P3：Pixi 測試加上位置與「夜晚房間載入、夜晚裝飾失敗」；e2e 的房間退回也擋下風格裝飾，確認退回預設；`clipped` 只計算渲染的範圍並在影子碰到邊緣時提示。曾試過在框的邊緣淡出陰影，但最明顯的是緊貼物件的接觸陰影（為了保護描邊不能淡出），19 個檔案改變卻幾乎沒有效果，所以不採用，改為如實記錄。書架內原本就有一個小獎盃（PS-244），與書架頂的獎盃裝飾並存，視為一櫃獎盃，不改。
    - PS-250E1 完成（2026-10-21，v1.35.0）：
      - **渲染**：`scene.py` 的 `lighting='night'`：同一個場景與相機，沒有太陽，4 盞壁燈是主要光源、燈罩發光，補光與 world 調暗，窗外是深藍夜空與一半亮著的窗戶。白天的檔案、placement 與預覽圖不變。
      - **家具**：夜晚的影子朝畫面下方，每件夜晚家具有自己的裁切框與 placement（`placements.json` 的 `night`，`PROP_DEFINITIONS` 的第四個參數），draw order 與白天相同。書架在夜晚會遮住後牆的燈光，裁切框較大（218 KB）。
      - **像素**：同樣的夜晚燈光以 1/4 解析度渲染，裁成 Q 版夜晚的框。
      - **執行時**：`getWorkspaceSceneAssets()` 的第四個參數 `{ timeBand }`，傍晚與深夜回傳夜晚版本與 `lighting: 'night'`。夜晚房間上的色層改弱（Pixi alpha 0.1、poster opacity 0.5），相框與照片以 `brightness(0.65)` 調暗。不讀 `visualState.timeBand`（舊 poster 配新 manifest 會變暗兩次）；舊 manifest 不回傳 `lighting`，新的呼叫端維持原本的色層。
      - **預先快取**：預設的夜晚背景與 8 件家具在 SHELL（+9 個檔案，約 537 KB）；manifest 29 → 38 個檔案；PS-243 新增夜晚的首次繪製（104,205 B）。
      - **驗收**：在實際 app、兩種 UI 主題（深紫、Liquid Glass）下，以 22:00、18:00、12:00 截圖 Pixi 與 poster；離線 e2e 以固定時間檢查日、夜的 poster 都完整。
      - 離線：夜晚的圖片也無法載入時（改版中斷又離線），poster 與 Pixi 最後退回白天的房間與家具（家具用白天的 placement），不會空白（獨立 review 的 P2）。這時色層與相框仍是夜晚的設定（poster）。
      - 已知限制：
        - 檯燈與螢幕只在自己的輪廓內發光，不照亮桌面與牆（shadow catcher 只記錄陰影）。要光暈需另做疊加圖層。
        - 時段在每次 render 時計算，跨過 17:00 或 05:00 時下一次 render 才換版本（不新增計時器）。
        - `Pixi.Assets.load` 不釋放：同一次使用跨過時段時兩套都留在記憶體（解碼後白天約 8.1 MB、夜晚約 9.3 MB），仍在首頁 64 MB 預算內；與切換角色相同，不另外釋放。
        - 改版時 poster 與 Pixi 可能一新一舊，最多約 10 分鐘內一日一夜（INFRA-105）。
  - 完成（2026-10-22）：A（#194）、C（#195）、B（#196）、D（#197）、E1（#198）、E2（#199）、E3（#200）、F1＋F2（#201）、G（#202）都已合併。全 Q 版與全像素兩套可切換：主角 6 套、AI 夥伴 6 種（另有經典像素主角與 Orbit）、5 個房間（白天＋夜晚）、6 件可開關的裝飾；開發者總覽可看全部素材。只預先快取預設組合。

- [x] **PS-248** 以 Blender 擴充「空間」的主題與素材（提案）
  - 使用者 2026-10-20 要求：「需要更新更多 blender 做的主題與素材等，讓本工具更豐富」。
  - 現況：
    - V2 只有一套素材（`building-formal-workstation-v2`）與一個主題（`selectedThemeId: 'default'`，只儲存、沒有程式讀取）。V2 的 `selectedSceneId` 預設是 `rough-room`（`stateSchema.js`），`office-corner` 只是兩個 UI 的 fallback；兩者都只用於 telemetry，不影響畫面。`rough-room`、`upgraded-rental`、`office-corner` 是 legacy 頁面依等級切換的場景。
    - 由 Blender 渲染的只有房間 1 張與家具 8 件（`art-pipeline/ps244-blender`，PS-244～PS-247，同一個相機）。主角 12 個姿勢、Companion 6 個狀態、天氣 2 種是 PS-242 以影像生成製作再去背的 sprite／overlay（`art-pipeline/ps242/model-manifest.json`：`openai-built-in-imagegen`），不是 Blender 產出。
    - 角色是否改為 3D（Blender）仍是 handoff 中的開放決策；提案要說明角色與天氣是否在範圍內。
  - 範圍：標題把「本工具」解讀為「空間」分頁（目前只有這裡使用 Blender 素材）；提案要向使用者確認。
  - 第一步是提案（Mode A，只寫文件、不改程式碼），內容包括：
    - 新主題或場景的候選（例如不同房間風格、季節、時段）；
    - 每個主題需要的素材清單與渲染方式；
    - 與 unlock、經濟、專案進度的關係（主題怎麼取得）；
    - PS-243 預算與 PS-211A 預先快取的影響（新素材要不要進 SHELL）；
    - Blender 管線的工作量與驗收方式。
  - 核准前不渲染、不改程式碼。
  - 依賴：`PS-247`、`PS-211A`
  - In progress（2026-10-20）：提案見 [`docs/ps-248-blender-themes-proposal.md`](docs/ps-248-blender-themes-proposal.md)，等待使用者決定 §9。
    - 建議三個階段：PS-248A 夜晚版本的工作站（房間與家具的陽光是烘在圖裡的，夜晚只疊深藍色層仍看得到陽光；同場景、同相機重新渲染一套夜晚版本，夜晚家具有自己的 placement，夜晚色層改弱但保留）→ PS-248B 一套「房間風格」（同相機、同造型與燈光，換材質與色票）→ PS-248C 2–4 件裝飾小物（由 AI-202B 推導的資料解鎖）。窗外依時段變化（PS-248A2）可選。
    - A、B 超出 art bible §6.1 與 asset pipeline 的 vertical slice 上限「一張房間背景＋日夜疊層」，A2 超出「一張 exterior」，要使用者明確同意並更新這兩份文件。
    - 風格與裝飾不寫入 reward ledger、不新增 `world_unlock`。新房間、新相機、3D runtime、角色與天氣不在範圍內。
    - 使用者決定後，把核准的階段拆成 PS-248A／B／C 任務並寫入驗收條件（PS-248A 的草稿在提案 §8）。
  - 2026-10-21：使用者的 PS-250 決定取代 §9 的範圍（角色與 AI 形象在範圍內，上面「角色與天氣不在範圍內」不再適用）、擴充前提（同意擴充；art bible §6.1 與 asset pipeline 的上限要一併更新）、順序，以及快取（只預先快取預設，即 §6 的 S2）。PS-248A／B 併入 PS-250E，PS-248C 併入 PS-250F，不再另外拆成 PS-248A／B／C 任務。
  - 結案（2026-10-22）：由 PS-250 取代。PS-248A（夜晚版本）在 PS-250E1、PS-248B（房間風格）在 PS-250E2／E3、PS-248C（裝飾小物）在 PS-250F 完成；裝飾依使用者的 PS-250F 決定改為 Edit Mode 自由開關，不由 AI-202B 的資料解鎖。§9 中 PS-250 沒有涵蓋的兩項（A2 窗外依時段變化、§9.8 順帶整理）移到 **PS-251**（Backlog），沒有遺失。

- [x] **BUG-114** 專案已到 100% 後，reveal 仍顯示專案進度的增減
  - 問題（BUG-113 發現，2026-10-21）：工作站完成後，每個 Main Quest 日仍得到 `project_progress +25`，reveal 顯示 `workspace-upgrade +25`，但進度停在 100%（`projectEngine.js` 把總和截在 100）。撤銷完成那一天、由下一天接手時，reveal 顯示 `workspace-upgrade -25`，進度也仍是 100%。
  - 方向：與 BUG-113 的解鎖與關係相同，只顯示真的改變進度的專案進度行（比較前後的 `activeProject.progress`），或在完成後不再給專案進度。後者會改變 reward 規則與 ledger，要先提案。
  - 同樣地，完成後撤銷任何一天（仍有至少 4 個 Main Quest 日）都顯示 `-25`，進度仍是 100%。完成後 Companion 的「工作空間改變了…」與主角的慶祝也來自這些 reward。
  - 只是顯示問題：Gold、Main Quest 與 hidden stats 的增減都正確。
  - In progress（2026-10-21）：採用第一個方向（只顯示真的改變進度的專案進度行，不改 reward 規則）；Companion 的「工作空間改變了…」只在 reveal 顯示專案進度時出現。
  - 完成（2026-10-21，v1.31.9）：
    - `controller.js`：`getRevealContext()` 以 ledger 比較 reconcile 前後的 `activeProject.progress`；沒有改變時，專案進度的 reward 不顯示、不用來比對 ledger（與 BUG-113 的承接相同）。例外：接手使用者沒看過的專案進度（BUG-113 的 unseen）仍顯示。reward 規則與 ledger 不變。
    - `companionEngine.js`：「工作空間改變了…」只在 reveal 顯示（加入的）專案進度時出現；Main Quest 的 reveal 沒有顯示專案進度時，直接用 AI-204 已核准的「這次行動在空間裡留下了痕跡。」，不依當天的 Session。
    - 測試：`tests/unit/bug114ProjectProgressLines.test.js`；`bug113RevealReactions.test.js` 中完成後的第 5 天改為 Session 的台詞。
    - 未處理（少見）：同一次 reconcile 中多個 Main Quest 日一起讓進度改變時，每一筆都會顯示。例如 75% 時第 4、5 天一起加入，顯示兩筆 `+25`，進度只增加 25；100% 時一起撤銷第 4–6 天，顯示三筆 `-25`，進度只減少 25。目前只有 Session 流程會排 reveal（一次一個 Session），同步都是 `queueReveal: false`。
    - 清理已儲存的資料（Codex P2）：每次 reconcile 都把保留的 reveal 與最近變化中、不計入進度的 Session（依日期不在前 4 個 Main Quest 日）的 `+25` 移除，連同 reveal 的 id 清單；主要是清掉舊版本留下的。接手沒看過的進度也只在接手的 Session 計入進度時顯示。舊版本留下、未播放的撤銷 `-25` 無法判斷當時進度是否改變，不處理。
    - 已知限制：「計入進度」以清理當下的日期順序判斷，不是 reveal 排入時。若另一台裝置之後補上更早日期的 Main Quest，還沒播放的 `+25` 可能被移除（例如 50% 時第 5 天的 `+25` 未播放，之後同步到第 3、4 天）。同一台裝置的 Session 一律記在今天，不會發生。
    - 獨立 review 的 P1：第一版讓「未看過的 Main Quest 由當天較晚的 Session 接手」時的 `+25` 也被隱藏（BUG-113 已修好的情況），已補上例外與測試。

- [x] **BUG-113** 專案完成與撤銷的 reveal 讓 Companion 重複恭喜
  - 問題（AI-202 提案與其獨立 review 發現，2026-10-20；以 `reconcileRewardLedger` ＋ `applyReconciliationToV2State` ＋ `getCompanionReaction` 重現）：「專案完成」與 `major` 的判斷不看 reward 是加入還是撤銷，也不看專案原本是否已完成。
    - 專案完成後，每個 Main Quest 日的 reveal 都讓 Companion 再說「工作站完成了」：`revealSelectors.js` `isProjectCompletionReveal()` 的第二個條件是「進度 ≥ 100 且 reveal 含 `project_progress:workspace-upgrade`」，而 winner 每天都會得到 `project_progress +25`。
    - 專案完成後撤銷任何一個 Main Quest 日，reversal reveal 也讓 Companion 恭喜。
    - 撤銷完成那一天時，`hasCompletionReward` 不看方向，Companion 在撤銷時說「工作站完成了」。
    - 撤銷第 4 天、由第 5 天承接時，兩個 reveal 都是 `major` 並恭喜（`revealKind()` 對加入或撤銷的 `relationship`／`world_unlock` 都回傳 `major`）。
    - `selectProtagonistState()` 在 reversal 時也做慶祝動作。
  - 來源：第二個條件是 068af89 的文字判斷（`progress >= 100` 且文字含 `workspace-upgrade`），在 4aefa27 改寫時保留；沒有單元測試涵蓋它。`buildRevealEvents()` 產生的 reveal 都帶有型別化的 rewards。
  - 方向：
    - 「專案完成」由 `applyReconciliationToV2State()` 比較前後的 `activeProject.completed`（false → true）決定，記在 reveal 上；selector 不再從 reward 內容推測；
    - `revealKind()` 只把**加入**的、且真的改變狀態的解鎖與關係算成 `major`；
    - 只含被撤銷 reward 的 reveal → Companion 為 `observe`，並在此結束，排在專案完成、進度與「最新 Session」分支之前（現在 `isQuestOrProjectProgressReveal()` 不看方向，撤銷時會說「工作空間改變了…」；就算忽略撤銷，當天另有 Session 時也會變成 `approach`）；主角不慶祝；
    - 只是換一天承接時，不顯示解鎖或關係的行。
  - 回歸測試（在修正前會失敗）：第 5 天的 reveal；專案完成後撤銷第 6 天；撤銷第 4 天（有與沒有第 5 天）。撤銷時（包括當天另有有效 Session）Companion 是 `observe`＋`companion.observe`，既不是 `congratulate` 也不是 `approach`；主角不慶祝。
  - 影響 AI-202B：階段變化的 reveal 依賴這個修正（提案 §3.4、§9 第 9 點）。
  - In progress（2026-10-21）：實作修正與回歸測試。
  - 完成（2026-10-21，v1.31.8）：
    - `controller.js`：
      - 以 ledger 推導 reconcile 前的專案是否完成（儲存的 `activeProject` 可能不一致），由未完成變成完成時，在完成那一天的 reveal 記上 `projectCompleted: true`。完成的 reveal 還沒播放（包括舊版本排入、沒有這個欄位但加入完成 reward 的 reveal），而完成在這次 reconcile 改由另一個 Session 接手、使原本的 reveal 不再成立時，視為使用者還沒看過完成，接手的 reveal 也會標記。
      - 同一次 reconcile 中，加入與撤銷的同一個 reward（同 type、key、amount；當天的 Main Quest 再加上同一天，沒有日期就不配對）成對視為「換一個 Session 承接」：撤銷當天的 Main Quest 由當天較晚的 Session 接手，或完成由另一天接手。這些 reward 不顯示、不算 `major`，也不用來比對 ledger；只剩這些的 reveal 不排入；`direction` 依顯示的 reward 決定。被撤銷的 reward 若還在未播放的 reveal 中（使用者沒看過），接手的一方照常顯示為獲得，被撤銷的一方不顯示為失去。
      - `revealKind()` 只把加入的解鎖與關係算成 `major`。
    - `revealSelectors.js`：完成只看 `projectCompleted`；沒有這個欄位的舊 reveal 改用原本的判斷（解鎖、`formal-workstation` 或 `project-completion` tier），但只看加入的 reward。進度與世界進度只看加入的 reward。
    - `companionEngine.js`：只含撤銷的 reveal（`direction: 'reversal'`）→ `observe`＋`companion.observe`，排在所有分支之前。
    - `runtime/pixiSceneRuntime.js`：主角只在 view model 的狀態是 `celebrate` 時跳動（原本任何 reveal 都跳）。
    - `ui/orbitWindow.js`：舊版本留下、`kind: 'major'` 的撤銷 reveal 以 `medium` 顯示。
    - 為了 INFRA-105，沒有在既有 SHELL 模組之間新增 import／export：判斷寫在各自的模組內。
    - 測試：`tests/unit/bug113RevealReactions.test.js`（以真實的 reconcile 重現 tasks 列出的情境，加上當天由較晚的 Session 接手、被接手的 reveal 還沒播放、儲存的專案狀態與 ledger 不一致、舊 reveal 相容）與 Pixi 的跳動測試。以修正前的程式碼執行時都會失敗；其中四個只因為缺少 `projectCompleted` 欄位，其他都是因為行為。
    - 已知限制：
      - 完成那一天在另一台裝置被刪除、本機以不排 reveal 的同步（`queueReveal: false`）收到時，未播放的完成 reveal 被移除，接手的那天也不恭喜。
      - 沒看過的獲得被撤銷、而沒有其他 Session 接手時，仍顯示為失去（與修正前相同，`undo` 的既有測試也這樣要求）。AI-202B 的 `presentedMilestones` 以使用者看過的狀態為基準，可以一併檢討。
    - 未處理（極少見）：舊版本留下、`direction: 'mixed'` 且唯一的解鎖或關係是撤銷的 reveal，仍以 `major` 顯示。
    - 另外發現：專案已到 100% 後，進度 reward 的行仍顯示 `workspace-upgrade +25`／`-25`，見 BUG-114。

- [x] **INFRA-106** 查明 Focus 提前結束 e2e 的間歇性逾時
  - 問題：`tests/e2e/flows.test.js` 的「Focus 計時流程」提前結束兩個測試（:175、:189）在 CI 上偶發 `Test timeout of 15000ms exceeded`，與 PR 內容無關；本機較快，先前沒有重現。
  - 紀錄：
    - 2026-10-19：3 次（只改版本號的 commit 也失敗，重跑通過）；
    - 2026-10-20：#190 的 f62434c（純文件 PR）在 :189 失敗，第一次與 retry 都逾時。這次有 INFRA-102 上傳的 artifact：run 39412397253 的 `playwright-test-results`，保留到 2026-10-27。
  - 方向：
    - 先看 artifact 的 `error-context.md` 與截圖，確認卡在哪一步（`#early-end-confirm-btn`、overlay 關閉或 `.log-item`）。目前 agent 的 GitHub 工具不能下載 artifact，需要使用者下載，或改用其他方式取得；
    - 依原因讓測試穩定，例如等待正確的狀態而不是固定逾時；或修正 app 本身的競態。
  - 不可跳過、停用或隔離這兩個測試。
  - In progress（2026-10-20）：#190 的 e2e 連續 4 次失敗（含一次重跑），依規則把修正併入 #190。
  - 完成（2026-10-20，v1.31.7）：原因是 Orbit Window 的 Pixi 場景一直在重畫。Focus overlay（92% 黑）蓋住整個 app 時沒有暫停；減少動態效果時場景不動，也每一幀重畫。CI 的軟體 WebGL 下每幀約 117–133 ms，Playwright 每次點擊都要等元素穩定，較慢的 runner 上就超過 15 秒（失敗的 run 都是 4.1–4.3 分鐘，通過的約 2.5 分鐘）。
    - `ui/orbitWindow.js`：以 MutationObserver 觀察 `#focus-overlay` 的 class，overlay 開啟時暫停 runtime、關閉時恢復；卸載時解除。
    - `runtime/pixiSceneRuntime.js`：減少動態效果時只畫一次、不啟動 ticker；`resume()` 與 context 恢復也遵守。
    - 結果：overlay 下每幀回到 16.7 ms；這個測試在本機由 7.7 秒降到 4.5 秒。
    - 依獨立 review 補強：`render()` 在減少動態效果且已 ready 時重畫一次；WebGL context 恢復期間收到的暫停或恢復以最後一次為準（原本就有的競態）。
    - 測試：單元測試五項、e2e 一項（Focus 開始後 runtime 為 `suspended`，縮小成 PiP 時同一個場景恢復為 `ready`，展開後再次 `suspended`），刪掉修正中的任何一行都有測試會失敗。
  - 不需要下載 artifact：在本機以軟體 WebGL 量測每幀時間即可找到原因。

- [x] **INFRA-104** 讓 `pwa/sw.js` 與 Node 端的腳本也被 lint
  - 問題（INFRA-103 獨立 review 發現，2026-10-20）：`npm run lint` 只涵蓋 `pwa/js/**/*.js` 與 `tests/**/*.js`。`pwa/sw.js`（PS-211A 要改）、`pwa/server.cjs`、`scripts/*.mjs`、設定檔都沒有被 lint；`eslint.config.js` 中給設定檔的區塊因此從未生效。以目前的設定直接 lint `sw.js` 會因 service worker 的 globals（`self`、`caches` 等）報 17 個 `no-undef`。
  - 方向：在 `eslint.config.js` 為 `pwa/sw.js` 加上 service worker globals、為 Node 腳本加上 Node globals，並把它們加入 `lint` script。
  - **修改既有設定（eslint 設定與 CI 執行的 script），需使用者核准**。
  - **2026-10-20 使用者核准。** In progress（2026-10-20）。
  - 完成（2026-10-20）：
    - `lint` script 改為 `eslint .`（不需要 glob，Windows 也適用）。`eslint.config.js` 加上：
      - 全域 ignores：`pwa/vendor` 與輸出目錄，以及 `.gitignore` 中只存在於本機的資料夾（venv、`.claude/worktrees` 等；flat config 不讀 `.gitignore`）；
      - `pwa/sw.js`（classic script，service worker globals）；
      - Node 腳本與設定檔（`scripts/`、`art-pipeline/`、`skills/` 的 `.mjs`、`tests/perf/*.mjs`、三個 config）；
      - `pwa/server.cjs`（CommonJS）。
    - 檢查的檔案由 178 個（INFRA-103 的 176 個加上 PS-211A 的兩個測試）增加到 195 個，全部通過。只需要小幅調整：`ps243-perf-baseline.mjs` 在瀏覽器端改用 `globalThis.navigate`，`tests/perf` 兩個檔案移除已由設定提供的 globals。
    - globals 只列出檔案實際用到的；`pwa/server.cjs` 的 `require`／`module` 由 `sourceType: 'commonjs'` 提供（保持 `module` 唯讀）。
    - 在 `sw.js` 加入未定義的呼叫時，`npm run lint` 會失敗。

- [x] **PS-211A** service worker 預先快取 V2 poster 素材與 Pixi（A3 ＋P）
  - 規格：同上提案 §4.1、§4.3、§5 A。使用者 2026-10-20 核准 A3 ＋P（部署行為）。
  - 驗收條件：
    - SHELL 不含 `assets/personal-space/idle-window/` 下的任何檔案。
    - SHELL 含 A3 的 22 個 V2 檔案（背景、主角 idle／celebrate／inspect／rest／work 朝左、Companion 6 個狀態、晴天與雨天特效、8 件家具）與 `./vendor/pixi.js`。單元測試從 `assetManifest.js` 推導這組路徑，檢查都在 SHELL 字面值中。
    - 這些圖片與 `pixi.js` 在 install 時以 `cache: 'no-cache'` 的 Request 取得；路徑仍寫在 `const SHELL = [...]` 字面值裡。
    - e2e：service worker 安裝後，快取中有這些檔案。離線重新整理時：首頁 poster 在程式碼會產生或 state 可能帶有的狀態下都完整顯示（至少一個非預設的主角／Companion 狀態與雨天）；runtime 以快取的 `pixi.js` 進入 ready（＋P 的效果）。
    - 新增測試，確認頁面本身仍不在初始載入時取得 Pixi（技術設計 §12.1；目前沒有這樣的測試）：`index.html` 與 `app.js` 的靜態 import 圖不引用 `vendor/pixi.js`；e2e 中頁面發出的請求（排除 service worker 自己的請求，`request.serviceWorker()`）在 runtime mount 之前不含 `pixi.js`。
    - legacy 在線上仍可正常顯示。
    - 注意：`pwa/sw.js` 不在 `npm run lint` 範圍內（INFRA-104），改 `sw.js` 時要手動檢查。
    - 技術設計 §12.1 與 §12.2 更新：service worker precache 的 poster 素材與 Pixi 不算首頁載入。
    - lint、test、e2e、`ps242:manifest -- --check`、`ps243:assets -- --check` 通過。
  - 版本：`npm run bump -- patch`。
  - 依賴：`PS-211`、`PS-211B`
  - In progress（2026-10-20）。
  - 完成（2026-10-20，v1.31.6）：
    - `sw.js`：SHELL 移除 legacy 圖片，加入 22 個 V2 poster 檔案與 `./vendor/pixi.js`。install 時以 `REVALIDATE_ON_INSTALL` 篩出圖片與 Pixi，改用 `new Request(path, { cache: 'no-cache' })`。
    - 技術設計 §12.1、§12.2 更新。
    - 測試：
      - `tests/unit/ps211aPrecache.test.js`（5 項）：從程式碼推導 22 個檔案、排除 legacy、加入 Pixi、install 時重新驗證、§12.1 的靜態 import 圖；以舊的 `sw.js` 執行時其中 3 項失敗。
      - `tests/e2e/sw-precache.test.js`（4 項）：
        - 離線且素材／Pixi 網路請求被擋下時，雨天＋rest 的 poster 完整、runtime ready（以舊的 `sw.js` 執行時，雨天特效載入失敗）；
        - 首頁上頁面請求 `pixi.js` 的時間晚於 DOMContentLoaded，且不早於 runtime 進入 loading（在 `app.js` 加上提早的 import 時會失敗）；
        - legacy 在線上照常顯示 idle-window 背景；
        - 沒有 Orbit Window 的頁面不由頁面請求 Pixi。
    - e2e 注意：`context.setOffline(true)` 擋不到 service worker 自己的請求，要另外以 `context.route` 擋下，才能證明檔案來自預先快取。
    - `pwa/sw.js` 不在 `npm run lint` 範圍內（INFRA-104），以 `node --check` 與加上 service worker globals 的 eslint 手動檢查過。
    - 獨立 review（396f9c5）：所有驗收條件達成；模擬改版（v1 → v2，關掉伺服器後重新整理）確認首頁與完整世界在 100%、rest、雨天下都完整、runtime ready。依其 P3 補強：e2e 改為 100% 進度（7 件家具都實際顯示）、legacy 測試改在 service worker 控制下執行、單元測試釘住「狀態都是字面值、沒有程式碼設定 facing」的前提、文件用詞。Safari／iOS 未驗證（環境沒有 WebKit）：若 Safari 忽略 `Request.cache`，只是退回原本的行為。
    - 範圍外的既有問題記為 INFRA-105（需核准）。

- [x] **PS-211B** 新場景畫完前隱藏 canvas；首頁 → 空間沿用 Pixi app
  - 規格：[`docs/ps-211-asset-preload-cache-proposal.md`](docs/ps-211-asset-preload-cache-proposal.md) §4.2、§4.4、§5 B。使用者 2026-10-20 核准，包含沿用 Pixi app 的最佳化。
  - 驗收條件：
    - `.orbit-window:not(.is-runtime-ready) .orbit-window-canvas` 為 `visibility: hidden`：新場景畫完、`is-runtime-ready` 加上之前，canvas 不可見，畫面顯示新狀態的 DOM poster（技術設計 §9.2）；有測試。
    - 首頁 → 空間 → 首頁的過程中，Pixi `Application` 只建立一次（以假的 Pixi 計數）；任何時刻最多一個 Application，離開時仍會正確 release／destroy。
    - 既有的 runtime lifecycle、context lost／restored、e2e 的 canvas 數量與尺寸檢查通過。
    - lint、test、e2e、`ps242:manifest -- --check`、`ps243:assets -- --check` 通過。
  - 版本：`npm run bump -- patch`。
  - 依賴：`PS-211`
  - In progress（2026-10-20）。
  - 完成（2026-10-20，v1.31.5）：
    - `style.css`：`.orbit-window:not(.is-runtime-ready) .orbit-window-canvas { visibility: hidden; }`。
    - `pixiSceneRuntime.js`：`createDeferredRuntimeDestroyer()` 新增 `hold()`。`router.js` 載入 lazy 路由期間持有 hold，排程中的銷毀會等到路由畫完；沒有頁面 `retain()` 時，最後一個 hold 釋放即銷毀。延遲仍是 0 ms，登出仍用 `destroyNow()`。`mount()` 與 context 恢復時，先 `app.render()` 畫出新場景，再加上 `is-runtime-ready`。
    - Codex review（b9e56fa）的兩個 P2 據此修正：原本的 2 秒交接在 lazy import 超過 2 秒時仍會重建；`is-runtime-ready` 加上時，沿用的 canvas 在下一個 tick 前仍是舊畫面。
    - 測試：`personalSpacePixiRuntime.test.js` 三項（hold 期間保留、無人接手時銷毀一次；假 Pixi 只建立一個 Application；加上 `is-runtime-ready` 前先畫）；`flows.test.js` 的 runtime 路由 e2e 加上 Application 相同與 canvas `visibility` 的檢查（拿掉 CSS 規則或 router 的 hold 時都會失敗）。
    - 注意：reduced motion 的樣式讓每個元素都有極短的 transition，`visibility` 的計算值會延後一個 frame 才改變；e2e 讀取時暫時關掉 canvas 的 transition。

- [x] **INFRA-103** `lint` script 的 glob 加上引號，讓 eslint 檢查所有檔案
  - 問題（AI-204B 獨立 review 發現，2026-10-19 確認）：`package.json` 的 `"lint": "eslint pwa/js/**/*.js tests/**/*.js"` 沒有引號。npm 用 `sh` 執行，`**` 等同 `*`，所以 `npm run lint`（含 CI）只檢查 `pwa/js` 下剛好兩層的 37 個檔案與 `tests/*/*.js`；`pwa/js` 第一層的 22 個檔案（`app.js`、`storage.js` 等）與更深的 V2 模組都沒有被 lint。
  - 方向：改成 `eslint 'pwa/js/**/*.js' 'tests/**/*.js'`，由 eslint 自己展開。2026-10-19 以加引號的 glob 執行，目前所有檔案都通過，不需要另外修程式碼。
  - **修改既有設定（CI 執行的 script），需使用者核准**。
  - **2026-10-20 使用者核准。** In progress（2026-10-20）。
  - 完成（2026-10-20）：`"lint": "eslint \"pwa/js/**/*.js\" \"tests/**/*.js\""`。用雙引號而不是單引號，Windows 的 `cmd` 也能由 eslint 自己展開。`npm run lint` 檢查的檔案由 110 個增加到 176 個，全部通過，不需要修改程式碼。範圍是 `pwa/js` 與 `tests` 下的 `.js`；`pwa/sw.js`、`pwa/server.cjs`、`scripts/*.mjs`、`tests/perf/*.mjs` 與設定檔仍不在範圍內（見 INFRA-104）。

- [x] **PS-211** 為 personal space 新增常用資產 preload / cache 策略
  - 目標：降低切換頁面或切回 personal space 時重新顯示圖片的等待感
  - 範圍：`pwa/js/personalSpace/`、service worker / asset loading 相關模組、相關測試或文件
  - 完成條件：目前常用場景素材可預載或快取，window view 與主要家具切頁後不再明顯延遲出現
  - 備註：應在主要場景與資產集合較穩定後再做，避免過早優化 placeholder 階段的載入策略
  - In progress（2026-10-19）：提案（Mode A：文件與手動量測腳本，不改 app 程式碼）。本任務寫於 Personal Space V2 之前，先在真實瀏覽器量測 V2 目前切頁、首次載入與改版後的等待，再決定範圍；可能涉及 service worker 快取方式（部署行為），核准前不實作。
  - 提案（2026-10-20）：[`docs/ps-211-asset-preload-cache-proposal.md`](docs/ps-211-asset-preload-cache-proposal.md)（經 Codex 四輪與獨立 review 後改寫）。量測結果：
    - 同一次使用中切頁已沒有等待（V2 與 legacy 都是 0 網路請求）。
    - 仍會等的：改版後第一次載入時，若 HTTP cache 沒有素材的副本（限速下 poster 晚 2–4 秒；是否發生取決於 GitHub Pages 的 ETag 是否隨部署改變，尚未驗證）；狀態第一次改變時（新圖片 0.4–1.0 秒，期間 canvas 顯示舊房間）；SHELL precache 1.99 MB V2 用不到的 legacy 圖片。
    - 建議改寫範圍並拆成 PS-211A（SHELL 改放 poster 會用到的 22 個 V2 檔案，建議 A3，屬部署行為需核准）、PS-211B（新場景畫完前隱藏 canvas）、PS-211C（只在選 A2 時需要）；跨版本長期快取暫緩（提案 §7）。
  - 完成（2026-10-20）：提案 #185 合併；使用者核准 A3 ＋P、PS-211B（含沿用 Pixi app）；實作移到 `PS-211A`、`PS-211B`，長期快取記為 `PS-211D`。

- [x] **AI-204B** 實作共用的 Companion 文案表（AI-204 核准的規格）
  - 規格：[`docs/ai-204-companion-dialogue-proposal.md`](docs/ai-204-companion-dialogue-proposal.md) §5。使用者 2026-10-19 核准：文字 W-A（首頁小卡目前的 8 句），COMPANION 小卡最多兩行（L2，只套用在 `[data-orbit-companion]`），夥伴名稱統一為「Orbit 夥伴」。
  - 驗收條件（提案 §7）：
    - 程式碼中只有一份 Companion 文案表；首頁小卡、toast、完整頁面的小卡、dock 與詳細資訊面板都從它取字；
    - 8 個 key 的文字與 W-A 完全相同；
    - 同一份 snapshot，各位置顯示相同的台詞，夥伴名稱都是「Orbit 夥伴」；
    - 320、360、390、414、1024 px 寬度與 200% 縮放下，8 句在小卡上完整顯示，不被截斷；專案小卡的階段文字維持單行；PS-243 的 e2e 通過；
    - lint、test、e2e、`ps242:manifest -- --check`、`ps243:assets -- --check` 通過。
  - 版本：`npm run bump -- patch`。
  - 依賴：`AI-204`
  - In progress（2026-10-19）。
  - 完成（2026-10-19，v1.31.4）：新增 `pwa/js/personalSpace/v2/content/companionDialogue.js`（`COMPANION_NAME`、凍結的 `COMPANION_DIALOGUE`、`getCompanionDialogue()`，未知 key 回到 `companion.observe`）；`ui/orbitWindow.js` 與 `pages/personalSpaceV2.js` 刪除各自的文案表與名稱，改從共用模組取字；telemetry 的 `interactionKey` 允許清單改用 `COMPANION_DIALOGUE_INTERACTION_KEYS`；L2 只套用在 `[data-orbit-companion]` 的台詞；`sw.js` 的 `SHELL` 加入新模組。
    - 測試：`tests/unit/ai204CompanionDialogue.test.js`（8 項；只加入共用模組、不改呼叫端時，telemetry 清單、唯一來源與各畫面一致的測試會失敗）；`tests/e2e/companion-dialogue.test.js`（6 種寬度／縮放，首頁與「空間」頁；拿掉 L2 規則或句子超過兩行時會失敗）。
    - 獨立 review（Codex 無 finding）：P2 跨畫面測試原本沒有從同一份輸入建立首頁、也沒有檢查提示文字，已補上；P3 e2e 的行數改為量不截斷時的自然行數、`空間` 頁也量、文件用詞修正。另發現 `lint` script 的 glob 沒有加引號，CI 只檢查 `pwa/js` 下剛好兩層的檔案，見 `INFRA-103`。

- [x] **AI-204** 統一 Companion 台詞文案（提案）
  - 問題（AI-203 盤點時發現）：8 個 Companion 台詞 key 在 `pwa/js/personalSpace/v2/ui/orbitWindow.js` 與 `pwa/js/pages/personalSpaceV2.js` 各有一份文字，其中 7 個不同（`companion.goal.gentle-reminder` 已在 AI-203B 統一）。
  - 方向：收斂成一份文案表，兩處共用；文字由使用者選定。`companion.goal.gentle-reminder` 已在 AI-203B 決定。
  - In progress（2026-10-19）：提案 [`docs/ai-204-companion-dialogue-proposal.md`](docs/ai-204-companion-dialogue-proposal.md)（Mode A，只寫文件，經 Codex 與獨立 review 後改寫）。建議新增共用文案模組，文字採首頁小卡版（W-A），COMPANION 小卡改為最多兩行（L2）：目前小卡是單行截斷，常見寬度下兩版文字幾乎都只顯示半句，點擊後的 toast 在窄手機上也會超出畫面。順帶發現夥伴名稱也不一致（首頁一律 `Orbit Guide`，完整頁面「Orbit 夥伴」）。
  - **2026-10-19 使用者核准**：W-A（首頁小卡版文字）＋L2（COMPANION 小卡最多兩行），夥伴名稱一併統一為「Orbit 夥伴」。提案 §5 的共用模組就是本任務原本的方向（一份文案表、兩處共用）。下一步：比照 AI-203，AI-204（提案）移到 Done，另立 AI-204B 依提案 §5、§7 實作。
  - 完成（2026-10-19）：提案 #181 合併，使用者核准 W-A＋L2＋夥伴名稱；實作移到 `AI-204B`。

- [x] **INFRA-102** e2e 失敗時上傳 Playwright 的 test-results
  - 問題：2026-10-19 CI 上 `tests/e2e/flows.test.js` 的 Focus 提前結束測試（:175、:189）偶發 `Test timeout of 15000ms exceeded`，與 PR 內容無關，本機無法重現；CI 沒有上傳 artifact，看不到卡在哪一步。
  - 範圍（使用者 2026-10-19 核准）：`.github/workflows/ci.yml` 的 e2e job 在失敗時以 `actions/upload-artifact` 上傳 `test-results/`（截圖與 error-context）；不改測試、Playwright 設定與部署流程。保留 7 天是實作時的選擇（預設 90 天）。
  - 完成條件：e2e 失敗時，該次 workflow run 有可下載的 artifact；成功時不上傳；其他 job 不變。
  - 完成（2026-10-19）：e2e job 新增 `if: failure()` 的 `actions/upload-artifact@v4` 步驟（`playwright-test-results`，`test-results/`，保留 7 天，沒有檔案時略過）。未改 Playwright 設定（`screenshot: 'only-on-failure'` 與 error-context 是既有輸出）。失敗路徑尚未實際觸發，下一次 e2e 失敗時確認 artifact 存在。限制：沒有 trace（要加需改 Playwright 設定，另行核准）；CI `retries: 1` 下第一次失敗、重試通過的 run 是綠的，不會上傳。

- [x] **PS-247** 椅子右扶手與一個腳輪畫在書桌邊櫃之上
  - 問題（PS-245 誠實評估記錄）：3D 中椅子的右扶手與一個腳輪位於書桌邊櫃後方，但椅子的 PNG（z 30）疊在書桌（z 24）之上，所以這兩部分畫在邊櫃前面，約 10 px。PS-244 起既有。
  - 方向：渲染椅子時把書桌設為 holdout（只擋住相機、不投影、不出現、不描邊），讓被擋住的部分在椅子 PNG 中透明；書桌與椅子都在 25% 階段出現且位置固定（PS-246），所以兩者總是同時存在。
  - 範圍：`art-pipeline/ps244-blender/scene.py`（`PROP_OCCLUDERS`）、`render_pack.py`、重新渲染並處理素材（`process_pack.py --write-runtime`）、`ps242`／`ps243` gate、`ps243AssetBudget.test.js` 的位元組數。
  - 完成條件：五階段預覽中椅子的右扶手與腳輪不再畫在邊櫃之上；被擋住的部分沒有殘留的描邊；其他家具不變；`ps242:manifest -- --check`、`ps243:assets -- --check`、placement 與預算測試通過。
  - 完成（2026-10-19，v1.31.3）：`scene.py` 新增 `PROP_OCCLUDERS`（`office-chair` ← `corner-desk`）；`render_pack.py` 在椅子的渲染中把書桌換成 Holdout 材質並關掉陰影、彈射與描邊。用材質而不是物件層級的 `is_holdout`，是因為 Freestyle 不把 holdout 物件納入可見性判斷，被擋住的邊仍會被描線（第一版實測出現殘影）。只重新渲染椅子；其他家具的重新渲染只有取樣雜訊差異，保留原本的素材。椅子寬度 8.854% → 6.25%。

- [x] **HW-113** 今日計畫的日期與 effective date 對齊
  - 問題（AI-203 盤點時發現）：今日計畫存成 `{ date, taskIds }`，`date` 是日曆日；Sessions 與 V2 快照用 `newDayHour` 切日。`saveDailyPlan()` 在午夜後儲存會把整份舊計畫蓋上新日期。vertical slice §7.1 要求兩者對齊。
  - 影響：Main Quest 的行動目標、首頁今日計畫、AI-203B 的提醒（目前以「00:00 到 `newDayHour` 不提醒」迴避）。
  - 完成（2026-10-19，[#180](https://github.com/yoyoCadence/Orbit/pull/180)，v1.31.1）：`getDailyPlan()`／`saveDailyPlan()` 改用 `effectiveToday(newDayHour)`（預設 5 點，與 `dayCycle.eToday()` 相同）；新增 `storage.currentDailyPlan()`，app 開著跨過 `newDayHour`、day watcher 尚未重設時，`addToDailyPlan`／`removeFromDailyPlan` 與首頁拖曳排序從空的計畫開始；`dayCycle` 的換日改為重新讀取計畫，不再寫入空的計畫，避免清掉換日前一分鐘內加入的任務。AI-203B 的「00:00 到 `newDayHour` 不提醒」是已核准的驗收條件，未修改（設定頁只提供 0–8 點，不會與 12:00–14:00 重疊）。
  - 已知限制：舊版在 00:00 到 `newDayHour` 之間存下的計畫帶的是隔天的日曆日。升級後到 `newDayHour` 之前它不會顯示，這段時間的編輯會從空的計畫開始；若都沒有編輯，`newDayHour` 之後會顯示一次。舊紀錄沒有時間，無法精確轉換。
  - 另外發現（未處理）：Tour 把教學任務加入計畫後只從記憶體移除，儲存中仍留著 `tour-task`。

- [x] **AI-203B** 實作 Companion `remind`（AI-203 核准的規格）
  - 規格：[`docs/ai-203-companion-remind-proposal.md`](docs/ai-203-companion-remind-proposal.md)。使用者核准的選項：目標來源 A（今日計畫中符合 `isMainQuestTaskEligible()` 的任務）、G1（有 Session 的日期少於 3 天不提醒）、M1（Momentum 不變）、F4（只在本地時間 `[12:00, 14:00)` 提醒）、D2（靜態 fallback 的 `remind` 動畫只播一次）。
  - 台詞：`companion.goal.gentle-reminder` 在 `ui/orbitWindow.js` 與 `pages/personalSpaceV2.js` 都改為「你選擇的目標還在這裡，準備好時再開始。」
  - 驗收條件：提案 §8 中適用於 A、G1、F4、D2 的各條（不含「選 F3 時」）。
  - 範圍：`pwa/js/personalSpace/v2/viewModels.js`（推導 `missedPatterns`，取代 `coreState.missedPatterns`）、首頁小卡與完整頁面的時段計時器與 `visibilitychange`、`pwa/assets/style.css`（D2）、相關測試；`companionEngine.js` 不改。
  - 版本：`npm run bump -- minor`（新行為）。
  - 依賴：`AI-203`
  - 完成（2026-10-19，#177，v1.31.0）：`viewModels.selectRemindGoals()` 從今日計畫推導 `missedPatterns`（A、G1、F4、日曆日等於 effective date、今天尚未推進）；新增 `remindWindow.js`，首頁小卡與完整頁面在 12:00／14:00（過夜則隔天 12:00）與回到前景時重新判斷，unmount 時取消；重新判斷時保留打開的詳細資訊面板與鍵盤焦點（不捲動頁面）；D2 的 CSS；`companionEngine.js` 與 Momentum 不變，不寫入 state。

- [x] **PS-246** V2 家具不應套用舊 16:9 相機的位置覆寫
  - 問題（PS-244 審查時發現）：V2 直接採用遷移自 legacy idle window 的 `idleWindowLayouts[*].placements` 與 `placedItems`。它們的 id 與 V2 家具相同，但座標屬於舊的 16:9 left／center／right 相機，家具因此離開房間中對應的位置。
  - 提案與決定：[`docs/ps-246-v2-placement-overrides.md`](docs/ps-246-v2-placement-overrides.md)（#171）；使用者 2026-10-18 核准方案 A、A1、不建立 PS-246B、S1。
  - 驗收條件（提案 §8）：
    - V2 state 中有 legacy 覆寫時，8 件家具的 placement 與 `PROP_DEFINITIONS` 完全相同，小卡與完整頁面都一樣；
    - `world.idleWindowLayouts`、`world.placedItems` 與 legacy 的 `personal-space-state` 在載入、儲存、Edit Mode 進出之後不變；
    - Edit Mode 不列出、不調整、也不清除 legacy 項目；空狀態顯示說明文字；
    - 切回 legacy runtime 時，legacy 場景仍顯示原本的擺放；
    - lint、test、e2e 通過。
  - 完成（2026-10-19，#176，v1.30.1）：V2 的 `placements` 固定為 `{}`；Edit Mode 只顯示說明；移除不再使用的編輯程式碼與樣式；technical design §7.2 改為 S1；回歸測試涵蓋 view model、store 儲存與載入、Edit Mode 進出。

- [x] **AI-203** Companion `remind` 的資料來源與頻率提案（Mode A，只產出規格）
  - 現況（AI-201 盤點時發現）：`companionEngine.js` 只有在 Low Momentum 且 `missedPatterns` 含使用者選定目標時才回傳 `remind`，但 `viewModels.js` 讀取的 `coreState.missedPatterns` 沒有任何寫入點，所以這個狀態在 production 永遠不會出現。
  - 交付物：一份提案，決定「使用者選定目標」的資料來源（Goals 頁的目標或 V2 state 的新欄位）、`missedPatterns` 的計算方式，以及 bounded remind 的頻率上限與冷卻規則
  - 完成條件：提案經使用者核准；核准後才建立實作任務 `AI-203B`，並把核准的規則寫成它的驗收條件
  - 對應 roadmap：Phase 2
  - In progress（2026-10-18）：提案 [`docs/ai-203-companion-remind-proposal.md`](docs/ai-203-companion-remind-proposal.md) 已完成（依獨立 review 改寫），**等待使用者核准**。
    - 盤點結果：沒有「目標」資料模型（`goals` 已由 `tasks` 取代，Goals 頁是完成紀錄）。建議以今日計畫中符合 Main Quest 資格的任務作為使用者選定的目標。
    - review 修正：沒有 Session 的新使用者 Momentum 是 `low`，所以需要「歷史不足不提醒」；今日計畫用日曆日、Sessions 用 `newDayHour`，且午夜後儲存會把舊計畫改成新日期，所以只用首頁顯示的計畫，並在 00:00 到 `newDayHour` 之間不提醒。
    - 待另立：今日計畫的日期模型與 effective date 對齊（影響 Main Quest 與首頁）；8 個 Companion 台詞在兩個檔案的文字統一。
    - 待使用者決定：目標來源（A／B）、歷史不足（G1／G0）、Momentum（M1／M2）、頻率（F4 每日固定時段，建議／F3／F1／F2）、靜態 fallback 動畫（D2／D1）、台詞，以及是否另立上面兩個任務。
  - 完成（2026-10-18）：提案 #172 合併，使用者核准全部建議；實作移到 `AI-203B`。

- [x] **PS-245** Blender 工作站精細化（使用者要求「精細模型」）
  - 目標：在 PS-244 的同一管線上提高模型與房間細節，讓小卡尺寸也看得出材質與結構。
  - 範圍：家具真實結構（倒角、桌腳與走線槽、五爪腳與扶手、螢幕外殼與支架、鍵帽、滑鼠、桌面小物）；房間細節（吸頂燈或燈具、門、百葉窗、踢腳板、地毯、插座、牆面掛畫、程序化木紋）；檢討相機取景讓家具在 Orbit Window 小卡上更大。
  - 不含：主角與 Companion 的 3D 化（範圍大、會推翻 PS-242 已核准的像素角色，需使用者另行決定）。
  - 完成條件：五階段預覽在 100% 與小卡尺寸都通過目視 QA；`ps242`／`ps243` gate 與預算通過；placement 測試通過。
  - 依據：使用者 2026-10-17 的原始需求「用 blender 的精細模型去完善『空間』分頁」，PS-244 交付一致性後接續處理。本任務由 Backlog 直接進入 In Progress，沒有經過 Next。
  - 完成（2026-10-18，v1.30.0）：
    - `scene.py` 新增 `Builder.tube`／`panel`／`screen`、numpy 繪製的螢幕 UI，以及木紋與軟木材質。
    - 8 件家具都已補上真實結構：倒角、桌腳與走線槽、五爪腳與扶手、螢幕外殼與支架、鍵帽、滑鼠、桌面小物。
    - 房間加入：壁燈（取代吸頂燈：天花板是切掉的，吸頂燈會懸空）、捲簾與窗簾、地毯、插座、時鐘、護牆框線板、木紋。
    - 壁燈不投影，避免在自己的光暈裡留下暗影。
    - 相機與角色寬度不變。
  - 範圍內刻意不做：
    - **門**：左牆在畫面上只占約 6% 寬，看不到。
    - **牆面掛畫**：後牆空白處保留給 HW-105 成就相框（DOM 疊層），掛畫會與它搶位置。
    - **重新取景**：改相機必須重新校準角色比例並更新所有 placement，也會讓 PS-246 的舊座標問題更複雜。改用地毯讓前景有落點。
  - 驗證：
    - `ps242:manifest -- --check`、`ps243:assets -- --check` 通過。
    - 素材大小：首屏與完整場景的位元組數見 CHANGELOG。
    - 目視 QA：五階段預覽在 100% 與小卡尺寸（360 px 寬）都看過。
  - 誠實評估：
    - 地板留白仍偏多。
    - 角色仍是像素 sprite，是畫面中最粗糙的部分；是否 3D 化需使用者決定。
    - 椅子右扶手與一個腳輪在 3D 中位於邊櫃後方，卻畫在書桌之上。這是 PS-244 起既有的深度誤差，面積約 10 px；已由 PS-247（v1.31.3）修正。

- [x] **PS-244** 以 Blender 預渲染 Formal Workstation 環境素材（房間＋8 件家具×5 階段）
  - 目標：用同一個 Blender 場景與固定相機重做「空間」分頁的房間背景與 8 件 Workspace Upgrade 家具，修正目前繪製房間＋舊像素家具混用造成的風格、透視、比例與接觸陰影不一致。
  - 範圍（2026-10-17 使用者核准方向）：Blender 預渲染、插畫感 toon 風格、一次交付完整工作站一套；runtime 仍為 Pixi，不新增 3D runtime、不變更 JS 預算；主角與 Companion 手繪 sprite 不重做，以 1.7 m 比例假人校準相機讓角色比例一致。
  - 產出：`art-pipeline/ps244-blender/` 可重現的 bpy 腳本、provenance 與 placement 紀錄；`pwa/assets/personal-space/v2/workspace/` 新背景與透明家具；`assetManifest.js` 改用由 3D 投影計算的 placement；legacy idle-window 素材保留不刪。
  - 完成條件：五個專案階段的合成預覽通過目視 QA；`npm run ps242:manifest -- --check`、`npm run ps243:assets -- --check` 與資產預算測試通過；e2e 通過。
  - 完成（2026-10-18，v1.29.0）：`art-pipeline/ps244-blender/`（`scene.py`、`render_pack.py`、`process_pack.py`、`model-manifest.json`、`placements.json`、五階段預覽）；新背景 `building-formal-workstation-room-v2.webp` 與 `workspace/props/*.png`；相機 `building-workspace-v2`；角色寬度 24／13；成就相框移到 `top:20% left:47%`。
  - 驗證：`ps244WorkspacePlacements.test.js`；`ps242:manifest -- --check`、`ps243:assets -- --check` 通過；首屏 −34%、完整場景 −29%；五階段預覽目視 QA 通過。
  - 誠實評估：這版解決的是一致性（同一相機、同一材質、陰影正確），模型本身仍是低面數的乾淨幾何，房間地板留白偏多。精細化另立 `PS-245`。

- [x] **BUG-112** HW-106／HW-107／HW-110 的 review 後續修正（隱私競態與同步狀態）
  - 問題（PR #162–#164 Codex review）：位置定位進行中按「清除」或關閉，晚到的座標仍被寫回；麥克風權限請求進行中再按按鈕會再要求一次麥克風、無法取消；連線恢復同步在 Session 補傳仍在佇列時就顯示「✓ 已更新」，且可能與啟動同步同時執行而重複補傳。
  - 修正方向：以 request 序號讓清除／關閉作廢進行中的定位；權限請求期間再按即取消；遠端載入回傳補傳完成的 promise，只有佇列清空才顯示已同步；所有遠端載入經同一入口序列化。
  - 完成（2026-10-18，v1.28.2）：`settings.js` 以 `_placeRequestSeq` 作廢被清除／關閉的定位；`focusTimer.js` 新增 `ambientPending`；`app.js` 以 `_loadRemote()` 序列化遠端載入並以 `_reportSyncResult()` 依實際佇列回報；`storage.loadFromRemote()` 回傳 `{ backfilled }`。新增 7 項回歸測試，修正前 6 項失敗。

- [x] **BUG-111** Service worker 預快取漏列模組，更新後離線無法啟動
  - 問題：`sw.js` 的 `SHELL` 漏了 5 個啟動必載模組（含 v1.26–v1.28 新增的 `network.js`、`ambientNoise.js`、`placeContext.js`、`placeHint.js`）與 5 個舊版 Personal Space 延遲模組；更新後第一次離線開啟時模組圖無法執行（PR #163、#164 Codex review 指出）。
  - 修正：補齊 `SHELL`，並新增走訪實際 import 圖的測試，讓日後漏列直接讓 CI 失敗。
  - 完成（2026-10-18，v1.28.1）：`SHELL` 補上 10 個模組；`serviceWorkerShell.test.js` 從 `app.js` 走訪 static／dynamic import，要求全部預快取且每個 `SHELL` 項目都存在。修正前測試列出 10 個遺漏。

- [x] **HW-107** Location context mode
  - Goal: support optional coarse context labels such as home / work / outside for task suggestions.
  - Scope: privacy-first local-only geolocation prompt, coarse saved labels, no precise coordinate sync.
  - Acceptance: user can opt in, assign current place to a label, and see context-aware task hints.
  - 完成（2026-10-17，v1.28.0）：設定頁新增 opt-in 的「位置情境（實驗）」：可把目前位置設為「家」或「公司」並清除；首頁在啟用且有保存位置時顯示「📍 在家／在公司／在外面 · 適合：…」，依既有任務欄位（taskNature、impactType、category）挑最多 3 個任務，永不建議娛樂。新增 `platform/placeContext.js` 與 `ui/placeHint.js`。
  - 隱私：只在本機依 owner 保存使用者指定的粗略座標（3 位小數，約 110 公尺），不上傳、不同步；即時位置只用於比對、不保存；未啟用或沒有保存位置時完全不呼叫定位；首頁 10 分鐘內只定位一次。
  - 驗證：`placeContext.test.js`（15 項）、`placeContextSettings.test.js`（6 項）；e2e 41/41。位置與任務的對應規則是第一版假設，需實際使用後調整。

- [x] **HW-106** Ambient noise focus signal
  - Goal: use microphone volume level as an optional focus-environment signal, not as recording.
  - Scope: permission-gated Web Audio volume meter, no audio persistence, UI states for quiet / normal / noisy.
  - Acceptance: focus mode can show a live ambient state and stops microphone tracks when leaving the view.
  - 完成（2026-10-17，v1.27.0）：Focus 畫面新增使用者主動開啟的「偵測環境音」，即時顯示安靜／一般／吵雜；新增 `platform/ambientNoise.js`（只讀 RMS 音量，無 MediaRecorder、不保存不上傳）。結束、略過、倒數完成、縮小與 App 進入背景都會停止所有麥克風 track，權限對話框期間離開畫面也會在取得後立即關閉。
  - 驗證：`ambientNoise.test.js`（7 項）與 `focusAmbient.test.js`（9 項），移除縮小／背景停止呼叫時對應測試失敗；e2e 41/41。門檻為未校正的相對值，真機上不同麥克風的分界需再觀察。

- [x] **HW-110** Offline action queue and sync hints
  - Goal: make offline task completion feel intentional and visible.
  - Scope: local pending-action queue UI, sync status messaging, reuse existing storage bridge patterns; no schema migration.
  - Acceptance: user can complete tasks offline and see a clear pending-sync state when connection returns.
  - 完成（2026-10-17）：沿用既有 owner-scoped pending sidecar（Sessions、Session 刪除、tasks、profile、Energy），新增唯讀的 `storage.getPendingSyncSummary()` 與 `platform/network.js`。離線時同步列顯示「📴 離線中 · N 筆待同步」並在每次本機寫入後更新數量；啟動同步因離線失敗時改顯示離線狀態而非一般錯誤；連線恢復後立即推送並重新整理，不必等下次開啟 App。遊客模式不顯示同步提示。
  - 驗證：`offlineSyncHints.test.js`（9 項）與 `appBootSequence.test.js` 新增 6 項；v1.26.0。
  - 設計：連線恢復的同步刻意不呼叫 `authOperationGuard.begin()`（會取消進行中的 `loadAndStart()`），改在每個 await 後確認 session 未變；只有在同步曾失敗或曾離線時才重試；有輸入框聚焦時不重新 render 頁面。未修改 schema 或同步協定。

- [x] **BUG-109** Email local-part 超過 30 字元時 Supabase signup 失敗
  - 目標：讓合法但 `@` 前綴超過 30 字元的 email 能完成註冊，同時維持 profile `name` 的 30 字元限制。
  - 根因：production 的 `handle_new_user()` 以 `split_part(NEW.email, '@', 1)` 建立 profile 名稱，未截斷即寫入受 `profiles_name_check` 約束的欄位，Auth 因 trigger exception 回傳 `500 Database error saving new user`。
  - 範圍：提出並核准 migration 後修正 signup trigger，補長 email 整合測試；此項涉及 Auth／schema，不納入 BUG-108 的 Service Worker hotfix。
  - 完成（2026-10-17，repo 部分，經使用者核准；production 套用另列 `BUG-109A`）：新增 `pwa/db/013_signup_profile_name.sql`，只把 `handle_new_user()` 的名稱來源包進 `left(..., 30)`，其餘與 004 相同。實際範圍比原記錄大：Google OAuth 顯示名稱超過 30 字元也走同一條失敗路徑。
  - 驗證：本機 PostgreSQL 16.15（stub `auth.users`＋001＋004）以 `tests/database/bug109.test.sql` 重現 `profiles_name_check` 失敗；套用 013 後 6 項檢查全過且 rollback 後 0 列。`tests/unit/signupTriggerSql.test.js` 鎖住 migration 與 004 只差 `left(..., 30)`。套用步驟與回滾見 [`docs/bug-109-signup-name-truncation.md`](docs/bug-109-signup-name-truncation.md)。

- [x] **PRO-014O** Cached-user 啟動路徑不保證 refresh Pro entitlement projection
  - 現況（`PRO-014M` 實作時發現）：`pwa/js/app.js` 的 `init()` 有本機 user 快取時走背景同步 `getSession()` → `db.loadFromRemote()` → `loadStateFromStorage()`，這條路徑**沒有**呼叫 `db.refreshProEntitlement()`。refresh 只在 `loadAndStart()` 內執行，而回訪使用者是否進入 `loadAndStart()` 取決於 `SIGNED_IN` 事件是否搶在 `getSession()` resolve 之前（BUG-106 記錄的同一個 race），沒有保證。
  - 影響：`legacy` source 下無影響（refresh 直接 no-op）。切到 `server` 後，回訪使用者的 projection 可能長期不更新；超過 `SNAPSHOT_TTL_MS`（24 小時）即 fail closed，付費／試用使用者會失去 Pro，直到某次啟動剛好走到 `loadAndStart()` 或重新登入。
  - 範圍：cached-user 背景同步成功後，以同一個 `authOperationGuard` owner 檢查補上 refresh；在 `tests/unit/appBootSequence.test.js` 鎖住兩條啟動路徑都會 refresh。不涉及 RPC／schema，但屬 entitlement 啟動流程，實作前先附上變更說明
  - **擋 `PRO-014H`**：cutover 前必須完成
  - 依賴：`PRO-014B`
  - 完成（2026-10-17，v1.25.5，經使用者核准）：cached-user 背景同步成功後，以同一個 `authOperationGuard` owner 檢查呼叫 `db.refreshProEntitlement()`，順序與 `loadAndStart()` 相同（拉遠端 → refresh → 更新畫面）；離線時不 refresh，保留 grace window。legacy source 下為 no-op，production 行為不變。
  - 驗證：`tests/unit/appBootSequence.test.js` 新增 4 項（快取分支 refresh 與順序、離線不 refresh、SIGNED_IN 先到只 refresh 一次、refresh 期間登出不宣告同步），移除修正時對應 2 項失敗。`PRO-014H` 的這項前置已解除。

- [x] **BUG-110** 註冊成功後直接登出，登入按鈕維持 disabled
  - 目標：同一個 App session 內完成註冊後直接登出，切回登入 tab 並填妥帳密時可以立即登入，不需重新載入頁面。
  - 根因初判：`authFlow.js` 的成功 signup 路徑把 `#auth-submit` 設為 disabled／「註冊中…」後交由 auth state change 啟動 App，但登出回到登入畫面時沒有重設 disabled 狀態；切換 tab 只更新文字。
  - 範圍：另案補 auth flow 回歸測試並重設表單 UI 狀態；不影響 BUG-108／PRO-014J 的「重新開 App 後第二次登入」production 驗收，也不修改 Supabase Auth 或 schema。
  - 完成（2026-10-17，v1.25.4，經使用者核准）：`showLoginScreen()` 在 listener 早退前重設 `#auth-submit` 的 disabled 與文字。實際範圍比初判大：任何一次成功的密碼登入後在同一頁面 session 登出都會卡住，不只註冊路徑。
  - 驗證：新增 `tests/unit/authFlow.test.js`（4 項），移除修正時登入／註冊後登出兩項失敗；未修改 `auth.js`、Supabase Auth 或 schema。

- [x] **PRO-014M** 開發者面板的 Pro 狀態切換支援 `server` source
  - 目標：`_devApplyPro()` 在 `server` source 下也能切換 Pro／試用／免費狀態
  - 現況（`PRO-014C` 實作時發現）：`pwa/js/pages/settings.js` 的開發者面板直接寫 `u.isPro` / `u.proExpiresAt` / `u.trialStartedAt`。`server` source 下這些欄位不再被讀，面板變成無效。
  - 範圍：改為寫入 owner-scoped projection（`writeProEntitlementSnapshot()`），或依當前 source 分派；僅開發者面板，不影響 production 路徑
  - 完成條件：兩種 source 下都能切換出付費／試用／免費三種狀態並被 `isProUser()` 正確反映
  - 備註：純開發工具、低風險，但缺了它就無法在裝置上人工驗證 `server` source 的行為 —— `PRO-014H` 的實機驗證會需要
  - 依賴：`PRO-014C`
  - 完成（2026-10-17，v1.25.3）：`_devApplyPro()` 依 entitlement source 分派。`server` 寫入與 legacy 覆蓋同形狀的 owner-scoped projection（付費＝終身、試用＝剩 14 天、免費＝非 active），`legacy` 行為不變；面板顯示目前 source。dev backup 存在時 `refreshProEntitlement()` 不覆寫模擬的 projection（與既有暫停 profile 上雲同一開關），「還原」一併清除 projection。
  - 驗證：新增 `tests/unit/proDevPanel.test.js`（12 項，真實 storage／proEntitlement）與 `proEntitlementGate.test.js` 的 refresh guard 回歸測試；移除實作時對應測試失敗。
  - 發現：(1) cached-user 啟動路徑不保證 refresh projection，cutover 後會讓回訪付費使用者在 24 小時後失去 Pro，已立 `PRO-014O` 並列為 `PRO-014H` 前置；(2) legacy 覆蓋在登入且連線時撐不過重新整理（`loadFromRemote()` 以遠端 profile 覆寫），屬既有行為，未變更。

- [x] **PLAT-201** 定義 `platform` adapters 在 PWA 與 future hybrid shell 的行為差異表
  - 目標：讓未來包成 native 時有清楚替換點
  - 對應 roadmap：Phase 5 準備
  - 完成條件：`pwa/js/platform/` 每個 adapter 一列，記錄 PWA 現況、未來 hybrid shell 的預期替換點、降級行為與相關高風險邊界；純文件，不修改 adapter 程式碼
  - 完成（2026-10-17）：新增 [`docs/platform-adapters.md`](docs/platform-adapters.md)，`pwa/js/platform/` 12 個模組各一列（8 個裝置能力 adapter＋4 個平台無關邏輯模組），記錄呼叫端、PWA 現況、不支援時的降級、hybrid 替換點與高風險邊界；另列出 9 類仍散落在 `platform/` 之外的平台能力與建議收斂順序（僅提案）。
  - 發現：`notifications.js`、`purchases.js` 與 `badge.js` 的 `scheduleLocalReminder()` 沒有呼叫端；`proofCapture.js` 的 `supportsProofCapture()` 未被使用（`sessionFlow.js` 以 inline 檢查取代）；`storageBridge` 為同步介面，是 hybrid 替換的最大決策點；`pages/home.js` 直接呼叫 `navigator.vibrate(50)` 繞過 `haptics.js`。

- [x] **DOC-201** 補一份 personal space state 流程說明文件
  - 目標：說明 `user.totalXP -> level -> unlock -> gold -> ownedItems -> scene` 的資料流
  - 對應 roadmap：Phase 2
  - 完成條件：新文件涵蓋 legacy 與 V2 兩條路徑的資料來源、計算位置（檔案／函式）、持久化 key 與同步邊界；內容以目前 `main` 的程式碼為準並可逐項對照
  - 完成（2026-10-17）：新增 [`docs/personal-space-state-flow.md`](docs/personal-space-state-flow.md)，逐項列出 runtime 選擇、共用 XP／level 上游、legacy 與 V2 的計算位置與寫入點、6 個實際 localStorage key 與 Supabase 同步邊界，並附 DevTools 對照指令。
  - 發現：兩個 runtime 都沒有寫入 `spentGold`／`ownedItems` 的程式碼（shop 只派送無 listener 的 purchase request，符合 V2 slice 的刻意延後）；V2 不依 `level` 解鎖場景；AGENTS.md §17 的重置指令使用了不存在的 key `orbit_personal-space-state`，已更正為實際的 storageBridge key 並補上 V2 key。

- [x] **AI-201** 建立 AI companion behavior layer 的 rule-based 狀態模型
  - 完成（2026-10-17，由 PS-236 涵蓋，未另建模組）：`pwa/js/personalSpace/v2/companionEngine.js` 的 `getCompanionReaction()` 已是 deterministic、presentation-only 的 rule-based 狀態模型，定義 `observe / approach / remind / congratulate / rest / work` 六個狀態，觸發優先序與 [`docs/personal-space-v2-vertical-slice.md`](docs/personal-space-v2-vertical-slice.md) 的 Companion 規格一致（project 完成 → progress reveal → recovery → 一般 Session → Strong／Peak Momentum → Low Momentum＋使用者選定目標 → observe），由 `tests/unit/personalSpaceV2ViewModel.test.js` 覆蓋。
  - 為什麼不另做：再建立一套平行的 behavior model 會讓 Companion 有兩個互相競爭的狀態來源，違反 AGENTS.md §6。
  - 發現：`remind` 分支依賴 `coreState.missedPatterns`，但目前沒有任何程式碼寫入該欄位，production 中 `remind` 不會被觸發；已另立 `AI-203` 追蹤。

- [x] **BUG-108** Service Worker 快取 Supabase Data API 舊回應
  - 完成（v1.25.2，PR [#152](https://github.com/yoyoCadence/Orbit/pull/152)，merge `55edfaf`）：Service Worker 只攔截同來源 GET；跨來源 Supabase Data API 不再呼叫 `respondWith()` 或進入 app cache，activate 會清除含舊 REST snapshot 的 `orbit-v1.25.1`。
  - Production 覆驗（2026-08-31）：全新帳號完成 trial 與 setup 後建立 13 個預設任務；重新開 App 第二次登入直接載入既有設定頁，未回到 setup。實際 network 記錄顯示 profile／tasks／sessions／energy GET 皆向 Supabase 回 HTTP 200。
  - Cache 證據：受 `sw.js` 控制的 production 頁面只有 `orbit-v1.25.2`；第二次登入後 104 筆 cache request 的跨來源數為 0，無 Supabase REST URL。
  - 範圍確認：未修改 Auth、Supabase schema／migration 或 entitlement source；測試帳號、auth session 與所有關聯列已刪除並逐表確認 0 殘留。完整證據見 [`docs/pro-014j-production-validation.md`](docs/pro-014j-production-validation.md)。

- [x] **PRO-014J** 合併並部署 `PRO-014C` 的 client
  - 完成（2026-08-31）：PR #150、#151、#152 已依序合併部署；最終 production commit `55edfaf` 的 GitHub Pages deployment 成功，PR #152 的 lint／test／E2E／build-check 四項 CI 全綠。
  - Trial／profile：首次註冊只呼叫一次 `start_trial()`；setup 只更新輸入欄位，名稱為 `Smoke152`，profile／entitlement 的 trial 起點未被重設。設定頁顯示「免費試用中」、15 天與版本 v1.25.2。
  - RPC 冪等：v1.25.0 的第一輪 production smoke 已對同帳號重複呼叫 `start_trial()` 並確認回傳同一時間；最終 v1.25.2 smoke 的第二次登入沒有再次呼叫 RPC，試用期限也未延長。
  - 第二次登入：重新開 App 後直接讀回 13 個任務與既有 profile，沒有 loading 卡死或誤進 setup；network 證明四組 owner-scoped Supabase GET 皆重新走網路，且沒有再次呼叫 `start_trial()`。
  - 清理／後續：測試帳號與資料 0 殘留；`REPO_PRO_ENTITLEMENT_SOURCE` 仍為 `legacy`，沒有執行 `PRO-014H` cutover。驗收另發現 BUG-110，已獨立列入 Backlog，不影響本任務完成。完整證據見 [`docs/pro-014j-production-validation.md`](docs/pro-014j-production-validation.md)。
  - 依賴：`PRO-014C`、`PRO-014D`、`PRO-014I`（皆已完成）

- [x] **PRO-014I** 在 production 套用 011 migration
  - 完成（2026-08-30）：經明確核准後，將未修改的 `pwa/db/011_leaderboard_pro.sql` 套用至 Orbit production `oenuhbjadvpspppaelnz`；migration history 為 `20260830001920_pro_014i_apply_011_leaderboard_pro`。
  - Seed：production 的 3 筆 legacy profile Pro／trial 欄位皆屬 client 可寫資料，不作為可信授權來源；本次核准名單為 0 筆，未回填、未新增測試 entitlement。
  - 覆驗：RLS、owner-only SELECT policy、最小 table／function grants、兩支 RPC 的空 `search_path` 均正確；以兩個既有 auth role 在 rollback transaction 中驗證 trial 冪等、owner isolation 與 status，結束後 row count 仍為 0；anon 對兩支 RPC 與 table Data API 都回 HTTP 401。
  - Advisors／rollback：Security／Performance Advisors 已執行；011 新增物件只有兩則預期的 authenticated `SECURITY DEFINER` 提醒，另記錄既有 `leaderboard_view`／`handle_new_user`／Auth 與舊 RLS performance findings。production 未執行 rollback，六步 runbook readiness 已確認。
  - 證據：[`docs/pro-014i-production-validation.md`](docs/pro-014i-production-validation.md)。未合併 PR、未部署 client、未切換 entitlement source；下一步仍是另行核准 `PRO-014J`。
  - 依賴：`PRO-014D`（已完成）

- [x] **PRO-014D** 在非 production 環境驗證 011 migration 與 cutover 邊界
  - 完成（2026-08-30）：以隔離的本機 Supabase（Postgres 17／Auth／PostgREST／Kong）實際套用未修改的 011，未建立付費 branch、未連結或變更 production。
  - 覆驗：pgTAP 34/34；真實 Data API 的雙帳號 owner isolation、trial 冪等、anon 401、authenticated 直接寫入 403 全數通過；database lint 與 Security／Performance Advisors 均為 0 issue。
  - Seed／rollback：兩筆不含 legacy profile 欄位的合成核准名單完成 2:2 對帳；六步 rollback 實際執行且無殘留，重新套用 011 後 pgTAP 再次 34/34。
  - Repo regression：lint、54 files／975 tests、E2E 41/41、`git diff --check` 通過。完整環境、命令、證據與 production Data API preflight 邊界見 [`docs/pro-014d-local-validation.md`](docs/pro-014d-local-validation.md)。
  - 安全閘門仍有效：本項不代表已核准 `PRO-014I` 的 production migration、`PRO-014J` 的合併部署或 `PRO-014H` 的 cutover；三者仍須依既定順序與明確核准執行。
  - 依賴：`PRO-014A`、`PRO-014B`、`PRO-014C` 分支實作（皆完成）

- [x] **PRO-014C** 在分支實作 trial 受控 RPC 與 server-source gate 路徑（**不得合併**）
  - 完成（v1.25.0，commit `cd977e3`，分支 `feat/pro-014c-trial-rpc`，[PR #150](https://github.com/yoyoCadence/Orbit/pull/150) Draft）：核心 RPC、boot 失敗語意與 server-source gate 路徑已完成並通過覆驗。
  - 第一輪驗收修正：`isPaidProUser()`／`getProExpiry()` 原本仍讀 legacy profile 欄位，導致「projection 有效付費、profile 沒有 `isPro`」時付費使用者被顯示成尚未訂閱；設定頁的試用進度條寫死 15 天，server 的 `pro_trial_duration()` 若改變會算出負值。兩者都已改為由 server contract 推導，並新增真實 storage → settings DOM 整合測試。
  - 覆驗：關聯測試 87/87、完整 unit／integration 54 files／975 tests、GitHub CI 四項全綠（E2E 41/41）；lint 與 `git diff --check` 通過。
  - Done 的定義依規格：分支實作完成、CI 全綠、PR 開為 Draft 等待閘門，**不含合併**。合併與部署是 `PRO-014J`，前置 `PRO-014I`。
  - 實作時發現三處範圍外問題，已立案：`PRO-014L`（SUB-16 連勝解鎖，**擋 cutover**）、`PRO-014M`（開發者面板）、`PRO-014N`（`expires_at` 歧義）。
  - 依賴：`PRO-014B`（已完成）

- [x] **PRO-014B** 將前端 Pro 判定改為 server-derived 的 UI entitlement projection
  - 完成（v1.24.0）：新增 `pwa/js/platform/proEntitlement.js`，由 `my_pro_status()` 的回應推導 owner-scoped、有 TTL、fail-closed 的本機 UI projection，保留 `storage.isProUser()` 的同步呼叫介面。`db.refreshProEntitlement()` 在登入載入遠端資料後刷新；`storage.clearAll()` 一併清除。
  - **定位（PR #146 覆驗定案）**：這是 **UI 呈現用的投影，不是安全邊界**。Orbit 是純前端 PWA，裝置擁有者可直接改 JS，因此任何 client-local 機制（包含簽章）都擋不住本機竄改。本任務達成的是「不再讓 client 可寫的授權狀態同步到其他裝置或外溢到 read model」，而非「client 端不可繞過」。安全控制在 server —— 見 `PRO-014F` 的完成條件與 [`docs/pro-014-entitlement-integrity.md`](docs/pro-014-entitlement-integrity.md) 第 0 節。
  - 完成條件對應：PostgREST 單列陣列以明確斷言 normalize（空陣列／非陣列／多列／缺欄位／壞時間戳皆 fail closed）；RPC 錯誤、無 entitlement row、未登入、切換帳號、cache 過期、entitlement 到期、trial 結束、時鐘倒轉、projection 被竄改、localStorage 寫入／清除失敗（含**重新載入後**）皆 fail closed；判定來源由 repo 常數控制且裝置端無法降級。
  - 設計決定：回應帶 `error` 是權威訊號（function 不存在／權限不足），直接清除 projection；fetch 本身 throw（離線）則保留，讓 24 小時 grace window 生效。寫入失敗時 best-effort 移除舊 projection，使 fail-closed 撐得過重新載入。
  - 範圍界線：本任務**不做 production cutover** —— `REPO_PRO_ENTITLEMENT_SOURCE` 維持 `legacy`，切換是 `PRO-014H`。未動 auth 流程、token 處理或 schema；`startTrial()` 維持舊行為（屬 `PRO-014C`）。
  - 測試：`tests/unit/proEntitlement.test.js`（59 項）、`tests/unit/proEntitlementGate.test.js`（11 項）。三項反向驗證：server 分支改回讀 legacy 欄位 → gate 測試紅 4 項；拿掉 best-effort 移除 → 「寫入失敗後重新載入」紅；`resolveProEntitlementSource()` 以兩種 repo source 各跑四組。`npm run lint`、`npm run test`（51 files／937 tests，`TZ=UTC` 同樣全過）、`npm run test:e2e -- --workers=1`（41/41）通過。
  - PR：[#146](https://github.com/yoyoCadence/Orbit/pull/146)

- [x] **BUG-107** `supabase.js` 從 esm.sh 載入未鎖版本的 client
  - 完成（v1.23.4）：採可行做法 (2)。新增 `scripts/vendor-supabase.mjs`（`npm run vendor:supabase`）由 `node_modules` 產生 `pwa/vendor/supabase.js`，`@supabase/supabase-js` 以精確版本 `2.112.4` 進 `dependencies`；`pwa/js/supabase.js` 改為同源相對匯入，該檔並加入 `pwa/sw.js` 的 `SHELL`。
  - 三項完成條件對應：版本由 repo 決定且可稽核（鎖版本 + vendored 產物已 commit + 腳本版本不符即失敗）；首次／離線啟動不再依賴 esm.sh 的即時可用性（同源且進 `SHELL` 精快取）；`SHELL` 與版本流程同步更新（`npm run bump -- patch` → `npm run ps243:assets`）。
  - 實作備註：來源是套件自帶的 UMD browser bundle，不是 `dist/index.mjs` —— 後者仍帶 `@supabase/auth-js` 等 bare specifier，瀏覽器無法解析。UMD 以 ES module 載入時頂層 `var supabase` 只存在於模組作用域，不外洩全域；vendor 腳本的 footer 只 re-export `createClient`（目前唯一用到的介面），要擴充需明確修改腳本。
  - 範圍界線：只改 client 的載入路徑，未動 auth 流程、token 處理或 schema。
  - 測試：新增 `tests/unit/vendoredSupabaseClient.test.js`（5 項）；把匯入改回 esm.sh 後該檔紅 1 項。E2E 的 Supabase stub 改攔截 `**/vendor/supabase.js`，並以「讓 stub 直接 throw」反向驗證攔截生效。`npm run lint`、`npm run test`（49 files／867 tests）、`npm run test:e2e -- --workers=1`（41/41）通過。
  - 分支：`fix/bug-107-vendor-supabase`
  - 詳細調查：[`docs/bug-105-morning-modal-lockup.md`](docs/bug-105-morning-modal-lockup.md)（第八節 D-4 與其後續結果）

- [x] **BUG-106** 單次啟動重複執行 `bootWithLocalState()` 造成 modal 疊層
  - 完成（v1.23.3）：新增 `pwa/js/platform/bootSequenceGuard.js`，以「本次啟動 + owner id」為範圍的一次性 claim 收斂 boot 序列；`bootWithLocalState()` 重複呼叫只會再次顯示主畫面後返回，`handleSignOut()` 釋放 claim，因此登出後重新登入與直接切換帳號都仍會正常重跑 boot。新模組一併加入 `pwa/sw.js` 的 `SHELL` 精快取清單。
  - 另修：疊層之外，第二次 boot 發生在 `db.loadFromRemote()` 之後，遠端 profile 可能還沒帶到第一次 boot 剛寫進本機的 `lastStreakDate` / `lastWeeklyBonusDate`，`processYesterdayStreak()` 與 `checkWeeklyBonus()` 的「今天已處理」防護會失效 —— 連勝與週一致性獎勵因此可能被重複結算。
  - 範圍界線：只收斂 boot 序列，不收斂遠端同步。早到的 `SIGNED_IN` 仍會完成 `loadFromRemote()`，後到的 `getSession()` 會因 `_currentSession` 已被賦值而短路，遠端只拉一次。`showStreakUnlockModal()` 的 CTA 已於 v1.23.1 隨 BUG-105 改為 scope 綁定，本次確認無須再改。
  - 測試：`tests/unit/bootSequenceGuard.test.js`（4 項）與 `tests/unit/appBootSequence.test.js`（4 項，jsdom，直接在「`SIGNED_IN` 早於 `getSession()` resolve」的時序下驅動 `app.js`）；移除修正後該檔紅 3 項。`npm run lint`、`npm run test`（48 files／862 tests）、`npm run test:e2e -- --workers=1`（41/41）通過。
  - D-4：`supabase.js` 未鎖版本的風險已評估但維持現狀，另立 `BUG-107` 追蹤。
  - 分支：`fix/bug-106-duplicate-boot`
  - 詳細調查：[`docs/bug-105-morning-modal-lockup.md`](docs/bug-105-morning-modal-lockup.md)（第八節）

- [x] **PRO-014A** 將 PR #132 收斂為 server-owned Pro entitlement foundation
  - Completed: PR 範圍只保留 `pro_entitlements`、`is_pro_active`、`start_trial`、`my_pro_status`、owner-only RLS／最小 grants、migration／rollback 文件與 SQL contract tests；`display_name`、排行榜 glow、Personal Space 投影與 client cutover 已移至後續任務。
  - Security: 不 backfill 不可信的 legacy Pro 欄位；`SECURITY DEFINER` RPC 使用空 `search_path`、fully qualified objects 與 calling-user predicate；authenticated 沒有直接寫入權限。
  - Validation: `npm run lint`、`npm run test`（46 files／854 tests）、focused Focus E2E 與 GitHub CI 通過；migration 尚未套用至任何 Supabase 環境，非 production 權限矩陣留給 `PRO-014D`。

- [x] **TEST-002** 穩定 Focus 暫停／繼續 E2E 的 CI 時序
  - 完成：將共用 setup 改為由個別案例呼叫，讓 25 秒局部測試預算涵蓋啟動流程；以條件式 timer 斷言取代開始與繼續階段的固定等待，並保留一個 1.2 秒暫停穩定性觀察。
  - 驗證：ESLint 通過；目標案例連跑 3 次全數通過，且在完整 2-worker E2E 中通過；PR #132 head 的 GitHub CI run #248（lint／test／e2e／build-check）全數通過。

- [x] **BUG-105** 跨日晨間 modal 卡死，無法點擊且重開無效
  - 完成（v1.23.1）：晨間 modal 的 click handler 改為先 `modal.remove()` 再寫入並包 `try/catch`；`storage.js` 的 `set()` 改為回報寫入結果而非 throw，`saveUser` / `saveEnergy` 回傳本機寫入是否成功，失敗時以 toast 告知「已套用但無法存到這台裝置」；日報與連勝解鎖 modal 改用 scope 過的 `modal.querySelector()` 綁定 CTA；兩個 modal 掛載前先移除同 id 殘留節點；`handleSignOut()` 透過新的 `clearDayCycleModals()` 清除殘留在 `<body>` 的 overlay
  - 另修：選擇今日狀態後補呼叫 `updateHeader()` — 原本 header 精力值會停在前一天的數字（同一流程內的既有缺陷，由新的 E2E 斷言揭露）
  - 測試：新增 `tests/unit/dayCycle.test.js`（10 項）與 `tests/e2e/day-cycle-boot.test.js`（3 項），補上先前完全沒有覆蓋的跨日啟動流程
  - 分支：`fix/bug-105-morning-modal-lockup`
  - 詳細調查：[`docs/bug-105-morning-modal-lockup.md`](docs/bug-105-morning-modal-lockup.md)

- [x] **HW-105** Personal Space achievement photo wall
  - Completed: users can mark one owner-scoped local proof from Home or History, see it immediately in the shared poster／Pixi Personal Space frame, and get a safe placeholder when the Session or image is unavailable; selection stays device-local and introduces no auth／schema changes.

- [x] **PS-242** Promote the fallback-proof Personal Space scene pack to final production action art
  - Completed: shipped the authored 3:2 Formal Workstation background, 12 protagonist state／facing poses, six Companion states, clear／rain overlays, shared poster／Pixi manifest resolution, reproducible provenance／QC evidence, and passing 259,133-byte first-paint／1,766,935-byte full-pack budgets in v1.22.0.

- [x] **PS-240** Validate and harden the Personal Space V2 vertical slice
  - Completed: PR #129 merged authenticated-owner sync guards, one-time legacy Session cutover, same-route Pixi reuse, structured Reveal selectors, placement sanitization, honest sync failure feedback, responsive canvas correction, 792 passing unit／integration tests, Chromium E2E 26/26, and Playwright mobile visual QA.

- [x] **PS-239** Add Personal Space runtime teardown, asset cache, and mobile fallback contracts
  - Completed: added route and viewport lifecycle ownership, visibility/context loss recovery, idempotent cleanup, successful-response asset caching, poster fallback, and focused regression coverage.

- [x] **PS-238** Add Personal Space V2 World Mode and minimal Edit Mode shell
  - Completed: added the scene-first 3:2 Full World, compact HUD/dock, shared Project/Quest/Companion interactions, and a revision-safe editor limited to existing placements.

- [x] **PS-237** Integrate the home Orbit Window with lazy runtime and static fallback
  - Completed: placed the mandatory 3:2 Orbit Window after Home stats and before Daily Plan, with poster-first lazy Pixi mounting, accessible actions, reveal acknowledgement, and non-blocking fallback.

- [x] **PS-236** Build the shared Personal Space V2 world and Orbit Window view models
  - Completed: Home, Full World, and Edit derive immutable models from one owner-scoped state and active ledger, including Momentum, Main Quest, Project, Companion, protagonist, wallet, and reveal state.

- [x] **PS-235** Add reversible session reward ledger and Workspace Upgrade project engine
  - Completed: added immutable deterministic reward entries, source fingerprints, dated Main Quest ownership, explicit deletion tombstones, winner reassignment, four-phase contributions, milestone rewards, and complete undo reconciliation.

- [x] **PS-234** Add Personal Space V2 feature flag and idempotent local state migration
  - Completed: made V2 the default with explicit legacy fallback, owner-scoped idempotent migration, fixed reward epoch and Gold cutover, persistence failure/revision guards, and no auth or schema changes.

- [x] **PS-233** Audit and specify the corrected Personal Space V2 vertical slice
  - Completed: audited v1.20.6 code, state, sync, tests, home, Personal Space runtime, assets, cache, and documentation; added product, art, technical, asset-pipeline, and vertical-slice specifications with the corrected mandatory home Orbit Window carried through all acceptance and non-goal clauses.

- [x] **HW-111** Time-of-day atmosphere layer
  - Completed: `timeBand.js` maps local hour to morning/day/evening/night; `applyTimeBand()` sets `data-time-band` on `<html>` and is called on init + every hour; CSS `--time-tint` token applies a subtle hue overlay via `body::after` pseudo-element; Liquid Glass and Personal Space inherit the tint automatically.

- [x] **HW-109** App badge and notification shell
  - Completed: new `platform/badge.js` with `supportsBadge()`, `setBadge(count)`, `clearBadge()`, and `scheduleLocalReminder()` placeholder; badge updates to today's valid session count on each task completion; badge clears when the PWA returns to foreground via `visibilitychange`.

- [x] **HW-108** Web Share achievement cards
  - Completed: `share.js` extended with `buildGrowthShareText()` and `shareGrowthCard()`; profile page shows a 「分享成長卡 / 複製成長卡」button that uses Web Share API on supported devices and falls back to clipboard copy; toast confirms clipboard copy.

- [x] **HW-104** Camera proof capture for task deliverables
  - Completed: after completing any non-invalid task, an optional bottom sheet appears offering camera or file-picker input; selected images are compressed to ≤320px JPEG and stored locally under `orbit_proof_{sessionId}`; a 36×36 thumbnail badge appears in the session log row; deleting a session also removes its proof; clearing localStorage removes all proofs naturally.

- [x] **PS-232** Prove reference-to-angle-pack generation for idle backgrounds
  - Completed: generated `office-angle-overhead-proof` from the approved building office center background, registered it as a non-runtime `angle-proof`, and documented the overhead/top-down background workflow in the idle-window asset skill.

- [x] **PS-231** Validate first skill-generated furniture variant loop
  - Completed: generated sofa side variants from the approved front prop, split and cleaned the chroma-key sheet with skill tooling, registered `left-wall-flush` / `front` / `right-wall-flush` variants, and wired sofa camera preferences into the idle layout.

- [x] **PS-230** Add reusable idle variant audit script to the asset skill
  - Completed: added `audit_idle_window_variants.mjs` to the project and installed `orbit-idle-window-assets` skill, documented the command, and verified Markdown/JSON output from the Orbit repo root.

- [x] **PS-229** Add controlled idle furniture variant generation queue
  - Completed: added a tested `variantReadiness` manifest for large furniture direction variants, documented the controlled generation queue, and kept PS-227 focused on actual authored image generation instead of uncontrolled prompt batching.

- [x] **PS-228** Refine mobile idle editor controls and grouped furniture library
  - Completed: changed layer controls to instant back/front with separate fine nudges, grouped the furniture visibility library by unlock tier with per-group all/none controls, limited camera drag to expanded non-edit mode, prevented image drag thumbnails, and added touch feedback animations for idle editor controls.

- [x] **PS-226** Mature idle editor placement controls and consistency generation workflow
  - Completed: added selected-item layer up/down controls, blank-stage drag camera switching without Camera +/- buttons, item visibility toggles with show-all/hide-all controls, and a reference-image workflow in the idle-window skill for consistent future room angles and furniture variants.

- [x] **PS-225** Generate stage-wide idle-window background sets
  - Completed: generated and registered strict 16:9 `left / center / right` background sets for survival rental, building office, and mastery estate, then wired stage-aware background selection into the idle-window layout without replacing the existing Personal Space scene layer.

- [x] **PS-224** Replace proof office camera backgrounds with strict 16:9 assets
  - Completed: replaced the office proof camera backgrounds with strict 16:9 v2 production background assets, preserved the proof assets, and verified idle-window asset resolution with focused tests.

- [x] **PS-223** Add idle-window character furniture anchors
  - Completed: added furniture-defined character anchors and wired the protagonist to follow `corner-desk.desk-work`, including live editor updates when the desk is dragged while keeping the existing idle sprite contract.

- [x] **PS-222** Add idle editor depth sorting and collision feasibility
  - Completed: added footprint-based overlap warnings, editor invalid-placement styling, z-depth hints from placement depth, and unit coverage for overlap detection without persisting invalid state separately.

- [x] **PS-221** Add free movement and support-surface snapping
  - Completed: expanded desk and shelf support surfaces, added eligible-surface metadata for small props, and verified dragged props can move freely then snap to valid parent surfaces such as shelf tiers.

- [x] **PS-220** Add real idle-window camera profiles
  - Completed: generated and registered true `left / center / right` office background assets, tied them to camera profiles, and verified camera switching changes the actual background image.

- [x] **PS-219** Add perspective-correct desk variants
  - Completed: generated `office-corner-desk-v3` with true `front`, `left-wall-flush`, and `right-wall-flush` transparent variants, registered them, and tied desk variants to camera profile switching instead of CSS rotation or mirror-only art.

- [x] **PS-218** Add idle window production art and placement specs
  - Completed: added `docs/idle-window-art-direction-spec.md` and `docs/idle-window-furniture-variant-spec.md` with camera, support-surface, footprint, variant, anchor, scale, and acceptance rules for expansion before generating more assets.

- [x] **HW-103** Focus desk mode by phone posture
  - Completed: added a calmer focus desk presentation with a manual fallback button, optional device-orientation permission flow, stable flat-phone detection, and cleanup when minimizing or ending focus.

- [x] **HW-102** Personal Space motion parallax
  - Completed: added throttled device-orientation/pointer parallax for Personal Space scenes, with CSS tilt variables, layered background/furniture movement, and cleanup on rerender.

- [x] **HW-101** Haptics feedback adapter
  - Completed: expanded the platform haptics adapter with named vibration patterns and wired task completion, focus start/milestone, warnings, level-up, unlock, purchase, and scene tap feedback.

- [x] **UI-202** Add Liquid Galss glass theme with device-angle highlights
  - Completed: added the `liquid-galss` app theme to settings and daily random theme selection; introduced glass tokens/surfaces in CSS; wired `deviceorientation` plus pointer fallback to update reflection CSS variables; bumped to v1.18.0 and documented the change.

- [x] **PRO-013** 資料匯出 CSV + PDF 成長報告
  - 完成：新增 `export.js`；CSV 匯出將所有 sessions 依日期排序，帶 UTF-8 BOM；PDF 報告透過 html2canvas + jsPDF（CDN 懶載入）產生 A4 PDF，含統計摘要、每週 XP 長條圖、Top 5 任務、打卡明細表（>150 筆改顯示提示）；設定頁「📤 資料匯出」card 新增兩個按鈕；月份選擇器支援本月、上個月、任意月份、全部時間四種範圍

- [x] **AUTH-103** 忘記密碼 / 密碼重設流程
  - 完成：`auth.js` 新增 `resetPasswordForEmail` / `updatePassword`；登入頁密碼欄位下加「忘記密碼？」連結，點擊彈出 modal 輸入 Email 寄送重設信；`onAuthStateChange` 攔截 `PASSWORD_RECOVERY` 事件顯示設定新密碼 modal；切到「註冊」tab 時自動隱藏忘記密碼連結

- [x] **UI-201** 本日計劃區塊新增說明視窗
  - 完成：本日計劃標題改為 `section-title-row`，右側新增 `plan-info-btn`（？圓形按鈕）；點擊彈出 modal 說明「起床先規劃本日任務」的三個心理學原理（實行意圖、決策疲勞、心理對比）

- [x] **AUTH-102** 密碼欄位新增顯示 / 隱藏切換按鈕
  - 完成：密碼 input 包入 `.password-input-wrap`，右側加 `.password-toggle-btn`，以 SVG 眼睛 icon 切換 `type=password/text`；app.js 在登入頁初始化時綁定事件

- [x] **AUTH-101** Google OAuth 登入流程 UX 確認與優化
  - 完成：Google 按鈕移至 email/password 表單之前，分隔線文字改為「或用電子郵件」，讓用 Google 註冊的使用者第一眼就看到正確入口，避免誤填密碼

- [x] **BUG-103** 任務小卡移動後意外停止編輯模式
  - 完成：`_endDrag` 在呼叫 `renderHome` 前先記錄所有 `.task-grid.edit-mode` 的 section；重繪後逐一恢復 `edit-mode` class 並把對應「編輯」按鈕改回「完成」，拖曳排序不再退出編輯模式

- [x] **BUG-102** 設定頁帳號區塊帳號名稱下方持續顯示「載入中」
  - 完成：`settings.js` 新增 module-level `_cachedEmail` 變數；首次非同步取得 email 後存入 cache；後續所有 `_renderView` 呼叫直接從 cache render，不再還原成「載入中…」

- [x] **BUG-104** 改使用者名稱 / 上傳大頭貼靜默失敗
  - 完成：`upsertProfile` 改為回傳 `boolean`（true = 已同步，false = 無 session 跳過）；`saveUserAndSync` 傳遞此值，未同步時在 localStorage 標記 `_syncPending: true`；`loadFromRemote` 執行前若發現 `_syncPending`，先把本地資料推上 Supabase 再拉遠端，避免重開後舊資料蓋掉本地變更；改名與頭像上傳的 UI 訊息改為依實際同步結果顯示（已同步 / 已儲存在此裝置，登入後可同步），不再顯示假的「✓ 同步完成」

- [x] **BUG-101** 覆蓋稱號清除後隔天重置回覆蓋值
  - 完成：根因與 BUG-104 相同 — `_syncUserPreference` 呼叫 `saveUserAndSync` 時若無 session，`upsertProfile` 靜默跳過，Supabase 未更新；下次登入 `loadFromRemote` 用舊 cloud 資料蓋掉本地清除結果。BUG-104 的 `_syncPending` 機制同時修正此問題：未同步時標記 pending，`loadFromRemote` 執行前先推本地資料（含已清除的 `customTitle: ''`）再拉遠端

- [x] **SKIN-101** Modern skin 修正：繼承 theme 主色 / accent 而非硬覆蓋
  - 完成：移除 Modern skin 對 `--primary` / `--accent` 的硬覆蓋（Apple-blue #0a84ff），改為讓 `--modern-primary` / `--modern-accent` 直接 `var(--primary)` / `var(--accent)`；`--modern-focus-ring` 改用 `color-mix()` 動態跟隨主色；Modern skin 切換後主色仍由使用者選定的 theme 決定，不再強制換色
  - 分支：`fix/modern-skin-theme-compat`

- [x] **LB-201** 排行榜顯示公開使用者大頭貼
  - 完成：新增 `010_leaderboard_avatars.sql`，讓 `leaderboard_view` 提供 `avatar_url`，並新增 authenticated users 可讀取公開排行榜使用者 avatar object 的 Storage SELECT policy；排行榜每日刷新時會為 avatar path 產生 signed URL 並存入本機快取，row 顯示圖片頭像，失敗或無頭像時維持名字首字 fallback

- [x] **USER-201** 修正使用者名稱 / 大頭貼同步與排行榜快取
  - 完成：個人頁名稱與等級稱號偏好改為本機優先保存並進行雲端同步；大頭貼改為先本機預覽，登入使用者上傳 `avatars` Storage 並把 Storage path 寫回 `profiles.avatar_url`，遊客則保留為本機頭像；排行榜新增每日有效日快取與快取 fallback，頁面顯示每日更新時間與上次更新時間；頂部狀態條新增使用者名稱並與個人頁共用同一頭像來源；555 tests passing

- [x] **PS-212** 地圖視窗支援點選房間切換場景
  - 完成：地圖房間可點擊切換場景；鎖定樓層漸進揭露（只顯示已解鎖樓層 + 下一個 teaser + 其餘收合）；鎖定房間顯示「Lv.XX」但不洩漏名稱；公司辦公室標示「上班中」/「回顧」badge；走廊/景觀等無 sceneId 房間移除；切換場景觸發進場動畫；`getSceneMinLevel` helper 新增；550 tests passing（PR #95 #96 #97）

- [x] **PS-208** 修正住處場景切換邏輯
  - 完成：mastery 階段「住處」tab 改為顯示所有已解鎖豪宅場景（`getUnlockedEstateScenes`）；`rough-room` / `upgraded-rental` 在 Lv.40 透過 `MEMORY_PROPERTY_RULES` 正式畢業進「回顧」；`resolveActiveScene` 跳過 stale memory scene，自動 fallback 到豪宅預設；移除 estate SCENE_OPTIONS 的 maxLevel 誤差；540 tests passing

- [x] **PS-207** 將舊辦公樓層與租屋處正式納入 memory property 規則
  - 完成：新增 `MEMORY_PROPERTY_KIND` 與 `MEMORY_PROPERTY_RULES`（`unlockRules.js`），作為 memory property 的資料層唯一來源；新增 `getGraduatedMemoryScenes`、`isMemoryScene`、`getMemoryPropertyRule` 三個 helper；`gameState.js` 加入 `memorySceneLog` 追蹤欄位與 `recordMemorySceneVisit` API；`world/floorMap.js` 為四個畢業辦公室房間加上 `graduatesAtLevel`，並新增 `getMemoryRooms(level)` query helper；補 26 個測試（523 tests passing）

- [x] **PS-206** 為 personal space 新增地圖視窗入口
  - 完成：新增 `ui/floorMapPanel.js`，personal space 場景列會依目前可用場景顯示公司 / 豪宅地圖圖示；點擊後開啟樓層圖視窗，使用 `world/floorMap.js` 顯示樓層、房間、房間類型與目前所在場景位置

- [x] **PS-205** 定義公司大樓與豪宅的樓層圖 / 房間拓樸資料
  - 完成：新增 `world/floorMap.js`，為公司與豪宅定義 `building / floor / room / scene / adjacency` schema 與查詢 helper；後續地圖視窗與房間拓樸變更可直接讀資料層，不需要重寫 scene runtime

- [x] **PS-202** 為 personal space 建立 furniture ownership / placement 的本地資料模型
  - 完成：`personal-space-state` 現在正式區分 `ownedItems` 與 `placedItems`；新增 placement normalization 與 `furnitureState` 解析層，`sceneRuntime` 會讀 local placement state 覆蓋 scene layout，而不把 placement 規則耦合進 runtime 內部

- [x] **PS-210** 為 personal space 建立 sprite-based furniture layout schema
  - 完成：新增 `world/furnitureLayout.js`，把租屋處、公司一樓與現有豪宅場景的家具位置抽成 schema，支援 `assetId / x / y / width / height / z / anchor / scale / shadow`；`sceneRuntime` 會依 schema 渲染家具與地面陰影，不再依賴原本的色塊式 placeholder 容器

- [x] **PS-209** 匯入 personal space 2D 素材包並接上 asset registry
  - 完成：使用者提供的 `window / reference / props` 素材包已放入 `pwa/assets/personal-space/`；`assetRegistry` 與 `sceneRuntime` 會讀取窗景背景、窗外立繪與現有 2D 家具 sprite，無對應資產時仍保留原本 placeholder fallback

- [x] **PS-208** 建立辦公窗景 view node 互動原型
  - 完成：`office-window` view node 現在可切換到窗外 placeholder view，顯示 skyline、玻璃層、窗外立繪 slot 與返回按鈕；返回會依 view 的 `exitAction` 回到原場景

- [x] **PS-204** 為 personal space 建立 interactive scene graph 資料模型
  - 完成：新增 scene graph schema 與範例資料，支援 `exit / view / inspect / npc` interaction nodes、anchors、action sequence、views、asset slots；runtime 會讀取資料渲染 hotspot 並透過 interaction bus 發送 action event，頁面可用通用 `changeScene` action 從公司一樓回到住處

- [x] **PS-203** 將個人空間的場景切換器改為二層分類選單
  - 完成：個人空間場景切換器已改為 `住處 / 上班 / 回顧` 分類列加分類內場景列；舊辦公樓層會歸到 `回顧`，Lv.80 買回最初租屋處也先納入 memory scene 資料

- [x] **PS-201** 將個人空間頁面的 scene placeholder 升級為可描述場景狀態的 2D 視覺層
  - 完成：個人空間頁面已從純文字 placeholder 升級為會反映 stage / scene / owned items 的輕量 2D scene layer

- [x] **PS-102** 建立最小可用的個人空間商店資料流
  - 完成：頁面已列出 `STARTER_CATALOG`，並保留 starter shop 的購買事件接點供下一步實作寫入流程

- [x] **PS-101** 個人空間頁面接入真實 `spentGold / ownedItems` 本地狀態
  - 完成：`personalSpace` 頁面已接入本地 `spentGold / ownedItems`，available gold 會扣除已花費，並顯示已擁有物件快照

- [x] **DOC-001** 補齊 Orbit life-sim foundation 文件基線
  - 完成內容：README 加入 product positioning、design philosophy、personal space、Gold economy、AI companion、hidden stats、platform expansion、life-sim roadmap

- [x] **DOC-002** 建立共享協作規則文件
  - 完成內容：新增 `AGENTS.md`，定義 baseline、scope control、task lifecycle、documentation sync

- [x] **ARCH-001** 建立 `pwa/js/platform/` 骨架
  - 完成內容：`notifications.js`、`haptics.js`、`share.js`、`purchases.js`、`storageBridge.js`

- [x] **ARCH-002** 建立 `pwa/js/personalSpace/` 骨架
  - 完成內容：economy、unlock rules、game state、scene runtime、asset registry、interaction bus、avatar / npc / world / ui 子模組

- [x] **UI-001** 新增個人空間頁面與 route
  - 完成內容：`personalSpace` route、底部 nav、最小 page renderer、scene placeholder、Gold / unlock 顯示

- [x] **TEST-001** 補上個人空間頁面基本單元測試
  - 完成內容：`tests/unit/personalSpace.test.js`
