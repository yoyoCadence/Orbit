// @vitest-environment jsdom
/**
 * BUG-211 (#339 review): a pull and what this device does while it runs, on a
 * small sessions table whose query reads the rows when it runs and whose
 * answer, and the energy push before it, can be held. The cases of
 * storage.test.js ('a session undone or completed while a pull runs') hold the
 * answer only; these also act before the queries, when the cache was not this
 * account's at the start, and when the pull stops before it writes.
 * BUG-212: a session only the cache marks as waiting (its pending list could
 * not be written), at the end.
 * Real storage.js; the Supabase client is faked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { session: null } })));
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, storage: { from: vi.fn() } },
}));

import { storage, db, OwnerSessionChangedError } from '../../pwa/js/storage.js';
import { clearSessionDeletion, recordSessionDeletion, recordSessionDeletionRemoteConfirmed } from '../../pwa/js/platform/sessionDeletionLog.js';

const PREFIX = 'yoyo_';
const OWNER = 'user-abc';
const PENDING = `sessionSyncPending:${OWNER}`;
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const ids = list => (list ?? []).map(session => session.id).sort();
const makeSession = overrides => ({
  id: 's1', taskId: 't1', taskName: '讀書', taskEmoji: '📚', date: '2026-04-13', startedAt: '', completedAt: '',
  durationMinutes: 30, result: 'complete', baseXP: 20, finalXP: 20, energyCost: 5, energyGain: 0,
  impactType: 'task', taskNature: 'growth', value: 'A', resistance: 1.2, isProductiveXP: true, ...overrides,
});
const PROFILE_DB = { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: 150, created_at: '2026-01-01' };
const ENERGY_DB = { current_energy: 80, max_energy: 100, last_reset_date: '2026-04-13' };
const serverRow = id => ({
  id, user_id: OWNER, task_id: null, task_name: 'x', date: '2026-04-13', duration_minutes: 30,
  result: 'complete', base_xp: 20, final_xp: 20, energy_cost: 5, energy_gain: 0, impact_type: 'task',
});

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

/** The sessions table; `holdAnswer` and `holdEnergyPush` are deferreds the test releases. */
function makeServer() {
  const rows = new Map();
  const server = {
    rows, holdAnswer: null, holdEnergyPush: null, deleting: false, deleteFails: false,
    insertMode: 'ok', heldInserts: [], inserts: [], deletes: [], queried: false,
  };
  const sessions = () => {
    let op = 'select';
    const filters = {};
    const chain = {
      select: () => chain,
      in: () => chain,
      eq: (key, value) => { filters[key] = value; return chain; },
      delete: () => { op = 'delete'; return chain; },
      order: () => {
        server.queried = true;
        const read = [...rows.values()];
        return (server.holdAnswer ? server.holdAnswer.promise : Promise.resolve()).then(() => ({ data: read, error: null }));
      },
      insert: row => {
        server.inserts.push(row.id);
        if (server.insertMode === 'fail') return Promise.resolve({ data: null, error: new Error('offline') });
        if (server.insertMode === 'hold') {
          const reply = deferred();
          // Released: it lands; `failed`: its answer is an error (offline), as if it never reached the server.
          server.heldInserts.push((failed = false) => {
            if (failed) return reply.resolve({ data: null, error: new Error('offline') });
            rows.set(row.id, row);
            return reply.resolve({ data: null, error: null });
          });
          return reply.promise;
        }
        rows.set(row.id, row);
        return Promise.resolve({ data: null, error: null });
      },
      then: (resolve, reject) => {
        if (op !== 'delete') return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        server.deleting = true;
        server.deletes.push(filters.id);
        return Promise.resolve()
          .then(() => {
            if (server.deleteFails) return { data: null, error: new Error('offline') };
            rows.delete(filters.id);
            return { data: null, error: null };
          })
          .then(resolve, reject);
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
      upsert: () => (server.holdEnergyPush && data === ENERGY_DB ? server.holdEnergyPush.promise : Promise.resolve())
        .then(() => ({ data: null, error: null })),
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

/** Undone here, as sessionFlow.js does: the log, the save, the delete confirmed, the log cleared. */
async function undoHere(memory, sessionId) {
  recordSessionDeletion(OWNER, sessionId, '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
  storage.saveSessions(memory.filter(session => session.id !== sessionId), OWNER);
  await db.deleteSession(sessionId, OWNER);
  clearSessionDeletion(OWNER, sessionId);
}

/** An energy change waiting: the pull pushes it before its queries. */
const energyWaiting = () => lsSet(`energySyncPending:${OWNER}`, {
  ownerId: OWNER, value: { currentEnergy: 50, maxEnergy: 100, lastResetDate: '2026-04-13' },
});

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

describe('before the queries: while the pull pushes what was waiting', () => {
  it('a session completed, uploaded and seen by the query, then undone before the answer: not written back', async () => {
    lsSet('sessions', []);
    energyWaiting();
    const memory = storage.getSessions({ forPage: true });
    server.holdEnergyPush = deferred();
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await flush();

    storage.saveSessions([...memory, makeSession({ id: 's2' })], OWNER);
    await flush();
    server.holdEnergyPush.resolve();
    await vi.waitFor(() => expect(server.queried).toBe(true));        // the query read s2
    await undoHere(storage.getSessions({ forPage: true }), 's2');
    server.holdAnswer.resolve();
    await pull;
    await flush();

    expect(ids(lsGet('sessions'))).toEqual([]);
    expect(server.rows.has('s2')).toBe(false);
  });

  it('a session waiting when the pull started, undone then: not sent', async () => {
    lsSet('sessions', [makeSession({ id: 's1', _syncPending: true })]);
    lsSet(PENDING, { ownerId: OWNER, value: [makeSession({ id: 's1' })] });
    energyWaiting();
    const memory = storage.getSessions({ forPage: true });
    server.holdEnergyPush = deferred();
    const pull = db.loadFromRemote(OWNER);
    await flush();

    await undoHere(memory, 's1');
    server.holdEnergyPush.resolve();
    await pull;
    await flush();

    expect(server.inserts).toEqual([]);
    expect(ids(lsGet('sessions'))).toEqual([]);
    expect(lsGet(PENDING)).toBeNull();
  });

  it('a session completed, its upload failing: kept, and waiting', async () => {
    lsSet('sessions', []);
    energyWaiting();
    const memory = storage.getSessions({ forPage: true });
    server.holdEnergyPush = deferred();
    const pull = db.loadFromRemote(OWNER);
    await flush();

    server.insertMode = 'fail';
    storage.saveSessions([...memory, makeSession({ id: 's2' })], OWNER);
    await flush();
    server.holdEnergyPush.resolve();
    await pull;
    await flush();

    expect(ids(lsGet('sessions'))).toEqual(['s2']);
    expect(ids(lsGet(PENDING)?.value)).toEqual(['s2']);
  });

  it('a session completed, its upload confirmed only after the query: kept, not sent again', async () => {
    lsSet('sessions', []);
    energyWaiting();
    const memory = storage.getSessions({ forPage: true });
    server.holdEnergyPush = deferred();
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await flush();

    server.insertMode = 'hold';
    storage.saveSessions([...memory, makeSession({ id: 's2' })], OWNER);
    await flush();
    server.holdEnergyPush.resolve();
    await vi.waitFor(() => expect(server.queried).toBe(true));        // the query did not see s2
    server.heldInserts.forEach(confirm => confirm());
    await flush();
    expect(lsGet(PENDING)).toBeNull();                                // its upload is confirmed
    server.holdAnswer.resolve();
    await pull;
    await flush();

    expect(ids(lsGet('sessions'))).toEqual(['s2']);
    expect(server.inserts).toEqual(['s2']);
  });
});

describe('the cache was not this account\'s when the pull started (signed out: a sign-in in two tabs)', () => {
  beforeEach(() => {
    localStorage.removeItem(`${PREFIX}user`);
    lsSet(PENDING, { ownerId: OWNER, value: [makeSession({ id: 'x1' })] });
    server.holdAnswer = deferred();
  });

  it('a waiting session the other tab\'s pull uploaded meanwhile: kept, not sent again', async () => {
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    // The other tab's load finished first: it wrote the cache, and its upload of x1 was confirmed.
    server.rows.set('x1', serverRow('x1'));
    lsSet('user', { id: OWNER });
    lsSet('sessions', [makeSession({ id: 'x1' })]);
    localStorage.removeItem(`${PREFIX}${PENDING}`);
    server.holdAnswer.resolve();
    await pull;
    await flush();

    expect(ids(lsGet('sessions'))).toEqual(['x1']);
    expect(lsGet('sessions')[0]._syncPending).toBeUndefined();
    expect(lsGet(PENDING)).toBeNull();
    expect(server.inserts).toEqual([]);
  });

  it('a waiting session the other tab undid meanwhile: not written back, not sent', async () => {
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    lsSet('user', { id: OWNER });
    lsSet('sessions', []);
    localStorage.removeItem(`${PREFIX}${PENDING}`);
    server.holdAnswer.resolve();
    await pull;
    await flush();

    expect(ids(lsGet('sessions'))).toEqual([]);
    expect(lsGet(PENDING)).toBeNull();
    expect(server.inserts).toEqual([]);
  });

  it('the other tab\'s cache: its sessions are not taken for ones added here', async () => {
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    lsSet('user', { id: OWNER });
    lsSet('sessions', [makeSession({ id: 'x1', _syncPending: true }), makeSession({ id: 'other' })]);
    server.holdAnswer.resolve();
    await pull;
    await flush();

    // As before BUG-211: what the answer and this pull had; 'other' comes with the next pull.
    expect(ids(lsGet('sessions'))).toEqual(['x1']);
  });

  describe('BUG-215: the other tab saved a session only its cache marks as waiting (its pending list could not be written, its upload failed)', () => {
    const otherTabSaved = () => {
      lsSet('user', { id: OWNER });
      lsSet('sessions', [makeSession({ id: 'x1', _syncPending: true }), makeSession({ id: 'y1', _syncPending: true })]);
    };
    const y1 = () => lsGet('sessions').find(session => session.id === 'y1');

    it('while the pull waits for the answer: kept, still waiting, and the next pull sends it', async () => {
      const pull = db.loadFromRemote(OWNER);
      await vi.waitFor(() => expect(server.queried).toBe(true));
      otherTabSaved();
      server.holdAnswer.resolve();
      await pull;
      await flush();

      expect(ids(lsGet('sessions'))).toEqual(['x1', 'y1']);
      expect(y1()._syncPending).toBe(true);
      expect(server.inserts).not.toContain('y1');

      server.holdAnswer = null;
      const { backfilled } = await db.loadFromRemote(OWNER);
      await backfilled;
      expect(server.inserts).toContain('y1');
      expect(server.rows.has('y1')).toBe(true);
      expect(y1()._syncPending).toBeUndefined();
    });

    it('while the pull pushes what was waiting, before its queries: kept, still waiting', async () => {
      energyWaiting();
      server.holdEnergyPush = deferred();
      const pull = db.loadFromRemote(OWNER);
      await flush();
      otherTabSaved();
      server.holdEnergyPush.resolve();
      await vi.waitFor(() => expect(server.queried).toBe(true));
      server.holdAnswer.resolve();
      await pull;
      await flush();

      expect(ids(lsGet('sessions'))).toEqual(['x1', 'y1']);
      expect(y1()._syncPending).toBe(true);
    });

    // #352 review: one the other tab undid, its cache write failing, is still
    // marked there; the deletion log says it is gone.
    it('one the other tab undid (in the deletion log): not kept', async () => {
      const pull = db.loadFromRemote(OWNER);
      await vi.waitFor(() => expect(server.queried).toBe(true));
      otherTabSaved();
      recordSessionDeletion(OWNER, 'y1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
      server.holdAnswer.resolve();
      await pull;
      await flush();

      expect(ids(lsGet('sessions'))).toEqual(['x1']);
    });

    // #352 review: the mark does not say whose a session is. Signing in replaces
    // another account's or a guest's data (never adopts it), so one the cache
    // held while it was theirs is not this account's, even when only the other
    // tab's write of the user landed (storage full).
    describe('marked in the cache while it was another account\'s, the other tab then writing only the user', () => {
      const ACCOUNT_B = 'user-b';
      const b1 = makeSession({ id: 'b1', _syncPending: true });

      async function nextPullSends() {
        server.holdAnswer = null;
        const { backfilled } = await db.loadFromRemote(OWNER);
        await backfilled;
        return server.inserts;
      }

      it('when the pull started: not kept, never sent to this account', async () => {
        lsSet('user', { id: ACCOUNT_B });
        lsSet('sessions', [b1]);
        const pull = db.loadFromRemote(OWNER);
        await vi.waitFor(() => expect(server.queried).toBe(true));
        lsSet('user', { id: OWNER });
        server.holdAnswer.resolve();
        await pull;
        await flush();

        expect(ids(lsGet('sessions'))).toEqual(['x1']);
        expect(await nextPullSends()).not.toContain('b1');
      });

      it('when the pull started, the other tab writing the user before the queries: not kept', async () => {
        lsSet('user', { id: ACCOUNT_B });
        lsSet('sessions', [b1]);
        energyWaiting();
        server.holdEnergyPush = deferred();
        const pull = db.loadFromRemote(OWNER);
        await flush();
        lsSet('user', { id: OWNER });                         // the cache looks like this account's when the queries are sent
        server.holdEnergyPush.resolve();
        await vi.waitFor(() => expect(server.queried).toBe(true));
        server.holdAnswer.resolve();
        await pull;
        await flush();

        expect(ids(lsGet('sessions'))).toEqual(['x1']);
        expect(await nextPullSends()).not.toContain('b1');
      });

      it('when the queries were sent (another account signed in while the pull pushed): not kept', async () => {
        energyWaiting();
        server.holdEnergyPush = deferred();
        const pull = db.loadFromRemote(OWNER);
        await flush();
        lsSet('user', { id: ACCOUNT_B });
        lsSet('sessions', [b1]);
        server.holdEnergyPush.resolve();
        await vi.waitFor(() => expect(server.queried).toBe(true));
        lsSet('user', { id: OWNER });
        server.holdAnswer.resolve();
        await pull;
        await flush();

        expect(ids(lsGet('sessions'))).toEqual(['x1']);
        expect(await nextPullSends()).not.toContain('b1');
      });

      // A guest's user has a local id, and its sessions stay marked: with no
      // one signed in, their upload never succeeds.
      it('a guest\'s when the pull started: not kept, never sent to this account', async () => {
        lsSet('user', { id: 'guest-local-1', name: 'Guest' });
        lsSet('sessions', [{ ...b1, id: 'g1' }]);
        const pull = db.loadFromRemote(OWNER);
        await vi.waitFor(() => expect(server.queried).toBe(true));
        lsSet('user', { id: OWNER });
        server.holdAnswer.resolve();
        await pull;
        await flush();

        expect(ids(lsGet('sessions'))).toEqual(['x1']);
        expect(await nextPullSends()).not.toContain('g1');
      });
    });
  });
});

describe('while the pull waits for the answer', () => {
  it('a session completed while the cache cannot be written (storage full), its upload failing: kept from the pending list', async () => {
    lsSet('sessions', []);
    const memory = storage.getSessions({ forPage: true });
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));

    server.insertMode = 'fail';
    const setItem = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === `${PREFIX}sessions`) throw new globalThis.DOMException('full', 'QuotaExceededError');
      return setItem.call(this, key, value);
    });
    storage.saveSessions([...memory, makeSession({ id: 's2' })], OWNER);
    await flush();
    spy.mockRestore();
    expect(ids(lsGet('sessions'))).toEqual([]);
    server.holdAnswer.resolve();
    await pull;
    await flush();

    expect(ids(lsGet('sessions'))).toEqual(['s2']);
    expect(ids(lsGet(PENDING)?.value)).toEqual(['s2']);
  });

  it('a session marked waiting meanwhile (its upload failed), whatever the cache had: kept waiting', async () => {
    // In the cache, not waiting, and not on the server when the pull started.
    lsSet('sessions', [makeSession({ id: 's3' })]);
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    lsSet(PENDING, { ownerId: OWNER, value: [makeSession({ id: 's3' })] });
    server.holdAnswer.resolve();
    await pull;
    await flush();

    expect(ids(lsGet(PENDING)?.value)).toEqual(['s3']);
    expect(ids(lsGet('sessions'))).toEqual(['s3']);
  });

  it('a session completed, its upload still on its way: the sync result waits for it', async () => {
    lsSet('sessions', []);
    const memory = storage.getSessions({ forPage: true });
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));

    server.insertMode = 'hold';
    storage.saveSessions([...memory, makeSession({ id: 's2' })], OWNER);
    server.holdAnswer.resolve();
    const loaded = await pull;
    let settled = false;
    loaded.backfilled.then(() => { settled = true; });
    await flush();
    expect(settled).toBe(false);                                         // what app.js reads after it
    server.heldInserts.forEach(confirm => confirm());
    await loaded.backfilled;

    expect(storage.getPendingSyncSummary(OWNER).sessions).toBe(0);
  });
});

