// @vitest-environment jsdom
/**
 * BUG-218: energy this device uses while a pull runs. The pull wrote the
 * server's answer to the cache, and the answer may predate the spend: the app
 * read the older energy back, and the next save, computed from it, uploaded
 * it, undoing the spend on the server too.
 * A small energy table whose answer and writes can be held, and a tasks table
 * for the delete a pull sends before its queries.
 * Real storage.js; the Supabase client is faked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { session: null } })));
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, storage: { from: vi.fn() } },
}));

import { storage, db } from '../../pwa/js/storage.js';
import { recordSessionDeletion, recordSessionDeletionLocalSettled } from '../../pwa/js/platform/sessionDeletionLog.js';

const PREFIX = 'yoyo_';
const OWNER = 'user-abc';
const ENERGY_PENDING = `energySyncPending:${OWNER}`;
const TASKS_PENDING = `taskSyncPending:${OWNER}`;
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const PROFILE_DB = { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: 150, created_at: '2026-01-01' };
const energy = current => ({ currentEnergy: current, maxEnergy: 100, lastResetDate: '2026-04-13' });
const cachedEnergy = () => lsGet('energy')?.currentEnergy;

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

/**
 * The tables; `holdAnswer` is a deferred the test releases; `writeMode` 'fail'
 * refuses energy upserts and task deletes, 'hold' keeps them in `heldWrites`
 * until called.
 */
function makeServer() {
  const server = {
    energy: { user_id: OWNER, current_energy: 80, max_energy: 100, last_reset_date: '2026-04-13' },
    holdAnswer: null, holdProfilePush: null, profilePushing: false,
    writeMode: 'ok', heldWrites: [], queried: false,
    holdEach: false, answers: [],                         // holdEach: every read held on its own deferred
  };
  const write = apply => {
    if (server.writeMode === 'fail') return Promise.resolve({ data: null, error: new Error('offline') });
    if (server.writeMode === 'hold') {
      const reply = deferred();
      server.heldWrites.push(() => { apply(); reply.resolve({ data: null, error: null }); });
      return reply.promise;
    }
    apply();
    return Promise.resolve({ data: null, error: null });
  };
  const energyTable = () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      single: () => {
        server.queried = true;
        const read = { ...server.energy };
        if (server.holdEach) {
          const answer = deferred();
          server.answers.push(answer);
          return answer.promise.then(() => ({ data: read, error: null }));
        }
        return (server.holdAnswer ? server.holdAnswer.promise : Promise.resolve()).then(() => ({ data: read, error: null }));
      },
      upsert: r => write(() => { server.energy = { ...server.energy, ...r }; }),
    };
    return chain;
  };
  const tasks = () => {
    let op = 'select';
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      delete: () => { op = 'delete'; return chain; },
      order: () => Promise.resolve({ data: [], error: null }),
      upsert: () => Promise.resolve({ data: null, error: null }),
      then: (resolve, reject) => (op === 'delete' ? write(() => {}) : Promise.resolve({ data: null, error: null }))
        .then(resolve, reject),
    };
    return chain;
  };
  const other = data => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      single: () => Promise.resolve({ data, error: null }),
      order: () => Promise.resolve({ data: [], error: null }),
      upsert: () => {
        if (data !== PROFILE_DB || !server.holdProfilePush) return Promise.resolve({ data: null, error: null });
        server.profilePushing = true;
        return server.holdProfilePush.promise.then(() => ({ data: null, error: null }));
      },
    };
    return chain;
  };
  mockFrom.mockImplementation(name => {
    if (name === 'energy') return energyTable();
    if (name === 'tasks') return tasks();
    if (name === 'profiles') return other(PROFILE_DB);
    return other(null);
  });
  return server;
}

let server;
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
  lsSet('user', { id: OWNER, name: 'Alice' });
  lsSet(`sessionSyncCutover:v1.21:${OWNER}`, { ownerId: OWNER, completed: true });
  lsSet('energy', energy(80));
  server = makeServer();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

