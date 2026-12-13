// @vitest-environment jsdom
/**
 * BUG-228: a v1.21 pre-release global pending snapshot, migrated to the
 * account's own key, was cleared even when that key could not be stored
 * (storage full): lost, with a leaderboard opt-out it held. And with the
 * account's newer snapshot unstorable, a pull migrated the older global one
 * and sent it, undoing the newer value on the server.
 * BUG-227: a leaderboard opt-out made offline in v1.41.17 or earlier, held by
 * a pending profile snapshot, was lost when its own key could not be stored:
 * a save replaced the snapshot, an upload or a pull cleared it. And an
 * explicit choice in settings did not supersede one a snapshot still held.
 * The server of bug219-legacy-snapshots.test.js, with the opt-out update; real
 * storage.js, the Supabase client faked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { session: null } })));
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, storage: { from: vi.fn() } },
}));

import { storage, db, getPendingSyncSummary } from '../../pwa/js/storage.js';

const PREFIX = 'yoyo_';
const OWNER = 'user-abc';
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const energy = currentEnergy => ({ currentEnergy, maxEnergy: 100, lastResetDate: '2026-04-13' });
const user = totalXP => ({ id: OWNER, name: 'Alice', totalXP, isPublic: true });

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

async function pull() {
  await (await db.loadFromRemote(OWNER)).backfilled;
}

/** These keys cannot be stored (storage full) while `run` runs. */
async function storageFull(keys, run) {
  const setItem = Storage.prototype.setItem;
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (keys.some(k => key === `${PREFIX}${k}`)) throw new globalThis.DOMException('full', 'QuotaExceededError');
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
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
  lsSet('user', user(150));
  lsSet('sessions', []);
  lsSet(`sessionSyncCutover:v1.21:${OWNER}`, { ownerId: OWNER, completed: true });
  server = makeServer();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

// An opt-out this module keeps in memory (BUG-227) would reach the next test:
// a pull with everything working sends and forgets it.
afterEach(async () => {
  vi.restoreAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
  server = makeServer();
  lsSet('user', user(150));
  await pull().catch(() => {});
});

const OPT_OUT = `leaderboardOptOutPending:${OWNER}`;
const ENERGY_OWN = `energySyncPending:${OWNER}`;
const PROFILE_OWN = `profileSyncPending:${OWNER}`;
/** A profile snapshot of v1.41.17 or earlier holding an opt-out. */
const holdingOptOut = totalXP => ({ ownerId: OWNER, value: { ...user(totalXP), isPublic: false } });

describe('BUG-228: only a global snapshot of this account, its own key unstorable', () => {
  it('read by the sync status: it stays, and the next pull sends it', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    await storageFull([ENERGY_OWN], async () => {
      expect(getPendingSyncSummary(OWNER).energy).toBe(true);
    });
    expect(lsGet('energySyncPending')).toEqual({ ownerId: OWNER, value: energy(60) });

    await pull();
    expect(server.energyUpserts).toEqual([60]);
    expect(server.energy.current_energy).toBe(60);
  });

  it('the pull with it still unstorable: sent from where it is, then it goes', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    await storageFull([ENERGY_OWN], async () => {
      await pull();
    });
    expect(server.energyUpserts).toEqual([60]);
    expect(lsGet('energySyncPending')).toBeNull();
    expect(lsGet(ENERGY_OWN)).toBeNull();

    await pull();
    expect(server.energyUpserts).toEqual([60]);
  });

  it('the profile, holding an opt-out: both sent by the pull', async () => {
    lsSet('profileSyncPending', holdingOptOut(100));
    await storageFull([PROFILE_OWN], async () => {
      expect(getPendingSyncSummary(OWNER).profile).toBe(true);
      await pull();
    });
    expect(server.profileUpserts).toEqual([100]);
    expect(server.optOutsSent).toBe(1);
    expect(lsGet('profileSyncPending')).toBeNull();

    await pull();
    expect(server.optOutsSent).toBe(1);
  });
});

