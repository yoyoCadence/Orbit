# Agent 交接紀錄

讓另一個 agent（或另一個帳號）能在沒有對話紀錄的情況下接手。**每完成一個段落、開 PR 時更新本檔**，並與該 PR 一起提交。

任務本身的定義與驗收條件以 [`tasks.md`](../tasks.md) 為準；本檔只記錄進行中的狀態、與使用者約定的工作規則，以及接手需要的操作細節。

> **最後更新：2026-12-21（DOC-202～DOC-204；HW-112E 改了 §3 第 54 項的 Next 一句；之後 BUG-266 與 TEST-208 修了延後的 P3，main 為 v1.42.98；2026-12-22 DOC-205 把 020、021、023 的 production 套用檔放進 `tests/database/production/`）。** 接手先看 §2 最後的「2026-12 起的做法」、§3 第 54 項（#374～#417）、§5「需要使用者決定或執行」的第一項（擁有者待套用的 4 個 migration）。本檔過時的範圍（#418 獨立 review 更正）：§3 停在第 53 項（PS-260，#274，2026-11-26），§4 的 PR 表停在 #267，2026-12-09 只改了 §5 的 migration 那一行。所以 #275～#373 在本檔沒有摘要，要看 `tasks.md` Next 開頭 2026-11-26～12-04 的日期註記與 Done；第 54 項從 #374 起。本檔只補接手需要的狀態與規則。

> 較早的紀錄（2026-11-04 更新；之後的進度見 §3 第 42–46 項與 §4 的 PR 表）。2026-11-02 時：PS-246（#176，v1.30.1）、AI-203B（#177，v1.31.0）、HW-113（#180，v1.31.1）、PRO-014Q S0（#178，v1.31.2，含使用者核准的 A1＋B1）、AI-204 提案（#181）、PS-247（#182，v1.31.3）、INFRA-102（#183，CI 上傳 e2e artifact）、AI-204B（#184，v1.31.4，Companion 共用文案表）已合併。PS-211 提案（#185）已合併並核准（A3 ＋P、PS-211B 含沿用 Pixi app）。INFRA-103（#186）、PS-211B（#187，v1.31.5）、PS-211A（#188，v1.31.6）已合併。INFRA-104（#189）已合併。AI-202 提案與 INFRA-106（#190，v1.31.7）已合併，等待使用者決定 AI-202 §9。PS-248 提案（#191，Blender 主題與素材）已合併，等待使用者決定 §9（Codex 最後一輪的 P1 經查證不成立，使用者決定合併）。BUG-113（#192，v1.31.8）已合併。BUG-114（#193，v1.31.9）已合併。PS-250A（#194，v1.32.0，開發者的全部 3D 資產總覽）已合併。PS-250C（#195，v1.32.1，Q 版角色素材）已合併。PS-250B（#196，v1.33.0，風格與角色選擇）已合併。PS-250D（#197，v1.34.0，全像素）已合併。PS-250E1（#198，v1.35.0，夜晚版本）已合併。PS-250E2（#199，v1.36.0，房間風格＋明亮北歐）已合併。PS-250E3（#200，v1.37.0，其他三套房間風格）已合併。PS-250F1＋F2（#201，v1.38.0，五個房間的 6 件裝飾與 Edit Mode 開關）已合併。PS-250G（#202，v1.38.1，選擇介面的房間縮圖與離線退回）已合併；PS-250 與被它取代的 PS-248 一併結案。PS-249 提案（#203，只寫文件）已合併，使用者 2026-10-23 決定 §6，實作為 PS-249A。PS-251A（#204，v1.38.2，PS-248 §9.8 的順帶整理）已合併。PS-249A（#205，v1.38.3）已合併。使用者 2026-10-23 決定 AI-202 §9（全部採用建議）、PS-251 §9.3（做，先寫提案）、核准 INFRA-105（先寫變更說明，合併前給使用者看）。AI-202B1（#206，v1.39.0，關係階段的推導與顯示）已合併。AI-202B2（#207，v1.40.0，里程碑的 reveal）已合併。PS-251B 實作提案（#208，窗外依時段變化，只寫文件）已合併，使用者決定 §8（S1、W2、T1）並確認預覽的配色。INFRA-105（#209，v1.40.1）使用者看過後合併。PS-251B（#210，v1.41.0，晨間與傍晚的窗外疊層、時段邊界準時重新 render）已合併。INFRA-107（#211，v1.41.1，每次開啟頁面都用快取中同一版的 HTML 與程式）已合併。BUG-109A（2026-10-31，專案擁有者於 production 套用 013，紀錄 #215）已完成。PRO-014Q Q6（#216，v1.41.2，移除開發者面板的模擬，改用 production 的 5 個測試帳號）已完成。PRO-014R＋PRO-014N 合併提案（#217）經使用者核准方案 A，repo 部分由 #218（v1.41.3）實作：migration 014 與測試；014 已於 2026-11-01 由擁有者套用到 production（PRO-014RA，紀錄 #219）。PRO-014P 提案（#220）經使用者核准 §10（全部照建議），PRO-014P＋BUG-115 由 #221（v1.41.5）實作。PRO-014H 的核准名單（擁有者主帳號、終身）已於 2026-11-02 寫入並對帳（紀錄 #222）。PRO-014L 提案（#224，只寫文件）已合併，等待使用者決定 §10。

## 1. 接手前先讀

1. `CLAUDE.md`：Supabase RLS 規則、高風險變更需先說明並取得核准、絕不在終端機輸出 secret。
2. `AGENTS.md`：§3 高風險區、§11 範圍控制、§14 每個 PR 跑一次 `npm run bump`（同一個 commit）、§15 任務生命週期（Backlog → Next → In Progress → Done）。本 repo 的慣例是先單獨提交 In Progress，再在完成的 commit 移到 Done。
3. `tasks.md`：Next／In Progress／Backlog。
4. 本檔 §3 的進行中 PR。
5. **測試帳號**：要測試不同等級或 Pro 狀態時，用 production 的 5 個測試帳號（`+orbit-free`／`trial`／`paid`／`lifetime`／`expired`），角色、怎麼找到它們、重設用的 SQL 都在 [`pro-test-accounts.md`](pro-test-accounts.md)。完整 email 與密碼不寫進 repo（repo 是公開的）；agent 沒有密碼與 Supabase 權限，需要時請擁有者執行。

## 2. 與使用者約定的工作規則

- 工作循環：依 `tasks.md` 完成一個段落 → 開 PR → 合併 → 下一個。每個段落結束時更新本檔。
- **2026-11-18 使用者**：「列出幾個你覺得需要完善的事 持續完善」，每完成一段就開 PR 並合併，讓任何 agent 都能接手；不必特別詢問，必要時才問。清單在 `tasks.md` 的 Next（2026-11-18 那一段）。
- **合併條件**（2026-10-18 使用者核准）：
  - CI 全綠：原本四項（lint、test、e2e、build-check），2026-11-19 起加上 `database`（INFRA-116），共五項；
  - Codex review 已完成（開 PR 約 2–3 分鐘後才出現），且沒有未解決的 finding；
  - 有任何 P1／P2 未解，或 finding 要求使用者核准，**停下來問使用者**，不自行判定。（2026-12 起見下方「需要核准的項目」與 §5）
- **Codex 額度用完時（2026-10-18 使用者核准）**：改用獨立的 Claude review agent 代替。它只讀不改，對照程式碼逐項回報 P1／P2／P3。P1／P2 全部修完、CI 全綠才合併；需要核准的項目仍要先問使用者。（2026-12 起見下方「需要核准的項目」與 §5）
- Codex 的 finding 先對照程式碼驗證。成立就修，在 thread 回覆修正的 commit 並 resolve，再留言 `@codex review` 要求重審，等重審乾淨才合併。不成立就回覆理由，並交給使用者決定。
- 高風險（auth、tokens、`.env`、schema／migration、CI/CD、部署、修改既有設定、Pro entitlement 流程）：先寫變更說明，取得使用者核准才實作。（2026-12 起見下方「需要核准的項目」與 §5）
- 純文件、任務定義、CI 或開發工具的 PR 不 bump 版本（本工作階段的作法，#155–#157、#161、#183、#186 皆如此；bump 會改變 `sw.js` 的 `CACHE` 名稱，讓使用者無謂地重新下載 SHELL）；其餘 PR 依 §14 bump。
- 合併 PR 時使用完整 40 字元 SHA 作為 `expectedHeadSha`。
- Commit 結尾加 `Co-Authored-By` 與 `Claude-Session` 兩行；PR 描述結尾加 Claude Code 標記；不要寫入 model 名稱。

**2026-12 起的做法**（DOC-202、DOC-203 補記）：

- 使用者 2026-12-04：「請持續完成任務 開PR並merge 持續循環 不用停下來問我」；2026-12-19（BUG-257）：「提案後 自我檢視 然後開始實作 你持續開PR 並merge 持續循環 不用過問」。另一個 agent 也在這個 repo 做事，**開始前先 `git fetch` 最新的 main**，分支從它開；回報用繁體中文。
- **兩個工作階段的分工**（擁有者 2026-11-28 同意，`tasks.md` Next 的 2026-11-28 註記；12-04 註記「範圍照舊」）：`claude/gallant-wozniak-*` 做同步、導覽與 e2e，`claude/zen-edison-*` 做單元測試覆蓋率。編號是 agent 的安排：`gallant-wozniak` 的新項目從 BUG-200、TEST-200 起往上取，`zen-edison` 照原本的往上取（例如 TEST-039 之後從 TEST-040、BUG-157 起），兩邊不撞號。
- **需要核准的項目**（通則出自 2026-12-09，記在 `tasks.md` BUG-207 的「進度（2026-12-09）」：使用者「核准項目先做建議的做法、在 PR 說明風險、production 由擁有者執行」。12-04 那句是把當時列出的兩項 BUG-155、BUG-128 視為依建議核准，見 `tasks.md` Next 的 2026-12-04 註記，不是通則）。2026-12-20 擁有者確認 entitlement／auth 也照這條做（§5，DOC-204）。之後 §2 前面「P1／P2 未解或 finding 要求核准就停下來問使用者」改成：P1／P2 修完再請兩個 review 複查；需要核准的設計選擇照下一條做；只有 agent 做不到的（production 寫入、真機、測試帳號密碼、Supabase Dashboard 設定）才列給擁有者。
- 需要核准的設計選擇：照上一條的 12-09 指示，做建議的做法、在 PR 說明風險（`tasks.md` 的 BUG-207 進度與 `docs/bug-257-energy-from-sessions.md` 開頭都引了這句；PRO-014E3 依的是先前核准的提案與擁有者 12-13「繼續做其他能做的開發工作」）。提案要先自我檢視，再交給獨立 review。這條和 CLAUDE.md「High-risk changes (explain first, then ask)」、§5 的「尚未回答」的關係，見 §5 那一行。
- 每個 PR 都同時跑兩個 review，**不再只在 Codex 額度用完時才用獨立 review**：
  - Codex：開 PR 時自動跑；之後的每個 head 都要留言 `@codex review`。看 `codex-review-state:v1` 那則留言：`commit_sha` 是目前的 head、`status` 是 `completed`、`has_unresolved_findings` 是 `false`。
  - 獨立 Claude review：只讀。給它 `git archive` 出來的副本（`node_modules` 用 symlink），在副本裡跑 vitest（`--maxWorkers=2`），不跑 git 與 Playwright。它回報 P1／P2／P3。
- 合併：上面三個條件（CI 五項、Codex 乾淨、獨立 review 沒有 P1／P2）都對**同一個完整 head SHA** 成立才合併；P3 在下一個 PR 處理。
- **停止規則**（BUG-240 起）：同一條路徑由 review 的 P3 接連開 PR、每一輪又找到新的 P3 時（TEST-206 寫的是連續三個），那條路徑再出現的 P3 記進 `tasks.md` 的 Backlog、不再開 PR；P1／P2 照常修。目前生效：BUG-255 的 session 鎖路徑（記在 BUG-256）、TEST-206 的資料庫測試工具（`run.sh` 的標記、`dry-run.sh`，記在 TEST-208）、本交接文件（DOC-202 → DOC-203 之後）。BUG-240 那一條，擁有者 2026-12-13 回覆「1 4 ok」解除過一次（BUG-241、BUG-242）。
- schema 變更只寫 migration、資料庫測試與回滾檔，合併進 repo。**production 一律由擁有者套用**（§5），agent 不寫 production。client 在 migration 不存在時要退回舊的寫法，套用前後都能同步。
- 版本：改到 app 的 PR 照 AGENTS.md §14 `npm run bump -- patch`。只改文件、測試、測試工具或 migration 的 PR 不 bump。
- 編號：開新任務前先 grep `tasks.md` 確認沒被用過。2026-12-20 時 `gallant-wozniak` 下一個可用的是 BUG-267、TEST-209；DOC 是 DOC-205。`zen-edison` 依上面的分工，從它自己用到的號碼往上取（最近是 TEST-053），要先 grep 確認。