/** Starts a pull and waits until its queries have read the table; `done()` lets the answer through. */
async function pullAnswerHeld() {
  server.holdAnswer = deferred();
  const pull = db.loadFromRemote(OWNER);
  await vi.waitFor(() => expect(server.queried).toBe(true));
  return async () => {
    server.holdAnswer.resolve();
    await pull;
  };
}

describe('BUG-218: energy used here while the pull waits for the answer', () => {
  it('its upload confirmed: the energy left here, and the server keeps it', async () => {
    const done = await pullAnswerHeld();
    storage.saveEnergy(energy(30), OWNER);
    await flush();
    expect(server.energy.current_energy).toBe(30);
    await done();

    expect(cachedEnergy()).toBe(30);
    // The next spend is computed from what the cache holds: from 80, it would put the 50 back.
    storage.saveEnergy(energy(cachedEnergy() - 10), OWNER);
    await flush();
    expect(server.energy.current_energy).toBe(20);
  });

  it('its upload failing: the energy left here, still waiting, and the next pull sends it', async () => {
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    storage.saveEnergy(energy(30), OWNER);
    await flush();
    await done();

    expect(cachedEnergy()).toBe(30);
    expect(lsGet(ENERGY_PENDING)?.value.currentEnergy).toBe(30);
    server.writeMode = 'ok';
    server.holdAnswer = null;
    await db.loadFromRemote(OWNER);
    expect(server.energy.current_energy).toBe(30);
    expect(cachedEnergy()).toBe(30);
    expect(lsGet(ENERGY_PENDING)).toBeNull();
  });
});

// #353 review: the other writer of energy here, an interrupted undo finished
// on load (another tab's), marks it as a save does.
describe('BUG-218: an interrupted undo finished here (another tab\'s load) while the pull waits for the answer', () => {
  it('its energy confirmed by that tab\'s pull before the answer lands: the energy it gave back', async () => {
    const done = await pullAnswerHeld();                     // reads 80
    recordSessionDeletion(OWNER, 's1', '2026-04-13T01:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 95 });
    storage.recoverPendingSessionDeletions(OWNER, '2026-04-13T02:00:00.000Z');
    expect(cachedEnergy()).toBe(95);
    server.energy.current_energy = 95;                       // that tab's pull sends it, and it is confirmed
    localStorage.removeItem(`${PREFIX}${ENERGY_PENDING}`);
    await done();

    expect(cachedEnergy()).toBe(95);
  });

  // Recovery runs on every load: with only settled entries it changes no
  // energy, and must not count as a save here (#353 review).
  it('only undos already finished: not a save here, the answer is written', async () => {
    recordSessionDeletion(OWNER, 's1', '2026-04-13T01:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 95 });
    recordSessionDeletionLocalSettled(OWNER, 's1', '2026-04-13T02:00:00.000Z');
    server.energy.current_energy = 50;                       // changed on another device before the pull
    const done = await pullAnswerHeld();
    storage.recoverPendingSessionDeletions(OWNER, '2026-04-13T03:00:00.000Z');
    await done();

    expect(cachedEnergy()).toBe(50);
  });
});

describe('BUG-218: energy used here before the queries were sent, its upload confirmed only after they read', () => {
  it('the energy left here', async () => {
    // A delete waits when the pull starts, so the pull sends it just before
    // its queries; the spend is made while that is held, and its upload is
    // held until the queries have read the table.
    lsSet(TASKS_PENDING, { ownerId: OWNER, value: [], deletedIds: ['00000000-0000-4000-8000-000000000008'] });
    server.writeMode = 'hold';
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.heldWrites).toHaveLength(1));      // the pull's delete
    storage.saveEnergy(energy(30), OWNER);
    await vi.waitFor(() => expect(server.heldWrites).toHaveLength(2));      // the spend's upload
    server.heldWrites[0]();
    await vi.waitFor(() => expect(server.queried).toBe(true));
    server.writeMode = 'ok';
    server.heldWrites[1]();
    await vi.waitFor(() => expect(lsGet(ENERGY_PENDING)).toBeNull());       // confirmed, after the read
    server.holdAnswer.resolve();
    await pull;

    expect(server.energy.current_energy).toBe(30);
    expect(cachedEnergy()).toBe(30);
  });
});

