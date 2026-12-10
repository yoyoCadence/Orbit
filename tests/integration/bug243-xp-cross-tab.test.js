// @vitest-environment jsdom
/**
 * BUG-243: two pages (tabs) of one browser share the XP events waiting
 * (localStorage), not their calls. A call holds the owner's lock (Web Locks)
 * from its first call to its last answer, and a pull holds it, shared, from
 * its queries to their answers: another page's call applied, its answer not
 * back, is no longer counted twice by a pull here; nor one applied after the
 * queries read, answered before the pull writes, left out.
 * Two copies of the real storage.js share jsdom's localStorage and a fake
 * Web Locks (jsdom has none); the Supabase client is faked, its RPC applying
 * the events as 021 does (each key once per account).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn());
const mockFrom = vi.hoisted(() => vi.fn());
const mockRpc = vi.hoisted(() => vi.fn());
const mockStorageFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, rpc: mockRpc, storage: { from: mockStorageFrom } },
}));

const PREFIX = 'yoyo_';
const OWNER = 'user-abc';
const EVENTS = `xpEventsPending:${OWNER}`;
const LOCK = `orbit-xp-events:${OWNER}`;
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

/**
 * Web Locks as the spec has them, for one window: requests per name granted
 * in order, shared ones together; a waiting one aborted by its signal.
 */
function installLocks() {
  const names = new Map();
  const state = name => {
    if (!names.has(name)) names.set(name, { held: [], waiting: [] });
    return names.get(name);
  };
  const pump = name => {
    const lock = state(name);
    while (lock.waiting.length) {
      const next = lock.waiting[0];
      const free = next.mode === 'shared' ? lock.held.every(mode => mode === 'shared') : !lock.held.length;
      if (!free) return;
      lock.waiting.shift();
      next.grant();
    }
  };
  const locks = {
    request(name, options, callback) {
      if (typeof options === 'function') [callback, options] = [options, {}];
      const mode = options.mode ?? 'exclusive';
      const lock = state(name);
      return new Promise((resolve, reject) => {
        if (options.signal?.aborted) {
          reject(new window.DOMException('The request was aborted.', 'AbortError'));
          return;
        }
        const entry = { mode };
        const abort = () => {
          const at = lock.waiting.indexOf(entry);
          if (at < 0) return;
          lock.waiting.splice(at, 1);
          reject(new window.DOMException('The request was aborted.', 'AbortError'));
          pump(name);
        };
        options.signal?.addEventListener('abort', abort, { once: true });
        entry.grant = () => {
          options.signal?.removeEventListener('abort', abort);
          lock.held.push(mode);
          const release = () => {
            lock.held.splice(lock.held.indexOf(mode), 1);
            pump(name);
          };
          Promise.resolve()
            .then(() => callback({ name, mode }))
            .then(value => { release(); resolve(value); }, error => { release(); reject(error); });
        };
        lock.waiting.push(entry);
        pump(name);
      });
    },
  };
  Object.defineProperty(window.navigator, 'locks', { value: locks, configurable: true });
  return { held: name => [...state(name).held], waiting: name => state(name).waiting.length };
}

/**
 * profiles (one row), the RPC, and empty tasks/sessions/energy. `holdQuery`:
 * a deferred the profile query waits for once it has read the row; `holdRpc`:
 * one each RPC waits for once it has applied its events; `holdEnergy`: one
 * the energy upload waits for; `holdAvatar`: one the avatar's URL waits for.
 * `rpcMode` 'lost': the events applied, the answer an error (BUG-252);
 * `refused`: keys the RPC refuses (rejected).
 */
