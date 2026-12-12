// @vitest-environment jsdom
/**
 * BUG-230: a task the server always refuses (a CHECK it breaks) waits in the
 * pending snapshot. Every pull sent the snapshot first and stopped when its
 * upload failed: the other changes in it never uploaded, the pull never ran,
 * and the task, which no list held, could be neither seen nor deleted.
 * Real storage.js; the Supabase client is faked (as in the BUG-232 test). An
 * upload holding a refused row fails as a whole, as Postgres does.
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
const ID = n => `00000000-0000-4000-8000-00000000230${n}`;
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
const names = list => Object.fromEntries((list ?? []).map(t => [t.id, t.name]));
const cachedNames = () => names(lsGet('tasks'));
const serverNames = () => names([...server.rows.values()]);
const CHECK = { code: '23514', message: 'new row violates check constraint "tasks_name_check"' };

/**
 * The tasks table. A row named 'bad' breaks a CHECK: an upload holding one
 * fails as a whole. `writeError` fails every write with that error instead.
 */
function makeServer() {
  const rows = new Map();
  const server = { rows, writeError: null, upserts: 0, beforeSingle: null };
  const tasks = () => {
    let op = 'select';
    let ids = [];
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: (_column, values) => { ids = values; return chain; },
      delete: () => { op = 'delete'; return chain; },
      order: () => Promise.resolve({ data: [...rows.values()], error: null }),
      upsert: async list => {
        server.upserts += 1;
        if (server.beforeSingle && [list].flat().length === 1) await server.beforeSingle([list].flat()[0]);
        if (server.writeError) return Promise.resolve({ data: null, error: server.writeError });
        if ([list].flat().some(r => r.name === 'bad')) return Promise.resolve({ data: null, error: CHECK });
        for (const r of [list].flat()) rows.set(r.id, r);
        return Promise.resolve({ data: null, error: null });
      },
      then: (resolve, reject) => {
        if (op !== 'delete') return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        if (server.writeError) return Promise.resolve({ data: null, error: server.writeError }).then(resolve, reject);
        for (const id of ids) rows.delete(id);
        return Promise.resolve({ data: null, error: null }).then(resolve, reject);
      },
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
  for (const t of [task(1), task(2)]) server.rows.set(t.id, row(t));
  lsSet('tasks', [task(1), task(2)]);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** The snapshot waits with task 1 renamed, task 2 deleted, and task 3, which the server refuses (no list holds it). */
function waitingWithRefusedTask() {
  lsSet('tasks', [task(1)]);
  lsSet(PENDING, { ownerId: OWNER, value: [task(1, 't1b'), task(3, 'bad')], deletedIds: [ID(2)] });
}

describe('BUG-230: a task the server refuses, waiting in the snapshot', () => {
  it('the pull uploads the rest of the snapshot and completes', async () => {
    waitingWithRefusedTask();
    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual({ [ID(1)]: 't1b' });
  });

  it('the refused task shows in the list, and still waits alone', async () => {
    waitingWithRefusedTask();
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toEqual({ [ID(1)]: 't1b', [ID(3)]: 'bad' });
    expect(lsGet(PENDING)).toMatchObject({ value: [{ id: ID(3), name: 'bad' }], deletedIds: [] });
  });

  it('deleted from the list, it goes', async () => {
    waitingWithRefusedTask();
    await db.loadFromRemote(OWNER);
    const list = storage.getTasks();
    storage.saveTasks(list.filter(t => t.id !== ID(3)), OWNER);
    await flush();
    expect(lsGet(PENDING)).toBeNull();
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toEqual({ [ID(1)]: 't1b' });
  });

  it('corrected in the list, it uploads', async () => {
    waitingWithRefusedTask();
    await db.loadFromRemote(OWNER);
    const list = storage.getTasks();
    storage.saveTasks(list.map(t => (t.id === ID(3) ? { ...t, name: 'good' } : t)), OWNER);
    await flush();
    expect(serverNames()).toEqual({ [ID(1)]: 't1b', [ID(3)]: 'good' });
    expect(lsGet(PENDING)).toBeNull();
  });

  it('a later pull, still refused, completes again', async () => {
    waitingWithRefusedTask();
    await db.loadFromRemote(OWNER);
    server.rows.set(ID(4), row(task(4)));                   // added on another device
    await db.loadFromRemote(OWNER);
    expect(cachedNames()).toEqual({ [ID(1)]: 't1b', [ID(3)]: 'bad', [ID(4)]: 't4' });
  });
});

describe('BUG-230: what stays as it was', () => {
  it('offline (no refusal): the pull stops, and everything waits', async () => {
    waitingWithRefusedTask();
    server.writeError = { message: 'Failed to fetch' };
    await expect(db.loadFromRemote(OWNER)).rejects.toBeTruthy();
    expect(lsGet(PENDING).value.map(t => t.name)).toEqual(['t1b', 'bad']);
    expect(serverNames()).toEqual({ [ID(1)]: 't1', [ID(2)]: 't2' });
  });

  it('offline, nothing to delete: the pull stops too', async () => {
    lsSet(PENDING, { ownerId: OWNER, value: [task(1, 't1b'), task(3, 'bad')], deletedIds: [] });
    server.writeError = { message: 'Failed to fetch' };
    await expect(db.loadFromRemote(OWNER)).rejects.toBeTruthy();
    expect(server.upserts).toBe(1);                          // not sent again one by one
    expect(lsGet(PENDING).value.map(t => t.name)).toEqual(['t1b', 'bad']);
  });

  it('a refusal of access (RLS) is not taken for a refused task: the pull stops', async () => {
    lsSet(PENDING, { ownerId: OWNER, value: [task(1, 't1b'), task(3, 'bad')], deletedIds: [] });
    server.writeError = { code: '42501', message: 'new row violates row-level security policy' };
    await expect(db.loadFromRemote(OWNER)).rejects.toBeTruthy();
    expect(lsGet(PENDING).value.map(t => t.name)).toEqual(['t1b', 'bad']);
  });

  it('nothing refused: one upload, the snapshot cleared', async () => {
    lsSet(PENDING, { ownerId: OWNER, value: [task(1, 't1b')], deletedIds: [] });
    await db.loadFromRemote(OWNER);
    expect(server.upserts).toBe(1);
    expect(lsGet(PENDING)).toBeNull();
    expect(serverNames()).toEqual({ [ID(1)]: 't1b', [ID(2)]: 't2' });
  });
});

describe('BUG-230: a refused task this page kept (storage full, no snapshot stored)', () => {
  it('the pull uploads the rest, and the refused task shows in the list', async () => {
    const list = storage.getTasks();
    const setItem = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === `${PREFIX}tasks` || key === `${PREFIX}${PENDING}`) throw new globalThis.DOMException('full', 'QuotaExceededError');
      return setItem.call(this, key, value);
    });
    server.writeError = { message: 'Failed to fetch' };
    storage.saveTasks([{ ...list[0], name: 't1b' }, list[1], task(3, 'bad')], OWNER);
    await flush();
    full.mockRestore();
    server.writeError = null;
    expect(lsGet(PENDING)).toBeNull();

    await db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual({ [ID(1)]: 't1b', [ID(2)]: 't2' });
    expect(cachedNames()).toEqual({ [ID(1)]: 't1b', [ID(2)]: 't2', [ID(3)]: 'bad' });

    // What this page keeps is module state: deleting it here, storage working, forgets it.
    storage.saveTasks(storage.getTasks().filter(t => t.id !== ID(3)), OWNER);
    await flush();
  });
});

