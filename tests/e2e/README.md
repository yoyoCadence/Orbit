# E2E 測試說明

以 Playwright（Chromium）在真的瀏覽器裡跑 app。CI 的 `e2e` job 每個 PR 都跑；失敗時上傳 `test-results/`（截圖與 `error-context.md`，保留 7 天，INFRA-102）。

## 執行

```bash
npm run test:e2e            # 全部（playwright.config.js 會啟動 node pwa/server.cjs）
npm run test:e2e:headed     # 開著瀏覽器看
npx playwright test tests/e2e/ps251b-window-view.test.js   # 單一檔案
npx playwright test --repeat-each=3 <file>                 # 檢查是否穩定
```

- 第一次要 `npx playwright install chromium`。已預先安裝瀏覽器的環境（例如 Claude Code 的雲端容器）不要再下載，以環境變數指定那個瀏覽器：`PLAYWRIGHT_CHROMIUM_EXECUTABLE=/opt/pw-browsers/chromium npx playwright test --trace off`（`playwright.config.js` 讀它；沒設定時用 Playwright 自己的瀏覽器）。
- CI 上 `retries: 1`。重跑才通過的測試仍然要找出原因，不要當成正常。

## 檔案

主要涵蓋的範圍（不是完整清單，細節看各檔案開頭的說明）：