function makeServer({ total = 100 } = {}) {
  const server = {
    profile: { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: total, created_at: '2026-01-01' },
    ledger: new Map(), calls: [], queries: 0, rpcMode: 'ok', queryFails: false, refused: new Set(),
    holdQuery: null, holdRpc: null, holdEnergy: null, holdAvatar: null, energyPushing: false, avatarAsked: false,
  };
  mockRpc.mockImplementation(async (fn, { events }) => {
    expect(fn).toBe('apply_xp_events');
    server.calls.push(events.map(e => ({ ...e })));
    if (server.rpcMode === 'fail') return { data: null, error: { message: 'TypeError: Failed to fetch' } };
    let sum = 0;
    const counts = { applied: 0, duplicates: 0, rejected: 0 };
    for (const { key, delta } of events) {
      if (server.refused.has(key)) counts.rejected += 1;
      else if (server.ledger.has(key)) counts.duplicates += 1;
      else {
        server.ledger.set(key, delta);
        sum += delta;
        counts.applied += 1;
      }
    }
    server.profile.total_xp = Math.max(0, server.profile.total_xp + sum);
    if (server.holdRpc) await server.holdRpc.promise;
    if (server.rpcMode === 'lost') return { data: null, error: { message: 'TypeError: Failed to fetch' } };
    return { data: [{ total_xp: server.profile.total_xp, ...counts }], error: null };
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
        server.queries += 1;
        if (server.holdQuery) await server.holdQuery.promise;
        if (server.queryFails) return { data: null, error: { message: 'TypeError: Failed to fetch' } };
        return { data: read, error: null };
      },
      upsert: async payload => {
        if (name === 'profiles') server.profile = { ...server.profile, ...payload };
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
  mockStorageFrom.mockImplementation(() => ({
    createSignedUrl: async path => {
      server.avatarAsked = true;
      if (server.holdAvatar) await server.holdAvatar.promise;
      return { data: { signedUrl: `https://cdn.test/${path}` }, error: null };
    },
  }));
  return server;
}

/** A page of the app: its own copy of storage.js. */
async function openTab() {
  vi.resetModules();
  return import('../../pwa/js/storage.js');
}

let locks;
let server;
let tabA;
let tabB;

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
  locks = installLocks();
  server = makeServer();
  lsSet('user', { id: OWNER, name: 'Alice', totalXP: 100 });
  tabA = await openTab();
  tabB = await openTab();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete window.navigator.locks;
});

/** Tab A's pull, held before its queries (by its energy upload); `{ pull }`, not awaited. */
async function pullHeldBeforeQueries() {
  lsSet(`energySyncPending:${OWNER}`, { ownerId: OWNER, value: { currentEnergy: 70, maxEnergy: 100, lastResetDate: '2026-12-08' } });
  server.holdEnergy = deferred();
  const pull = tabA.db.loadFromRemote(OWNER);
  await vi.waitFor(() => expect(server.energyPushing).toBe(true));
  return { pull };
}

/** BUG-252: tab A's pull, its queries answered, held before it writes (by the avatar's URL); `{ pull }`. */
async function pullAnsweredNotWritten() {
  server.profile.avatar_url = `${OWNER}/avatar.jpg`;
  server.holdAvatar = deferred();
  const pull = tabA.db.loadFromRemote(OWNER);
  await vi.waitFor(() => expect(server.avatarAsked).toBe(true));
  return { pull };
}

/** BUG-252: tab B's call without the lock (a page on the version before BUG-243): `sendXpEvents`'s promise, its call made. */
async function callWithoutLock() {
  const { request } = window.navigator.locks;
  window.navigator.locks.request = () => Promise.reject(new window.DOMException('An older page', 'SecurityError'));
  const sending = tabB.db.sendXpEvents(OWNER);
  await vi.waitFor(() => expect(server.calls.length).toBeGreaterThan(0));
  window.navigator.locks.request = request;
  return sending;
}