describe('BUG-230 (#394 review): a save while the pull sends the tasks one by one', () => {
  it('a task deleted meanwhile (confirmed) is not uploaded again from what the pull read', async () => {
    lsSet('tasks', [task(1)]);
    lsSet(PENDING, { ownerId: OWNER, value: [task(3, 'bad'), task(1, 't1b')], deletedIds: [] });
    const list = storage.getTasks();
    let release;
    const held = new Promise(resolve => { release = resolve; });
    let reached;
    const atFirst = new Promise(resolve => { reached = resolve; });
    server.beforeSingle = async () => {
      server.beforeSingle = null;
      reached();
      await held;
    };
    const pull = db.loadFromRemote(OWNER);
    await atFirst;                                           // the first one alone is on its way

    storage.saveTasks(list.filter(t => t.id !== ID(1)), OWNER);   // deletes task 1
    await flush();
    expect(serverNames()[ID(1)]).toBeUndefined();            // confirmed

    release();
    await expect(pull).rejects.toBeTruthy();                 // stops, as for any other failure
    expect(serverNames()[ID(1)]).toBeUndefined();            // not back
  });

  it('likewise for what this page kept (storage full): one deleted here meanwhile is not uploaded again', async () => {
    const list = storage.getTasks();
    const setItem = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === `${PREFIX}tasks` || key === `${PREFIX}${PENDING}`) throw new globalThis.DOMException('full', 'QuotaExceededError');
      return setItem.call(this, key, value);
    });
    try {
      server.writeError = { message: 'Failed to fetch' };
      const kept = [task(3, 'bad'), { ...list[0], name: 't1b' }, list[1]];
      storage.saveTasks(kept, OWNER);
      await flush();
      server.writeError = null;

      let release;
      const held = new Promise(resolve => { release = resolve; });
      let reached;
      const atFirst = new Promise(resolve => { reached = resolve; });
      server.beforeSingle = async () => {
        server.beforeSingle = null;
        reached();
        await held;
      };
      const pull = db.loadFromRemote(OWNER);
      await atFirst;

      storage.saveTasks(kept.filter(t => t.id !== ID(1)), OWNER);   // deletes task 1 here
      await flush();
      expect(serverNames()[ID(1)]).toBeUndefined();

      release();
      await expect(pull).rejects.toBeTruthy();
      expect(serverNames()[ID(1)]).toBeUndefined();
    } finally {
      full.mockRestore();
      // What this page keeps is module state: saving none, storage working, forgets it.
      storage.saveTasks([], OWNER);
      await flush();
    }
  });
});