describe('BUG-228: this account\'s newer snapshot unstorable, an older global one there', () => {
  it('its upload in flight, a pull meanwhile: the server keeps the newer value', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    server.upsertMode = 'held';
    await storageFull([ENERGY_OWN], async () => {
      storage.saveEnergy(energy(30), OWNER);
      await flush();
    });
    expect(server.energy.current_energy).toBe(30);

    server.upsertMode = 'ok';
    await pull();
    expect(server.energy.current_energy).toBe(30);
    server.heldResponses.splice(0).forEach(release => release());
    await flush();
    await pull();
    expect(server.energyUpserts).not.toContain(60);
    expect(server.energy.current_energy).toBe(30);
  });

  it('the profile, the older one holding an opt-out that cannot be stored: the newer one holds it', async () => {
    lsSet('profileSyncPending', holdingOptOut(100));
    server.upsertMode = 'fail';
    await storageFull([PROFILE_OWN, OPT_OUT], async () => {
      storage.saveUser(user(200));
      await flush();
    });
    expect(lsGet('profileSyncPending')).toMatchObject({ ownerId: OWNER, value: user(200), legacyOptOut: true });

    server.upsertMode = 'ok';
    await pull();
    expect(server.profileUpserts).toEqual([200]);
    expect(server.optOutsSent).toBe(1);
  });

  it('another account\'s global one: left as it is', async () => {
    lsSet('energySyncPending', { ownerId: 'user-b', value: energy(60) });
    server.upsertMode = 'fail';
    await storageFull([ENERGY_OWN], async () => {
      storage.saveEnergy(energy(30), OWNER);
      await flush();
    });
    expect(lsGet('energySyncPending')).toEqual({ ownerId: 'user-b', value: energy(60) });
  });
});

describe('BUG-228: tasks, a global snapshot moved only when its own key could be stored', () => {
  const task = { id: '00000000-0000-4000-8000-000000000001', name: 't1', category: 'focus', impactType: 'task',
    taskNature: 'growth', value: 'A', difficulty: 1, resistance: 1, emoji: null, dailyXpCap: 100, cooldownMinutes: 0,
    minEffectiveMinutes: 0, isDefault: false, reason: null, successCriteria: null, valueConfidence: 100 };

  it('read while its own key is unstorable, then a save stores its own: the global one goes', async () => {
    lsSet('taskSyncPending', { ownerId: OWNER, value: [task], deletedIds: [] });
    await storageFull([`taskSyncPending:${OWNER}`], async () => {
      expect(getPendingSyncSummary(OWNER).tasks).toBe(true);
    });
    expect(lsGet('taskSyncPending')).not.toBeNull();

    server.upsertMode = 'fail';
    lsSet('tasks', []);
    storage.getTasks();
    // The save reads the global one (its own key still unstorable then), and
    // stores its own once that read is done.
    const setItem = Storage.prototype.setItem;
    let refused = 0;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === `${PREFIX}taskSyncPending:${OWNER}` && refused++ === 0) {
        throw new globalThis.DOMException('full', 'QuotaExceededError');
      }
      return setItem.call(this, key, value);
    });
    storage.saveTasks([{ ...task, id: '00000000-0000-4000-8000-000000000002', name: 't2' }], OWNER);
    await flush();
    expect(lsGet(`taskSyncPending:${OWNER}`).value.map(t => t.name)).toEqual(['t2', 't1']);
    expect(lsGet('taskSyncPending')).toBeNull();
  });
});

describe('BUG-227: this account\'s snapshot holds an opt-out, and its key cannot be stored', () => {
  it('a save replacing the snapshot, its upload failing: the new one holds it, and the next pull sends it once', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    server.upsertMode = 'fail';
    await storageFull([OPT_OUT], async () => {
      storage.saveUser(user(200));
      await flush();
    });
    expect(lsGet(PROFILE_OWN)).toMatchObject({ value: user(200), legacyOptOut: true });

    server.upsertMode = 'ok';
    await pull();
    await pull();
    expect(server.optOutsSent).toBe(1);
    expect(server.profileUpserts).toEqual([200]);
  });

  it('its upload going through: the snapshot stays, its only holder, until a pull sends it', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    await storageFull([OPT_OUT], async () => {
      storage.saveUser(user(200));
      await flush();
    });
    expect(server.profileUpserts).toEqual([200]);
    expect(lsGet(PROFILE_OWN)).toMatchObject({ value: user(200), legacyOptOut: true });

    await pull();
    expect(server.optOutsSent).toBe(1);
    expect(lsGet(PROFILE_OWN)).toBeNull();
    expect(lsGet(OPT_OUT)).toBeNull();
  });

  it('its upload going through once the key can be stored: the opt-out moves there, the snapshot goes', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    server.upsertMode = 'held';
    await storageFull([OPT_OUT], async () => {
      storage.saveUser(user(200));
      await flush();
    });
    server.heldResponses.splice(0).forEach(release => release());
    await flush();
    expect(lsGet(OPT_OUT)).toEqual({ ownerId: OWNER });
    expect(lsGet(PROFILE_OWN)).toBeNull();
  });

  it('the pull sending the snapshot with the key still unstorable: it sends the opt-out first, once', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    await storageFull([OPT_OUT], async () => {
      await pull();
    });
    expect(server.profileUpserts).toEqual([100]);
    expect(server.optOutsSent).toBe(1);
    expect(lsGet(PROFILE_OWN)).toBeNull();

    await pull();
    expect(server.optOutsSent).toBe(1);
  });

  it('the opt-out failing to send: the snapshot stays, and the next pull sends it', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    server.optOutMode = 'fail';
    await storageFull([OPT_OUT], async () => {
      await expect(pull()).rejects.toThrow('offline');
    });
    expect(lsGet(PROFILE_OWN)).toEqual(holdingOptOut(100));

    server.optOutMode = 'ok';
    await pull();
    expect(server.optOutsSent).toBe(1);
  });
});

