// @vitest-environment jsdom
/**
 * BUG-221: the sync status (`getPendingSyncSummary()`) counted only the
 * pending list. A session only the cache marks as waiting (the list could not
 * be written: storage full, BUG-212) was not counted: the app said synced
 * (`_reportSyncResult`) while the server did not have it, until the next pull
 * sent it.
 * A small sessions table; real storage.js, the Supabase client faked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { session: null } })));
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, storage: { from: vi.fn() } },
}));

import { storage, db, getPendingSyncSummary } from '../../pwa/js/storage.js';
import { recordSessionDeletion, recordSessionDeletionRemoteConfirmed } from '../../pwa/js/platform/sessionDeletionLog.js';

const PREFIX = 'yoyo_';
const OWNER = 'user-abc';
const PENDING = `sessionSyncPending:${OWNER}`;
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const makeSession = overrides => ({
  id: 's1', taskId: 't1', taskName: '讀書', taskEmoji: '📚', date: '2026-04-13', startedAt: '', completedAt: '',
  durationMinutes: 30, result: 'complete', baseXP: 20, finalXP: 20, energyCost: 5, energyGain: 0,
  impactType: 'task', taskNature: 'growth', value: 'A', resistance: 1.2, isProductiveXP: true, ...overrides,
});
const marked = id => ({ ...makeSession({ id }), _syncPending: true });
const PROFILE_DB = { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: 150, created_at: '2026-01-01' };
const ENERGY_DB = { current_energy: 80, max_energy: 100, last_reset_date: '2026-04-13' };

function makeServer() {
  const server = { rows: new Map(), insertMode: 'ok', inserts: [], waiting: [], onQuery: null };
  // insertMode 'hold': the insert answers when the test calls answer(i, ok).
  server.answer = (i, ok) => {
    const { row, resolve } = server.waiting[i];
    if (ok) server.rows.set(row.id, row);
    resolve(ok ? { data: null, error: null } : { data: null, error: new Error('offline') });
  };
  const sessions = () => {
    const chain = {
      select: () => chain,
      in: () => chain,
      eq: () => chain,
      order: () => {
        const run = server.onQuery;
        server.onQuery = null;
        run?.();
        return Promise.resolve({ data: [...server.rows.values()], error: null });
      },
      insert: row => {
        server.inserts.push(row.id);
        if (server.insertMode === 'hold') return new Promise(resolve => server.waiting.push({ row, resolve }));
        if (server.insertMode === 'fail') return Promise.resolve({ data: null, error: new Error('offline') });
        server.rows.set(row.id, row);
        return Promise.resolve({ data: null, error: null });
      },
    };
    return chain;
  };
  const table = data => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      single: () => Promise.resolve({ data, error: null }),
      order: () => Promise.resolve({ data: [], error: null }),
      upsert: () => Promise.resolve({ data: null, error: null }),
    };
    return chain;
  };
  mockFrom.mockImplementation(name => {
    if (name === 'sessions') return sessions();
    if (name === 'profiles') return table(PROFILE_DB);
    if (name === 'energy') return table(ENERGY_DB);
    return table(null);
  });
  return server;
}

/** The pending list cannot be written (storage full) while `run` runs. */
async function pendingListFull(run) {
  const setItem = Storage.prototype.setItem;
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (key === `${PREFIX}${PENDING}`) throw new globalThis.DOMException('full', 'QuotaExceededError');
    return setItem.call(this, key, value);
  });
  try {
    return await run();
  } finally {
    full.mockRestore();
  }
}