describe('BUG-243: a pull and another page\'s call for the same events', () => {
  it('a call applied, its answer not back: the pull waits for it, then counts its events once', async () => {
    const { pull } = await pullHeldBeforeQueries();
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);   // after the pull's own sends
    server.holdRpc = deferred();
    const sending = tabB.db.sendXpEvents(OWNER);
    await vi.waitFor(() => expect(server.profile.total_xp).toBe(140));   // applied, answer held
    server.holdEnergy.resolve();
    await flush();
    await flush();
    expect(server.queries).toBe(0);                       // not while the call runs
    expect(locks.waiting(LOCK)).toBe(1);
    server.holdRpc.resolve();
    expect(await sending).toEqual({ wholeRow: false });
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(140);    // not 140 + the 40 still waiting
    expect(lsGet(EVENTS)).toBeNull();
    expect(server.calls).toEqual([[{ key: 'session:s1', delta: 40 }]]);
  });

  it('a call made while the queries run waits for their answers; sent before the pull writes, its events still count', async () => {
    server.profile.avatar_url = `${OWNER}/avatar.jpg`;
    server.holdQuery = deferred();
    server.holdAvatar = deferred();
    const pull = tabA.db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queries).toBe(1));   // read 100
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    const sending = tabB.db.sendXpEvents(OWNER);
    await flush();
    await flush();
    expect(server.calls).toEqual([]);                     // not while the queries run
    server.holdQuery.resolve();
    expect(await sending).toEqual({ wholeRow: false });  // sent once they are answered
    expect(server.profile.total_xp).toBe(140);
    expect(lsGet(EVENTS)).toBeNull();
    await vi.waitFor(() => expect(server.avatarAsked).toBe(true));
    server.holdAvatar.resolve();                          // the pull writes only now
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(140);    // not the 100 it read, without the 40
  });

  it('this page\'s own call during its pull\'s queries waits for them, then goes (no deadlock)', async () => {
    server.holdQuery = deferred();
    const pull = tabA.db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queries).toBe(1));
    tabA.storage.recordXpEvent(OWNER, 'session:s1', 40);
    tabA.storage.saveUserLocal({ ...tabA.storage.getUser(), totalXP: 140 });
    const sending = tabA.db.sendXpEvents(OWNER);
    await flush();
    expect(server.calls).toEqual([]);
    server.holdQuery.resolve();
    await Promise.all([pull, sending]);
    expect(server.calls).toEqual([[{ key: 'session:s1', delta: 40 }]]);
    expect(server.profile.total_xp).toBe(140);
    expect(tabA.storage.getUser().totalXP).toBe(140);
    expect(locks.held(LOCK)).toEqual([]);
  });

  it('two pages\' pulls query together (a shared lock); a call waits for both', async () => {
    server.holdQuery = deferred();
    const pullA = tabA.db.loadFromRemote(OWNER);
    const pullB = tabB.db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queries).toBe(2));
    expect(locks.held(LOCK)).toEqual(['shared', 'shared']);
    tabA.storage.recordXpEvent(OWNER, 'session:s1', 40);
    const sending = tabA.db.sendXpEvents(OWNER);
    await flush();
    expect(server.calls).toEqual([]);
    server.holdQuery.resolve();
    await Promise.all([pullA, pullB, sending]);
    expect(server.calls).toEqual([[{ key: 'session:s1', delta: 40 }]]);
    expect(tabA.storage.getUser().totalXP).toBe(140);
  });

  it('a call reads the events waiting once it holds the lock: those another page sent meanwhile are not sent again', async () => {
    server.holdRpc = deferred();
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    const sendingB = tabB.db.sendXpEvents(OWNER);
    await vi.waitFor(() => expect(server.calls).toHaveLength(1));
    const sendingA = tabA.db.sendXpEvents(OWNER);         // reads s1 waiting, waits for the lock
    await flush();
    server.holdRpc.resolve();
    await Promise.all([sendingA, sendingB]);
    expect(server.calls).toHaveLength(1);
    expect(lsGet(EVENTS)).toBeNull();
  });

  it('a call that fails releases the lock: the events wait, the next call and pull go', async () => {
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    server.rpcMode = 'fail';
    await expect(tabB.db.sendXpEvents(OWNER)).rejects.toMatchObject({ message: 'TypeError: Failed to fetch' });
    expect(locks.held(LOCK)).toEqual([]);
    expect(lsGet(EVENTS).events).toEqual({ 'session:s1': 40 });
    server.rpcMode = 'ok';
    await tabA.db.loadFromRemote(OWNER);                  // sends them first, then reads
    expect(server.profile.total_xp).toBe(140);
    expect(tabA.storage.getUser().totalXP).toBe(140);
    expect(lsGet(EVENTS)).toBeNull();
  });

  it('queries that fail release the lock: the pull fails as before, a call then goes', async () => {
    server.queryFails = true;
    await expect(tabA.db.loadFromRemote(OWNER)).rejects.toBeTruthy();
    expect(locks.held(LOCK)).toEqual([]);
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    expect(await tabB.db.sendXpEvents(OWNER)).toEqual({ wholeRow: false });
    expect(server.profile.total_xp).toBe(140);
  });

  it('waiting more than 10 s (a call that does not end), a call goes without the lock', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const stuck = deferred();
    const holding = window.navigator.locks.request(LOCK, () => stuck.promise);   // another page, its call hung
    tabA.storage.recordXpEvent(OWNER, 'session:s1', 40);
    const sending = tabA.db.sendXpEvents(OWNER);
    await vi.advanceTimersByTimeAsync(9999);
    expect(server.calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(await sending).toEqual({ wholeRow: false });
    expect(server.calls).toEqual([[{ key: 'session:s1', delta: 40 }]]);
    expect(locks.waiting(LOCK)).toBe(0);                  // its request withdrawn
    stuck.resolve();
    await holding;
  });

  it('waiting more than 10 s, a pull queries without the lock, as before', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const stuck = deferred();
    const holding = window.navigator.locks.request(LOCK, () => stuck.promise);
    const pull = tabA.db.loadFromRemote(OWNER);
    await vi.advanceTimersByTimeAsync(9999);
    expect(server.queries).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await pull;
    expect(server.queries).toBe(1);
    expect(tabA.storage.getUser().totalXP).toBe(100);
    stuck.resolve();
    await holding;
  });

  it('a lock that cannot be requested (an error, not a wait): the call and the pull go without it', async () => {
    window.navigator.locks.request = () => Promise.reject(new window.DOMException('No locks here', 'SecurityError'));
    tabA.storage.recordXpEvent(OWNER, 'session:s1', 40);
    expect(await tabA.db.sendXpEvents(OWNER)).toEqual({ wholeRow: false });
    await tabA.db.loadFromRemote(OWNER);
    expect(tabA.storage.getUser().totalXP).toBe(140);
  });
});

