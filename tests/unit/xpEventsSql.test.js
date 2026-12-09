/**
 * xpEventsSql.test.js — BUG-207S：migration 021 與它的資料庫測試的契約。
 *
 * 資料庫的行為由 tests/database/bug207.test.sql 在 PostgreSQL 上驗證（ASSERT，
 * 單一 transaction）。這裡只鎖住不需要資料庫就能檢查、而且改錯會很危險的部分：
 * server-owned table 的權限與 policy、RPC 的輸入面、不動既有的 profiles 權限、
 * 檔內沒有 BEGIN／COMMIT、測試本身不是 pgTAP。設計：docs/bug-207-xp-events.md。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const strip = (text) => text.replace(/--.*$/gm, '').replace(/\s+/g, ' ').trim();

const sql = strip(read('pwa/db/021_xp_events.sql'));
const dbTest = read('tests/database/bug207.test.sql');
const rollback = strip(read('tests/database/bug207.rollback.sql'));

/** The body of apply_xp_events(), between its AS $$ … $$ markers. */
const rpcBody = sql.match(/FUNCTION public\.apply_xp_events\(expected_owner uuid, events jsonb\)[\s\S]*?AS \$\$([\s\S]*?)\$\$;/i)?.[1] ?? '';

describe('BUG-207S migration 021', () => {
  it('has no transaction control of its own (a dry run wraps it in begin; … rollback;)', () => {
    expect(sql).not.toMatch(/\b(BEGIN|COMMIT|ROLLBACK)\s*;/i);
    expect(sql).not.toMatch(/\bSTART TRANSACTION\b/i);
  });

  it('creates the ledger keyed by account and event, removed with the profile', () => {
    expect(sql).toMatch(
      /CREATE TABLE IF NOT EXISTS public\.xp_events \( user_id uuid NOT NULL REFERENCES public\.profiles\(user_id\) ON DELETE CASCADE,/i,
    );
    expect(sql).toMatch(/PRIMARY KEY \(user_id, event_key\)/i);
    expect(sql).toMatch(/delta integer NOT NULL CHECK \(delta BETWEEN -100000 AND 100000\)/i);
  });

  it('is a server-owned table: RLS on, no client writes, one SELECT policy on the caller’s rows', () => {
    expect(sql).toMatch(/ALTER TABLE public\.xp_events ENABLE ROW LEVEL SECURITY;/i);
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.xp_events FROM public, anon, authenticated;/i);
    const grants = [...sql.matchAll(/GRANT ([A-Z, ]+) ON TABLE public\.xp_events TO ([a-z_, ]+);/gi)];
    expect(grants.map(([, privileges, roles]) => [privileges.trim(), roles.trim()])).toEqual([['SELECT', 'authenticated']]);
    const policies = [...sql.matchAll(/CREATE POLICY (\w+) ON public\.xp_events (.*?);/gi)];
    expect(policies).toHaveLength(1);
    expect(policies[0][2]).toMatch(/^FOR SELECT TO authenticated USING \(\(select auth\.uid\(\)\) = user_id\)$/i);
    expect(sql).not.toMatch(/FOR ALL/i);
  });

  it('exposes one SECURITY DEFINER RPC, to authenticated only, that takes the caller from auth.uid() and refuses another account’s events', () => {
    expect(sql).toMatch(
      /CREATE OR REPLACE FUNCTION public\.apply_xp_events\(expected_owner uuid, events jsonb\) RETURNS TABLE \( total_xp integer, applied integer, duplicates integer, rejected integer \) LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS \$\$/i,
    );
    expect(sql).toMatch(/REVOKE ALL ON FUNCTION public\.apply_xp_events\(uuid, jsonb\) FROM public, anon, authenticated;/i);
    const executeGrants = [...sql.matchAll(/GRANT EXECUTE ON FUNCTION public\.apply_xp_events\(uuid, jsonb\) TO ([a-z_, ]+);/gi)];
    expect(executeGrants.map(([, roles]) => roles.trim())).toEqual(['authenticated']);
    expect(rpcBody).toMatch(/caller_id uuid := \(select auth\.uid\(\)\);/i);
    expect(rpcBody).toMatch(/IF caller_id IS NULL THEN RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';/i);
    // The account the client checked: another tab may have switched the
    // signed-in one since, and the events would go to that account.
    expect(rpcBody).toMatch(/IF expected_owner IS DISTINCT FROM caller_id THEN RAISE EXCEPTION '[^']+' USING ERRCODE = '42501';/i);
    expect(rpcBody.indexOf('expected_owner IS DISTINCT FROM caller_id')).toBeLessThan(rpcBody.indexOf('INSERT INTO'));
    // Every write is scoped to the caller.
    expect(rpcBody).toMatch(/VALUES \(caller_id, v_key, v_delta::integer\)/i);
    expect(rpcBody).toMatch(/UPDATE public\.profiles p SET total_xp = [\s\S]*? WHERE p\.user_id = caller_id/i);
  });

  it('counts an event once, skips (not raises on) a malformed one, and keeps total_xp in range', () => {
    expect(rpcBody).toMatch(/ON CONFLICT ON CONSTRAINT xp_events_pkey DO NOTHING;/i);
    expect(rpcBody).toMatch(/rejected_count := rejected_count \+ 1; CONTINUE;/i);
    expect(rpcBody).toMatch(/GREATEST\(0, LEAST\(2147483647, p\.total_xp::bigint \+ applied_sum\)\)::integer/i);
    expect(rpcBody).toMatch(/IF jsonb_array_length\(events\) > 200 THEN/i);
  });

  it('leaves existing objects as they are (old clients keep writing total_xp)', () => {
    expect(sql).not.toMatch(/ALTER TABLE (public\.)?profiles\b/i);
    expect(sql).not.toMatch(/(REVOKE|GRANT)[^;]*ON (TABLE )?(public\.)?profiles\b/i);
    expect(sql).not.toMatch(/(CREATE|DROP) POLICY[^;]*ON (public\.)?profiles\b/i);
    expect(sql).not.toMatch(/\bDROP (TABLE|FUNCTION|COLUMN)\b/i);
  });
});

describe('BUG-207S database test and rollback', () => {
  it('is plain-SQL ASSERT in one rolled-back transaction, not pgTAP', () => {
    const body = dbTest.replace(/--.*$/gm, '').trim();
    expect(body).toMatch(/^begin;/i);
    expect(body).toMatch(/rollback;$/i);
    expect(body).toMatch(/plpgsql\.check_asserts/);
    expect(body).not.toMatch(/pgtap|\bplan\(|\bselect ok\(/i);
  });

  it('exercises the real permission path as authenticated and anon', () => {
    expect(dbTest).toMatch(/set local role authenticated/);
    expect(dbTest).toMatch(/set local role anon/);
  });

  it('rollback removes the RPC and the ledger, and checks they are gone', () => {
    expect(rollback).toMatch(/drop function public\.apply_xp_events\(uuid, jsonb\);/i);
    expect(rollback).toMatch(/drop table public\.xp_events;/i);
    // Dropping the ledger takes ACCESS EXCLUSIVE on profiles (its foreign key).
    expect(rollback).toMatch(/begin; set local lock_timeout = '5s'; drop function/i);
    expect(rollback).toMatch(/raise exception 'rollback incomplete/i);
  });
});
