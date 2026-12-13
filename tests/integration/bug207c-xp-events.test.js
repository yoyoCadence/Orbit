// @vitest-environment jsdom
/**
 * BUG-207C: the client sends each change of XP as an event (apply_xp_events,
 * pwa/db/021_xp_events.sql) and the profile upload leaves total_xp out; until
 * 021 is applied (PGRST202) the upload carries the total, as before.
 * Real storage.js, a fresh copy per test (the page remembers a missing RPC
 * until it is opened again); the Supabase client is faked, its RPC applying
 * the events as 021 does (each key once per account, the total stops at 0).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { session: null } })));
const mockFrom = vi.hoisted(() => vi.fn());
const mockRpc = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, rpc: mockRpc, storage: { from: vi.fn() } },
}));

const PREFIX = 'yoyo_';
const OWNER = 'user-abc';
const OTHER = 'user-other';
const EVENTS = `xpEventsPending:${OWNER}`;
const PROFILE_PENDING = `profileSyncPending:${OWNER}`;
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const signedIn = (id = OWNER) => mockGetSession.mockResolvedValue({ data: { session: { user: { id } } } });
const signedOut = () => mockGetSession.mockResolvedValue({ data: { session: null } });

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

/**
 * profiles (one row), the RPC, and empty tasks/sessions/energy.
 * `rpcMode`: 'ok', 'fail' (a network error), 'missing' (021 not applied),
 * 'noProfile' (P0002); `rejectKeys`: keys it refuses. `holdQuery`: a deferred
 * the profile query waits for once it has read the row; `holdRpc`: one each
 * RPC waits for once it has applied its events; `holdEnergy`: one the energy
 * upload waits for.
 */
function makeServer({ total = 100 } = {}) {
  const server = {
    profile: { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: total, created_at: '2026-01-01' },
    ledger: new Map(), calls: [], upserts: [], energyUpserts: [], rpcMode: 'ok', rejectKeys: new Set(),
    holdQuery: null, holdRpc: null, holdEnergy: null, energyPushing: false, queried: false,
  };
  mockRpc.mockImplementation(async (fn, { expected_owner: owner, events }) => {
    expect(fn).toBe('apply_xp_events');
    server.calls.push(events.map(e => ({ ...e })));
    if (server.rpcMode === 'missing') return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
    if (server.rpcMode === 'fail') return { data: null, error: { message: 'TypeError: Failed to fetch' } };
    if (server.rpcMode === 'noProfile') return { data: null, error: { code: 'P0002', message: 'profile not found' } };
    const { data: { session } } = await mockGetSession();
    if (owner !== session?.user?.id) return { data: null, error: { code: '42501', message: 'events are for another account' } };
    expect(events.length).toBeLessThanOrEqual(200);
    const result = { applied: 0, duplicates: 0, rejected: 0 };
    let sum = 0;
    for (const { key, delta } of events) {
      if (server.rejectKeys.has(key)) result.rejected += 1;
      else if (server.ledger.has(key)) result.duplicates += 1;
      else { server.ledger.set(key, delta); result.applied += 1; sum += delta; }
    }
    server.profile.total_xp = Math.max(0, server.profile.total_xp + sum);
    if (server.holdRpc) await server.holdRpc.promise;
    return { data: [{ total_xp: server.profile.total_xp, ...result }], error: null };
  });
  const table = (name, data) => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      order: () => Promise.resolve({ data: [], error: null }),
      single: async () => {
        if (name !== 'profiles') return { data, error: null };
        const read = { ...server.profile };
        server.queried = true;
        if (server.holdQuery) await server.holdQuery.promise;
        return { data: read, error: null };
      },
      upsert: async payload => {
        if (name === 'profiles') {
          server.upserts.push({ ...payload });
          server.profile = { ...server.profile, ...payload };
        }
        if (name === 'energy') server.energyUpserts.push({ ...payload });
        if (name === 'energy' && server.holdEnergy) {
          server.energyPushing = true;
          await server.holdEnergy.promise;
        }
        return { data: null, error: null };
      },
      delete: () => chain,
      then: (resolve, reject) => Promise.resolve({ data: null, error: null }).then(resolve, reject),
    };
    return chain;
  };
  mockFrom.mockImplementation(name => table(name, name === 'energy'
    ? { user_id: OWNER, current_energy: 80, max_energy: 100, last_reset_date: '2026-12-08' }
    : null));
  return server;
}

let storage;
let db;
let getPendingSyncSummary;
let recoverPendingSessionDeletions;
let recordSessionDeletion;
let loadSessionDeletionLog;
let clearSessionDeletion;
let server;

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.resetModules();
  ({ storage, db, getPendingSyncSummary, recoverPendingSessionDeletions } = await import('../../pwa/js/storage.js'));
  ({ recordSessionDeletion, loadSessionDeletionLog, clearSessionDeletion } = await import('../../pwa/js/platform/sessionDeletionLog.js'));
  signedIn();
  server = makeServer();
  lsSet('user', { id: OWNER, name: 'Alice', totalXP: 100 });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** A completion as sessionFlow records it: the event, then the save. */
async function complete(id, xp) {
  const user = storage.getUser();
  user.totalXP += xp;
  storage.recordXpEvent(OWNER, `session:${id}`, xp);
  storage.saveUser(user);
  await flush();
  await flush();
}

/** Storage full for the named keys: a write that adds to one throws (a new key too). */
function fillKeys(names) {
  const setItem = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (names.some(name => key.includes(name)) && value.length > (localStorage.getItem(key)?.length ?? 0)) {
      throw new Error('QuotaExceededError');
    }
    return setItem.call(this, key, value);
  });
}

/** The page opened again: what it held only in memory is gone. */
async function reload() {
  vi.resetModules();
  ({ storage, db, getPendingSyncSummary, recoverPendingSessionDeletions } = await import('../../pwa/js/storage.js'));
  ({ recordSessionDeletion, loadSessionDeletionLog, clearSessionDeletion } = await import('../../pwa/js/platform/sessionDeletionLog.js'));
}

