// @vitest-environment jsdom
/**
 * BUG-217: a task deleted here while storage is full. The pending snapshot
 * could not be stored, and this page kept only changed tasks (#335 review),
 * not deletes: nothing held the delete. A pull sent nothing for it, and wrote
 * back the task from an answer that predated it; the next save did not send
 * it either, and the sync status said nothing waited.
 * The tasks table of bug214-task-pull-races.test.js.
 * Real storage.js; the Supabase client is faked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { session: null } })));
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, storage: { from: vi.fn() } },
}));

import { storage, db } from '../../pwa/js/storage.js';

const PREFIX = 'yoyo_';
const OWNER = 'user-abc';
const PENDING = `taskSyncPending:${OWNER}`;
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const PROFILE_DB = { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: 150, created_at: '2026-01-01' };
const ENERGY_DB = { current_energy: 80, max_energy: 100, last_reset_date: '2026-04-13' };
const ID = n => `00000000-0000-4000-8000-00000000000${n}`;
const task = (n, name = `t${n}`) => ({
  id: ID(n), name, category: 'focus', impactType: 'task', taskNature: 'growth', value: 'A',
  difficulty: 1, resistance: 1, emoji: null, dailyXpCap: 100, cooldownMinutes: 0, minEffectiveMinutes: 0,
  isDefault: false, reason: null, successCriteria: null, valueConfidence: 100, createdAt: '2026-03-01',
});
const row = t => ({
  user_id: OWNER, id: t.id, name: t.name, category: t.category, impact_type: t.impactType,
  task_nature: t.taskNature, value: t.value, difficulty: t.difficulty, resistance: t.resistance, emoji: null,
  daily_xp_cap: 100, cooldown_minutes: 0, min_effective_minutes: 0, is_default: false, reason: null,
  success_criteria: null, value_confidence: 100, created_at: t.createdAt,
});
/** The cached tasks, by name, in this device's order. */
const cachedNames = () => (lsGet('tasks') ?? []).map(t => t.name);
const serverNames = () => [...server.rows.values()].map(r => r.name);

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

/**
 * The tasks table; `holdAnswer` and `holdEnergyPush` are deferreds the test
 * releases; `writeMode` 'fail' refuses upserts and deletes, 'hold' keeps them
 * in `heldWrites` until called. `upserted`: the ids of every upsert sent.
 */
function makeServer() {
  const rows = new Map();
  const server = {
    rows, holdAnswer: null, holdEnergyPush: null, energyPushing: false,
    writeMode: 'ok', heldWrites: [], queried: false, upserted: [],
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
  const tasks = () => {
    let op = 'select';
    let ids = [];
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: (_column, values) => { ids = values; return chain; },
      delete: () => { op = 'delete'; return chain; },
      order: () => {
        server.queried = true;
        const read = [...rows.values()];
        return (server.holdAnswer ? server.holdAnswer.promise : Promise.resolve()).then(() => ({ data: read, error: null }));
      },
      upsert: list => {
        server.upserted.push(...[list].flat().map(r => r.id));
        return write(() => { for (const r of [list].flat()) rows.set(r.id, r); });
      },
      then: (resolve, reject) => (op === 'delete'
        ? write(() => { for (const id of ids) rows.delete(id); })
        : Promise.resolve({ data: null, error: null })).then(resolve, reject),
    };
    return chain;
  };
  const table = data => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      single: () => Promise.resolve({ data, error: null }),
      order: () => Promise.resolve({ data: [], error: null }),
      upsert: () => {
        if (data !== ENERGY_DB || !server.holdEnergyPush) return Promise.resolve({ data: null, error: null });
        server.energyPushing = true;
        return server.holdEnergyPush.promise.then(() => ({ data: null, error: null }));
      },
    };
    return chain;
  };
  mockFrom.mockImplementation(name => {
    if (name === 'tasks') return tasks();
    if (name === 'profiles') return table(PROFILE_DB);
    if (name === 'energy') return table(ENERGY_DB);
    return table(null);
  });
  return server;
}

let server;
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
  lsSet('user', { id: OWNER });
  lsSet(`sessionSyncCutover:v1.21:${OWNER}`, { ownerId: OWNER, completed: true });
  server = makeServer();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

// What this page keeps for a change it could not store (storage full) is
// module state: a test failing before its last pull would hand it to the next
// one. Saving no tasks, with storage working, stores them and forgets it
// (#351 review).
afterEach(() => {
  vi.restoreAllMocks();
  server.writeMode = 'fail';
  lsSet('user', { id: OWNER });
  storage.saveTasks([], OWNER);
});

/** The server and this device hold these tasks; returns the list the page keeps. */
function both(...tasks) {
  for (const t of tasks) server.rows.set(t.id, row(t));
  lsSet('tasks', tasks);
  return storage.getTasks();
}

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