let server;
beforeEach(() => {
  localStorage.clear();
  storage.getSessions({ forPage: true });
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
  lsSet('user', { id: OWNER });
  lsSet(`sessionSyncCutover:v1.21:${OWNER}`, { ownerId: OWNER, completed: true });
  server = makeServer();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('BUG-221: the sync status, a session only the cache marks as waiting', () => {
  it('completed while the pending list could not be written, its upload failing: counted as waiting', async () => {
    lsSet('sessions', []);
    const memory = storage.getSessions({ forPage: true });
    server.insertMode = 'fail';
    await pendingListFull(async () => {
      storage.saveSessions([makeSession({ id: 'new' }), ...memory], OWNER);
      await flush();
    });
    expect(lsGet(PENDING)).toBeNull();

    expect(getPendingSyncSummary(OWNER)).toMatchObject({ sessions: 1, total: 1 });
  });

  it('then the next pull sends it: no longer counted', async () => {
    lsSet('sessions', []);
    const memory = storage.getSessions({ forPage: true });
    server.insertMode = 'fail';
    await pendingListFull(async () => {
      storage.saveSessions([makeSession({ id: 'new' }), ...memory], OWNER);
      await flush();
    });

    server.insertMode = 'ok';
    await (await db.loadFromRemote(OWNER)).backfilled;

    expect([...server.rows.keys()]).toEqual(['new']);
    expect(getPendingSyncSummary(OWNER)).toMatchObject({ sessions: 0, total: 0 });
  });

  it('in the pending list too: counted once', () => {
    lsSet('sessions', [marked('s1'), makeSession({ id: 's2' })]);
    lsSet(PENDING, { ownerId: OWNER, value: [makeSession({ id: 's1' })] });

    expect(getPendingSyncSummary(OWNER)).toMatchObject({ sessions: 1, total: 1 });
  });

  it('each one marked counts, and none not marked', () => {
    lsSet('sessions', [marked('s1'), makeSession({ id: 's2' }), marked('s3')]);

    expect(getPendingSyncSummary(OWNER)).toMatchObject({ sessions: 2, total: 2 });
  });

  it('the cache another account\'s: its marked sessions are not this account\'s', () => {
    lsSet('user', { id: 'user-b' });
    lsSet('sessions', [marked('theirs')]);

    expect(getPendingSyncSummary(OWNER)).toMatchObject({ sessions: 0, total: 0 });
  });

  it('a guest\'s cache: likewise', () => {
    lsSet('user', { id: 'guest-local-1' });
    lsSet('sessions', [marked('theirs')]);

    expect(getPendingSyncSummary(OWNER)).toMatchObject({ sessions: 0, total: 0 });
  });

  // As the pull: it sends the delete, not the session (filterDeletedSessions).
  it('undone here (in the deletion log), the cache still marking it: counted as a deletion only', () => {
    lsSet('sessions', [marked('s1')]);
    recordSessionDeletion(OWNER, 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });

    expect(getPendingSyncSummary(OWNER)).toMatchObject({ sessions: 0, deletions: 1, total: 1 });
  });

  it('undone here, still in the pending list: likewise', () => {
    lsSet('sessions', []);
    lsSet(PENDING, { ownerId: OWNER, value: [makeSession({ id: 's1' })] });
    recordSessionDeletion(OWNER, 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });

    expect(getPendingSyncSummary(OWNER)).toMatchObject({ sessions: 0, deletions: 1, total: 1 });
  });

  it('no owner: nothing', () => {
    lsSet('sessions', [marked('s1')]);

    expect(getPendingSyncSummary(null)).toMatchObject({ sessions: 0, total: 0 });
  });
});

describe('#361 review: a session completed while a pull runs, the pending list full', () => {
  // Its save's upload is still running when the pull settles: the caller reads
  // the sync status then (`_reportSyncResult`, the boot's leftovers).
  async function pullWithSaveDuringIt() {
    lsSet('sessions', []);
    const memory = storage.getSessions({ forPage: true });
    server.insertMode = 'hold';
    let full = null;
    server.onQuery = () => {
      const setItem = Storage.prototype.setItem;
      full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
        if (key === `${PREFIX}${PENDING}`) throw new globalThis.DOMException('full', 'QuotaExceededError');
        return setItem.call(this, key, value);
      });
      storage.saveSessions([makeSession({ id: 'during' }), ...memory], OWNER);
    };
    try {
      const loaded = await db.loadFromRemote(OWNER);
      let settled = false;
      const done = loaded.backfilled.then(() => { settled = true; });
      await flush();
      return { settled: () => settled, done };
    } finally {
      full?.mockRestore();
    }
  }

  it('the pull waits for its upload: once it settles, the status no longer counts it', async () => {
    const { settled, done } = await pullWithSaveDuringIt();
    expect(lsGet(PENDING)).toBeNull();
    expect(server.waiting).toHaveLength(1);
    expect(settled()).toBe(false);

    server.answer(0, true);
    await done;
    expect(getPendingSyncSummary(OWNER)).toMatchObject({ sessions: 0, total: 0 });
  });

  it('its upload failing: the pull settles with it counted as waiting', async () => {
    const { settled, done } = await pullWithSaveDuringIt();
    expect(settled()).toBe(false);

    server.answer(0, false);
    await done;
    expect(getPendingSyncSummary(OWNER)).toMatchObject({ sessions: 1, total: 1 });
  });
});

describe('#361 review: undone here, its deletion confirmed but its entry not cleared yet', () => {
  // The pull sends no session the deletion log holds, confirmed or not.
  it('the cache still marking it: counted neither as waiting nor as a deletion', async () => {
    lsSet('sessions', [marked('s1')]);
    recordSessionDeletion(OWNER, 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    recordSessionDeletionRemoteConfirmed(OWNER, 's1', '2026-07-17T01:00:01.000Z');

    expect(getPendingSyncSummary(OWNER)).toMatchObject({ sessions: 0, deletions: 0, total: 0 });
    await (await db.loadFromRemote(OWNER)).backfilled;
    expect(server.inserts).not.toContain('s1');
  });

  it('still in the pending list: likewise', async () => {
    lsSet('sessions', []);
    lsSet(PENDING, { ownerId: OWNER, value: [makeSession({ id: 's1' })] });
    recordSessionDeletion(OWNER, 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    recordSessionDeletionRemoteConfirmed(OWNER, 's1', '2026-07-17T01:00:01.000Z');

    expect(getPendingSyncSummary(OWNER)).toMatchObject({ sessions: 0, deletions: 0, total: 0 });
    await (await db.loadFromRemote(OWNER)).backfilled;
    expect(server.inserts).not.toContain('s1');
  });
});