describe('BUG-207C: a save sends the XP as events, then the profile without its total', () => {
  it('a completion: one call with its event, a profile row without total_xp, nothing left waiting', async () => {
    await complete('s1', 40);

    expect(server.calls).toEqual([[{ key: 'session:s1', delta: 40 }]]);
    expect(mockRpc).toHaveBeenCalledWith('apply_xp_events', {
      expected_owner: OWNER, events: [{ key: 'session:s1', delta: 40 }],
    });
    expect(server.upserts).toHaveLength(1);
    expect(server.upserts[0]).not.toHaveProperty('total_xp');
    expect(server.upserts[0]).toMatchObject({ user_id: OWNER, name: 'Alice' });
    expect(server.profile.total_xp).toBe(140);
    expect(lsGet(EVENTS)).toBeNull();
    expect(lsGet(PROFILE_PENDING)).toBeNull();
    // The RPC runs before the row (the row no longer carries what it adds).
    expect(mockRpc.mock.invocationCallOrder[0]).toBeLessThan(
      mockFrom.mock.invocationCallOrder[mockFrom.mock.calls.findIndex(([name]) => name === 'profiles')]);
  });

  it('two devices: each adds its own gain to the server\'s total, whatever total it holds', async () => {
    server.profile.total_xp = 130;          // another device's +30 the cache does not have
    await complete('s1', 40);
    expect(server.profile.total_xp).toBe(170);
    expect(server.upserts[0]).not.toHaveProperty('total_xp');
  });

  it('an undo and the weekly bonus go as events of their own; none without an owner', async () => {
    await complete('s1', 40);
    storage.recordXpEvent(OWNER, 'undo:s1', -40);
    storage.recordXpEvent(OWNER, 'weekly:2026-12-07', 60);
    storage.saveUser({ ...storage.getUser(), totalXP: 160 });
    await flush();
    await flush();
    expect(server.calls[1]).toEqual([{ key: 'undo:s1', delta: -40 }, { key: 'weekly:2026-12-07', delta: 60 }]);
    expect(server.profile.total_xp).toBe(160);

    storage.recordXpEvent(null, 'session:guest', 10);
    expect(Object.keys(localStorage).filter(key => key.includes('xpEventsPending'))).toEqual([]);
  });

  it('a call that fails keeps the events and the profile waiting; the next upload sends them once', async () => {
    server.rpcMode = 'fail';
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await complete('s1', 40);
    expect(server.upserts).toEqual([]);                       // the row waits for its events
    expect(lsGet(EVENTS).events).toEqual({ 'session:s1': 40 });
    expect(lsGet(PROFILE_PENDING)).not.toBeNull();
    expect(getPendingSyncSummary(OWNER).profile).toBe(true);
    expect(error).toHaveBeenCalledWith({ message: 'TypeError: Failed to fetch' });   // saveUser's catch

    server.rpcMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(server.profile.total_xp).toBe(140);
    expect(server.upserts.at(-1)).not.toHaveProperty('total_xp');
    expect(lsGet(EVENTS)).toBeNull();
    expect(storage.getUser().totalXP).toBe(140);
  });

  it('an event the server already has (sent before, its answer lost) counts once', async () => {
    server.ledger.set('session:s1', 40);
    server.profile.total_xp = 140;
    await complete('s1', 40);
    expect(server.calls).toEqual([[{ key: 'session:s1', delta: 40 }]]);
    expect(server.profile.total_xp).toBe(140);
    expect(lsGet(EVENTS)).toBeNull();
  });

  it('more than 200 events go 200 a call', async () => {
    for (let i = 0; i < 450; i++) storage.recordXpEvent(OWNER, `session:s${i}`, 1);
    await complete('last', 1);
    expect(server.calls.map(batch => batch.length)).toEqual([200, 200, 51]);
    expect(server.profile.total_xp).toBe(100 + 451);
    expect(lsGet(EVENTS)).toBeNull();
  });

  it('an event the server refuses is dropped, not sent again', async () => {
    server.rejectKeys.add('session:s1');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await complete('s1', 40);
    expect(warn).toHaveBeenCalledWith('The server refused 1 XP event(s); not sent again.');
    expect(lsGet(EVENTS)).toBeNull();
    expect(server.upserts).toHaveLength(1);
  });

  it('a key or delta the server would refuse is not recorded', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    storage.recordXpEvent(OWNER, 'session:has space', 10);
    storage.recordXpEvent(OWNER, 'session:big', 100001);
    storage.recordXpEvent(OWNER, 'session:zero', 0);
    storage.recordXpEvent(OWNER, 'session:nan', Number.NaN);
    expect(lsGet(EVENTS)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    storage.recordXpEvent(OWNER, 'session:frac', 12.6);
    expect(lsGet(EVENTS).events).toEqual({ 'session:frac': 13 });
  });

  it('an event replaced while its call runs (an undo replayed) stays waiting', async () => {
    server.holdRpc = deferred();
    storage.recordXpEvent(OWNER, 'undo:s1', -40);
    const sending = db.sendXpEvents(OWNER);
    await flush();
    storage.recordXpEvent(OWNER, 'undo:s1', -30);
    server.holdRpc.resolve();
    await sending;
    expect(lsGet(EVENTS).events).toEqual({ 'undo:s1': -30 });
  });

  it('not sent under another account\'s session (another tab signed in); kept for the owner', async () => {
    signedIn(OTHER);
    storage.recordXpEvent(OWNER, 'session:s1', 40);
    expect(await db.sendXpEvents(OWNER)).toBe(false);
    expect(mockRpc).not.toHaveBeenCalled();
    expect(lsGet(EVENTS).events).toEqual({ 'session:s1': 40 });
    expect(getPendingSyncSummary(OWNER).profile).toBe(true);
  });

  it('the server refuses events for another account than the caller (021): the upload fails, they wait', async () => {
    // The session read before the call was the owner's; another tab signed in
    // another account before the call went out.
    mockGetSession
      .mockResolvedValueOnce({ data: { session: { user: { id: OWNER } } } })
      .mockResolvedValue({ data: { session: { user: { id: OTHER } } } });
    storage.recordXpEvent(OWNER, 'session:s1', 40);
    await expect(db.sendXpEvents(OWNER)).rejects.toMatchObject({ code: '42501' });
    expect(server.ledger.size).toBe(0);
    expect(lsGet(EVENTS).events).toEqual({ 'session:s1': 40 });
  });
});

