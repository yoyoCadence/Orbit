# BUG-257：精力由當天的 session 推算，不再信任整列覆寫的數字

狀態：提案（2026-12-19，#406）；實作 BUG-257C 完成（v1.42.92）。依使用者「提案後 自我檢視 然後開始實作」與「核准項目先做建議的做法、在 PR 說明風險」，採第 3 節的方案 B。**不改 schema，沒有 production 步驟。**

## 1. 問題

`energy` 一個帳號一列（`current_energy`、`max_energy`、`last_reset_date`），`storage.saveEnergy()` 每次都整列 upsert，值是這台裝置記憶中的。

- **兩台裝置**：早上兩台都拉到 90。手機完成一個耗 10 的任務，送出 80；電腦（還沒拉取）完成一個耗 20 的任務，送出 70。server 留下 70，應為 60。手機的消耗不見了，恢復類的獲得也會同樣被蓋掉。
- **只用一台也會**：app 只在啟動、重新連線、手動同步時拉取。開著沒重新載入的分頁，記憶中的精力是舊的，它一完成任務就把另一台這段期間的改變蓋掉（與 BUG-207 的 XP 相同）。
- **拉取不會修正**：拉取把 server 那一列寫進快取（BUG-218 只保護拉取期間這台自己的改變）。被蓋掉的消耗不會從紀錄恢復。

嚴重度：**P3**。精力只用於顯示（`ui/header.js`、`pages/home.js`、`pages/profile.js`、個人空間 V2 讀進 central state），不擋任何操作，也不影響 XP 或獎勵。每天早上重置，錯誤不會跨日累積。

## 2. 精力的來源（全部可以從 session 解釋）

| 改變 | 程式 | 值 |
|------|------|----|
| 早晨重置 | `dayCycle.resetEnergyIfNewDay()`（早晨視窗選擇之後） | 設為 `{ good: 100, normal: 90, tired: 75 }[morningState]`，`lastResetDate` 設為今天（有效日期） |
| 完成 session | `sessionFlow.commitSession()` | 先扣 `energyCost`、再加 `energyGain`，停在 0 與 `maxEnergy` 之間 |
| 撤銷 session | `sessionFlow.deleteSession` | 退回完成時實際套用的差（`_energyDeltaApplied`，只存在本機） |
| 重播撤銷 | `storage.recoverPendingSessionDeletions()` | 設回撤銷時記下的目標 |

- `energyCost` 只有 `impactType === 'task'` 的 session 有，`energyGain` 只有恢復與娛樂的有（`engine.js`），每個 session 只會有其中一個。
- 兩個值都存在 session 上，並且逐列同步（`sessions.energy_cost`、`energy_gain`）。session 不會互相覆寫，撤銷是刪掉那一列，這些都已有 BUG-210～255 處理的同步。
- `morningState` 存在個人資料（`profiles.morning_state`），只有早晨視窗會改它。
- `maxEnergy` 一律是 100（預設與重置都設 100，沒有其他寫入）。

所以「某一天的精力」只需要兩樣東西：**那天早上的基準**（由 `morningState` 決定）與**那天的 session**。後者已經跨裝置正確同步，只有前面那個整列的數字會互相覆寫。

## 3. 方案比較

| | 做法 | 優點 | 缺點 |
|---|------|------|------|
| A | 事件帳本（照 BUG-207 的 `xp_events`）：`energy_events` 加 `apply_energy_events()` | server 端數字正確 | 要 migration 與擁有者在 production 套用；**停在 0／100 與順序有關**，server 依收到的順序加總，與各裝置依完成順序算的結果不同，總和不再可交換；XP 那條花了 12 個 PR，大半在處理待送清單、空間不足、跨分頁 |
| **B** | **精力由基準與當天的 session 推算**，整列的數字只留給舊版 client | 不改 schema、沒有 production 步驟；兩台裝置拉到同樣的 session 就算出同樣的數字（收斂）；撤銷自動正確；`storage.js` 的同步不動 | 行為有小改變（第 5 節）；基準依賴整列同步的 `morning_state`（第 6 節） |
| C | 樂觀鎖：`energy` 加版本號，衝突時重拉再套用 | server 端數字正確 | 要 migration；client 要重試與重新套用本機改變，與 BUG-218 的拉取保護交錯，複雜度最高 |
| D | 不修 | 沒有成本 | 兩台裝置同時用時精力一直不準 |