| 檔案 | 涵蓋 |
|---|---|
| `flows.test.js` | 登入畫面、遊客模式、即時任務打卡、今日計畫、Focus 計時（暫停與繼續、提前結束、overlay 期間暫停場景）、設定頁（登出、主題、每日隨機主題）、Personal Space V2 垂直切片（Main Quest → 結算 → 揭露 → 完整世界 → 撤銷、legacy fallback、Pixi 失敗時的 poster、反覆切換路由） |
| `day-cycle-boot.test.js` | 跨日開啟：日報 → 晨間狀態 → app（BUG-105），選擇存不下來時的提示、modal 開著時登出 |
| `liquid-glass-modal.test.js` | Liquid Glass 主題下 modal 的滾輪捲動 |
| `companion-dialogue.test.js` | 夥伴卡片的台詞在各寬度與 200% 縮放下最多兩行（AI-204B），階段名稱一行（AI-202B1） |
| `ai202b2-stage-reveal.test.js` | 第 12 個 Main Quest 日的 Major reveal、標題與台詞，重新載入不重播（AI-202B2） |
| `ps243-acceptance.test.js` | 可重現的瀏覽器驗收：版面、溢出、觸控目標、鍵盤順序、canvas、縮放（PS-243） |
| `ps249a-overlay.test.js` | Orbit Window 被 overlay 蓋住時 reveal 暫停、之後從頭重播；捲出畫面時 major 橫幅隱藏（PS-249A） |
| `ps250b-appearance.test.js` | Edit Mode 的畫風、角色、房間風格、縮圖、裝飾，與下載失敗時退回預設（PS-250B–G） |
| `ps251b-window-view.test.js` | 晨間與傍晚的窗外疊層與圖層順序；開著 app 跨過時段邊界時準時重新 render，保留焦點與詳細資訊面板（PS-251B） |
| `sw-precache.test.js` | service worker 預先快取 poster 的所有圖與 Pixi，四個時段的離線 poster 都完整；頁面只在 runtime 掛載時才取得 Pixi；舊版 idle-window 的圖（PS-211A、PS-250E1、PS-251B） |
| `infra105-sw-update.test.js` | 改版時新的 service worker 重新驗證 SHELL，不存到 HTTP cache 的舊檔；快取中的模組不在背景更新（INFRA-105、INFRA-107） |
| `infra111-sw-image.test.js` | 改版後，沒有預先快取的圖片第一次取得時向伺服器確認，不存 HTTP cache 裡上一版的舊檔（INFRA-111） |
| `infra107-sw-html.test.js` | 每次開啟頁面都用快取中同一版的 HTML 與程式，包括帶查詢字串、離線、下一版裝不起來時（INFRA-107） |
| `infra114-no-eval.test.js` | CSP 沒有 `'unsafe-eval'`：有 Pixi 的 unsafe-eval 外掛時場景 `ready`、沒有違規、沒有全域 `PIXI`，場景以外的 Pixi 功能（文字、filter、mesh、RenderTexture、ParticleContainer）也不需要 eval；把外掛換成空的模組時瀏覽器擋下 eval、場景退回 poster（INFRA-114） |
| `infra115-pdf.test.js` | 成長報告 PDF：以 devDependency 的 jsPDF／html2canvas 回應 cdnjs 網址，下載多頁 PDF（jsPDF 4.2.1）、沒有 CSP 違規；檔案與 SRI 不符時拒絕並提示；**只在 CI**（`process.env.CI`）以網路取得 cdnjs 上的檔案，比對 SRI（INFRA-115） |
| `bug116-signout.test.js` | 離線且 token 過期時登出：立即回到登入畫面、刪除裝置上的 Supabase session、不發任何 request。用真的 Supabase client（不 `mockSupabase`），Supabase host 全部以 routing 擋下（BUG-116） |
| `bug203-day-watcher-login.test.js` | 帳號的雲端資料載入失敗、回到登入畫面後：換日計時器不在登入畫面上掛日報，改用訪客後才問一次；被收起的日報／晨間視窗在隔天改用訪客時從日報問起；前一天留下的日報在午夜換成今天的。可登入的 Supabase stub＋`page.clock`（BUG-203、BUG-204） |
| `test200-tour.test.js` | 新手導覽在小手機、手機與桌面尺寸：每一步聚光的目標在畫面上、沒被蓋住、提示框沒擋到它；跳過、重新開始、同一天重新開始、今天已達完成上限（TEST-200、BUG-205） |
| `test201-offline-sync.test.js` | 帳號離線時完成任務：排隊、「N 筆待同步」、伺服器收不到；連線後送出一次，上傳完成後才顯示已更新。離線重新開啟（service worker）佇列還在；連線但伺服器失敗、或只有紀錄的上傳失敗時「同步暫停 · N 筆待同步」，下次連線送出。真的 Supabase client 對 `support/fakeSupabase.js`（TEST-201） |
| `test202-sign-in-switch.test.js` | 登入與同一台裝置換帳號：密碼錯誤的提示；新裝置登入從伺服器載入那個帳號；換帳號時 A 的資料跟著 A 離開、B 只看到自己的、B 名下的列沒有任何 A 的資料（紀錄、名稱、XP、精力）；A 離線完成的紀錄在登出、B 使用之後仍保留，A 回來時送出一次、XP 與精力在 A 名下；伺服器上沒有任務的帳號進入設定、寫入的都是那個帳號的（TEST-202） |
| `bug128-s-since.test.js` | 任務改成 S 級的那一天跨裝置同步（`tasks.s_since`）：另一台裝置今天改的算進這台的每日上限；伺服器還沒有這個欄位（migration 020 套用前）時照樣存進雲端（BUG-128） |
| `bug155-stored-session-guest.test.js` | 這台裝置存著訪客的資料、又存著某個帳號的 session：token 有效、已過期、或只剩最後 90 秒而更新失敗，開啟時都保留訪客、在這台裝置結束那個 session，開啟的分頁不讀寫那個帳號；連結再登入同一個帳號（新的 token）照舊載入；以連結登入、載入失敗後，照提示重新整理同一個分頁會載入那個帳號，關掉 app 再開則保留訪客（真的 supabase-js 的事件順序；BUG-155） |
| `bug206-task-sync-two-devices.test.js` | 同一個帳號、兩台裝置（兩個 browser context、同一個假伺服器）：一台開著沒重新整理、或離線時改了或新增任務，只送出那幾個；另一台刪掉的任務不會回來，另一台改過的其他任務不會被改回去；重新開啟或連線後兩台的清單一致（BUG-206） |
| `bug208-task-order.test.js` | 任務的拖曳排序（`.task-drag-handle`）：(a) 拖曳後重新開啟，順序不變；(b) 另一台新增的任務接在這台排好的之後（BUG-208） |
| `bug209-stale-task-list.test.js` | 這個畫面的任務清單比快取舊時儲存：(a) 拉取剛寫完快取、Pro 檢查還沒回來（`net.holdRpc` 讓它等著）時改名；(b) 同一台裝置的另一個分頁拉取過。只送出這裡改的，另一台刪掉的不回來、改過的不被改回去、新增的不被刪掉，快取保留帶進來的（BUG-209） |
| `bug210-stale-session-list.test.js` | 這個畫面的紀錄比快取舊時完成任務：(a) 拉取剛寫完快取、Pro 檢查還沒回來（`net.holdRpc`）時，另一台撤銷的紀錄不會被重新上傳；(b) 同一台的另一個分頁還沒上傳成功的紀錄（`net.failSessionWrites`）留在快取與待同步清單，下一次拉取送出；(c) 另一個分頁撤銷的紀錄不會被重新上傳（BUG-210） |
| `bug211-pull-in-flight.test.js` | 拉取已查詢紀錄、回應還沒到時（`net.holdSessionReads`）：(a) 撤銷的紀錄不會被寫回；(b) 還沒上傳就撤銷的不會被送出；(c) 完成、上傳失敗的留在快取與待同步清單，下一次拉取送出；(d) 完成、上傳成功的留在這台裝置（BUG-211） |
| `bug259-morning-state.test.js` | 同一個帳號、兩台裝置：手機今天先開、回答疲憊並完成任務；電腦昨天最後用過（當時回答充沛），今天從快取開機時存 user 並上傳。server 的早晨狀態仍是疲憊，電腦拉到它並以 75 減消耗顯示，手機也是；電腦回答普通之後，兩台都以 90 為基準。main 上電腦的上傳把充沛寫回（BUG-259，`expected "tired", received "good"`） |
| `bug257-energy-from-sessions.test.js` | 同一個帳號、兩台裝置（同一個假伺服器）：沒有拉取的那台完成任務，它的精力整列上傳蓋掉另一台的；兩台下一次拉取之後都顯示兩台的消耗，那一列也被更新；另一台撤銷一筆只退回那一筆。main 上拉取把那一列寫回，少了另一台的消耗（BUG-257，`expected 82, received 86`） |
| `bug253-session-cross-tab.test.js` | 同一個瀏覽器的兩個分頁（真的 Web Locks）：一個分頁完成任務、上傳還在路上（`net.holdSessionInserts`），另一個分頁重新載入後撤銷它，它的刪除等上傳落地才送出，兩個分頁之後的拉取都不會把它帶回來；main 上那一筆回到伺服器（BUG-253）。走的路是另一個分頁重新載入時補傳那一筆（等鎖，落地時 23505），撤銷再等這個補傳（BUG-251）：刪除不要鎖的變異由整合測試抓；從重新載入到放行要在 10 秒的鎖等待內（BUG-255） |
| `support/fakeSupabase.js` | TEST-201／202 共用的 Supabase 假伺服器：PostgREST（profiles、tasks、sessions、energy；欄位取自 `pwa/db/*.sql`；RLS 依 `002_rls_policies.sql`，只能讀寫自己的列，寫入別人的列被拒並記下；一個寫入全有或全無）與 GoTrue（密碼登入、更新，每次給新的 access token；登出撤銷 refresh token）。`missingColumns` 可以模擬還沒套用某個 migration 的伺服器；第二台裝置傳入第一個假伺服器的 `db`，兩台讀寫同一份資料；`net.holdRpc`（一個 promise）讓 RPC 等到它完成（每次拉取之後的 Pro 檢查）；`net.holdSessionReads` 讓 `sessions` 的讀取在查到資料之後等到它完成（拉取的查詢已執行、回應還沒到）；`net.holdSessionInserts` 讓 `sessions` 的新增在寫入之前等到它完成（上傳還在路上，BUG-253）。不檢查型別、NOT NULL、CHECK、外鍵，refresh token 不輪替 |
| `support/taskDevices.js` | 同一個帳號的兩台裝置（各自的 browser context）或同一台的兩個分頁，共用一個假伺服器的資料表：開啟裝置或分頁（快取的使用者開機、等拉取與 Pro 檢查完成），在設定頁刪除、改名、新增任務，讀伺服器與快取的任務（BUG-206、BUG-209）；從首頁完成任務（跳過佐證照片的面板）、撤銷紀錄，讀伺服器、快取與待同步清單的紀錄；`restart()` 重新載入並等拉取與 Pro 檢查完成（BUG-210）；`restartHeld()` 讓拉取停在查詢紀錄之後，`release()` 放行並等它完成，讀刪除紀錄（BUG-211）；`restartHoldingProCheck()` 讓拉取之後的 Pro 檢查停住（拉取已寫入快取、app 還沒讀），`release()` 放行並等同步橫幅隱藏（經過登入的開機成功時不顯示橫幅，所以這不代表 app 已讀取快取，測試另外檢查畫面）；開啟、重新開啟時的等待上限 20 秒（`SLOW`），用它的檔案每個測試 30 秒、`test.slow()` 後 90 秒（`DEVICE_TEST_TIMEOUT`，TEST-203：CI 上同時開幾個頁面時會慢） |

