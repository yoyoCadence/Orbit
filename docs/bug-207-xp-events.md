# BUG-207：XP 以事件累加，不再由 client 整列覆寫

狀態：server 端（BUG-207S，migration 021）與 client 端（BUG-207C）完成；production 套用由擁有者執行（BUG-207A）。兩者都在 production 之後，BUG-207 才修好。

## 1. 問題

`upsertProfile()` 送出整列 `PROFILE_FIELDS`，其中 `total_xp` 是那台裝置記憶中的總數。

- 一個帳號用兩台裝置（手機與電腦），各自從自己的舊總數加上這次的獲得，後送的蓋掉先送的。
- 只用一台也會：app 只在啟動、重新連線、手動同步時拉取，回到前景時不拉取。開著幾天沒重新載入的 app，記憶中的總數是舊的；它一完成任務，就把另一台這幾天的獲得蓋掉。
- `total_xp` 不從紀錄重算，被蓋掉的 XP 不會自己恢復。

## 2. 為什麼不由 server 從紀錄重算

`total_xp` 不只是 `sessions.final_xp` 的總和：

| 來源 | 程式 | 在 `sessions` 裡？ |
|------|------|--------------------|
| 完成一個 session | `sessionFlow.js`：`+finalXP` | 是 |
| 撤銷一個 session | `sessionFlow.js`：設為 `targetTotalXP`（`-finalXP`，停在 0） | 刪掉那一列 |
| 週一致性獎勵 | `dayCycle.js`：`+60`，只記 `lastWeeklyBonusDate` | **否** |

（`app.js` 的個人資料設定只保留既有的總數，不改變 XP。）

週獎勵沒有歷史紀錄，server 重算會讓每個人少掉所有拿過的獎勵。因此改送「這次加了多少」，而不是重算總數。

## 3. 設計：事件帳本（BUG-207S，021）

- `xp_events(user_id, event_key, delta, created_at)`，主鍵 `(user_id, event_key)`。
- `apply_xp_events(expected_owner uuid, events jsonb)`（SECURITY DEFINER）：
  - `expected_owner` 是 client 送出前確認過的帳號，和呼叫者（`auth.uid()`）不同就拒絕，什麼都不記。事件寫入的是呼叫者的帳本；確認之後、呼叫之前另一個分頁換了登入的帳號時，否則會把一個帳號的事件加到另一個帳號（upsert 帶的 `user_id` 有 RLS 擋下，這裡沒有）。
  - 把還沒記過的事件寫入帳本，並把它們的 `delta` 加到 `profiles.total_xp`。
  - 同一個 key 再送一次不再累加，client 可以放心重送。
  - 停在 0 與 integer 上限之間。
- **event key**（client 決定，server 只檢查格式 `<種類>:<識別>`）：
  - `session:<session id>`：`+finalXP`
  - `undo:<session id>`：`-finalXP`
  - `weekly:<YYYY-MM-DD>`：`+60`。兩台裝置在同一個週一都給了獎勵時只算一次；整列覆寫時是碰巧只算一次。
- **不合格的事件不寫入，也不中止整批**，只計入 `rejected`：client 的錯誤不能讓整個帳號之後的同步永遠失敗（BUG-150、BUG-230 的教訓）。
- **權限**：`xp_events` 是 server-owned table（CLAUDE.md 的例外）。
  - 收回 anon／authenticated 的寫入權限，只有 RPC 寫入。
  - 只有「本人讀自己」的 SELECT policy；刻意不建立 INSERT／UPDATE／DELETE policy。
- **不是防作弊**：delta 由 client 決定，與目前 client 直接寫 `total_xp` 相同，只是每個事件有上下限（±100000）。
  - 若要防作弊，`session:` 事件可以改由 server 讀 `sessions.final_xp`。代價是要求 session 那一列先上傳。另案評估（同 PRO-014G 的定位）。

## 4. client（BUG-207C）

程式在 `pwa/js/storage.js` 的「BUG-207C: XP as events」一節。

