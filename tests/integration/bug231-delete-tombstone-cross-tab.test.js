// @vitest-environment jsdom
/**
 * BUG-231: a task waits in the pending snapshot (renamed with storage full and
 * offline). Another page (tab) of the same account deletes it: its cache write
 * lands, its snapshot write does not (the tombstone is not recorded), and its
 * delete is sent and confirmed. The snapshot still held the task: a later save
 * (it keeps a waiting task no list holds, BUG-222) or pull sent it again, and
 * the deleted task came back, on the server and then on every device.
 * Two copies of the real storage.js share jsdom's localStorage; the Supabase
 * client is faked (the tasks table of bug235-pending-task-cross-tab.test.js).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn());
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, rpc: vi.fn(), storage: { from: vi.fn() } },
}));

const PREFIX = 'yoyo_';
const OWNER = 'user-abc';
const PENDING = `taskSyncPending:${OWNER}`;
const DELETED = `taskSyncDeleted:${OWNER}`;
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const PROFILE_DB = { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: 150, created_at: '2026-01-01' };
const ENERGY_DB = { current_energy: 80, max_energy: 100, last_reset_date: '2026-04-13' };
const ID = n => `00000000-0000-4000-8000-00000000231${n}`;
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
const renamed = (list, n, name) => list.map(t => (t.id === ID(n) ? { ...t, name } : t));
const without = (list, n) => list.filter(t => t.id !== ID(n));

/** The tasks table; `writeMode` 'fail' refuses upserts and deletes (offline). */
function makeServer() {
  const rows = new Map();
  const server = { rows, writeMode: 'ok', upserted: [] };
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
      order: () => Promise.resolve({ data: [...rows.values()], error: null }),
      upsert: list => {
        server.upserted.push(...[list].flat().map(r => `${r.id.slice(-1)}:${r.name}`));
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

/** These keys cannot be stored (a write error) while `run` runs. */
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

/** The first write of `key` fails (a write error), the next ones land, while `run` runs. */
async function firstWriteFails(run, key) {
  const setItem = Storage.prototype.setItem;
  let failed = false;
  const once = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, value) {
    if (!failed && k === `${PREFIX}${key}`) {
      failed = true;
      throw new globalThis.DOMException('error', 'UnknownError');
    }
    return setItem.call(this, k, value);
  });
  try {
    await run();
  } finally {
    once.mockRestore();
  }
}

/** A page of the app: its own copy of storage.js. */
async function openTab() {
  vi.resetModules();
  return import('../../pwa/js/storage.js');
}

let server;
let here;
let other;

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
  server = makeServer();
  lsSet('user', { id: OWNER });
  lsSet(`sessionSyncCutover:v1.21:${OWNER}`, { ownerId: OWNER, completed: true });
  for (const t of [task(1), task(2)]) server.rows.set(t.id, row(t));
  lsSet('tasks', [task(1), task(2)]);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  here = await openTab();
  other = await openTab();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * Task 1 renamed to `t1b` waits in the snapshot (the cache write and the
 * upload failed), written by a page that is gone since (reloaded): no page
 * keeps it in memory, only the snapshot.
 */
async function renameWaitingInSnapshot() {
  const list = here.storage.getTasks();
  await storageFull(async () => {
    server.writeMode = 'fail';
    here.storage.saveTasks(renamed(list, 1, 't1b'), OWNER);
    await flush();
  }, ['tasks']);
  server.writeMode = 'ok';
  server.upserted.length = 0;
  expect(names(lsGet(PENDING).value)).toEqual({ [ID(1)]: 't1b' });
  here = await openTab();
}

/** The other page deletes task 1: its cache write lands, its snapshot write does not; the delete is confirmed. */
async function otherDeletesSnapshotNotStored(otherList = other.storage.getTasks()) {
  await storageFull(async () => {
    other.storage.saveTasks(without(otherList, 1), OWNER);
    await flush();
  }, [PENDING]);
  expect(serverNames()).toEqual({ [ID(2)]: 't2' });          // deleted and confirmed
  expect(cachedNames()).toEqual({ [ID(2)]: 't2' });
  expect(names(lsGet(PENDING).value)[ID(1)]).toBe('t1b');    // the snapshot still holds it
}

describe('BUG-231: a task deleted by another page whose snapshot write failed', () => {
  it('a later save here (its list read before the delete) does not send it again', async () => {
    await renameWaitingInSnapshot();
    const hereList = here.storage.getTasks();
    await otherDeletesSnapshotNotStored();

    here.storage.saveTasks(renamed(hereList, 2, 't2b'), OWNER);
    await flush();

    expect(serverNames()).toEqual({ [ID(2)]: 't2b' });
    expect(cachedNames()).toEqual({ [ID(2)]: 't2b' });
    expect(lsGet(PENDING)).toBeNull();                       // confirmed
    expect(lsGet(DELETED)).toBeNull();
  });

  it('a later save here (its list read after the delete) does not send it again', async () => {
    await renameWaitingInSnapshot();
    await otherDeletesSnapshotNotStored();

    here.storage.saveTasks(renamed(here.storage.getTasks(), 2, 't2b'), OWNER);
    await flush();

    expect(serverNames()).toEqual({ [ID(2)]: 't2b' });
  });

  it('the other page saving again does not send it either', async () => {
    await renameWaitingInSnapshot();
    const otherList = other.storage.getTasks();
    await otherDeletesSnapshotNotStored(otherList);

    other.storage.saveTasks(renamed(without(otherList, 1), 2, 't2b'), OWNER);
    await flush();

    expect(serverNames()).toEqual({ [ID(2)]: 't2b' });
  });

  it('a later pull here does not send it, nor write it back', async () => {
    await renameWaitingInSnapshot();
    await otherDeletesSnapshotNotStored();

    await here.db.loadFromRemote(OWNER);

    expect(server.upserted).not.toContain('1:t1b');
    expect(serverNames()).toEqual({ [ID(2)]: 't2' });
    expect(cachedNames()).toEqual({ [ID(2)]: 't2' });
    expect(lsGet(PENDING)).toBeNull();
    expect(lsGet(DELETED)).toBeNull();
  });

  it('offline: the pull fails, the task stays deleted here, and the next one online deletes it', async () => {
    await renameWaitingInSnapshot();
    await otherDeletesSnapshotNotStored();
    server.rows.set(ID(1), row(task(1)));                    // as if the delete had not landed yet

    server.writeMode = 'fail';
    await expect(here.db.loadFromRemote(OWNER)).rejects.toThrow();
    expect(cachedNames()).toEqual({ [ID(2)]: 't2' });
    expect(lsGet(PENDING).deletedIds).toContain(ID(1));      // a tombstone now

    server.writeMode = 'ok';
    await here.db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual({ [ID(2)]: 't2' });
  });
});

