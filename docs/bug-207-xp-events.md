# BUG-207：XP 以事件累加，不再由 client 整列覆寫

狀態：server 端（BUG-207S，migration 021）完成；client 端（BUG-207C）待做；production 套用由擁有者執行（BUG-207A）。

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

## 4. client 計畫（BUG-207C）

1. **記下事件**：每個改變 XP 的地方，除了改 `state.user.totalXP`，也把事件記進這個帳號的待送清單（`xpEventsPending:<owner>`）。
   - 空間不足時記在記憶體，同其他待同步資料。
   - 涵蓋所有改變 XP 的地方：完成、撤銷（包含拉取時重播刪除紀錄的那條路徑）、週獎勵。
2. **送出**：儲存個人資料與拉取時，先以 `apply_xp_events()` 送出待送的事件（帶上剛確認過的帳號；每批最多 200 個），確認後移除。
   - 個人資料的 upsert 不再帶 `total_xp`（同 `is_public` 的做法）。
3. **RPC 不存在**（021 還沒套用，PostgREST 回 PGRST202）：退回整列寫入 `total_xp`，也就是現在的行為，同 BUG-128 的 `s_since`。
   - 事件已反映在總數裡，送出後一樣移除。
   - 套用順序因此不影響同步。
4. **拉取**：`total_xp` 以 server 的為準，再加上這台還沒確認的事件。
5. **過渡**：BUG-207C 之前寫下的個人資料快照，它的總數裡有沒記成事件的獲得。這種快照照舊帶 `total_xp` 送出一次（以快照的版本標記區分）。這一次仍是整列覆寫，與現在相同，不會更差。
6. **測試**：兩台裝置的 e2e（`support/fakeSupabase.js` 加上這個 RPC），確認兩台各自的獲得都在；以及 RPC 不存在時退回整列寫入。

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
- **回滾**：`tests/database/bug207.rollback.sql`。刪掉函式與帳本，`total_xp` 保留已加上的值。BUG-207C 的 client 會退回整列寫入，同步不會失敗，只是 BUG-207 又會發生。
  - 刪帳本時對 `profiles` 取 ACCESS EXCLUSIVE（外鍵），連讀取也擋：要等在它之前的查詢結束，期間整個 app 讀寫 `profiles` 都停住。回滾腳本因此 `set local lock_timeout = '5s'`，逾時就失敗，稍後再試（#374 獨立 review 的 P3-2）。

## 7. 測試

- `tests/database/bug207.test.sql`：
  - 結構與權限（RLS、唯一的 SELECT policy、沒有直接寫入、anon 不能呼叫、SECURITY DEFINER 與空的 search_path）。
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
- **變異測試（對 021）**：獨立 review 對最後的 021 試了 32 種。DB 測試加上並行腳本之後，存活的兩種都等價：
  - `applied_sum` 改成 integer：每批最多 200 個、每個最多 ±100000，不會溢位。
  - 帳號檢查移到迴圈之後：丟出例外時整個呼叫的寫入一起撤回，什麼都不記（單元測試鎖住它在迴圈之前）。
