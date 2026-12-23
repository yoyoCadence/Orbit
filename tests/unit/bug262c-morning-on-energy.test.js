/**
 * @vitest-environment jsdom
 */
/**
 * bug262c-morning-on-energy.test.js — BUG-262C：早晨的回答和它回答的那一天
 * （`morningState`、`morningStateOn`）跟著精力那一列寫入（023 的欄位）。
 *
 * - 讀取：`morningStateOf` 在那一列的回答回答的是那一列的重置時用它，否則照舊用
 *   個人資料的（舊的列、舊版 client 重置過的列、023 還沒套用）。
 * - 上傳：兩欄一起送，或都不送；不送 NULL（會清掉另一台今天的回答）。
 * - 023 還沒套用（PGRST204，訊息含 'morning_state）：不帶這兩欄重送一次，這次開啟
 *   之後不再帶，照 BUG-128 的做法。
 *
 * 早晨視窗在 dayCycle.test.js，扣精力在 sessionFlowRules.test.js，兩台裝置在
 * tests/e2e/bug262c-morning-on-energy.test.js。設計見
 * docs/bug-262-morning-answer-with-reset.md §4。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  morningAnswerOf,
  morningStateOf,
  settleEnergyFromSessions,
} from '../../pwa/js/energyFromSessions.js';

const TODAY = '2026-12-23';
const YESTERDAY = '2026-12-22';

describe('morningAnswerOf: the answer the energy row may carry', () => {
  const on = (morningState, morningStateOn, lastResetDate = TODAY) => ({ lastResetDate, morningState, morningStateOn });

  it('both values, when they answer the energy\'s own reset and the server takes them', () => {
    expect(morningAnswerOf(on('tired', TODAY))).toEqual({ morningState: 'tired', morningStateOn: TODAY });
    for (const state of ['good', 'normal', 'tired']) {
      expect(morningAnswerOf(on(state, TODAY))?.morningState).toBe(state);
    }
    // An earlier day's reset with its own answer (the row an older device writes back, BUG-258).
    expect(morningAnswerOf(on('good', YESTERDAY, YESTERDAY))).toEqual({ morningState: 'good', morningStateOn: YESTERDAY });
  });

  it('none when it answers another day than the energy\'s reset (#425 review: not sent over today\'s answer)', () => {
    // An older client reset today and left yesterday's answer on the row.
    expect(morningAnswerOf(on('tired', YESTERDAY))).toBeNull();
    expect(morningAnswerOf(on('tired', TODAY, YESTERDAY))).toBeNull();
    expect(morningAnswerOf(on('tired', TODAY, ''))).toBeNull();
    expect(morningAnswerOf({ morningState: 'tired', morningStateOn: TODAY })).toBeNull();
  });

  it('none when either is missing (an energy stored before this version, or pulled from a server without 023)', () => {
    expect(morningAnswerOf({ lastResetDate: TODAY, morningState: 'tired' })).toBeNull();
    expect(morningAnswerOf({ lastResetDate: TODAY, morningStateOn: TODAY })).toBeNull();
    expect(morningAnswerOf(on(null, null))).toBeNull();
    expect(morningAnswerOf({ lastResetDate: TODAY })).toBeNull();
    expect(morningAnswerOf(null)).toBeNull();
    expect(morningAnswerOf(undefined)).toBeNull();
  });

  it('none for a state 023\'s CHECK refuses: the whole row would be refused', () => {
    for (const state of ['great', '', 'Tired', 'toString', '__proto__', 42]) {
      expect(morningAnswerOf(on(state, TODAY))).toBeNull();
    }
  });

  it('none for a day that is not one (`date` refuses it, and the whole row with it)', () => {
    for (const day of ['2026-02-30', '2026-13-01', '2026-12-32', '2026-12-3', '20261223', '2026-12-23T00:00', '', 20261223]) {
      expect(morningAnswerOf(on('good', day, day))).toBeNull();
    }
    expect(morningAnswerOf(on('good', '2028-02-29', '2028-02-29'))).not.toBeNull();
  });
});

describe('morningStateOf: the base for this energy', () => {
  const user = { morningState: 'normal' };

  it('the row\'s answer when it answers the row\'s reset', () => {
    expect(morningStateOf({ lastResetDate: TODAY, morningState: 'tired', morningStateOn: TODAY }, user)).toBe('tired');
  });

  it('the profile\'s when the row\'s answer is of another day (an older client reset it)', () => {
    expect(morningStateOf({ lastResetDate: TODAY, morningState: 'tired', morningStateOn: YESTERDAY }, user)).toBe('normal');
    // Not a later one either: the reset written back is yesterday's (BUG-258).
    expect(morningStateOf({ lastResetDate: YESTERDAY, morningState: 'tired', morningStateOn: TODAY }, user)).toBe('normal');
  });

  it('the profile\'s when the row has no answer, or one the server would not take', () => {
    expect(morningStateOf({ lastResetDate: TODAY }, user)).toBe('normal');
    expect(morningStateOf({ lastResetDate: TODAY, morningState: null, morningStateOn: null }, user)).toBe('normal');
    expect(morningStateOf({ lastResetDate: TODAY, morningState: 'great', morningStateOn: TODAY }, user)).toBe('normal');
    expect(morningStateOf({ lastResetDate: '', morningState: 'tired', morningStateOn: '' }, user)).toBe('normal');
  });

  it('as before without a user, or with no energy', () => {
    expect(morningStateOf({ lastResetDate: TODAY }, null)).toBeUndefined();
    expect(morningStateOf(null, user)).toBe('normal');
    expect(morningStateOf({ lastResetDate: TODAY, morningState: 'good', morningStateOn: TODAY }, null)).toBe('good');
  });
});

describe('settleEnergyFromSessions takes the row\'s answer', () => {
  it('another device\'s answer for today, pulled with its reset, is the base here', () => {
    const central = {
      user: { id: 'u1', morningState: 'good', newDayHour: 0 },
      energy: { currentEnergy: 100, maxEnergy: 100, lastResetDate: TODAY, morningState: 'tired', morningStateOn: TODAY },
      sessions: [{ id: 's1', date: TODAY, completedAt: `${TODAY}T08:00:00.000Z`, energyCost: 5 }],
    };
    const storageApi = { saveEnergy: vi.fn() };
    expect(settleEnergyFromSessions(central, storageApi, { today: TODAY })).toBe(true);
    expect(central.energy.currentEnergy).toBe(70);
    // The answer stays on it, so the upload keeps it.
    expect(central.energy).toMatchObject({ morningState: 'tired', morningStateOn: TODAY });
    expect(storageApi.saveEnergy).toHaveBeenCalledWith(central.energy, 'u1');
  });
});

// ─── Upload ───────────────────────────────────────────────────────────────────

const calls = vi.hoisted(() => ({ upserts: [], errors: [] }));

vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: {
    from: table => ({
      upsert: (payload, opts) => {
        calls.upserts.push({ table, payload, opts });
        return Promise.resolve({ error: calls.errors.shift() ?? null });
      },
    }),
    auth: { getSession: () => Promise.resolve({ data: { session: { user: { id: 'uid-1' } } } }) },
  },
}));

const MISSING = { code: 'PGRST204', message: "Could not find the 'morning_state' column of 'energy' in the schema cache" };
const MISSING_ON = { code: 'PGRST204', message: "Could not find the 'morning_state_on' column of 'energy' in the schema cache" };
const ENERGY = { currentEnergy: 60, maxEnergy: 100, lastResetDate: TODAY, morningState: 'tired', morningStateOn: TODAY };

describe('upsertEnergy: the answer goes with the row', () => {
  let db;
  beforeEach(async () => {
    vi.resetModules();
    calls.upserts = [];
    calls.errors = [];
    localStorage.clear();
    ({ db } = await import('../../pwa/js/storage.js'));
  });
  afterEach(() => { calls.errors = []; });

  const answers = () => calls.upserts.map(({ payload }) => (
    'morning_state' in payload || 'morning_state_on' in payload
      ? `${payload.morning_state}@${payload.morning_state_on}`
      : '(none)'));

  it('with both: one write, one object (no `columns=`), carrying them', async () => {
    await expect(db.upsertEnergy(ENERGY, 'uid-1')).resolves.toBe(true);
    expect(calls.upserts).toHaveLength(1);
    expect(Array.isArray(calls.upserts[0].payload)).toBe(false);
    expect(calls.upserts[0]).toEqual({
      table: 'energy',
      payload: {
        user_id: 'uid-1', current_energy: 60, max_energy: 100, last_reset_date: TODAY,
        morning_state: 'tired', morning_state_on: TODAY,
      },
      opts: { onConflict: 'user_id' },
    });
  });

  it('without an answer it can send: neither column, never NULL (the server keeps another device\'s)', async () => {
    const without = [
      { currentEnergy: 60, maxEnergy: 100, lastResetDate: TODAY },
      { ...ENERGY, morningState: null, morningStateOn: null },
      { ...ENERGY, morningStateOn: undefined },
      { ...ENERGY, morningState: 'great' },
      { ...ENERGY, morningStateOn: '2026-02-30' },
      // #425 review: an earlier day's answer, pulled from a row an older client reset today.
      { ...ENERGY, morningStateOn: YESTERDAY },
    ];
    for (const energy of without) await db.upsertEnergy(energy, 'uid-1');
    expect(answers()).toEqual(without.map(() => '(none)'));
    expect(calls.upserts[0].payload).toEqual({ user_id: 'uid-1', current_energy: 60, max_energy: 100, last_reset_date: TODAY });
  });

  it('before 023 (PGRST204 naming morning_state): sent again without them, and later writes leave them out from the start', async () => {
    calls.errors = [MISSING];
    await expect(db.upsertEnergy(ENERGY, 'uid-1')).resolves.toBe(true);
    expect(answers()).toEqual([`tired@${TODAY}`, '(none)']);
    expect(calls.upserts[1].payload).toEqual({ user_id: 'uid-1', current_energy: 60, max_energy: 100, last_reset_date: TODAY });
    expect(calls.upserts[1].opts).toEqual({ onConflict: 'user_id' });

    await db.upsertEnergy(ENERGY, 'uid-1');
    expect(answers()).toEqual([`tired@${TODAY}`, '(none)', '(none)']);
  });

  it('the server may name either column first', async () => {
    calls.errors = [MISSING_ON];
    await expect(db.upsertEnergy(ENERGY, 'uid-1')).resolves.toBe(true);
    expect(answers()).toEqual([`tired@${TODAY}`, '(none)']);
  });

  it('opened again (a new load of the app): tries them again', async () => {
    calls.errors = [MISSING];
    await db.upsertEnergy(ENERGY, 'uid-1');
    vi.resetModules();
    ({ db } = await import('../../pwa/js/storage.js'));
    calls.upserts = [];
    await db.upsertEnergy(ENERGY, 'uid-1');
    expect(answers()).toEqual([`tired@${TODAY}`]);
  });

  it('two writes in flight, both refused for it: both are sent again (whether to send is decided when sent)', async () => {
    calls.errors = [MISSING, MISSING];
    const [a, b] = await Promise.all([db.upsertEnergy(ENERGY, 'uid-1'), db.upsertEnergy(ENERGY, 'uid-1')]);
    expect([a, b]).toEqual([true, true]);
    expect(answers()).toEqual([`tired@${TODAY}`, `tired@${TODAY}`, '(none)', '(none)']);
  });

  it('another missing column, or another error: no retry, the error stands', async () => {
    calls.errors = [{ code: 'PGRST204', message: "Could not find the 'max_energy' column of 'energy' in the schema cache" }];
    await expect(db.upsertEnergy(ENERGY, 'uid-1')).rejects.toMatchObject({ code: 'PGRST204' });
    expect(calls.upserts).toHaveLength(1);

    calls.upserts = [];
    calls.errors = [{ code: '23514', message: 'new row for relation "energy" violates check constraint "energy_morning_state_check"' }];
    await expect(db.upsertEnergy(ENERGY, 'uid-1')).rejects.toMatchObject({ code: '23514' });
    expect(calls.upserts).toHaveLength(1);

    // Neither taught it the column is missing: the next write still names it.
    calls.upserts = [];
    await db.upsertEnergy(ENERGY, 'uid-1');
    expect(answers()).toEqual([`tired@${TODAY}`]);
  });

  it('the retry failing too: its error stands', async () => {
    calls.errors = [MISSING, { code: '42501', message: 'permission denied' }];
    await expect(db.upsertEnergy(ENERGY, 'uid-1')).rejects.toMatchObject({ code: '42501' });
    expect(calls.upserts).toHaveLength(2);
  });

  it('a write without the answer refused as PGRST204 morning_state is not sent again (it named neither)', async () => {
    calls.errors = [MISSING];
    await expect(db.upsertEnergy({ currentEnergy: 60, maxEnergy: 100, lastResetDate: TODAY }, 'uid-1'))
      .rejects.toMatchObject({ code: 'PGRST204' });
    expect(calls.upserts).toHaveLength(1);
  });
});