`support/`：

- `seed.js`：`seedStorage()`（以 `addInitScript` 寫入 localStorage，略過登入）、`mockSupabase()`（以 routing 換掉 Supabase）、`SUPABASE_STUB`、`GUEST_USER`、`FOCUS_TASK`、`INSTANT_TASK`、`BASE_ENERGY`、`TODAY`。
- `pagesServer.js`：模擬 GitHub Pages 的靜態伺服器（`max-age=600`、ETag、304）。可設定放在哪個路徑底下（`base: '/Orbit/'`）、每個路徑的 `Cache-Control`、換掉檔案內容（下一版）、讓某些路徑回 500、模擬斷線，並記錄每個請求。

## 寫測試時要注意

### Service worker 與快取

- `page.route` 看不到 service worker 自己發出的請求。要模擬「下載失敗」時，加上 `test.use({ serviceWorkers: 'block' })`，或改用 `context.route`（看得到 service worker 的請求）。`context.setOffline(true)` 擋不到 service worker 的請求（PS-211A）。
- Playwright 的 routing 會關掉 HTTP cache，所以測快取行為（INFRA-105、INFRA-107）不能用 routing，要用 `support/pagesServer.js`。`pwa/server.cjs` 回應 `no-store`，也看不出 HTTP cache 的效果。
- 要看出 network-first 與快取的差別，讓 HTML 以 `max-age=0` 回應，代表瀏覽器的那一份已超過 10 分鐘；否則 network-first 會從 HTTP cache 拿到同一份舊檔。
- 開 app 時加上 `page.emulateMedia({ reducedMotion: 'reduce' })`：headless 的軟體 WebGL 持續繪製時，Chromium 會一直延後 service worker 的更新檢查。
- 檢查「現在跑的是哪一版的程式」時，**開新分頁**並直接讀快取的內容：同一個分頁重新開啟可能沿用已經執行過的模組，service worker 根本收不到請求。