describe('BUG-227: a global snapshot holding an opt-out, nothing can be written (a write error)', () => {
  it('removed, not put back: this run\'s next pull sends the opt-out', async () => {
    lsSet('profileSyncPending', holdingOptOut(100));
    lsSet(PROFILE_OWN, { ownerId: OWNER, value: user(200), fields: 'pro014e2' });
    const failing = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('write error');
    });
    getPendingSyncSummary(OWNER);
    failing.mockRestore();
    expect(lsGet('profileSyncPending')).toBeNull();
    expect(lsGet(OPT_OUT)).toBeNull();

    await pull();
    expect(server.optOutsSent).toBe(1);
    expect(server.profileUpserts).toEqual([200]);
    await pull();
    expect(server.optOutsSent).toBe(1);
  });
});

describe('BUG-227: a choice made in settings supersedes an opt-out a snapshot still holds', () => {
  it('this account\'s snapshot: a later save and pull do not send it; its values are sent', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    storage.clearLeaderboardOptOutPending(OWNER);
    server.upsertMode = 'fail';
    storage.saveUser(user(200));
    await flush();

    server.upsertMode = 'ok';
    await pull();
    expect(server.optOutsSent).toBe(0);
    expect(server.profileUpserts).toEqual([200]);
  });

  it('this account\'s snapshot, sent by the pull as it is', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    storage.clearLeaderboardOptOutPending(OWNER);
    await pull();
    expect(server.optOutsSent).toBe(0);
    expect(server.profileUpserts).toEqual([100]);
  });

  it('a global one of this account: a later save does not move it to the key', async () => {
    lsSet('profileSyncPending', holdingOptOut(100));
    lsSet(PROFILE_OWN, { ownerId: OWNER, value: user(150), fields: 'pro014e2' });
    storage.clearLeaderboardOptOutPending(OWNER);
    storage.saveUser(user(200));
    await flush();
    await pull();
    expect(server.optOutsSent).toBe(0);
  });

  it('one that held it in the new field: likewise', async () => {
    lsSet(PROFILE_OWN, { ownerId: OWNER, value: user(150), fields: 'pro014e2', legacyOptOut: true });
    storage.clearLeaderboardOptOutPending(OWNER);
    await pull();
    expect(server.optOutsSent).toBe(0);
  });

  it('one kept in memory (a write error): likewise', async () => {
    lsSet('profileSyncPending', holdingOptOut(100));
    lsSet(PROFILE_OWN, { ownerId: OWNER, value: user(200), fields: 'pro014e2' });
    const failing = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('write error');
    });
    getPendingSyncSummary(OWNER);
    failing.mockRestore();
    storage.clearLeaderboardOptOutPending(OWNER);
    await pull();
    expect(server.optOutsSent).toBe(0);
  });

  it('another account\'s global one: left as it is', () => {
    const theirs = { ownerId: 'user-b', value: { ...user(100), id: 'user-b', isPublic: false } };
    lsSet('profileSyncPending', theirs);
    storage.clearLeaderboardOptOutPending(OWNER);
    expect(lsGet('profileSyncPending')).toEqual(theirs);
  });
});