describe('BUG-207C: storage full', () => {
  it('events this page cannot store are kept in memory and sent', async () => {
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key.includes('xpEventsPending')) throw new Error('QuotaExceededError');
      return setItem.call(this, key, value);
    });
    storage.recordXpEvent(OWNER, 'session:s1', 40);
    expect(lsGet(EVENTS)).toBeNull();
    expect(getPendingSyncSummary(OWNER).profile).toBe(true);
    expect(await db.sendXpEvents(OWNER)).toEqual({ wholeRow: false });
    expect(server.calls).toEqual([[{ key: 'session:s1', delta: 40 }]]);
    expect(getPendingSyncSummary(OWNER).profile).toBe(false);
  });

  /** Storage full: a write of the events that adds to them throws; one no longer fails. */
  function fillStorage() {
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key.includes('xpEventsPending') && value.length > (localStorage.getItem(key)?.length ?? 0)) {
        throw new Error('QuotaExceededError');
      }
      return setItem.call(this, key, value);
    });
  }

  it('those stored stay when one cannot be stored, and the snapshot carries the total: a reload loses nothing (#378 review)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.rpcMode = 'fail';
    await complete('s1', 40);                               // stored: user 140, its event, the snapshot
    expect(lsGet(PROFILE_PENDING).xp).toBe('bug207c');
    fillStorage();
    await complete('s2', 10);                               // user 150 stored; its event only here
    expect(lsGet(EVENTS).events).toEqual({ 'session:s1': 40 });
    expect(lsGet(PROFILE_PENDING).xp).toBeUndefined();
    vi.mocked(Storage.prototype.setItem).mockRestore();

    // Reload (iOS closing the app), then online.
    vi.resetModules();
    ({ storage, db } = await import('../../pwa/js/storage.js'));
    server.rpcMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(server.calls.at(-1)).toEqual([{ key: 'session:s1', delta: 40 }]);
    expect(server.upserts.at(-1).total_xp).toBe(150);
    expect(server.profile.total_xp).toBe(150);
    expect(storage.getUser().totalXP).toBe(150);
    expect(lsGet(EVENTS)).toBeNull();
  });

  it('a stored one sent meanwhile goes from storage (a reload would add it to a total that holds it)', async () => {
    signedOut();
    storage.recordXpEvent(OWNER, 'session:s1', 40);
    storage.recordXpEvent(OWNER, 'session:s2', 10);
    fillStorage();
    storage.recordXpEvent(OWNER, 'session:s3-long-id', 5);
    expect(lsGet(EVENTS).events).toEqual({ 'session:s1': 40, 'session:s2': 10 });
    signedIn();
    await db.sendXpEvents(OWNER, new Map([['session:s1', 40]]));   // s1 confirmed
    expect(lsGet(EVENTS).events).toEqual({ 'session:s2': 10 });
    expect(getPendingSyncSummary(OWNER).profile).toBe(true);
    await db.sendXpEvents(OWNER);
    expect(server.calls.at(-1)).toEqual([{ key: 'session:s2', delta: 10 }, { key: 'session:s3-long-id', delta: 5 }]);
    expect(server.profile.total_xp).toBe(155);
    expect(lsGet(EVENTS)).toBeNull();
  });

  it('this page\'s uploads leave the total out: another device\'s gains stay (#378 reviews)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.ledger.set('session:b1', 30);
    server.profile.total_xp = 130;                       // another device's +30; this cache 100
    fillStorage();
    await complete('s1', 40);
    await complete('s2', 10);
    server.ledger.set('session:b2', 20);
    server.profile.total_xp += 20;
    await complete('s3', 5);
    expect(server.profile.total_xp).toBe(205);
    expect(server.upserts.map(upsert => upsert.total_xp)).toEqual([undefined, undefined, undefined]);
    expect(lsGet(PROFILE_PENDING)).toBeNull();
  });

  it('...its snapshot in the global key, written over an older one there (BUG-228): the same (BUG-237, #397 review)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    lsSet('profileSyncPending', {
      ownerId: OWNER, value: { id: OWNER, name: 'Alice', totalXP: 100 }, fields: 'pro014e2', xp: 'bug207c',
    });
    server.ledger.set('session:b1', 30);
    server.profile.total_xp = 130;                       // another device's +30; this cache 100
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key.includes('xpEventsPending') || key.includes(PROFILE_PENDING)) throw new Error('QuotaExceededError');
      return setItem.call(this, key, value);
    });
    server.rpcMode = 'fail';
    await complete('s1', 40);                            // in the global key, for a reload
    expect(lsGet('profileSyncPending')).toMatchObject({ replacing: true, value: { totalXP: 140 } });
    expect(lsGet('profileSyncPending').xp).toBeUndefined();
    server.rpcMode = 'ok';
    await complete('s2', 10);
    expect(server.profile.total_xp).toBe(180);
    expect(server.upserts.length).toBeGreaterThan(0);
    expect(server.upserts.map(upsert => upsert.total_xp)).toEqual(server.upserts.map(() => undefined));
  });

  it('two uploads in flight cannot write an older total over a newer one (#378 reviews)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fillStorage();
    const apply = mockRpc.getMockImplementation();
    const late = deferred();
    let calls = 0;
    mockRpc.mockImplementation(async (...args) => {
      const first = calls++ === 0;
      const result = await apply(...args);
      if (first) await late.promise;                     // the first answer is slow
      return result;
    });
    const user = storage.getUser();
    user.totalXP += 40;
    storage.recordXpEvent(OWNER, 'session:s1', 40);
    storage.saveUser({ ...user });
    user.totalXP += 10;
    storage.recordXpEvent(OWNER, 'session:s2', 10);
    storage.saveUser({ ...user });
    for (let i = 0; i < 5; i += 1) await flush();
    late.resolve();
    for (let i = 0; i < 5; i += 1) await flush();
    expect(server.profile.total_xp).toBe(150);
    await db.loadFromRemote(OWNER);
    expect(storage.getUser().totalXP).toBe(150);
  });

  it('the pull of this page sends its older snapshot without the total (#378 reviews)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.rpcMode = 'fail';
    fillStorage();
    await complete('s1', 40);                            // its event only here; the snapshot (140) stored
    expect(lsGet(PROFILE_PENDING).value.totalXP).toBe(140);
    vi.mocked(Storage.prototype.setItem).mockRestore();
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if ((key.includes('xpEventsPending') || key.includes('profileSyncPending'))
        && value.length > (localStorage.getItem(key)?.length ?? 0)) throw new Error('QuotaExceededError');
      return setItem.call(this, key, value);
    });
    await complete('s2', 1000);                          // user 1140 stored; its snapshot (larger) is not
    expect(storage.getUser().totalXP).toBe(1140);
    expect(lsGet(PROFILE_PENDING).value.totalXP).toBe(140);
    server.rpcMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(server.upserts.at(-1)).not.toHaveProperty('total_xp');
    expect(server.profile.total_xp).toBe(1140);
    expect(storage.getUser().totalXP).toBe(1140);
  });

  it('a save over this page\'s own such snapshot: one of its own too (not one carrying an older total)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    fillStorage();
    await complete('s1', 40);
    await complete('s2', 10);                            // over the first one, still stored
    expect(lsGet(PROFILE_PENDING).value.totalXP).toBe(150);
    signedIn();
    server.ledger.set('session:b1', 30);
    server.profile.total_xp += 30;                       // another device's gain meanwhile
    await db.loadFromRemote(OWNER);
    expect(server.upserts.at(-1)).not.toHaveProperty('total_xp');
    expect(server.profile.total_xp).toBe(180);
  });

  it('saveUserAndSync leaves it out too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.ledger.set('session:b1', 30);
    server.profile.total_xp = 130;                       // another device's +30; this cache 100
    fillStorage();
    storage.recordXpEvent(OWNER, 'session:s1', 40);
    expect(await storage.saveUserAndSync({ ...storage.getUser(), totalXP: 140 })).toBe(true);
    expect(server.upserts.at(-1)).not.toHaveProperty('total_xp');
    expect(server.profile.total_xp).toBe(170);
  });

  it('a pull of this page sends a user it could not store as a snapshot without the total too (BUG-245)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.ledger.set('session:b1', 30);
    server.profile.total_xp = 130;                       // another device's +30; this cache 100
    fillKeys(['xpEventsPending', 'profileSyncPending']);
    signedOut();
    storage.recordXpEvent(OWNER, 'session:s1', 40);
    expect(await storage.saveUserAndSync({ ...storage.getUser(), totalXP: 140, name: 'Alice B' })).toBe(false);
    expect(lsGet(PROFILE_PENDING)).toBeNull();           // only the cached user marks it
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.upserts.at(-1)).not.toHaveProperty('total_xp');
    expect(server.profile.total_xp).toBe(170);
    expect(storage.getUser().totalXP).toBe(170);
  });

  it('...the same with its events stored, only the snapshot not: the cached user\'s mark says it leaves the total out (BUG-247)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.ledger.set('session:b1', 30);
    server.profile.total_xp = 130;                       // another device's +30; this cache 100
    fillKeys(['profileSyncPending']);
    signedOut();
    storage.recordXpEvent(OWNER, 'session:s1', 40);      // stored
    expect(await storage.saveUserAndSync({ ...storage.getUser(), totalXP: 140, name: 'Alice B' })).toBe(false);
    expect(lsGet(PROFILE_PENDING)).toBeNull();
    expect(lsGet('user')._syncPending).toBe('bug207c');
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.upserts.at(-1)).toMatchObject({ name: 'Alice B' });
    expect(server.upserts.at(-1)).not.toHaveProperty('total_xp');
    expect(server.profile.total_xp).toBe(170);
    expect(storage.getUser().totalXP).toBe(170);
    expect(storage.getUser()).not.toHaveProperty('_syncPending');
  });

  it('...and after a reload: the mark is stored with the user (BUG-247)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.ledger.set('session:b1', 30);
    server.profile.total_xp = 130;
    fillKeys(['profileSyncPending']);
    signedOut();
    storage.recordXpEvent(OWNER, 'session:s1', 40);
    await storage.saveUserAndSync({ ...storage.getUser(), totalXP: 140 });
    await reload();
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.upserts.at(-1)).not.toHaveProperty('total_xp');
    expect(server.profile.total_xp).toBe(170);
  });

  it('a cached user marked before BUG-247 (true) still sends its total: it may hold gains no event was recorded for', async () => {
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 130, _syncPending: true });
    await db.loadFromRemote(OWNER);
    expect(server.upserts[0].total_xp).toBe(130);
  });

  it('after a reload, a newer snapshot that cannot replace the stored one: once it is sent, the stored one goes; a pull does not send its older total (BUG-246)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.ledger.set('session:b1', 30);
    server.profile.total_xp = 130;
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 130 });
    server.rpcMode = 'fail';
    fillStorage();
    await complete('s9', 40);                            // only in memory: the snapshot (170) holds it
    await reload();                                      // s9's event gone; the stored snapshot carries 170
    vi.mocked(Storage.prototype.setItem).mockRestore();
    expect(lsGet(PROFILE_PENDING).value.totalXP).toBe(170);
    fillKeys(['xpEventsPending', 'profileSyncPending']);
    server.rpcMode = 'ok';
    await complete('s10', 830);                          // 1000: its snapshot is larger, not stored
    expect(server.profile.total_xp).toBe(1000);
    expect(lsGet(PROFILE_PENDING)).toBeNull();
    await db.loadFromRemote(OWNER);
    expect(server.profile.total_xp).toBe(1000);
    expect(storage.getUser().totalXP).toBe(1000);
  });

  it('...its upload failed: the pull sends the newer one in place of the stored one, then that goes (BUG-246)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.ledger.set('session:b1', 30);
    server.profile.total_xp = 130;
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 130 });
    server.rpcMode = 'fail';
    fillStorage();
    await complete('s9', 40);
    await reload();
    vi.mocked(Storage.prototype.setItem).mockRestore();
    fillKeys(['xpEventsPending', 'profileSyncPending']);
    signedOut();                                         // offline meanwhile
    await complete('s10', 830);
    expect(server.upserts).toHaveLength(0);
    signedIn();
    server.rpcMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(server.upserts.map(row => row.total_xp)).toEqual([1000]);
    expect(server.profile.total_xp).toBe(1000);
    expect(lsGet(PROFILE_PENDING)).toBeNull();
  });

  it('an energy snapshot that cannot replace the stored one: once sent, the stored one goes; a pull does not send the older energy (BUG-246)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    storage.saveEnergy({ currentEnergy: 5, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);
    await flush();
    expect(lsGet(`energySyncPending:${OWNER}`).value.currentEnergy).toBe(5);
    signedIn();
    fillKeys(['energySyncPending']);
    storage.saveEnergy({ currentEnergy: 25, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);   // larger: not stored
    await flush();
    await flush();
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([25]);
    expect(lsGet(`energySyncPending:${OWNER}`)).toBeNull();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([25]);
  });

  it('...one stored since in its place (another tab) is what the pull sends, not this page\'s (BUG-246)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 130 });
    server.rpcMode = 'fail';
    fillStorage();
    await complete('s9', 40);
    await reload();
    vi.mocked(Storage.prototype.setItem).mockRestore();
    fillKeys(['xpEventsPending', 'profileSyncPending']);
    signedOut();
    await complete('s10', 830);                          // not stored, not sent
    vi.mocked(Storage.prototype.setItem).mockRestore();
    lsSet(PROFILE_PENDING, {
      ownerId: OWNER, value: { id: OWNER, name: 'Alice T', totalXP: 1000 }, fields: 'pro014e2', xp: 'bug207c',
    });
    signedIn();
    server.rpcMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(server.upserts.at(-1)).toMatchObject({ name: 'Alice T' });
  });

  it('one holding a leaderboard opt-out that cannot be stored stays once the newer one is sent (BUG-246, BUG-227)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // v1.41.17 or earlier: unmarked, isPublic false.
    lsSet(PROFILE_PENDING, { ownerId: OWNER, value: { id: OWNER, name: 'Alice', totalXP: 100, isPublic: false } });
    fillKeys(['profileSyncPending', 'leaderboardOptOutPending']);
    storage.saveUser({ id: OWNER, name: 'Alice Longer', totalXP: 100, isPublic: false });
    await flush();
    await flush();
    expect(server.upserts).toHaveLength(1);
    expect(lsGet(PROFILE_PENDING)).toMatchObject({ value: { name: 'Alice', isPublic: false } });
  });

  it('...its upload failed: the pull sends the newer energy in place of the stored one, then that goes (BUG-246)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    storage.saveEnergy({ currentEnergy: 5, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);
    await flush();
    fillKeys(['energySyncPending']);
    storage.saveEnergy({ currentEnergy: 25, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);   // not stored, not sent
    await flush();
    expect(lsGet(`energySyncPending:${OWNER}`).value.currentEnergy).toBe(5);
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([25]);
    expect(lsGet(`energySyncPending:${OWNER}`)).toBeNull();
  });

  it('...one stored later (space freed), as the stored one was, is what the pull sends (BUG-246)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    storage.saveEnergy({ currentEnergy: 5, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);
    await flush();
    fillKeys(['energySyncPending']);
    storage.saveEnergy({ currentEnergy: 25, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);
    await flush();
    vi.mocked(Storage.prototype.setItem).mockRestore();
    storage.saveEnergy({ currentEnergy: 5, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);   // stored
    await flush();
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([5]);
  });

  it('...one sent while a newer one waits: the stored one stays until that is sent (BUG-246)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const energyKey = `energySyncPending:${OWNER}`;
    signedOut();
    storage.saveEnergy({ currentEnergy: 5, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);
    await flush();
    fillKeys(['energySyncPending']);
    signedIn();
    server.holdEnergy = deferred();
    storage.saveEnergy({ currentEnergy: 25, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);   // on its way
    await flush();
    signedOut();
    storage.saveEnergy({ currentEnergy: 35, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);   // not sent
    await flush();
    server.holdEnergy.resolve();
    server.holdEnergy = null;
    await flush();
    await flush();
    expect(lsGet(energyKey).value.currentEnergy).toBe(5);
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([25, 35]);
    expect(lsGet(energyKey)).toBeNull();
  });

  it('...one written since by another tab stays once this page\'s is sent (BUG-246)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const energyKey = `energySyncPending:${OWNER}`;
    signedOut();
    storage.saveEnergy({ currentEnergy: 5, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);
    await flush();
    fillKeys(['energySyncPending']);
    signedIn();
    server.holdEnergy = deferred();
    storage.saveEnergy({ currentEnergy: 25, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);
    await flush();
    vi.mocked(Storage.prototype.setItem).mockRestore();
    lsSet(energyKey, { ownerId: OWNER, value: { currentEnergy: 45, maxEnergy: 100, lastResetDate: '2026-12-08' } });
    server.holdEnergy.resolve();
    server.holdEnergy = null;
    await flush();
    await flush();
    expect(lsGet(energyKey).value.currentEnergy).toBe(45);
  });

  /**
   * Another tab writes `value` to `key` (null: removes it); this page gets its
   * `storage` event, or, `queued`, the returned function sends it later.
   */
  function writtenByAnotherTab(key, value, { queued = false } = {}) {
    const oldValue = localStorage.getItem(PREFIX + key);
    if (value === null) localStorage.removeItem(PREFIX + key);
    else lsSet(key, value);
    const send = () => window.dispatchEvent(new window.StorageEvent('storage', {
      key: PREFIX + key, oldValue, newValue: value === null ? null : JSON.stringify(value), storageArea: localStorage,
    }));
    if (queued) return send;
    send();
    return null;
  }

  /** Energy 5 stored, then 25 that cannot replace it, not sent: this page holds 25 in its place. */
  async function energyNotStoredOverFive() {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    storage.saveEnergy({ currentEnergy: 5, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);
    await flush();
    const stored = lsGet(`energySyncPending:${OWNER}`);
    fillKeys(['energySyncPending']);
    storage.saveEnergy({ currentEnergy: 25, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);
    await flush();
    vi.mocked(Storage.prototype.setItem).mockRestore();
    return stored;
  }

  it('...another tab wrote one since, then the stored one again (A, B, A): the pull sends that, not this page\'s (BUG-250)', async () => {
    const energyKey = `energySyncPending:${OWNER}`;
    const stored = await energyNotStoredOverFive();
    // Both written before their events reach this page (#382 review: sent one
    // by one, the key read as 3 at the first, a rule reading the key passed).
    const late = [
      writtenByAnotherTab(energyKey, { ...stored, value: { ...stored.value, currentEnergy: 3 } }, { queued: true }),
      writtenByAnotherTab(energyKey, stored, { queued: true }),
    ];
    late.forEach(send => send());
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([5]);
  });

  it('...one removed by another tab (its pull confirmed it), then written again as it was: the same (BUG-250)', async () => {
    const energyKey = `energySyncPending:${OWNER}`;
    const stored = await energyNotStoredOverFive();
    writtenByAnotherTab(energyKey, null);
    writtenByAnotherTab(energyKey, stored);
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([5]);
  });

  it('...the event for the write this page read, arriving after it: the pull still sends this page\'s (BUG-250)', async () => {
    const energyKey = `energySyncPending:${OWNER}`;
    const stored = await energyNotStoredOverFive();
    writtenByAnotherTab(energyKey, stored);
    window.dispatchEvent(new window.StorageEvent('storage', {
      key: `${PREFIX}${PROFILE_PENDING}`, oldValue: JSON.stringify(stored), newValue: null, storageArea: localStorage,
    }));
    // Not this app's: another prefix, as long as this one.
    window.dispatchEvent(new window.StorageEvent('storage', {
      key: `other${energyKey}`, oldValue: JSON.stringify(stored), newValue: null, storageArea: localStorage,
    }));
    // Not localStorage's: sessionStorage's, the same key.
    window.dispatchEvent(new window.StorageEvent('storage', {
      key: PREFIX + energyKey, oldValue: JSON.stringify(stored), newValue: null, storageArea: sessionStorage,
    }));
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([25]);
    expect(lsGet(energyKey)).toBeNull();
  });

  it('...events for that tab\'s writes before this page read the key, arriving after: the pull still sends this page\'s (#382 Codex review)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const energyKey = `energySyncPending:${OWNER}`;
    signedOut();
    storage.saveEnergy({ currentEnergy: 40, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);
    await flush();
    const stored = lsGet(energyKey);
    // That tab: 3, then 5; this page reads 5 before their events reach it.
    const late = [
      writtenByAnotherTab(energyKey, { ...stored, value: { ...stored.value, currentEnergy: 3 } }, { queued: true }),
      writtenByAnotherTab(energyKey, { ...stored, value: { ...stored.value, currentEnergy: 5 } }, { queued: true }),
    ];
    fillKeys(['energySyncPending']);
    storage.saveEnergy({ currentEnergy: 25, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER);   // not stored, not sent
    await flush();
    vi.mocked(Storage.prototype.setItem).mockRestore();
    late.forEach(send => send());
    window.dispatchEvent(new window.StorageEvent('storage', { key: null, storageArea: localStorage }));   // a clear before the read, late too
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([25]);
  });

  it('...another tab only stripped a legacy opt-out from it (a choice made there): this page\'s is still the one sent (BUG-250)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // v1.41.17 or earlier: unmarked, isPublic false.
    lsSet(PROFILE_PENDING, { ownerId: OWNER, value: { id: OWNER, name: 'Alice', totalXP: 100, isPublic: false } });
    const stored = lsGet(PROFILE_PENDING);
    fillKeys(['profileSyncPending']);
    signedOut();
    storage.saveUser({ id: OWNER, name: 'Alice Bobbington', totalXP: 100, isPublic: false });   // not stored, not sent
    await flush();
    vi.mocked(Storage.prototype.setItem).mockRestore();
    // That tab's choice, its record not stored there: the opt-out goes, and so
    // from the snapshots (BUG-236).
    expect(lsGet(`leaderboardOptOutPending:${OWNER}`)).toEqual({ ownerId: OWNER });
    localStorage.removeItem(`${PREFIX}leaderboardOptOutPending:${OWNER}`);
    const { isPublic, ...rest } = stored.value;
    expect(isPublic).toBe(false);
    writtenByAnotherTab(PROFILE_PENDING, { ...stored, value: rest });
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.upserts.at(-1)).toMatchObject({ name: 'Alice Bobbington' });
  });

  it('...another tab cleared storage, then wrote the stored one again: the pull sends that (BUG-250)', async () => {
    const energyKey = `energySyncPending:${OWNER}`;
    const stored = await energyNotStoredOverFive();
    localStorage.clear();
    window.dispatchEvent(new window.StorageEvent('storage', { key: null, newValue: null, storageArea: localStorage }));
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 100 });
    writtenByAnotherTab(energyKey, stored);
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([5]);
  });

  it('...a profile snapshot: another tab wrote one since, then the stored one again: the pull sends that (BUG-250)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    lsSet(PROFILE_PENDING, {
      ownerId: OWNER, value: { id: OWNER, name: 'Alice', totalXP: 100 }, fields: 'pro014e2', xp: 'bug207c',
    });
    const stored = lsGet(PROFILE_PENDING);
    fillKeys(['profileSyncPending']);
    signedOut();
    storage.saveUser({ id: OWNER, name: 'Alice Bobbington', totalXP: 100 });   // not stored, not sent
    await flush();
    vi.mocked(Storage.prototype.setItem).mockRestore();
    writtenByAnotherTab(PROFILE_PENDING, { ...stored, value: { ...stored.value, name: 'Al' } });
    writtenByAnotherTab(PROFILE_PENDING, stored);
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.upserts.at(-1)).toMatchObject({ name: 'Alice' });
  });

  it('a snapshot from before BUG-207C, then events held here: its total goes once, then this page\'s own leave it out (BUG-245)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Its +40 was never an event: only its total holds it.
    lsSet(PROFILE_PENDING, { ownerId: OWNER, value: { id: OWNER, name: 'Alice', totalXP: 140 }, fields: 'pro014e2' });
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 140 });
    fillStorage();
    await complete('s2', 10);
    expect(server.upserts.at(-1).total_xp).toBe(150);
    server.ledger.set('session:b1', 30);
    server.profile.total_xp += 30;                       // another device's gain meanwhile
    await complete('s3', 5);
    expect(server.upserts.at(-1)).not.toHaveProperty('total_xp');
    expect(server.profile.total_xp).toBe(185);
  });

  it('one from before BUG-207C, events held here and offline: each save carries the total on, and the pull sends it (BUG-245)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    lsSet(PROFILE_PENDING, { ownerId: OWNER, value: { id: OWNER, name: 'Alice', totalXP: 140 }, fields: 'pro014e2' });
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 140 });
    server.rpcMode = 'fail';
    fillStorage();
    await complete('s2', 10);
    await complete('s3', 5);
    expect(lsGet(PROFILE_PENDING).xp).toBeUndefined();
    expect(lsGet(PROFILE_PENDING).value.totalXP).toBe(155);
    server.rpcMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(server.profile.total_xp).toBe(155);
    expect(storage.getUser().totalXP).toBe(155);
  });

  it('once they are sent, a later snapshot that cannot be stored leaves its own: still sent without the total', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    fillStorage();
    await complete('s1', 40);                            // its snapshot holds the total, for a reload
    vi.mocked(Storage.prototype.setItem).mockRestore();
    signedIn();
    await db.sendXpEvents(OWNER);                        // sent: nothing held here now
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key.includes('profileSyncPending') && value.length > (localStorage.getItem(key)?.length ?? 0)) {
        throw new Error('QuotaExceededError');
      }
      return setItem.call(this, key, value);
    });
    signedOut();
    storage.saveUser({ ...storage.getUser(), name: 'Alice B' });   // marked: larger, not stored
    await flush();
    expect(lsGet(PROFILE_PENDING).xp).toBeUndefined();
    signedIn();
    server.ledger.set('session:b1', 30);
    server.profile.total_xp += 30;                       // another device's gain meanwhile
    await db.loadFromRemote(OWNER);
    expect(server.upserts.at(-1)).not.toHaveProperty('total_xp');
    expect(server.profile.total_xp).toBe(170);
  });

  it('if even that write fails, this page passes the sent one over', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    storage.recordXpEvent(OWNER, 'session:s1', 40);
    storage.recordXpEvent(OWNER, 'session:s2', 10);
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key.includes('xpEventsPending')) throw new Error('QuotaExceededError');
      return setItem.call(this, key, value);
    });
    storage.recordXpEvent(OWNER, 'session:s3', 5);
    signedIn();
    await db.sendXpEvents(OWNER, new Map([['session:s1', 40]]));
    expect(lsGet(EVENTS).events).toEqual({ 'session:s1': 40, 'session:s2': 10 });   // as stored
    await db.sendXpEvents(OWNER);
    expect(server.calls.at(-1)).toEqual([{ key: 'session:s2', delta: 10 }, { key: 'session:s3', delta: 5 }]);
    expect(server.profile.total_xp).toBe(155);
  });
});

