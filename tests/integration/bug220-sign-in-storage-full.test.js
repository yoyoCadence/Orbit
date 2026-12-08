// @vitest-environment jsdom
/**
 * BUG-220: signing in here over a guest's or another account's cache while
 * storage is full. The pull wrote the user first and ignored a write that
 * failed: the guest's (or other account's) sessions stayed in the cache
 * under this account's user, still marked as waiting, and the next pull
 * uploaded them as this account's.
 * A small server: a sessions table that records inserts, a task list, a
 * profile and an energy row. Real storage.js; the Supabase client is faked.
 *
 * BUG-224 (#355 review): the pull that fails sends this account's sessions
 * waiting to upload first, and fails with a named error (the app's toast
 * then speaks of storage, not of the connection).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { session: null } })));
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, storage: { from: vi.fn() } },
}));

import { db, AccountCacheNotStoredError } from '../../pwa/js/storage.js';

const PREFIX = 'yoyo_';
const OWNER = 'user-abc';
const GUEST = 'guest-local-1';
const OTHER = 'user-b';
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const ids = list => (list ?? []).map(item => item.id).sort();
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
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

/**
 * `profile`, `energy`: the rows (null: none yet, a new account). `sessionRows`:
 * the sessions table; an insert that goes through is added to it.
 * `onSessionsQuery`: runs as the sessions query is answered (another tab,
 * meanwhile).
 */
function makeServer({ profile = PROFILE_DB, energy = ENERGY_DB, sessionRows = [SESSION_DB], onSessionsQuery } = {}) {
  const server = { inserts: [], insertMode: 'ok', rows: new Map(sessionRows.map(row => [row.id, row])) };
  const sessions = () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      order: () => {
        onSessionsQuery?.();
        return Promise.resolve({ data: [...server.rows.values()], error: null });
      },
      insert: row => {
        server.inserts.push(row);
        if (server.insertMode === 'fail') return Promise.resolve({ data: null, error: new Error('offline') });
        server.rows.set(row.id, row);
        return Promise.resolve({ data: null, error: null });
      },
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
    if (name === 'profiles') return table(profile);
    if (name === 'energy') return table(energy);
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
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow(AccountCacheNotStoredError);
    storageBack();

    expectNoOnesCache();
    expect(await nextPullSends()).not.toContain(`${previous}-s1`);
    expect(lsGet('user')?.id).toBe(OWNER);
    expect(ids(lsGet('sessions'))).toEqual(['x1']);
  });

  it('the tasks write failing: likewise', async () => {
    cacheOf(previous);
    const storageBack = storageFullFor('tasks');
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow(AccountCacheNotStoredError);
    storageBack();

    expectNoOnesCache();
    // What fails on main is above (the pull went on, and theirs stayed
    // under this account's user); this is the retry, storage back.
    expect(await nextPullSends()).toEqual([]);
    expect(lsGet('user')?.id).toBe(OWNER);
    expect(ids(lsGet('tasks'))).toEqual([TASK_DB.id]);
  });

  it('the energy write failing: likewise', async () => {
    cacheOf(previous);
    const storageBack = storageFullFor('energy');
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow(AccountCacheNotStoredError);
    storageBack();

    expectNoOnesCache();
  });

  it('the user write failing (the rest stored): likewise, none of this account\'s data left without its user', async () => {
    cacheOf(previous);
    const storageBack = storageFullFor('user');
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow(AccountCacheNotStoredError);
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
    server = makeServer({ profile: null });
    await db.loadFromRemote(OWNER);

    expect(lsGet('user')).toBeNull();
    expect(ids(lsGet('sessions'))).toEqual(['x1']);
  });

  it('no energy row yet: their energy is not left', async () => {
    cacheOf(previous);
    server = makeServer({ energy: null });
    await db.loadFromRemote(OWNER);

    expect(lsGet('user')?.id).toBe(OWNER);
    expect(lsGet('energy')).toBeNull();
  });
});

describe('BUG-220: the cache already this account\'s, storage full', () => {
  // A session the server no longer has (undone on another device): stored,
  // the pull would drop it; the write failing, the cache keeps it as it was.
  it('the sessions write failing: the pull goes on as before, the cache keeps this account\'s sessions', async () => {
    lsSet('user', { id: OWNER, name: 'Alice' });
    lsSet('sessions', [{ ...makeSession('gone-there'), _syncPending: undefined }]);
    const storageBack = storageFullFor('sessions');
    const { backfilled } = await db.loadFromRemote(OWNER);
    await backfilled;
    storageBack();

    expect(lsGet('user')?.id).toBe(OWNER);
    expect(ids(lsGet('sessions'))).toEqual(['gone-there']);
    expect(ids(lsGet('tasks'))).toEqual([TASK_DB.id]);
    expect(server.inserts).toEqual([]);
  });
});

