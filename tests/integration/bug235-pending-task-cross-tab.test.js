// @vitest-environment jsdom
/**
 * BUG-235: a rename here waits in the pending snapshot (its cache write failed:
 * storage full; its upload failed: offline). Another page (tab) of the same
 * account, its list read from the cache (the old name), changes another task
 * and saves: the snapshot it writes carried the waiting task in its list's
 * version, the old name, and uploaded it. The rename was lost, here, on the
 * server and on the next pull.
 * Two copies of the real storage.js share jsdom's localStorage; the Supabase
 * client is faked (the tasks table of bug217-storage-full-delete.test.js).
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
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const PROFILE_DB = { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: 150, created_at: '2026-01-01' };
const ENERGY_DB = { current_energy: 80, max_energy: 100, last_reset_date: '2026-04-13' };
const ID = n => `00000000-0000-4000-8000-00000000023${n}`;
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
  for (const t of [task(1, 'old'), task(2, 'x')]) server.rows.set(t.id, row(t));
  lsSet('tasks', [task(1, 'old'), task(2, 'x')]);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  here = await openTab();
  other = await openTab();
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** This page renames task 1 to `name`: its cache write fails (storage full), its upload too (offline). */
async function renamedHereWaiting(name = 'new') {
  const list = here.storage.getTasks();
  await storageFull(async () => {
    server.writeMode = 'fail';
    here.storage.saveTasks(renamed(list, 1, name), OWNER);
    await flush();
  }, ['tasks']);
  server.writeMode = 'ok';
  server.upserted.length = 0;
  expect(cachedNames()[ID(1)]).toBe('old');
  expect(names(lsGet(PENDING).value)[ID(1)]).toBe(name);
}

describe('BUG-235: a rename waiting in the snapshot, another page saving', () => {
  it('another page changing another task sends the rename, not the cache\'s old name', async () => {
    const otherList = other.storage.getTasks();           // read before the rename
    await renamedHereWaiting();

    other.storage.saveTasks(renamed(otherList, 2, 'y'), OWNER);
    await flush();

    expect(server.upserted).toEqual([`${ID(1).slice(-1)}:new`, `${ID(2).slice(-1)}:y`]);
    expect(serverNames()).toEqual({ [ID(1)]: 'new', [ID(2)]: 'y' });
    expect(lsGet(PENDING)).toBeNull();                       // confirmed
  });

  it('and the next pull keeps it, everywhere', async () => {
    const otherList = other.storage.getTasks();
    await renamedHereWaiting();
    other.storage.saveTasks(renamed(otherList, 2, 'y'), OWNER);
    await flush();

    await here.db.loadFromRemote(OWNER);
    expect(serverNames()).toEqual({ [ID(1)]: 'new', [ID(2)]: 'y' });
    expect(cachedNames()).toEqual({ [ID(1)]: 'new', [ID(2)]: 'y' });
  });

  it('a page reading the list after the rename (the cache still the old name) keeps it too', async () => {
    await renamedHereWaiting();
    const otherList = other.storage.getTasks();
    expect(names(otherList)[ID(1)]).toBe('old');

    server.writeMode = 'fail';
    other.storage.saveTasks(renamed(otherList, 2, 'y'), OWNER);   // also waits
    await flush();
    expect(names(lsGet(PENDING).value)).toEqual({ [ID(1)]: 'new', [ID(2)]: 'y' });

    server.writeMode = 'ok';
    other.storage.saveTasks(renamed(renamed(otherList, 2, 'y'), 2, 'z'), OWNER);   // and again
    await flush();
    expect(serverNames()).toEqual({ [ID(1)]: 'new', [ID(2)]: 'z' });
  });
});

describe('BUG-235: what stays as it was', () => {
  it('the other page renaming the same task: its rename is sent (the later one)', async () => {
    const otherList = other.storage.getTasks();
    await renamedHereWaiting();

    other.storage.saveTasks(renamed(otherList, 1, 'theirs'), OWNER);
    await flush();
    expect(serverNames()[ID(1)]).toBe('theirs');
  });

  it('a newer version the cache holds (the snapshot not rewritten: storage full) is sent, not the snapshot\'s older one', async () => {
    // Renamed to 'first' (cache and snapshot stored, upload offline), then to
    // 'second': the cache stored, the snapshot not.
    let list = here.storage.getTasks();
    server.writeMode = 'fail';
    list = renamed(list, 1, 'first');
    here.storage.saveTasks(list, OWNER);
    await flush();
    await storageFull(async () => {
      here.storage.saveTasks(renamed(list, 1, 'second'), OWNER);
      await flush();
    }, [PENDING]);
    expect(cachedNames()[ID(1)]).toBe('second');
    expect(names(lsGet(PENDING).value)[ID(1)]).toBe('first');

    server.writeMode = 'ok';
    const otherList = other.storage.getTasks();
    other.storage.saveTasks(renamed(otherList, 2, 'y'), OWNER);
    await flush();
    expect(serverNames()).toEqual({ [ID(1)]: 'second', [ID(2)]: 'y' });
  });

  it('changed back to the old name, the cache stored and the snapshot not: the old name is sent (#389 review)', async () => {
    await renamedHereWaiting();
    server.writeMode = 'fail';
    await storageFull(async () => {
      here.storage.saveTasks(renamed(here.storage.getTasks(), 1, 'old'), OWNER);
      await flush();
    }, [PENDING]);
    expect(cachedNames()[ID(1)]).toBe('old');
    expect(names(lsGet(PENDING).value)[ID(1)]).toBe('new');

    server.writeMode = 'ok';
    other.storage.saveTasks(renamed(other.storage.getTasks(), 2, 'y'), OWNER);
    await flush();
    expect(serverNames()).toEqual({ [ID(1)]: 'old', [ID(2)]: 'y' });
  });

  it('changed back, then another page changes only its icon: the old name is still sent (#389 review)', async () => {
    await renamedHereWaiting();
    // The other page's list, read before the change back (the old name, as the cache had it then).
    const otherList = other.storage.getTasks();
    server.writeMode = 'fail';
    await storageFull(async () => {
      here.storage.saveTasks(renamed(here.storage.getTasks(), 1, 'old'), OWNER);
      await flush();
    }, [PENDING]);
    expect(names(lsGet(PENDING).value)[ID(1)]).toBe('new');

    const iconed = otherList.map(t => (t.id === ID(1) ? { ...t, iconImg: 'data:image/png;base64,AA' } : t));
    other.storage.saveTasks(iconed, OWNER);
    await flush();
    expect(cachedNames()[ID(1)]).toBe('old');

    server.writeMode = 'ok';
    other.storage.saveTasks(renamed(other.storage.getTasks(), 2, 'y'), OWNER);
    await flush();
    expect(serverNames()).toEqual({ [ID(1)]: 'old', [ID(2)]: 'y' });
  });

  it('once the cache holds the rename too, the cache\'s version is the one sent', async () => {
    await renamedHereWaiting();
    // This page saves again with storage working: the cache now has 'new'.
    server.writeMode = 'fail';
    here.storage.saveTasks(renamed(here.storage.getTasks(), 1, 'newer'), OWNER);
    await flush();
    expect(cachedNames()[ID(1)]).toBe('newer');

    server.writeMode = 'ok';
    other.storage.saveTasks(renamed(other.storage.getTasks(), 2, 'y'), OWNER);
    await flush();
    expect(serverNames()).toEqual({ [ID(1)]: 'newer', [ID(2)]: 'y' });
  });
});