1. **記下事件**：`storage.recordXpEvent(owner, key, delta)`。
   - 呼叫的地方：
     - 完成（`sessionFlow.commitSession`）：`session:<id>`，`+finalXP`。
     - 撤銷（`sessionFlow.deleteSession`）：`undo:<id>`，`-finalXP`。即使這台的總數停在 0，事件仍是 `-finalXP` 全額；server 從自己的總數扣，一樣停在 0。
     - 週獎勵（`dayCycle.checkWeeklyBonus`）：`weekly:<日期>`，`+60`。
     - 拉取時重播刪除紀錄（`recoverPendingSessionDeletions`）：撤銷在記下事件前中斷時補記。刪除紀錄的 recovery 多存一個 `xpDelta`（撤銷當時的 `-finalXP`）。沒有它時（BUG-207C 之前寫的紀錄），從快取裡還在的那個 session 算。session 已經不在時記不出事件：這時重播寫下的個人資料快照帶著總數送出（第 5 點）。那次撤銷可能在寫下自己的快照之前就中斷了，不能假設它的快照會送出（#378 獨立 review 的 P3-3）。
   - 每個帳號一份待送清單 `xpEventsPending:<owner>`（`{ ownerId, events: { key: delta } }`）。
   - **空間不足**（寫不進去）：這個頁面在記憶體裡保留全部的事件並送出。已經存好的留在 localStorage，重新載入之後還在（#378 獨立 review 的 P2-1：原本整份刪掉，重新載入後連已存好的也沒了，而使用者的總數其實存下了）。
     - 已存的事件裡，這個頁面不再等待的（已確認送出）會移除。這是一次變小的寫入，空間不足時仍寫得進去。不移除的話，重新載入後會再送一次：server 只算一次，但拉取會把它加到已經包含它的總數上。
     - 連變小的寫入都失敗時，這個頁面略過它們。
     - 只存在記憶體的事件，重新載入就沒了。這段期間的個人資料快照因此帶著總數（不加 `bug207c` 標記，第 5 點），上傳時整列寫入，總數不會少。代價是這一次整列覆寫，與 BUG-207 之前相同：另一台在這之間的獲得會被蓋掉。
   - 同一個 key 再記一次是取代：它是同一個改變（例如重播的撤銷）。
   - 不記：沒有 owner、0、不是有限數字；key 格式或 delta 範圍是 server 會拒絕的（同 021 的 CHECK，±100000，記 console.warn）；開發工具的備份（`FLAG_DEV_BACKUP`）存在時（「清除殘留」會捨棄這段期間獲得的 XP，記下的事件卻會在之後的拉取送出，把它帶回來，#378 獨立 review 的 P3-2）。delta 四捨五入成整數。
   - **訪客也會記**：訪客的 user 有本機 id（`app.js` 的 `uid()`）。這些事件永遠送不出去（沒有 session），`clearAll` 也不清（各帳號的待送清單刻意保留）。每個 session 約 50 bytes，與訪客的 `sessionSyncPending` 一樣累積。登入會取代訪客的資料（BUG-155），所以它們用不到。不在記錄時判斷是不是帳號：判斷依據（同步標記、儲存的 session）在空間不足時可能寫不進去，誤判會讓帳號的獲得永遠送不出去（#378 獨立 review 的 P3-1）。
2. **送出**：`db.syncProfile()`（`saveUser`、`saveUserAndSync` 與拉取前的待送快照都經過它）先呼叫 `db.sendXpEvents()`，再 upsert 不含 `total_xp` 的個人資料。
   - `sendXpEvents`：確認 session 是這個帳號的（不是就不送，留給這個帳號），帶著它呼叫 `apply_xp_events(expected_owner, events)`，每批最多 200 個。
   - 每批確認後，只移除**還是送出時那個值**的事件：送出期間被取代的（例如重播的撤銷）留著再送。
   - server 拒絕的事件（`rejected > 0`）記 console.warn，一樣移除：client 已先檢查過格式，再送也會被拒絕。
   - 呼叫失敗就丟出例外：事件與個人資料快照都留著，下一次上傳或拉取再送（同一個 key 再送只算一次）。
   - 開發工具的模擬（`FLAG_DEV_BACKUP`）在任何 await 之前就檢查：模擬期間的儲存不會送出（PRO-014Q），這段期間也不記事件（第 1 點）。
3. **RPC 不存在**（021 還沒套用，PGRST202）：這一次與之後的上傳都帶 `total_xp`（整列寫入，也就是之前的行為），確認後移除它包含的事件（套用 021 之後再送會重複計算）。
   - 這個頁面記住 RPC 不存在，到下一次打開 app 才再試（同 BUG-128 的 `s_since`）。套用 021 時開著的頁面，重新載入前照舊整列寫入。
   - **沒有 profile 那一列**（P0002）：同樣整列寫入（upsert 會建立那一列），只限這一次。