/** These keys (by default the pending snapshot) cannot be stored (storage full) while `run` runs. */
async function storageFull(run, keys = [PENDING]) {
  const setItem = Storage.prototype.setItem;
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (keys.some(k => key === `${PREFIX}${k}`)) throw new globalThis.DOMException('full', 'QuotaExceededError');
    return setItem.call(this, key, value);
  });
  try {
    await run();
  } finally {
    full.mockRestore();
  }
}

describe('BUG-217: storage full, a task deleted here, its delete failing', () => {
  it('waits: the sync status says so', async () => {
    const memory = both(task(1), task(2));
    await storageFull(async () => {
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    });

    expect(storage.getPendingSyncSummary(OWNER).tasks).toBe(true);
  });

  it('the next pull sends it before its queries: stays deleted, here and on the server', async () => {
    const memory = both(task(1), task(2));
    await storageFull(async () => {
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    });
    server.writeMode = 'ok';
    await db.loadFromRemote(OWNER);

    expect(serverNames()).toEqual(['t1']);
    expect(cachedNames()).toEqual(['t1']);
    expect(storage.getPendingSyncSummary(OWNER).tasks).toBe(false);
  });

  it('the pull cannot send it (another account signed in meanwhile): the pull fails, and it still waits', async () => {
    const memory = both(task(1), task(2));
    await storageFull(async () => {
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    });
    server.writeMode = 'ok';
    // Energy waits too, so the pull pushes it first; the session changes
    // while that is held, and the delete sent after it is refused.
    lsSet(`energySyncPending:${OWNER}`, { ownerId: OWNER, value: { currentEnergy: 30, maxEnergy: 100, lastResetDate: '2026-04-13' } });
    server.holdEnergyPush = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.energyPushing).toBe(true));
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'user-other' } } } });
    server.holdEnergyPush.resolve();
    await expect(pull).rejects.toThrow();

    expect(serverNames()).toEqual(['t1', 't2']);
    expect(storage.getPendingSyncSummary(OWNER).tasks).toBe(true);
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
    server.holdEnergyPush = null;
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['t1']);
    expect(cachedNames()).toEqual(['t1']);
  });

  it('made while the pull sends what was waiting, before its queries: sent by the pull, stays deleted', async () => {
    const memory = both(task(1), task(2));
    lsSet(PENDING, { ownerId: OWNER, value: [], deletedIds: [ID(8)] });
    server.writeMode = 'hold';
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.heldWrites).toHaveLength(1));   // the pull's delete
    await storageFull(async () => {
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    });
    server.writeMode = 'ok';
    server.heldWrites[0]();
    await pull;

    expect(serverNames()).toEqual(['t1']);
    expect(cachedNames()).toEqual(['t1']);
  });

  it('and another change saved while storage is still full: both sent by the next pull', async () => {
    const memory = both(task(1), task(2));
    await storageFull(async () => {
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
      storage.saveTasks([{ ...memory[0], name: 'renamed' }], OWNER);
      await flush();
    });
    server.writeMode = 'ok';
    await db.loadFromRemote(OWNER);

    expect(serverNames()).toEqual(['renamed']);
    expect(cachedNames()).toEqual(['renamed']);
  });

  it('then added back (undone) while storage is still full: sent as a task, not a delete', async () => {
    const memory = both(task(1), task(2));
    await storageFull(async () => {
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
      storage.saveTasks([memory[0], memory[1]], OWNER);
      await flush();
    });
    server.writeMode = 'ok';
    await db.loadFromRemote(OWNER);

    expect(serverNames()).toEqual(['t1', 't2']);
    expect(cachedNames()).toEqual(['t1', 't2']);
  });

  it('the pull\'s answer predates it and the cache holds no task list when it writes: not written back', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    await storageFull(async () => {
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    });
    localStorage.removeItem(`${PREFIX}tasks`);
    await done();

    expect(cachedNames()).toEqual(['t1']);
  });

  it('renamed before (its snapshot stored), then deleted with storage full; no task list when the pull writes: not written back', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    storage.saveTasks([memory[0], { ...memory[1], name: 'renamed' }], OWNER);
    await flush();
    expect(lsGet(PENDING)?.value.map(t => t.name)).toEqual(['renamed']);   // the stored copy
    await storageFull(async () => {
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    });
    localStorage.removeItem(`${PREFIX}tasks`);
    await done();

    // The page's delete outweighs the snapshot's older version of it.
    expect(cachedNames()).toEqual(['t1']);
  });
});

describe('BUG-217: storage full, a task deleted here, its delete confirmed', () => {
  it('nothing waits after, and the next pull does not send it again', async () => {
    const memory = both(task(1), task(2));
    await storageFull(async () => {
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    });
    expect(serverNames()).toEqual(['t1']);
    expect(storage.getPendingSyncSummary(OWNER).tasks).toBe(false);

    server.writeMode = 'hold';                          // a delete sent now would be held
    await db.loadFromRemote(OWNER);
    expect(server.heldWrites).toHaveLength(0);
    expect(cachedNames()).toEqual(['t1']);
  });
});