describe('a pull that stops before it writes (the account changed)', () => {
  it('a session only the cache marked as waiting (v1.21 cutover) stays in the pending list, after a sign-out too', async () => {
    localStorage.removeItem(`${PREFIX}sessionSyncCutover:v1.21:${OWNER}`);
    lsSet('sessions', [makeSession({ id: 'legacy' })]);                // before v1.21: no mark
    lsSet(PENDING, { ownerId: OWNER, value: [makeSession({ id: 'p1' })] });   // and one waiting
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    mockGetSession.mockResolvedValue({ data: { session: null } });     // signed out in another tab
    server.holdAnswer.resolve();
    await expect(pull).rejects.toBeInstanceOf(OwnerSessionChangedError);
    storage.clearAll();

    expect(ids(lsGet(PENDING)?.value)).toEqual(['legacy', 'p1']);
  });

  it('signed out in another tab while the queries run (the cache cleared): one only the cache marked as waiting is still queued', async () => {
    localStorage.removeItem(`${PREFIX}sessionSyncCutover:v1.21:${OWNER}`);
    lsSet('sessions', [makeSession({ id: 'legacy' })]);
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    mockGetSession.mockResolvedValue({ data: { session: null } });
    storage.clearAll();
    server.holdAnswer.resolve();
    await expect(pull).rejects.toBeInstanceOf(OwnerSessionChangedError);

    expect(ids(lsGet(PENDING)?.value)).toEqual(['legacy']);
    expect(server.inserts).toEqual([]);
  });

  it('…but not one undone before that sign-out, its delete still to confirm', async () => {
    localStorage.removeItem(`${PREFIX}sessionSyncCutover:v1.21:${OWNER}`);
    lsSet('sessions', [makeSession({ id: 'legacy' }), makeSession({ id: 'kept' })]);
    const memory = storage.getSessions({ forPage: true });
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    recordSessionDeletion(OWNER, 'legacy', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    storage.saveSessions(memory.filter(session => session.id !== 'legacy'), OWNER);
    mockGetSession.mockResolvedValue({ data: { session: null } });
    storage.clearAll();
    server.holdAnswer.resolve();
    await expect(pull).rejects.toBeInstanceOf(OwnerSessionChangedError);

    expect(ids(lsGet(PENDING)?.value)).toEqual(['kept']);
  });

  it('one it queued that another tab\'s pull uploads before this one writes: not sent again', async () => {
    localStorage.removeItem(`${PREFIX}sessionSyncCutover:v1.21:${OWNER}`);
    lsSet('sessions', [makeSession({ id: 'legacy' })]);
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    // Held at its account check right before it writes (BUG-255: no delete
    // holds the pull before the write any more).
    const ownerCheck = deferred();
    mockGetSession.mockImplementation(() => ownerCheck.promise);
    server.holdAnswer.resolve();
    await vi.waitFor(() => expect(ids(lsGet(PENDING)?.value)).toEqual(['legacy']));   // queued
    // The other tab's pull sent it, and it was confirmed (clearSessionSyncPending).
    server.rows.set('legacy', serverRow('legacy'));
    localStorage.removeItem(`${PREFIX}${PENDING}`);
    ownerCheck.resolve({ data: { session: { user: { id: OWNER } } } });
    await pull;
    await flush();

    expect(server.inserts).toEqual([]);
    expect(ids(lsGet('sessions'))).toEqual(['legacy']);
    expect(lsGet(PENDING)).toBeNull();
  });

  it('one undone before the answer is not queued by it', async () => {
    localStorage.removeItem(`${PREFIX}sessionSyncCutover:v1.21:${OWNER}`);
    lsSet('sessions', [makeSession({ id: 'legacy' })]);
    const memory = storage.getSessions({ forPage: true });
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    await undoHere(memory, 'legacy');
    server.holdAnswer.resolve();
    await pull;
    await flush();

    expect(lsGet(PENDING)).toBeNull();
    expect(ids(lsGet('sessions'))).toEqual([]);
    expect(server.inserts).toEqual([]);
  });

  it('the pending list cannot be written (storage full): one only the cache marked as waiting is still sent', async () => {
    localStorage.removeItem(`${PREFIX}sessionSyncCutover:v1.21:${OWNER}`);
    lsSet('sessions', [makeSession({ id: 'legacy' })]);
    const setItem = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === `${PREFIX}${PENDING}`) throw new globalThis.DOMException('full', 'QuotaExceededError');
      return setItem.call(this, key, value);
    });
    try {
      await (await db.loadFromRemote(OWNER)).backfilled;
      await flush();
    } finally {
      full.mockRestore();
    }

    expect(server.inserts).toEqual(['legacy']);
    expect(server.rows.has('legacy')).toBe(true);
    expect(ids(lsGet('sessions'))).toEqual(['legacy']);
  });
});

