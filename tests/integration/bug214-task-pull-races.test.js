// @vitest-environment jsdom
/**
 * BUG-214: tasks this device adds, changes or deletes while a pull runs. The
 * pull writes after the server answers, and the answer may predate them:
 * written back, it dropped a task added here, undid an edit and put back a
 * task deleted here; in a first sign-in whose setup another tab finished
 * meanwhile, it dropped every task (setup then showed again).
 * A small tasks table whose query reads the rows when it runs and whose
 * answer, writes (upserts and deletes) and the energy push before it can be
 * held.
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
 * in `heldWrites` until called.
 */
function makeServer() {
  const rows = new Map();
  const server = {
    rows, holdAnswer: null, holdEnergyPush: null, energyPushing: false,
    writeMode: 'ok', heldWrites: [], queried: false,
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
      upsert: list => write(() => { for (const r of [list].flat()) rows.set(r.id, r); }),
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

describe('while the pull waits for the answer', () => {
  it('a task added here: kept', async () => {
    const memory = both(task(1));
    const done = await pullAnswerHeld();
    storage.saveTasks([...memory, task(2)], OWNER);
    await flush();
    await done();

    expect(cachedNames()).toEqual(['t1', 't2']);
    expect(serverNames()).toEqual(['t1', 't2']);
  });

  it('a task renamed here: the new name', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    storage.saveTasks([{ ...memory[0], name: 'renamed' }, memory[1]], OWNER);
    await flush();
    await done();

    expect(cachedNames()).toEqual(['renamed', 't2']);
  });

  it('a task deleted here: stays deleted', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    storage.saveTasks([memory[0]], OWNER);
    await flush();
    await done();

    expect(cachedNames()).toEqual(['t1']);
    expect(serverNames()).toEqual(['t1']);
  });

  it('a task deleted here, its delete failing: stays deleted, and waits', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    storage.saveTasks([memory[0]], OWNER);
    await flush();
    await done();

    expect(cachedNames()).toEqual(['t1']);
    expect(lsGet(PENDING)?.deletedIds).toEqual([ID(2)]);
  });
});

describe('saved before the queries were sent, its upload confirmed only after they read', () => {
  /**
   * A delete waits when the pull starts, so the pull sends it just before its
   * queries; `save` runs while that is held (one made earlier is sent by the
   * pull itself: BUG-216), its own upload held until the queries have read the
   * table, and confirmed before the answer comes.
   */
  async function savedBeforeTheQueries(save) {
    lsSet(PENDING, { ownerId: OWNER, value: [], deletedIds: [ID(8)] });
    server.writeMode = 'hold';
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.heldWrites).toHaveLength(1));    // the pull's delete
    save();
    await flush();
    const [pullsDelete] = server.heldWrites.splice(0, 1);
    pullsDelete();
    await vi.waitFor(() => expect(server.queried).toBe(true));
    expect(server.heldWrites.length).toBeGreaterThan(0);                  // the save's upload, still held
    server.writeMode = 'ok';
    server.heldWrites.forEach(release => release());
    await flush();
    await flush();
    server.holdAnswer.resolve();
    await pull;
  }

  it('renamed: the new name', async () => {
    const memory = both(task(1));
    await savedBeforeTheQueries(() => storage.saveTasks([{ ...memory[0], name: 'renamed' }], OWNER));

    expect(lsGet(PENDING)).toBeNull();                      // confirmed
    expect(cachedNames()).toEqual(['renamed']);
  });

  it('deleted: stays deleted', async () => {
    const memory = both(task(1), task(2));
    await savedBeforeTheQueries(() => storage.saveTasks([memory[0]], OWNER));

    expect(lsGet(PENDING)).toBeNull();
    expect(serverNames()).toEqual(['t1']);
    expect(cachedNames()).toEqual(['t1']);
  });

  it('storage full: renamed again while the pull sends the first rename, which this page kept: the latest name', async () => {
    // The snapshot cannot be stored, so this page keeps each change until the
    // server confirms it; the pull sends those it holds just before its
    // queries, and the second rename's upload lands after they read.
    const memory = both(task(1));
    const setItem = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === `${PREFIX}${PENDING}`) throw new globalThis.DOMException('full', 'QuotaExceededError');
      return setItem.call(this, key, value);
    });
    try {
      server.writeMode = 'fail';
      storage.saveTasks([{ ...memory[0], name: 'renamed once' }], OWNER);
      await flush();
      server.writeMode = 'hold';
      server.holdAnswer = deferred();
      const pull = db.loadFromRemote(OWNER);
      await vi.waitFor(() => expect(server.heldWrites).toHaveLength(1));     // the pull sends the first
      storage.saveTasks([{ ...memory[0], name: 'renamed twice' }], OWNER);
      await vi.waitFor(() => expect(server.heldWrites).toHaveLength(2));
      server.heldWrites[0]();
      await vi.waitFor(() => expect(server.queried).toBe(true));
      server.heldWrites[1]();                                               // after the queries read
      await flush();
      await flush();
      server.holdAnswer.resolve();
      await pull;
    } finally {
      full.mockRestore();
    }

    expect(serverNames()).toEqual(['renamed twice']);
    expect(cachedNames()).toEqual(['renamed twice']);
  });
});

