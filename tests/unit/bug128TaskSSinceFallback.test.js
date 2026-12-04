/**
 * @vitest-environment jsdom
 */
/**
 * bug128TaskSSinceFallback.test.js — BUG-128：`tasks.s_since`（020）還沒套用到
 * production 時，任務的寫入照樣成功。
 *
 * client 先上線、020 之後才由擁有者套用：這段期間 PostgREST 拒絕帶 `s_since` 的寫入
 * （PGRST204）。upsertTasks 改為不帶它重送一次，這次開啟之後不再帶。每個測試重新
 * 載入 storage.js（記住「沒有這個欄位」的是模組層級的狀態）。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ upserts: [], errors: [] }));

vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: {
    from: () => ({
      upsert: (payload, opts) => {
        calls.upserts.push({ payload, opts });
        return Promise.resolve({ error: calls.errors.shift() ?? null });
      },
    }),
    auth: { getSession: () => Promise.resolve({ data: { session: { user: { id: 'uid-1' } } } }) },
  },
}));

const MISSING_S_SINCE = { code: 'PGRST204', message: "Could not find the 's_since' column of 'tasks' in the schema cache" };
const TASK = {
  id: '00000000-0000-4000-8000-0000000128f1', name: 'x', category: 'focus', impactType: 'task',
  taskNature: 'growth', value: 'S', difficulty: 1, resistance: 1, sSince: '2026-12-04',
};

let db;
beforeEach(async () => {
  vi.resetModules();
  calls.upserts = [];
  calls.errors = [];
  localStorage.clear();
  ({ db } = await import('../../pwa/js/storage.js'));
});
afterEach(() => { calls.errors = []; });

const sent = () => calls.upserts.map(call => call.payload.map(row => ('s_since' in row ? row.s_since : '(none)')));

describe('BUG-128 tasks.s_since before 020 is applied', () => {
  it('with the column: one write, with the day', async () => {
    await expect(db.upsertTasks([TASK])).resolves.toBe(true);
    expect(sent()).toEqual([['2026-12-04']]);
  });

  it('without it (PGRST204 naming s_since): sent again without it, and later writes leave it out from the start', async () => {
    calls.errors = [MISSING_S_SINCE];
    await expect(db.upsertTasks([TASK])).resolves.toBe(true);
    expect(sent()).toEqual([['2026-12-04'], ['(none)']]);
    expect(calls.upserts[1].opts).toEqual({ onConflict: 'id' });
    expect(calls.upserts[1].payload[0]).toMatchObject({ id: TASK.id, value: 'S', user_id: 'uid-1' });

    await db.upsertTasks([TASK]);
    expect(sent()).toEqual([['2026-12-04'], ['(none)'], ['(none)']]);
  });

  it('opened again (a new load of the app): tries the column again', async () => {
    calls.errors = [MISSING_S_SINCE];
    await db.upsertTasks([TASK]);
    vi.resetModules();
    ({ db } = await import('../../pwa/js/storage.js'));
    calls.upserts = [];
    await db.upsertTasks([TASK]);
    expect(sent()).toEqual([['2026-12-04']]);
  });

  it('another missing column, or another error: no retry, the error stands', async () => {
    calls.errors = [{ code: 'PGRST204', message: "Could not find the 'reason' column of 'tasks' in the schema cache" }];
    await expect(db.upsertTasks([TASK])).rejects.toMatchObject({ code: 'PGRST204' });
    expect(calls.upserts).toHaveLength(1);

    calls.upserts = [];
    calls.errors = [{ code: '42501', message: "new row violates row-level security policy for table \"tasks\" ('s_since')" }];
    await expect(db.upsertTasks([TASK])).rejects.toMatchObject({ code: '42501' });
    expect(calls.upserts).toHaveLength(1);
  });

  it('two writes in flight, both refused for the column: both sent again without it (#332 review)', async () => {
    calls.errors = [MISSING_S_SINCE, MISSING_S_SINCE];
    const results = await Promise.all([db.upsertTasks([TASK]), db.upsertTasks([{ ...TASK, name: 'y' }])]);
    expect(results).toEqual([true, true]);
    expect(sent()).toEqual([['2026-12-04'], ['2026-12-04'], ['(none)'], ['(none)']]);
  });

  it('the retry fails too: that error stands', async () => {
    calls.errors = [MISSING_S_SINCE, { code: '42501', message: 'rls' }];
    await expect(db.upsertTasks([TASK])).rejects.toMatchObject({ code: '42501' });
    expect(calls.upserts).toHaveLength(2);
  });
});
