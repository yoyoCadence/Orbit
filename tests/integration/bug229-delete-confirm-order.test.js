// @vitest-environment jsdom
/**
 * BUG-229: the server's answer to an older save's delete arrives last. The
 * pending snapshot cannot be stored (storage full), so this page keeps its
 * deletes in memory. S1 deletes task 1 (its answer held back), S2 adds it
 * again with the same id (uploaded), S3 deletes it again (offline: kept).
 * S1's confirmation, matched by id only, forgot S3's delete: the next pull
 * did not send it, and the task the server kept from S2 came back.
 * Real storage.js; the Supabase client is faked (as in the BUG-232 test).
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
const ID = n => `00000000-0000-4000-8000-00000000229${n}`;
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
const ids = list => (list ?? []).map(t => t.id).sort();
const serverIds = () => [...server.rows.keys()].sort();

/**
 * The tasks table. `offline` refuses writes. `holdDeleteAnswer`: the next
 * delete lands on the server, its answer waits for the returned release().
 */
function makeServer() {
  const rows = new Map();
  const server = { rows, offline: false, heldAnswer: null };
  server.holdDeleteAnswer = () => {
    let release;
    server.heldAnswer = new Promise(resolve => { release = resolve; });
    return () => release();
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
        if (server.offline) return Promise.resolve({ data: null, error: new Error('offline') });
        for (const r of [list].flat()) rows.set(r.id, r);
        return Promise.resolve({ data: null, error: null });
      },
      then: (resolve, reject) => {
        if (op !== 'delete') return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        if (server.offline) return Promise.resolve({ data: null, error: new Error('offline') }).then(resolve, reject);
        for (const id of ids) rows.delete(id);
        const answer = server.heldAnswer ?? Promise.resolve();
        server.heldAnswer = null;
        return answer.then(() => ({ data: null, error: null })).then(resolve, reject);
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

/** The pending snapshot cannot be stored (storage full) while `run` runs. */
async function snapshotNotStored(run) {
  const setItem = Storage.prototype.setItem;
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (key === `${PREFIX}${PENDING}`) throw new globalThis.DOMException('full', 'QuotaExceededError');
    return setItem.call(this, key, value);
  });
  try {
    await run();
  } finally {
    full.mockRestore();
  }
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

// What this page keeps is module state: saving no tasks, storage working and
// online, forgets it (as in the BUG-223 test).
afterEach(async () => {
  vi.restoreAllMocks();
  server.offline = false;
  server.heldAnswer = null;
  storage.saveTasks([], OWNER);
  await flush();
});

/** S1 deletes task 1 (its answer held), S2 adds it again, S3 deletes it again offline. Returns S1's release. */
async function deletedAddedDeletedAgain() {
  const list = storage.getTasks();
  let releaseS1;
  await snapshotNotStored(async () => {
    releaseS1 = server.holdDeleteAnswer();
    storage.saveTasks([list[1]], OWNER);                     // S1
    await flush();
    expect(serverIds()).toEqual([ID(2)]);                    // landed, its answer held

    storage.saveTasks([list[1], task(1, 't1 again')], OWNER);  // S2
    await flush();
    expect(serverIds()).toEqual([ID(1), ID(2)]);

    server.offline = true;
    storage.saveTasks([list[1]], OWNER);                     // S3
    await flush();
    server.offline = false;
  });
  expect(serverIds()).toEqual([ID(1), ID(2)]);
  return releaseS1;
}

describe('BUG-229: an older save\'s delete confirmed after a newer delete of the same task', () => {
  it('the next pull still sends the newer delete', async () => {
    const releaseS1 = await deletedAddedDeletedAgain();
    releaseS1();
    await flush();

    await db.loadFromRemote(OWNER);
    expect(serverIds()).toEqual([ID(2)]);
    expect(ids(lsGet('tasks'))).toEqual([ID(2)]);
  });

  it('S1 with its snapshot stored: the next pull still sends the newer delete', async () => {
    const list = storage.getTasks();
    const releaseS1 = server.holdDeleteAnswer();
    storage.saveTasks([list[1]], OWNER);                       // S1, snapshot stored
    await flush();
    expect(serverIds()).toEqual([ID(2)]);
    storage.saveTasks([list[1], task(1, 't1 again')], OWNER);    // S2
    await flush();
    expect(serverIds()).toEqual([ID(1), ID(2)]);
    await snapshotNotStored(async () => {
      server.offline = true;
      storage.saveTasks([list[1]], OWNER);                     // S3
      await flush();
      server.offline = false;
    });
    releaseS1();
    await flush();

    await db.loadFromRemote(OWNER);
    expect(serverIds()).toEqual([ID(2)]);
    expect(ids(lsGet('tasks'))).toEqual([ID(2)]);
  });

  it('the next save sends it too', async () => {
    const releaseS1 = await deletedAddedDeletedAgain();
    releaseS1();
    await flush();

    await snapshotNotStored(async () => {
      storage.saveTasks([{ ...task(2), name: 't2b' }], OWNER);
      await flush();
    });
    expect(serverIds()).toEqual([ID(2)]);
  });
});

/** While a pull's delete answer is held: S2 adds task 1 again, S3 deletes it again offline. */
async function addedDeletedAgainDuringPull(pull, releasePull) {
  const list = storage.getTasks().filter(t => t.id !== ID(1));
  await snapshotNotStored(async () => {
    storage.saveTasks([...list, task(1, 't1 again')], OWNER);   // S2
    await flush();
    expect(serverIds()).toEqual([ID(1), ID(2)]);
    server.offline = true;
    storage.saveTasks(list, OWNER);                           // S3
    await flush();
    server.offline = false;
  });
  releasePull();
  await pull;
}

describe('BUG-229: a pull\'s delete confirmed after a newer delete of the same task', () => {
  it('a kept delete sent by a pull: the newer one is sent by the next pull', async () => {
    const list = storage.getTasks();
    await snapshotNotStored(async () => {
      server.offline = true;
      storage.saveTasks([list[1]], OWNER);                   // kept in memory
      await flush();
      server.offline = false;
    });
    const release = server.holdDeleteAnswer();
    const pull = db.loadFromRemote(OWNER);
    await flush();
    expect(serverIds()).toEqual([ID(2)]);
    await addedDeletedAgainDuringPull(pull, release);

    await db.loadFromRemote(OWNER);
    expect(serverIds()).toEqual([ID(2)]);
  });

  it('a stored snapshot\'s delete sent by a pull: the newer one is sent by the next pull', async () => {
    const list = storage.getTasks();
    server.offline = true;
    storage.saveTasks([list[1]], OWNER);                     // in the stored snapshot
    await flush();
    server.offline = false;
    expect(lsGet(PENDING)?.deletedIds).toEqual([ID(1)]);
    const release = server.holdDeleteAnswer();
    const pull = db.loadFromRemote(OWNER);
    await flush();
    expect(serverIds()).toEqual([ID(2)]);
    await addedDeletedAgainDuringPull(pull, release);

    await snapshotNotStored(() => db.loadFromRemote(OWNER));
    expect(serverIds()).toEqual([ID(2)]);
  });
});

describe('BUG-229: what stays as it was', () => {
  it('a delete kept, recorded again by a later save: the first save\'s answer still confirms it', async () => {
    const list = storage.getTasks();
    let releaseS1;
    await snapshotNotStored(async () => {
      releaseS1 = server.holdDeleteAnswer();
      storage.saveTasks([list[1]], OWNER);                   // S1: landed, answer held
      await flush();
      server.offline = true;
      storage.saveTasks([{ ...list[1], name: 't2b' }], OWNER);   // S2: records it again, offline
      await flush();
      server.offline = false;
      releaseS1();
      await flush();
    });
    server.rows.set(ID(1), row(task(1, 'added elsewhere')));   // another device adds it back later
    await db.loadFromRemote(OWNER);
    expect(serverIds()).toEqual([ID(1), ID(2)]);             // not deleted again
  });


  it('a delete confirmed by the save that sent it is forgotten: the next pull sends nothing more', async () => {
    const list = storage.getTasks();
    await snapshotNotStored(async () => {
      server.offline = true;
      storage.saveTasks([list[1]], OWNER);                   // kept
      await flush();
      server.offline = false;
      storage.saveTasks([{ ...list[1], name: 't2b' }], OWNER);   // sends it again: confirmed
      await flush();
    });
    expect(serverIds()).toEqual([ID(2)]);
    server.rows.set(ID(1), row(task(1, 'added elsewhere')));   // another device adds it back later
    await db.loadFromRemote(OWNER);
    expect(serverIds()).toEqual([ID(1), ID(2)]);             // not deleted again
  });

  it('a pull confirming a kept delete forgets it', async () => {
    const list = storage.getTasks();
    await snapshotNotStored(async () => {
      server.offline = true;
      storage.saveTasks([list[1]], OWNER);
      await flush();
      server.offline = false;
    });
    await db.loadFromRemote(OWNER);
    expect(serverIds()).toEqual([ID(2)]);
    server.rows.set(ID(1), row(task(1, 'added elsewhere')));
    await db.loadFromRemote(OWNER);
    expect(serverIds()).toEqual([ID(1), ID(2)]);
  });
});