describe('BUG-218: what this device did not touch: the server\'s energy', () => {
  it('changed on another device before the pull', async () => {
    server.energy.current_energy = 50;
    await db.loadFromRemote(OWNER);

    expect(cachedEnergy()).toBe(50);
  });

  it('changed on another device while the pull waits for the answer (this device did nothing)', async () => {
    const done = await pullAnswerHeld();
    server.energy.current_energy = 50;                       // after the query read
    await done();

    expect(cachedEnergy()).toBe(80);                         // as the answer has it; the next pull brings 50
  });

  it('used here and confirmed before the queries, then changed on another device before they read: the other device\'s', async () => {
    // A profile change waits, so the pull pushes it first; the spend is made
    // and confirmed while that is held. The cache is compared from when the
    // queries are sent, not from the start of the pull.
    lsSet('user', { id: OWNER, name: 'Alice', _syncPending: true });
    server.holdProfilePush = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.profilePushing).toBe(true));
    storage.saveEnergy(energy(30), OWNER);
    await flush();
    expect(lsGet(ENERGY_PENDING)).toBeNull();                // confirmed
    server.energy.current_energy = 60;                       // then the other device's
    server.holdProfilePush.resolve();
    await pull;

    expect(cachedEnergy()).toBe(60);
  });

  // #353 review: another tab's pull writing its own answer is not a save here.
  it('two tabs pull at once, the one with the older answer writing first: the newer answer', async () => {
    server.energy.current_energy = 50;
    server.holdEach = true;
    const first = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.answers).toHaveLength(1));   // reads 50
    server.energy.current_energy = 30;                                // spent on another device
    const second = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.answers).toHaveLength(2));   // reads 30
    server.answers[0].resolve();
    await first;
    expect(cachedEnergy()).toBe(50);
    server.answers[1].resolve();
    await second;

    expect(cachedEnergy()).toBe(30);
  });

  it('no energy cached when the pull writes: the server\'s', async () => {
    const done = await pullAnswerHeld();
    localStorage.removeItem(`${PREFIX}energy`);
    await done();

    expect(cachedEnergy()).toBe(80);
  });

  it('no energy cached when the pull writes, though energy waits to upload: the server\'s, not left empty', async () => {
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    storage.saveEnergy(energy(30), OWNER);
    await flush();
    localStorage.removeItem(`${PREFIX}energy`);
    await done();

    expect(cachedEnergy()).toBe(80);
    expect(lsGet(ENERGY_PENDING)?.value.currentEnergy).toBe(30);   // still sent by the next pull
  });

  it('the cache another account\'s when the pull writes, even with this account\'s energy waiting: not kept', async () => {
    const done = await pullAnswerHeld();
    lsSet('user', { id: 'guest-1' });
    lsSet('energy', energy(10));
    lsSet(ENERGY_PENDING, { ownerId: OWNER, value: energy(30) });
    await done();

    expect(cachedEnergy()).toBe(80);                         // as main wrote it before BUG-218
  });
});

describe('BUG-218: the cache was not this account\'s when the queries were sent (another tab signed in meanwhile)', () => {
  beforeEach(() => {
    lsSet('user', { id: 'guest-1' });
    lsSet('energy', energy(10));
  });

  const otherTabSignsIn = () => {
    lsSet('user', { id: OWNER, name: 'Alice' });
    lsSet('energy', energy(30));
  };

  it('its energy waiting to upload: kept', async () => {
    const done = await pullAnswerHeld();
    otherTabSignsIn();
    lsSet(ENERGY_PENDING, { ownerId: OWNER, value: energy(30) });
    await done();

    expect(cachedEnergy()).toBe(30);
  });

  it('nothing waiting: the server\'s', async () => {
    const done = await pullAnswerHeld();
    otherTabSignsIn();
    await done();

    expect(cachedEnergy()).toBe(80);
  });
});