**建議 B。** 精力是可以從已同步的資料算出來的「衍生值」，就不該再當成要同步的狀態。A 與 C 都在修「怎麼讓整列數字正確」，B 讓那個數字不再重要。

## 4. 設計（方案 B）

### 4.1 推算規則

新的純函式模組 `pwa/js/energyFromSessions.js`：

```
deriveCurrentEnergy(energy, sessions, morningState) → number | null
```

- `lastResetDate` 不是 `YYYY-MM-DD`（新帳號在第一次早晨視窗之前是 `''`）：回傳 `null`，呼叫端照舊用原本的算法。不改變這個邊界的行為。
- 基準：`ENERGY_BY_MORNING_STATE[morningState] ?? 90`（與 `resetEnergyIfNewDay` 相同；表移到這個模組，兩邊共用），停在 0 與 `maxEnergy` 之間。
- session：`date >= lastResetDate` 的（字串比較，`date` 與 `lastResetDate` 都是有效日期），依 `completedAt` 排序，相同時依 `id`（各裝置排出同樣的順序）。
  - 用 `>=` 而不是 `===`：還沒做今天的早晨重置時（`lastResetDate` 是昨天），今天的 session 照舊從昨天的精力扣，與現在相同。
- 依序套用：先扣 `energyCost`、再加 `energyGain`，每一步停在 0 與 `maxEnergy` 之間（與 `commitSession` 相同）。非有限數字當 0。

### 4.2 用在哪裡

| 時機 | 改成 |
|------|------|
| 完成（`commitSession`） | 把新的 session 放進清單後推算；`_energyDeltaApplied` 照舊記這一筆自己的影響（加入它之後的推算減加入之前的；降版時舊版的撤銷仍讀得到） |
| 撤銷（`deleteSession`） | 拿掉那個 session 後推算，作為 `targetEnergyCurrent`（刪除紀錄照舊記下，降版與重播仍讀得到） |
| 早晨重置（`resetEnergyIfNewDay`） | 設好 `lastResetDate` 之後推算（今天在重置之前完成的 session 也算進去，見第 5 節） |
| 早晨視窗的回答（`showMorningModal`） | 重置之後再以回答的狀態推算一次、不同時才存：視窗開著時拉取已帶來另一台今天的重置，重置就不會再做，回答仍是今天的基準（#407 review） |
| 載入與每次同步之後：`refreshCanonicalStateAndReconcilePersonalSpaceV2`（個人空間 V2 的 controller，從 storage 重新讀 central state 的唯一入口；`app.js` 的 `loadStateFromStorage` 在重播撤銷之後呼叫它，設定頁的手動同步也直接呼叫它） | 推算；和快取的不同時寫回並上傳。只在今天已重置時：新的一天還沒回答早晨視窗的，照舊顯示快取的數字，不把較早的 `last_reset_date` 上傳到另一台今天已重置的那一列（#407 review） |

- 回傳 `null` 時，每個地方都照原本的算法。
- **推算用 storage 裡的 session 清單**（`storage.getSessions()`），不是這個頁面記憶體裡的：BUG-210 之後，快取保留其他分頁加的 session，記憶體裡的清單可能少了它們。快取寫不進去（空間不足）時，以記憶體裡的清單補上這個頁面剛加的、拿掉剛撤銷的。
- **上傳不變**：仍整列 upsert 推算出的數字。舊版 client（還沒更新的 PWA）讀的是它，新版不讀它的 `current_energy`。
- **`storage.js` 不改**：拉取照舊把 server 那一列寫進快取（BUG-218 照舊保護拉取期間的改變），`last_reset_date` 照舊；載入之後由 app 以推算覆蓋 `currentEnergy`。BUG-210～255 的同步路徑與測試都不受影響。

### 4.3 為什麼會收斂

- 兩台裝置各自記住自己的 session，拉取之後兩邊的 session 清單相同（同步已保證）。
- 推算只看 `lastResetDate`、`morningState` 與 session 清單，三者相同就算出同一個數字，與誰最後上傳無關。
- 還沒拉取的裝置顯示自己知道的部分（與 XP 相同），它上傳的數字只有舊版 client 會讀，新版下一次拉取就以 session 為準。

## 5. 行為改變

