#!/usr/bin/env bash
# Print the production dry-run of a migration, to paste into the Supabase SQL Editor:
#   begin; set local lock_timeout = '5s';
#   + the migration the test names in a line of its own, `-- dry-run: pwa/db/NNN_name.sql`
#   + the test from its first line that starts with `do $$` (section 0) to before its last
#     line `rollback;`
#   + rollback;
# One transaction that ends in rollback: nothing stays. Running it on production is the
# owner's call; this only prints it. run.sh runs the same output on a local database with
# only the migrations before NNN, and checks that it succeeds and leaves the database as
# it was (tests/database/README.md).
#
# Usage (from any directory):
#   tests/database/dry-run.sh tests/database/bug128.test.sql > dry-run.sql
# Exit status: 0 with the SQL on stdout; 2 (nothing printed) when the test names no
# migration, the files are missing, or the test or the migration does not have the shape
# this needs.

set -eu

if [ "$#" -ne 1 ]; then echo "usage: $0 <test.sql>" >&2; exit 2; fi
if [ ! -f "$1" ]; then echo "no such test file: $1" >&2; exit 2; fi
test="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
cd "$(dirname "$0")/../.."

migration=$(sed -nE 's/^-- dry-run: (pwa\/db\/[0-9]{3}_[A-Za-z0-9_]+\.sql)$/\1/p' "$test" | head -n 1)
if [ -z "$migration" ]; then
  echo "$test names no migration (a line '-- dry-run: pwa/db/NNN_name.sql')" >&2; exit 2
fi
if [ ! -f "$migration" ]; then echo "no such migration: $migration" >&2; exit 2; fi

# A transaction statement of its own would end the dry-run's transaction early: what
# came before it would stay. (BEGIN/END inside a function body has no semicolon after
# BEGIN, and END; is not matched.)
if grep -qiE '^[[:space:]]*(begin|commit|rollback|start[[:space:]]+transaction|abort)[[:space:]]*;' "$migration"; then
  echo "$migration has a transaction statement of its own; it cannot go inside the dry-run" >&2; exit 2
fi

start=$(grep -n -m 1 '^do \$\$' "$test" | cut -d: -f1 || true)
end=$(grep -n '^rollback;$' "$test" | tail -n 1 | cut -d: -f1 || true)
if [ -z "$start" ] || [ -z "$end" ] || [ "$start" -ge "$end" ]; then
  echo "$test: no line 'do \$\$' before a last line 'rollback;'" >&2; exit 2
fi
# Only comments, blank lines and the opening begin; may come before section 0: anything
# else would be left out of the dry-run.
if sed -n "1,$((start - 1))p" "$test" | grep -vE '^[[:space:]]*(--.*)?$' | grep -qvE '^begin;$'; then
  echo "$test: a statement before its first 'do \$\$' line would be left out" >&2; exit 2
fi
if sed -n "1,$((start - 1))p" "$test" | grep -cE '^begin;$' | grep -qv '^1$'; then
  echo "$test: expected one line 'begin;' before its first 'do \$\$' line" >&2; exit 2
fi
if sed -n "$((end + 1)),\$p" "$test" | grep -qvE '^[[:space:]]*(--.*)?$'; then
  echo "$test: something follows its last 'rollback;'" >&2; exit 2
fi

printf -- "-- Dry-run of %s with %s (tests/database/dry-run.sh).\n" "$migration" "${test#"$PWD"/}"
printf -- "-- One transaction that ends in rollback: nothing stays. Success looks like no error.\n\n"
printf "begin;\nset local lock_timeout = '5s';\n\n"
cat "$migration"
printf "\n"
sed -n "${start},$((end - 1))p" "$test"
printf "rollback;\n"