// #354 review: another tab's pull, or a page whose cache write failed too.
describe('BUG-217: storage full, a task deleted here, its delete failing, then', () => {
  /** Another tab's pull writes the server's list back: it knows nothing of this page's delete. */
  const otherTabWritesItBack = () => lsSet('tasks', [task(1), task(2)]);

  it('another tab writes it back into the cache, and this page saves with storage working: still deleted, never uploaded', async () => {
    const memory = both(task(1), task(2));
    await storageFull(async () => {
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    });
    otherTabWritesItBack();
    server.writeMode = 'hold';                               // the save's writes, held to look at
    storage.saveTasks([{ ...memory[0], name: 'renamed' }], OWNER);
    await flush();

    expect(cachedNames()).toEqual(['renamed']);
    expect(lsGet(PENDING)?.value.map(t => t.name)).toEqual(['renamed']);
    expect(lsGet(PENDING)?.deletedIds).toContain(ID(2));
    server.writeMode = 'ok';
    server.heldWrites.forEach(write => write());
    await flush();
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['renamed']);
    expect(cachedNames()).toEqual(['renamed']);
  });

  it('another tab writes it back into the cache, and this page saves with storage still full: sent as a delete only', async () => {
    const memory = both(task(1), task(2));
    await storageFull(async () => {
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    });
    otherTabWritesItBack();
    server.writeMode = 'ok';
    await storageFull(async () => {
      storage.saveTasks([{ ...memory[0], name: 'renamed' }], OWNER);
      await flush();
    });

    expect(serverNames()).toEqual(['renamed']);
    expect(cachedNames()).toEqual(['renamed']);
    expect(storage.getPendingSyncSummary(OWNER).tasks).toBe(false);
  });

  it('added back while the pull sends the delete: the task stays here and waits until its upload is confirmed', async () => {
    const memory = both(task(1), task(2));
    await storageFull(async () => {
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    });
    server.writeMode = 'hold';
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.heldWrites).toHaveLength(1));      // the pull's delete
    await storageFull(async () => {
      storage.saveTasks([memory[0], memory[1]], OWNER);                     // added back: its upload held
      await flush();
    });
    expect(server.heldWrites).toHaveLength(2);
    server.writeMode = 'ok';
    server.heldWrites[0]();                                                  // the pull's delete confirmed
    await vi.waitFor(() => expect(server.queried).toBe(true));
    expect(storage.getPendingSyncSummary(OWNER).tasks).toBe(true);         // the task added back still waits
    server.heldWrites[1]();
    await pull;

    expect(serverNames()).toEqual(['t1', 't2']);
    expect(cachedNames()).toEqual(['t1', 't2']);
  });

  // #354 second review: the pull kept it, as waiting here, from the cache.
  it('another tab writes it back while this page\'s pull runs: the pull does not keep it, and the next save sends the delete', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    await storageFull(async () => {
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    });
    otherTabWritesItBack();
    await done();
    expect(cachedNames()).toEqual(['t1']);

    // The app reads the cache again after a pull.
    server.writeMode = 'ok';
    storage.saveTasks(storage.getTasks().map(t => ({ ...t, name: 'renamed' })), OWNER);
    await flush();
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['renamed']);
    expect(cachedNames()).toEqual(['renamed']);
  });

  // #354 second review: the save removed only the deletes waiting here, not
  // every task it sends as one.
  it('added with storage full, written into the cache by another tab before its upload is confirmed, then deleted here: sent as a delete only', async () => {
    const memory = both(task(1));
    server.writeMode = 'hold';
    await storageFull(async () => {
      storage.saveTasks([memory[0], task(3)], OWNER);                      // the task list not stored either
      await flush();
    }, [PENDING, 'tasks']);
    server.rows.set(ID(3), row(task(3)));                                   // the upload landed, its answer not back yet
    lsSet('tasks', [task(1), task(3)]);                                     // another tab's pull
    server.writeMode = 'ok';
    server.upserted = [];
    await storageFull(async () => {
      storage.saveTasks([memory[0]], OWNER);                               // deleted here
      await flush();
    });

    expect(server.upserted).not.toContain(ID(3));
    expect(serverNames()).toEqual(['t1']);
    expect(cachedNames()).toEqual(['t1']);
  });

  it('the task list not stored either, then added back: sent as a task, not deleted by the next pull', async () => {
    const memory = both(task(1), task(2));
    await storageFull(async () => {
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    }, [PENDING, 'tasks']);
    server.writeMode = 'ok';
    storage.saveTasks([memory[0], memory[1]], OWNER);
    await flush();
    await db.loadFromRemote(OWNER);

    expect(serverNames()).toEqual(['t1', 't2']);
    expect(cachedNames()).toEqual(['t1', 't2']);
  });
});