1. **另一台的消耗與獲得都算到**：這是修正本身。更新後第一次載入，精力可能跳一次（以前被蓋掉的消耗算回來）。
2. **撤銷較早的 session**：以前退回完成當時實際套用的差，現在是「當作沒做過」重算。兩者只在中間碰到 0 或 100 時不同。例：基準 90，A 耗 50（40）、B 耗 60（0，實際只扣 40）。撤銷 A：以前 0 + 50 = 50；現在 90 − 60 = 30（B 的消耗不再被 0 截掉）。現在的才對。
3. **撤銷前一天的 session**：以前把它的消耗退到今天的精力上；現在今天的精力不受影響（那是昨天的）。
4. **早晨重置之前完成、日期是今天的 session**：以前重置會把它的消耗蓋掉；現在算進今天。早晨視窗沒有關閉鈕、開 app 就出現，正常使用很少發生；會發生的是另一台已經完成今天的任務、這台才做早晨重置，這時算進去才對。
5. **重置之後的精力**：以前一定是基準；現在是基準加上今天已有的 session（第 4 點）。

## 6. 風險與留下的限制

- **基準依賴 `morning_state`**：它在個人資料裡整列同步（BUG-207 之後，個人資料除了 `total_xp` 仍整列 upsert）。
  - 還沒拉取的裝置在新的一天存了個人資料，會把它記憶體裡較早一天的狀態整列蓋回去，基準差最多 25（100 與 75）。每天第一次從快取開機就會發生（`processYesterdayStreak` 存 user），不只是被凍結的分頁。
    - 這台：早晨視窗同時出現，回答之後以回答為準並上傳（#407 review 修正；之前要等下一次完成任務才恢復）。
    - 另一台：在這台回答之前拉取的，每次拉取都拿到舊的基準，直到這台回答為止；背景還原的分頁可能讓這段時間長達數小時。它若在這段時間存了個人資料（例如完成任務），會把錯的狀態再推回 server，蓋掉這台的回答，之後錯到隔天：app 裡沒有其他地方能改早晨狀態（#407 複審）。
    - **BUG-259（v1.42.93）修正**：個人資料只在這台已存了今天的重置時（`energy.lastResetDate` 是今天：自己回答了早晨視窗，或拉到回答那台的重置與個人資料）才帶 `morning_state`，否則整列上傳時把它拿掉，server 保留原本的。上面兩種（還沒回答的裝置把舊的狀態推回去）都不再發生。
    - **BUG-260（#408 review）修正**的兩個漏洞：
      - 空間不足：回答時精力存不進快取，但照樣上傳了今天的那一列；條件只看存著的精力（昨天），把回答拿掉，server 變成今天的精力配舊的狀態。現在這個頁面自己存過今天的重置（存進快取與否）也算。BUG-261（#409、#410 review）：拉取寫入精力時忘掉它，之後由存著的精力決定；拉到較舊的重置（舊版 client 把昨天的那一列寫回）不再算今天的，拉取的寫入全部失敗時也不會以拉到的今天放行快取裡昨天的狀態。
      - 這台自己的拉取進行中回答：拉到的個人資料（回答之前讀的）蓋掉回答，BUG-218 卻留下今天的精力，下一次存個人資料就把舊的狀態當作今天的推回去。現在這台（任何分頁）在拉取開始之後存的回答留著（早晨視窗存回答時記下的紀錄，連同回答本身，與 BUG-218 的精力相同；另一個分頁的拉取寫進它讀到的狀態不算；回答寫不進快取時取紀錄裡的。BUG-261（#409 review）：由早晨視窗明確記錄，不再從狀態有沒有改變推斷；推斷時，和昨天相同的回答不算，記憶體還是昨天的分頁存 user 卻算）；拉取之前就在等上傳的回答在拉取一開始已送出，另一台較晚的回答照樣拉下來。
    - 剩下的：
      - 回答那台的精力那一列比個人資料先送到時，在兩者之間拉取的裝置會把舊的狀態當作今天的；時間窗是兩個請求之間（通常不到一秒），那台還必須在下一次拉取之前存個人資料。
      - 回答那台的個人資料上傳失敗、精力那一列成功時（例如兩個請求之間斷線），時間窗延長到它下一次同步（拉取一開始會先送等上傳的個人資料）為止；其他裝置在這段時間以舊的狀態推算今天的精力，同步之後一致。
  - 兩台在同一天各選一次（另一台還沒拉到這台的重置）：以最後上傳的為準，兩台拉取後一致。這是使用者自己最新的回答，可以接受。
  - 另一台的個人資料先送到、精力那一列還沒送到：這台的 `lastResetDate` 還是昨天、`morningState` 已是今天的，推算以今天的基準算昨天開始的 session，到精力那一列送到為止。