4. **拉取**：讀取之前先送出待送的事件（送不出去就中止拉取：讀到的總數會少了它們）。寫入的總數：
   - server 的，加上這台還沒確認的事件（拉取期間記下、還沒送出的），停在 0。
   - 這個頁面在查詢期間送過事件，或有一次送出還沒回應：server 的回答裡有沒有它們不確定（套用了但還沒確認時，兩邊都算到）。這時保留快取的總數（裡面有這台的獲得），另一台的獲得等下一次拉取。
   - RPC 不存在時照舊寫入 server 的總數。
5. **過渡**：BUG-207C 之前寫下的個人資料快照（沒有 `xp: 'bug207c'` 標記），它的總數裡有沒記成事件的獲得：照舊帶 `total_xp` 送出。在它送出之前的儲存會延續這個標記，確認送出之後才換成新版。這一次仍是整列覆寫，與之前相同，不會更差。
   - 同樣帶總數寫下的：這個頁面有存不進去的事件時（第 1 點），以及重播的撤銷記不出事件時（第 1 點）。
   - 它和事件一起送時，事件先送，整列再以快照的總數覆寫（快照的總數已包含那些事件）。
6. **測試**：見第 7 節。

## 5. 套用順序與相容性

- 021 只新增資料表與函式，沒有收回 `total_xp` 的欄位權限：收回會讓所有舊版 client 的整列 upsert 失敗。
- 套用順序不影響同步：
  - **021 先套用**：舊版 client 照舊整列寫入（BUG-207 仍在）。
  - **BUG-207C 先上線**：RPC 不存在時退回整列寫入。
  - 兩者都在之後，BUG-207 才修好。
- 舊版 client（還沒更新的 PWA）在過渡期仍會整列覆寫，與現在相同。
- 所有 client 都是 BUG-207C 以後的版本時，再另案評估收回 `total_xp` 的直接寫入。

## 6. 風險

- **鎖**：建立外鍵時短暫鎖住 `profiles`（不擋讀取，擋寫入）。套用時 `set local lock_timeout = '5s'`。
- **帳本成長**：每個 session 最多兩筆（完成、撤銷），加上每週最多一筆，與 `sessions` 同量級。帳號刪除時一併刪除（外鍵 `ON DELETE CASCADE`）。
- **時鐘與順序**：加總與順序無關，只有停在 0 的那一刻例外。在 0 附近撤銷與完成交錯時，結果可能差一個 session 的 XP，與 client 現在停在 0 的行為相同。
- **BUG-207C 留下的**：
  - 查詢期間送過事件的拉取保留快取的總數：另一台的獲得要等下一次拉取才顯示。
  - 同一台裝置的另一個分頁送出的事件，這個頁面看不到它的進度：那一次送出已套用、還沒確認時，這個頁面的拉取會把它算兩次（server 的總數與待送清單都有）。只影響這台顯示的總數，到下一次拉取就恢復；RPC 存在時上傳不帶總數，不會寫回 server。記在 Backlog。
  - 停在 0 的那一刻與順序有關：這台先撤銷、後完成，與 server 收到的順序不同時，顯示的總數可能和 server 不同，下一次拉取以 server 為準。
  - 舊版 client（還沒更新的 PWA）在過渡期仍整列覆寫（第 5 節）。
  - **同一台裝置上新舊版本混用**（只做了程式追蹤，#378 獨立 review 的 P3-5）：還開著 BUG-207C 之前的分頁時，它不看 `xp` 標記，會把新版的快照整列送出（總數裡有還沒送出的事件）。之後新版再送那些事件，server 會算兩次；RPC 存在時上傳不帶總數，不會自己修正。只在更新的過渡期、同一台同時開著新舊分頁時發生。
  - **跨分頁、空間不足**：事件只在 A 分頁的記憶體裡，B 分頁以帶總數的快照整列送出（總數裡有它們），之後 A 再送事件，也會算兩次。需要同時有空間不足、兩個分頁與上傳失敗。
  - 會把多算的總數寫回 server 的不只 021 回滾：P0002、帶總數的快照（舊版、空間不足、重播的撤銷）都整列寫入（Backlog 的 BUG-243）。
- **回滾**：`tests/database/bug207.rollback.sql`。刪掉函式與帳本，`total_xp` 保留已加上的值。BUG-207C 的 client 會退回整列寫入，同步不會失敗，只是 BUG-207 又會發生。
  - 刪帳本時對 `profiles` 取 ACCESS EXCLUSIVE（外鍵），連讀取也擋：要等在它之前的查詢結束，期間整個 app 讀寫 `profiles` 都停住。回滾腳本因此 `set local lock_timeout = '5s'`，逾時就失敗，稍後再試（#374 獨立 review 的 P3-2）。

