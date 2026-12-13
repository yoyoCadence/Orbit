// @vitest-environment jsdom
/**
 * BUG-242: two tabs pulling at once, each reading the account's own profile
 * snapshot that holds a leaderboard opt-out (PRO-014E2) before the other
 * stripped it, both sent the opt-out (its own key unstorable, BUG-227): sent
 * twice, the second could undo an "on the leaderboard" chosen between them.
 * The server of bug227-legacy-opt-out-storage-full.test.js; each tab a copy
 * of storage.js; Web Locks shared by them (tests/support/webLocks.js).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installLocks } from '../support/webLocks.js';

const mockGetSession = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { session: null } })));
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, storage: { from: vi.fn() } },
}));

const PREFIX = 'yoyo_';
const OWNER = 'user-abc';
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const user = totalXP => ({ id: OWNER, name: 'Alice', totalXP, isPublic: true });
const OPT_OUT = `leaderboardOptOutPending:${OWNER}`;
const PROFILE_OWN = `profileSyncPending:${OWNER}`;
const holdingOptOut = totalXP => ({ ownerId: OWNER, value: { ...user(totalXP), isPublic: false } });

function makeServer() {
  const server = {
    upsertMode: 'ok',
    energy: { user_id: OWNER, current_energy: 80, max_energy: 100, last_reset_date: '2026-04-13' },
    profile: { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: 150, created_at: '2026-01-01' },
    energyUpserts: [],
    profileUpserts: [],
    optOutMode: 'ok',
    optOutsSent: 0,
    heldResponses: [],
    heldOptOuts: [],
  };
  const table = name => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      single: () => Promise.resolve({ data: name === 'energy' ? server.energy : name === 'profiles' ? server.profile : null, error: null }),
      order: () => Promise.resolve({ data: [], error: null }),
      upsert: row => {
        if (server.upsertMode === 'fail') return Promise.resolve({ data: null, error: new Error('offline') });
        // 'held': applied on arrival, its answer held until released (in flight).
        const answer = server.upsertMode === 'held'
          ? new Promise(resolve => server.heldResponses.push(() => resolve({ data: null, error: null })))
          : Promise.resolve({ data: null, error: null });
        if (name === 'energy') {
          server.energyUpserts.push(row.current_energy);
          server.energy = { ...server.energy, ...row };
        }
        if (name === 'profiles') {
          server.profileUpserts.push(row.total_xp);
          server.profile = { ...server.profile, ...row };
        }
        return answer;
      },
      update: () => {
        const update = {
          eq: () => update,
          select: () => {
            if (server.optOutMode === 'fail') return Promise.resolve({ data: null, error: new Error('offline') });
            server.optOutsSent += 1;
            // 'held': applied on arrival, its answer held until released.
            if (server.optOutMode === 'held') {
              return new Promise(resolve => server.heldOptOuts.push(() => resolve({ data: [{ user_id: OWNER }], error: null })));
            }
            return Promise.resolve({ data: [{ user_id: OWNER }], error: null });
          },
        };
        return update;
      },
    };
    return chain;
  };
  mockFrom.mockImplementation(name => table(name));
  return server;
}

/** A tab: a copy of storage.js. */
async function openTab() {
  vi.resetModules();
  return import('../../pwa/js/storage.js');
}

const pull = async tab => (await tab.db.loadFromRemote(OWNER)).backfilled;

/** These keys cannot be stored (storage full) from now on. */
function storageFull(keys) {
  const setItem = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (keys.some(k => key === `${PREFIX}${k}`)) throw new globalThis.DOMException('full', 'QuotaExceededError');
    return setItem.call(this, key, value);
  });
}

let server;
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  installLocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
  lsSet('user', user(150));
  lsSet('sessions', []);
  lsSet(`sessionSyncCutover:v1.21:${OWNER}`, { ownerId: OWNER, completed: true });
  server = makeServer();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  delete window.navigator.locks;
});