// #370 Codex review: the choice is recorded beside the snapshots, not in them.
describe('BUG-227: a choice made in settings while an upload that read the opt-out runs', () => {
  const CHOICE = `leaderboardChoiceMade:${OWNER}`;

  it('a save\'s upload: once confirmed, it does not keep the opt-out; its snapshot goes', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    server.upsertMode = 'held';
    await storageFull([OPT_OUT], async () => {
      storage.saveUser(user(200));
      await flush();
    });
    expect(lsGet(PROFILE_OWN)).toMatchObject({ legacyOptOut: true });
    storage.clearLeaderboardOptOutPending(OWNER);
    server.heldResponses.splice(0).forEach(release => release());
    await flush();
    expect(lsGet(OPT_OUT)).toBeNull();
    expect(lsGet(PROFILE_OWN)).toBeNull();

    server.upsertMode = 'ok';
    await pull();
    expect(server.optOutsSent).toBe(0);
  });

  it('a pull sending the snapshot, the key unstorable: it does not send the opt-out; the snapshot goes', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    server.upsertMode = 'held';
    let pulling;
    await storageFull([OPT_OUT], async () => {
      pulling = pull();
      await vi.waitFor(() => expect(server.heldResponses.length).toBeGreaterThan(0));
    });
    storage.clearLeaderboardOptOutPending(OWNER);
    server.upsertMode = 'ok';
    server.heldResponses.splice(0).forEach(release => release());
    await pulling;
    expect(server.optOutsSent).toBe(0);
    expect(server.profileUpserts).toEqual([100]);
    expect(lsGet(PROFILE_OWN)).toBeNull();
  });

  it('a later run: the choice still supersedes it', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    storage.clearLeaderboardOptOutPending(OWNER);
    expect(lsGet(CHOICE)).toEqual({ ownerId: OWNER });
    vi.resetModules();
    const later = await import('../../pwa/js/storage.js');
    await (await later.db.loadFromRemote(OWNER)).backfilled;
    expect(server.optOutsSent).toBe(0);
    expect(server.profileUpserts).toEqual([100]);
  });

  it('another tab keeps it in memory (a write error), the choice made here: that tab\'s next pull does not send it', async () => {
    lsSet('profileSyncPending', holdingOptOut(100));
    lsSet(PROFILE_OWN, { ownerId: OWNER, value: user(200), fields: 'pro014e2' });
    vi.resetModules();
    const other = await import('../../pwa/js/storage.js');
    const failing = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('write error');
    });
    other.getPendingSyncSummary(OWNER);
    failing.mockRestore();
    expect(lsGet('profileSyncPending')).toBeNull();
    vi.resetModules();
    const here = await import('../../pwa/js/storage.js');
    here.storage.clearLeaderboardOptOutPending(OWNER);
    await (await other.db.loadFromRemote(OWNER)).backfilled;
    expect(server.optOutsSent).toBe(0);
    await (await other.db.loadFromRemote(OWNER)).backfilled;
    expect(server.optOutsSent).toBe(0);
  });

  it('the choice unstorable (storage full): kept in memory, this run does not send it', async () => {
    vi.resetModules();
    const run = await import('../../pwa/js/storage.js');
    lsSet(PROFILE_OWN, holdingOptOut(100));
    await storageFull([CHOICE], async () => run.storage.clearLeaderboardOptOutPending(OWNER));
    expect(lsGet(CHOICE)).toBeNull();
    await (await run.db.loadFromRemote(OWNER)).backfilled;
    expect(server.optOutsSent).toBe(0);
    expect(server.profileUpserts).toEqual([100]);
  });
});

