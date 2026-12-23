# BUG-262：早晨的回答和當天的重置寫在同一列

狀態：提案（2026-12-19，#411）；BUG-262S 完成（migration 023，待擁有者套用：BUG-262A）。設計上建議第 3 節的方案 D，**時機上現在採方案 E**（#411 獨立 review，BUG-263）：第 7 節第 11 點的停止條件（擁有者待套用的 020～022 都還沒套用）現在就成立。
- 現在：停止為這一類補推斷，只修 BUG-261 造成的退步（BUG-263）。
- D 的順序改成 S → A → C：server 部分（BUG-262S，migration 023）先準備好，讓擁有者可以和 020～022 一起套用（BUG-262A）；套用之後才做 client（BUG-262C）。C 不在 A 之前上線：那只會讓每次開啟多一次 PGRST204 的退路，沒有收益。
- D 要改 schema（`energy` 加兩個可為 NULL 的欄位），production 由擁有者套用。

## 1. 問題

BUG-257 之後，每台裝置以「今天早上的回答」為基準推算精力。這一件事存在兩列，各自整列上傳、各自拉取：

- `profiles.morning_state`：回答本身（個人資料那一列）。
- `energy.last_reset_date`：回答是哪一天的（精力那一列）。

client 只能推斷「這台手上的 `morning_state` 是不是今天的」，BUG-259～261 三個 PR 都在補這個推斷，每一輪的獨立 review 都在新的邊界找到同一類的洞：

| PR | 補的 | 下一輪 review 找到的 |
|----|------|----------------------|
| #408 BUG-259 | 個人資料只在這台存了今天的重置時帶 `morning_state`（閘門 `holdsTodaysMorningState`） | 空間不足時閘門看不到這個頁面存的重置；這台自己的拉取進行中回答，被拉到的舊狀態蓋掉 |
| #409 BUG-260 | 頁面記住自己存的重置日期（`_resetDateSavedHere`）；回答的紀錄讓拉取留著回答 | 回答是從狀態有沒有改變推斷的：和昨天相同的回答不算、停在昨天的分頁存檔卻算；拉到較舊的重置仍放行 |
| #410 BUG-261 | 早晨視窗明確記錄回答；拉取寫入精力時忘掉頁面的日期 | 快取完全寫不進去、拉取進行中回答、回答的個人資料那一列在拉取寫入之後才組（例如先等 XP 事件）時，又少了 `morning_state`（BUG-261 造成的窄退步） |

結構每一輪都相同：一個事實拆在兩次寫入，client 用本機的狀態（快取、頁面記憶體、localStorage 的紀錄）判斷兩列是否一致，而這些狀態在空間不足、多分頁、拉取進行中時本身就可能不一致。每補一個條件，邊界就移到別的地方。

嚴重度仍是 **P3**：精力只用於顯示（BUG-257 提案第 1 節）。錯的是其他裝置當天的基準（最多差 25），隔天的早晨視窗會重設。

## 2. 現在剩下的洞（main，v1.42.95）

1. **#410 review P3-1**：上表最後一列。review 的 probe 在 main 失敗，在 BUG-261 之前通過。
2. **重新載入**（review 提出，未確認）：空間不足、回答的個人資料上傳失敗、下一次拉取之前重新載入。頁面的記憶（`_resetDateSavedHere`、頁面的回答紀錄）沒了，快取是昨天的，下一次上傳不帶回答。
3. **精力那一列先送到**：在兩個請求之間拉取的裝置會把舊的狀態當作今天的（BUG-257 提案第 6 節）。
4. **個人資料上傳失敗、精力成功**：第 3 點的時間窗延長到下一次同步。
5. **BUG-258**：較舊的裝置把 `last_reset_date` 寫回昨天（另案，Backlog）。

1～4 都來自同一件事：**回答和重置日期不在同一次寫入**。

## 3. 方案比較

