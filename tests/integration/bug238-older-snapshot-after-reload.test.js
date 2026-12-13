// @vitest-environment jsdom
/**
 * BUG-238: the owner's newer profile or energy snapshot could not replace the
 * older one stored (storage full); the cache took the newer value. In the same
 * page BUG-246 sends the newer one in its place; after a reload the page no
 * longer held it, and the pull sent the older one: the server and the cache
 * went back to it, the newer value lost.
 * Real storage.js, a fresh copy per test; the Supabase client is faked (the
 * harness of the BUG-207C test).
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
const PROFILE_PENDING = `profileSyncPending:${OWNER}`;
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const signedIn = (id = OWNER) => mockGetSession.mockResolvedValue({ data: { session: { user: { id } } } });
const signedOut = () => mockGetSession.mockResolvedValue({ data: { session: null } });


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
let server;

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  vi.resetModules();
  ({ storage, db } = await import('../../pwa/js/storage.js'));
  signedIn();
  server = makeServer();
  lsSet('user', { id: OWNER, name: 'Alice', totalXP: 100 });
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The page opened again: what it held only in memory is gone. */
async function reload() {
  vi.resetModules();
  ({ storage, db } = await import('../../pwa/js/storage.js'));
}

/** Storage full for the named keys: every write to one throws. */
function blockKeys(names) {
  const setItem = Storage.prototype.setItem;
  return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (names.some(name => key === PREFIX + name)) throw new Error('QuotaExceededError');
    return setItem.call(this, key, value);
  });
}
const ENERGY_PENDING = `energySyncPending:${OWNER}`;
const energy = current => ({ currentEnergy: current, maxEnergy: 100, lastResetDate: '2026-12-08' });

describe('BUG-238: after a reload, the older snapshot the newer one could not replace', () => {
  it('energy: the pull sends the newer energy, not the older one; the older one goes', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    storage.saveEnergy(energy(40), OWNER);                  // its upload fails: stored
    await flush();
    const full = blockKeys([ENERGY_PENDING]);
    storage.saveEnergy(energy(30), OWNER);                  // the cache takes it, the snapshot does not
    await flush();
    full.mockRestore();
    expect(lsGet(ENERGY_PENDING).value.currentEnergy).toBe(40);
    expect(lsGet('energy').currentEnergy).toBe(30);
    await reload();
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([30]);
    expect(lsGet(ENERGY_PENDING)).toBeNull();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([30]);
  });

  it('profile: the pull sends the newer profile, not the older one; the older one goes', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    storage.saveUser({ id: OWNER, name: 'Alice', totalXP: 100 });
    await flush();
    const full = blockKeys([PROFILE_PENDING]);
    storage.saveUser({ id: OWNER, name: 'Alice B', totalXP: 100 });
    await flush();
    full.mockRestore();
    expect(lsGet(PROFILE_PENDING).value.name).toBe('Alice');
    expect(lsGet('user').name).toBe('Alice B');
    await reload();
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.upserts.map(row => row.name)).toEqual(['Alice B']);
    expect(server.upserts[0]).not.toHaveProperty('total_xp');
    expect(storage.getUser().name).toBe('Alice B');
    expect(lsGet(PROFILE_PENDING)).toBeNull();
  });

  it('profile saved through saveUserAndSync (its upload failing, the cache then marked to push): the pull sends the newer one', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    await storage.saveUserAndSync({ id: OWNER, name: 'Alice', totalXP: 100 });
    const full = blockKeys([PROFILE_PENDING]);
    await storage.saveUserAndSync({ id: OWNER, name: 'Alice B', totalXP: 100 });
    full.mockRestore();
    expect(lsGet(PROFILE_PENDING).value.name).toBe('Alice');
    expect(lsGet('user')).toMatchObject({ name: 'Alice B', _syncPending: 'bug207c' });
    await reload();
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.upserts.map(row => row.name)).toEqual(['Alice B']);
    expect(lsGet(PROFILE_PENDING)).toBeNull();
  });

  it('a stored snapshot that carries the total (written over one from before XP went as events): the newer one carries it too', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    lsSet(PROFILE_PENDING, { ownerId: OWNER, value: { id: OWNER, name: 'Alice', totalXP: 100 }, fields: 'pro014e2' });
    signedOut();
    storage.saveUser({ id: OWNER, name: 'Alice', totalXP: 150 });
    await flush();
    expect(lsGet(PROFILE_PENDING)).not.toHaveProperty('xp');
    const full = blockKeys([PROFILE_PENDING]);
    storage.saveUser({ id: OWNER, name: 'Alice B', totalXP: 150 });
    await flush();
    full.mockRestore();
    await reload();
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.upserts.map(row => [row.name, row.total_xp])).toEqual([['Alice B', 150]]);
  });
});