// BUG-236 (#370 independent review): an upload or pull reads the opt-out from
// the snapshot stored when it ends, and only while that is the one it sent.
describe('BUG-236: an opt-out a pull already sent, or a newer snapshot holds', () => {
  it('a save\'s upload confirmed after a pull sent its snapshot\'s opt-out: not put back in the key; sent once', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    server.upsertMode = 'held';
    await storageFull([OPT_OUT], async () => {
      storage.saveUser(user(200));
      await flush();
      server.upsertMode = 'ok';
      await pull();
    });
    expect(server.optOutsSent).toBe(1);
    expect(lsGet(PROFILE_OWN)).toBeNull();
    server.heldResponses.splice(0).forEach(release => release());
    await flush();
    expect(lsGet(OPT_OUT)).toBeNull();
    await pull();
    expect(server.optOutsSent).toBe(1);
  });

  // BUG-239 (#371 review): sent by this pull, not left to the next one (this
  // one read is_public back meanwhile); the newer snapshot no longer holds it.
  it('a save while the pull sends the snapshot, the key unstorable: the newer one holds the opt-out; this pull sends it, once', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    server.upsertMode = 'held';
    await storageFull([OPT_OUT], async () => {
      const pulling = pull();
      await vi.waitFor(() => expect(server.heldResponses.length).toBe(1));
      server.upsertMode = 'ok';
      storage.saveUser(user(200));
      await flush();
      expect(lsGet(PROFILE_OWN)).toMatchObject({ legacyOptOut: true, value: { totalXP: 200 } });
      server.heldResponses.splice(0).forEach(release => release());
      await pulling;
      expect(server.optOutsSent).toBe(1);
      expect(lsGet(PROFILE_OWN)).toMatchObject({ value: { totalXP: 200 } });
      expect(lsGet(PROFILE_OWN)).not.toHaveProperty('legacyOptOut');
      await pull();
    });
    expect(server.optOutsSent).toBe(1);
    expect(server.profileUpserts).toEqual([100, 200, 200]);
    await pull();
    expect(server.optOutsSent).toBe(1);
  });
});

// #370 delta review: the key half of the pull's check (#370 second Codex review).
describe('BUG-236: the opt-out key, written after a choice made in settings', () => {
  const CHOICE = `leaderboardChoiceMade:${OWNER}`;

  it('by an older version\'s tab, the choice recorded: the pull does not send it; the key goes', async () => {
    storage.clearLeaderboardOptOutPending(OWNER);
    lsSet(OPT_OUT, { ownerId: OWNER });
    await pull();
    expect(server.optOutsSent).toBe(0);
    expect(lsGet(OPT_OUT)).toBeNull();
  });

  it('by another tab, the choice here only in memory: this page\'s pull does not send it; the key goes', async () => {
    vi.resetModules();
    const here = await import('../../pwa/js/storage.js');
    lsSet('profileSyncPending', holdingOptOut(100));
    await storageFull([CHOICE, 'profileSyncPending'], async () => here.storage.clearLeaderboardOptOutPending(OWNER));
    expect(lsGet(CHOICE)).toBeNull();
    expect(lsGet('profileSyncPending')).toEqual(holdingOptOut(100));
    vi.resetModules();
    const other = await import('../../pwa/js/storage.js');
    other.storage.saveUser(user(200));
    await flush();
    expect(lsGet(OPT_OUT)).toEqual({ ownerId: OWNER });
    await (await here.db.loadFromRemote(OWNER)).backfilled;
    expect(server.optOutsSent).toBe(0);
    expect(lsGet(OPT_OUT)).toBeNull();
  });
});