| | 做法 | 優點 | 缺點 |
|---|------|------|------|
| A | RPC `answer_morning(state, day)` 在一個交易裡寫兩列 | 回答那一刻兩列一致 | 之後兩列仍各自整列上傳（精力每完成一次任務就上傳），沒拉取的裝置照樣把它們拆開；要 `SECURITY DEFINER` 函式與擁有者套用；client 要另一條離線與空間不足的待送路徑 |
| B | 繼續補 client 的推斷（review 的建議：這個頁面自己的回答紀錄是今天、且與要上傳的狀態相同時也放行） | 不改 schema | 修 1，但仍是推斷。前三輪每一輪都找到新的洞，沒有理由認為這是最後一輪；2～4 不變 |
| C | `profiles` 加 `morning_state_on`、`morning_answered_at`，trigger 只接受較新的回答 | 回答自帶日期與順序，舊的寫不回去 | 仍是兩列：讀取端能分辨回答不是今天的，不會再把舊的狀態當作今天的，但個人資料送到之前拿不到今天的回答（3、4 從「錯的」變成「沒有」）；舊版 client 的回答在過渡期完全存不上去；順序依裝置時鐘 |
| **D** | **`energy` 加 `morning_state`、`morning_state_on`：回答和重置日期在同一列、同一次 upsert** | 一致由寫入本身保證，不靠推斷；拉取進行中的回答由 BUG-218 既有的精力保護涵蓋；不需要 trigger 或 RPC；所有 client 都更新之後，可以刪掉 BUG-259～261 的閘門、頁面日期與回答紀錄 | 要 migration（擁有者套用）；過渡期兩個來源並存（第 5 節）；BUG-258 不變 |
| E | 停止，接受 1～4 | 沒有成本 | 洞留著；BUG-259～261 的推斷程式留著，之後改到同步都要再顧到它 |

**設計上建議 D**（時機見開頭的狀態與第 7 節第 11 點：現在選 E）。理由：

- 1～4 的根源是一件事拆在兩次寫入。D 讓它變成一次寫入；A、B、C 都還在兩次寫入之間協調。
- 精力那一列本來就是回答時一定會寫的那一列（今天的重置），也是 BUG-218 在拉取時已經保護的那一列（這台在拉取期間存的會留下）。回答搬進來，就沿用這兩個既有的保證。
- 能刪程式：過渡期之後，`holdsTodaysMorningState`、`_resetDateSavedHere`、回答紀錄（`markMorningAnswerSavedHere`、`morningAnswerSince`）與 `saveUser` 的 `morningAnswer` 選項都不再需要（BUG-262R）。

**弱點**（第 7 節第 11 點）：擁有者套用 023 之前，D 完全不生效（client 退回現在的行為）。擁有者待套用的 migration 已有 020、021、022。如果 023 不會被套用，D 的 client 部分只是多一條不會走的路，那時 E 比較合理。

## 4. 設計（方案 D）

### 4.1 Schema（migration 023，BUG-262S）

```sql
ALTER TABLE energy ADD COLUMN IF NOT EXISTS morning_state text
  CHECK (morning_state IN ('good', 'normal', 'tired'));
ALTER TABLE energy ADD COLUMN IF NOT EXISTS morning_state_on date;
```

- 兩欄都可為 NULL、沒有預設值。現有的列是 NULL，不重寫表（帶 CHECK 的欄位會掃描整張表驗證一次；每個帳號一列，很小）。
- `morning_state_on` 記錄這個回答是哪一個有效日的。只有和同一列的 `last_reset_date` 相同時，`morning_state` 才算這次重置的回答（4.3）。
  - 需要它的原因：舊版 client 整列上傳精力時不送這兩欄（PostgREST 只更新 payload 裡的欄位），會把 `last_reset_date` 改成今天，留下昨天的 `morning_state`。
- RLS 不變，沿用 002 的四個 owner-only policy。權限是整張表的，新欄位不需要另外 GRANT（與 020 相同）。
- 不加 trigger。`morning_state_on` 不限制範圍：寫未來的日期只影響自己那一列。

### 4.2 寫入（BUG-262C）

- `ENERGY_FIELDS` 加 `morningState ↔ morning_state`、`morningStateOn ↔ morning_state_on`。
- **早晨視窗回答時**：重置之後設 `state.energy.morningState = 回答`、`morningStateOn = state.energy.lastResetDate`（今天），並且**一定**存精力。現在的 `rebaseEnergyOnMorningAnswer` 只在數字不同時才存。
  - `resetEnergyIfNewDay` 只有早晨視窗呼叫，所以每一次今天的重置都帶著回答。
