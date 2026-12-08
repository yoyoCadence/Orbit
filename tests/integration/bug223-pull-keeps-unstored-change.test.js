// @vitest-environment jsdom
/**
 * BUG-223: a task added or changed in this page while a pull runs, storage
 * full (the cache could not store it; the pending snapshot could not either,
 * or could). The pull wrote the task back as the server had it, or not at all:
 * the app read that again, so it did not show the task added here, and the
 * next save dropped a rename (the page kept the change only until a save that
 * no longer had it).
 * Real storage.js; the Supabase client is faked.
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
const PENDING = `taskSyncPending:${OWNER}`;
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const PROFILE_DB = { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: 150, created_at: '2026-01-01' };
const ENERGY_DB = { current_energy: 80, max_energy: 100, last_reset_date: '2026-04-13' };
const SERVER_DAY = '2026-12-08';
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
    writeMode: 'ok', heldWrites: [], queried: false, upserted: [], deleted: [],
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
        // created_at is the server's (a column default; uploads do not send it).
        return write(() => {
          for (const r of [list].flat()) rows.set(r.id, { created_at: rows.get(r.id)?.created_at ?? SERVER_DAY, ...r });
        });
      },
      then: (resolve, reject) => (op === 'delete'
        ? (server.deleted.push(...ids), write(() => { for (const id of ids) rows.delete(id); }))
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



describe('BUG-223: storage full while a pull runs, the upload failing', () => {
  it('a task added: the pull keeps it, and the next save sends it', async () => {
    const memory = both(task(1));
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], task(3)], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1', 't3']);
    expect(getPendingSyncSummary(OWNER).tasks).toBe(true);

    // The app reads the cache again after a pull.
    storage.saveTasks(storage.getTasks(), OWNER);
    await flush();
    expect(server.deleted).toEqual([]);
    expect(serverNames()).toEqual(['t1', 't3']);
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toEqual(['t1', 't3']);
  });

  it('a task added: the next pull sends it', async () => {
    const memory = both(task(1));
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], task(3)], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    server.writeMode = 'ok';
    await done();
    await db.loadFromRemote(OWNER);

    expect(serverNames()).toEqual(['t1', 't3']);
    expect(cachedNames()).toEqual(['t1', 't3']);
  });

  it('a task renamed: the pull keeps the new name, and the next save sends it', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], { ...memory[1], name: 't2b' }], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1', 't2b']);

    storage.saveTasks(storage.getTasks(), OWNER);
    await flush();
    expect(serverNames()).toEqual(['t1', 't2b']);
  });

  it('a task renamed, and renamed again by another tab while the pull runs: the other tab\'s kept', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], { ...memory[1], name: 't2b' }], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    lsSet('tasks', [task(1), { ...task(2), name: 't2c' }]);               // another tab
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1', 't2c']);
  });

  it('no task list in the cache when the pull queried, one when it writes: kept as this page has them', async () => {
    const memory = both(task(1));
    localStorage.removeItem(`${PREFIX}tasks`);
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([{ ...memory[0], name: 't1b' }, task(3)], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    lsSet('tasks', [task(1)]);                                               // another tab
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1b', 't3']);
  });

  it('a task deleted (BUG-217): still not kept', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1']);
  });

  it('another account\'s change kept in this page: not written into this account\'s list', async () => {
    lsSet('user', { id: 'user-b' });
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([task(4)], 'user-b');
      await flush();
    }, ['tasks', 'taskSyncPending:user-b']);
    lsSet('user', { id: OWNER });
    server.writeMode = 'ok';
    both(task(1));
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toEqual(['t1']);
  });
});

describe('BUG-223: storage full while a pull runs, then a save', () => {
  it('a task renamed: the save after the pull does not drop the rename, and sends it', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], { ...memory[1], name: 't2b' }], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    server.writeMode = 'ok';
    await done();

    const page = storage.getTasks();
    storage.saveTasks([{ ...page[0], name: 't1b' }, page[1]], OWNER);
    await flush();
    expect(serverNames()).toEqual(['t1b', 't2b']);
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toEqual(['t1b', 't2b']);
  });

  it('only the cache full (the snapshot stored): a task added is in the list the pull writes', async () => {
    const memory = both(task(1));
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], task(3)], OWNER);
      await flush();
    }, ['tasks']);
    expect(lsGet(PENDING).value.map(t => t.name)).toEqual(['t3']);
    server.writeMode = 'ok';
    await done();
    expect(storage.getTasks().map(t => t.name)).toEqual(['t1', 't3']);

    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['t1', 't3']);
    expect(cachedNames()).toEqual(['t1', 't3']);
  });

  it('only the cache full: a task renamed keeps its new name in the list the pull writes', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], { ...memory[1], name: 't2b' }], OWNER);
      await flush();
    }, ['tasks']);
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1', 't2b']);
  });

  it('deleted in another tab while the pull ran, renamed here: kept as this page has it, as the next pull sends it', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], { ...memory[1], name: 't2b' }], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    lsSet('tasks', [task(1)]);                                               // another tab
    server.rows.delete(ID(2));
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1', 't2b']);
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['t1', 't2b']);
    expect(cachedNames()).toEqual(['t1', 't2b']);
  });
});

describe('BUG-223: what the write-back takes from what waits', () => {
  it('a task renamed with its own icon: the pull keeps the new name and this device\'s icon', async () => {
    const memory = both(task(1), { ...task(2), iconImg: 'data:image/png;base64,AAAA' });
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], { ...memory[1], name: 't2b' }], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    server.writeMode = 'ok';
    await done();
    const cached = lsGet('tasks').find(t => t.id === ID(2));
    expect(cached.name).toBe('t2b');
    expect(cached.iconImg).toBe('data:image/png;base64,AAAA');
    expect(cached.createdAt).toBe('2026-03-01');
  });

  // #363 third independent review (P-F-PULL-WINDOW-WRITEBACK).
  it('only the cache full, a task waiting only in the snapshot, a save while the pull sends it: the pull writes it back', async () => {
    const page = both(task(1));
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([...page, task(2)], OWNER);
      await flush();
    }, ['tasks']);
    const reread = storage.getTasks();
    expect(reread.map(t => t.name)).toEqual(['t1']);

    server.writeMode = 'hold';
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.heldWrites.length).toBeGreaterThan(0));
    server.writeMode = 'fail';                                  // this save's own upload fails
    storage.saveTasks([{ ...reread[0], name: 't1b' }], OWNER);
    await flush();
    expect(lsGet(PENDING).value.map(t => t.name)).toEqual(['t1b', 't2']);
    server.writeMode = 'ok';
    while (server.heldWrites.length) {
      server.heldWrites.splice(0).forEach(release => release());
      await flush();
    }
    await pull;

    expect(storage.getTasks().map(t => t.name)).toEqual(['t1b', 't2']);
    // Over the server's version: its createdAt, as the cache never had it.
    expect(lsGet('tasks').find(t => t.id === ID(2)).createdAt).toBe(SERVER_DAY);
  });

  it('a task the cache holds, waiting in a snapshot this page did not write: the cache\'s version is kept', async () => {
    both(task(1), { ...task(2), name: 't2c', iconImg: 'data:image/png;base64,AAAA' });
    const done = await pullAnswerHeld();
    // Another tab's save while the pull ran: its cache write stored, its
    // snapshot did not (an older one stays).
    lsSet(PENDING, { ownerId: OWNER, value: [{ ...task(2), name: 't2b' }], deletedIds: [] });
    await done();
    const cached = lsGet('tasks').find(t => t.id === ID(2));
    expect(cached.name).toBe('t2c');
    expect(cached.iconImg).toBe('data:image/png;base64,AAAA');
  });
});

describe('BUG-223 (#369 review): a change a stored snapshot held, and another tab', () => {
  it('renamed here (only the cache full), then deleted in another tab, its delete confirmed: a save after the pull keeps it deleted', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], { ...memory[1], name: 't2b' }], OWNER);
      await flush();
    }, ['tasks']);
    expect(lsGet(PENDING).value.map(t => t.name)).toEqual(['t2b']);
    // Another tab: its cache and snapshot stored, its delete confirmed.
    lsSet('tasks', [task(1)]);
    localStorage.removeItem(`${PREFIX}${PENDING}`);
    server.rows.delete(ID(2));
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1']);
    storage.saveTasks(storage.getTasks(), OWNER);
    await flush();
    expect(serverNames()).toEqual(['t1']);
  });

  it('same, the other tab\'s delete still waiting: a save after keeps its tombstone, and the next pull deletes it', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], { ...memory[1], name: 't2b' }], OWNER);
      await flush();
    }, ['tasks']);
    lsSet('tasks', [task(1)]);                                               // another tab
    lsSet(PENDING, { ownerId: OWNER, value: [], deletedIds: [ID(2)] });
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1']);
    storage.saveTasks(storage.getTasks(), OWNER);
    await flush();
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['t1']);
    expect(cachedNames()).toEqual(['t1']);
  });

  it('renamed here (only the cache full) while the pull sends a kept change, then renamed again in another tab before the queries: the other tab\'s name', async () => {
    const memory = both(task(1), task(2));
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([{ ...memory[0], name: 't1b' }, memory[1]], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    server.writeMode = 'hold';
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.heldWrites.length).toBeGreaterThan(0));
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([{ ...memory[0], name: 't1b' }, { ...memory[1], name: 't2b' }], OWNER);
      await flush();
    }, ['tasks']);
    // Another tab: its cache and snapshot stored.
    lsSet('tasks', [task(1), { ...task(2), name: 't2c' }]);
    lsSet(PENDING, { ownerId: OWNER, value: [task(1), { ...task(2), name: 't2c' }], deletedIds: [] });
    server.writeMode = 'ok';
    while (server.heldWrites.length) {
      server.heldWrites.splice(0).forEach(release => release());
      await flush();
    }
    await pull;
    expect(lsGet('tasks').find(t => t.id === ID(2)).name).toBe('t2c');
    storage.saveTasks(storage.getTasks(), OWNER);
    await flush();
    expect(server.rows.get(ID(2)).name).toBe('t2c');
  });
});

describe('BUG-223 (#369 second review): a change a stored snapshot held, gone from it', () => {
  /** Renames t2 here while a pull runs: only the cache full (the snapshot stores it), the upload failing. */
  async function renamedWhilePulling(memory) {
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], { ...memory[1], name: 't2b' }], OWNER);
      await flush();
    }, ['tasks']);
    expect(lsGet(PENDING).value.map(t => t.name)).toEqual(['t2b']);
    return done;
  }

  it('another tab\'s pull sent it as it was, its cache write failing: a save after this pull does not undo the rename', async () => {
    const memory = both(task(1), task(2));
    const done = await renamedWhilePulling(memory);
    // The other tab's pull: the snapshot sent and cleared; its cache write failed.
    server.rows.set(ID(2), row({ ...task(2), name: 't2b' }));
    localStorage.removeItem(`${PREFIX}${PENDING}`);
    server.writeMode = 'ok';
    await done();
    storage.saveTasks(storage.getTasks(), OWNER);
    await flush();
    expect(serverNames()).toEqual(['t1', 't2b']);
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toEqual(['t1', 't2b']);
  });

  it('no task list in the cache when the pull writes, deleted in another tab (its delete confirmed): not written back, nor sent', async () => {
    const memory = both(task(1), task(2));
    const done = await renamedWhilePulling(memory);
    localStorage.removeItem(`${PREFIX}tasks`);                              // another tab
    localStorage.removeItem(`${PREFIX}${PENDING}`);
    server.rows.delete(ID(2));
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1']);
    storage.saveTasks(storage.getTasks(), OWNER);
    await flush();
    expect(serverNames()).toEqual(['t1']);
  });

  it('no task list in the cache when the pull writes, renamed again in another tab (its snapshot stored): the other tab\'s name', async () => {
    const memory = both(task(1), task(2));
    const done = await renamedWhilePulling(memory);
    lsSet(PENDING, { ownerId: OWNER, value: [{ ...task(2), name: 't2c' }], deletedIds: [] });
    localStorage.removeItem(`${PREFIX}tasks`);
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1', 't2c']);
  });
});