// #370 independent review: with storage full, the choice's record mostly
// cannot be stored either; memory alone went with a reload. Each tab is a
// module of its own: a choice kept in memory would reach the tests after it.
describe('BUG-236: a choice made in settings, its record unstorable (storage full)', () => {
  const CHOICE = `leaderboardChoiceMade:${OWNER}`;
  const tab = async () => {
    vi.resetModules();
    return import('../../pwa/js/storage.js');
  };

  it('this account\'s snapshot: after a reload, a save and a pull do not send the opt-out', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    const before = await tab();
    await storageFull([CHOICE, OPT_OUT], async () => before.storage.clearLeaderboardOptOutPending(OWNER));
    expect(lsGet(CHOICE)).toBeNull();
    const later = await tab();
    await storageFull([CHOICE, OPT_OUT], async () => {
      later.storage.saveUser(user(200));
      await flush();
      await (await later.db.loadFromRemote(OWNER)).backfilled;
    });
    expect(server.optOutsSent).toBe(0);
    expect(server.profileUpserts).toEqual([200]);
    expect(lsGet(PROFILE_OWN)).toBeNull();
  });

  it('a global one of this account: after a reload, the pull does not send it; its values are sent', async () => {
    lsSet('profileSyncPending', holdingOptOut(100));
    const before = await tab();
    await storageFull([CHOICE, OPT_OUT], async () => before.storage.clearLeaderboardOptOutPending(OWNER));
    const later = await tab();
    await storageFull([CHOICE, OPT_OUT, PROFILE_OWN], async () => {
      await (await later.db.loadFromRemote(OWNER)).backfilled;
    });
    expect(server.optOutsSent).toBe(0);
    expect(server.profileUpserts).toEqual([100]);
    expect(lsGet('profileSyncPending')).toBeNull();
  });

  it('a save\'s upload running: once confirmed, its snapshot goes; the next pull sends neither the opt-out nor the value again', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    const here = await tab();
    server.upsertMode = 'held';
    await storageFull([OPT_OUT], async () => {
      here.storage.saveUser(user(200));
      await flush();
    });
    expect(lsGet(PROFILE_OWN)).toMatchObject({ legacyOptOut: true });
    await storageFull([CHOICE, OPT_OUT], async () => here.storage.clearLeaderboardOptOutPending(OWNER));
    expect(lsGet(PROFILE_OWN)).not.toHaveProperty('legacyOptOut');
    server.upsertMode = 'ok';
    server.heldResponses.splice(0).forEach(release => release());
    await flush();
    expect(lsGet(PROFILE_OWN)).toBeNull();
    expect(lsGet(OPT_OUT)).toBeNull();
    await (await here.db.loadFromRemote(OWNER)).backfilled;
    expect(server.optOutsSent).toBe(0);
    expect(server.profileUpserts).toEqual([200]);
  });

  it('another tab\'s save uploading: once confirmed, that tab does not put the opt-out in the key; its pull does not send it', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    const other = await tab();
    server.upsertMode = 'held';
    await storageFull([OPT_OUT], async () => {
      other.storage.saveUser(user(200));
      await flush();
    });
    const here = await tab();
    await storageFull([CHOICE, OPT_OUT], async () => here.storage.clearLeaderboardOptOutPending(OWNER));
    server.upsertMode = 'ok';
    server.heldResponses.splice(0).forEach(release => release());
    await flush();
    expect(lsGet(OPT_OUT)).toBeNull();
    expect(lsGet(PROFILE_OWN)).toBeNull();
    await (await other.db.loadFromRemote(OWNER)).backfilled;
    expect(server.optOutsSent).toBe(0);
  });

  it('another account\'s global one: left as it is', async () => {
    const theirs = { ownerId: 'user-b', value: { ...user(100), id: 'user-b', isPublic: false } };
    lsSet('profileSyncPending', theirs);
    const here = await tab();
    await storageFull([CHOICE], async () => here.storage.clearLeaderboardOptOutPending(OWNER));
    expect(lsGet('profileSyncPending')).toEqual(theirs);
  });

  it('another tab\'s pull sending the snapshot, the key unstorable: it does not send the opt-out; the snapshot goes', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    const other = await tab();
    const here = await tab();
    server.upsertMode = 'held';
    await storageFull([CHOICE, OPT_OUT], async () => {
      const pulling = other.db.loadFromRemote(OWNER);
      await vi.waitFor(() => expect(server.heldResponses.length).toBe(1));
      here.storage.clearLeaderboardOptOutPending(OWNER);
      server.upsertMode = 'ok';
      server.heldResponses.splice(0).forEach(release => release());
      await (await pulling).backfilled;
    });
    expect(server.optOutsSent).toBe(0);
    expect(server.profileUpserts).toEqual([100]);
    expect(lsGet(PROFILE_OWN)).toBeNull();
  });
});