- **上傳**：
  - 這台的精力帶著回答它自己重置日的回答時（`morningStateOn` 等於 `lastResetDate`，值是 server 接受的），兩欄一起送。條件和 4.3 讀取用的是同一個（`morningAnswerOf`）：只送這台自己採用的回答。
  - 沒有時（更新之前存的、從還沒有這兩欄的 server 拉到的，或回答的是較早的一天：舊版 client 今天重置過的列，留著昨天的回答），兩欄都不送，server 保留原本的。不送 NULL：送了會清掉另一台今天的回答。較早一天的回答也不送：送了會蓋掉另一台今天的回答（#425 review）。
- **個人資料**：照舊上傳 `morning_state`，BUG-259～261 的閘門照舊。過渡期的舊版 client 以它為基準。
- **023 還沒套用時**：PostgREST 拒絕寫入不存在的欄位（PGRST204，訊息含 `'morning_state`）。照 BUG-128 的做法，不帶這兩欄重送一次，這次開啟之後不再送。

### 4.3 讀取

新的純函式，放在 `energyFromSessions.js`，與基準表同處：

```
morningStateOf(energy, user) →
  energy.morningStateOn 是 YYYY-MM-DD、等於 energy.lastResetDate，且 energy.morningState 是三個值之一
    ? energy.morningState
    : user?.morningState
```

- 取代三個讀 `user.morningState` 當基準的地方：
  - `sessionFlow` 的 `energyOf`；
  - `energyFromSessions` 載入之後的推算；
  - `dayCycle.resetEnergyIfNewDay` 沒有傳回答時的預設。
- 條件不成立（舊的列、舊版 client 寫過的列、023 還沒套用）時，就是現在的行為。

### 4.4 拉取

- 精力用 `select('*')` 讀，新欄位會帶回來，由 `fromRow` 讀進精力。023 還沒套用時沒有這兩欄，讀成沒有，照 4.3 退回。
- **拉取進行中回答**：回答存了精力，`energySavedHere` 的 token 改變，BUG-218 留下快取的精力，回答跟著留下。不需要 BUG-260 的回答紀錄。
- **空間不足**：`saveEnergy` 存不進快取，但照樣整列上傳，回答跟著上去，不依賴頁面的記憶（BUG-260 P3-1 那種情況）。

### 4.5 第 2 節的 1～4

以下在 023 已套用、**且今天的重置是 BUG-262C 之後的 client 寫的**時成立（#411 review）。舊版 client 做的重置、舊版 client 本身、更新前已存的精力，4.3 都退回個人資料，1～4 照舊，直到 BUG-262R。

1. 回答隨精力那一列上去，不經過個人資料，也不經過閘門。
2. 同上：回答在精力那一列上傳時就到了 server。那一列也沒送到時，server 是昨天的重置配昨天的回答（一致），重新開啟時再問一次。
3. 和 4. 只有一列。

剩下的都是同一列裡「最後寫入者贏」：

- **BUG-258**：較舊的裝置把昨天的整列寫回，回答也一起寫回昨天的。兩者一致，結果是再問一次早晨視窗，與現在相同。
- **同一天兩台各回答一次**：以最後上傳精力那一列的為準。這不一定是較晚的回答：較早回答的那台之後完成任務，會再上傳它的回答。現在個人資料也是這樣（兩台都存了今天的重置，閘門都放行），沒有變差。

## 5. 過渡期與舊版 client

- **順序**：client（BUG-262C）可以先上線，023 套用之前行為與現在相同。
- **023 套用後、還有舊版 client 時**：
  - 舊版回答：只寫個人資料。精力那一列的 `last_reset_date` 變成今天，`morning_state_on` 留著較早的。新版讀取時不一致，退回個人資料，也就是現在的行為（有 BUG-259～261 的閘門）。
  - 新版先回答、舊版同一天又回答（舊版還沒拉到）：精力那一列仍是新版的回答與今天，新版以它為基準；個人資料是舊版的。新版之間一致，舊版以個人資料為準。只在過渡期、同一天兩台都回答時發生。
  - 新版裝置更新前快取的精力沒有 `morningStateOn`：不送這兩欄（4.2），直到下一次回答。
