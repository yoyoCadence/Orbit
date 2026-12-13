// @vitest-environment jsdom
/**
 * BUG-237: the account's own snapshot could not be stored (storage full), so
 * BUG-228 wrote each save's snapshot over the owner's v1.21 global one. Saved
 * 30 (its upload still on its way), then 20 (its upload failing): the global
 * one held 20. 30's confirmation cleared it, taking it for the older v1.21
 * one: the server and the cache kept 30, and 20 was lost.
 * The server of the BUG-219 test, its upserts held or failed one by one; real
 * storage.js, the Supabase client faked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { session: null } })));
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, storage: { from: vi.fn() } },
}));

import { storage, db } from '../../pwa/js/storage.js';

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
    next: [],     // per upsert: 'hold' (answered on release()), 'fail', or as upsertMode
    release: null,
  };
  const table = name => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      single: () => Promise.resolve({ data: name === 'energy' ? server.energy : name === 'profiles' ? server.profile : null, error: null }),
      order: () => Promise.resolve({ data: [], error: null }),
      upsert: async row => {
        const next = server.next.shift();
        if (next === 'fail' || (!next && server.upsertMode === 'fail')) return { data: null, error: new Error('offline') };
        if (next === 'hold') await new Promise(resolve => { server.release = resolve; });
        if (name === 'energy') {
          server.energyUpserts.push(row.current_energy);
          server.energy = { ...server.energy, ...row };
        }
        if (name === 'profiles') {
          server.profileUpserts.push(row.total_xp);
          server.profile = { ...server.profile, ...row };
        }
        return { data: null, error: null };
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

/** Like storageFull, but `growOnly` keys take a value no longer than the one stored (#397 review). */
async function noRoomToGrow(fullKeys, growOnly, run) {
  const setItem = Storage.prototype.setItem;
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (fullKeys.some(k => key === `${PREFIX}${k}`)) throw new globalThis.DOMException('full', 'QuotaExceededError');
    if (growOnly.some(k => key === `${PREFIX}${k}`) && String(value).length > (localStorage.getItem(key) ?? '').length) {
      throw new globalThis.DOMException('full', 'QuotaExceededError');
    }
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

describe('BUG-237: an older save\'s confirmation, the global one holding a newer save', () => {
  it('energy: the next pull sends the newer one', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    await storageFull([`energySyncPending:${OWNER}`], async () => {
      server.next = ['hold', 'fail'];
      storage.saveEnergy(energy(30), OWNER);              // its upload on its way
      await flush();
      storage.saveEnergy(energy(20), OWNER);              // its upload failing
      await flush();
      expect(lsGet('energySyncPending').value).toEqual(energy(20));
      server.release();                                   // 30 confirmed
      await flush();
      await flush();
    });
    expect(lsGet('energySyncPending')?.value).toEqual(energy(20));
    await pull();
    expect(server.energyUpserts).toEqual([30, 20]);
    expect(server.energy.current_energy).toBe(20);
    expect(lsGet('energy')).toMatchObject({ currentEnergy: 20 });
    expect(lsGet('energySyncPending')).toBeNull();
    await pull();
    expect(server.energyUpserts).toEqual([30, 20]);
  });

  it('the profile: likewise', async () => {
    lsSet('profileSyncPending', { ownerId: OWNER, value: user(100) });
    await storageFull([`profileSyncPending:${OWNER}`], async () => {
      server.next = ['hold', 'fail'];
      storage.saveUser(user(300));
      await flush();
      storage.saveUser(user(200));
      await flush();
      server.release();
      await flush();
      await flush();
    });
    await pull();
    expect(server.profileUpserts.at(-1)).toBe(200);
    expect(lsGet('profileSyncPending')).toBeNull();
  });
});

describe('BUG-237: no room for the mark (#397 review)', () => {
  it('energy: stored unmarked in the older one\'s space, kept past the older save\'s confirmation, sent by the next pull', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    await noRoomToGrow([`energySyncPending:${OWNER}`], ['energySyncPending'], async () => {
      server.next = ['hold', 'fail'];
      storage.saveEnergy(energy(30), OWNER);
      await flush();
      storage.saveEnergy(energy(20), OWNER);
      await flush();
      expect(lsGet('energySyncPending')).toEqual({ ownerId: OWNER, value: energy(20) });
      server.release();
      await flush();
      await flush();
    });
    expect(lsGet('energySyncPending')?.value).toEqual(energy(20));
    await pull();
    expect(server.energyUpserts).toEqual([30, 20]);
    expect(server.energy.current_energy).toBe(20);
    expect(lsGet('energySyncPending')).toBeNull();
    await pull();
    expect(server.energyUpserts).toEqual([30, 20]);
  });

  it('unmarked, then the newer save\'s own confirmation: the global one goes', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    await noRoomToGrow([`energySyncPending:${OWNER}`], ['energySyncPending'], async () => {
      server.next = ['fail'];
      storage.saveEnergy(energy(30), OWNER);
      await flush();
      storage.saveEnergy(energy(20), OWNER);
      await flush();
    });
    expect(lsGet('energySyncPending')).toBeNull();
    await pull();
    expect(server.energyUpserts).toEqual([20]);
  });
});