// BUG-239 (#371 independent review): the pull reads the opt-out from the
// snapshot stored when its upload ends, not the one it sent; once sent, no
// snapshot of the owner holds it any more.
describe('BUG-239: the pull and the snapshot stored when its upload ends', () => {
  const S1 = { ownerId: OWNER, value: user(200), fields: 'pro014e2' };

  it('one that holds an opt-out only since (a v1.21 global one migrated here): sent, once, not cleared unsent', async () => {
    lsSet(PROFILE_OWN, S1);
    lsSet('profileSyncPending', holdingOptOut(100));
    server.upsertMode = 'held';
    await storageFull([OPT_OUT], async () => {
      const pulling = pull();
      await vi.waitFor(() => expect(server.heldResponses.length).toBe(1));
      storage.saveUser(user(200));
      await flush();
      server.heldResponses[1]();
      await flush();
      expect(lsGet(PROFILE_OWN)).toBeNull();
      getPendingSyncSummary(OWNER);
      expect(lsGet(PROFILE_OWN)).toEqual(holdingOptOut(100));
      storage.saveUser(user(200));
      await flush();
      expect(lsGet(PROFILE_OWN)).toEqual({ ...S1, legacyOptOut: true });
      server.heldResponses[0]();
      await pulling;
      expect(server.optOutsSent).toBe(1);
      server.heldResponses[2]();
      await flush();
    });
    server.upsertMode = 'ok';
    await pull();
    await pull();
    expect(server.optOutsSent).toBe(1);
  });

  it('one an older version\'s tab wrote holding an opt-out over the one sent: sent, once', async () => {
    const noIsPublic = { id: OWNER, name: 'Alice', totalXP: 100 };
    lsSet(PROFILE_OWN, { ownerId: OWNER, value: noIsPublic });
    server.upsertMode = 'held';
    await storageFull([OPT_OUT], async () => {
      const pulling = pull();
      await vi.waitFor(() => expect(server.heldResponses.length).toBe(1));
      lsSet(PROFILE_OWN, { ownerId: OWNER, value: { ...noIsPublic, isPublic: false } });
      server.heldResponses[0]();
      await pulling;
    });
    expect(server.optOutsSent).toBe(1);
    server.upsertMode = 'ok';
    await pull();
    expect(server.optOutsSent).toBe(1);
  });

  it('a save while the opt-out is being sent: it no longer holds it once sent; sent once', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    server.optOutMode = 'held';
    await storageFull([OPT_OUT], async () => {
      const pulling = pull();
      await vi.waitFor(() => expect(server.heldOptOuts.length).toBe(1));
      storage.saveUser(user(200));
      await flush();
      expect(lsGet(PROFILE_OWN)).toMatchObject({ legacyOptOut: true });
      server.optOutMode = 'ok';
      server.heldOptOuts.splice(0).forEach(release => release());
      await pulling;
      expect(lsGet(PROFILE_OWN)).not.toHaveProperty('legacyOptOut');
      await pull();
    });
    expect(server.optOutsSent).toBe(1);
    expect(server.profileUpserts).toEqual([100, 200, 200]);
  });

  it('gone, sent by another tab\'s pull meanwhile: this pull does not send it again', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    vi.resetModules();
    const other = await import('../../pwa/js/storage.js');
    server.upsertMode = 'held';
    await storageFull([OPT_OUT], async () => {
      const pulling = pull();
      await vi.waitFor(() => expect(server.heldResponses.length).toBe(1));
      server.upsertMode = 'ok';
      await (await other.db.loadFromRemote(OWNER)).backfilled;
      expect(server.optOutsSent).toBe(1);
      expect(lsGet(PROFILE_OWN)).toBeNull();
      server.heldResponses.splice(0).forEach(release => release());
      await pulling;
    });
    expect(server.optOutsSent).toBe(1);
  });
});

