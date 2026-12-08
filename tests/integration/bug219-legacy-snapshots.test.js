// @vitest-environment jsdom
/**
 * BUG-219: v1.21 pre-release builds kept one global pending snapshot per data
 * type. A pull migrates the owner's to its own key (loadOwnerPendingSnapshot),
 * but `saveEnergy()` and the profile writes wrote the owner's key without
 * looking at the global one: it stayed, and once the newer snapshot was sent
 * and cleared, the next pull migrated the older one and sent it, undoing the
 * newer value on the server.
 * A small server that records the energy and profile upserts; real storage.js,
 * the Supabase client faked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { session: null } })));
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, storage: { from: vi.fn() } },
}));

import { storage, db, getPendingSyncSummary, recoverPendingSessionDeletions } from '../../pwa/js/storage.js';
import { recordSessionDeletion } from '../../pwa/js/platform/sessionDeletionLog.js';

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
        if (name === 'energy') {
          server.energyUpserts.push(row.current_energy);
          server.energy = { ...server.energy, ...row };
        }
        if (name === 'profiles') {
          server.profileUpserts.push(row.total_xp);
          server.profile = { ...server.profile, ...row };
        }
        return Promise.resolve({ data: null, error: null });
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

describe('BUG-219: energy saved here over a v1.21 global snapshot of this account', () => {
  beforeEach(() => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
  });

  it('its upload going through: the older one goes, and no pull sends it', async () => {
    storage.saveEnergy(energy(30), OWNER);
    await flush();
    expect(server.energyUpserts).toEqual([30]);

    expect(lsGet('energySyncPending')).toBeNull();
    expect(getPendingSyncSummary(OWNER).energy).toBe(false);
    await pull();
    await pull();
    expect(server.energyUpserts).toEqual([30]);
    expect(server.energy.current_energy).toBe(30);
  });

  it('its upload failing: the next pull sends the newer one only', async () => {
    server.upsertMode = 'fail';
    storage.saveEnergy(energy(30), OWNER);
    await flush();

    server.upsertMode = 'ok';
    await pull();
    await pull();
    expect(server.energyUpserts).toEqual([30]);
    expect(lsGet('energy').currentEnergy).toBe(30);
  });

  it('written by an undo\'s recovery: likewise', async () => {
    server.upsertMode = 'fail';
    lsSet('energy', energy(50));
    recordSessionDeletion(OWNER, 's-gone', '2026-07-17T01:00:00.000Z', { targetTotalXP: 150, targetEnergyCurrent: 40 });
    recoverPendingSessionDeletions(OWNER);
    expect(lsGet(`energySyncPending:${OWNER}`).value.currentEnergy).toBe(40);

    expect(lsGet('energySyncPending')).toBeNull();
  });
});

describe('BUG-219: the global snapshot is another account\'s', () => {
  it('energy saved here leaves it, for that account', async () => {
    lsSet('energySyncPending', { ownerId: 'user-b', value: energy(60) });
    storage.saveEnergy(energy(30), OWNER);
    await flush();

    expect(lsGet('energySyncPending')).toEqual({ ownerId: 'user-b', value: energy(60) });
  });

  it('the profile saved here leaves it too', async () => {
    lsSet('profileSyncPending', { ownerId: 'user-b', value: { id: 'user-b', totalXP: 9 } });
    storage.saveUser(user(200));
    await flush();

    expect(lsGet('profileSyncPending')).toEqual({ ownerId: 'user-b', value: { id: 'user-b', totalXP: 9 } });
  });
});

describe('BUG-219: the profile saved here over a v1.21 global snapshot of this account', () => {
  it('its upload going through: the older one goes, and no pull sends it', async () => {
    lsSet('profileSyncPending', { ownerId: OWNER, value: user(100) });
    storage.saveUser(user(200));
    await flush();
    expect(server.profileUpserts).toEqual([200]);

    expect(lsGet('profileSyncPending')).toBeNull();
    await pull();
    await pull();
    expect(server.profileUpserts).toEqual([200]);
    expect(server.profile.total_xp).toBe(200);
  });

  it('saved through saveUserAndSync, its upload failing: the next pull sends the newer one only', async () => {
    lsSet('profileSyncPending', { ownerId: OWNER, value: user(100) });
    server.upsertMode = 'fail';
    await expect(storage.saveUserAndSync(user(200))).rejects.toThrow('offline');

    server.upsertMode = 'ok';
    await pull();
    await pull();
    expect(server.profileUpserts).toEqual([200]);
  });

  // PRO-014E2: an unmarked snapshot with isPublic false may hold an opt-out
  // made offline in v1.41.17 or earlier; replacing it keeps the opt-out.
  it('the older one holding a leaderboard opt-out: the opt-out is kept', async () => {
    lsSet('profileSyncPending', { ownerId: OWNER, value: { ...user(100), isPublic: false } });
    storage.saveUser(user(200));
    await flush();

    expect(lsGet('profileSyncPending')).toBeNull();
    expect(lsGet(`leaderboardOptOutPending:${OWNER}`)).toEqual({ ownerId: OWNER });
  });
});

// #362 review (Codex): removed before the new one was stored, storage full,
// neither was left. Now it goes once the new one is stored, or sent.
describe('#362 review: this account\'s own snapshot cannot be stored (storage full)', () => {
  it('energy, its upload failing: the global one is not removed first', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    server.upsertMode = 'fail';
    await storageFull([`energySyncPending:${OWNER}`], async () => {
      storage.saveEnergy(energy(30), OWNER);
      await flush();
    });

    expect(lsGet('energySyncPending')).toEqual({ ownerId: OWNER, value: energy(60) });
  });

  it('energy, its upload going through: then it goes, and no pull sends it', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    await storageFull([`energySyncPending:${OWNER}`], async () => {
      storage.saveEnergy(energy(30), OWNER);
      await flush();
    });
    expect(server.energyUpserts).toEqual([30]);
    expect(lsGet('energySyncPending')).toBeNull();

    await pull();
    expect(server.energyUpserts).toEqual([30]);
  });

  it('the profile, saved through saveUserAndSync, its upload failing: the global one is not removed first', async () => {
    lsSet('profileSyncPending', { ownerId: OWNER, value: user(100) });
    server.upsertMode = 'fail';
    await storageFull([`profileSyncPending:${OWNER}`], async () => {
      await expect(storage.saveUserAndSync(user(200))).rejects.toThrow('offline');
    });

    expect(lsGet('profileSyncPending')).toEqual({ ownerId: OWNER, value: user(100) });
  });

  it('the profile, saved through saveUserAndSync, its upload going through: then it goes', async () => {
    lsSet('profileSyncPending', { ownerId: OWNER, value: user(100) });
    await storageFull([`profileSyncPending:${OWNER}`], async () => {
      await storage.saveUserAndSync(user(200));
    });
    expect(lsGet('profileSyncPending')).toBeNull();

    await pull();
    expect(server.profileUpserts).toEqual([200]);
  });

  it('the profile saved here, its upload going through: it goes, an opt-out it held kept', async () => {
    lsSet('profileSyncPending', { ownerId: OWNER, value: { ...user(100), isPublic: false } });
    await storageFull([`profileSyncPending:${OWNER}`], async () => {
      storage.saveUser(user(200));
      await flush();
    });

    expect(lsGet('profileSyncPending')).toBeNull();
    expect(lsGet(`leaderboardOptOutPending:${OWNER}`)).toEqual({ ownerId: OWNER });
  });

  it('the global one another account\'s: left for that account', async () => {
    lsSet('energySyncPending', { ownerId: 'user-b', value: energy(60) });
    await storageFull([`energySyncPending:${OWNER}`], async () => {
      storage.saveEnergy(energy(30), OWNER);
      await flush();
    });

    expect(lsGet('energySyncPending')).toEqual({ ownerId: 'user-b', value: energy(60) });
  });
});

// #362 review: builds from v1.21.0 on wrote the account's own snapshot while
// a global one (v1.21 pre-release) was there. The pull sent the account's own
// and cleared it; the next read migrated the global one and sent it.
describe('#362 review: this account holds both its own snapshot and an older global one', () => {
  it('energy: the next pulls send its own only', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    lsSet(`energySyncPending:${OWNER}`, { ownerId: OWNER, value: energy(30) });
    lsSet('energy', energy(30));

    await pull();
    await pull();
    expect(server.energyUpserts).toEqual([30]);
    expect(server.energy.current_energy).toBe(30);
    expect(lsGet('energySyncPending')).toBeNull();
    expect(getPendingSyncSummary(OWNER).energy).toBe(false);
  });

  it('the profile: likewise', async () => {
    lsSet('profileSyncPending', { ownerId: OWNER, value: user(100) });
    lsSet(`profileSyncPending:${OWNER}`, { ownerId: OWNER, value: user(200) });
    lsSet('user', user(200));

    await pull();
    await pull();
    expect(server.profileUpserts).toEqual([200]);
    expect(server.profile.total_xp).toBe(200);
  });

  it('read by the sync status first: the global one goes, an opt-out it held kept', () => {
    lsSet('profileSyncPending', { ownerId: OWNER, value: { ...user(100), isPublic: false } });
    lsSet(`profileSyncPending:${OWNER}`, { ownerId: OWNER, value: user(200) });

    expect(getPendingSyncSummary(OWNER).profile).toBe(true);
    expect(lsGet('profileSyncPending')).toBeNull();
    expect(lsGet(`leaderboardOptOutPending:${OWNER}`)).toEqual({ ownerId: OWNER });
  });

  it('another account\'s global one: left for that account', () => {
    lsSet('energySyncPending', { ownerId: 'user-b', value: energy(60) });
    lsSet(`energySyncPending:${OWNER}`, { ownerId: OWNER, value: energy(30) });

    expect(getPendingSyncSummary(OWNER).energy).toBe(true);
    expect(lsGet('energySyncPending')).toEqual({ ownerId: 'user-b', value: energy(60) });
  });
});

// #362 review (Codex): the opt-out a global profile snapshot held could not be
// stored (storage full), and the snapshot, the only thing holding it, went.
describe('#362 review: the opt-out a global profile snapshot holds cannot be stored', () => {
  const OPT_OUT = `leaderboardOptOutPending:${OWNER}`;
  const holdingOptOut = { ownerId: OWNER, value: { ...user(100), isPublic: false } };

  it('read by the sync status with this account\'s own: the global one stays', async () => {
    lsSet('profileSyncPending', holdingOptOut);
    lsSet(`profileSyncPending:${OWNER}`, { ownerId: OWNER, value: user(200) });
    await storageFull([OPT_OUT], async () => {
      expect(getPendingSyncSummary(OWNER).profile).toBe(true);
    });

    expect(lsGet(OPT_OUT)).toBeNull();
    expect(lsGet('profileSyncPending')).toEqual(holdingOptOut);
  });

  it('then storage frees: the next read keeps the opt-out, and the global one goes', async () => {
    lsSet('profileSyncPending', holdingOptOut);
    lsSet(`profileSyncPending:${OWNER}`, { ownerId: OWNER, value: user(200) });
    await storageFull([OPT_OUT], async () => {
      getPendingSyncSummary(OWNER);
    });

    getPendingSyncSummary(OWNER);
    expect(lsGet(OPT_OUT)).toEqual({ ownerId: OWNER });
    expect(lsGet('profileSyncPending')).toBeNull();
  });

  it('the profile saved here, its upload going through: the global one stays', async () => {
    lsSet('profileSyncPending', holdingOptOut);
    await storageFull([OPT_OUT], async () => {
      storage.saveUser(user(200));
      await flush();
    });

    expect(server.profileUpserts).toEqual([200]);
    expect(lsGet('profileSyncPending')).toEqual(holdingOptOut);
  });
});

describe('#362 review: an undo\'s recovery writes the profile too', () => {
  it('over a global profile snapshot of this account: it goes', () => {
    lsSet('profileSyncPending', { ownerId: OWNER, value: user(100) });
    lsSet('energy', energy(50));
    recordSessionDeletion(OWNER, 's-gone', '2026-07-17T01:00:00.000Z', { targetTotalXP: 120, targetEnergyCurrent: 40 });
    recoverPendingSessionDeletions(OWNER);

    expect(lsGet(`profileSyncPending:${OWNER}`).value.totalXP).toBe(120);
    expect(lsGet('profileSyncPending')).toBeNull();
  });
});
