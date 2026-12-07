// @vitest-environment jsdom
/**
 * BUG-220: signing in here over a guest's or another account's cache while
 * storage is full. The pull wrote the user first and ignored a write that
 * failed: the guest's (or other account's) sessions stayed in the cache
 * under this account's user, still marked as waiting, and the next pull
 * uploaded them as this account's.
 * A small server: a sessions table that records inserts, a task list, a
 * profile and an energy row. Real storage.js; the Supabase client is faked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { session: null } })));
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, storage: { from: vi.fn() } },
}));

import { db } from '../../pwa/js/storage.js';

const PREFIX = 'yoyo_';
const OWNER = 'user-abc';
const GUEST = 'guest-local-1';
const OTHER = 'user-b';
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const ids = list => (list ?? []).map(item => item.id).sort();
const makeSession = id => ({
  id, taskId: 't1', taskName: '讀書', taskEmoji: '📚', date: '2026-04-13', startedAt: '', completedAt: '',
  durationMinutes: 30, result: 'complete', baseXP: 20, finalXP: 20, energyCost: 5, energyGain: 0,
  impactType: 'task', taskNature: 'growth', value: 'A', resistance: 1.2, isProductiveXP: true, _syncPending: true,
});
const PROFILE_DB = { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: 150, created_at: '2026-01-01' };
const ENERGY_DB = { user_id: OWNER, current_energy: 80, max_energy: 100, last_reset_date: '2026-04-13' };
const TASK_DB = {
  user_id: OWNER, id: '00000000-0000-4000-8000-000000000001', name: 'server task', category: 'focus',
  impact_type: 'task', task_nature: 'growth', value: 'A', difficulty: 1, resistance: 1, emoji: null,
  daily_xp_cap: 100, cooldown_minutes: 0, min_effective_minutes: 0, is_default: false, reason: null,
  success_criteria: null, value_confidence: 100, created_at: '2026-03-01',
};
const SESSION_DB = {
  id: 'x1', user_id: OWNER, task_id: null, task_name: 'x', date: '2026-04-13', duration_minutes: 30,
  result: 'complete', base_xp: 20, final_xp: 20, energy_cost: 5, energy_gain: 0, impact_type: 'task',
};

/** `rows`: the profile and energy rows (null: none yet, a new account). */
function makeServer(rows = { profile: PROFILE_DB, energy: ENERGY_DB }) {
  const server = { inserts: [] };
  const sessions = () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      order: () => Promise.resolve({ data: [SESSION_DB], error: null }),
      insert: row => { server.inserts.push(row); return Promise.resolve({ data: null, error: null }); },
    };
    return chain;
  };
  const table = (single, list = []) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      single: () => Promise.resolve({ data: single, error: null }),
      order: () => Promise.resolve({ data: list, error: null }),
      upsert: () => Promise.resolve({ data: null, error: null }),
    };
    return chain;
  };
  mockFrom.mockImplementation(name => {
    if (name === 'sessions') return sessions();
    if (name === 'tasks') return table(null, [TASK_DB]);
    if (name === 'profiles') return table(rows.profile);
    if (name === 'energy') return table(rows.energy);
    return table(null);
  });
  return server;
}

/** Writes of these cache keys fail (storage full) until the returned function is called. */
function storageFullFor(...keys) {
  const setItem = Storage.prototype.setItem;
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (keys.some(k => key === `${PREFIX}${k}`)) throw new globalThis.DOMException('full', 'QuotaExceededError');
    return setItem.call(this, key, value);
  });
  return () => full.mockRestore();
}

/** Another's cache on this device: their user, a task, a session marked as waiting, their energy. */
function cacheOf(ownerId) {
  lsSet('user', { id: ownerId, name: 'Someone' });
  lsSet('tasks', [{ id: `${ownerId}-task`, name: 'their task' }]);
  lsSet('sessions', [makeSession(`${ownerId}-s1`)]);
  lsSet('energy', { currentEnergy: 10, maxEnergy: 100, lastResetDate: '2026-04-13' });
}