describe('BUG-207C: until 021 is applied (PGRST202)', () => {
  it('the upload carries the total; the events it holds go; this page does not ask again', async () => {
    server.rpcMode = 'missing';
    await complete('s1', 40);
    expect(server.upserts).toHaveLength(1);
    expect(server.upserts[0].total_xp).toBe(140);
    expect(lsGet(EVENTS)).toBeNull();
    expect(server.calls).toHaveLength(1);

    await complete('s2', 10);
    expect(server.calls).toHaveLength(1);
    expect(server.upserts[1].total_xp).toBe(150);
    expect(lsGet(EVENTS)).toBeNull();
  });

  it('a pull writes the server\'s total, as before', async () => {
    server.rpcMode = 'missing';
    await complete('s1', 40);
    server.profile.total_xp = 175;   // another device's whole row
    await db.loadFromRemote(OWNER);
    expect(storage.getUser().totalXP).toBe(175);
  });

  it('a page opened later asks again (021 applied meanwhile)', async () => {
    server.rpcMode = 'missing';
    await complete('s1', 40);
    vi.resetModules();
    ({ storage, db } = await import('../../pwa/js/storage.js'));
    server.rpcMode = 'ok';
    await complete('s2', 10);
    expect(server.calls).toHaveLength(2);
    expect(server.upserts.at(-1)).not.toHaveProperty('total_xp');
    expect(server.profile.total_xp).toBe(150);
  });
});

