#!/usr/bin/env bash
# Run the database tests, each in a fresh local PostgreSQL database:
#   tests/database/support/supabase-standin.sql → pwa/db/0*.sql in order → the test,
#   with plpgsql.check_asserts on (an ASSERT that fails stops the test). A test that names
#   a migration in a line `-- dry-run: pwa/db/NNN_name.sql` also has its production
#   dry-run (tests/database/dry-run.sh) run before NNN; see tests/database/README.md.
#
# Usage (from any directory; test paths are relative to where you run it):
#   tests/database/run.sh                              # every tests/database/*.test.sql
#   tests/database/run.sh tests/database/pro017.test.sql ...
#
# Connects through the usual PG* variables (default: the local socket). Only for a
# local, throwaway cluster: it creates and drops databases named orbit_test_*, and it
# refuses any connection setting that may lead elsewhere — a PGHOST entry that is not
# local (each of a comma-separated list), a PGHOSTADDR that is not loopback, or a
# PGSERVICE — unless ORBIT_DB_TEST_ALLOW_REMOTE=1. Never point it at Supabase. Tests that create the pgtap extension (pro014d) are skipped when
# pgtap is not installed; REQUIRE_PGTAP=1 makes that a failure instead (for CI).
# Exit status: 0 when every test passed (or was skipped), 1 otherwise, 2 on a setup error.

set -u