describe('BUG-240: an opt-out the pull finds elsewhere once its upload ends', () => {
  it('the key storable only then, a save meanwhile kept it in its snapshot: sent once; the snapshot no longer holds it', async () => {
    lsSet(PROFILE_OWN, holdingOptOut(100));
    server.upsertMode = 'held';
    let pulling;
    await storageFull([OPT_OUT], async () => {
      pulling = pull();
      await vi.waitFor(() => expect(server.heldResponses.length).toBe(1));
      storage.saveUser(user(200));
      await flush();
      expect(lsGet(PROFILE_OWN)).toMatchObject({ value: { totalXP: 200 }, legacyOptOut: true });
    });
    server.heldResponses[0]();
    await pulling;
    expect(server.optOutsSent).toBe(1);
    expect(lsGet(OPT_OUT)).toBeNull();
    expect(lsGet(PROFILE_OWN)).not.toHaveProperty('legacyOptOut');
    // The save's upload, confirmed: it does not put the opt-out back in the key.
    server.heldResponses[1]();
    await flush();
    expect(lsGet(OPT_OUT)).toBeNull();
    expect(lsGet(PROFILE_OWN)).toBeNull();
    server.upsertMode = 'ok';
    await pull();
    expect(server.optOutsSent).toBe(1);
  });

  // Sent from the v1.21 global key (this account's own could not be stored),
  // moved there meanwhile by a sync status read.
  const pullFromTheGlobalKey = async () => {
    lsSet('profileSyncPending', holdingOptOut(100));
    server.upsertMode = 'held';
    let pulling;
    await storageFull([OPT_OUT, PROFILE_OWN], async () => {
      pulling = pull();
      await vi.waitFor(() => expect(server.heldResponses.length).toBe(1));
    });
    return { pulling };
  };

  it('the global one moved to this account\'s key: this pull sends it, once, and clears it there', async () => {
    const { pulling } = await pullFromTheGlobalKey();
    await storageFull([OPT_OUT], async () => {
      getPendingSyncSummary(OWNER);
      expect(lsGet('profileSyncPending')).toBeNull();
      expect(lsGet(PROFILE_OWN)).toEqual(holdingOptOut(100));
      server.heldResponses[0]();
      await pulling;
      expect(server.optOutsSent).toBe(1);
      expect(lsGet(PROFILE_OWN)).toBeNull();
      server.upsertMode = 'ok';
      await pull();
    });
    expect(server.optOutsSent).toBe(1);
    expect(server.profileUpserts).toEqual([100]);
  });

  it('moved, then replaced there by a save that kept it: this pull sends it, once', async () => {
    const { pulling } = await pullFromTheGlobalKey();
    await storageFull([OPT_OUT], async () => {
      getPendingSyncSummary(OWNER);
      storage.saveUser(user(200));
      await flush();
      expect(lsGet(PROFILE_OWN)).toMatchObject({ value: { totalXP: 200 }, legacyOptOut: true });
      server.heldResponses[0]();
      await pulling;
      expect(server.optOutsSent).toBe(1);
      expect(lsGet(PROFILE_OWN)).not.toHaveProperty('legacyOptOut');
      server.heldResponses[1]();
      await flush();
      expect(lsGet(PROFILE_OWN)).toBeNull();
    });
    server.upsertMode = 'ok';
    await pull();
    expect(server.optOutsSent).toBe(1);
    expect(server.profileUpserts).toEqual([100, 200]);
  });

  it('moved only while the opt-out is sent: cleared there too, the next pull does not upload it again (BUG-241)', async () => {
    const { pulling } = await pullFromTheGlobalKey();
    server.optOutMode = 'held';
    await storageFull([OPT_OUT], async () => {
      server.heldResponses[0]();                          // the upload confirmed
      await vi.waitFor(() => expect(server.heldOptOuts.length).toBe(1));
      getPendingSyncSummary(OWNER);                       // moves it, the opt-out on its way
      expect(lsGet('profileSyncPending')).toBeNull();
      expect(lsGet(PROFILE_OWN)).toEqual(holdingOptOut(100));
      server.heldOptOuts[0]();
      await pulling;
    });
    expect(server.optOutsSent).toBe(1);
    expect(lsGet(PROFILE_OWN)).toBeNull();
    server.upsertMode = 'ok';
    server.optOutMode = 'ok';
    server.profile.total_xp = 500;                        // another device, meanwhile
    await pull();
    expect(server.profileUpserts).toEqual([100]);
    expect(server.profile.total_xp).toBe(500);
    expect(server.optOutsSent).toBe(1);
  });

  it('...a save replaced it there meanwhile: that one stays, and the next pull sends it (BUG-241)', async () => {
    const { pulling } = await pullFromTheGlobalKey();
    server.optOutMode = 'held';
    await storageFull([OPT_OUT], async () => {
      server.heldResponses[0]();
      await vi.waitFor(() => expect(server.heldOptOuts.length).toBe(1));
      getPendingSyncSummary(OWNER);
      server.upsertMode = 'fail';
      storage.saveUser(user(200));
      await flush();
      server.heldOptOuts[0]();
      await pulling;
    });
    expect(lsGet(PROFILE_OWN)).toMatchObject({ value: { totalXP: 200 } });
    server.upsertMode = 'ok';
    server.optOutMode = 'ok';
    await pull();
    expect(server.profileUpserts.at(-1)).toBe(200);
    expect(lsGet(PROFILE_OWN)).toBeNull();
  });

  it('moved, then sent by another tab\'s pull: this pull does not send it again', async () => {
    const { pulling } = await pullFromTheGlobalKey();
    vi.resetModules();
    const other = await import('../../pwa/js/storage.js');
    await storageFull([OPT_OUT], async () => {
      server.upsertMode = 'ok';
      await (await other.db.loadFromRemote(OWNER)).backfilled;
      expect(server.optOutsSent).toBe(1);
      expect(lsGet('profileSyncPending')).toBeNull();
      expect(lsGet(PROFILE_OWN)).toBeNull();
      server.heldResponses.splice(0).forEach(release => release());
      await pulling;
    });
    expect(server.optOutsSent).toBe(1);
  });
});