describe('BUG-237: a newer save stored nowhere, then confirmed (#397 review)', () => {
  it('the global one marked: it goes, no pull sends the older one', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    await storageFull([`energySyncPending:${OWNER}`], async () => {
      server.next = ['fail'];
      storage.saveEnergy(energy(30), OWNER);              // its upload failing
      await flush();
    });
    expect(lsGet('energySyncPending')).toMatchObject({ value: energy(30), replacing: true });
    await storageFull([`energySyncPending:${OWNER}`, 'energySyncPending'], async () => {
      storage.saveEnergy(energy(20), OWNER);              // stored nowhere, confirmed
      await flush();
      await flush();
    });
    expect(lsGet('energySyncPending')).toBeNull();
    await pull();
    expect(server.energyUpserts).toEqual([20]);
    expect(server.energy.current_energy).toBe(20);
  });

  it('the global one unmarked (no room for the mark): it goes too', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    await noRoomToGrow([`energySyncPending:${OWNER}`], ['energySyncPending'], async () => {
      server.next = ['fail'];
      storage.saveEnergy(energy(5), OWNER);
      await flush();
      expect(lsGet('energySyncPending')).toEqual({ ownerId: OWNER, value: energy(5) });
      storage.saveEnergy(energy(100), OWNER);             // longer: stored nowhere, confirmed
      await flush();
      await flush();
    });
    expect(lsGet('energySyncPending')).toBeNull();
    await pull();
    expect(server.energyUpserts).toEqual([100]);
    expect(server.energy.current_energy).toBe(100);
  });
});

describe('BUG-237: what stays as it was', () => {
  it('the newer save\'s own confirmation: the global one goes, no pull sends it again', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    await storageFull([`energySyncPending:${OWNER}`], async () => {
      server.next = ['fail'];
      storage.saveEnergy(energy(30), OWNER);
      await flush();
      storage.saveEnergy(energy(20), OWNER);              // confirmed
      await flush();
    });
    expect(lsGet('energySyncPending')).toBeNull();
    await pull();
    expect(server.energyUpserts).toEqual([20]);
  });

  it('a v1.21 global one (not written over here): a save\'s confirmation clears it, no pull sends it', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    storage.saveEnergy(energy(30), OWNER);
    await flush();
    expect(lsGet('energySyncPending')).toBeNull();
    await pull();
    expect(server.energyUpserts).toEqual([30]);
  });

  it('moved to the account\'s own key once storable (its upload failing): stored there as the save wrote it, sent by the next pull', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    await storageFull([`energySyncPending:${OWNER}`], async () => {
      server.next = ['fail'];
      storage.saveEnergy(energy(30), OWNER);
      await flush();
    });
    server.upsertMode = 'fail';
    await expect(pull()).rejects.toThrow('offline');
    expect(lsGet('energySyncPending')).toBeNull();
    expect(lsGet(`energySyncPending:${OWNER}`)).toEqual({ ownerId: OWNER, value: energy(30) });
    server.upsertMode = 'ok';
    await pull();
    expect(server.energyUpserts).toEqual([30]);
    expect(lsGet(`energySyncPending:${OWNER}`)).toBeNull();
  });

  it('written over here, then the account\'s own one stored: the global one goes', async () => {
    lsSet('energySyncPending', { ownerId: OWNER, value: energy(60) });
    await storageFull([`energySyncPending:${OWNER}`], async () => {
      server.next = ['fail'];
      storage.saveEnergy(energy(30), OWNER);
      await flush();
    });
    server.next = ['fail'];
    storage.saveEnergy(energy(20), OWNER);                // stored in its own key
    await flush();
    expect(lsGet('energySyncPending')).toBeNull();
    await pull();
    expect(server.energyUpserts).toEqual([20]);
  });
});
