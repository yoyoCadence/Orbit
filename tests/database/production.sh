#!/usr/bin/env bash
# Write the production files of a migration that waits to be applied, into
# tests/database/production/ (or the directory given as the second argument):
#   NNN-1-dry-run.sql  the dry-run that tests/database/dry-run.sh prints for the test that
#                      names pwa/db/NNN_*.sql in a line `-- dry-run: …`
#   NNN-2-apply.sql    begin; set local lock_timeout = '5s'; + the migration + commit;
# NNN-3-check.sql (written by hand) is not touched. See tests/database/production/README.md.
#
# Usage (from any directory):
#   tests/database/production.sh 021
#   tests/database/production.sh 021 /some/dir    # tests/unit/databaseProductionFiles.test.js
# Exit status: 0 when both files are written; 2 (nothing written) when no single test names
# the migration, dry-run.sh refuses it, or the SQL has a backslash (see below).

set -eu

if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then echo "usage: $0 <NNN> [out-dir]" >&2; exit 2; fi
nnn=$1
case "$nnn" in [0-9][0-9][0-9]) ;; *) echo "not a migration number: $nnn" >&2; exit 2 ;; esac
out=${2:-}
if [ -n "$out" ]; then
  if [ ! -d "$out" ]; then echo "no such directory: $out" >&2; exit 2; fi
  out=$(cd "$out" && pwd)
fi
cd "$(dirname "$0")/../.."
out=${out:-$PWD/tests/database/production}

tests=$(grep -lE "^-- dry-run: pwa/db/${nnn}_[A-Za-z0-9_]+\.sql$" tests/database/*.test.sql || true)
if [ -z "$tests" ] || [ "$(printf '%s\n' "$tests" | wc -l)" -ne 1 ]; then
  echo "expected one test with a line '-- dry-run: pwa/db/${nnn}_….sql', found: ${tests:-none}" >&2; exit 2
fi
migration=$(sed -nE 's/^-- dry-run: (pwa\/db\/[0-9]{3}_[A-Za-z0-9_]+\.sql)$/\1/p' "$tests" | head -n 1)

dry=$(tests/database/dry-run.sh "$tests") || exit 2

dry_file="-- production 乾跑 ${nnn}（${migration}）：整份原文送出，沒有錯誤＝通過。
-- 結尾是 rollback，不留下任何東西。由 tests/database/production.sh 產生，不要手改；
-- 用法與規則見 tests/database/production/README.md。
${dry}"

apply_file="-- production 套用 ${nnn}（${migration}）。${nnn}-1-dry-run.sql 沒有錯誤之後才送這份。
-- 整份原文送出（SQL Editor，或 Supabase MCP 的 execute_sql；不要用 apply_migration）。
-- 任何錯誤（包括等鎖超過 5 秒）都讓整份不生效，可以稍後再送；送兩次也沒關係。
-- 由 tests/database/production.sh 產生，不要手改；用法與規則見 tests/database/production/README.md。
begin;
set local lock_timeout = '5s';

$(cat "$migration")

commit;"

# The Supabase MCP tools turn backslash escapes in their input (\uXXXX, \t, \n …) into the
# characters themselves, so production would keep something other than the repository's
# SQL. Such a migration needs the replace() method in tasks.md (Done, "2026-11-13
# production 套用"), not these files.
if printf '%s\n%s\n' "$dry_file" "$apply_file" | grep -q '\\'; then
  echo "the SQL for $nnn has a backslash: see tasks.md (2026-11-13 production 套用) for how to send it" >&2
  exit 2
fi

printf '%s\n' "$dry_file" > "$out/${nnn}-1-dry-run.sql"
printf '%s\n' "$apply_file" > "$out/${nnn}-2-apply.sql"