describe('BUG-207C: no profile row (P0002)', () => {
  it('the whole row is uploaded (it creates it), its events go; the next upload calls again', async () => {
    server.rpcMode = 'noProfile';
    await complete('s1', 40);
    expect(server.upserts[0].total_xp).toBe(140);
    expect(lsGet(EVENTS)).toBeNull();
    server.rpcMode = 'ok';
    await complete('s2', 10);
    expect(server.calls).toHaveLength(2);
    expect(server.upserts[1]).not.toHaveProperty('total_xp');
  });
});

describe('BUG-207C: a profile snapshot written before XP went as events', () => {
  const legacySnapshot = totalXP => ({
    ownerId: OWNER, value: { id: OWNER, name: 'Alice', totalXP }, fields: 'pro014e2',
  });

  it('its pull upload carries its total (it holds gains no event was recorded for)', async () => {
    lsSet(PROFILE_PENDING, legacySnapshot(130));
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 130, _syncPending: true });
    await db.loadFromRemote(OWNER);
    expect(server.upserts[0].total_xp).toBe(130);
    expect(lsGet(PROFILE_PENDING)).toBeNull();
    expect(storage.getUser().totalXP).toBe(130);
  });

  it('a save before it is sent keeps the mark: the next upload still carries the total; then the mark goes', async () => {
    lsSet(PROFILE_PENDING, legacySnapshot(130));
    signedOut();
    storage.saveUser({ id: OWNER, name: 'Alice B', totalXP: 130 });
    await flush();
    expect(lsGet(PROFILE_PENDING).xp).toBeUndefined();

    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.upserts[0]).toMatchObject({ name: 'Alice B', total_xp: 130 });
    expect(lsGet(PROFILE_PENDING)).toBeNull();

    signedOut();
    storage.saveUser({ ...storage.getUser(), name: 'Alice C' });
    await flush();
    expect(lsGet(PROFILE_PENDING).xp).toBe('bug207c');
  });

  it('a save online sends it with its total (#378 review)', async () => {
    lsSet(PROFILE_PENDING, legacySnapshot(130));
    storage.saveUser({ id: OWNER, name: 'Alice', totalXP: 130 });
    await flush();
    await flush();
    expect(server.upserts).toHaveLength(1);
    expect(server.upserts[0].total_xp).toBe(130);
  });

  it('one in the v1.21 global key: a save keeps the mark off too (#378 review)', async () => {
    signedOut();
    lsSet('profileSyncPending', { ownerId: OWNER, value: { id: OWNER, name: 'Alice', totalXP: 130 } });
    storage.saveUser({ id: OWNER, name: 'Alice B', totalXP: 130 });
    await flush();
    expect(lsGet(PROFILE_PENDING).xp).toBeUndefined();
  });

  it('events recorded with it go first; the row then sets the total it holds', async () => {
    lsSet(PROFILE_PENDING, legacySnapshot(170));
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 170, _syncPending: true });
    storage.recordXpEvent(OWNER, 'session:s1', 40);
    await db.loadFromRemote(OWNER);
    expect(server.calls).toEqual([[{ key: 'session:s1', delta: 40 }]]);
    expect(server.upserts[0].total_xp).toBe(170);
    expect(server.profile.total_xp).toBe(170);
    expect(lsGet(EVENTS)).toBeNull();
  });
});