describe('BUG-252 (#384 review): only the events a call holding the lock had recorded after the answers are added', () => {
  it('a call without the lock applied before the queries read, answered before the pull writes: counted once', async () => {
    const { pull } = await pullHeldBeforeQueries();
    server.profile.avatar_url = `${OWNER}/avatar.jpg`;
    server.holdAvatar = deferred();
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    server.holdRpc = deferred();
    const sending = callWithoutLock();
    await vi.waitFor(() => expect(server.profile.total_xp).toBe(140));   // applied, answer held
    server.holdEnergy.resolve();
    await vi.waitFor(() => expect(server.avatarAsked).toBe(true));       // read 140, the 40 still waiting
    server.holdRpc.resolve();
    await sending;
    expect(lsGet(EVENTS)).toBeNull();
    server.holdAvatar.resolve();
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(140);    // #384: 180 (the answer's, and the 40 it waited for)
    expect(lsGet(`xpEventsConfirmed:${OWNER}`)).toBeNull();
  });

  it('recorded and sent by another page after the answers, before the pull writes: counted (#384: left out)', async () => {
    tabB.storage.recordXpEvent(OWNER, 'session:s0', 10);
    await tabB.db.sendXpEvents(OWNER);                    // before the pull: in the answer
    const { pull } = await pullAnsweredNotWritten();     // read 110
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    expect(await tabB.db.sendXpEvents(OWNER)).toEqual({ wholeRow: false });
    expect(lsGet(`xpEventsConfirmed:${OWNER}`)).toMatchObject({
      ownerId: OWNER, seq: 2, events: { 'session:s0': { seq: 1, delta: 10 }, 'session:s1': { seq: 2, delta: 40 } },
    });
    server.holdAvatar.resolve();
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(150);    // the 10 once
  });

  it('a call whose answer was lost, sent again after the answers: the server had them when the queries read; counted once', async () => {
    const { pull } = await pullHeldBeforeQueries();       // after its own sends
    server.profile.avatar_url = `${OWNER}/avatar.jpg`;
    server.holdAvatar = deferred();
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    server.rpcMode = 'lost';
    await expect(tabB.db.sendXpEvents(OWNER)).rejects.toMatchObject({ message: 'TypeError: Failed to fetch' });
    expect(server.profile.total_xp).toBe(140);            // applied; still waiting here
    server.rpcMode = 'ok';
    server.holdEnergy.resolve();
    await vi.waitFor(() => expect(server.avatarAsked).toBe(true));       // read 140, the 40 waiting
    expect(await tabB.db.sendXpEvents(OWNER)).toEqual({ wholeRow: false });   // a duplicate
    expect(lsGet(EVENTS)).toBeNull();
    expect(lsGet(`xpEventsConfirmed:${OWNER}`)).toBeNull();
    server.holdAvatar.resolve();
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(140);    // #384: 180
  });

  it('a batch with an event the server refused is not recorded: which it refused, the answer does not say', async () => {
    const { pull } = await pullHeldBeforeQueries();
    server.profile.avatar_url = `${OWNER}/avatar.jpg`;
    server.holdAvatar = deferred();
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    tabB.storage.recordXpEvent(OWNER, 'session:s2', 30);
    server.refused.add('session:s2');
    server.holdEnergy.resolve();
    await vi.waitFor(() => expect(server.avatarAsked).toBe(true));       // read 100, both waiting
    expect(await tabB.db.sendXpEvents(OWNER)).toEqual({ wholeRow: false });
    expect(server.profile.total_xp).toBe(140);
    expect(lsGet(EVENTS)).toBeNull();                     // both gone, the refused one too
    server.holdAvatar.resolve();
    await pull;
    // #384: 170, the refused 30 too. Left out, as before BUG-243: the next pull brings the 40.
    expect(tabA.storage.getUser().totalXP).toBe(100);
    expect(lsGet(`xpEventsConfirmed:${OWNER}`)).toBeNull();
    server.holdAvatar = null;
    await tabA.db.loadFromRemote(OWNER);
    expect(tabA.storage.getUser().totalXP).toBe(140);
  });

  it('those recorded are dropped after 10 minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T08:00:00Z'));
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    await tabB.db.sendXpEvents(OWNER);
    vi.setSystemTime(new Date('2026-12-10T08:09:59Z'));
    tabB.storage.recordXpEvent(OWNER, 'session:s2', 30);
    await tabB.db.sendXpEvents(OWNER);
    expect(Object.keys(lsGet(`xpEventsConfirmed:${OWNER}`).events)).toEqual(['session:s1', 'session:s2']);
    vi.setSystemTime(new Date('2026-12-10T08:10:00Z'));
    tabB.storage.recordXpEvent(OWNER, 'session:s3', 20);
    await tabB.db.sendXpEvents(OWNER);
    expect(lsGet(`xpEventsConfirmed:${OWNER}`)).toMatchObject({
      seq: 3, events: { 'session:s2': { seq: 2, delta: 30 }, 'session:s3': { seq: 3, delta: 20 } },
    });
    expect(lsGet(`xpEventsConfirmed:${OWNER}`).events['session:s1']).toBeUndefined();
  });

  it('a pull without the lock (it could not be requested): none added, a call holding it may have run while its queries did', async () => {
    const { pull } = await pullHeldBeforeQueries();       // after its own sends
    server.profile.avatar_url = `${OWNER}/avatar.jpg`;
    server.holdAvatar = deferred();
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    server.holdRpc = deferred();
    const sending = tabB.db.sendXpEvents(OWNER);          // holds the lock: applied, answer held
    await vi.waitFor(() => expect(server.profile.total_xp).toBe(140));
    const { request } = window.navigator.locks;
    window.navigator.locks.request = () => Promise.reject(new window.DOMException('No locks here', 'SecurityError'));
    server.holdEnergy.resolve();
    await vi.waitFor(() => expect(server.avatarAsked).toBe(true));       // read 140 without the lock
    window.navigator.locks.request = request;
    server.holdRpc.resolve();
    await sending;                                        // recorded after the answers, gone from those waiting
    expect(lsGet(`xpEventsConfirmed:${OWNER}`).seq).toBe(1);
    server.holdAvatar.resolve();
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(140);
  });

  it('a call that fails is not made again without the lock', async () => {
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    server.rpcMode = 'fail';
    await expect(tabB.db.sendXpEvents(OWNER)).rejects.toMatchObject({ message: 'TypeError: Failed to fetch' });
    expect(server.calls).toHaveLength(1);
  });

  it('without Web Locks (as before BUG-243), a call applied before the queries read: counted once', async () => {
    delete window.navigator.locks;
    const { pull } = await pullHeldBeforeQueries();
    server.profile.avatar_url = `${OWNER}/avatar.jpg`;
    server.holdAvatar = deferred();
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    server.holdRpc = deferred();
    const sending = tabB.db.sendXpEvents(OWNER);
    await vi.waitFor(() => expect(server.profile.total_xp).toBe(140));
    server.holdEnergy.resolve();
    await vi.waitFor(() => expect(server.avatarAsked).toBe(true));
    server.holdRpc.resolve();
    await sending;
    server.holdAvatar.resolve();
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(140);
  });
});