describe('the cache was not this account\'s when the queries were sent (another tab signed in meanwhile)', () => {
  beforeEach(() => {
    lsSet('user', { id: 'guest-1' });
    lsSet('tasks', [{ ...task(9), name: 'guest task' }]);
  });

  it('the other tab set the account up: its tasks are kept, not replaced by the empty answer', async () => {
    const done = await pullAnswerHeld();
    lsSet('user', { id: OWNER, name: 'Alice' });
    lsSet('tasks', []);
    storage.getTasks();                                     // the other tab's page
    storage.saveTasks([task(1, 'seeded-1'), task(2, 'seeded-2')], OWNER);
    await flush();
    await done();

    expect(cachedNames()).toEqual(['seeded-1', 'seeded-2']);
  });

  it('the other tab renamed a task, its upload failing: the new name', async () => {
    server.rows.set(ID(1), row(task(1)));
    const done = await pullAnswerHeld();
    const renamed = { ...task(1), name: 'renamed' };
    lsSet('user', { id: OWNER, name: 'Alice' });
    lsSet('tasks', [renamed]);
    lsSet(PENDING, { ownerId: OWNER, value: [renamed], deletedIds: [] });
    await done();

    expect(cachedNames()).toEqual(['renamed']);
  });

  it('nothing done there: the server\'s tasks', async () => {
    server.rows.set(ID(1), row(task(1)));
    const done = await pullAnswerHeld();
    lsSet('user', { id: OWNER, name: 'Alice' });
    lsSet('tasks', [{ ...task(1), name: 'cached' }]);       // as another pull wrote it
    await done();

    expect(cachedNames()).toEqual(['t1']);
  });
});