describe('BUG-212: a session only the cache marks as waiting (the pending list could not be written)', () => {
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

  it('completed while the pending list could not be written, its upload failing: the next pull sends it and keeps it', async () => {
    lsSet('sessions', []);
    const memory = storage.getSessions({ forPage: true });
    server.insertMode = 'fail';
    await pendingListFull(async () => {
      storage.saveSessions([makeSession({ id: 'new' }), ...memory], OWNER);
      await flush();
    });
    expect(lsGet('sessions').map(session => [session.id, session._syncPending])).toEqual([['new', true]]);
    expect(lsGet(PENDING)).toBeNull();

    server.insertMode = 'ok';
    await (await db.loadFromRemote(OWNER)).backfilled;
    await flush();

    expect(server.inserts).toEqual(['new', 'new']);
    expect(server.rows.has('new')).toBe(true);
    expect(lsGet('sessions').map(session => [session.id, session._syncPending])).toEqual([['new', undefined]]);
    expect(lsGet(PENDING)).toBeNull();
  });

  it('…its upload confirmed while the pull waits for the answer: kept, not sent again', async () => {
    lsSet('sessions', []);
    const memory = storage.getSessions({ forPage: true });
    server.insertMode = 'hold';
    await pendingListFull(async () => {
      storage.saveSessions([makeSession({ id: 'new' }), ...memory], OWNER);
      await flush();
    });
    server.insertMode = 'ok';
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    server.heldInserts.shift()();                                      // confirmed: the mark is cleared
    await flush();
    server.holdAnswer.resolve();
    await (await pull).backfilled;
    await flush();

    expect(server.inserts).toEqual(['new']);
    expect(lsGet('sessions').map(session => [session.id, session._syncPending])).toEqual([['new', undefined]]);
    expect(lsGet(PENDING)).toBeNull();
  });

  it('a waiting one taken out of the cache meanwhile (still in the pending list): not taken for uploaded, still sent', async () => {
    const waiting = makeSession({ id: 'p1', _syncPending: true });
    lsSet('sessions', [waiting]);
    lsSet(PENDING, { ownerId: OWNER, value: [waiting] });
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    lsSet('sessions', []);                                             // a writer that does not keep it
    server.holdAnswer.resolve();
    await (await pull).backfilled;
    await flush();

    expect(server.inserts).toEqual(['p1']);
    expect(server.rows.has('p1')).toBe(true);
    expect(lsGet(PENDING)).toBeNull();
  });

  it('its upload failing again: kept, and queued in the pending list', async () => {
    lsSet('sessions', [makeSession({ id: 'cached', _syncPending: true })]);
    server.insertMode = 'fail';
    await (await db.loadFromRemote(OWNER)).backfilled;
    await flush();

    expect(server.inserts).toEqual(['cached']);
    expect(lsGet('sessions').map(session => [session.id, session._syncPending])).toEqual([['cached', true]]);
    expect(ids(lsGet(PENDING)?.value)).toEqual(['cached']);
  });

  it('the pending list still cannot be written, its upload failing: still kept, still marked in the cache', async () => {
    lsSet('sessions', [makeSession({ id: 'cached', _syncPending: true })]);
    server.insertMode = 'fail';
    await pendingListFull(async () => {
      await (await db.loadFromRemote(OWNER)).backfilled;
      await flush();
    });

    expect(server.inserts).toEqual(['cached']);
    expect(lsGet('sessions').map(session => [session.id, session._syncPending])).toEqual([['cached', true]]);
  });

  it('the server has it (its upload was confirmed, the mark not cleared): kept as the server has it, not sent', async () => {
    lsSet('sessions', [makeSession({ id: 'cached', _syncPending: true })]);
    server.rows.set('cached', serverRow('cached'));
    await (await db.loadFromRemote(OWNER)).backfilled;
    await flush();

    expect(server.inserts).toEqual([]);
    expect(lsGet('sessions').map(session => [session.id, session._syncPending])).toEqual([['cached', undefined]]);
    expect(lsGet(PENDING)).toBeNull();
  });

  it('undone (its delete still to confirm): neither sent nor kept', async () => {
    lsSet('sessions', [makeSession({ id: 'cached', _syncPending: true })]);
    recordSessionDeletion(OWNER, 'cached', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    await (await db.loadFromRemote(OWNER)).backfilled;
    await flush();

    expect(server.inserts).toEqual([]);
    expect(ids(lsGet('sessions'))).toEqual([]);
    expect(lsGet(PENDING)).toBeNull();
  });

  it('another account\'s cache: not taken', async () => {
    lsSet('user', { id: 'someone-else' });
    lsSet('sessions', [makeSession({ id: 'theirs', _syncPending: true })]);
    await (await db.loadFromRemote(OWNER)).backfilled;
    await flush();

    expect(server.inserts).toEqual([]);
    expect(lsGet(PENDING)).toBeNull();
  });

  it('signed out in another tab while the queries run (the cache cleared): still queued in the pending list (#342 review)', async () => {
    lsSet('sessions', [makeSession({ id: 'cached', _syncPending: true })]);
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    mockGetSession.mockResolvedValue({ data: { session: null } });
    storage.clearAll();
    server.holdAnswer.resolve();
    await expect(pull).rejects.toBeInstanceOf(OwnerSessionChangedError);

    expect(ids(lsGet(PENDING)?.value)).toEqual(['cached']);
    expect(server.inserts).toEqual([]);
  });
});

describe('BUG-251 (#382 review): a session undone while its upload is still on its way', () => {
  it('the delete waits for the upload: landing after it, the upload would have put the session back', async () => {
    lsSet('sessions', []);
    const memory = storage.getSessions({ forPage: true });
    server.insertMode = 'hold';
    storage.saveSessions([...memory, makeSession()], OWNER);
    await flush();
    const undone = undoHere(storage.getSessions({ forPage: true }), 's1');
    await flush();
    expect(server.deleting).toBe(false);
    server.heldInserts.shift()();
    await undone;

    expect(server.rows.has('s1')).toBe(false);
    server.insertMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(ids(lsGet('sessions'))).toEqual([]);
  });

  it('...its upload failing: not queued again (already so: taken from the cache, where it is gone)', async () => {
    lsSet('sessions', []);
    const memory = storage.getSessions({ forPage: true });
    server.insertMode = 'hold';
    storage.saveSessions([...memory, makeSession()], OWNER);
    await flush();
    const undone = undoHere(storage.getSessions({ forPage: true }), 's1');
    await flush();
    server.heldInserts.shift()(true);
    await undone;
    await flush();

    expect(lsGet(PENDING)).toBeNull();
    server.insertMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(server.inserts).toEqual(['s1']);
    expect(server.rows.has('s1')).toBe(false);
    expect(ids(lsGet('sessions'))).toEqual([]);
  });

  it('...one a pull is sending (it was waiting): the delete waits for that upload too', async () => {
    lsSet('sessions', [makeSession({ _syncPending: true })]);
    lsSet(PENDING, { ownerId: OWNER, value: [makeSession()] });
    const memory = storage.getSessions({ forPage: true });
    server.insertMode = 'hold';
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.heldInserts).toHaveLength(1));
    const undone = undoHere(memory, 's1');
    await flush();
    expect(server.deleting).toBe(false);
    server.heldInserts.shift()();
    await undone;
    await pull;

    expect(server.rows.has('s1')).toBe(false);
    server.insertMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(ids(lsGet('sessions'))).toEqual([]);
  });

  it('...a failed upload of one not undone is still queued', async () => {
    lsSet('sessions', []);
    const memory = storage.getSessions({ forPage: true });
    server.insertMode = 'hold';
    storage.saveSessions([...memory, makeSession()], OWNER);
    await flush();
    server.heldInserts.shift()(true);
    await flush();
    await flush();
    expect(ids(lsGet(PENDING)?.value)).toEqual(['s1']);
  });

  /** s1 completed here, its upload held (#1); a pull then sends it again (#2), both held (#383 review, W0). */
  async function twoUploads() {
    lsSet('sessions', []);
    const memory = storage.getSessions({ forPage: true });
    server.insertMode = 'hold';
    storage.saveSessions([...memory, makeSession()], OWNER);   // #1, its save's
    await flush();
    await db.loadFromRemote(OWNER);                             // #2, the pull's
    await vi.waitFor(() => expect(server.heldInserts).toHaveLength(2));
    expect(server.inserts).toEqual(['s1', 's1']);
    return server.heldInserts.splice(0, 2);
  }

  /** Undone once one of the two answered; the other lands only after. */
  async function undoneBetween(answeredFirst, landingLast) {
    answeredFirst();
    await flush();
    await flush();
    const undone = undoHere(storage.getSessions({ forPage: true }), 's1');
    await flush();
    await flush();
    expect(server.deleting).toBe(false);                      // waiting for the other one
    landingLast();
    await undone;
    server.insertMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(server.rows.has('s1')).toBe(false);
    expect(ids(lsGet('sessions'))).toEqual([]);
  }

  it('...two on their way (a save\'s, then a pull\'s): the delete waits for both, the save\'s landing last (#383 review, W2)', async () => {
    const [saves, pulls] = await twoUploads();
    await undoneBetween(pulls, saves);
  });

  it('...two on their way: the pull\'s landing last (#383 review, W1)', async () => {
    const [saves, pulls] = await twoUploads();
    await undoneBetween(saves, pulls);
  });

  it('...two on their way when undone: the delete waits for the last to answer', async () => {
    const [saves, pulls] = await twoUploads();
    const undone = undoHere(storage.getSessions({ forPage: true }), 's1');
    await flush();
    saves();
    await flush();
    await flush();
    expect(server.deleting).toBe(false);                      // the pull's still on its way
    pulls();
    await undone;
    expect(server.rows.has('s1')).toBe(false);
  });

  it('...a pull started meanwhile does not wait for that upload: it skips the delete, the undo sends it (#383 review, W3)', async () => {
    lsSet('sessions', []);
    const memory = storage.getSessions({ forPage: true });
    server.insertMode = 'hold';
    storage.saveSessions([...memory, makeSession()], OWNER);
    await flush();
    const undone = undoHere(storage.getSessions({ forPage: true }), 's1');
    await flush();
    await db.loadFromRemote(OWNER);                             // done before the upload answers
    expect(server.deleting).toBe(false);
    expect(ids(lsGet('sessions'))).toEqual([]);
    server.heldInserts.shift()();
    await undone;
    expect(server.rows.has('s1')).toBe(false);
    server.insertMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(ids(lsGet('sessions'))).toEqual([]);
  });
});

