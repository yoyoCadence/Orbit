/**
 * TEST-208 (#423 review): tests/database/run.sh fails a test whose marker line
 * is off by anything (#414 review), and must not take an English comment for
 * one. Its two matches are read from run.sh itself and run with grep on sample
 * lines, the way run.sh runs them, so no PostgreSQL is needed.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const runSh = readFileSync('tests/database/run.sh', 'utf8');
const likePattern = /like=\$\(grep -niE '([^']+)' "\$test"/.exec(runSh)?.[1];
const exactPattern = /bad=\$\(printf '%s\\n' "\$like" \| grep -vE '([^']+)'/.exec(runSh)?.[1];

const dir = mkdtempSync(join(tmpdir(), 'runsh-markers-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** run.sh's verdict on one line: not a marker, a marker, or a malformed one. */
function verdict(line, ending = '\n') {
  const file = join(dir, 'sample.test.sql');
  writeFileSync(file, `begin;\n${line}${ending}rollback;\n`);
  const like = spawnSync('grep', ['-niE', likePattern, file], { encoding: 'utf8' }).stdout;
  if (!like) return 'not a marker';
  const bad = spawnSync('grep', ['-vE', exactPattern], { input: like, encoding: 'utf8' }).stdout;
  return bad.trim() ? 'malformed' : 'marker';
}

describe('run.sh marker lines', () => {
  it('reads both matches from run.sh', () => {
    expect(likePattern).toMatch(/run\[\._ \]\?sh/);
    expect(exactPattern).toMatch(/^\^\[0-9\]\+:/);
  });

  it.each([
    '-- run.sh: migrations before 020',
    '-- run.sh: apply 023 twice',
    '-- dry-run: pwa/db/023_energy_morning_state.sql',
  ])('a marker as written passes: %s', line => {
    expect(verdict(line)).toBe('marker');
  });

  it.each([
    '-- run.sh: migrations before 02',
    '-- run.sh:  migrations before 020',
    '  -- run.sh: migrations before 020',
    '-- Run.sh: apply 023 twice',
    '-- run sh: apply 023 twice',
    '-- run_sh: apply 023 twice',
    '-- runsh: apply 023 twice',
    '--run.sh: apply 023 twice',
    '-- run.sh migrations before 020',
    '-- run.sh',
    '-- run.sh: apply 023 twice.',
    '-- dry-run pwa/db/023_energy_morning_state.sql',
    '-- dry run: pwa/db/023_energy_morning_state.sql',
    '-- dry_run: pwa/db/023_energy_morning_state.sql',
    '-- dryrun: pwa/db/023_energy_morning_state.sql',
    '-- DRY-RUN: pwa/db/023_energy_morning_state.sql',
    '-- dry-run: pwa/db/23_energy_morning_state.sql',
    '-- dry-run: pwa/db/023_energy_morning_state.sql.',
    '-- dry-runs: pwa/db/023_energy_morning_state.sql',
    // two things off at once (#423 review): the word runs on into what a marker says
    '-- dry-runs pwa/db/021_xp_events.sql',
    '-- dry-runpwa/db/021_xp_events.sql',
    '-- run.shmigrations before 022',
    '-- run.shapply 023 twice',
    '-- dry-run2: pwa/db/021_xp_events.sql',
    '-- run.sh2: apply 023 twice',
    '-- dry-running: pwa/db/021_xp_events.sql',
    '-- dry-runs=pwa/db/021_xp_events.sql',
  ])('a marker off by anything fails: %s', line => {
    expect(verdict(line)).toBe('malformed');
  });

  it('a marker with a CRLF line ending fails', () => {
    expect(verdict('-- run.sh: migrations before 020', '\r\n')).toBe('malformed');
  });

  it.each([
    '-- run should not touch production',
    '-- Run shell-free: nothing here needs a shell',
    '-- RUN SHOULD stay in one transaction',
    '-- dry runs on production are printed by dry-run.sh',
    '-- dryrunning is not a word',
    '-- run shows the result',
    '-- 本檔用 run.sh 跑',
    '-- 本檔測試 pwa/db/023_energy_morning_state.sql 的 migration',
    '-- see pwa/db/011_leaderboard_pro.sql, apply 011 twice in run order',
    // as written in bug128.test.sql and bug262.test.sql
    '-- 前置：已套用 001～020（本機 run.sh：support/supabase-standin.sql → pwa/db/0*.sql）。',
  ])('a comment is not a marker (TEST-208): %s', line => {
    expect(verdict(line)).toBe('not a marker');
  });
});
