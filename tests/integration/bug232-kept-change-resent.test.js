// @vitest-environment jsdom
/**
 * BUG-232: storage stays full. A task renamed here while a pull ran (neither
 * the cache nor the pending snapshot could store it, the upload failing):
 * the pull's own cache write failed too, so the app read the old version
 * again, and the next save sent the kept change in the cache's version (the
 * old name). The rename was lost, on the server and in the cache.
 * Real storage.js; the Supabase client is faked (as in the BUG-223 test).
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
const cachedNames = () => (lsGet('tasks') ?? []).map(t => t.name);
const serverNames = () => [...server.rows.values()].map(r => r.name);

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

/** The tasks table; `holdAnswer` holds the pull's answer; `writeMode` 'fail' refuses writes. */
function makeServer() {
  const rows = new Map();
  const server = { rows, holdAnswer: null, writeMode: 'ok', queried: false };
  const write = apply => {
    if (server.writeMode === 'fail') return Promise.resolve({ data: null, error: new Error('offline') });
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
      upsert: list => write(() => {
        for (const r of [list].flat()) rows.set(r.id, { created_at: rows.get(r.id)?.created_at ?? '2026-12-08', ...r });
      }),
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
      upsert: () => Promise.resolve({ data: null, error: null }),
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

// What this page keeps for a change it could not store is module state:
// saving no tasks, with storage working, forgets it (as in the BUG-223 test).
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

/** These keys cannot be stored (storage full) while `run` runs. */
async function storageFull(run, keys) {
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

const FULL = ['tasks', PENDING];

/** Renames task 2 here while a pull runs, storage full throughout; the upload fails. Returns the list the app reads after. */
async function renamedWhilePullingStorageFull(full = FULL) {
  const memory = both(task(1), task(2));
  await storageFull(async () => {
    const done = await pullAnswerHeld();
    server.writeMode = 'fail';
    storage.saveTasks([memory[0], { ...memory[1], name: 't2b' }], OWNER);
    await flush();
    server.writeMode = 'ok';
    await done();
  }, full);
  expect(cachedNames()).toEqual(['t1', 't2']);                             // the pull could not write it either
  return storage.getTasks();                                               // the app reads the cache again
}

describe('BUG-232: storage full throughout, a rename made while a pull ran', () => {
  it('the next save sends the rename, not the cache\'s old name', async () => {
    const read = await renamedWhilePullingStorageFull();
    await storageFull(async () => {
      storage.saveTasks(read, OWNER);
      await flush();
    }, FULL);
    expect(serverNames()).toEqual(['t1', 't2b']);
  });

  it('the next save changing another task: the rename is sent too', async () => {
    const read = await renamedWhilePullingStorageFull();
    await storageFull(async () => {
      storage.saveTasks([{ ...read[0], name: 't1b' }, read[1]], OWNER);
      await flush();
    }, FULL);
    expect(serverNames()).toEqual(['t1b', 't2b']);
  });

  it('renamed again here after: the later rename is sent', async () => {
    const read = await renamedWhilePullingStorageFull();
    await storageFull(async () => {
      storage.saveTasks([read[0], { ...read[1], name: 't2d' }], OWNER);
      await flush();
    }, FULL);
    expect(serverNames()).toEqual(['t1', 't2d']);
  });

  it('only the cache full (the snapshot stored): the next save sends the rename', async () => {
    const read = await renamedWhilePullingStorageFull(['tasks']);
    expect(lsGet(PENDING)?.value?.map(t => t.name)).toEqual(['t2b']);
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks(read, OWNER);
      await flush();
    }, ['tasks']);
    expect(lsGet(PENDING)?.value?.map(t => t.name)).toEqual(['t2b']);
    server.writeMode = 'ok';
    await storageFull(async () => {
      storage.saveTasks(read, OWNER);
      await flush();
    }, ['tasks']);
    expect(serverNames()).toEqual(['t1', 't2b']);
  });

  it('only the cache full, another tab renamed it again in the snapshot (its cache full too): the other tab\'s is sent', async () => {
    const read = await renamedWhilePullingStorageFull(['tasks']);
    const pending = lsGet(PENDING);
    lsSet(PENDING, { ...pending, value: pending.value.map(t => ({ ...t, name: 't2c' })) });   // another tab
    await storageFull(async () => {
      storage.saveTasks(read, OWNER);
      await flush();
    }, ['tasks']);
    expect(serverNames()).toEqual(['t1', 't2c']);
  });

  it('only the cache full, another tab changed it and back, its cache stored (marked) and its snapshot not: the other tab\'s is sent (#392 review)', async () => {
    const read = await renamedWhilePullingStorageFull(['tasks']);
    // The other tab's saves: an intermediate name, then the old one again; its
    // cache stored, marked (the snapshot is ahead of it, BUG-235); its snapshot not.
    lsSet('tasks', [task(1), { ...task(2), _cacheRev: 'r1' }]);
    await storageFull(async () => {
      storage.saveTasks([{ ...read[0], name: 't1b' }, read[1]], OWNER);
      await flush();
    }, ['tasks']);
    expect(serverNames()).toEqual(['t1b', 't2']);
  });

  it('another tab stored a later version in the cache: the other tab\'s is sent', async () => {
    await renamedWhilePullingStorageFull();
    lsSet('tasks', [task(1), { ...task(2), name: 't2c' }]);               // another tab, after
    const read = storage.getTasks();
    await storageFull(async () => {
      storage.saveTasks(read, OWNER);
      await flush();
    }, FULL);
    expect(serverNames()).toEqual(['t1', 't2c']);
  });
});