- **BUG-262R（移除）的條件**：023 已套用，且擁有者確認所有裝置都已更新到 BUG-262C 之後的版本（設定頁的版本號）。之後：
  - 不再讀、也不再上傳個人資料的 `morning_state`（從 `PROFILE_FIELDS` 的寫入拿掉；欄位與舊資料留著）。`user.morningState` 只留在本機，當作 4.3 的退路。
  - 刪掉閘門、`_resetDateSavedHere`、回答紀錄、`morningAnswer` 選項，以及只測它們的測試。
  - 之後 4.3 不成立的只剩更新前寫的那一列，下一次回答就成立。

## 6. 風險

- **Migration**：可為 NULL、沒有預設值的 `ADD COLUMN` 不重寫表（`morning_state` 的 CHECK 會掃描整張表驗證一次，每個帳號一列，很小），但仍要 ACCESS EXCLUSIVE 鎖，會等排在前面的查詢，等待期間擋住精力的讀寫。套用時先 `set lock_timeout = '5s'`（與 020 相同），逾時就失敗、稍後再試。
  - 可重複執行（`IF NOT EXISTS`）。
  - 回復：`ALTER TABLE energy DROP COLUMN IF EXISTS morning_state, DROP COLUMN IF EXISTS morning_state_on;`。client 會走 PGRST204 的退路。
- **PostgREST 的 schema cache**：套用之後要等 PostgREST 重新讀 schema（Supabase 通常在 DDL 之後自動重讀）。在那之前 client 走 PGRST204 的退路，那次開啟不送，下次開啟才送。
- **過渡期多出來的程式**：BUG-262R 之前，程式比現在多（4.3 的判斷、4.2 的退路），不是少。023 一直沒套用的話，這就是純成本。
- **一列裡的最後寫入者贏**：見 4.5。
- **裝置時鐘與有效日**：`morning_state_on` 與 `last_reset_date` 是同一台在同一次寫入的兩個值，4.3 只比對同一列裡的這兩個值，不跨裝置比較，不受時區或換日時間影響。
- **BUG-258 不在這次處理**：在 023 加「較舊的 `last_reset_date` 不覆蓋較新的」trigger 看似順手，但它會把錯的未來日期固定住（時鐘快的裝置、往西旅行的裝置寫的），直到那一天過去為止；這段期間，client 判斷新的一天用 `!==`（`app.js` 開啟時、`dayCycle.js` 換日時），所有裝置每次開啟都會再問一次早晨視窗。沒有 trigger 時，時區不同的兩台已經會互相觸發（A 回答後 B 下次開啟再問，B 回答後換 A），trigger 只是把它固定在時間落後的那台。要先改 client 的判斷（存著的日期不早於今天就算已重置），另案處理（#411 review 更正：原本寫「每次拉取後都再問」不對，早晨視窗只在開啟與換日時出現）。
- **安全**：沒有新函式，沒有 `SECURITY DEFINER`；RLS 與權限不變；client 只用 anon key。

## 7. 自我檢視

寫完後逐項對照程式重新檢查的結果：

1. **「每一次今天的重置都帶著回答」**：搜尋 `resetEnergyIfNewDay`，只有 `dayCycle.js` 的回答 handler 呼叫。成立。之後若新增別的重置路徑，必須一起設回答，否則 4.3 會退回個人資料。實作時在函式的註解寫明。
2. **「拉取進行中的回答由 BUG-218 涵蓋」**：BUG-218 看的是拉取送出之後 `energySavedHere` 的 token 有沒有變、有沒有等上傳的快照。回答一定存精力（4.2），所以 token 一定變。
   - **例外**：token 也存在 localStorage。快取完全寫不進去時 token 也寫不進去，BUG-218 看不到。拉取把 server 的精力（回答之前的）寫回快取，也寫不進去，快取不變。
   - 結果：server 已有回答那一列（`saveEnergy` 照樣上傳），一致。這個頁面重新讀 central state 時拿到快取（昨天的），之後完成任務會上傳昨天的整列。這與現在完全寫不進去時精力的行為相同，不是 D 帶來的；BUG-258 的來源之一。
