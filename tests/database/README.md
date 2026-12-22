# 資料庫測試（tests/database）

`pwa/db/` 的 migration 都有對應的資料庫測試。測試是純 SQL（`ASSERT`，失敗即中止）或 pgTAP（`pro014d`），每份都在單一 transaction 裡、結尾 rollback（例外：`production.test.sql` 重演正式套用，見下面的「production 套用檔」）。CI 的 `database` job 會在每個 PR 跑全部測試（INFRA-116：PostgreSQL 16 官方容器、裝上 pgTAP、`REQUIRE_PGTAP=1`）；改 migration 或測試時也請先在本機跑。

## 在本機跑全部

需要 PostgreSQL 16 與 `createdb`／`dropdb` 權限，資料庫要是 UTF8。

```bash
tests/database/run.sh                                  # 全部 *.test.sql
tests/database/run.sh tests/database/pro017.test.sql   # 指定幾份
```

`run.sh` 為每份測試建立新的資料庫（`orbit_test_*`），依序套用 `support/supabase-standin.sql` 與 `pwa/db/0*.sql`，再以 `plpgsql.check_asserts = on` 執行測試，最後刪掉資料庫（中斷時也會刪）。只接受本機的連線設定：`PGHOST` 的每一個主機都要是本機（socket 路徑、localhost、127.0.0.1、::1）、`PGHOSTADDR` 只能是 loopback、不能設 `PGSERVICE`，否則拒絕（`ORBIT_DB_TEST_ALLOW_REMOTE=1` 可略過，但不要指向 Supabase）。輸出每份 `PASS`／`FAIL`／`SKIP`，失敗時列出 pgTAP 失敗的項目；有失敗時結束碼是 1，參數或環境不對時是 2。測試檔的路徑以執行的目錄為準。沒有安裝 pgtap 擴充套件時，`pro014d` 會 `SKIP`（Ubuntu：`apt-get install postgresql-16-pgtap`）；設定 `REQUIRE_PGTAP=1` 時改為失敗（給 CI 用）。

測的是之後被 migration 移除的物件時（例如 022 移除了 `leaderboard_view`，`infra110` 與 `pro014e` 測的是移除之前），測試檔裡單獨一行寫 `-- run.sh: migrations before 022`：只套用編號小於 022 的 migration。

測 migration 可以重複執行時（例如 023），測試檔裡單獨一行寫 `-- run.sh: apply 023 twice`：那個 migration 套用後立刻再套用一次，第二次失敗時這份測試失敗（`FAIL bug262 (023_energy_morning_state.sql (second run))`）；沒有那個編號的 migration（或被 `migrations before` 擋掉）時也失敗。

這些標記（以及下面的 `-- dry-run:`）必須一字不差：看起來像標記的行（`--` 之後是 `run.sh`、`run sh`、`run_sh`、`runsh`、`dry-run`、`dry run`、`dry_run`、`dryrun`，不分大小寫，而且這個字到此結束：後面是冒號、空白、其他符號或行尾，或是 `s` 加冒號，例如拼錯的 `-- dry-runs:`；或者同一行接著寫了標記的內容：`pwa/db/`、`migrations before`、`apply` 加數字，例如 `-- dry-runpwa/db/…`）不完全符合其中一種，或同一種出現兩次以上時，這份測試以 `FAIL <名稱> (run.sh marker)` 失敗，並列出那幾行。否則多一個空白、少一位數字、CRLF 換行或縮排的標記會被默默略過，測試照樣通過（#414 review）。字沒有結束、也沒有標記內容的英文註解，例如 `-- run should …`、`-- Run shell-free: …`、`-- dry runs on …`，不算標記（TEST-208）。這兩個比對式由 `tests/unit/databaseRunShMarkers.test.js` 以範例行測試（不需要 PostgreSQL）。整行刪掉擋不住，只能靠 review。

只能對本機、可以丟棄的叢集執行，**不要指向 Supabase**：`PGHOST` 不是本機時直接拒絕（`ORBIT_DB_TEST_ALLOW_REMOTE=1` 才放行）。

### Claude Code 的雲端容器

容器裡有 PostgreSQL 16，但重新開始後常常沒有啟動（或留下舊的 pid 檔）：

```bash
pg_ctlcluster 16 main start
su postgres -c "$PWD/tests/database/run.sh"
```

（以 `postgres` 執行；repo 的檔案要讓 `postgres` 讀得到，`/home/user` 底下預設可以，scratchpad 底下不行。）

## 其他工具

