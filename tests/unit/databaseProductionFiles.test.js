/**
 * DOC-205: tests/database/production/ holds the files the owner (or an agent
 * with Supabase MCP) sends to production for each migration that waits to be
 * applied. NNN-1-dry-run.sql and NNN-2-apply.sql must be exactly what
 * tests/database/production.sh writes now, so a later change to the migration
 * or its test cannot leave a stale copy behind. NNN-3-check.sql is written by
 * hand; tests/database/production.test.sql runs all three on PostgreSQL in CI's
 * database job. This file needs no PostgreSQL.
 */

import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const DIR = 'tests/database/production';
const numbers = readdirSync(DIR)
  .map(name => /^(\d{3})-2-apply\.sql$/.exec(name)?.[1])
  .filter(Boolean)
  .sort();
const out = mkdtempSync(join(tmpdir(), 'production-files-'));
afterAll(() => rmSync(out, { recursive: true, force: true }));

describe('production apply files', () => {
  it('has files for the migrations that wait to be applied', () => {
    expect(numbers).toEqual(['020', '021', '023']);
  });

  it('has only the three files of each migration and its README', () => {
    const expected = numbers.flatMap(n => [`${n}-1-dry-run.sql`, `${n}-2-apply.sql`, `${n}-3-check.sql`]);
    expect(readdirSync(DIR).sort()).toEqual([...expected, 'README.md'].sort());
  });

  it.each(numbers)('%s: the dry-run and apply files are what production.sh writes now', n => {
    const run = spawnSync('bash', ['tests/database/production.sh', n, out], { encoding: 'utf8' });
    expect(run.stderr).toBe('');
    expect(run.status).toBe(0);
    for (const name of [`${n}-1-dry-run.sql`, `${n}-2-apply.sql`]) {
      expect(readFileSync(join(out, name), 'utf8'), name).toBe(readFileSync(join(DIR, name), 'utf8'));
    }
  });

  it.each(numbers)('%s: the apply file wraps the migration in one transaction with a lock timeout', n => {
    const apply = readFileSync(join(DIR, `${n}-2-apply.sql`), 'utf8');
    const [migration] = readdirSync('pwa/db').filter(name => name.startsWith(`${n}_`));
    expect(apply).toContain(`\nbegin;\nset local lock_timeout = '5s';\n\n${readFileSync(join('pwa/db', migration), 'utf8').trimEnd()}\n\ncommit;\n`);
    expect(apply.endsWith('\ncommit;\n')).toBe(true);
  });

  // The Supabase MCP tools turn backslash escapes in their input into the
  // characters themselves (tasks.md, Done, "2026-11-13 production 套用").
  it.each(numbers)('%s: no file has a backslash', n => {
    for (const step of ['1-dry-run', '2-apply', '3-check']) {
      expect(readFileSync(join(DIR, `${n}-${step}.sql`), 'utf8'), step).not.toContain('\\');
    }
  });

  // One statement, so that an error is the check's own and psql's ERROR
  // (production.test.sql) is about it; a stray $$ would end the body early.
  it.each(numbers)('%s: the check is one DO block that names its migration in every error', n => {
    const check = readFileSync(join(DIR, `${n}-3-check.sql`), 'utf8');
    const body = check.split('\n').filter(line => !/^\s*--/.test(line) && line.trim()).join('\n');
    expect(body.startsWith('do $$\n')).toBe(true);
    expect(body.endsWith('\nend $$;')).toBe(true);
    expect(body.match(/\$\$/g)).toHaveLength(2);
    const errors = [...check.matchAll(/raise exception '([^']*)/g)].map(m => m[1]);
    expect(errors.length).toBeGreaterThan(0);
    for (const message of errors) expect(message.startsWith(`${n}：`), message).toBe(true);
  });

  it.each(numbers)('%s: production.test.sql runs all three files', n => {
    const replay = readFileSync('tests/database/production.test.sql', 'utf8');
    for (const step of ['1-dry-run', '2-apply', '3-check']) {
      expect(replay).toContain(`\\ir production/${n}-${step}.sql`);
    }
  });

  it('production.sh refuses a migration that no test dry-runs, and writes nothing', () => {
    const run = spawnSync('bash', ['tests/database/production.sh', '019', out], { encoding: 'utf8' });
    expect(run.status).toBe(2);
    expect(existsSync(join(out, '019-1-dry-run.sql'))).toBe(false);
  });
});