3. **「不送 NULL」**：送 NULL 的話，更新前快取的精力（沒有回答）一上傳，就清掉另一台今天的回答。不送時 server 保留原本的。
   - 若這台的 `last_reset_date` 是昨天（較舊的裝置），那一列會變成昨天的日期配今天的回答，4.3 不成立而退回，不會把今天的回答套到昨天。成立。
4. **「`morning_state_on` 是否多餘」**：只看 `morning_state` 有沒有值不夠。舊版 client 會留下較早一天的回答配今天的日期（4.1）。
5. **「C（trigger）能不能更好」**：C 解決的是兩個回答的先後，不是兩列一致，1～4 都還在。D 解決一致；先後的問題留著，但與現在相同（4.5）。
6. **「A（RPC）為什麼不夠」**：回答之後，精力那一列每完成一次任務就整列上傳，個人資料也是。RPC 只讓回答那一刻一致，之後的整列上傳照樣能把兩列拆開（例如另一台只上傳了個人資料）。
7. **「拉取要不要把精力的回答寫回 user」**：不需要。讀取改從精力取，`user.morningState` 只是退路。早晨視窗仍設 `user.morningState`，個人資料過渡期需要它。
8. **訪客**：訪客的精力只在本機，多兩個欄位無害。
9. **dev 覆寫備份**：與其他上傳相同，有備份時不上傳。沒有新的上傳路徑。
10. **「BUG-262R 能不能更早」**：不行。舊版 client（1.42.92～1.42.95）以個人資料為基準，新版不再寫它的話，舊版的基準就停在最後一次。單一使用者、PWA 會自動更新，實際上幾天內就會成立；條件寫成由擁有者確認。
11. **成本與收益**：這是第四個為一個只用於顯示的數字開的 PR（BUG-259～262）。
    - D 的實作（S＋C）規模大約與 BUG-260 相同。
    - 收益主要不是修 1～4（都很窄），而是 BUG-262R 之後刪掉 BUG-259～261 的推斷，之後改同步時不必再顧到它。收益要等三件事：023 套用、所有裝置更新、BUG-262R。在那之前程式只增不減，而且過渡期有兩個來源，正是這三輪 review 一直找到洞的那種結構。
    - 若擁有者近期不會套用 migration，收益不會實現，應改選 E：把 1～4 記入 Backlog，停止處理這一類。
    - **結論（#411 review 更正）**：初稿寫了這個停止條件，卻又引 BUG-207S／C 的先例照 D 實作；而 020～022 都還沒套用，條件現在就成立，BUG-207C 本身就是「client 已上線、等 migration、不生效」的例子。所以現在選 E；S 成本低，先做（BUG-262S，migration 023），讓擁有者可以和 020～022 一起套用；C 等 A。
12. **#410 review P3-1**：初稿說「不另外修，由 D 取代」，等於為了不再補推斷，把已知的退步留在 main，直到一個還沒排定的 migration 套用之後。改成修掉（BUG-263）：閘門也接受這個頁面今天自己的回答（回答紀錄記下有效日，狀態與要上傳的相同），回到 BUG-261 之前在這個情況的行為。拉到的狀態、昨天的回答都不算。
    - 「今天」是有效日（`newDayHour`），不是日曆日：`newDayHour` 之前的回答算前一天（#412 review P3-1 補了測試）。
    - **已知差異（#412 review P3-2）**：條件是 user 與精力都寫不進去，而且快取裡舊的狀態剛好等於這個頁面今天的回答。另一台之後的回答被拉下來但存不進去，這個頁面重新讀到快取裡的舊值，等於自己的回答；下一次存個人資料時就把這個頁面的回答送上去，蓋掉另一台較晚的回答。
      - 回答紀錄分不出「這個頁面的回答」與「快取裡剛好相等的值」。
      - 這與 BUG-261 之前（BUG-260，7c43bef）的行為相同，但 main 在 BUG-263 之前不會送。
      - 接受：條件很窄（兩個 key 都寫不進去，再加上狀態相等），結果是後寫者勝，與個人資料其他欄位一樣；而且這一類已經暫停（E），由 D 取代。