const CONFIRMED = `xpEventsConfirmed:${OWNER}`;
const uuid = i => `${String(i).padStart(8, '0')}-1111-4222-8333-444455556666`;

/** Runs `send()`, recording each localStorage write or removal it makes ([key, value | null]). */
async function recordWrites(send) {
  const realSet = Storage.prototype.setItem;
  const realRemove = Storage.prototype.removeItem;
  const writes = [];
  const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (String(key).startsWith(PREFIX)) writes.push([key, String(value)]);
    return realSet.call(this, key, value);
  });
  const rm = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (key) {
    if (String(key).startsWith(PREFIX)) writes.push([key, null]);
    return realRemove.call(this, key);
  });
  try { await send(); } finally { set.mockRestore(); rm.mockRestore(); }
  return writes;
}
const snapshotStorage = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))
  .map(key => [key, localStorage.getItem(key)]);
/** localStorage as `base`, then `writes`: what another page sees having received only those. */
function restoreStorage(base, writes) {
  localStorage.clear();
  for (const [key, value] of base) localStorage.setItem(key, value);
  for (const [key, value] of writes) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }
}

describe('BUG-254 (#385 review): the record, written before the events go; under other interleavings', () => {
  // A page in another process (Chromium) receives another page's localStorage
  // writes one at a time: its pull may compute between them.
  it.each([0, 1, 2])('another page\'s locked call, %i of its writes seen by the pull: still 140', async seen => {
    const { pull } = await pullAnsweredNotWritten();     // read 100, captured 0
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    const base = snapshotStorage();
    const writes = await recordWrites(() => tabB.db.sendXpEvents(OWNER));
    expect(writes.map(([key]) => key.slice(PREFIX.length))).toEqual([CONFIRMED, EVENTS]);   // the record first
    expect(server.profile.total_xp).toBe(140);
    restoreStorage(base, writes.slice(0, seen));
    server.holdAvatar.resolve();
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(140);    // forgotten first, 1 seen: 100
  });

  it('a call granted before the pull\'s request, recorded before the pull\'s grant: not added again (140, not 180)', async () => {
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    server.holdRpc = deferred();
    const sending = tabB.db.sendXpEvents(OWNER);
    await vi.waitFor(() => expect(server.profile.total_xp).toBe(140));
    const pull = tabA.db.loadFromRemote(OWNER);           // waits for the call's hold
    await flush();
    expect(server.queries).toBe(0);
    server.holdRpc.resolve();
    await sending;
    await pull;
    expect(lsGet(CONFIRMED).seq).toBe(1);
    expect(tabA.storage.getUser().totalXP).toBe(140);
  });

  it('a call of two batches (250 events) after the answers, before the write: each counted once (350)', async () => {
    const { pull } = await pullAnsweredNotWritten();
    for (let i = 0; i < 250; i += 1) tabB.storage.recordXpEvent(OWNER, `session:${uuid(i)}`, 1);
    await tabB.db.sendXpEvents(OWNER);
    expect(server.calls.map(call => call.length)).toEqual([200, 50]);
    expect(lsGet(CONFIRMED).seq).toBe(2);
    server.holdAvatar.resolve();
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(350);
  });

  it('the record removed after the capture (its number starts again): left out, never added twice (110, the next pull 150)', async () => {
    tabB.storage.recordXpEvent(OWNER, 'session:s0', 10);
    await tabB.db.sendXpEvents(OWNER);                    // 1, in the answer
    const { pull } = await pullAnsweredNotWritten();     // read 110, captured 1
    localStorage.removeItem(PREFIX + CONFIRMED);
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    await tabB.db.sendXpEvents(OWNER);                    // 1 again
    expect(lsGet(CONFIRMED).seq).toBe(1);
    server.holdAvatar.resolve();
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(110);    // left out: the safe side
    server.holdAvatar = null;
    await tabA.db.loadFromRemote(OWNER);
    expect(tabA.storage.getUser().totalXP).toBe(150);
  });

  it('the record unreadable after the capture: the same (left out, not doubled)', async () => {
    tabB.storage.recordXpEvent(OWNER, 'session:s0', 10);
    await tabB.db.sendXpEvents(OWNER);
    const { pull } = await pullAnsweredNotWritten();
    localStorage.setItem(PREFIX + CONFIRMED, '{not json');
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    await tabB.db.sendXpEvents(OWNER);
    server.holdAvatar.resolve();
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(110);
  });

  it('the record unreadable at the capture (0), written again by a later call: that call added once (150)', async () => {
    tabB.storage.recordXpEvent(OWNER, 'session:s0', 10);
    await tabB.db.sendXpEvents(OWNER);
    localStorage.setItem(PREFIX + CONFIRMED, '{not json');
    const { pull } = await pullAnsweredNotWritten();     // read 110, captured 0
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    await tabB.db.sendXpEvents(OWNER);
    expect(Object.keys(lsGet(CONFIRMED).events)).toEqual(['session:s1']);
    server.holdAvatar.resolve();
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(150);
  });

  it('confirmed after the answers, then recorded again (a replayed undo) before the write: counted once (140)', async () => {
    const { pull } = await pullAnsweredNotWritten();
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    await tabB.db.sendXpEvents(OWNER);
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);   // waiting again
    server.holdAvatar.resolve();
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(140);
  });

  it('the record cannot be written (storage full): the call still confirms; a pull writing meanwhile leaves it out, the next has it', async () => {
    const { pull } = await pullAnsweredNotWritten();
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    const realSet = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === PREFIX + CONFIRMED) throw new window.DOMException('full', 'QuotaExceededError');
      return realSet.call(this, key, value);
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await tabB.db.sendXpEvents(OWNER)).toEqual({ wholeRow: false });
    full.mockRestore();
    expect(lsGet(EVENTS)).toBeNull();
    expect(lsGet(CONFIRMED)).toBeNull();
    expect(error).toHaveBeenCalled();
    server.holdAvatar.resolve();
    await pull;
    expect(tabA.storage.getUser().totalXP).toBe(100);
    server.holdAvatar = null;
    await tabA.db.loadFromRemote(OWNER);
    expect(tabA.storage.getUser().totalXP).toBe(140);
  });
});

