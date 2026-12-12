// @vitest-environment jsdom
/**
 * BUG-234: another tab changed a task in the cache while a pull ran (its
 * cache stored), then this page changed the same task, storage full (neither
 * the cache nor the pending snapshot could store it). The pull wrote back the
 * other tab's version, taken as the later one; the next save sent this page's
 * kept change in the cache's version, and this page's later change was lost.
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

/** This page renames task 2 to `name`, the cache (and by default the snapshot) full, the upload failing. */
async function renameHereStorageFull(memory, name, full = ['tasks', PENDING]) {
  server.writeMode = 'fail';
  await storageFull(async () => {
    storage.saveTasks([memory[0], { ...memory[1], name }], OWNER);
    await flush();
  }, full);
}

describe('BUG-234: another tab changed a task while a pull ran, then this page (storage full)', () => {
  it('the pull keeps this page\'s later rename', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    lsSet('tasks', [task(1), { ...task(2), name: 't2c' }]);               // another tab, first
    await renameHereStorageFull(memory, 't2b');                            // this page, after
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1', 't2b']);
  });

  it('and the next save sends it', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    lsSet('tasks', [task(1), { ...task(2), name: 't2c' }]);
    await renameHereStorageFull(memory, 't2b');
    server.writeMode = 'ok';
    await done();

    // The app reads the cache again after a pull.
    storage.saveTasks(storage.getTasks(), OWNER);
    await flush();
    expect(serverNames()).toEqual(['t1', 't2b']);
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toEqual(['t1', 't2b']);
  });

  it('only the cache full (the snapshot stored): the pull keeps the later rename, and the next save sends it', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    lsSet('tasks', [task(1), { ...task(2), name: 't2c' }]);               // another tab, first
    await renameHereStorageFull(memory, 't2b', ['tasks']);                 // this page, after
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1', 't2b']);

    storage.saveTasks(storage.getTasks(), OWNER);
    await flush();
    expect(serverNames()).toEqual(['t1', 't2b']);
  });

  it('only the cache full, renamed here first, then in another tab: the other tab\'s is kept', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    await renameHereStorageFull(memory, 't2b', ['tasks']);
    lsSet('tasks', [task(1), { ...task(2), name: 't2c' }]);               // another tab, after
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1', 't2c']);
  });

  it('renamed here first, then in another tab: the other tab\'s (the later) is kept', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    await renameHereStorageFull(memory, 't2b');                            // this page, first
    lsSet('tasks', [task(1), { ...task(2), name: 't2c' }]);               // another tab, after
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1', 't2c']);
  });

  it('renamed here twice, the other tab between: the second rename is kept', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    await renameHereStorageFull(memory, 't2b');
    lsSet('tasks', [task(1), { ...task(2), name: 't2c' }]);               // another tab
    await renameHereStorageFull(memory, 't2d');
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1', 't2d']);
  });

  it('this page renames another task after (the one the other tab changed not changed here): the other tab\'s kept', async () => {
    const memory = both(task(1), task(2));
    const done = await pullAnswerHeld();
    await renameHereStorageFull(memory, 't2b');                            // this page, first
    lsSet('tasks', [task(1), { ...task(2), name: 't2c' }]);               // another tab, after
    server.writeMode = 'fail';
    await storageFull(async () => {
      storage.saveTasks([{ ...memory[0], name: 't1b' }, { ...memory[1], name: 't2b' }], OWNER);
      await flush();
    }, ['tasks', PENDING]);
    server.writeMode = 'ok';
    await done();
    expect(cachedNames()).toEqual(['t1b', 't2c']);
  });
});