remote=""
# `read` stops at a newline, so a value with one could hide a host from the checks.
nl='
'
case "${PGHOST:-}${PGHOSTADDR:-}" in *"$nl"*) remote="a PGHOST/PGHOSTADDR with a newline" ;; esac
# The first reason found is the one given (so a newline never reaches the message).
IFS=',' read -r -a pg_hosts <<< "${PGHOST:-}"
for host in "${pg_hosts[@]:-}"; do
  case "$host" in ''|localhost|127.0.0.1|::1|/*) ;; *) remote="${remote:-PGHOST=$PGHOST}" ;; esac
done
IFS=',' read -r -a pg_addrs <<< "${PGHOSTADDR:-}"
for addr in "${pg_addrs[@]:-}"; do
  case "$addr" in ''|127.0.0.1|::1) ;; *) remote="${remote:-PGHOSTADDR=$PGHOSTADDR}" ;; esac
done
# A service entry (pg_service.conf) can name any host.
if [ -n "${PGSERVICE:-}" ]; then remote="${remote:-PGSERVICE=$PGSERVICE}"; fi
if [ -n "$remote" ] && [ "${ORBIT_DB_TEST_ALLOW_REMOTE:-}" != "1" ]; then
  echo "refusing $remote: run.sh creates and drops databases; set ORBIT_DB_TEST_ALLOW_REMOTE=1 to override" >&2
  exit 2
fi

# Resolve the tests before moving to the repository root.
tests=()
if [ "$#" -gt 0 ]; then
  for arg in "$@"; do
    if [ ! -f "$arg" ]; then echo "no such test file: $arg" >&2; exit 2; fi
    tests+=("$(cd "$(dirname "$arg")" && pwd)/$(basename "$arg")")
  done
fi
cd "$(dirname "$0")/../.." || exit 2
if [ "${#tests[@]}" -eq 0 ]; then tests=("$PWD"/tests/database/*.test.sql); fi

psql_q() { psql -X -q -v ON_ERROR_STOP=1 "$@"; }
has_pgtap=$(psql -X -Atc "select count(*) from pg_available_extensions where name = 'pgtap'" postgres 2>/dev/null || echo 0)
log=$(mktemp)
dry_sql=$(mktemp); dump_before=$(mktemp); dump_after=$(mktemp)
db=""
cleanup() {
  [ -n "$db" ] && dropdb --if-exists "$db" 2>/dev/null
  rm -f "$log" "$dry_sql" "$dump_before" "$dump_after"
}
# The whole database as pg_dump prints it, less what differs from one run to the next
# (the random key of \restrict and \unrestrict, pg_dump 16.10 and later).
dump() { (set -o pipefail; pg_dump --no-owner -d "$1" | grep -vE '^\\(un)?restrict '); }
trap cleanup EXIT
trap 'exit 130' INT TERM

passed=0; failed=0; skipped=0
for test in "${tests[@]}"; do
  name=$(basename "$test" .test.sql)
  if grep -qiE 'create extension[^;]*pgtap' "$test" && [ "$has_pgtap" != "1" ]; then
    if [ "${REQUIRE_PGTAP:-}" = "1" ]; then
      echo "FAIL $name (pgtap extension not installed, REQUIRE_PGTAP=1)"
      failed=$((failed + 1))
    else
      echo "SKIP $name (pgtap extension not installed)"
      skipped=$((skipped + 1))
    fi
    continue
  fi
  # A line that looks like one of the markers below must be one of them exactly, and each
  # kind may appear once: a marker that is off by a space, a digit or a line ending (CRLF)
  # would otherwise be skipped without a word, and the test pass without what it asks for
  # (#414 review). The word must end there (or take an s and a colon, as in a misspelled
  # `-- dry-runs:`), or the line go on to what a marker says (`pwa/db/`, `migrations
  # before`, `apply N`), as in `-- dry-runpwa/db/…`: an English comment such as
  # `-- run should …` or `-- dry runs on …` is not a marker (TEST-208, #423 review).
  # tests/unit/databaseRunShMarkers.test.js runs this match and the one below on samples.
  like=$(grep -niE '^[[:space:]]*--[[:space:]]*(run[._ ]?sh|dry[- _]?run)(s?[[:space:]]*:|[^a-z0-9]|$|.*(pwa/db/|migrations[[:space:]]*before|apply[[:space:]]*[0-9]))' "$test" || true)
  bad=$(printf '%s\n' "$like" | grep -vE '^[0-9]+:(-- run\.sh: migrations before [0-9]{3}|-- run\.sh: apply [0-9]{3} twice|-- dry-run: pwa/db/[0-9]{3}_[A-Za-z0-9_]+\.sql)$' | grep -v '^$' || true)
  for kind in '-- run\.sh: migrations before ' '-- run\.sh: apply ' '-- dry-run: '; do
    if [ "$(printf '%s\n' "$like" | grep -cE "^[0-9]+:$kind")" -gt 1 ]; then
      bad="${bad:+$bad$nl}$(printf '%s\n' "$like" | grep -E "^[0-9]+:$kind" | sed 's/$/  (more than one)/')"
    fi
  done
  if [ -n "$bad" ]; then
    echo "FAIL $name (run.sh marker)"
    printf '%s\n' "$bad" | sed 's/^/  line /'
    echo "  a marker is exactly '-- run.sh: migrations before NNN', '-- run.sh: apply NNN twice' or '-- dry-run: pwa/db/NNN_name.sql', each at most once"
    failed=$((failed + 1)); continue
  fi
  db="orbit_test_$(echo "$name" | tr -c 'a-z0-9\n' '_')_$$"
  if ! createdb "$db" 2>"$log"; then
    echo "FAIL $name (createdb)"; cat "$log"; failed=$((failed + 1)); db=""; continue
  fi
  ok=1; step="supabase-standin.sql"
  psql_q -d "$db" -f tests/database/support/supabase-standin.sql >"$log" 2>&1 || ok=0
  # A test of a database object that a later migration removes says so in a line of its
  # own, `-- run.sh: migrations before NNN`: only the migrations numbered below NNN apply.
  before=$(sed -nE 's/^-- run\.sh: migrations before ([0-9]{3})$/\1/p' "$test" | head -n 1)
  # A test that a migration can run again says so in a line of its own,
  # `-- run.sh: apply NNN twice`: that migration runs a second time right after the first.
  twice=$(sed -nE 's/^-- run\.sh: apply ([0-9]{3}) twice$/\1/p' "$test" | head -n 1)
  applied_twice=""
  if [ "$ok" = 1 ]; then
    for migration in pwa/db/0*.sql; do
      step=$(basename "$migration")
      if [ -n "$before" ] && [ "$((10#${step:0:3}))" -ge "$((10#$before))" ]; then break; fi
      psql_q -d "$db" -f "$migration" >"$log" 2>&1 || { ok=0; break; }
      if [ -n "$twice" ] && [ "$((10#${step:0:3}))" -eq "$((10#$twice))" ]; then
        step="$step (second run)"
        psql_q -d "$db" -f "$migration" >"$log" 2>&1 || { ok=0; break; }
        applied_twice=1
      fi
    done
  fi
  if [ "$ok" = 1 ] && [ -n "$twice" ] && [ -z "$applied_twice" ]; then
    ok=0; step="apply $twice twice"
    echo "no migration $twice was applied (none numbered $twice, or a 'migrations before' line cuts it off)" >"$log"
  fi
  if [ "$ok" = 1 ]; then
    step="test"
    # pgTAP reports failures as result rows instead of errors: "not ok N - ..." (psql
    # pads the row, and expanded output puts it after a label) and "# Looks like you
    # failed / planned ..." from finish().
    if ! psql_q -d "$db" -c 'set plpgsql.check_asserts = on' -f "$test" >"$log" 2>&1 \
      || grep -qE '(^|[^a-z])not ok [0-9]+|# Looks like you' "$log"; then
      ok=0
    fi
  fi
  if ! dropdb "$db" 2>/dev/null; then echo "warning: could not drop $db" >&2; fi
  db=""
  # A test that is also the production dry-run of a migration names it in a line of its
  # own, `-- dry-run: pwa/db/NNN_name.sql` (tests/database/dry-run.sh prints that dry-run).
  # The printed dry-run then also runs on a fresh database with only the migrations before
  # NNN, as production is before it is applied: it must succeed and leave the database as
  # it was (pg_dump before and after). Then NNN itself must change it (it was not there yet).
  dry_file=$(sed -nE 's/^-- dry-run: (pwa\/db\/[0-9]{3}_[A-Za-z0-9_]+\.sql)$/\1/p' "$test" | head -n 1)
  dry=$(basename "${dry_file:-x}"); dry=${dry:0:3}
  if [ "$ok" = 1 ] && [ -n "$dry_file" ]; then
    step="dry-run"
    db="orbit_test_$(echo "$name" | tr -c 'a-z0-9\n' '_')_dry_$$"
    if ! createdb "$db" 2>"$log"; then
      ok=0; step="dry-run (createdb)"; db=""
    else
      psql_q -d "$db" -f tests/database/support/supabase-standin.sql >"$log" 2>&1 || ok=0
      for migration in pwa/db/0*.sql; do
        [ "$ok" = 1 ] || break
        number=$(basename "$migration"); number=${number:0:3}
        if [ "$((10#$number))" -ge "$((10#$dry))" ]; then break; fi
        psql_q -d "$db" -f "$migration" >"$log" 2>&1 || { ok=0; step="dry-run ($(basename "$migration"))"; }
      done
      if [ "$ok" = 1 ]; then
        if ! tests/database/dry-run.sh "$test" >"$dry_sql" 2>"$log"; then
          ok=0; step="dry-run (dry-run.sh)"
        elif ! dump "$db" >"$dump_before" 2>"$log"; then
          ok=0; step="dry-run (pg_dump)"
        elif ! psql_q -d "$db" -f "$dry_sql" >"$log" 2>&1; then
          ok=0
        elif ! dump "$db" >"$dump_after" 2>"$log"; then
          ok=0; step="dry-run (pg_dump)"
        elif ! diff "$dump_before" "$dump_after" >"$log"; then
          ok=0; step="dry-run (left changes behind)"
        elif ! psql_q -d "$db" -f "$dry_file" >"$log" 2>&1; then
          ok=0; step="dry-run ($(basename "$dry_file") after it)"
        elif ! dump "$db" >"$dump_after" 2>"$log"; then
          ok=0; step="dry-run (pg_dump)"
        elif cmp -s "$dump_before" "$dump_after"; then
          ok=0; step="dry-run (the database already had $(basename "$dry_file"))"
          echo "applying $dry_file after the dry-run changed nothing: the dry-run did not run before it" >"$log"
        fi
      fi
      if ! dropdb "$db" 2>/dev/null; then echo "warning: could not drop $db" >&2; fi
      db=""
    fi
  fi
  if [ "$ok" = 1 ]; then
    echo "PASS $name"; passed=$((passed + 1))
  else
    echo "FAIL $name ($step)"
    # The failing pgTAP checks (with their diagnostics), then the end of the output.
    grep -E -A4 '(^|[^a-z])not ok [0-9]+' "$log" | head -n 40
    tail -n 20 "$log"
    failed=$((failed + 1))
  fi
done

echo "passed $passed, failed $failed, skipped $skipped"
[ "$failed" = 0 ]