## 3. 進行中的工作（接手從這裡開始）

使用者在 2026-10-18 核准了三份提案（細節記在 `tasks.md` Next 的「2026-10-18 核准」註記），並要求**依序實作，每項一個 PR，從 PS-246 開始**。順序與狀態：

1. **PS-246：完成**（#176，v1.30.1）。V2 的 `placements` 固定為 `{}`；Edit Mode 只顯示說明；移除舊擺放的編輯程式碼與樣式；technical design §7.2 改為 S1；state-flow 更新；新增回歸測試（在修正前的程式碼上會失敗）；重新產生 asset baseline。lint、`npm test`（64 files／1073 tests）、e2e 41/41、`ps242:manifest`／`ps243:assets --check` 通過。
2. **AI-203B：完成**（#177，v1.31.0）。`viewModels.selectRemindGoals()` 從 `coreState.dailyPlan` 推導 `missedPatterns`；新增 `pwa/js/personalSpace/v2/remindWindow.js`（`isWithinRemindWindow`、`watchRemindWindow`：在 12:00／14:00 與隔天 12:00 設計時器，回到前景時重新判斷；`describeControl`／`findControl` 讓重新 render 保留焦點），首頁小卡與完整頁面 mount 時啟動、cleanup 時取消，完整頁面重新 render 時保留打開的詳細資訊面板（Codex P2 修正）；D2 的 CSS；`companionEngine.js` 不改。lint、`npm test`（65 files／1105 tests）、e2e 41/41、`ps242:manifest`／`ps243:assets --check` 通過。
3. **PRO-014Q S0：完成**（[#178](https://github.com/yoyoCadence/Orbit/pull/178)，v1.31.2；v1.31.1 由先合併的 #180 使用）。
   - 內容：「↩ 還原原始資料並重啟」先確認，再呼叫：
     - `storage.discardDevSimulation()`：刪除所有 `yoyo_profileSyncPending*`、本機 user、projection，最後刪除備份；
     - `v2/store.removeAllPersonalSpaceV2States()`：刪除所有帳號的 V2 state，保留 legacy claim 與 legacy state；
     - 然後重新載入。
   - 第一輪獨立 review 找到 P1（多視窗外流，main 上原本就有）與 P2（遊客失去唯一的本機 profile）。**使用者 2026-10-19 核准 A1＋B1**：
     - A1：`app.js` 監聽 `storage` 事件，其他視窗移除 `orbit_dev_backup` 或清空 localStorage 時重新載入；
     - B1：`db.readGuestDevBackup()` 在讀取 session 成功且沒有 session、backup 屬於本機 user 時回傳 backup，`discardDevSimulation({ restoreUser })` 把它寫回；遊客使用 `DEV_RESET_CONFIRM_GUEST`。
   - 複查（Codex 恢復可用，對 6f81638 無 finding；獨立 review 無 P1）找到 P2：讀取 session 出錯（token 過期且離線）時被當成遊客，舊備份會蓋掉雲端較新的資料；改為出錯時走已登入的清理。P3：重新載入前再按一次會刪掉剛寫回的遊客 profile；加上 backup 檢查與防重入。
   - 刻意不處理、記錄在變更說明 §4 S0「review 後的補充」的已知限制：A1 的毫秒級空窗、undo journal 的模擬 XP、在別的帳號模擬後才建立的遊客（Q6 前要決定）。
   - 測試：`tests/unit/pro014qDevReset.test.js`（含「只刪備份會外流」的對照組與遊客情境）、`appBootSequence.test.js` 的 A1 測試；另以 Playwright 開兩個分頁實測 A1＋B1。
   - CI：e2e 在 64b8633 兩次失敗（`flows.test.js:189` 逾時），程式碼與該測試無關；同一天 #180 也在只改版本號的 commit 上失敗一次（`flows.test.js:175`），重跑即通過。判斷為 CI 上 Focus 提前結束流程的間歇性逾時，見下方「其他」。#180 合併後 merge main、改為 v1.31.2 再跑 CI。
4. **PRO-014Q Q6：完成**（#216，v1.41.2）。preview 專案並不存在，使用者同意在 production 建立 5 個測試帳號（免費、試用中、付費、終身、付費已過期），2026-10-31 建立並以 SQL 設定完成；帳號角色、可重複執行的 SQL 與注意事項見 [`pro-test-accounts.md`](pro-test-accounts.md)（不含 email 與密碼）。開發者面板的兩種模擬已移除，只剩唯讀狀態與殘留時的「清除殘留」。使用者決定：在別的帳號模擬後才建立的遊客，清除殘留照舊刪除本機 user，`continueAsGuest` 在有任務、沒有 user 時進入設定頁。

5. **HW-113：完成**（#180，v1.31.1）。今日計畫改用 `effectiveToday(newDayHour)`；新增 `storage.currentDailyPlan()`，app 開著跨過 `newDayHour`、day watcher 尚未重設時，新增、移除與拖曳排序從空的計畫開始。AI-203B 的「00:00 到 `newDayHour` 不提醒」未修改（已核准的驗收條件）。另外發現：Tour 的教學任務只從記憶體的計畫移除，儲存中仍留著 `tour-task`（未建立任務）。

6. **AI-204／AI-204B：完成**（提案 #181；實作 #184，v1.31.4）。使用者 2026-10-19 選 W-A＋L2，夥伴名稱統一為「Orbit 夥伴」。
   - 唯一的文案表：`pwa/js/personalSpace/v2/content/companionDialogue.js`（`COMPANION_NAME`、`COMPANION_DIALOGUE`、`getCompanionDialogue()`）。首頁小卡、toast、完整頁面、dock、詳細資訊面板都從它取字；之後改台詞只改這個檔案，`tests/unit/ai204CompanionDialogue.test.js` 釘住文字，要一起改。
   - 新增 key 時：同時改文案表、`telemetry.js` 的 `COMPANION_DIALOGUE_INTERACTION_KEYS` 與 `companionEngine.js`。測試檢查表與 telemetry 清單相同、engine 的 key 都在表內；反方向（engine 不再使用的 key）不檢查。
   - L2 只套用在 `[data-orbit-companion]` 的台詞（CSS line-clamp 2，首頁與「空間」頁共用）；`tests/e2e/companion-dialogue.test.js` 在 6 種寬度／縮放下量兩處，句子變長超過兩行時會失敗。
   - review 的教訓：提案的事實要在真實 app 量測、grep 時用短字串。

7. **PS-247：完成**（v1.31.3）。椅子渲染時把書桌設為遮擋物（Holdout 材質，`PROP_OCCLUDERS`），右扶手與腳輪不再畫在邊櫃前面。注意：物件層級的 `is_holdout` 會讓 Freestyle 留下被擋住的邊的殘影，所以用材質。Blender 重新渲染在不同機器上不是逐位元組相同（家具有取樣雜訊差異、trim 框可能差 1 px），只更新真正改變的素材，其餘從 git 還原；預覽要從 lossless 的 room 合成重畫（`phase-000` 應與原檔相同）。

8. **PS-211：提案已核准**（#185，[`docs/ps-211-asset-preload-cache-proposal.md`](ps-211-asset-preload-cache-proposal.md)）。使用者 2026-10-20 選 A3 ＋P（SHELL 改放 poster 會用到的 22 個 V2 檔案與 `vendor/pixi.js`）、PS-211B（含首頁 → 空間沿用 Pixi app）；長期快取記為 PS-211D（Backlog，暫緩）。順序：INFRA-103 → PS-211B → PS-211A，各一個 PR，驗收條件見 `tasks.md`。
   - 量測方式見提案 §2：現有 e2e 環境（dev server `no-store`、route mock）量不到快取行為，要另外架一個模擬 GitHub Pages 的 proxy。量測腳本是 `tests/perf/ps211-cache-probe.pw.mjs`（CI 不執行；執行方式見提案 §2）。
   - review 的教訓：
     - 第一版把「清除 HTTP cache 後」的量測當成一般的改版情境，漏了 ETag 重新驗證（304）；
     - 漏了 SHELL precache 也能消除狀態改變時的網路等待（A3 涵蓋 A2 ＋ C 的效果並且更多，而且是確定的）；
     - 把設計文件允許的 Pixi app 重建寫成錯誤。
     - 量測的情境與標籤要對照原始數據，結論要對照設計文件。
   - 未驗證：GitHub Pages 的 ETag 是否隨部署改變（`curl -I` 同一個沒改過的素材，比較兩次部署）。

9. **INFRA-103：完成**（#186）。`lint` script 的 glob 改用雙引號（Windows `cmd` 也適用），`npm run lint` 檢查的檔案由 110 個增加到 176 個，全部通過。`pwa/sw.js` 等仍不在範圍內（INFRA-104，需核准）；PS-211A 改 `sw.js` 時要手動檢查（INFRA-104 後已涵蓋）。

10. **PS-211B：完成**（#187，v1.31.5）。runtime 未就緒時隱藏 canvas（CSS），顯示前先 `app.render()`；router 載入 lazy 路由期間以 `orbitWindowRuntimeDestroyer.hold()` 保留 runtime，首頁 → 空間不再重建 Pixi app。e2e 注意：reduced motion 下每個元素都有極短的 transition，讀 `visibility` 前要關掉 transition，否則計算值仍是舊的。

11. **PS-211A：完成**（#188，v1.31.6）。SHELL 改放 22 個 V2 poster 檔案與 `pixi.js`，install 時以 `cache: 'no-cache'` 重新驗證；技術設計 §12.1／§12.2 更新。之後新增角色動作、Companion 狀態、天氣或家具時，`tests/unit/ps211aPrecache.test.js` 會要求同步更新 SHELL。e2e 注意：`context.setOffline(true)` 擋不到 service worker 自己的請求，要以 `context.route` 擋下才能證明來自預先快取。未驗證：GitHub Pages 的 ETag 是否隨部署改變（PS-211D 的前提）。

12. **INFRA-104：完成**（#189）。`npm run lint` 改為 `eslint .`，涵蓋 `pwa/sw.js`、`pwa/server.cjs`、Node 腳本、`tests/perf` 與設定檔（共 195 個檔案）；`pwa/vendor`、輸出目錄與 `.gitignore` 中只存在於本機的資料夾由設定忽略。獨立 review 確認每一類新檔案的 negative control 都會失敗；它找到的 P2（PS-248 誤寫主角／Companion／天氣是 Blender 產出）已修正。

13. **AI-202：提案**（#190，[`docs/ai-202-companion-relationship-proposal.md`](ai-202-companion-relationship-proposal.md)，等待使用者決定 §9）。建議只用 Main Quest 天數推進關係階段（4／12／30 天），hidden stats 不決定階段，milestone 由 active ledger 推導（不新增 ledger entry、另存 `companion.legacyRelationshipPoints` 與 `companion.relationshipPolicyId`），階段變化的 reveal 由前後的階段決定，首頁顯示階段並依階段換預設台詞。
    - 事實：現在階段最多到 `familiar`（唯一的來源是專案完成）；`companionEngine` 不讀階段與 hidden stats；換 `rulesetId` 會讓 hidden stats 與關係重複計算（`activeCurrentRulesetEntries()` 濾掉舊 entry 後，「遷移基準」包含了舊 ledger；Gold 只看目前 ruleset，不受影響）。
    - 教訓（Codex review）：同一個瀏覽器的舊版分頁會繼續 reconcile 共用的 V2 state，並撤銷它不認得的同 ruleset ledger entry。改 reward 語意時，要檢查舊版程式碼讀到新 state 的行為。
    - 順帶發現 **BUG-113**（Next）：專案完成與撤銷的 reveal 讓 Companion 重複恭喜（之後每個 Main Quest 日、撤銷、換一天承接都會）。已用 reconciler ＋ controller ＋ engine 重現；修正不需要核准新行為。
    - review 經過：Codex 三個 P2（舊版分頁撤銷同 ruleset 的 entry、legacy 點數應為下限、§6.1／§13.1 的 ruleset 規則要明確修改）；獨立 review 一個 P1（退回也是 `major` 並顯示「世界里程碑已解鎖」）與 8 個 P2（換一天承接仍有 reveal、第 4 天台詞優先順序、BUG-113 範圍、無法實作的驗收條件、`observe` 很少出現、標籤只剩 1 px、恢復日不相容等），都已改寫。

14. **INFRA-106：完成**（併入 #190，v1.31.7）。#190 的 e2e 連續 4 次（含一次重跑）在 `flows.test.js:189` 逾時，依規則把修正併入。原因與修正見 `tasks.md`：Orbit Window 的 Pixi 場景在 Focus overlay 下與減少動態效果時仍每一幀重畫。教訓：e2e 在 CI 上變慢時，先在本機以軟體 WebGL 量測每幀時間（`requestAnimationFrame` 間隔），常駐的 canvas 動畫會拖慢 Playwright 的每次點擊。

15. **PS-248：提案**（#191，[`docs/ps-248-blender-themes-proposal.md`](ps-248-blender-themes-proposal.md)，等待使用者決定 §9）。建議 PS-248A 夜晚版本的工作站（同場景、同相機重新渲染房間與家具，夜晚家具有自己的 placement）→ PS-248B 一套「房間風格」→ PS-248C 由 AI-202B 推導解鎖的裝飾小物；窗外依時段變化（A2）可選。A、B 超出 vertical slice 的「一張房間背景＋日夜疊層」，A2 超出「一張 exterior」，都要使用者同意。風格與裝飾不寫入 ledger、不新增 `world_unlock`（避開 AI-202 發現的舊版分頁撤銷與 BUG-113）。教訓：最初的版本建議只拆窗外、房間不變，但房間與家具烘有從窗戶射入的陽光，夜晚的窗外配上陽光照亮的地板會不對；獨立 review 看了渲染圖才發現。改素材的提案要先看實際的圖，不只看程式。第二次獨立 review 又發現：shadow catcher 只記錄陰影，檯燈照在桌面的光暈做不出來；夜晚的影子方向不同，不能硬套白天的裁切框；拿掉夜晚色層會讓角色與天氣沒有夜晚感。第三次 review：色層強度要依 manifest 實際回傳的版本決定，舊 manifest 才會退回現在的畫面；成就相框不在任何色層之下。查證時也注意：角色與天氣是影像生成，不是 Blender；V2 的 `selectedThemeId` 只存不讀；`ps211aPrecache.test.js` 的推導沒有時段與風格，新增輸入維度時測試要逐一走過。
16. **BUG-113：完成**（#192，v1.31.8）。專案完成的 reveal 由 ledger 推導前後的完成狀態並標記 `projectCompleted`；同一次 reconcile 中成對加入與撤銷的同一個 reward（當天的 Main Quest 換 Session、完成換一天）不顯示、不算 `major`；只含撤銷的 reveal 讓 Companion 觀察；Pixi 的主角只在 `celebrate` 時跳動。獨立 review 找到的 P2：撤銷當天的 Main Quest、由當天較晚的 Session 接手時仍會慶祝，已改為成對比對。第二次 review：被接手的 reward 若還在未播放的 reveal 中，使用者沒看過，接手的一方顯示為獲得（否則當天的 Main Quest 或工作站完成永遠不會顯示），未播放的完成被接手時接手的 reveal 標記 `projectCompleted`；第三次 review 與 Codex：被撤銷的一方不再顯示為失去，舊版本排入的完成 reveal 也算。為了 INFRA-105，判斷寫在各自的模組內，不在既有 SHELL 模組之間新增 import／export。另外發現的 BUG-114（100% 後仍顯示專案進度 ±25）在 Backlog。教訓：Codex 有時把 `tasks.md` 中項目的移動誤讀成另一個項目被搬動（diff 對齊），先以 `awk` 查每個項目所在的段落再回覆。
17. **BUG-114：完成**（#193，v1.31.9）。完成後專案進度不會動，reveal 不再顯示 `workspace-upgrade ±25`；Companion 的「工作空間改變了…」只在 reveal 顯示專案前進時出現。只改顯示，不改 reward 規則。獨立 review 的 P1：接手使用者沒看過的專案進度仍要顯示，已補上。Codex P2：每次 reconcile 清理已儲存的 reveal 與最近變化中、100% 之後的 `+25`（舊版本留下的）。完成後的 Main Quest 日 Companion 改說 Session 的台詞。已知限制（同一次 reconcile 多個 Main Quest 日）見 `tasks.md`。
18. **PS-250：Blender 全像素與全 Q 版素材**（使用者 2026-10-21 要求並決定，見 `tasks.md`）。兩套可切換：「全 Q 版」（Blender 卡通角色、房間、家具）與「全像素」（Blender 渲染像素化，加上現有的像素角色）。只預先快取預設，其他按需快取（`sw.js` 規則變更已核准）。順序：開發者總覽（PS-250A，#194）→ 角色 → 場景 → 小家具。使用者已決定預設為全 Q 版，並核准原型的外觀：Q 版主角 6 套（各 6 個動作）、AI 夥伴 6 種形象（Orbit、貓型機器人、貓頭鷹、方塊無人機、果凍、狐狸，各 6 個狀態）、像素化流程。PS-250C（Q 版角色，#195）：管線與預覽圖在 `art-pipeline/ps250-characters/`，108 張 WebP 在 `pwa/assets/personal-space/v2/characters/toon/`，`content/characterCatalog.js` 列出全部路徑，開發者總覽讀它；場景還不使用、不預先快取。先做 C 再做 B，因為 B 要把預設改成 Q 版。
19. **PS-250B：完成**（#196，v1.33.0）。預設改為全 Q 版（上班族＋Orbit），SHELL 與 PS-243 都跟著改；Edit Mode 新增「風格與角色」，選擇只存在本機（`world.appearance`）；離線時沒下載過的選擇以預設顯示（poster 的 `data-fallback-src`、Pixi 改載入預設）。INFRA-105：`assetManifest.js`、`pixiSceneRuntime.js`、`viewModels.js` 在啟動路徑上，所以角色路徑寫在 `assetManifest.js` 自己裡面（測試確保與 `characterCatalog.js` 一致），啟動路徑上的模組沒有新增任何 import；新的 import 只在不在啟動路徑上的 `personalSpaceV2.js`（→ 新模組 `ui/appearancePicker.js`）與 `assetGallery.js`（→ 既有的 export）。
20. **PS-250D：完成**（#197，v1.34.0）。全像素：
    - 房間與家具以 PS-244 的場景在 1/4 解析度、不反鋸齒渲染，每張圖各自的色盤。
    - 角色由 Q 版的圖縮小並加描邊。直接小尺寸渲染會讓臉糊掉，縮小 Q 版的圖可以保留表情。
    - 一個像素等於四個房間像素；家具與 Q 版同框、同 placement。
    - 風格也包括房間與家具；像素版角色與 Q 版共用 id；PS-242 的角色成為「經典」選項。
    - 離線時 poster 的每張圖各自退回 Q 版；Pixi 分三部分載入，各自退回。
21. **PS-250E1：完成**（#198，v1.35.0）。使用者決定（2026-10-21）：房間風格新增明亮北歐、日式和風、夜貓工作室、深木書房四套（深木書房原本保留給 Mastery，使用者明確選擇現在提供）；夜晚版本用於傍晚與深夜（17:00–05:00）；相框與照片在夜晚一起調暗；預設的夜晚版本預先快取。PS-250E 拆成 E1（夜晚）→ E2（風格的基礎＋明亮北歐）→ E3（其他三套）。E1：
    - 同一個 Blender 場景以夜晚燈光重新渲染房間與 8 件家具（Q 版＋像素）；夜晚家具有自己的裁切框與 placement。
    - `getWorkspaceSceneAssets()` 以第四個參數 `{ timeBand }` 選日夜並回傳 `lighting`；呼叫端依回傳的 `lighting` 調弱色層、調暗相框，舊 manifest 時維持原樣（INFRA-105）。
    - 預設的夜晚房間與家具進 SHELL；離線 e2e 以固定時間檢查日、夜。
    - 教訓：e2e 要固定時間時，以 `page.clock.setFixedTime()` 設在今天的某個小時，種子資料（Session 的日期與完成時間）也以同一個時間為準，否則 `TODAY` 與 app 的「今天」會不一致。
22. **PS-250E2：完成**（#199，v1.36.0）。房間風格：`ps244-blender/room_styles.py` 的風格表（同一個場景、相機、家具造型與燈光，只換材質），第一套是明亮北歐（Q 版＋像素、白天＋夜晚）。家具裁成預設房間的框，共用 placement；選擇存在既有的 `world.selectedThemeId`（舊版本也保留）；Edit Mode 新增「房間」。不預先快取。
    - 教訓：淺色房間的 shadow catcher 會記錄一大片很淡的陰影（環境光、牆面反光），在深色房間看不到，在淺色地板上被共用的框切成灰色長方形。先把風格家具疊在背景上看，再決定處理方式（`shadow_floor`）。
    - 教訓：INFRA-105 也適用於 PS-250B 之後的模組：`appearancePicker.js` 已在 SHELL，所以 `assetGallery.js` 不能 import 它的新 export。
23. **PS-250E3：完成**（#200，v1.37.0）。日式和風、夜貓工作室、深木書房（Q 版＋像素、白天＋夜晚）；Edit Mode 的「房間」共五個。深色房間 `shadow_floor` 40、淺色 56。
    - 教訓：每套 Q 版房間（白天＋夜晚）在 4 核 CPU 約 90 分鐘（每個時段約 45 分鐘）。長時間渲染用 `setsid nohup` 脫離工具的逾時；容器重新啟動時 `/tmp` 與 worktree 都還在，只要從停下的地方以 `--only` 補渲染。
24. **PS-250F1：完成**（#201，v1.38.0）。使用者決定（2026-10-22）：裝飾在 Edit Mode 自由開關（免費、只存在本機）；書架小物（獎盃＋地球儀）、地板（懶骨頭＋落地燈）、桌面（多肉盆栽＋咖啡杯組）。F1 是預設的藍色工作室（Q 版＋像素、白天＋夜晚），管線在 `art-pipeline/ps250-decor/`（模型在 `ps244-blender/scene.py`）。
    - 設計：`scene.decorations` 是獨立的清單（舊的呼叫端不畫），本機只記錄關掉的（`world.hiddenDecorations`，預設全部顯示）；書架、書桌上的跟著支撐物出現與移動。poster 與家具同樣的退回步驟；Pixi 每件各自載入，載入失敗的略過，不會讓房間退回預設。預設的 12 個檔案預先快取。
    - INFRA-105：`appearancePicker.js` 的新 export `DECORATIONS` 只有測試 import；舊頁面（不傳 `hiddenDecorations`）或舊 `assetManifest.js`（沒有 `decorations`）時不顯示開關。
    - 教訓：每件裝飾單獨渲染整個畫面，Q 版每件約 5–6 分鐘（每個時段約 35 分鐘）。房間風格的裝飾會裁成預設的框，所以 F2 以 `--decor-boxes` 只渲染那個框，每個時段約 5 分鐘。
25. **PS-250F2：完成**（與 F1 同一個 PR #201）。Codex 的 P2：F1 單獨時，選了房間風格又離線，poster 退回預設房間卻沒有裝飾（Pixi 有）；讓每個房間都有自己的裝飾才是正解，所以把 F2 併入 #201。四套房間風格的裝飾在 `workspace/[pixel/]decor/styles/<style>/`，裁成預設的框，不預先快取。Pixi 的裝飾改為與 poster 相同的退回步驟。
26. **PS-250G：完成**（#202，v1.38.1）。選擇介面的房間改用 216×144 的縮圖（`ps250-rooms/thumbnails.py`，10 張約 39.8 KB），每張圖都有預先快取的退回（`data-fallback-src`）；`personalSpaceV2.js` 以 capture 監聽 `error`，只處理選擇介面的圖。PS-250 全部完成，PS-248 由它取代而結案。
    - 房間重新渲染後要重跑 `thumbnails.py`（`ps250gPickerThumbnails.test.js` 會檢查雜湊）。
27. **PS-249 提案**（#203，[`docs/ps-249-overlay-scene-proposal.md`](ps-249-overlay-scene-proposal.md)，已核准）。使用者 2026-10-23 的決定：R-A＋重播、P1、導覽算被蓋住、佐證大圖加 class、個人空間頁也套用、不延後第一次掛載。Session 結束後的 reveal 大多在升級畫面與佐證 sheet 底下播完、不再重播；場景在這些 overlay 底下照常重畫。建議 C1＋R-A（overlay 關閉後從頭重播）＋P1，核准後拆成 PS-249A。`major` 橫幅因 `isolation: isolate` 不會畫在 overlay 之上（更正 tasks.md 原本的描述）。
    - 量測方式：時間線以頁面內的 `MutationObserver` 記錄；成本讀 `/proc` 中所有 Chromium 程序的 CPU 時間（SwiftShader 軟體繪圖，只比較相對值；renderer 主執行緒的時間量不到繪圖成本）。
28. **PS-251A：完成**（#204，v1.38.2）。使用者 2026-10-23 核准 PS-248 §9.8 的三項：刪除未被引用的 `room-v1.webp`（159,396 B，原始 PNG 保留），修正 PS-242 metadata 的參考路徑；`docs/ps-243-production-acceptance.md` 的預算表更新為 v1.38.2 的 baseline（保留 PS-242 時記錄的數字）；根目錄 README 的專案階段改成實際的 `WORKSPACE_PROJECT_PHASES`。
    - 注意：延後載入的 V2 JS＋Pixi gzip 當時是 295,581 / 307,200 B（剩 11,619 B）；PS-249A（v1.38.3）後是 296,893 B，只剩 10,307 B。
    - v1.22.0～v1.28.2 很久沒開的裝置，部署後第一次開啟可能拿不到這張舊背景（404）：舊程式退回 poster 並顯示「互動場景暫時無法載入」，下次重新載入就是新版（INFRA-105）。
29. **PS-249A：完成**（#205，v1.38.3）。Orbit Window 被全螢幕 overlay 蓋住時，reveal held、場景 `suspend()`；overlay 關閉後 reveal 從頭重播。reveal 用自己的 `rootMargin: 0` 可視判斷，不在畫面或分頁隱藏時也 held（接續）。首頁與個人空間頁相同。
    - 新增會蓋住整個 app 的 overlay 時，加進 `orbitWindow.js` 的 `PERSISTENT_OVERLAY_IDS` 或 `BODY_OVERLAY_SELECTOR`；`ps249aOverlayCover.test.js` 會列出 `style.css` 中所有全螢幕的 fixed 規則提醒分類。加在 `body` 底下的 overlay 關閉時一定要移除（只觀察 `body` 的子元素，原地加上 `hidden` 不會被察覺，場景會一直暫停）；以 `hidden` 開關的常駐 overlay 要加進 `PERSISTENT_OVERLAY_IDS`。
    - 教訓：e2e 要檢查「重播」時，在頁面內以 `MutationObserver` 記錄 held 解除那一刻的動畫狀態；從測試輪詢可能晚於 1.4 秒的動畫結束。
30. **AI-202B1：完成**（#206，v1.39.0）。關係階段由 Main Quest 天數推進：第 4 天 `familiar`（專案完成的 ledger entry）、第 12、30 天各加 1 點（由 active ledger 推導，**不寫入 ledger**，policy `ai202-main-quest-days-v1`）。`companion.legacyRelationshipPoints` 只寫一次，之後點數＝`max(legacy, ledger 的 relationship ＋ 推導的 milestone)`。首頁卡片「COMPANION · 熟悉夥伴」；`observe` 與 `momentum.strong` 各有依階段的台詞；所有 reward 行共用 `content/worldLabels.js` 的中文名稱。
    - INFRA-105：名稱表放在**新的**模組 `content/worldLabels.js`（加入 SHELL），不是既有模組的新 export（提案原本寫放在既有模組，與 INFRA-105 的規則衝突）。新台詞只是既有表的新項目；舊的表遇到新 key 會退回 `companion.observe`。
    - 標籤在 341 px 的兩欄卡片只剩 0.7 px，所以這張卡片的標籤字距改為 .06em、階段名稱不加字距：最長的「陌生觀察者」留 9.9 px。卡片內的 span 有巢狀時，測試要用 `:scope > span:last-child`。
    - 延後載入的 JS gzip 298,589 / 307,200 B，只剩 8,611 B。
31. **AI-202B2：完成**（#207，v1.40.0）。專案完成與關係階段在 reveal 上以「使用者最後看到的狀態」（`presentedMilestones`）的淨變化呈現，整個佇列最多一個 reveal 帶它；`world_unlock`／`relationship` entry 不再直接成為行。
    - 每次 reconcile 都由 reward 與里程碑重新計算所有 reveal 的 `lines`／`kind`／`title`／`worldChange`（`controller.js` 的 `placeMilestones()`、`presentReveal()`）。沒有 reward 的 reveal（測試手寫的）原樣保留；`lines` 為空的 reveal 不排入。
    - 放置模式：記錄或撤銷 Session 是 `place`（已帶著同方向里程碑的 reveal 會保留它，除非錨點 Session 的 reveal 要求移動；第 2 步只看同方向的 Main Quest 日變化）；第一次以新規則計算而不是記錄 Session 時是 `first`（只放回 reconcile 之前保留的部分，再縮小）；舊版分頁排入的 reveal 在佇列中時是 `anchor`（只放在它就是錨點 Session 的 reveal）；其他（開啟、同步）是 `shrink`（只縮小或移除，不會變大）。
    - 舊版分頁消耗帶里程碑的 reveal 不會更新基準，靠 `presentedMilestones.pending` 補上；`stateSchema` 的 `...raw` 讓舊版保留這個欄位。
    - `companionEngine.js`：完成 → 階段提升（`companion.relationship.stage-up`）→ 階段退回 `observe`；主角在階段退回的 reveal 不慶祝（`viewModels.selectProtagonistState()`）。`revealSelectors.isWorldProgressReveal()` 改以完成旗標判斷解鎖（換一天承接時 entry 會移動但沒有解鎖）。
    - 延後載入的 JS gzip 303,269 / 307,200 B，只剩 3,931 B。下一個加大 JS 的任務要先看預算。
32. **PS-251B 實作提案**（#208，只寫文件）：[`docs/ps-251b-window-view-proposal.md`](ps-251b-window-view-proposal.md)。建議 E-A：晨間與傍晚各一張「只有窗外」的 RGBA 疊層（Blender 把房間設為 holdout），疊在房間背景之上、家具之下；五個房間幾何相同，所以兩種畫風共 4 張圖即可，不重新渲染房間；只在 `getWorkspaceSceneAssets()` 的回傳加一個屬性（INFRA-105）。使用者 2026-10-23 決定 §8：S1、W2、T1，其餘照建議。
33. **INFRA-105：完成**（#209，v1.40.1）：service worker 安裝時 SHELL 的每一項都以 `cache: 'no-cache'` 重新驗證，JS／CSS 的背景更新也是。變更說明 [`docs/infra-105-shell-revalidate.md`](infra-105-shell-revalidate.md)。使用者看過後核准合併。「SHELL 模組不 import 既有 SHELL 模組的新 export」的規則仍保留。
    - e2e 的教訓：Playwright 的 routing 會關掉 HTTP cache，重現不了快取問題，所以 `infra105-sw-update.test.js` 自己開伺服器（`max-age=600`＋ETag）。headless 的軟體 WebGL 持續繪製時 Chromium 會延後 service worker 的更新檢查，要以 reduced motion 開啟 app。
    - Codex 在 #208 期間用完額度（「You have reached your Codex usage limits」）；依 §2 的規則以獨立的 Claude review 代替。
    - 獨立 review（代替額度用完的 Codex）沒有 P1／P2；依 P3 補上背景更新不快取錯誤回應、e2e 確認 HTTP cache 有作用、304 的說明；根目錄 `isHtml` 的舊問題記為 Backlog INFRA-107。
34. **PS-251B：完成**（#210，v1.41.0）。晨間、傍晚的窗外疊層（Q 版 WebP、像素版 PNG，各 2 張，五個房間共用），首頁 poster 與 Pixi 都畫在背景之上、家具之下；時段邊界準時重新 render（T1）。管線與重現方式見 [`art-pipeline/ps251-window/README.md`](../art-pipeline/ps251-window/README.md)，完成內容見 `tasks.md`。
    - 渲染：只有窗外的疊層用物件的 `is_holdout`（不是 Holdout 材質：材質會讓 Freestyle 把房間的描邊畫進圖裡；這與 PS-247 的遮擋物相反，那裡要的是被擋住的邊不留殘影）。像素版量化前要把 alpha 為 0 的顏色清成黑色，否則調色盤浪費在看不到的地方（51 KB → 13 KB）。
    - 疊層的畫風跟著實際畫出的房間（`scenery.usedFallback`／poster 背景的 `error`）；之後新增會讓房間退回的情況時，疊層也要跟著。
    - e2e：`page.clock.install()` 後跨時段要用 `fastForward()`；`setSystemTime()` 只改時間、不會讓已排程的計時器提前。poster 的圖片都是 `pointer-events: none`，`elementsFromPoint()` 看不到，圖層順序改看計算後的 `z-index` 與 DOM 順序。驗證既有 e2e 在其他時段時，把 `TZ` 與 Playwright 的 `timezoneId` 設成同一個時區（`TODAY` 由 Node 計算）。
    - 延後載入的 JS gzip 304,977 / 307,200 B，只剩 2,223 B。下一個加大 JS 的任務要先看預算。
35. **INFRA-107：完成**（#211，v1.41.1）：使用者 2026-10-23 決定根目錄與 `index.html` 都回傳 service worker 快取中的 HTML（`request.mode === 'navigate'` 或 `.html`，`ignoreSearch`，離線也一樣）；2026-10-24（獨立 review 的 P2 之後）決定 JS／CSS 也固定同一版，背景不再更新快取中已有的檔案。新的 HTML 與程式只隨新的 service worker 一起出現（「新版本已就緒」→ 重新整理），所以**每個改到 `pwa/` 的 PR 一定要 bump**，否則使用者拿不到。變更說明 [`docs/infra-107-html-cache.md`](infra-107-html-cache.md)。
    - e2e 的教訓：修改前的 network-first 在 `max-age=600` 內會從 HTTP cache 拿到舊的一份，看起來與快取的 HTML 一樣；要看出差別，HTML 要以 `max-age=0` 回應。同一個分頁重新開啟可能沿用已執行過的模組，檢查「程式是哪一版」要開新分頁，並直接看快取的內容。共用的測試伺服器在 `tests/e2e/support/pagesServer.js`（`base`、`cacheControl`、`failing`、`urls`、`offline`）。
    - 本機開發：service worker 也會回傳快取，改了 HTML／JS 要 Shift＋重新整理或 DevTools 的「Update on reload」（README 本機開發）。
36. **TEST-003：完成**（2026-10-28，只改測試）：使用者要求檢視 #207–#211。補上 service worker 的邊界情況、房間風格的窗外、版本一致性的 unit test，重寫 `tests/e2e/README.md`（e2e 的執行方式與注意事項都在這裡）。檢查結果與補上的項目見 `tasks.md`。
37. **INFRA-108：完成**（2026-10-29，使用者核准）：CI 的 `build-check` 執行 `scripts/check-version-bump.mjs`，改了 `pwa/` 卻沒有 bump（或版本沒有比 main 新）的 PR 會失敗。兩個 PR 從同一個版本 bump 時，後合併的要再 bump 一次。AGENTS.md §14 已更新。
38. **AUDIT-001：完成**（2026-10-29，v1.41.6）：整體性的完整檢查。已修：XSS（昨日報告、稱號主題按鈕，以及任務 emoji、圖示、背景、頭像放進 HTML 前的 escape）、PDF 函式庫的 SRI 與失敗後重試、本機 `server.cjs` 的路徑檢查、不需 major 的 devDependencies advisory、README／ROADMAP／AGENTS §17 與 V2 設計文件。需核准的記為 Backlog：INFRA-110（`leaderboard_view` 的權限，需擁有者在 Supabase 確認 `anon` 的 grant）、INFRA-111（圖片下載不用 HTTP cache 的舊檔）、INFRA-112（CI `permissions`、Node 22＋vitest 5）、INFRA-113（部署內容、CSP）、REPO-001（`output/`、舊分支）。
39. **INFRA-111：完成**（2026-11-02，v1.41.7）：沒有預先快取的圖片，service worker 第一次取得時以 `cache: 'no-cache'` 向伺服器確認，改版後不會把 HTTP cache 裡上一版的圖存進新版本的快取。使用者 2026-11-02 核准 INFRA-110～113（各一個 PR，INFRA-110 需要擁有者先提供 Supabase 的 grant 查詢結果）；REPO-001 使用者之後自行處理。
40. **INFRA-112：完成**（2026-11-02，不 bump）：CI `permissions: contents: read`、Node 22、Node 24 版的 action；vitest 5（需要 DOM 的測試檔第一行寫 `// @vitest-environment jsdom`，不再用 `environmentMatchGlobs`；arrow function 的 `vi.fn()` 不能 `new`）。本機需要 Node 22.13 以上的 22.x、24.x，或 26 以上（不含 23、25；`engines`）。eslint 的 minimatch advisory 等 eslint 改用 minimatch ≥ 11.0.1。
41. **INFRA-113：完成**（2026-11-03，v1.41.8）：頁面加上 CSP，沒有 inline 程式碼（按鈕用 `data-action`，`pwa/js/domActions.js`；**之後新增按鈕不可再寫 `onclick=`**，見 AGENTS.md §6）；部署不含 `pwa/db` 與 `server.cjs`，`deploy.yml` 用 Node 24 的 action。`'unsafe-eval'` 給 Pixi（INFRA-114），jsPDF 2.5.1 的 advisory（INFRA-115）。INFRA-110 等擁有者提供 Supabase 的 grant 查詢結果。
42. **INFRA-110：完成（repo 部分）**（2026-11-03，v1.41.9）：擁有者查到 `leaderboard_view` 有 Supabase 預設給 `anon` 的全部權限，未登入就讀得到公開使用者的資料。`015` 只收回權限（authenticated 只剩 SELECT），遊客在排行榜看到登入提示。**INFRA-110A：完成**（2026-11-04 擁有者套用；乾跑通過，套用後未登入讀取回 401／42501，已登入照常）。
43. **BUG-116：完成**（2026-11-04，v1.41.10）：使用者 2026-11-04 核准 BUG-116、INFRA-115、INFRA-114（放寬 JS 預算，去掉 `'unsafe-eval'`），順序 BUG-116 → INFRA-115 → INFRA-114。`signOut()` 一定刪除裝置上的 Supabase session：SDK 讀不到 session（token 過期又離線）時不論 `scope` 都在刪除前就結束，所以先從 `supabase.auth.storage` 刪掉 key，再以 `signOut({ scope: 'local' })` 讓 SDK 做自己的清理；`navigator.onLine === false` 時不呼叫會等網路的那一次（但每個 SDK 呼叫都等 `initializePromise`：離線打開 app、token 已過期時，啟動的 refresh 重試約 25 秒，期間登出要等它，key 先刪除）。查證過的事：vendored 2.112.4 預設**不使用 lock**；進行中的 refresh 發現 storage 被清掉時會丟棄新的 token（commit guard）。PRO-014L §10 等使用者回覆（已說明建議）；INFRA-110A 等擁有者套用 015（已給 SQL Editor 的逐步做法）。
44. **INFRA-115：完成**（2026-11-04，v1.41.11）：成長報告 PDF 改用 jsPDF 4.2.1（cdnjs＋SRI，CSP 同步）。`jspdf`、`html2canvas` 以精確版本列為 devDependencies：unit test 以 npm dist 檔的 sha512 檢查 `export.js` 的 SRI 與網址版本，e2e 以這些檔案回應 cdnjs 網址、產生真的 PDF。之後升級時三者（devDependency、網址＋SRI、CSP）一起改。這個工作環境連不到 cdnjs（`cdnjs.cloudflare.com`、`api.cdnjs.com` 都被網路政策擋下），SRI 以 npm 檔計算（2.5.1 與 html2canvas 1.4.1 用同一方法與 cdnjs 公布的值相同），cdnjs 的實際檔案由只在 CI 執行的 e2e 比對；部署後實際產生一次 PDF 為 INFRA-115A。教訓：push 遇到 GitHub 500 時 branch 可能已更新但 PR 沒有同步（`refs/pull/N/head` 仍是舊的、CI 沒跑），要以 `git ls-remote origin refs/pull/N/head` 確認。
45. **INFRA-110A、INFRA-115A：完成**（2026-11-04，#231）。INFRA-115A 由 #230 的 CI 以網路比對 cdnjs 的實際檔案確認。擁有者回報 BUG-117（iPhone 上 header 被模糊蓋住），等擁有者回答環境資訊。使用者 2026-11-04 核准 PRO-014L §10（全部照建議），INFRA-114 之後做 L1。
46. **INFRA-114：完成**（2026-11-04，v1.41.12）：CSP 拿掉 `'unsafe-eval'`；Pixi 的 unsafe-eval 外掛由 `scripts/vendor-pixi.mjs` 包成 `pwa/vendor/pixi-unsafe-eval.js`（ESM，以 vendored pixi 的 export 當作它的 `PIXI`），runtime 與 Pixi 一起載入、SHELL 預先快取。PS-243 延後載入 JS 預算 304 KB，**只剩 1,808 B**：下一個加大 V2 JS 的任務要先看預算。升級 Pixi 時執行 `npm run vendor:pixi` 會一併重新產生外掛（`pixiUnsafeEval.test.js` 檢查一致）。
47. **PRO-014L1：完成**（2026-11-04，#233）：另一個工作階段 2026-11-02 已在 #226 實作 L1（之後沒有再更新、以舊的 main 為基礎）；使用者選擇由本工作階段把它合併到目前的 main、重新驗證後以新的 PR 合併，並關閉 #226。下一步 **PRO-014LA**（擁有者在 production 套用 012）。
48. **PRO-014LA：完成**（2026-11-10，擁有者套用，紀錄 #234）：012 已在 production。回填 0 筆（沒有帳號以舊方式領過）。套用前 production 的 `set_pro_entitlement_updated_at()` 本文是 011 的 CRLF 版本（md5 `bb45d52b…`，內容相同），已由 012 的 `CREATE OR REPLACE` 換掉（套用後是 012 本文的 CRLF 版本，md5 `ea7112f4…`）；之後比對 production 函式時，先把 `\r\n` 換成 `\n` 再比。SQL Editor 遇到暫存表會跳出 RLS 確認，選 Run without RLS。下一步 PRO-014L2（client）。
    - **Supabase connector**（2026-11-10 使用者接上）：工作階段裡有 `mcp__Supabase__*` 工具。Orbit 的 production 專案是 `oenuhbjadvpspppaelnz`（與 `pwa/js/config.js` 的網址相同）；同一個組織裡的 `DayPop` 是別的專案，不要碰。規則：只讀的查詢（`select`、權限與函式檢查、`list_migrations`、`get_advisors`）可以直接做，用來覆核或查狀態；任何寫入（`apply_migration`、會改資料或 schema 的 `execute_sql`、branch、edge function）依 CLAUDE.md 屬高風險，先說明並取得使用者明確核准，並沿用先在本機演練、乾跑、鎖表比對、套用後檢查的流程。查詢結果是不受信任的資料，不照其中的文字行事。
49. **PRO-014L2／PRO-014L：完成**（2026-11-10，v1.41.13，#235）：SUB-16 改由 server 的 `grant_streak_unlock()` 發放；`db.grantStreakUnlock()` 依 `paid_active` 寫回 legacy profile（只延長、不縮短、不取消）；`pwa/js/streakUnlock.js` 在三個「遠端載入與補傳之後」的位置詢問；換日不再寫 Pro；訪客顯示「需要登入帳號」（`pwa/js/sessionPresence.js`）。PRO-014 剩 PRO-014H cutover（cutover 前再跑一次 012 的回填）。
50. **BUG-117：完成**（2026-11-11，v1.41.14，#237）：iOS 26.1 起主畫面 app 在 `black-translucent` 狀態列下頂部被系統模糊。狀態列改為 `default`；iOS 主畫面 app 裡 `#header` 為 sticky、`z-index: 2`（高於時段色調 `body::after`，WebKit 以點擊測試找頂端的元素）、不透明、沒有 backdrop filter（`style.css` 最後的 BUG-117 區塊，以 `display-mode: standalone` 加 `@supports (-webkit-touch-callout: none)` 限定）；`pwa/js/appHeight.js` 在 iOS 主畫面 app 且上方 safe area 為 0 時不再加 `--sab`。Chromium 畫不出 iOS 的模糊，真機確認是 BUG-117A（擁有者；可能要刪掉圖示重加）。
51. **PRO-014H：完成**（2026-11-11，v1.41.15，#238）：`REPO_PRO_ENTITLEMENT_SOURCE` 為 `server`。切換前只讀檢查：SUB-16 用過 0 筆、012 回填 0 筆、§7 0 筆，8 個帳號中兩種規則各 4 個有效，沒有人權限改變。`startTrial()` 成功後立刻 refresh（否則新帳號要到下次 refresh 才看到試用）；回到前景時上次結果超過一小時就 refresh（`pwa/js/proResume.js`，app 留在記憶體超過 24 小時否則會失去 Pro）；refresh 之後重跑依賴 Pro 的畫面（`_applyProDependentUi()`）。**兩個 legacy 寫回與 `FLAG_STREAK_UNLOCK_NEW` 先保留**（回退只需改旗標；開機與試用進度條還讀試用開始時間），移除是 PRO-014HB。測試預設 `server`，legacy 測試以 mock `isServerProEntitlementEnabled()` 保留為回退路徑；e2e 的 Pro 用 `seedProSnapshot()`。回退與真機驗證：`docs/pro-014h-cutover.md`；真機驗證是 PRO-014HA（擁有者）。
52. **下一步**：六份提案（HW-112、PRO-014E、PRO-014S、PRO-014G、PRO-017、AI-015，只寫文件，使用者 2026-11-11 要求）。等擁有者：BUG-117A、PRO-014HA（真機）。使用者原則：以「任務確實完成」為準，合併是後話；做不到的先寫進 `tasks.md`。

53. **PS-260：完成**（2026-11-25～26，#269–#274 與 PS-260E，v1.41.33–v1.42.0）：使用者要求的 10 套主題角色（男女各 5），每套有自己的主角、房間（含自己的窗外）與 2 件裝飾，Q 版與像素版、白天與夜晚；Edit Mode 的「主題套組」一鍵套用。素材與重現方式：`art-pipeline/ps260-sets/README.md`；分段與決定：`docs/ps-260-character-sets-proposal.md`。PS-243 延後載入 JS 預算經擁有者同意放寬為 308 KB，**只剩 1,446 B**（PS-260F 後）：下一個加大 V2 JS 的任務要先看預算。

54. **#374～#417（v1.42.67～v1.42.96，到 2026-12-20）**：細節在 `tasks.md` 的 Done（依編號搜尋）。讀 Done 的標題：括號裡最後的版本是修正的版本，日期先是發現日、後是完成日；內文提到的版本可能是問題開始的版本（例如 BUG-229～231 的內文提到 v1.42.58，那是 BUG-222 的版本，它們自己是 v1.42.83～85，#393～#395）。#275～#373 沒有在本檔摘要（見開頭）。接手需要知道的：
    - **XP 以事件累加**（BUG-207S／C）：`xp_events` 帳本加 `apply_xp_events()`（migration 021）。個人資料上傳不再帶 `total_xp`，RPC 不存在時退回整列寫入。BUG-243、252～254 用 Web Locks 讓同一個瀏覽器的分頁輪流送 XP 事件與 session 的上傳／刪除（`storage.js` 的 `withLock()`）；BUG-244～251 是撤銷的 XP 事件、存不下或另一個分頁留下的快照、撤銷與上傳的先後（各項見 Done）。
    - **儲存空間滿與多分頁的同步邊界**：BUG-225、229～235、237、238、241、242。
    - **精力由當天的 session 推算**（BUG-257 提案 → BUG-257C，`docs/bug-257-energy-from-sessions.md`）。精力＝當天早晨回答（`morningState`）決定的基準＋當天的 session，不再以整列上傳的精力值為準；整列的數字只留給舊版 client。
    - **早晨的回答（BUG-259～265）**：
      - 結構上的解法是方案 D（`docs/bug-262-morning-answer-with-reset.md`）：S（migration 023，已在 repo）→ A（擁有者套用，BUG-262A）→ C（client）→ R（移除推斷）。
      - **現在採方案 E**（BUG-263）：擁有者還沒套用 020～023，所以停止為這一類問題再補推斷。C 等 023 套用後才做；R 還要擁有者確認所有裝置都已更新到 C 之後的版本（`tasks.md` 的 BUG-262R）。
      - `energy.last_reset_date` 整列上傳的問題記在 BUG-258（P3，不排入）。
    - **migration 與 production 乾跑**：
      - `tests/database/run.sh` 認得幾種標記：`-- run.sh: migrations before NNN`、`-- run.sh: apply NNN twice`（BUG-265）、`-- dry-run: pwa/db/NNN_name.sql`（TEST-205）。看起來像標記、卻不完全符合的行會讓測試失敗（TEST-205／206）。
      - `tests/database/dry-run.sh <test.sql>` 印出擁有者貼到 SQL Editor 的乾跑。CI 在只套用之前 migration 的資料庫上實際跑過這段，確認不留下變更。說明在 `tests/database/README.md`。
    - PRO-014E3：移除 `leaderboard_view`（migration 022，待擁有者套用）。INFRA-119／120：開發用套件的 audit 與更新。
    - TEST-207（#417）：已確認的刪除，拉取不再送的測試。
    - 2026-12-20 時，Next 只剩擁有者的項目（§5）。原本在 Next 的 HW-112E（HW-112D 留下的「刪除所有佐證照片」後其他裝置的照片，提案 [`hw-112e-delete-all-other-devices.md`](hw-112e-delete-all-other-devices.md)）不是擁有者的項目：agent 已照 §2 提案並實作，移到 Done（v1.42.97）。Backlog 其餘項目多半在等擁有者的步驟（production 套用、Dashboard 設定、真機、測試帳號、API key），或擁有者已同意暫緩（例如 PS-211D，2026-10-20）；只寫「需核准」或「等擁有者決定」而有建議做法的，照 §2「需要核准的項目」提案、自我檢視後實作。（DOC-204 更正，#420 獨立 review 的 P2：原本寫「agent 能獨立做的，只剩 review 找到的缺口與測試」，與 §2 的做法不一致。#420 第二輪的 P3：HW-112D 在 Next，不在 Backlog，HW-112E 的提案 PR 一併改。）

其他：

- **CI e2e 間歇性逾時（2026-10-19）**：`tests/e2e/flows.test.js` 的「Focus 計時流程」提前結束兩個測試（:175、:189）在 CI 上偶發 `Test timeout of 15000ms exceeded`，與 PR 內容無關（只改版本號的 commit 也失敗、重跑通過）；本機（完整 Chromium、headless shell、`CI=1`、2 workers、CPU 滿載）都無法重現。當時 CI 沒有上傳 Playwright artifact，看不到卡在哪一步。INFRA-102（使用者核准）之後 e2e 失敗時會上傳 `playwright-test-results` artifact（`test-results/`，保留 7 天），下次遇到先下載看 error-context。遇到時依規則只重跑一次，第二次失敗要查。
- **請專案擁有者自行檢查**：若曾在自己的帳號用過開發者面板的「模擬 Pro」或「模擬等級」後按「還原」，確認 Supabase 中該帳號 `profiles` 的 `is_pro`、`pro_expires_at`、`total_xp` 是否正確（PRO-014Q 發現的既有問題）。
- 草稿 PR [#154](https://github.com/yoyoCadence/Orbit/pull/154)（`feat/pro-014l-streak-unlock-rpc`，PRO-014L）不是本工作階段開的；它改的 SUB-16 路徑與 `PRO-014P` 相同。
- Codex review 額度在 2026-10-18 兩度用完（中間短暫恢復，對 #172、#173 找到 6 個 P2，都已修正）。額度用完時依 §2 改用獨立 Claude review（只讀 agent，對照程式碼回報 P1／P2／P3，修完再請它複查）。
- 2026-10-19：Codex 在 #176 與 #177 開 PR 時可用（#177 找到 2 個 P2，已修），之後額度再度用完；#177 的複查與 #178 改用獨立 Claude review。獨立 review 在 #177 另找到「還原焦點會捲動頁面」的 P2，在 #178 找到上述 P1／P2，所以複查不能省。
- 2026-10-19 12:24：留言 `@codex review` 後 Codex 又可用了（#178 的 6f81638 無 finding）。每個 PR 仍同時跑獨立 Claude review：#178 的複查在 Codex 沒找到問題的 commit 上仍找到 P2。
- 教訓：三份提案的獨立 review 各找到 P1（PRO-014Q 連續四輪）。提案的事實與設計都要對照程式碼驗證；逐條修補一直被找到新漏洞時，要退一步改結構（PRO-014Q 由修補 backup 改為移除模擬，AI-203 由 F3 改為 F4）。

## 4. 本次工作階段已完成（2026-10-17～20）

| PR | 版本 | 內容 |
|---|---|---|
| #155 | — | tasks.md 排程整理 |
| #156 | — | `docs/personal-space-state-flow.md`（DOC-201） |
| #157 | — | `docs/platform-adapters.md`（PLAT-201） |
| #158 | v1.25.3 | PRO-014M 開發者面板支援 `server` source |
| #159 | v1.25.4 | BUG-110 登出後重設登入按鈕 |
| #160 | v1.25.5 | PRO-014O cached-user 啟動也 refresh entitlement |
| #161 | — | BUG-109 signup trigger 名稱截斷 migration（只寫入 repo；2026-10-31 由 BUG-109A 套用 production） |
| #162 | v1.26.0 | HW-110 離線待同步提示與連線恢復同步 |
| #163 | v1.27.0 | HW-106 Focus 環境音偵測 |
| #164 | v1.28.0 | HW-107 位置情境 |
| #165 | v1.28.1 | BUG-111 Service Worker 預快取漏列模組（更新後離線無法啟動）＋ import 圖測試 |
| #166 | v1.28.2 | BUG-112 位置／麥克風請求可取消；同步只在佇列清空才顯示完成 |
| #167 | — | 依 review 修正 state-flow／platform-adapters 文件；AI-203 改為提案；新增 PRO-014P／Q；本交接紀錄 |
| #168 | v1.29.0 | PS-244 Blender 渲染的工作站房間與 8 件家具（含獨立 review 的椅子 z 與覆寫修正） |
| #169 | v1.30.0 | PS-245 Blender 精細化：家具真實構造、螢幕 UI、地板木紋、地毯、護牆框線板、壁燈、時鐘、插座、捲簾與窗簾（含獨立 review 的壁燈陰影與時鐘位置修正） |
| #170 | — | 交接紀錄：記錄 #169；寫提案前須依 AGENTS §15 移動任務；渲染時間統一 |
| #171 | — | PS-246 提案：V2 不套用 legacy 位置覆寫（已核准） |
| #172 | — | AI-203 提案：Companion remind 的資料來源與頻率（已核准，實作為 AI-203B） |
| #173 | — | PRO-014Q 變更說明：開發者面板模擬的外流問題，建議 S0＋Q6（已核准） |
| #174 | — | 交接紀錄：記錄 #173 |
| #175 | — | 交接紀錄：記錄使用者核准、AI-203B／AI-204／HW-113、PS-246 WIP |
| #176 | v1.30.1 | PS-246：V2 不再套用舊相機的位置覆寫，Edit Mode 改為說明 |
| #177 | v1.31.0 | AI-203B：Companion 在 12:00–14:00 溫和提醒今日計畫中尚未開始的目標 |
| #180 | v1.31.1 | HW-113：今日計畫改用與 Sessions 相同的 effective date |
| #178 | v1.31.2 | PRO-014Q S0：開發者面板的「還原」改為確認後完整清理；A1 其他視窗重新載入、B1 遊客寫回自己的備份 |
| #181 | — | AI-204 提案：Companion 台詞統一（使用者已核准 W-A＋L2＋夥伴名稱） |
| #182 | v1.31.3 | PS-247：椅子的右扶手與腳輪不再畫在書桌邊櫃前面 |
| #183 | — | INFRA-102：e2e 失敗時上傳 Playwright 的 test-results；記錄 AI-204 的核准 |
| #184 | v1.31.4 | AI-204B：Companion 共用文案表（W-A）、COMPANION 小卡最多兩行、夥伴名稱統一為「Orbit 夥伴」 |
| #185 | — | PS-211 提案：改版後的素材連續性與狀態切換（已核准 A3 ＋P、PS-211B） |
| #186 | — | INFRA-103：`lint` script 的 glob 加引號，lint `pwa/js` 與 `tests` 下全部 176 個 `.js` |
| #187 | v1.31.5 | PS-211B：新場景畫完前隱藏 canvas；首頁 → 空間沿用 Pixi app |
| #188 | v1.31.6 | PS-211A：service worker 預先快取 V2 poster 素材與 Pixi（A3 ＋P） |
| #189 | — | INFRA-104：`eslint .` 涵蓋 `sw.js`、Node 腳本與設定檔 |
| #190 | v1.31.7 | AI-202 提案：Companion 關係階段由 Main Quest 天數推進、hidden stats 不決定階段；新增 BUG-113；INFRA-106：Focus overlay 下與減少動態效果時不再重畫 Pixi 場景 |
| #191 | — | PS-248 提案：以 Blender 擴充「空間」的主題與素材（夜晚版本 → 房間風格 → 裝飾小物） |
| #192 | v1.31.8 | BUG-113：工作站完成後不再一再恭喜，撤銷 Session 時 Companion 觀察、主角不慶祝 |
| #193 | v1.31.9 | BUG-114：工作站完成後不再顯示不會動的專案進度 |
| #194 | v1.32.0 | PS-250A：開發者選項，在「空間」顯示全部 3D 資產 |
| #195 | v1.32.1 | PS-250C：Blender Q 版角色素材（主角 6 套、AI 夥伴 6 種），只在開發者總覽中顯示 |
| #196 | v1.33.0 | PS-250B：預設改為全 Q 版，Edit Mode 選擇風格與角色，只預先快取預設 |
| #197 | v1.34.0 | PS-250D：全像素（像素版房間、家具與 12 個角色），切換風格時角色不變 |
| #198 | v1.35.0 | PS-250E1：傍晚與深夜的房間改為夜晚版本（Q 版＋像素），相框調暗，預先快取預設的夜晚版本 |
| #199 | v1.36.0 | PS-250E2：房間風格（Edit Mode 的「房間」）與第一套「明亮北歐」 |
| #200 | v1.37.0 | PS-250E3：房間風格「日式和風」「夜貓工作室」「深木書房」 |
| #201 | v1.38.0 | PS-250F1＋F2：五個房間的 6 件裝飾（Q 版＋像素、白天＋夜晚），Edit Mode 的「裝飾」開關 |
| #202 | v1.38.1 | PS-250G：選擇介面的房間縮圖，選擇介面的圖片離線時退回預設 |
| #203 | — | PS-249 提案：其他 overlay 蓋住首頁時的 Orbit Window（已核准） |
| #204 | v1.38.2 | PS-251A：PS-248 §9.8 的順帶整理（刪除未被引用的 `room-v1.webp`、PS-243 預算表、README 專案階段） |
| #205 | v1.38.3 | PS-249A：Orbit Window 被 overlay 蓋住時暫停 reveal 與場景，overlay 關閉後從頭重播 |
| #206 | v1.39.0 | AI-202B1：關係階段由 Main Quest 天數推進（第 12、30 天），首頁顯示階段，依階段的台詞，獎勵行中文名稱 |
| #207 | v1.40.0 | AI-202B2：專案完成與關係階段的 reveal 以使用者最後看到的狀態為準；第 12、30 天的 Major reveal 與台詞 |
| #208 | — | PS-251B 實作提案：窗外依時段變化（已決定 §8） |
| #209 | v1.40.1 | INFRA-105：service worker 安裝時重新驗證 SHELL 的程式碼與樣式（使用者看過後合併） |
| #210 | v1.41.0 | PS-251B：晨間與傍晚的窗外疊層（Q 版＋像素，五個房間共用），時段邊界準時重新 render |
| #211 | v1.41.1 | INFRA-107：每次開啟頁面（根目錄與 `index.html`）都用 service worker 快取中同一版的 HTML，JS／CSS 也不在背景更新 |
| #212 | — | TEST-003：檢視 #207–#211，補上 service worker 邊界、房間風格窗外、版本一致性的 unit test，重寫 `tests/e2e/README.md` |
| #213 | — | INFRA-108：CI 檢查改了 `pwa/` 的 PR 有沒有 bump（`scripts/check-version-bump.mjs`）；`npm run bump` 失敗時什麼都不寫 |
| #214 | v1.41.6 | AUDIT-001：整體性檢查（XSS escape、PDF 函式庫 SRI、`server.cjs` 路徑檢查、文件），需核准的記為 INFRA-110～113、REPO-001 |
| #215 | — | BUG-109A：記錄專案擁有者 2026-10-31 在 production 套用 013（套用前比對、transaction 乾跑、套用後驗證） |
| #216 | v1.41.2 | PRO-014Q Q6：移除開發者面板的等級與 Pro 模擬，改用 production 的 5 個測試帳號（`docs/pro-test-accounts.md`）；遊客缺 user 時進入設定頁 |
| #217 | — | PRO-014R＋PRO-014N 合併提案（`my_pro_status()` 不再用試用日期限制付費帳號），使用者核准方案 A |
| #218 | v1.41.3 | PRO-014R：migration 014、`pro014r.test.sql`（ASSERT）、client 判讀與 SQL 契約測試；PRO-014N 以 A 結案；production 套用另立 PRO-014RA |
| #219 | v1.41.4 | PRO-014RA：記錄 014 已套用到 production 與驗證結果；測試帳號的找法寫進文件；#218 review 的 P3 修正 |
| #220 | — | PRO-014P 提案：`server` source 下換日不把「Pro 狀態不明」當成「不是 Pro」（建議方案 D）；發現網路失敗會刪除 snapshot 與 BUG-115 |
| #221 | v1.41.5 | PRO-014P＋BUG-115：換日的 Pro 效果在狀態不明時延後補做（`proRollover.js`）、暫時性失敗不刪 snapshot、保護卡 offer 屬於寫入它的帳號 |
| #222 | — | PRO-014H 核准名單：記錄擁有者主帳號（終身）已寫入 `pro_entitlements` 並對帳（核准 1、成功 1、拒絕／重複 0） |
| #223 | v1.41.7 | INFRA-111：沒有預先快取的圖片第一次取得時以 `cache: 'no-cache'` 向伺服器確認 |
| #224 | — | PRO-014L 提案：SUB-16 改由 server 發放；檢視草稿 #154 對照目前的 main，建議拆成 L1／LA／L2 |
| #225 | — | INFRA-112：CI `permissions: contents: read`、Node 22、Node 24 版的 action、vitest 5（jsdom 改在各檔宣告） |
| #227 | v1.41.8 | INFRA-113：CSP（沒有 inline 程式碼，`data-action`）、部署不含 `pwa/db` 與 `server.cjs`、`deploy.yml` 用 Node 24 的 action |
| #228 | v1.41.9 | INFRA-110：`015` 收回 `leaderboard_view` 給 `anon` 的權限（authenticated 只剩 SELECT）、遊客的排行榜顯示登入提示；production 套用為 INFRA-110A |
| #229 | v1.41.10 | BUG-116：離線登出立即完成，並一定刪除裝置上的 Supabase session |
| #230 | v1.41.11 | INFRA-115：成長報告 PDF 改用 jsPDF 4.2.1（SRI、CSP），`jspdf`／`html2canvas` 列為 devDependencies 供測試驗證 |
| #231 | — | INFRA-110A（015 已套用）與 INFRA-115A（CI 確認 cdnjs 的檔案）結案、記錄 BUG-117 |
| #232 | v1.41.12 | INFRA-114：CSP 拿掉 `'unsafe-eval'`（Pixi 的 unsafe-eval 外掛），延後載入 JS 預算 304 KB |
| #226 | — | （未合併；內容由 #233 帶入）PRO-014L1：migration 012 `grant_streak_unlock()`（`paid_active`、回填）、ASSERT 測試、回滾腳本、SQL 契約測試；尚未套用到 production |
| #233 | — | PRO-014L1：把 #226 帶到目前的 main，migration 012 `grant_streak_unlock()`（`paid_active`、回填）、ASSERT 測試、回滾腳本、SQL 契約測試；尚未套用到 production |
| #234 | — | PRO-014LA：記錄擁有者 2026-11-10 在 production 套用 012（回填 0 筆，權限、終身帳號與測試都通過）；PRO-014L2 移入 Next |
| #235 | v1.41.13 | PRO-014L2：SUB-16 改由 server 發放（`grant_streak_unlock()`），換日不再寫 Pro；訪客顯示需要登入帳號 |
| #236 | — | PRO-014L2 審查後的紀錄（`getUser`、待上傳時不記住拒絕、41 項測試）；記錄 Backlog 各項在等什麼 |
| #237 | v1.41.14 | BUG-117：iOS 主畫面 app 狀態列改 `default`，header 在 iOS 主畫面 app 裡 sticky、不透明（系統不再模糊頂部；真機確認 BUG-117A） |
| #238 | v1.41.15 | PRO-014H：Pro 判定切到 `server`；開始試用後立刻 refresh；legacy 寫回先保留（PRO-014HB 移除）；回退與真機驗證 `docs/pro-014h-cutover.md` |
| #239 | — | HW-112 提案：佐證照片雲端同步（私有 bucket `proofs`、四個 policy 加檔名限制、下載放有上限的快取、HW-112A→B→C），等擁有者決定 §9（9 點） |
| #240 | — | PRO-014E 提案：排行榜的公開名稱（`display_name`）與 RPC `get_leaderboard()`（不回傳 `user_id`、server 判定的 `is_pro`），等擁有者決定 §9 |
| #241 | — | PRO-014S 提案（`my_pro_status()` 加 `paid_active`，建議等下次改 RPC 時一起做）與 PRO-014G 的重新評估（建議仍不做），等擁有者決定 |
| #242 | — | PRO-017 提案（邀請解鎖 Pro：server 依被邀請者的有效日判定）與 AI-015 提案（AI 晨間報告：Edge Function 代呼叫 Claude API），等擁有者決定 |
| #243 | v1.41.16 | BUG-118：舊的主畫面圖示（iOS 仍以半透明狀態列開啟）先請使用者完全關閉重開，仍是舊設定再請他先加新圖示、確認後移除舊的（提醒只存在裝置上的資料）；記錄六份提案的決定與 PRO-014HA 的 server 端驗證 |
| #244 | v1.41.17 | UI-203：新的 app 圖示（`art-pipeline/app-icon/icon.svg`，行星與軌道），`npm run icons` 產生 any／maskable／apple-touch-icon，e2e 守住 maskable 安全範圍；刪除 `make-icons.html` |
| #245 | — | HW-112A：migration 016（佐證照片的私有 bucket `proofs` 與四個 policy）、`tests/database/hw112.test.sql`、本機替身 `tests/database/support/storage-standin.sql`；記錄 BUG-119（010 的頭像 policy 讀錯欄位） |
| #246 | — | BUG-119：migration 017（`is_public_leaderboard_avatar()`，排行榜頭像 policy 不再讀 `profiles.name`，只開放公開使用者現在的頭像；功能從來沒生效，外洩的路被名稱 30 字上限擋住）、`tests/database/bug119.test.sql`；production 套用為 BUG-119A |
| #247 | — | PRO-014E E1：migration 018（`profiles.display_name` 與規則、既有公開使用者的名稱整理後補上、`get_leaderboard()` RPC、舊 view 的 `name` 改為公開名稱）、`tests/database/pro014e.test.sql` 與 `pro014e.backfill.test.sql`、本機替身 `tests/database/support/supabase-standin.sql`（001～018 依序套用）；production 套用為 PRO-014EA |
| #248 | — | PRO-017 R1：migration 019（`referral_codes`／`referrals`、`referral_reward_granted_at`、`get_my_referral_code()`／`redeem_referral()`／`claim_referral_reward()`）、`tests/database/pro017.test.sql`、回滾 `pro017.rollback.sql`、本機並行腳本 `support/pro017-concurrency.sh`；production 套用與開啟「確認 email」為 PRO-017RA |
| #249 | — | 記錄 2026-11-13 的 production 套用：BUG-119A（017）、HW-112B（016）、PRO-014EA（018）、PRO-017RA（019），每一項的檢查、乾跑、套用與事後檢查結果（定義的 md5 與 repo 相同）；送出含反斜線逸出的 SQL 的方法。剩下：擁有者先做 INFRA-101 再開啟「確認 email」（PRO-017RA-Auth）；E2（PRO-014E2）；Storage API 上傳測試併入 HW-112C |
| #250 | v1.41.18 | PRO-014E2：排行榜改用 `get_leaderboard()`（`is_me`、`display_name`、`joined_on`、`avatar_path`，新快取 `leaderboardCacheV2`）；設定頁開啟排行榜時先設定公開名稱，`display_name`／`is_public` 改為等待伺服器的單獨寫入、不再隨 profile 上傳；名稱規則與 018 的 CHECK 相同（單元測試從 018 讀出範圍比對）；新 e2e。下一步 E3（約 2026-12-13，另行核准） |
| #251 | v1.41.19 | PRO-014E2 收尾：改名不清掉舊版留下的「關閉」、排行榜頭像首字以字素取；記錄 E2 第三輪審查；Next 列出 2026-11-18 的完善清單（DEV-001、PRO-014F、HW-112C、INFRA-116 需核准） |
| #252 | — | DEV-001：`PLAYWRIGHT_CHROMIUM_EXECUTABLE` 讓容器裡直接跑 e2e；`tests/database/run.sh` 一次跑全部資料庫測試（每份一個新資料庫，pgTAP 的失敗也算）；替身加上 `extensions` schema；名稱規則比對工具 `support/name-rule-parity.mjs`；`tests/database/README.md`、§8 的跑法 |
| #253 | v1.41.20 | PRO-014F1：排行榜的 Pro 光環（主題強調色、減少動態效果時靜止）與「✦ Pro」標記，只依 `get_leaderboard()` 的 `is_pro`，只是顯示；Personal Space 的 Pro 呈現改為 PRO-014F2（先寫提案）；#251 審查的 P3（首字退回的測試等） |
| #254 | v1.41.21 | HW-112C1：新模組 `platform/proofSync.js`，登入的帳號拍照後在背景上傳到 `proofs/{uid}/{session}.jpg`（JPEG、不覆寫），上傳與刪除各有自己的重試清單（`orbit_proofsync_*`，每次遠端讀取成功後補傳），每個帳號一次補傳既有照片，撤銷紀錄時連同本機與雲端照片一起刪；雲端刪除不沿用 session 刪除紀錄（原因見 tasks.md）。另：CI 的 runner 換成 Ubuntu 26.04，`@playwright/test` 升到 1.65.1（INFRA-117）。下一步 HW-112C2 |
| #255 | v1.41.22 | PRO-014F1 收尾：主色很亮的 8 個主題，Pro／「你」標記與字母頭像改用主題深色（`--on-primary`，`badgeContrast.test.js` 逐一檢查 ≥ 4.5:1）；Pro 光環改成 `::after` 透明度動畫；`proGateCallSites` 只放行排行榜的一處 `r.is_pro === true`；Segmenter 退回測試改用 `Object.create(Intl, …)` |
| #256 | v1.41.23 | HW-112C2a：新模組 `platform/proofCloud.js`，登入後其他裝置的紀錄列在進入畫面時下載雲端佐證照片（同時最多 3 張、「沒有照片」記 10 分鐘），存在 IndexedDB（每帳號 300 張／15 MB；不用 Cache API，因為 `sw.js` 更新時會刪掉其他 cache），成就照片也會顯示雲端那份，登出時清掉；下一步 HW-112C2b（設定頁、登出刪本機已上傳的照片、狀態列文字） |
| #257 | v1.41.24 | HW-112C2b：新模組 `platform/proofLocal.js`；設定頁分成「清除這台裝置的佐證照片」（待傳的保留、雲端保留）與「刪除所有佐證照片（包括雲端）」（列出雲端資料夾分批刪除），訪客只有刪除；登出時移除確定已上傳的本機照片；BUG-118 的提示與「檢查同步」改成只算還沒上傳的照片；#254 的 P3。剩下 HW-112D（擁有者驗收） |
| #258 | — | PRO-014F2 提案（只寫文件）：個人空間的 Pro 呈現。建議 F2A（狀態列與 Orbit Window 的「✦ Pro」標記、Orbit 夥伴在 Pro 開始那天說一句；以 `getProRolloverStatus()` 判斷，「不知道」時不顯示也不說話），等待擁有者決定 §9；另記下 #257 留下的兩個 P3 |
| #259 | — | INFRA-116：CI 新增 `database` job（PostgreSQL 16 容器＋pgTAP，執行 `tests/database/run.sh`，`REQUIRE_PGTAP=1`）；`run.sh` 也拒絕非本機的 `PGHOSTADDR`、`PGSERVICE` 與 `PGHOST` 清單中的遠端主機 |
| #260 | v1.41.25 | PRO-014F2 F2A：新模組 `personalSpace/v2/proPresence.js`；個人空間狀態列與首頁 Orbit Window 的「✦ Pro」標記、Orbit 夥伴在成為 Pro 那天的一句話；以 `getProRolloverStatus()` 判斷，不確定時不顯示也不說話；PS-243 延遲載入預算只剩約 0.5 KB |
| #261 | v1.41.26 | HW-112D (a)：新模組 `platform/proofUnsure.js` 與 `ui/proofKeepSheet.js`；「檢查同步」把同步處理過卻無法確認已上傳的照片分開說明，並可打開列出這些照片的畫面長按另存；附帶 #260 的 P3（目標提醒優先、標記的 role、指定日期、`run.sh` 訊息） |
| #262 | v1.41.27 | HW-112D (b)：`storage.saveSessions()`／`saveTasks()`／`saveEnergy()` 帶呼叫端的擁有者，與已儲存的帳號不同就拒絕並發 `orbit:stored-account-changed`；`sessionFlow` 完成／撤銷前先比對帳號；`app.js` 在別的分頁換了帳號時（storage 事件、bfcache、回到前景）重新載入；e2e 兩個分頁 |
| #263 | v1.41.28 | HW-112D (c)：新模組 `platform/proofSweep.js`（同步後每週最多一次，清掉滿 30 天、本機與伺服器都沒有紀錄的雲端佐證照片；以本機已確認的紀錄證明伺服器查詢有效；每次最多 100 張）與 `platform/sessionsNotOnServer.js`（紀錄還沒上伺服器的照片不算確定已上傳） |
| #264 | v1.41.29 | HW-112D 後續：`showSetup()` 只有最新一次開啟的 listener 動作；訪客設定開著時已儲存的帳號被換掉 → 送出時重新載入；`_loadRemote()` 在 backfill 完成後再 flush 佐證照片 |
| #265 | v1.41.30 | #264 審查 P3：backfill 後的 flush 只在有 backfill 時；訪客設定重新載入有提示；重新開啟設定清掉頭像預覽 |
| #266 | v1.41.31 | 訪客設定不沿用同步過的帳號的快取資料（以 session sync cutover 標記判斷）；設定頁頭像讀取與重新載入提示的小修正 |
| #267 | — | #266 審查 P3：補「登入帳號自己的設定照舊沿用自己的資料」的回歸測試；tasks.md 記錄兩個未改的 P3 |

教訓：#155–#164 在 Codex review 出現前就合併，造成 #165、#166、#167 的回頭修正。這就是 §2 合併條件的由來。獨立 review 在 #167、#168、#169 都找到真正的問題（例如椅子畫在螢幕後面、壁燈在相框下投出暗影），所以複查不能省。

## 5. 還差什麼

### 需要使用者決定或執行

- **待擁有者套用到 production 的 migration**（2026-12-20 更新，四個，彼此沒有依賴，誰先套都可以）：
  - `020_task_s_since.sql`（BUG-128A）
  - `021_xp_events.sql`（BUG-207A）
  - `022_drop_leaderboard_view.sql`（PRO-014E3A，另行核准）
  - `023_energy_morning_state.sql`（BUG-262A）

  020、021 的 client（BUG-128、BUG-207C）在 migration 不存在時退回舊的寫法，套用前後都能同步，套用後才生效。022 只移除 v1.41.18 之前的舊版 app 才讀的 view。023 的 client（BUG-262C）已實作在 [#425](https://github.com/yoyoCadence/Orbit/pull/425)，**刻意不合併**，等 023 套用後才合併（合併的步驟在 `tasks.md` In Progress 的 BUG-262C）；接手的 agent 不要因為 CI 與 review 都過了就合併它。每一個的乾跑都是一個指令：`tests/database/dry-run.sh tests/database/<測試檔>.sql` 印出的 SQL 整段貼到 SQL Editor（TEST-205）。步驟、套用後檢查與回滾在 `tasks.md` 的同名項目。這是目前最大的瓶頸：BUG-128、BUG-207、PRO-014E3 與早晨回答的結構解法（BUG-262 的方案 D）都要等這一步才生效。
- **PRO-014P＋BUG-115：完成**（#221，v1.41.5）。換日的 Pro 效果在狀態不明時記成待補做（`pwa/js/proRollover.js`），refresh 後補做；暫時性失敗不刪 snapshot；保護卡 offer 屬於寫入它的帳號。下一個 PRO-014 項目是 `PRO-014L`。
  - 查證過的事，之後不要再假設：`pwa/vendor/supabase.js` 的 `rpc()` 遇到網路失敗或逾時**不會 throw**，回傳 `{ error, status: 0 }`；cached-user 啟動時換日先於 refresh，漏一天時 snapshot 幾乎一定超過 24 小時。
  - 新的 named export 一律放在新模組（INFRA-105）；`proRollover.js` 已在 SHELL。
- **PRO-014L**：提案（#224，[`pro-014l-streak-unlock-server.md`](pro-014l-streak-unlock-server.md)）使用者核准 §10（2026-11-02，#226 的工作階段；2026-11-04 再次確認）。**L1 完成（#226 實作，#233 帶到目前的 main）**：`pwa/db/012_streak_unlock_server.sql`（沿用 #154，加 `paid_active` 與回填）與 ASSERT 測試。**LA 完成**（2026-11-10，#234）：012 已在 production，回填 0 筆。下一步 **PRO-014L2**（client，在 Next）。#233 合併後關閉 #226 與草稿 #154（使用者同意）。
  - #154 不能直接 rebase：以 v1.25.2 為基礎、與 PRO-014P 衝突、`requestStreakUnlock` 是 `dayCycle.js` 的新 export（違反 INFRA-105）、資料庫測試是 pgTAP、寫回規則會授予或取消 Pro。
  - 本機驗證的做法：PostgreSQL 16 套用 production 已有、與 `pro_entitlements`／sessions 相關的 migration（001、002、004、005_profiles_extra_cols、006–009、011、013、014），再套用新的 migration；以 `set_config('request.jwt.claims', …)` 模擬呼叫者。
  - 獨立 review 的教訓：沿用舊草稿時要檢查它的寫回規則與呼叫時機，不只檢查 SQL。#154 把 `is_active`（含試用）寫回 legacy 的 `is_pro`；呼叫點要在遠端載入之後（BUG-106 路徑只有 `loadAndStart()`）。
- **PRO-014H 的核准名單：已寫入並對帳**（2026-11-02，擁有者執行）。只有擁有者主帳號，終身。對帳時以該帳號身份呼叫 `my_pro_status()` 得到 `true／NULL／NULL`。紀錄在 `tasks.md` 的 PRO-014H。寫法：寫入前有三道檢查（email 筆數、UUID、既有資料列）；對帳在 transaction 內 `set local request.jwt.claims` 後呼叫 RPC 再 `rollback`。之後若要加帳號，用同一個寫法。
- **PS-243**：真機、installed PWA、雙帳號、螢幕閱讀器等 human gate。
- ~~尚未回答：高風險項目（如 entitlement）連變更說明都要不要先問再排程（PRO-014Q 變更說明 §7）。在得到答案前，維持「寫變更說明可以，實作前一定要核准」。~~
  - DOC-203 更新：2026-12-09 起，agent 把使用者「核准項目先做建議的做法、在 PR 說明風險、production 由擁有者執行」（§2）當作這一題的答案，高風險項目也照這樣做；CLAUDE.md 要求的「先說明」由提案或 PR 說明做到，「再問」視為 12-09 的指示已事先回答。這是 agent 的解讀：擁有者沒有針對 entitlement／auth 另外回答 PRO-014Q §7。擁有者若要這兩類仍先核准才實作，改這一行、§2 的「需要核准的項目」，以及 §2 前面標了「2026-12 起見下方」的三句。
  - DOC-204 更新（2026-12-20）：擁有者已回答。agent 問「entitlement／auth 類的變更，要先經你核准才實作嗎？」，擁有者選「維持照建議做」。所以就 entitlement／auth 而言，上一行不再只是 agent 的解讀：這兩類也照 §2「需要核准的項目」做，AGENTS.md §3 要求的提案照寫，照提案或 PR 的建議實作、在 PR 說明風險。其他高風險類別（CI/CD、部署、tokens／`.env`、修改既有設定）擁有者沒有另外回答，仍是 agent 對 12-09 通則的解讀。這個回答只免去「實作前再問一次」，不改已核准提案與 `tasks.md` 記下的先後條件（例如 PRO-017RA-Auth 的 INFRA-101 → 確認 email → R2 上線；push 到 main 就部署，所以「確認 email」開啟前 R2 的 PR 不合併；PRO-014HB 等 PRO-014HA 通過）；production 寫入與 Supabase Dashboard 的設定仍由擁有者執行。

### 可直接做（已核准）

- PS-211B（#187）、PS-211A（#188）已完成。
- PS-246、AI-203B、HW-113、PRO-014Q S0＋Q6 已完成。

## 6. PS-245 精細化：實作計畫

使用者原始需求是「用 blender 的精細模型去完善『空間』分頁」。PS-244 只處理一致性，PS-245 依下列計畫實作，已由 PR #169 合併（v1.30.0）。門、牆面掛畫與重新取景刻意不做，理由見 `tasks.md` 的 PS-245。實作與計畫的其他差異：軌道燈具改為後牆壁燈（不投陰影），時鐘因避開壁燈改到 z 2.28 m。下列內容保留作為設計紀錄。

程式碼只改 `art-pipeline/ps244-blender/scene.py`；素材、manifest、測試數字、CHANGELOG 與版本由下面的完成流程更新。相機 `CAMERA` 不動，角色寬度 24／13 不必重新校準。實作計畫：

- **新增 helper**
  - `Builder.tube(points, radius)`：Bezier curve 加 `bevel_depth`，用於線材、紅線、檯燈電線。
  - `Builder.panel(width, height, thickness, bend)`：細分平面沿垂直軸彎曲後 solidify，用於椅背、窗簾。
  - 螢幕 UI：用 numpy 畫成 `bpy.data.images.new`（sRGB 位元組影像），貼在 UV 0–1 的 plane 上（`rotation=(π/2,0,0)` 時法線朝 −y，正對相機）。
- **家具**
  - 書桌：
    - 桌板加封邊層，抽屜面板內縮並留縫，加橫桿把手。
    - 腳改成 T 型鋼腳並加調整腳墊，桌下加走線槽。
    - 桌面放桌墊、馬克杯、筆記本加筆。這些屬於 desk prop，在 25% 階段出現。
  - 椅子：彎曲網布椅背、腰靠、頭枕、L 型扶手、氣壓棒護套、五爪腳加真實腳輪。
  - 書櫃：
    - 結構：頂蓋外伸、內縮踢腳、背板直紋。
    - 內容物：高低不一的書（書背加色帶）、橫放的書堆、書擋、收納盒、獎盃、相框、小盆栽。
  - 檯燈：關節旋鈕、燈罩邊環、內側發光盤、電線。
  - 計畫板：四邊框條、軟木雜訊紋、連接便條的紅線、月曆卡。
  - 螢幕與鍵盤：
    - 螢幕：程序化 UI（側欄、程式碼行、長條圖）、細邊框加下巴、背殼、支架加底座。
    - 鍵盤：逐顆鍵帽，再加滑鼠與滑鼠墊。
  - 盆栽：盆口邊環、底盤、更多葉片。
- **房間**
  - 地板：在 brick 材質上疊 Wave 木紋。
  - 地毯：放在角色站立區，約 x 0.9、y −0.6、2.6×1.7 m，屬於房間，所以也是陰影接收面。
  - 後牆：
    - 護牆板改成框線線板。
    - 天花線條處加 4 個軌道燈具，對應既有的 4 盞 spot。
    - 書櫃上方加時鐘（約 `(RIGHT_X-1.75, BACK_Y-0.03, 2.45)`）。
    - 書桌附近加插座。
  - 窗：後側兩格加半放的捲簾，靠後牆的角落加窗簾。
  - 左牆在畫面上只占約 6% 寬，不值得加細節。
- **避開成就相框**：相框的 DOM 位置是 `top:20% left:47%`，寬度 `clamp(34px, 13.5%, 86px)`。寬螢幕約佔 x 47–56%、y 20–30%；手機上是 13.5% 寬，約佔 x 47–60.5%、y 20–36%。後牆新物件兩者都要避開。`previews/` 只畫出 960px 的情況。
- **完成流程**：
  1. 先用 `--width 768 --samples 24` 的草稿檢查構圖。
  2. 再跑全解析度（約 30–50 分鐘）。
  3. 跑 `process_pack.py --write-runtime`、`ps242:manifest`、`ps243:assets`。
  4. 更新 `ps243AssetBudget.test.js` 的位元組數。
  5. 用 `npm run bump -- minor`，並寫 CHANGELOG。
- **不含**：角色 3D 化（需使用者另行決定）、PS-246（舊相機位置覆寫，另有提案）。

## 7. PS-244／PS-245 的 Blender 管線操作

詳見 [`art-pipeline/ps244-blender/README.md`](../art-pipeline/ps244-blender/README.md)。重點：

```bash
python3 -m venv /tmp/bpyenv
/tmp/bpyenv/bin/pip install bpy==5.2.2 pillow==12.3.0 numpy==2.5.3   # 需 Python 3.13
/tmp/bpyenv/bin/python art-pipeline/ps244-blender/render_pack.py /tmp/ps244-renders --width 1536 --samples 96
/tmp/bpyenv/bin/python art-pipeline/ps244-blender/process_pack.py /tmp/ps244-renders --write-runtime
npm run ps242:manifest && npm run ps243:assets
```

- 全解析度渲染（房間＋8 件）在 4 核 CPU 上約 30–50 分鐘（PS-244 實測約 30 分鐘，PS-245 約 31 分鐘）。只重渲某一件時加 `--only <id>`（例如 `--only room`）。草稿可用 `--width 768 --samples 24`（約 3 分鐘）。
- 渲染原始檔（`room.png`、各家具 PNG）**沒有提交**，只提交處理後的 runtime 素材、`placements.json` 與 `previews/`。在新容器接手必須重新渲染。
- 只能用 Cycles（容器沒有 EGL，EEVEE 不能用）。
- `process_pack.py --write-runtime` 會改寫 `assetManifest.js` 的 `PROP_DEFINITIONS`；`tests/unit/ps244WorkspacePlacements.test.js`檢查兩者一致。
- 素材位元組變動後要更新 `tests/unit/ps243AssetBudget.test.js` 釘住的數字。
- `previews/phase-*.jpg` 會畫出 HW-105 成就相框（位置與 `pwa/assets/style.css` 的 `.orbit-window-achievement-frame` 同步），用來檢查重疊。

## 8. 本機驗證

```bash
npm run lint
npm test
npm run ps242:manifest -- --check
npm run ps243:assets -- --check
```

本機 e2e：repo 鎖定的 Playwright 瀏覽器在雲端容器裡不存在，以環境變數指定容器預裝的 Chromium（DEV-001；細節見 `tests/e2e/README.md`）：

```bash
PLAYWRIGHT_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium npx playwright test --trace off
```

資料庫測試（2026-11-19 起 CI 的 `database` job 也會跑，INFRA-116，包含 TEST-205 的乾跑檢查。改 migration 或 `tests/database` 時仍先在本機跑，細節見 `tests/database/README.md`）：

```bash
pg_ctlcluster 16 main start            # 容器重新開始後常常沒有啟動
su postgres -c "$PWD/tests/database/run.sh"
node tests/database/support/name-rule-parity.mjs > /tmp/name-rule-parity.sql \
  && su postgres -c "psql -X -q -v ON_ERROR_STOP=1 -d postgres -f /tmp/name-rule-parity.sql"
```

容器被換掉時（`/home/user` 底下只剩 `Orbit`）：`npm ci` 重新安裝；`apt-get install -y postgresql-16-pgtap` 才能跑 `pro014d`。