describe('BUG-254 (#385 review): a pull holding the lock drops those recorded 10 minutes before', () => {
  it('a week after 250 confirmed at once, with no call since: the next pull drops them, keeping the number', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T08:00:00Z'));
    for (let i = 0; i < 250; i += 1) tabB.storage.recordXpEvent(OWNER, `session:${uuid(i)}`, 1);
    await tabB.db.sendXpEvents(OWNER);
    expect(Object.keys(lsGet(CONFIRMED).events)).toHaveLength(250);
    vi.setSystemTime(new Date('2026-12-17T08:00:00Z'));
    await tabA.db.loadFromRemote(OWNER);
    expect(tabA.storage.getUser().totalXP).toBe(350);
    expect(lsGet(CONFIRMED)).toEqual({ ownerId: OWNER, seq: 2, events: {} });   // #385: all 250 (21 kB)
    tabB.storage.recordXpEvent(OWNER, 'session:x', 1);
    await tabB.db.sendXpEvents(OWNER);
    expect(lsGet(CONFIRMED)).toMatchObject({ seq: 3, events: { 'session:x': { seq: 3, delta: 1 } } });
  });

  it('those of the last 10 minutes stay; with none older, the record is not written again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T08:00:00Z'));
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    await tabB.db.sendXpEvents(OWNER);
    vi.setSystemTime(new Date('2026-12-10T08:05:00Z'));
    tabB.storage.recordXpEvent(OWNER, 'session:s2', 30);
    await tabB.db.sendXpEvents(OWNER);
    vi.setSystemTime(new Date('2026-12-10T08:09:59Z'));
    let writes = await recordWrites(() => tabA.db.loadFromRemote(OWNER));
    expect(writes.filter(([key]) => key === PREFIX + CONFIRMED)).toEqual([]);
    vi.setSystemTime(new Date('2026-12-10T08:10:00Z'));
    writes = await recordWrites(() => tabA.db.loadFromRemote(OWNER));
    expect(writes.filter(([key]) => key === PREFIX + CONFIRMED)).toHaveLength(1);
    expect(lsGet(CONFIRMED)).toMatchObject({ seq: 2, events: { 'session:s2': { seq: 2, delta: 30 } } });
    expect(lsGet(CONFIRMED).events['session:s1']).toBeUndefined();
    expect(tabA.storage.getUser().totalXP).toBe(170);
  });

  it('a pull without the lock does not write the record (a call holding it may be writing it)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T08:00:00Z'));
    tabB.storage.recordXpEvent(OWNER, 'session:s1', 40);
    await tabB.db.sendXpEvents(OWNER);
    vi.setSystemTime(new Date('2026-12-10T09:00:00Z'));
    window.navigator.locks.request = () => Promise.reject(new window.DOMException('No locks here', 'SecurityError'));
    const writes = await recordWrites(() => tabA.db.loadFromRemote(OWNER));
    expect(writes.filter(([key]) => key === PREFIX + CONFIRMED)).toEqual([]);
    expect(Object.keys(lsGet(CONFIRMED).events)).toEqual(['session:s1']);
  });
});