describe('BUG-207C: the total a pull writes', () => {
  it('the server\'s, with the events recorded while it ran and not yet sent', async () => {
    server.profile.total_xp = 300;
    server.holdQuery = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    storage.recordXpEvent(OWNER, 'session:s1', 40);   // its upload not sent yet
    server.holdQuery.resolve();
    await pull;
    expect(storage.getUser().totalXP).toBe(340);
    expect(lsGet(EVENTS).events).toEqual({ 'session:s1': 40 });
  });

  it('never below 0 (as the server, which stops there)', async () => {
    server.profile.total_xp = 10;
    server.holdQuery = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    storage.recordXpEvent(OWNER, 'undo:s1', -40);
    server.holdQuery.resolve();
    await pull;
    expect(storage.getUser().totalXP).toBe(0);
  });

  it('the cache\'s, when a call this page sent before the queries still runs (applied or not, its events still wait)', async () => {
    // The pull's pushes run first (here its energy); a completion meanwhile
    // sends its event, applied by the server before the pull reads, its answer
    // not back when the pull writes.
    lsSet(`energySyncPending:${OWNER}`, { ownerId: OWNER, value: { currentEnergy: 70, maxEnergy: 100, lastResetDate: '2026-12-08' } });
    server.profile.total_xp = 300;
    server.holdEnergy = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.energyPushing).toBe(true));
    server.holdRpc = deferred();
    await complete('s1', 40);                            // cache 140; server 340, the answer held
    expect(server.profile.total_xp).toBe(340);
    server.holdEnergy.resolve();
    await pull;
    expect(storage.getUser().totalXP).toBe(140);       // not 340 + the 40 still waiting
    server.holdRpc.resolve();
    await flush();
    await db.loadFromRemote(OWNER);
    expect(storage.getUser().totalXP).toBe(340);
  });

  it('the cache\'s, when a call sent before the queries is answered while they run (#378 review)', async () => {
    // As above, but the server applies the events only after the query read
    // the total: the answer, back before the pull writes, has left the event
    // gone from those waiting.
    lsSet(`energySyncPending:${OWNER}`, { ownerId: OWNER, value: { currentEnergy: 70, maxEnergy: 100, lastResetDate: '2026-12-08' } });
    server.profile.total_xp = 300;
    server.holdEnergy = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.energyPushing).toBe(true));
    const gate = deferred();
    const apply = mockRpc.getMockImplementation();
    mockRpc.mockImplementationOnce(async (...args) => { await gate.promise; return apply(...args); });
    server.holdQuery = deferred();
    await complete('s1', 40);                            // cache 140; the call waits, not applied
    server.holdEnergy.resolve();
    await vi.waitFor(() => expect(server.queried).toBe(true));   // read 300
    gate.resolve();                                      // applied (340) and answered
    await flush();
    await flush();
    expect(lsGet(EVENTS)).toBeNull();
    server.holdQuery.resolve();
    await pull;
    expect(storage.getUser().totalXP).toBe(140);       // not 300, without the 40
  });

  it('the cache\'s, when this page sent events while it ran (the answer may or may not have them)', async () => {
    server.profile.total_xp = 300;
    server.holdQuery = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));
    await complete('s1', 40);                            // cache 140, sent: server 340
    server.holdQuery.resolve();
    await pull;
    expect(storage.getUser().totalXP).toBe(140);
    // The next pull brings the other devices' gains.
    await db.loadFromRemote(OWNER);
    expect(storage.getUser().totalXP).toBe(340);
  });

  it('events waiting when it starts are sent before it reads', async () => {
    signedOut();
    storage.recordXpEvent(OWNER, 'session:s1', 40);
    signedIn();
    server.profile.total_xp = 300;
    await db.loadFromRemote(OWNER);
    expect(server.calls).toEqual([[{ key: 'session:s1', delta: 40 }]]);
    expect(storage.getUser().totalXP).toBe(340);
    expect(lsGet(EVENTS)).toBeNull();
  });

  it('events that cannot be sent stop the pull (it would read a total without them)', async () => {
    server.rpcMode = 'fail';
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    storage.recordXpEvent(OWNER, 'session:s1', 40);
    await expect(db.loadFromRemote(OWNER)).rejects.toBeTruthy();
    expect(server.queried).toBe(false);
    expect(lsGet(EVENTS).events).toEqual({ 'session:s1': 40 });
    expect(warn).toHaveBeenCalled();
  });
});