- **`last_reset_date` 仍會被較舊的裝置寫回昨天**：整列上傳的問題本身沒變，結果是那台（或拉到它的）再問一次早晨視窗，與現在相同。要修需要條件更新（`update … where last_reset_date <= 這台的`），不在這次範圍，記入 Backlog 待評估。
- **舊版 client**：過渡期照舊以自己的數字整列覆寫，只影響舊版自己讀到的值。
- **順序依賴裝置時鐘**：`completedAt` 是完成那台的時間。兩台時鐘差很多時，推算的順序不是真正的順序，只在碰到 0 或 100 時影響結果；所有裝置的結果仍然相同。
- **有效日期**：session 的 `date` 以完成當時的換日時間（`newDayHour`）與時區決定。當天改換日時間或在不同時區的兩台裝置，可能有 session 落在另一天，與其他依日期的功能（每日上限、每日報告）相同。
- **拉取的筆數**：拉取 sessions 依 `completed_at` 由新到舊，API 設定的 max rows（Supabase 預設 1000）只會截掉最舊的，今天的都在。
- **空間不足**（實作時確認）：快取寫不進去的 session，推算只補上這次剛完成的那一筆。這個頁面更早存不進快取的 session 不算（只在記憶體裡的清單可能也有另一個分頁已撤銷的，不能一起算），存進去或拉取之後才算。以前記憶體裡的數字有算到它們。
- **效能**：每次推算掃一次本機的 session 清單（`date >= lastResetDate` 通常幾十筆），沒有可感的成本。
- **回滾**：只有 client，退回前一版即可；退回後整列覆寫的問題回來，沒有資料遷移要還原。

## 7. 自我檢視

寫完後逐項對照程式重新檢查的結果：

1. **「精力只用於顯示」**：搜尋 `currentEnergy` 的讀取，只有三個畫面與個人空間 V2 的 central state，沒有任何地方以精力阻擋操作。成立。
2. **「所有改變都能從 session 解釋」**：寫入 `currentEnergy` 的只有第 2 節的四處，沒有其他獎勵或懲罰會改精力。成立。
3. **`energyCost`／`energyGain` 是否同時存在**：`calcEnergyCost` 對非 `task` 回傳 0，`calcEnergyGain` 對 `task` 回傳 0。順序（先扣後加）只是照抄 `commitSession`，實際上不會同時發生。
4. **最初的草稿把推算放進 `storage.js` 的拉取**：那會改到 BUG-210～255 的拉取寫入，`tests/integration` 有十幾個檔以 `lastResetDate` 加任意的 `currentEnergy` 驗證拉取寫入 server 的值，全部要改，而且碰到最脆弱的同步程式。**改成只在 app 層推算**（第 4.2 節），`storage.js` 不動，拉取照舊寫 server 的值，載入之後再推算覆蓋。
5. **最初的草稿用 `date === lastResetDate`**：還沒做今天的早晨重置時，今天的 session 不會扣精力，與現在不同。**改成 `>=`**（第 4.1 節）。
6. **`lastResetDate` 為 `''`**：用 `>=` 會把全部的歷史都算進來，數字沒有意義。**改成回傳 `null`、照舊**。
7. **`morningState` 預設**：`resetEnergyIfNewDay` 對沒有的值用 `'normal'`，對不認得的值用 90；推算必須完全相同，否則重置的當下精力就會和推算的不同。第 4.1 節照抄。
8. **重播撤銷**：`recoverPendingSessionDeletions` 照舊設回目標，緊接著 `loadStateFromStorage` 推算覆蓋；兩者都在同一個同步的流程裡，畫面不會看到中間值。不改 `storage.js`。
9. **推算之後的上傳**：每次載入都推算，只有和快取不同時才存（才上傳），不會每次載入都上傳一次。
10. **方案 A 的「停在 0 與順序有關」**：XP 的帳本用加總是因為 XP 只在 0 停住、實際上很少碰到；精力每天都可能碰到 0 與 100，server 的加總會和畫面不同。這是選 B 而不是照抄 BUG-207 的主要理由。