describe('BUG-252 (#384 review): a sync that leaves an undone session\'s delete until its upload answers', () => {
  // Module state: an upload left on its way would hold the next test's delete.
  afterEach(() => server.heldInserts.splice(0).forEach(answer => answer(true)));

  /** s1 completed here, its upload held. */
  async function uploading() {
    lsSet('sessions', []);
    const memory = storage.getSessions({ forPage: true });
    server.insertMode = 'hold';
    storage.saveSessions([...memory, makeSession()], OWNER);
    await flush();
  }

  /** A sync, as _reportSyncResult reads it: the summary once `backfilled` settles. */
  function syncReported() {
    const reported = { summary: null };
    reported.done = db.loadFromRemote(OWNER)
      .then(({ backfilled }) => backfilled)
      .then(() => { reported.summary = storage.getPendingSyncSummary(OWNER); });
    return reported;
  }

  it('undone here: the result is read once the undo\'s delete is confirmed, not before (#384: one deletion not sent)', async () => {
    await uploading();
    // The undo, as sessionFlow.js does it: its delete waits for the upload; confirmed, the entry is marked.
    recordSessionDeletion(OWNER, 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    storage.saveSessions(storage.getSessions({ forPage: true }).filter(session => session.id !== 's1'), OWNER);
    const undoDelete = db.deleteSession('s1', OWNER).then(confirmed => {
      if (confirmed) recordSessionDeletionRemoteConfirmed(OWNER, 's1', new Date().toISOString());
    });
    await flush();
    const sync = syncReported();
    for (let i = 0; i < 5; i += 1) await flush();
    expect(sync.summary).toBeNull();                       // waiting for the upload, then the delete
    expect(server.deleting).toBe(false);
    server.heldInserts.shift()();                          // the upload answers
    await sync.done;
    await undoDelete;
    expect(sync.summary.deletions).toBe(0);
    expect(server.deletes).toEqual(['s1']);                // the undo's; the pull sent none
    expect(server.rows.has('s1')).toBe(false);
  });

  it('undone in another page (no delete on its way here): this pull sends it once the upload answers, then the result is read', async () => {
    await uploading();
    // Another page's undo: the log and the cache are shared; its delete, sent before this upload landed, not confirmed.
    recordSessionDeletion(OWNER, 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    lsSet('sessions', []);
    const sync = syncReported();
    for (let i = 0; i < 5; i += 1) await flush();
    expect(sync.summary).toBeNull();
    expect(server.deleting).toBe(false);                  // not before the upload lands
    server.heldInserts.shift()();
    await sync.done;
    expect(server.deletes).toEqual(['s1']);
    expect(server.rows.has('s1')).toBe(false);
    expect(sync.summary.deletions).toBe(0);
  });

  it('...confirmed there while this upload was on its way: deleted again once it lands (it may have landed after)', async () => {
    await uploading();
    recordSessionDeletion(OWNER, 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    lsSet('sessions', []);
    const sync = syncReported();
    for (let i = 0; i < 5; i += 1) await flush();
    recordSessionDeletionRemoteConfirmed(OWNER, 's1', '2026-07-17T01:00:01.000Z');   // the other page's delete: no row yet
    server.heldInserts.shift()();                          // lands after it
    await sync.done;
    expect(server.deletes).toEqual(['s1']);
    expect(server.rows.has('s1')).toBe(false);
  });

  it('...its upload failing: the delete still goes', async () => {
    await uploading();
    recordSessionDeletion(OWNER, 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    lsSet('sessions', []);
    const sync = syncReported();
    await flush();
    server.heldInserts.shift()(true);
    await sync.done;
    expect(server.deletes).toEqual(['s1']);
    expect(sync.summary.deletions).toBe(0);
  });

  it('...signed out when the upload answers: not sent; the result reports it, the next pull sends it', async () => {
    await uploading();
    recordSessionDeletion(OWNER, 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    lsSet('sessions', []);
    const sync = syncReported();
    await flush();
    mockGetSession.mockResolvedValueOnce({ data: { session: null } });
    server.heldInserts.shift()();
    await sync.done;
    expect(server.deletes).toEqual([]);
    expect(sync.summary.deletions).toBe(1);
    server.insertMode = 'ok';
    await (await db.loadFromRemote(OWNER)).backfilled;       // BUG-255: the deletes settle with it
    expect(server.deletes).toEqual(['s1']);
    expect(storage.getPendingSyncSummary(OWNER).deletions).toBe(0);
  });

  it('...the delete failing (an error): the result is still read, reporting it as not sent', async () => {
    await uploading();
    recordSessionDeletion(OWNER, 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    lsSet('sessions', []);
    server.deleteFails = true;
    const sync = syncReported();
    await flush();
    server.heldInserts.shift()();
    await sync.done;                                       // `backfilled` does not reject
    expect(server.deletes).toEqual(['s1']);
    expect(sync.summary.deletions).toBe(1);
    expect(console.warn).toHaveBeenCalledWith('Could not delete an undone session:', expect.any(Error));
  });

  it('an upload whose handling threw (the cache not a list) does not stop the undo\'s delete', async () => {
    await uploading();
    recordSessionDeletion(OWNER, 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    storage.saveSessions(storage.getSessions({ forPage: true }).filter(session => session.id !== 's1'), OWNER);
    const deleting = db.deleteSession('s1', OWNER).then(value => ({ value }), error => ({ error: String(error) }));
    await flush();
    localStorage.setItem(`${PREFIX}sessions`, '{}');      // not a list: the upload's handling throws
    server.heldInserts.shift()();                          // lands
    expect(await deleting).toEqual({ value: true });
    expect(server.rows.has('s1')).toBe(false);
  });
});

describe('BUG-256 (#404 review P3-2): a delete already confirmed', () => {
  it('still in the log (not settled here yet): the pull sends only the one not confirmed, and writes neither back', async () => {
    lsSet('sessions', [makeSession({ id: 'kept' })]);
    server.rows.set('kept', serverRow('kept'));
    server.rows.set('s2', serverRow('s2'));               // s1's delete landed; s2's has not been sent
    recordSessionDeletion(OWNER, 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    recordSessionDeletionRemoteConfirmed(OWNER, 's1', '2026-07-17T01:00:01.000Z');
    recordSessionDeletion(OWNER, 's2', '2026-07-17T01:00:02.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    expect(storage.getPendingSyncSummary(OWNER).deletions).toBe(1);

    await (await db.loadFromRemote(OWNER)).backfilled;

    expect(server.deletes).toEqual(['s2']);
    expect(server.rows.has('s2')).toBe(false);
    expect(ids(lsGet('sessions'))).toEqual(['kept']);
    expect(storage.getPendingSyncSummary(OWNER).deletions).toBe(0);
  });
});