describe('BUG-224: this account\'s sessions waiting to upload, the pull failing (storage full)', () => {
  it('in its pending list: sent before the pull fails', async () => {
    cacheOf(GUEST);
    lsSet(`sessionSyncPending:${OWNER}`, { ownerId: OWNER, value: [makeSession('own-p1')] });
    const storageBack = storageFullFor('sessions');
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow(AccountCacheNotStoredError);
    await flush();
    storageBack();

    expect(server.inserts.map(row => [row.id, row.user_id])).toEqual([['own-p1', OWNER]]);
    expect(lsGet(`sessionSyncPending:${OWNER}`)?.value ?? []).toEqual([]);
    expectNoOnesCache();
    // Not sent again; the next pull stores it as the server has it.
    expect(await nextPullSends()).toEqual(['own-p1']);
    expect(ids(lsGet('sessions'))).toEqual(['own-p1', 'x1']);
  });

  it('its upload failing too: it stays in the pending list, and the next pull sends it', async () => {
    cacheOf(GUEST);
    lsSet(`sessionSyncPending:${OWNER}`, { ownerId: OWNER, value: [makeSession('own-p1')] });
    server.insertMode = 'fail';
    const storageBack = storageFullFor('sessions');
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow(AccountCacheNotStoredError);
    await flush();
    storageBack();

    expect(ids(lsGet(`sessionSyncPending:${OWNER}`)?.value)).toEqual(['own-p1']);
    expectNoOnesCache();
    server.insertMode = 'ok';
    expect(await nextPullSends()).toEqual(['own-p1', 'own-p1']);
    expect(server.rows.has('own-p1')).toBe(true);
    expect(ids(lsGet('sessions'))).toEqual(['own-p1', 'x1']);
  });

  // #355 review: the pull started over this account's cache; meanwhile a
  // stale tab wrote its own user back. The session only the cache marked as
  // waiting (its pending list could not be written, BUG-212) is in neither
  // once the cache is removed: it was lost.
  it('only in the cache as the pull started, another tab writing its user meanwhile: sent before the pull fails', async () => {
    lsSet('user', { id: OWNER, name: 'Alice' });
    lsSet('sessions', [makeSession('own-cacheonly')]);
    server = makeServer({ onSessionsQuery: () => lsSet('user', { id: GUEST, name: 'Guest' }) });
    const storageBack = storageFullFor('sessions', `sessionSyncPending:${OWNER}`);
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow(AccountCacheNotStoredError);
    await flush();
    storageBack();

    expect(server.inserts.map(row => [row.id, row.user_id])).toEqual([['own-cacheonly', OWNER]]);
    expectNoOnesCache();
  });
});

describe('BUG-224: the other account\'s data, a sign-in here failing (storage full)', () => {
  it('its pending list is left as it is, and its next sign-in sends it as its own', async () => {
    cacheOf(OTHER);
    lsSet(`sessionSyncPending:${OTHER}`, { ownerId: OTHER, value: [makeSession('b-p1')] });
    lsSet(`sessionSyncCutover:v1.21:${OTHER}`, { ownerId: OTHER, completed: true });
    const storageBack = storageFullFor('sessions');
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow(AccountCacheNotStoredError);
    await flush();
    storageBack();

    expect(server.inserts).toEqual([]);
    expect(ids(lsGet(`sessionSyncPending:${OTHER}`)?.value)).toEqual(['b-p1']);

    mockGetSession.mockResolvedValue({ data: { session: { user: { id: OTHER } } } });
    server = makeServer({ profile: { ...PROFILE_DB, user_id: OTHER }, sessionRows: [] });
    const { backfilled } = await db.loadFromRemote(OTHER);
    await backfilled;
    expect(server.inserts.map(row => [row.id, row.user_id])).toEqual([['b-p1', OTHER]]);
  });
});

describe('BUG-224: no one\'s user in the cache, storage full', () => {
  it('a first sign-in on this device, the sessions write failing: the pull fails and leaves nothing; the next one stores it', async () => {
    const storageBack = storageFullFor('sessions');
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow(AccountCacheNotStoredError);
    storageBack();

    expectNoOnesCache();
    expect(await nextPullSends()).toEqual([]);
    expect(lsGet('user')?.id).toBe(OWNER);
    expect(ids(lsGet('sessions'))).toEqual(['x1']);
  });

  it('stray tasks and sessions with no user: replaced, not taken as this account\'s', async () => {
    lsSet('tasks', [{ id: 'stray-t', name: 'stray' }]);
    lsSet('sessions', [makeSession('stray-s')]);

    expect(await nextPullSends()).toEqual([]);
    expect(ids(lsGet('tasks'))).toEqual([TASK_DB.id]);
    expect(ids(lsGet('sessions'))).toEqual(['x1']);
  });

  // As in #355: the cutover is done by a pull that stores this account's data.
  it('its v1.21 cutover not done here yet: a pull that fails leaves it to the next one', async () => {
    localStorage.removeItem(`${PREFIX}sessionSyncCutover:v1.21:${OWNER}`);
    cacheOf(GUEST);
    const storageBack = storageFullFor('sessions');
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow(AccountCacheNotStoredError);
    storageBack();
    expect(lsGet(`sessionSyncCutover:v1.21:${OWNER}`)).toBeNull();

    await nextPullSends();
    expect(lsGet(`sessionSyncCutover:v1.21:${OWNER}`)).toMatchObject({ ownerId: OWNER, completed: true });
  });

  it('no profile row yet and the tasks write failing: the pull fails and leaves nothing', async () => {
    cacheOf(GUEST);
    server = makeServer({ profile: null });
    const storageBack = storageFullFor('tasks');
    await expect(db.loadFromRemote(OWNER)).rejects.toThrow(AccountCacheNotStoredError);
    storageBack();

    expectNoOnesCache();
  });
});