describe('what this device did not touch: the server\'s version', () => {
  it('renamed on another device', async () => {
    both(task(1), task(2));
    server.rows.set(ID(1), row({ ...task(1), name: 'renamed elsewhere' }));
    await db.loadFromRemote(OWNER);

    expect(cachedNames()).toEqual(['renamed elsewhere', 't2']);
  });

  it('deleted on another device', async () => {
    both(task(1), task(2));
    server.rows.delete(ID(2));
    await db.loadFromRemote(OWNER);

    expect(cachedNames()).toEqual(['t1']);
  });

  describe('its icon changed here while the pull waits for the answer (not uploaded: the cloud has no icon) (#349 review)', () => {
    const iconChangedHere = (memory, n) => storage.saveTasks(
      memory.map(t => (t.id === ID(n) ? { ...t, iconImg: 'data:image/png;base64,NEW' } : t)), OWNER,
    );
    const icon = n => (lsGet('tasks') ?? []).find(t => t.id === ID(n))?.iconImg;

    it('renamed on another device: the new name, with this device\'s icon', async () => {
      const memory = both(task(1), task(2));
      server.rows.set(ID(1), row({ ...task(1), name: 'renamed elsewhere' }));
      const done = await pullAnswerHeld();
      iconChangedHere(memory, 1);
      await flush();
      await done();

      expect(cachedNames()).toEqual(['renamed elsewhere', 't2']);
      expect(icon(1)).toBe('data:image/png;base64,NEW');
    });

    it('deleted on another device: stays deleted', async () => {
      const memory = both(task(1), task(2));
      server.rows.delete(ID(2));
      const done = await pullAnswerHeld();
      iconChangedHere(memory, 2);
      await flush();
      await done();

      expect(cachedNames()).toEqual(['t1']);
      expect(serverNames()).toEqual(['t1']);
    });
  });

  it('waiting when the pull started, sent by it, then renamed on another device before its queries: the other device\'s name', async () => {
    both(task(1));
    const here = { ...task(1), name: 'here' };
    lsSet('tasks', [here]);
    lsSet(PENDING, { ownerId: OWNER, value: [here], deletedIds: [] });
    server.writeMode = 'hold';
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.heldWrites).toHaveLength(1));
    server.writeMode = 'ok';
    server.heldWrites[0]();                                                  // the pull's upload of 'here' confirmed
    server.rows.set(ID(1), row({ ...task(1), name: 'renamed elsewhere' }));  // then the other device's, before the query reads
    await pull;

    // Confirmed before the query: no longer waiting, so not this device's (#349 review).
    expect(serverNames()).toEqual(['renamed elsewhere']);
    expect(cachedNames()).toEqual(['renamed elsewhere']);
  });

  describe('the cache holds no task list when the pull writes, the account still signed in (#349 review)', () => {
    it('the task list removed in another tab (user still cached): the server\'s tasks', async () => {
      both(task(1), task(2));
      const done = await pullAnswerHeld();
      localStorage.removeItem(`${PREFIX}tasks`);
      await done();

      expect(cachedNames()).toEqual(['t1', 't2']);
    });

    it('unreadable: the server\'s tasks', async () => {
      both(task(1), task(2));
      const done = await pullAnswerHeld();
      localStorage.setItem(`${PREFIX}tasks`, '{not json');
      await done();

      expect(cachedNames()).toEqual(['t1', 't2']);
    });

    it('not a list, or a corrupt one: the server\'s tasks', async () => {
      for (const corrupt of [{}, [null, 'x']]) {
        both(task(1), task(2));
        const done = await pullAnswerHeld();
        lsSet('tasks', corrupt);
        await done();

        expect(cachedNames()).toEqual(['t1', 't2']);
        server.queried = false;
      }
    });

    // #349 second review: written as the server has it, the next save took a
    // task waiting to upload for one deleted here, and a waiting delete for a
    // task present again, and dropped them for good.
    it('a task deleted here while the pull waited, its delete failing: stays deleted, and still waiting after the next save', async () => {
      const memory = both(task(1), task(2));
      const done = await pullAnswerHeld();
      server.writeMode = 'fail';
      storage.saveTasks([memory[0]], OWNER);
      await flush();
      localStorage.removeItem(`${PREFIX}tasks`);
      await done();

      expect(cachedNames()).toEqual(['t1']);
      storage.saveTasks(storage.getTasks().map(t => ({ ...t, name: 'renamed' })), OWNER);
      await flush();
      expect(lsGet(PENDING)?.deletedIds).toEqual([ID(2)]);
    });

    it('a task added here while the pull waited, its upload failing: kept, and still waiting after the next save', async () => {
      const memory = both(task(1));
      const done = await pullAnswerHeld();
      server.writeMode = 'fail';
      storage.saveTasks([...memory, task(3)], OWNER);
      await flush();
      localStorage.removeItem(`${PREFIX}tasks`);
      await done();

      expect(cachedNames()).toEqual(['t1', 't3']);
      storage.saveTasks(storage.getTasks().map(t => (t.id === ID(1) ? { ...t, name: 'renamed' } : t)), OWNER);
      await flush();
      expect(lsGet(PENDING)?.value.map(t => t.name).sort()).toEqual(['renamed', 't3']);
    });

    it('storage full: a task renamed here while the pull waited, its upload failing, which this page kept: the new name', async () => {
      const memory = both(task(1));
      const done = await pullAnswerHeld();
      const setItem = Storage.prototype.setItem;
      const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
        if (key === `${PREFIX}${PENDING}`) throw new globalThis.DOMException('full', 'QuotaExceededError');
        return setItem.call(this, key, value);
      });
      try {
        server.writeMode = 'fail';
        storage.saveTasks([{ ...memory[0], name: 'renamed' }], OWNER);
        await flush();
        localStorage.removeItem(`${PREFIX}tasks`);
        await done();
        expect(cachedNames()).toEqual(['renamed']);
      } finally {
        full.mockRestore();
      }
      server.writeMode = 'ok';
      await db.loadFromRemote(OWNER);                          // sends what this page kept, and forgets it
      expect(serverNames()).toEqual(['renamed']);
      expect(cachedNames()).toEqual(['renamed']);
    });
    // #351 review: the page's unstored change is newer than the stored snapshot's copy.
    it('storage full after a first rename was stored, renamed again here: the latest name', async () => {
      const memory = both(task(1));
      const done = await pullAnswerHeld();
      server.writeMode = 'fail';
      storage.saveTasks([{ ...memory[0], name: 'first' }], OWNER);
      await flush();
      const setItem = Storage.prototype.setItem;
      const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
        if (key === `${PREFIX}${PENDING}`) throw new globalThis.DOMException('full', 'QuotaExceededError');
        return setItem.call(this, key, value);
      });
      try {
        storage.saveTasks([{ ...memory[0], name: 'second' }], OWNER);
        await flush();
        expect(lsGet(PENDING)?.value.map(t => t.name)).toEqual(['first']);   // the stored copy is older
        localStorage.removeItem(`${PREFIX}tasks`);
        await done();
        expect(cachedNames()).toEqual(['second']);
      } finally {
        full.mockRestore();
      }
      server.writeMode = 'ok';
      await db.loadFromRemote(OWNER);                          // sends it, and this page forgets it
    });

    // #351 review: only what waits now is this device's; one confirmed since the
    // queries were sent is the server's, not dropped.
    it('waiting when the queries were sent, confirmed before the pull writes: the server\'s version', async () => {
      const memory = both(task(1), task(2));
      lsSet(PENDING, { ownerId: OWNER, value: [], deletedIds: [ID(8)] });
      server.writeMode = 'hold';
      server.holdAnswer = deferred();
      const pull = db.loadFromRemote(OWNER);
      await vi.waitFor(() => expect(server.heldWrites).toHaveLength(1));    // the pull's delete
      storage.saveTasks([memory[0], { ...memory[1], name: 'here' }], OWNER);
      await flush();
      server.heldWrites.splice(0, 1)[0]();
      await vi.waitFor(() => expect(server.queried).toBe(true));             // 't2' waiting when they were sent
      server.writeMode = 'ok';
      server.heldWrites.forEach(release => release());
      await vi.waitFor(() => expect(lsGet(PENDING)).toBeNull());             // confirmed
      localStorage.removeItem(`${PREFIX}tasks`);
      server.holdAnswer.resolve();
      await pull;

      // As the answer has it (read before the upload landed); the next pull brings 'here'.
      expect(cachedNames()).toEqual(['t1', 't2']);
    });
  });

  it('no task list when the queries were sent, and another tab then wrote an older one: the server\'s version (#349 second review)', async () => {
    both(task(1));
    server.rows.set(ID(1), row({ ...task(1), name: 'renamed elsewhere' }));
    localStorage.removeItem(`${PREFIX}tasks`);
    const done = await pullAnswerHeld();
    lsSet('tasks', [task(1)]);                               // the other tab's pull, from an older answer
    await done();

    expect(cachedNames()).toEqual(['renamed elsewhere']);
  });

  it('renamed here and confirmed before the queries, then renamed on another device before they read: the other device\'s name (#349 second review)', async () => {
    const memory = both(task(1));
    lsSet(`energySyncPending:${OWNER}`, {
      ownerId: OWNER, value: { currentEnergy: 50, maxEnergy: 100, lastResetDate: '2026-04-13' },
    });
    server.holdEnergyPush = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.energyPushing).toBe(true));
    storage.saveTasks([{ ...memory[0], name: 'here' }], OWNER);
    await flush();
    expect(serverNames()).toEqual(['here']);                 // confirmed
    server.rows.set(ID(1), row({ ...task(1), name: 'renamed elsewhere' }));
    server.holdEnergyPush.resolve();
    await pull;

    // As the queries read it: the cache is compared from then, not from the start of the pull.
    expect(cachedNames()).toEqual(['renamed elsewhere']);
  });

  it('changed on another device while the pull waits for the answer (this device did nothing)', async () => {
    both(task(1));
    const done = await pullAnswerHeld();
    server.rows.set(ID(1), row({ ...task(1), name: 'renamed elsewhere' }));   // after the query read
    await done();

    expect(cachedNames()).toEqual(['t1']);                 // as the answer has it; the next pull brings the rename
  });

  it('the cache another account\'s when the pull writes: the server\'s tasks, even one this account waits to upload', async () => {
    both(task(1));
    const done = await pullAnswerHeld();
    lsSet('user', { id: 'guest-1' });
    lsSet('tasks', [{ ...task(9), name: 'guest task' }]);
    lsSet(PENDING, { ownerId: OWNER, value: [{ ...task(1), name: 'renamed' }], deletedIds: [] });
    await done();

    // As main wrote it before BUG-214: the guest's cache is not taken.
    expect(cachedNames()).toEqual(['t1']);
  });
});