11. **最初的草稿把載入之後的推算放在 `app.js` 的 `loadStateFromStorage`**：設定頁的手動同步（`settings.js`）不經過它，直接呼叫 `refreshCanonicalStateAndReconcilePersonalSpaceV2`，手動同步之後的精力就不會推算。**改成放在後者裡**（第 4.2 節），兩條路都經過。
12. **最初的草稿以頁面記憶體裡的 `state.sessions` 推算**：同一台裝置開兩個分頁時，A 分頁完成的 session 在 B 分頁的記憶體裡沒有（BUG-210 只保證快取保留它），B 完成任務時會少算 A 的消耗。**改成用 storage 的清單**（第 4.2 節）。
13. **個人空間 V2 有沒有精力的副本**：搜尋 `personalSpace/` 裡的 `energy`，只有 controller 把 `getEnergy()` 讀進 central state 的那一行，reconcile 不讀精力。推算在讀進之後直接改 central state（就是 `state`），不需要在 reconcile 之前。

## 7.1 自我檢視之後留給實作驗證的

- 重新讀 central state 也發生在訪客、遷移中（`provisionalMigration`）與帳號載入失敗（BUG-141）時。推算只在有 user 時做，存檔經過 `saveEnergy` 的帳號檢查（BUG-225）。
  - 結果：沒有 user 不推算、訪客只改記憶體、數字相同不存，有測試。遷移中與 BUG-141 沒有個別的測試：兩者走同一個函式，推算只用 storage 讀到的 user，以它的 id 存檔，不會寫到別人的快取（#407 獨立 review 逐條確認）。

## 7.2 獨立 review 之後的修正（#407）

14. **早晨視窗在今天已重置之後才回答**：從快取開機時視窗先出現，拉取接著帶來另一台今天的重置與較舊的 `morning_state`；回答時 `resetEnergyIfNewDay` 因為已是今天而不做，精力停在別的基準，要到下一次完成任務才恢復。**改成回答之後一定以回答的狀態推算**（第 4.2 節）。
15. **拉取之前的推算會上傳較早的 `last_reset_date`**：從快取開機（尤其更新後第一次，快取是舊版自己算的數字），重新讀 central state 就推算、不同就整列上傳 `{current_energy, last_reset_date: 昨天}`，蓋掉另一台今天的重置（BUG-258 那一類的新來源）。**改成只在今天已重置時推算**（第 4.2 節）；新的一天在回答之前照舊顯示快取的數字，與以前相同。

## 8. 測試計畫（BUG-257C）

- 單元（`tests/unit/bug257-energy-from-sessions.test.js`）：基準三種與預設；`''` 與不合格日期回傳 `null`；`>=` 的日期過濾；依 `completedAt`、相同時依 `id` 排序（輸入順序不同結果相同）；停在 0 與 100；非有限數字；沒有 session。
- `sessionFlow`：完成與撤銷用推算；`_energyDeltaApplied` 與刪除紀錄的 `targetEnergyCurrent` 照舊記下；`lastResetDate` 為 `''` 時照舊。
- `dayCycle`：重置之後的精力包含今天已有的 session；今天已重置之後才回答，仍以回答為基準（#407 review）。
- 重新讀 central state（controller）：載入與手動同步之後推算、不同時才存；沒有 user 不推算；訪客、遷移中、帳號載入失敗不寫到別人的快取；今天還沒重置時不推算、不上傳（#407 review）。
- 同一台裝置兩個分頁：另一個分頁完成的 session（只在快取裡）也算到。
- 兩台裝置的 e2e（`tests/e2e/support/taskDevices.js`）：兩台都完成任務、各自拉取之後，兩台的精力都是基準減兩台的消耗；main 上後拉的那台少了另一台的消耗。
- 變異測試：拿掉排序、`>=` 改 `===`、拿掉停在 0／100、`null` 時不照舊、載入之後不推算，都要被抓到。

## 9. 實作拆分

- **BUG-257C**（一個 PR）：第 4 節全部與第 8 節的測試，升版、CHANGELOG，照 merge bar（CI、Codex、獨立 review 沒有 P1／P2）。
- 之後另案評估（不排入）：`last_reset_date` 的條件更新（第 6 節）；所有 client 都是 BUG-257C 以後的版本時，`energy` 那一列只剩 `last_reset_date` 有意義，可以考慮停止上傳 `current_energy`。