describe('BUG-231 (#393 review): the record could not be folded, the save storing its snapshot', () => {
  it('a change made here after the delete is kept, and sent', async () => {
    await renameWaitingInSnapshot();
    const hereList = here.storage.getTasks();                // read before the delete
    await otherDeletesSnapshotNotStored();
    expect(lsGet(DELETED)?.ids).toEqual([ID(1)]);

    server.writeMode = 'fail';
    await firstWriteFails(async () => {
      here.storage.saveTasks(renamed(hereList, 1, 't1c'), OWNER);   // the fold's write fails
      await flush();
    }, PENDING);
    expect(names(lsGet(PENDING).value)[ID(1)]).toBe('t1c');
    expect(lsGet(DELETED)).toBeNull();                       // the snapshot applies it now

    server.writeMode = 'ok';
    await here.db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual({ [ID(1)]: 't1c', [ID(2)]: 't2' });
  });

  it('a save not changing it: the task is not sent, its delete is', async () => {
    await renameWaitingInSnapshot();
    const hereList = here.storage.getTasks();
    await otherDeletesSnapshotNotStored();
    server.rows.set(ID(1), row(task(1)));                    // as if the delete had not landed yet

    await firstWriteFails(async () => {
      here.storage.saveTasks(renamed(hereList, 2, 't2b'), OWNER);
      await flush();
    }, PENDING);

    expect(server.upserted).not.toContain('1:t1b');
    expect(serverNames()).toEqual({ [ID(2)]: 't2b' });
    expect(lsGet(DELETED)).toBeNull();
  });
});

describe('BUG-231: the other page\'s cache write failing too', () => {
  it('a save here, its fold failing, does not send the task the cache still lists', async () => {
    await renameWaitingInSnapshot();
    await storageFull(async () => {
      other.storage.saveTasks(without(other.storage.getTasks(), 1), OWNER);
      await flush();
    }, ['tasks', PENDING]);
    expect(serverNames()).toEqual({ [ID(2)]: 't2' });
    expect(cachedNames()[ID(1)]).toBe('t1');                 // the cache still lists it
    expect(lsGet(DELETED)?.ids).toEqual([ID(1)]);

    await firstWriteFails(async () => {
      here.storage.saveTasks(renamed(here.storage.getTasks(), 2, 't2b'), OWNER);
      await flush();
    }, PENDING);

    expect(server.upserted).not.toContain('1:t1b');
    expect(serverNames()).toEqual({ [ID(2)]: 't2b' });
  });
});

describe('BUG-231: what stays as it was', () => {
  it('the other tasks waiting in the snapshot are still sent', async () => {
    const list = here.storage.getTasks();
    await storageFull(async () => {
      server.writeMode = 'fail';
      here.storage.saveTasks(renamed(renamed(list, 1, 't1b'), 2, 't2b'), OWNER);
      await flush();
    }, ['tasks']);
    server.writeMode = 'ok';
    here = await openTab();
    await otherDeletesSnapshotNotStored();
    expect(names(lsGet(PENDING).value)[ID(2)]).toBe('t2b');

    await here.db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual({ [ID(2)]: 't2b' });
    expect(cachedNames()).toEqual({ [ID(2)]: 't2b' });
  });

  it('the snapshot write landing: no separate record', async () => {
    await renameWaitingInSnapshot();
    other.storage.saveTasks(without(other.storage.getTasks(), 1), OWNER);
    await flush();
    expect(lsGet(DELETED)).toBeNull();
    expect(serverNames()).toEqual({ [ID(2)]: 't2' });
  });

  it('a delete whose snapshot write failed, the snapshot not holding the task: no separate record', async () => {
    await storageFull(async () => {
      other.storage.saveTasks(without(other.storage.getTasks(), 1), OWNER);
      await flush();
    }, [PENDING]);
    expect(lsGet(DELETED)).toBeNull();
    expect(serverNames()).toEqual({ [ID(2)]: 't2' });
  });

  it('another account\'s record is not applied', async () => {
    await renameWaitingInSnapshot();
    lsSet(DELETED, { ownerId: 'someone-else', ids: [ID(1)] });
    await here.db.loadFromRemote(OWNER);
    expect(serverNames()[ID(1)]).toBe('t1b');
  });
});