describe('BUG-207C: an undo replayed from the deletion log', () => {
  it('records its event as the undo did (xpDelta), or from the session', () => {
    // s1: the undo had removed it from the cache before it stopped.
    lsSet('sessions', [{ id: 's2', finalXP: 25 }]);
    recordSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { targetTotalXP: 60, targetEnergyCurrent: 50, xpDelta: -40 });
    recordSessionDeletion(OWNER, 's2', '2026-12-08T10:01:00.000Z');
    recoverPendingSessionDeletions(OWNER);
    expect(lsGet(EVENTS).events).toEqual({ 'undo:s1': -40, 'undo:s2': -25 });
  });

  it('an undo journaled before BUG-207C, its session gone: no event, no total; the gains since stay (#378 reviews)', async () => {
    // The undo saved the user (100) and its upload was confirmed; its log's
    // checkpoint could not be stored (storage full), so each launch replays
    // it. Gains since: +40 here (an event), +30 on another device.
    server.profile.total_xp = 170;
    server.ledger.set('session:s9', 40);
    server.ledger.set('session:b1', 30);
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 140 });
    lsSet('sessions', []);
    recordSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50 });
    recoverPendingSessionDeletions(OWNER);
    expect(lsGet(EVENTS)).toBeNull();
    expect(lsGet(PROFILE_PENDING).xp).toBe('bug207c');
    await db.loadFromRemote(OWNER);
    expect(server.upserts[0]).not.toHaveProperty('total_xp');
    expect(server.profile.total_xp).toBe(170);
    expect(storage.getUser().totalXP).toBe(170);
  });

  it('after a reload over this page\'s snapshot, its session gone: the gains since stay (BUG-245)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.ledger.set('session:b1', 30);
    server.profile.total_xp = 130;
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 130 });
    // An undo before BUG-207C (its target 100); its checkpoint never stored.
    recordSessionDeletion(OWNER, 's0', '2026-12-01T10:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50 });
    server.rpcMode = 'fail';
    fillKeys(['xpEventsPending']);
    await complete('s9', 40);                            // its event only here: the snapshot (170) holds it
    await reload();
    recoverPendingSessionDeletions(OWNER);               // app.js, at launch
    expect(storage.getUser().totalXP).toBe(170);
    server.rpcMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(server.profile.total_xp).toBe(170);
    expect(storage.getUser().totalXP).toBe(170);
  });

  it('the same with one written by BUG-207C: its event counts once, the gains since stay (BUG-245)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.ledger.set('session:s0', 40);
    server.ledger.set('undo:s0', -40);
    server.ledger.set('session:b1', 30);
    server.profile.total_xp = 130;
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 130 });
    recordSessionDeletion(OWNER, 's0', '2026-12-01T10:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50, xpDelta: -40 });
    server.rpcMode = 'fail';
    fillKeys(['xpEventsPending']);
    await complete('s9', 40);
    await reload();
    recoverPendingSessionDeletions(OWNER);
    server.rpcMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(server.profile.total_xp).toBe(170);
    expect(storage.getUser().totalXP).toBe(170);
  });

  it('one from before BUG-207C that stopped before it saved the user, its session gone: its XP stays (the exception, BUG-245)', async () => {
    // Its session was taken out of the cache, then a write threw: the user was
    // never saved and nothing says so. Setting it back to the target here went
    // over every gain since a reload; this rare case keeps the undone XP.
    server.profile.total_xp = 140;
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 140 });
    lsSet('sessions', []);
    recordSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50 });
    recoverPendingSessionDeletions(OWNER);
    expect(storage.getUser().totalXP).toBe(140);
    await db.loadFromRemote(OWNER);
    expect(server.profile.total_xp).toBe(140);
  });

  it('settled with storage full: the log\'s write fits, and the next launch replays nothing (BUG-244)', async () => {
    lsSet('sessions', []);
    lsSet('energy', { currentEnergy: 80, maxEnergy: 100, lastResetDate: '2026-12-08' });
    recordSessionDeletion(OWNER, 's0', '2026-12-01T10:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50 });
    fillKeys(['session-deletion-log']);
    expect(recoverPendingSessionDeletions(OWNER).settledIds).toEqual(['s0']);
    expect(lsGet('energy').currentEnergy).toBe(50);
    lsSet('energy', { currentEnergy: 70, maxEnergy: 100, lastResetDate: '2026-12-08' });   // used since
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 160 });                             // gained since
    await reload();
    expect(recoverPendingSessionDeletions(OWNER)).toEqual({ recoveredIds: [], settledIds: [] });
    expect(lsGet('energy').currentEnergy).toBe(70);
    expect(storage.getUser().totalXP).toBe(160);
  });

  it('its event only in memory (storage full): the entry waits, a reload replays it, and the undo counts (#379 review)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.ledger.set('session:s1', 40);
    server.profile.total_xp = 140;
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 100 });   // the undo saved the user, then stopped
    lsSet('sessions', []);
    recordSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50, xpDelta: -40 });
    fillKeys(['xpEventsPending', 'profileSyncPending']);
    expect(recoverPendingSessionDeletions(OWNER).settledIds).toEqual([]);
    await reload();                                      // offline meanwhile: not sent
    vi.mocked(Storage.prototype.setItem).mockRestore();
    expect(recoverPendingSessionDeletions(OWNER).settledIds).toEqual(['s1']);
    await db.loadFromRemote(OWNER);
    expect(server.profile.total_xp).toBe(100);
    expect(storage.getUser().totalXP).toBe(100);
  });

  it('...once the server confirms it in this page, the entry settles: the next launch replays nothing (#379 review)', async () => {
    server.ledger.set('session:s1', 40);
    server.profile.total_xp = 140;
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 100 });
    lsSet('sessions', []);
    lsSet('energy', { currentEnergy: 80, maxEnergy: 100, lastResetDate: '2026-12-08' });
    recordSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50, xpDelta: -40 });
    fillKeys(['xpEventsPending']);
    expect(recoverPendingSessionDeletions(OWNER).settledIds).toEqual([]);
    await db.sendXpEvents(OWNER);
    expect(server.profile.total_xp).toBe(100);
    lsSet('energy', { currentEnergy: 70, maxEnergy: 100, lastResetDate: '2026-12-08' });   // used since
    await reload();
    expect(recoverPendingSessionDeletions(OWNER)).toEqual({ recoveredIds: [], settledIds: [] });
    expect(lsGet('energy').currentEnergy).toBe(70);
  });

  it('...meanwhile the entry keeps that event alone: a reload does not set the energy back (BUG-248)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.ledger.set('session:s1', 40);
    server.profile.total_xp = 140;
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 100 });
    lsSet('sessions', []);
    lsSet('energy', { currentEnergy: 50, maxEnergy: 100, lastResetDate: '2026-12-08' });
    recordSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50, xpDelta: -40 });
    fillKeys(['xpEventsPending']);
    expect(recoverPendingSessionDeletions(OWNER).settledIds).toEqual([]);
    expect(loadSessionDeletionLog(OWNER).s1).toMatchObject({ localSettledAt: null, recovery: { applied: true, xpDelta: -40 } });
    lsSet('energy', { currentEnergy: 30, maxEnergy: 100, lastResetDate: '2026-12-08' });   // used since
    await reload();
    expect(recoverPendingSessionDeletions(OWNER).recoveredIds).toEqual(['s1']);   // its event, again
    await reload();
    recoverPendingSessionDeletions(OWNER);
    expect(lsGet('energy').currentEnergy).toBe(30);
    expect(storage.getUser().totalXP).toBe(100);
    vi.mocked(Storage.prototype.setItem).mockRestore();
    await db.loadFromRemote(OWNER);
    expect(server.profile.total_xp).toBe(100);
    expect(loadSessionDeletionLog(OWNER).s1.localSettledAt).toEqual(expect.any(String));
  });

  it('...its Session back meanwhile (a pull before the server deleted it): dropped, its XP not taken again, no snapshot written (BUG-248)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 100 });
    lsSet('sessions', []);
    lsSet('energy', { currentEnergy: 50, maxEnergy: 100, lastResetDate: '2026-12-08' });
    recordSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50, xpDelta: -40 });
    fillKeys(['xpEventsPending']);
    recoverPendingSessionDeletions(OWNER);
    expect(loadSessionDeletionLog(OWNER).s1.recovery).toEqual({ applied: true, xpDelta: -40 });
    vi.mocked(Storage.prototype.setItem).mockRestore();
    lsSet('sessions', [{ id: 's1', finalXP: 40 }]);      // back from the server
    lsSet('energy', { currentEnergy: 30, maxEnergy: 100, lastResetDate: '2026-12-08' });   // used since
    for (const key of [PROFILE_PENDING, `energySyncPending:${OWNER}`, `energySavedHere:${OWNER}`]) {
      localStorage.removeItem(PREFIX + key);             // sent, as a sync would
    }
    await reload();
    expect(recoverPendingSessionDeletions(OWNER)).toEqual({ recoveredIds: ['s1'], settledIds: ['s1'] });
    expect(lsGet('sessions')).toEqual([]);
    expect(storage.getUser().totalXP).toBe(100);
    expect(lsGet('energy').currentEnergy).toBe(30);
    expect(lsGet(EVENTS).events).toEqual({ 'undo:s1': -40 });
    // Nothing of its own to send: a snapshot here would push this device's
    // profile and energy over newer ones from another.
    expect(lsGet(PROFILE_PENDING)).toBeNull();
    expect(lsGet(`energySyncPending:${OWNER}`)).toBeNull();
    expect(lsGet(`energySavedHere:${OWNER}`)).toBeNull();
  });

  it('the undo\'s list that cannot be stored (storage full): the entry keeps its event alone and stays once the cloud confirms; the next launch drops the Session there, then settles (#380 review)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const s1 = { id: 's1', taskName: 'a', finalXP: 40 };
    const s2 = { id: 's2', taskName: 'a much longer task name than the first', finalXP: 10 };
    lsSet('sessions', [s1]);
    lsSet('energy', { currentEnergy: 30, maxEnergy: 100, lastResetDate: '2026-12-08' });
    storage.getSessions({ forPage: true });
    fillKeys(['yoyo_sessions']);
    expect(storage.saveSessions([s1, s2], OWNER)).toBe(false);   // completed while full: not in the cache
    // The undo, as sessionFlow makes it.
    recordSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { targetTotalXP: 70, targetEnergyCurrent: 50, xpDelta: -40 });
    storage.recordXpEvent(OWNER, 'undo:s1', -40);
    expect(storage.saveSessions([s2], OWNER)).toBe(false);
    expect(lsGet('sessions').map(session => session.id)).toEqual(['s1']);
    expect(storage.saveUser({ id: OWNER, name: 'Alice', totalXP: 70 })).toBe(true);
    expect(storage.saveEnergy({ currentEnergy: 50, maxEnergy: 100, lastResetDate: '2026-12-08' }, OWNER)).toBe(true);
    expect(storage.settleSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { sessionsStored: false })).toBe(false);
    expect(loadSessionDeletionLog(OWNER).s1).toMatchObject({ localSettledAt: null, recovery: { applied: true, xpDelta: -40 } });
    expect(clearSessionDeletion(OWNER, 's1', { onlySettled: true })).toBe(false);   // the cloud confirms
    expect(storage.getSessions().map(session => session.id)).toEqual([]);
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 85 });   // gained since
    lsSet('energy', { currentEnergy: 20, maxEnergy: 100, lastResetDate: '2026-12-08' });   // used since
    await reload();
    vi.mocked(Storage.prototype.setItem).mockRestore();
    expect(recoverPendingSessionDeletions(OWNER)).toEqual({ recoveredIds: ['s1'], settledIds: ['s1'] });
    expect(lsGet('sessions')).toEqual([]);
    expect(storage.getUser().totalXP).toBe(85);
    expect(lsGet('energy').currentEnergy).toBe(20);
    expect(clearSessionDeletion(OWNER, 's1', { onlySettled: true })).toBe(true);
    expect(storage.getSessions()).toEqual([]);
  });

  it('...its event only in memory too: once the server confirms the event, the entry still waits for the list (#380 review)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const s1 = { id: 's1', taskName: 'a', finalXP: 40 };
    const s2 = { id: 's2', taskName: 'a much longer task name than the first', finalXP: 10 };
    server.ledger.set('session:s1', 40);
    server.profile.total_xp = 140;
    lsSet('sessions', [s1]);
    storage.getSessions({ forPage: true });
    fillKeys(['yoyo_sessions', 'xpEventsPending']);
    storage.saveSessions([s1, s2], OWNER);
    recordSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50, xpDelta: -40 });
    storage.recordXpEvent(OWNER, 'undo:s1', -40);        // only in memory
    expect(storage.saveSessions([s2], OWNER)).toBe(false);
    expect(storage.settleSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { sessionsStored: false })).toBe(false);
    await db.sendXpEvents(OWNER);
    expect(server.profile.total_xp).toBe(100);
    expect(loadSessionDeletionLog(OWNER).s1).toMatchObject({ localSettledAt: null, recovery: { applied: true, xpDelta: -40 } });
  });

  it('one from before BUG-207C keeps the event its Session gave: replayed once the Session is gone (BUG-248)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    server.ledger.set('session:s1', 40);
    server.profile.total_xp = 140;
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 140 });   // it stopped before it saved the user
    lsSet('sessions', [{ id: 's1', finalXP: 40 }]);
    recordSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50 });
    fillKeys(['xpEventsPending']);
    recoverPendingSessionDeletions(OWNER);
    expect(storage.getUser().totalXP).toBe(100);
    expect(loadSessionDeletionLog(OWNER).s1.recovery).toEqual({ applied: true, xpDelta: -40 });
    await reload();                                      // the event only in memory: gone
    vi.mocked(Storage.prototype.setItem).mockRestore();
    expect(recoverPendingSessionDeletions(OWNER).settledIds).toEqual(['s1']);
    await db.loadFromRemote(OWNER);
    expect(server.profile.total_xp).toBe(100);
    expect(storage.getUser().totalXP).toBe(100);
  });

  it('its event stored before storage filled: settled at once', () => {
    lsSet('sessions', []);
    recordSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50, xpDelta: -40 });
    storage.recordXpEvent(OWNER, 'undo:s1', -40);        // stored, by the undo
    fillKeys(['xpEventsPending']);
    storage.recordXpEvent(OWNER, 'session:s2', 10);      // not stored: this page now holds them all
    expect(recoverPendingSessionDeletions(OWNER).settledIds).toEqual(['s1']);
  });

  it('a write that fails (storage full) leaves the entry unsettled: its targets replay once it fits (#379 review)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    lsSet('sessions', []);
    lsSet('energy', { currentEnergy: 5, maxEnergy: 100, lastResetDate: '2026-12-08' });
    recordSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 25 });
    fillKeys(['yoyo_energy']);                           // 25 is one digit longer: not stored
    expect(recoverPendingSessionDeletions(OWNER).settledIds).toEqual([]);
    expect(lsGet('energy').currentEnergy).toBe(5);
    vi.mocked(Storage.prototype.setItem).mockRestore();
    await reload();
    expect(recoverPendingSessionDeletions(OWNER).settledIds).toEqual(['s1']);
    expect(lsGet('energy').currentEnergy).toBe(25);
  });

  it('one with its event: the snapshot leaves the total out', () => {
    lsSet('sessions', []);
    recordSessionDeletion(OWNER, 's1', '2026-12-08T10:00:00.000Z', { targetTotalXP: 60, targetEnergyCurrent: 50, xpDelta: -40 });
    recoverPendingSessionDeletions(OWNER);
    expect(lsGet(PROFILE_PENDING).xp).toBe('bug207c');
  });
});

describe('BUG-207C: a dev override backup (PRO-014Q)', () => {
  it('no event is recorded while it exists: resetting it discards the XP gained meanwhile (#378 review)', async () => {
    localStorage.setItem('orbit_dev_backup', JSON.stringify({ id: OWNER, name: 'Alice', totalXP: 100 }));
    await complete('s1', 40);
    expect(lsGet(EVENTS)).toBeNull();
    expect(server.calls).toEqual([]);
    storage.discardDevSimulation();
    await db.loadFromRemote(OWNER);
    expect(server.calls).toEqual([]);
    expect(server.profile.total_xp).toBe(100);
    expect(storage.getUser().totalXP).toBe(100);
  });
});
