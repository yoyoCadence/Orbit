// @vitest-environment jsdom
/**
 * BUG-222: a task added while storage is full (neither the cache nor the
 * pending snapshot stored), its upload confirmed, then deleted here. The page
 * kept the change until the server confirmed it, then forgot it; the list the
 * page compares with (written only when the cache is) never had it: the
 * delete was not seen, not sent, and a later pull brought the task back.
 * The tasks table of bug217-storage-full-delete.test.js.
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
        return write(() => { for (const r of [list].flat()) rows.set(r.id, r); });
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


describe('BUG-222: storage full, a task added here, its upload confirmed, then deleted here', () => {
  async function addedWithStorageFull() {
    const page = both(task(1));
    await storageFull(async () => {
      storage.saveTasks([...page, task(2)], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    expect(serverNames()).toEqual(['t1', 't2']);
    return [...page, task(2)];
  }

  it('storage working again: the delete is sent', async () => {
    const page = await addedWithStorageFull();
    storage.saveTasks(page.filter(t => t.id !== ID(2)), OWNER);
    await flush();

    expect(serverNames()).toEqual(['t1']);
    expect(cachedNames()).toEqual(['t1']);
    expect(getPendingSyncSummary(OWNER).tasks).toBe(false);
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toEqual(['t1']);
  });

  it('storage still full: the delete is sent', async () => {
    const page = await addedWithStorageFull();
    await storageFull(async () => {
      storage.saveTasks(page.filter(t => t.id !== ID(2)), OWNER);
      await flush();
    }, ['tasks', PENDING]);

    expect(serverNames()).toEqual(['t1']);
  });

  it('the delete failing: it waits, and the next pull sends it', async () => {
    const page = await addedWithStorageFull();
    server.writeMode = 'fail';
    storage.saveTasks(page.filter(t => t.id !== ID(2)), OWNER);
    await flush();
    expect(getPendingSyncSummary(OWNER).tasks).toBe(true);

    server.writeMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['t1']);
    expect(cachedNames()).toEqual(['t1']);
  });

  it('saved again unchanged first (storage working): kept here, then the delete is sent', async () => {
    const page = await addedWithStorageFull();
    storage.saveTasks(page, OWNER);
    await flush();
    expect(cachedNames()).toEqual(['t1', 't2']);

    storage.saveTasks(page.filter(t => t.id !== ID(2)), OWNER);
    await flush();
    expect(serverNames()).toEqual(['t1']);
  });

  it('confirmed by a pull (its own upload failing): the delete is sent', async () => {
    const page = both(task(1));
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([...page, task(2)], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    server.writeMode = 'ok';
    await storageFull(() => db.loadFromRemote(OWNER), ['tasks', PENDING]);
    expect(serverNames()).toEqual(['t1', 't2']);

    storage.saveTasks(page, OWNER);
    await flush();
    expect(serverNames()).toEqual(['t1']);
  });

  it('deleted with storage still full, its delete confirmed: the next save does not send it again', async () => {
    const page = await addedWithStorageFull();
    await storageFull(async () => {
      storage.saveTasks(page.filter(t => t.id !== ID(2)), OWNER);
      await flush();
      expect(server.deleted).toEqual([ID(2)]);
      storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
      await flush();
    }, ['tasks', PENDING]);

    expect(server.deleted).toEqual([ID(2)]);
    expect(serverNames()).toEqual(['t1b']);
  });

  it('deleted with only the cache still full (the snapshot stored), its delete confirmed: the next save does not send it again', async () => {
    const page = await addedWithStorageFull();
    await storageFull(async () => {
      storage.saveTasks(page.filter(t => t.id !== ID(2)), OWNER);
      await flush();
      expect(server.deleted).toEqual([ID(2)]);
      expect(lsGet(PENDING)).toBeNull();
      storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
      await flush();
    }, ['tasks']);

    expect(server.deleted).toEqual([ID(2)]);
    expect(serverNames()).toEqual(['t1b']);
    expect(getPendingSyncSummary(OWNER).tasks).toBe(false);
  });

  it('deleted with only the cache still full, its delete failing: the pull sends it, and the next save does not again', async () => {
    const page = await addedWithStorageFull();
    await storageFull(async () => {
      server.writeMode = 'fail';
      storage.saveTasks(page.filter(t => t.id !== ID(2)), OWNER);
      await flush();
      expect(lsGet(PENDING).deletedIds).toEqual([ID(2)]);

      server.writeMode = 'ok';
      await db.loadFromRemote(OWNER);
      expect(server.deleted).toEqual([ID(2), ID(2)]);
      storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
      await flush();
    }, ['tasks']);

    expect(server.deleted).toEqual([ID(2), ID(2)]);
    expect(serverNames()).toEqual(['t1b']);
  });

  it('written into the cache by another tab meanwhile, then deleted here: not kept here, the delete sent', async () => {
    const page = await addedWithStorageFull();
    lsSet('tasks', [task(1), task(2)]);

    storage.saveTasks(page.filter(t => t.id !== ID(2)), OWNER);
    await flush();
    expect(cachedNames()).toEqual(['t1']);
    expect(serverNames()).toEqual(['t1']);
  });
});

describe('BUG-222: another account stored meanwhile, this page not reading its list', () => {
  // #363 review (Codex): the page read the list again (without it: the cache
  // never held it) while its upload ran; confirmed after, it was taken for a
  // task this page had, and the next save deleted it on the server.
  it('the page reads the list again while its upload runs: the next save does not delete it', async () => {
    const memory = both(task(1));
    server.writeMode = 'hold';
    await storageFull(async () => {
      storage.saveTasks([memory[0], task(2)], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    const page = storage.getTasks();
    expect(page.map(t => t.name)).toEqual(['t1']);
    server.writeMode = 'ok';
    server.heldWrites.splice(0).forEach(release => release());
    await flush();
    expect(serverNames()).toEqual(['t1', 't2']);

    storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
    await flush();
    expect(server.deleted).toEqual([]);
    expect(serverNames()).toEqual(['t1b', 't2']);
  });

  it('the page reads the list again while a pull sends it: the next save does not delete it', async () => {
    const memory = both(task(1));
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], task(2)], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    server.writeMode = 'hold';
    let page;
    await storageFull(async () => {
      const pull = db.loadFromRemote(OWNER).catch(() => {});
      await vi.waitFor(() => expect(server.heldWrites.length).toBe(1));
      page = storage.getTasks();
      server.writeMode = 'ok';
      server.heldWrites.splice(0).forEach(release => release());
      await pull;
    }, ['tasks', PENDING]);
    expect(page.map(t => t.name)).toEqual(['t1']);
    expect(serverNames()).toEqual(['t1', 't2']);

    storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
    await flush();
    expect(server.deleted).toEqual([]);
    expect(serverNames()).toEqual(['t1b', 't2']);
  });

  // #363 review (Codex, second): the page read the list again before a pull
  // sent it again; the pull noted the read it saw then, not the one the
  // change was made in.
  it('its upload failing, the page reads the list again before a pull sends it: the next save does not delete it', async () => {
    const memory = both(task(1));
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], task(2)], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    const page = storage.getTasks();
    expect(page.map(t => t.name)).toEqual(['t1']);
    server.writeMode = 'ok';
    await storageFull(() => db.loadFromRemote(OWNER).catch(() => {}), ['tasks', PENDING]);
    expect(serverNames()).toEqual(['t1', 't2']);

    storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
    await flush();
    expect(server.deleted).toEqual([]);
    expect(serverNames()).toEqual(['t1b', 't2']);
  });

  it('a save of that account\'s tasks does not send it as a delete', async () => {
    const page = both(task(1));
    await storageFull(async () => {
      storage.saveTasks([...page, task(2)], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    lsSet('user', { id: 'user-b' });
    lsSet('tasks', []);
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'user-b' } } } });

    storage.saveTasks([task(3)], 'user-b');
    await flush();
    expect(server.deleted).toEqual([]);
    expect(serverNames()).toEqual(['t1', 't2', 't3']);
  });
});

describe('BUG-222: the page reads its task list again before', () => {
  it('the cache without it: a save deletes nothing (it never showed it)', async () => {
    const page = both(task(1));
    await storageFull(async () => {
      storage.saveTasks([...page, task(2)], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    expect(serverNames()).toEqual(['t1', 't2']);

    const reread = storage.getTasks();
    expect(reread.map(t => t.name)).toEqual(['t1']);
    storage.saveTasks([{ ...reread[0], name: 't1b' }], OWNER);
    await flush();
    expect(server.deleted).toEqual([]);
    expect(serverNames()).toEqual(['t1b', 't2']);
  });
});

// #363 review: the snapshot (much smaller than the cache: no icon images)
// stored, the cache not. The page kept nothing of the change, the snapshot
// held it; what the page compares with never had it.
describe('BUG-222: only the cache full (the snapshot stored), a task added here', () => {
  async function addedWithCacheFull() {
    const page = both(task(1));
    await storageFull(async () => {
      storage.saveTasks([...page, task(2)], OWNER);
      await flush();
    }, ['tasks']);
    expect(serverNames()).toEqual(['t1', 't2']);
    expect(lsGet(PENDING)).toBeNull();
    return [...page, task(2)];
  }

  it('its upload confirmed, deleted here with storage working: the delete is sent', async () => {
    const page = await addedWithCacheFull();
    storage.saveTasks(page.filter(t => t.id !== ID(2)), OWNER);
    await flush();

    expect(server.deleted).toEqual([ID(2)]);
    expect(serverNames()).toEqual(['t1']);
    expect(getPendingSyncSummary(OWNER).tasks).toBe(false);
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toEqual(['t1']);
  });

  it('its upload confirmed, deleted here with the cache still full: the delete is sent', async () => {
    const page = await addedWithCacheFull();
    await storageFull(async () => {
      storage.saveTasks(page.filter(t => t.id !== ID(2)), OWNER);
      await flush();
    }, ['tasks']);

    expect(server.deleted).toEqual([ID(2)]);
    expect(serverNames()).toEqual(['t1']);
  });

  it('deleted here while its upload runs: the delete is sent after it', async () => {
    const page = both(task(1));
    server.writeMode = 'hold';
    await storageFull(async () => {
      storage.saveTasks([...page, task(2)], OWNER);
      await flush();
      storage.saveTasks(page, OWNER);
      await flush();
    }, ['tasks']);
    expect(lsGet(PENDING).deletedIds).toEqual([ID(2)]);
    expect(lsGet(PENDING).value).toEqual([]);
    server.writeMode = 'ok';
    server.heldWrites.splice(0).forEach(release => release());
    await flush();

    expect(serverNames()).toEqual(['t1']);
    expect(getPendingSyncSummary(OWNER).tasks).toBe(false);
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toEqual(['t1']);
  });

  it('its upload confirmed, a pull (the page not reading its list), then deleted here: the delete is sent', async () => {
    const page = await addedWithCacheFull();
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toEqual(['t1', 't2']);

    storage.saveTasks(page.filter(t => t.id !== ID(2)), OWNER);
    await flush();
    expect(server.deleted).toEqual([ID(2)]);
    expect(serverNames()).toEqual(['t1']);
    expect(cachedNames()).toEqual(['t1']);
  });

  it('its upload failing, a pull sends the snapshot, then deleted here: the delete is sent', async () => {
    const page = both(task(1));
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([...page, task(2)], OWNER);
      await flush();
    }, ['tasks']);
    server.writeMode = 'ok';
    await storageFull(() => db.loadFromRemote(OWNER), ['tasks']);
    expect(serverNames()).toEqual(['t1', 't2']);
    // Sent once by the pull: this page's copy is not sent again after it.
    expect(server.upserted).toEqual([ID(2), ID(2)]);

    storage.saveTasks(page, OWNER);
    await flush();
    expect(server.deleted).toEqual([ID(2)]);
    expect(serverNames()).toEqual(['t1']);
  });

  // Recorded with storage full (neither stored); a second save, the snapshot
  // stored this time, before the first upload is confirmed.
  it('saved again with the snapshot stored before its first upload is confirmed, then deleted: the delete is sent', async () => {
    const page = both(task(1));
    server.writeMode = 'hold';
    await storageFull(async () => {
      storage.saveTasks([...page, task(2)], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    await storageFull(async () => {
      storage.saveTasks([{ ...page[0], name: 't1b' }, task(2)], OWNER);
      await flush();
    }, ['tasks']);
    expect(lsGet(PENDING)).not.toBeNull();
    server.writeMode = 'ok';
    server.heldWrites.splice(0).forEach(release => release());
    await flush();
    expect(serverNames()).toEqual(['t1b', 't2']);

    storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
    await flush();
    expect(server.deleted).toEqual([ID(2)]);
    expect(serverNames()).toEqual(['t1b']);
  });

  it('the page reads the list again before its upload is confirmed: the next save does not delete it', async () => {
    const memory = both(task(1));
    server.writeMode = 'hold';
    await storageFull(async () => {
      storage.saveTasks([memory[0], task(2)], OWNER);
      await flush();
    }, ['tasks']);
    const page = storage.getTasks();
    expect(page.map(t => t.name)).toEqual(['t1']);
    server.writeMode = 'ok';
    server.heldWrites.splice(0).forEach(release => release());
    await flush();
    expect(serverNames()).toEqual(['t1', 't2']);

    storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
    await flush();
    expect(server.deleted).toEqual([]);
    expect(serverNames()).toEqual(['t1b', 't2']);
  });

  // The snapshot is the device's: another tab's task waiting in it is sent
  // and confirmed with this page's change, and this page never had it.
  it('another tab\'s task waiting in the snapshot, confirmed with it: this page\'s next save does not delete it', async () => {
    const page = both(task(1));
    lsSet('tasks', [task(1), task(3)]);
    lsSet(PENDING, { ownerId: OWNER, value: [task(3)], deletedIds: [] });
    await storageFull(async () => {
      storage.saveTasks([{ ...page[0], name: 't1b' }, task(2)], OWNER);
      await flush();
    }, ['tasks']);
    expect(serverNames()).toEqual(['t1b', 't2', 't3']);

    storage.saveTasks([{ ...page[0], name: 't1c' }, task(2)], OWNER);
    await flush();
    expect(server.deleted).toEqual([]);
    expect(serverNames()).toEqual(['t1c', 't2', 't3']);
  });
});

// #363 review (Codex, third): the page read the list again (without it: the
// cache never held it) and saved before the upload was confirmed. The save
// took the change it kept for a task deleted here and sent its delete.
describe('BUG-222: a task added here, the page reads its list again and saves before its upload is confirmed', () => {
  async function addThenReread(fullKeys) {
    const memory = both(task(1));
    await storageFull(async () => {
      storage.saveTasks([memory[0], task(2)], OWNER);
      await flush();
    }, fullKeys);
    const page = storage.getTasks();
    expect(page.map(t => t.name)).toEqual(['t1']);
    return page;
  }

  for (const [what, fullKeys] of [['only the cache full', ['tasks']], ['storage full', ['tasks', PENDING]]]) {
    it(`${what}, its upload running: not deleted`, async () => {
      server.writeMode = 'hold';
      const page = await addThenReread(fullKeys);
      await storageFull(async () => {
        storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
        await flush();
      }, fullKeys);
      server.writeMode = 'ok';
      while (server.heldWrites.length) {
        server.heldWrites.splice(0).forEach(release => release());
        await flush();
      }

      expect(server.deleted).toEqual([]);
      expect(serverNames()).toEqual(['t1b', 't2']);
      storage.saveTasks([{ ...page[0], name: 't1c' }], OWNER);
      await flush();
      expect(server.deleted).toEqual([]);
      expect(serverNames()).toEqual(['t1c', 't2']);
    });

    it(`${what}, its upload failing: not deleted, and the next pull uploads it`, async () => {
      server.writeMode = 'fail';
      const page = await addThenReread(fullKeys);
      await storageFull(async () => {
        storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
        await flush();
      }, fullKeys);
      expect(server.deleted).toEqual([]);
      expect(getPendingSyncSummary(OWNER).tasks).toBe(true);

      server.writeMode = 'ok';
      await db.loadFromRemote(OWNER);
      expect(server.deleted).toEqual([]);
      expect(serverNames()).toEqual(['t1b', 't2']);
      expect(cachedNames()).toEqual(['t1b', 't2']);
    });
  }

  it('storage full, deleted here and its delete failing, then the page reads its list again and saves: the next pull sends the delete', async () => {
    const memory = both(task(1));
    await storageFull(async () => {
      storage.saveTasks([memory[0], task(2)], OWNER);
      await flush();
      expect(serverNames()).toEqual(['t1', 't2']);
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
      const page = storage.getTasks();
      storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
      await flush();
    }, ['tasks', PENDING]);

    server.writeMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['t1b']);
    expect(cachedNames()).toEqual(['t1b']);
  });

  it('only the cache full, another tab writes it into the cache after the page read its list: two saves later, not deleted', async () => {
    server.writeMode = 'hold';
    const page = await addThenReread(['tasks']);
    lsSet('tasks', [task(1), task(2)]);
    await storageFull(async () => {
      storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
      await flush();
      storage.saveTasks([{ ...page[0], name: 't1c' }], OWNER);
      await flush();
    }, ['tasks']);
    server.writeMode = 'ok';
    while (server.heldWrites.length) {
      server.heldWrites.splice(0).forEach(release => release());
      await flush();
    }

    expect(server.deleted).toEqual([]);
    expect(serverNames()).toEqual(['t1c', 't2']);
  });

  it('deleted here before the page reads its list again: the delete is still sent', async () => {
    const memory = both(task(1));
    server.writeMode = 'hold';
    await storageFull(async () => {
      storage.saveTasks([memory[0], task(2)], OWNER);
      await flush();
      storage.saveTasks([memory[0]], OWNER);
      await flush();
    }, ['tasks']);
    const page = storage.getTasks();
    storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
    await flush();
    server.writeMode = 'ok';
    while (server.heldWrites.length) {
      server.heldWrites.splice(0).forEach(release => release());
      await flush();
    }

    expect(serverNames()).toEqual(['t1b']);
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toEqual(['t1b']);
  });
});

// #363 review: with only the cache full, what the page keeps the snapshot
// holds too. The snapshot is the device's: another tab of this account may
// send it, or change the task in it, before this page's pull.
describe('BUG-222: only the cache full, another tab of this account meanwhile', () => {
  it('changes the task again: this page\'s pull does not send its older version after the snapshot', async () => {
    const page = both(task(1), task(2));
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([page[0], { ...page[1], name: 't2-tab1' }], OWNER);
      await flush();
    }, ['tasks']);
    lsSet(PENDING, { ownerId: OWNER, value: [{ ...task(2), name: 't2-tab2' }], deletedIds: [] });
    lsSet('tasks', [task(1), { ...task(2), name: 't2-tab2' }]);

    server.writeMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['t1', 't2-tab2']);
    expect(cachedNames()).toEqual(['t1', 't2-tab2']);
  });

  it('sends the snapshot, then deletes the task: this page\'s pull does not upload it again, nor say it waits', async () => {
    const page = both(task(1));
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([...page, task(2)], OWNER);
      await flush();
    }, ['tasks']);
    expect(getPendingSyncSummary(OWNER)).toMatchObject({ tasks: true, total: 1 });
    server.rows.set(ID(2), row(task(2)));
    localStorage.removeItem(PREFIX + PENDING);
    expect(getPendingSyncSummary(OWNER)).toMatchObject({ tasks: false, total: 0 });
    server.rows.delete(ID(2));
    lsSet('tasks', [task(1)]);

    server.writeMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['t1']);
    expect(cachedNames()).toEqual(['t1']);
  });

  it('this page reads its list again and saves with the snapshot unstorable; the other tab sends the old snapshot, then deletes the task: this page\'s pull does not upload it again', async () => {
    const page = both(task(1));
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([...page, task(2)], OWNER);
      await flush();
    }, ['tasks']);
    const page2 = storage.getTasks();
    await storageFull(async () => {
      storage.saveTasks([{ ...page2[0], name: 't1b' }], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    server.rows.set(ID(2), row(task(2)));
    localStorage.removeItem(PREFIX + PENDING);
    server.rows.delete(ID(2));

    server.writeMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['t1b']);
  });

  it('this page reads its list again and saves with the snapshot unstorable: the old snapshot, still holding it, is sent once by the pull', async () => {
    const page = both(task(1));
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([...page, task(2)], OWNER);
      await flush();
    }, ['tasks']);
    const page2 = storage.getTasks();
    expect(page2.map(t => t.name)).toEqual(['t1']);
    await storageFull(async () => {
      storage.saveTasks([{ ...page2[0], name: 't1b' }], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    expect(lsGet(PENDING).value.map(t => t.name)).toEqual(['t2']);

    server.writeMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['t1b', 't2']);
    expect(server.upserted.filter(id => id === ID(2))).toHaveLength(2);
  });
});

// #363 review (Codex, fourth): the page read its list again (without it)
// and saved with storage working: the stored snapshot dropped the task, as
// the device's list does not hold it.
describe('BUG-222: only the cache full, a task added here, the page reads its list again and saves with storage working', () => {
  async function addOfflineThenReread() {
    const memory = both(task(1));
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([memory[0], task(2)], OWNER);
      await flush();
    }, ['tasks']);
    const page = storage.getTasks();
    expect(page.map(t => t.name)).toEqual(['t1']);
    return page;
  }

  it('its upload failing: the snapshot still holds it, and the next pull uploads it', async () => {
    const page = await addOfflineThenReread();
    storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
    await flush();
    expect(lsGet(PENDING).value.map(t => t.name)).toEqual(['t1b', 't2']);

    server.writeMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(server.deleted).toEqual([]);
    expect(serverNames()).toEqual(['t1b', 't2']);
    expect(cachedNames()).toEqual(['t1b', 't2']);
  });

  it('another tab sent the snapshot, then deleted the task: the next pull does not upload it again', async () => {
    const page = await addOfflineThenReread();
    server.rows.set(ID(2), row(task(2)));
    localStorage.removeItem(PREFIX + PENDING);
    server.rows.delete(ID(2));
    storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
    await flush();

    server.writeMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['t1b']);
    expect(cachedNames()).toEqual(['t1b']);
    expect(getPendingSyncSummary(OWNER).tasks).toBe(false);
  });

  it('deleted by another tab in the snapshot (its tombstone): not kept, not uploaded', async () => {
    const page = await addOfflineThenReread();
    lsSet(PENDING, { ownerId: OWNER, value: [], deletedIds: [ID(2)] });
    storage.saveTasks([{ ...page[0], name: 't1b' }], OWNER);
    await flush();
    expect(lsGet(PENDING).value.map(t => t.name)).toEqual(['t1b']);

    server.writeMode = 'ok';
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual(['t1b']);
  });
});
