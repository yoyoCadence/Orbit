// @vitest-environment jsdom
/**
 * BUG-216: before its queries a pull sends what was waiting to upload: the
 * profile, then the energy, then the tasks. It read the energy and task
 * snapshots when it started, so a save made while the pushes before them ran
 * (its own upload landing first) was undone on the server by the older
 * snapshot, and the pull then brought the older version into the cache.
 * A small tasks and energy table whose profile and energy pushes can be held.
 * Real storage.js; the Supabase client is faked.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { session: null } })));
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, storage: { from: vi.fn() } },
}));

import { storage, db } from '../../pwa/js/storage.js';

const PREFIX = 'yoyo_';
const OWNER = 'user-abc';
const TASKS_PENDING = `taskSyncPending:${OWNER}`;
const ENERGY_PENDING = `energySyncPending:${OWNER}`;
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const PROFILE_DB = { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: 150, created_at: '2026-01-01' };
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
const energy = current => ({ currentEnergy: current, maxEnergy: 100, lastResetDate: '2026-04-13' });
const cachedNames = () => (lsGet('tasks') ?? []).map(t => t.name);
const serverNames = () => [...server.tasks.values()].map(r => r.name);

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

/** The tables; `holdProfilePush` and `holdEnergyPush` are deferreds the test releases. */
function makeServer() {
  const server = {
    tasks: new Map(),
    energy: { user_id: OWNER, current_energy: 80, max_energy: 100, last_reset_date: '2026-04-13' },
    holdProfilePush: null, holdEnergyPush: null, pushing: null,
  };
  const held = (name, hold, apply) => {
    if (!hold) { apply(); return Promise.resolve({ data: null, error: null }); }
    server.pushing = name;
    return hold.promise.then(() => { apply(); return { data: null, error: null }; });
  };
  const tasks = () => {
    let op = 'select';
    let ids = [];
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: (_column, values) => { ids = values; return chain; },
      delete: () => { op = 'delete'; return chain; },
      order: () => Promise.resolve({ data: [...server.tasks.values()], error: null }),
      upsert: list => {
        for (const r of [list].flat()) server.tasks.set(r.id, r);
        return Promise.resolve({ data: null, error: null });
      },
      then: (resolve, reject) => {
        if (op === 'delete') for (const id of ids) server.tasks.delete(id);
        return Promise.resolve({ data: null, error: null }).then(resolve, reject);
      },
    };
    return chain;
  };
  const energyTable = () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      single: () => Promise.resolve({ data: { ...server.energy }, error: null }),
      upsert: r => {
        const hold = server.holdEnergyPush;
        server.holdEnergyPush = null;        // the pull's push only; later uploads land at once
        return held('energy', hold, () => { server.energy = { ...server.energy, ...r }; });
      },
    };
    return chain;
  };
  const other = data => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      single: () => Promise.resolve({ data, error: null }),
      order: () => Promise.resolve({ data: [], error: null }),
      upsert: () => {
        if (data !== PROFILE_DB) return Promise.resolve({ data: null, error: null });
        const hold = server.holdProfilePush;
        server.holdProfilePush = null;
        return held('profile', hold, () => {});
      },
    };
    return chain;
  };
  mockFrom.mockImplementation(name => {
    if (name === 'tasks') return tasks();
    if (name === 'energy') return energyTable();
    if (name === 'profiles') return other(PROFILE_DB);
    return other(null);
  });
  return server;
}

let server;
beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
  lsSet('user', { id: OWNER, name: 'Alice' });
  lsSet(`sessionSyncCutover:v1.21:${OWNER}`, { ownerId: OWNER, completed: true });
  server = makeServer();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

/** A task change that has not reached the server (offline): cached, and waiting in the snapshot. */
function waitingTask(t) {
  const cached = lsGet('tasks') ?? [];
  lsSet('tasks', [...cached.filter(c => c.id !== t.id), t]);
  lsSet(TASKS_PENDING, { ownerId: OWNER, value: [t], deletedIds: [] });
}

/** Starts a pull with an energy change waiting and holds its energy push; `release()` lets it through. */
async function pullHeldAtTheEnergyPush() {
  lsSet(ENERGY_PENDING, { ownerId: OWNER, value: energy(80) });
  server.holdEnergyPush = deferred();
  const hold = server.holdEnergyPush;
  const pull = db.loadFromRemote(OWNER);
  await vi.waitFor(() => expect(server.pushing).toBe('energy'));
  return async () => {
    hold.resolve();
    await pull;
  };
}

describe('BUG-216: a task waiting when the pull started, saved again here before the pull sends it', () => {
  beforeEach(() => {
    server.tasks.set(ID(1), row(task(1)));
    lsSet('tasks', [task(1)]);
    waitingTask(task(2, 'offline'));
  });

  it('deleted (its delete confirmed first): stays deleted, here and on the server', async () => {
    const release = await pullHeldAtTheEnergyPush();
    storage.saveTasks(storage.getTasks().filter(t => t.id !== ID(2)), OWNER);
    await flush();
    expect(serverNames()).toEqual(['t1']);
    await release();

    expect(serverNames()).toEqual(['t1']);
    expect(cachedNames()).toEqual(['t1']);
  });

  it('renamed (its upload confirmed first): the new name, here and on the server', async () => {
    const release = await pullHeldAtTheEnergyPush();
    storage.saveTasks(storage.getTasks().map(t => (t.id === ID(2) ? { ...t, name: 'second' } : t)), OWNER);
    await flush();
    await release();

    expect(serverNames()).toEqual(['t1', 'second']);
    expect(cachedNames()).toEqual(['t1', 'second']);
  });

  it('nothing saved meanwhile: sent by the pull', async () => {
    const release = await pullHeldAtTheEnergyPush();
    await release();

    expect(serverNames()).toEqual(['t1', 'offline']);
    expect(cachedNames()).toEqual(['t1', 'offline']);
    expect(lsGet(TASKS_PENDING)).toBeNull();
  });

  it('saved again, its upload failing: the pull sends the latest, and nothing waits after', async () => {
    const release = await pullHeldAtTheEnergyPush();
    const failing = vi.spyOn(db, 'upsertTasks').mockRejectedValueOnce(new Error('offline'));
    storage.saveTasks(storage.getTasks().map(t => (t.id === ID(2) ? { ...t, name: 'second' } : t)), OWNER);
    await flush();
    failing.mockRestore();
    await release();

    expect(serverNames()).toEqual(['t1', 'second']);
    expect(cachedNames()).toEqual(['t1', 'second']);
    expect(lsGet(TASKS_PENDING)).toBeNull();
  });
});

describe('BUG-216: energy waiting when the pull started, saved again here before the pull sends it', () => {
  it('its upload confirmed first: the new energy, here and on the server', async () => {
    lsSet('user', { id: OWNER, name: 'Alice', _syncPending: true });    // a profile change waiting: pushed first
    lsSet('energy', energy(50));
    lsSet(ENERGY_PENDING, { ownerId: OWNER, value: energy(50) });
    server.holdProfilePush = deferred();
    const hold = server.holdProfilePush;
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.pushing).toBe('profile'));
    storage.saveEnergy(energy(30), OWNER);
    await flush();
    expect(server.energy.current_energy).toBe(30);
    hold.resolve();
    await pull;

    expect(server.energy.current_energy).toBe(30);
    expect(lsGet('energy').currentEnergy).toBe(30);
  });
});
