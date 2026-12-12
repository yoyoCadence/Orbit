// @vitest-environment jsdom
/**
 * BUG-233: a pull starts by sending a change this page kept (storage full:
 * neither the cache nor the pending snapshot could store it). While that send
 * waits, this page saves again, only the cache full: the snapshot stores the
 * task, in the page's version. The server confirms the send and the page
 * forgets the change; the pull wrote back the cache's old version, and the
 * next save sent that old version, undoing the change on the server.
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

/**
 * The tasks table; `holdAnswer` holds the pull's answer; `writeMode` 'fail'
 * refuses writes, 'hold' keeps them in `heldWrites` until called.
 */
function makeServer() {
  const rows = new Map();
  const server = { rows, holdAnswer: null, writeMode: 'ok', queried: false, heldWrites: [] };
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

/** This page saves `list`, these keys full, writes as `mode` says. */
async function saveHereStorageFull(list, full, mode = 'fail') {
  server.writeMode = mode;
  await storageFull(async () => {
    storage.saveTasks(list, OWNER);
    await flush();
  }, full);
}

describe('BUG-233: a save while a pull sends this page\'s kept change, only the cache full', () => {
  it('the pull keeps the change, and the next save does not undo it', async () => {
    const memory = both(task(1), task(2));
    const renamed = [memory[0], { ...memory[1], name: 't2b' }];
    await saveHereStorageFull(renamed, ['tasks', PENDING]);                 // kept here
    expect(serverNames()).toEqual(['t1', 't2']);

    server.writeMode = 'hold';
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.heldWrites.length).toBe(1));      // the kept change, sent
    await saveHereStorageFull([{ ...renamed[0], name: 't1b' }, renamed[1]], ['tasks'], 'hold');
    expect(lsGet(PENDING)?.value?.map(t => t.name)).toContain('t2b');
    server.writeMode = 'ok';
    server.heldWrites.shift()();                                           // the pull's send, confirmed
    await pull;
    expect(serverNames()).toEqual(['t1', 't2b']);
    expect(cachedNames()).toContain('t2b');

    // The app reads the cache again after a pull, and saves.
    while (server.heldWrites.length) server.heldWrites.shift()();
    await flush();
    storage.saveTasks(storage.getTasks(), OWNER);
    await flush();
    expect(serverNames()).toContain('t2b');
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toContain('t2b');
  });

  it('another tab changed it in the cache after: the other tab\'s is kept', async () => {
    const memory = both(task(1), task(2));
    const renamed = [memory[0], { ...memory[1], name: 't2b' }];
    await saveHereStorageFull(renamed, ['tasks', PENDING]);

    server.writeMode = 'hold';
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.heldWrites.length).toBe(1));
    await saveHereStorageFull([{ ...renamed[0], name: 't1b' }, renamed[1]], ['tasks'], 'hold');
    lsSet('tasks', [task(1), { ...task(2), name: 't2c' }]);               // another tab, after
    server.writeMode = 'ok';
    server.heldWrites.shift()();
    await pull;
    expect(cachedNames()).toContain('t2c');
  });
});