- `support/supabase-standin.sql`：Supabase 的最小替身（角色、預設權限、`auth`、`storage`、`extensions` schema），只在本機的空資料庫使用。
- `support/storage-standin.sql`：只有 Storage 的替身（`hw112` 的另一種跑法）。
- `support/pro017-concurrency.sh`：兩個連線同時領取邀請獎勵（`pro017`），只在本機執行。
- `support/bug207-concurrency.sh`：同一個帳號的兩個連線同時送出 XP 事件（`bug207`：同一個 key、不同的 key、已記過的加上新的），只在本機執行；有 `supabase_admin` 角色的資料庫（Supabase）拒絕執行。
- `support/name-rule-parity.mjs`：排行榜公開名稱的規則，client（`pwa/js/leaderboardPublic.js`）與 server（018 的 CHECK）以大量隨機名稱比對：

  ```bash
  node tests/database/support/name-rule-parity.mjs > /tmp/name-rule-parity.sql \
    && psql -X -q -v ON_ERROR_STOP=1 -d postgres -f /tmp/name-rule-parity.sql
  # 加上 --mutate 故意改壞 client 的規則，這時必須失敗
  ```

  先寫成檔案再交給 psql：直接以 `|` 串接時，腳本若出錯，psql 收到空的輸入仍會成功。比對的名稱少於 500 個也算失敗。改了任何一邊的規則都要跑。

## production 乾跑

各測試檔開頭寫了 production 乾跑的切法（需擁有者核准、經 SQL Editor 或 Supabase MCP 執行、單一 transaction 結尾 rollback）。送出含反斜線逸出的 SQL 時，工具的輸入會把 `\uXXXX`、`\t`、`\n` 轉成字元本身，做法見 `tasks.md` Done 的「2026-11-13 production 套用」。

### `dry-run.sh`（TEST-205）

測試檔裡單獨一行寫 `-- dry-run: pwa/db/NNN_name.sql` 時，

```bash
tests/database/dry-run.sh tests/database/bug128.test.sql > dry-run.sql
```

印出整段乾跑：`begin; set local lock_timeout = '5s';` ＋ 那個 migration ＋ 測試從第一行以 `do $$` 開頭的（第 0 節）到最後一行 `rollback;` 之前 ＋ `rollback;`。整段貼到 SQL Editor 執行，成功的樣子是沒有錯誤，結尾 rollback，不留下任何變更。不必再手動剪貼（以前的寫法「從第一個 `do $$`」照字面會從檔頭註解開始）。

`dry-run.sh` 在這些情況拒絕、什麼都不印（結束碼 2）：測試沒有寫 `-- dry-run:`、檔案不存在、migration 自己有 `begin;`／`commit;` 之類的交易敘述（會提早結束乾跑的交易，之前的變更就留下了）、測試在第 0 節之前除了 `begin;` 還有別的敘述（會被漏掉）、最後的 `rollback;` 之後還有東西。

### production 套用檔（DOC-205）

還沒套用到 production 的 migration（020、021、023）的套用檔放在 [`production/`](production/README.md)：每個 migration 有三份，乾跑（`NNN-1-dry-run.sql`）、套用（`NNN-2-apply.sql`）、檢查（`NNN-3-check.sql`）。擁有者用 SQL Editor，或交給有 Supabase MCP 的 agent，整份原文送出。

- **產生：** 前兩份由 `production.sh NNN` 產生，不要手改；檢查檔是手寫的。
- **CI：**
  - `tests/unit/databaseProductionFiles.test.js` 確認前兩份和 `production.sh` 現在寫出的一字不差。
  - `production.test.sql` 從只套用 001～019 的資料庫（production 現在的樣子）開始，照 021 → 020 → 023 的順序重演：
    - 檢查檔在套用前失敗；
    - 乾跑之後檢查檔仍然失敗；
    - 套用檔送兩次都成功；
    - 檢查檔通過。
  - 因為套用檔自己會 commit，這份測試不包在單一 transaction 裡；`run.sh` 每份測試都用新的資料庫，測完就刪掉。
- **步驟、給 agent 的指示、套用之後要做的事：** 見 [`production/README.md`](production/README.md)。

`run.sh` 對寫了 `-- dry-run:` 的測試，在一般的測試之後再做一次：新的資料庫只套用編號小於 NNN 的 migration（production 套用之前的樣子），執行 `dry-run.sh` 印出的 SQL，要成功、而且前後 `pg_dump` 相同；之後正式套用 NNN 一次，`pg_dump` 要有變化（證明乾跑時 NNN 還不在）。失敗時是 `FAIL <名稱> (dry-run …)`。