## 8. 測試計畫

- **S**（`tests/database/bug262.test.sql`）：
  - 兩欄存在、可為 NULL。
  - CHECK 拒絕其他值，接受三個值與 NULL。
  - 只送舊欄位的 upsert（模擬舊版）不動新欄位。
  - RLS：讀不到、也改不了別人那一列的新欄位；anon 讀不到。
  - 023 可重複執行。
- **C**（單元與整合）：
  - `morningStateOf`：一致時取精力的；日期不同、沒有日期、不合法的值時退回 user。
  - 上傳：精力帶著回答它自己重置日的回答（`morningStateOn` 等於 `lastResetDate`）時兩欄都送；沒有、或回答的是較早一天時都不送（不送 NULL，#425 review）；PGRST204 時不帶這兩欄重送一次，該次開啟不再送；其他錯誤照舊丟出。
  - 早晨視窗：重置之後精力帶回答與今天的日期，並且一定存（重置已做過、數字相同時也存）。
  - 拉取：
    - 拉到一致的回答時，三個讀取都用它，即使個人資料是別的值。
    - 拉取進行中回答時，留著回答（BUG-218）。
    - 舊版寫過的列（日期不同）退回個人資料。
  - #410 review 的 probe P1（完全寫不進去、個人資料延後）：server 的精力那一列帶著回答。
- **e2e**（兩台裝置；假 server 支援新欄位）：A 回答、B 拉取，B 的精力以 A 的回答為基準，B 的個人資料是另一個值時也一樣。
- **變異測試**：讀取不比日期、上傳送 NULL、回答時不一定存、PGRST204 不重送，都要被抓到。

## 9. 實作拆分

- **#411**：本文件，以及 #410 review P3-2 的測試（拉取留下精力時，也留下頁面的重置日期；抓到變異 M5）。
- **BUG-263**（#411 review）：現在選 E；修 #410 review P3-1 的退步；本文件幾處更正。
- **BUG-262S**：`pwa/db/023_energy_morning_state.sql` 與 `tests/database/bug262.test.sql`。migration 屬高風險變更，PR 說明風險，production 由擁有者套用。不升版（沒有 app 改變）。
- **BUG-262C**：BUG-262A 之後才做。第 4.2～4.4 節與第 8 節的 client 測試；升版、CHANGELOG。
  - 實作時要確認（#411 review）：精力的 upsert 維持單一物件（supabase-js 只對陣列加 `columns=`，「不送」要靠欄位真的不在 payload 裡）；單一物件帶不存在的欄位時 PostgREST 回的錯誤碼與訊息，BUG-128 驗證的是 `columns=` 的路徑，要另外確認，否則 023 套用前的精力上傳可能一直失敗；上傳條件檢查 `morningStateOn` 是合法日期，不只是有沒有值。
  - 2026-12-23 確認的結果（BUG-262C PR）：本機 PostgreSQL 套用 001～022，PostgREST 12.2.8 與 13.0.0，用 app 內附的 `pwa/vendor/supabase.js` 照 `upsertEnergy` 的寫法送單一物件：
    - 請求是 `POST /energy?on_conflict=user_id`，沒有 `columns=`。
    - 023 之前，帶 `morning_state`（只帶它，或兩欄都帶）：`PGRST204`，訊息 `Could not find the 'morning_state' column of 'energy' in the schema cache`，整列沒有寫入；不帶時照常寫入。所以退路以 `PGRST204` 加上訊息含 `'morning_state` 判斷（兩欄的名稱都以它開頭），和 BUG-128 相同的做法在這個路徑一樣成立。
    - 套用 023 之後：兩欄寫入；之後不帶它們的 upsert（舊版 client）不動它們；`morning_state` 不是三個值之一時 `23514`，整列被拒絕（所以上傳前先檢查值與日期，不合法就兩欄都不送）。
- **BUG-262A**（擁有者）：在 production 套用 023；乾跑是 `tests/database/dry-run.sh tests/database/bug262.test.sql` 印出的 SQL（TEST-205）。
- **BUG-262R**：第 5 節的條件成立之後，移除 BUG-259～261 的推斷與個人資料 `morning_state` 的上傳。