/** Storage full: what is stored now, and `room` characters more; a write over it throws. */
function quota(room) {
  const size = () => Object.keys(localStorage).reduce((sum, key) => sum + key.length + localStorage.getItem(key).length, 0);
  const limit = size() + room;
  const setItem = Storage.prototype.setItem;
  return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    const after = size() - (localStorage.getItem(key)?.length ?? -key.length) + value.length;
    if (after > limit) throw new Error('QuotaExceededError');
    return setItem.call(this, key, value);
  });
}

describe('BUG-238: storage full as a browser counts it', () => {
  it('room for the cache\'s one character more, not the snapshot\'s too: after a reload the pull sends the newer energy', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    storage.saveEnergy(energy(5), OWNER);
    await flush();
    const full = quota(1);
    storage.saveEnergy(energy(25), OWNER);                  // the cache takes it; the snapshot, written after, does not
    await flush();
    full.mockRestore();
    expect(lsGet('energy').currentEnergy).toBe(25);
    expect(lsGet(ENERGY_PENDING).value.currentEnergy).toBe(5);
    await reload();
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([25]);
    expect(lsGet(ENERGY_PENDING)).toBeNull();
  });
});

describe('BUG-238: what stays as it was', () => {
  it('the cache older than the snapshot (the cache could not be written): the pull sends the snapshot', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    storage.saveEnergy(energy(40), OWNER);
    await flush();
    const full = blockKeys(['energy']);
    storage.saveEnergy(energy(30), OWNER);                  // the snapshot takes it, the cache does not
    await flush();
    full.mockRestore();
    expect(lsGet('energy').currentEnergy).toBe(40);
    await reload();
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([30]);
  });

  it('a cache another version wrote (no save mark): the pull sends the snapshot', async () => {
    lsSet(ENERGY_PENDING, { ownerId: OWNER, value: energy(40) });
    lsSet('energy', energy(30));
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([40]);
  });

  it('a snapshot written since by another version (not recorded): the pull sends it', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    storage.saveEnergy(energy(40), OWNER);
    await flush();
    const full = blockKeys([ENERGY_PENDING]);
    storage.saveEnergy(energy(30), OWNER);
    await flush();
    full.mockRestore();
    lsSet(ENERGY_PENDING, { ownerId: OWNER, value: energy(20) });
    await reload();
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([20]);
  });

  it('a profile cache written only here (no upload) after the save: the pull sends the snapshot', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    storage.saveUser({ id: OWNER, name: 'Alice', totalXP: 100 });
    await flush();
    storage.saveUserLocal({ id: OWNER, name: 'Alice local', totalXP: 100 });
    await reload();
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.upserts.map(row => row.name)).toEqual(['Alice']);
  });

  it('the cache written only here (no upload) after the newer save: the pull sends the snapshot, as before', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    storage.saveUser({ id: OWNER, name: 'Alice', totalXP: 100 });
    await flush();
    const full = blockKeys([PROFILE_PENDING]);
    storage.saveUser({ id: OWNER, name: 'Alice B', totalXP: 100 });
    await flush();
    full.mockRestore();
    storage.saveUserLocal({ id: OWNER, name: 'Alice local', totalXP: 100 });
    await reload();
    signedIn();
    await db.loadFromRemote(OWNER);
    expect(server.upserts.map(row => row.name)).toEqual(['Alice']);
  });

  it('another account\'s cache: the snapshot is sent as stored', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    signedOut();
    storage.saveEnergy(energy(40), OWNER);
    await flush();
    const full = blockKeys([ENERGY_PENDING]);
    storage.saveEnergy(energy(30), OWNER);
    await flush();
    full.mockRestore();
    lsSet('user', { ...lsGet('user'), id: OTHER });
    await reload();
    signedIn();
    await db.loadFromRemote(OWNER).catch(() => {});
    expect(server.energyUpserts.map(row => row.current_energy)).toEqual([40]);
  });
});