/** Nothing of anyone in the cache: what a pull leaves when it cannot store an account's data. */
function expectNoOnesCache() {
  expect(lsGet('user')).toBeNull();
  expect(lsGet('tasks')).toBeNull();
  expect(lsGet('sessions')).toBeNull();
  expect(lsGet('energy')).toBeNull();
}

let server;
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
  lsSet(`sessionSyncCutover:v1.21:${OWNER}`, { ownerId: OWNER, completed: true });
  server = makeServer();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function nextPullSends() {
  const { backfilled } = await db.loadFromRemote(OWNER);
  await backfilled;
  return server.inserts.map(row => row.id);
}

describe.each([
  ['a guest\'s', GUEST],
  ['another account\'s', OTHER],
])('BUG-220: signing in here over %s cache, storage full', (_label, previous) => {
  it('the sessions write failing: the pull fails, no one\'s cache is left, and the next pull sends nothing of theirs', async () => {
    cacheOf(previous);
    const storageBack = storageFullFor('sessions');
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow();
    storageBack();

    expectNoOnesCache();
    expect(await nextPullSends()).not.toContain(`${previous}-s1`);
    expect(lsGet('user')?.id).toBe(OWNER);
    expect(ids(lsGet('sessions'))).toEqual(['x1']);
  });

  it('the tasks write failing: likewise', async () => {
    cacheOf(previous);
    const storageBack = storageFullFor('tasks');
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow();
    storageBack();

    expectNoOnesCache();
    expect(await nextPullSends()).not.toContain(`${previous}-s1`);
  });

  it('the energy write failing: likewise', async () => {
    cacheOf(previous);
    const storageBack = storageFullFor('energy');
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow();
    storageBack();

    expectNoOnesCache();
  });

  it('the user write failing (the rest stored): likewise, none of this account\'s data left without its user', async () => {
    cacheOf(previous);
    const storageBack = storageFullFor('user');
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow();
    storageBack();

    expectNoOnesCache();
  });

  it('every write stored: this account\'s data, as before', async () => {
    cacheOf(previous);
    const { backfilled } = await db.loadFromRemote(OWNER);
    await backfilled;

    expect(lsGet('user')?.id).toBe(OWNER);
    expect(ids(lsGet('tasks'))).toEqual([TASK_DB.id]);
    expect(ids(lsGet('sessions'))).toEqual(['x1']);
    expect(lsGet('energy')?.currentEnergy).toBe(80);
    expect(server.inserts).toEqual([]);
  });

  // As before BUG-220: theirs is not left in place of a row this account
  // does not have yet.
  it('no profile row yet (a new account): their user is not left', async () => {
    cacheOf(previous);
    server = makeServer({ profile: null, energy: ENERGY_DB });
    await db.loadFromRemote(OWNER);

    expect(lsGet('user')).toBeNull();
    expect(ids(lsGet('sessions'))).toEqual(['x1']);
  });

  it('no energy row yet: their energy is not left', async () => {
    cacheOf(previous);
    server = makeServer({ profile: PROFILE_DB, energy: null });
    await db.loadFromRemote(OWNER);

    expect(lsGet('user')?.id).toBe(OWNER);
    expect(lsGet('energy')).toBeNull();
  });
});

describe('BUG-220: the cache already this account\'s, storage full', () => {
  it('the sessions write failing: the pull goes on as before, the cache keeps this account\'s sessions', async () => {
    lsSet('user', { id: OWNER, name: 'Alice' });
    lsSet('sessions', [{ ...makeSession('x1'), _syncPending: undefined }]);
    const storageBack = storageFullFor('sessions');
    const { backfilled } = await db.loadFromRemote(OWNER);
    await backfilled;
    storageBack();

    expect(lsGet('user')?.id).toBe(OWNER);
    expect(ids(lsGet('sessions'))).toEqual(['x1']);
    expect(ids(lsGet('tasks'))).toEqual([TASK_DB.id]);
  });
});