### 時間

- 固定在某個時段：`page.clock.setFixedTime(...)`（計時器照常跑）。
- 跨過時段邊界：`page.clock.install({ time })`，再用 `page.clock.fastForward(...)` 前進。`setSystemTime()` 只改時間，不會讓已排好的計時器提前。
- `TODAY` 由 Node 以本機時區計算。要在其他時段跑整套測試（例如確認晨間、傍晚的疊層不影響既有的 locator），讓 Node 與瀏覽器用同一個時區：設定檔從 `TZ` 讀 `timezoneId`，再挑一個**現在**當地時間落在想要的時段的時區（晨間 05–10、白天 10–17、傍晚 17–21、深夜 21–05）：

  ```js
  // pw.tz.config.mjs
  import config from './playwright.config.js';
  export default { ...config, use: { ...config.use, timezoneId: process.env.TZ } };
  ```

  ```bash
  TZ=Asia/Dubai date +%H:%M        # 先確認當地時間
  TZ=Asia/Dubai npx playwright test -c pw.tz.config.mjs
  ```

### 其他

- 以 `.orbit-window-background` 找房間背景；窗外疊層是 `.orbit-window-exterior`，不要讓新的圖用同一個 class。主題套組的房間在早晨／傍晚也有一個 `.orbit-window-exterior`，但它是 `hidden`、沒有 `src`（房間載入失敗退回預設房間時才顯示，PS-260F）：檢查「poster 的圖都載入了」時要排除 `[hidden]`。
- poster 的圖片都是 `pointer-events: none`，`elementsFromPoint()` 看不到。檢查圖層順序請用 DOM 順序與計算後的 `z-index`。
- 減少動態效果時每個元素仍有極短的 transition。讀 `visibility` 之類的計算值前要先關掉 transition（PS-211B）。
- 要檢查「重播」這類一閃而過的狀態，在頁面內以 `MutationObserver` 記錄當下的狀態，不要從測試輪詢（PS-249A）。