## 7. 測試

- `tests/database/bug207.test.sql`：
  - 結構與權限（RLS、唯一的 SELECT policy、沒有直接寫入、anon 不能呼叫、SECURITY DEFINER 與空的 search_path、外鍵指向 profiles 並隨帳號刪除）。
  - 沒有登入時拒絕；`expected_owner` 不是呼叫者（或沒有給）時拒絕，兩個帳號都不記。
  - 記下事件、重送不累加、同一批重複的 key 只算一次。
  - 兩台裝置的獲得都加上去。
  - 撤銷，以及停在 0 與上限。
  - 不合格事件的 12 種形狀不寫入、不中止整批。
  - 不是陣列、null、超過 200 個時整批拒絕。
  - 沒有 profile 時不記事件。
  - 帳號之間互不影響。
  - 以 authenticated 實際呼叫，只讀得到自己的帳本，不能直接寫入、修改或刪除。
- `tests/database/support/bug207-concurrency.sh`（只在本機執行，同 PRO-017 的並行腳本）：同一個帳號的兩個連線同時送出（同一個 key、不同的 key、已記過的加上新的）。
  - `FOR UPDATE` 讓同一個帳號的呼叫排隊。拿掉時存下的總數仍然正確（`UPDATE` 等列鎖後以最新提交的值重算，同一個 key 的並行插入等對方提交後 `DO NOTHING`），但**回傳的總數不一致**：第二個連線把那個 key 回報成已記過，回傳的總數卻還沒算進它（本機實測 100，應為 110）。client 以回傳的總數為準時會短暫少一筆。這個腳本抓得到這個變異（#374 獨立 review 的 P3-1；原本寫成「等價」是錯的）。
- **變異測試（對 021）**：獨立 review 對最後的 021 試了 32 種。DB 測試加上並行腳本之後，存活的兩種都等價（拿掉外鍵或 `ON DELETE CASCADE` 原本只有單元測試抓得到，BUG-207C 在第 1 節加了外鍵的斷言，#374 獨立 review 的 P3-a）：
  - `applied_sum` 改成 integer：每批最多 200 個、每個最多 ±100000，不會溢位。
  - 帳號檢查移到迴圈之後：丟出例外時整個呼叫的寫入一起撤回，什麼都不記（單元測試鎖住它在迴圈之前）。
- **client（BUG-207C）**：
  - `tests/integration/bug207c-xp-events.test.js`：送出與不帶總數的上傳、兩台裝置、撤銷與週獎勵、失敗後重送、已記過的只算一次、每批 200 個、被拒絕的事件、不送的事件、送出期間被取代的、別的帳號、空間不足（已存的保留、快照帶總數、重新載入不少；已確認的從儲存移除；連那也寫不進去時略過）、RPC 不存在與之後打開的頁面、沒有 profile、舊版快照（帶總數、延續標記、連線時的儲存、v1.21 的全域 key、與事件一起送）、拉取寫入的總數（加上待送、停在 0、查詢期間送過、還沒回應的送出、查詢期間才回應的送出）、重播刪除紀錄（記不出事件時快照帶總數）、開發工具的備份期間不記事件。
  - `tests/e2e/bug207c-xp-events.test.js`：兩台裝置（真的 supabase-js，`support/fakeSupabase.js` 照 021 套用事件），一台沒有拉取就完成，兩台的 XP 都在；撤銷另一台的 session 只扣它的。以及 RPC 不存在時整列寫入、只問一次。
  - 單元測試：`sessionFlowSettlement`／`sessionFlowRules`（完成、撤銷的事件與刪除紀錄的 `xpDelta`）、`dayCycleRhythm`（週獎勵的事件）、`storage-mapping`（預設不帶 `total_xp`）、`sessionDeletionLog`、`pro014qDevReset`（模擬期間的儲存不送出）。
  - 變異測試（對 `storage.js`）：34 種，33 種被抓到。存活的一種等價：`expected_owner` 改成 session 的帳號，送出前剛確認兩者相同。其中 12 種是 #378 獨立 review 之後加的：空間不足的保留、縮小與略過，快照帶總數的三個來源，備份期間不記，以及 review 找到存活的 M2（查詢期間才回應的送出）、M8（連線時的儲存帶舊版快照的總數）、M9（v1.21 的全域 key）。