describe('BUG-242: two tabs pulling, both reading the snapshot that holds the opt-out', () => {
  it('from the account\'s own key (R240-C2): sent once', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    storageFull([OPT_OUT]);
    const a = await openTab();
    const b = await openTab();
    server.upsertMode = 'held';
    server.optOutMode = 'held';
    const pulls = [pull(a), pull(b)];
    await vi.waitFor(() => expect(server.heldResponses.length).toBe(2));
    server.heldResponses.splice(0).forEach(release => release());
    await vi.waitFor(() => expect(server.heldOptOuts.length).toBe(1));
    server.heldOptOuts.splice(0).forEach(release => release());
    await vi.waitFor(() => expect(server.optOutsSent).toBeGreaterThan(0));
    server.optOutMode = 'ok';
    await Promise.all(pulls);
    expect(server.optOutsSent).toBe(1);
    expect(lsGet(PROFILE_OWN)).toBeNull();
  });

  it('one from the v1.21 global key, the other from the account\'s key it moved it to (R240-C): sent once', async () => {
    lsSet('profileSyncPending', holdingOptOut(100));
    storageFull([OPT_OUT]);
    const a = await openTab();
    const b = await openTab();
    server.upsertMode = 'held';
    server.optOutMode = 'held';
    // A reads the global one, which the sync status read of B moves before B pulls.
    const pulling = pull(a);
    await vi.waitFor(() => expect(server.heldResponses.length).toBe(1));
    b.getPendingSyncSummary(OWNER);
    expect(lsGet('profileSyncPending')).toBeNull();
    expect(lsGet(PROFILE_OWN)).toEqual(holdingOptOut(100));
    const pulls = [pulling, pull(b)];
    await vi.waitFor(() => expect(server.heldResponses.length).toBe(2));
    server.heldResponses.splice(0).forEach(release => release());
    await vi.waitFor(() => expect(server.heldOptOuts.length).toBe(1));
    server.heldOptOuts.splice(0).forEach(release => release());
    await vi.waitFor(() => expect(server.optOutsSent).toBeGreaterThan(0));
    server.optOutMode = 'ok';
    await Promise.all(pulls);
    expect(server.optOutsSent).toBe(1);
    expect(lsGet(PROFILE_OWN)).toBeNull();
  });
});

describe('BUG-242: two tabs pulling, the opt-out in its own key', () => {
  it('both reading it before either sent it: sent once', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    const a = await openTab();
    const b = await openTab();
    server.upsertMode = 'held';
    server.optOutMode = 'held';
    const pulls = [pull(a), pull(b)];
    await vi.waitFor(() => expect(server.heldResponses.length).toBe(2));
    server.heldResponses.splice(0).forEach(release => release());
    await vi.waitFor(() => expect(server.heldOptOuts.length).toBe(1));
    expect(lsGet(OPT_OUT)).toEqual({ ownerId: OWNER });
    server.heldOptOuts.splice(0).forEach(release => release());
    server.optOutMode = 'ok';
    await Promise.all(pulls);
    expect(server.optOutsSent).toBe(1);
    expect(lsGet(OPT_OUT)).toBeNull();
  });
});

describe('BUG-242: what stays as it was', () => {
  it('one tab: sent once, as before', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    storageFull([OPT_OUT]);
    const a = await openTab();
    await pull(a);
    expect(server.optOutsSent).toBe(1);
    expect(lsGet(PROFILE_OWN)).toBeNull();
  });

  it('no Web Locks (an older browser): one tab still sends it', async () => {
    delete window.navigator.locks;
    lsSet(PROFILE_OWN, holdingOptOut(100));
    storageFull([OPT_OUT]);
    const a = await openTab();
    await pull(a);
    expect(server.optOutsSent).toBe(1);
  });

  it('the opt-out failing: kept, the next pull sends it', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    storageFull([OPT_OUT]);
    const a = await openTab();
    server.optOutMode = 'fail';
    await expect(pull(a)).rejects.toThrow('offline');
    expect(lsGet(PROFILE_OWN)).toEqual(holdingOptOut(100));
    server.optOutMode = 'ok';
    await pull(a);
    expect(server.optOutsSent).toBe(1);
    expect(lsGet(PROFILE_OWN)).toBeNull();
  });
});
