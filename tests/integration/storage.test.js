// @vitest-environment jsdom
/**
 * storage.test.js
 *
 * 整合測試：storage.js 的 localStorage 層與 Supabase 背景同步層。
 *
 * 策略：
 * - jsdom 環境（提供 localStorage）
 * - mock supabase.js（避免 CDN import 與真實網路請求）
 * - 測試 storage object（localStorage 讀寫）、db object（Supabase 呼叫格式與跳過邏輯）、
 *   以及 migrateV1toV2 資料遷移
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ─── Supabase mock（必須在 import storage.js 之前 hoisted）────────────────────

const mockGetSession = vi.hoisted(() =>
  vi.fn(() => Promise.resolve({ data: { session: null } }))
);

const mockFrom = vi.hoisted(() => vi.fn());
const mockStorageFrom = vi.hoisted(() => vi.fn());
// BUG-207C: apply_xp_events (021). Each test sets what it does with them.
const mockRpc = vi.hoisted(() => vi.fn());

vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: {
    auth: { getSession: mockGetSession },
    from: mockFrom,
    rpc: mockRpc,
    storage: { from: mockStorageFrom },
  },
}));

// PRO-014H: production reads Pro from the server. The legacy (profile-field)
// path stays for a rollback, so its tests force it here.
const proSource = vi.hoisted(() => ({ legacy: false }));
vi.mock('../../pwa/js/platform/proEntitlement.js', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, isServerProEntitlementEnabled: () => !proSource.legacy && actual.isServerProEntitlementEnabled() };
});

// ─── 被測模組（mock 完成後才 import）─────────────────────────────────────────

import {
  storage,
  db,
  OwnerSessionChangedError,
  migrateV1toV2,
  migrateDefaultFlags,
} from '../../pwa/js/storage.js';
import {
  clearSessionDeletion,
  loadSessionDeletionLog,
  recordSessionDeletion,
  recordSessionDeletionLocalSettled,
} from '../../pwa/js/platform/sessionDeletionLog.js';

// ─── 常數 ─────────────────────────────────────────────────────────────────────

const PREFIX = 'yoyo_';
const FAKE_SESSION = { user: { id: 'user-abc' } };

// ─── 輔助函式 ─────────────────────────────────────────────────────────────────

/**
 * 建立可鏈式呼叫的 Supabase query mock。
 * `.then()` 使整個 chain 成為 thenable，支援 `await chain.delete().eq()` 的用法。
 */
function makeChain(data = null) {
  const chain = {
    select: vi.fn().mockReturnThis(),
    upsert: vi.fn(() => Promise.resolve({ data, error: null })),
    insert: vi.fn(() => Promise.resolve({ data, error: null })),
    delete: vi.fn().mockReturnThis(),
    eq:     vi.fn().mockReturnThis(),
    in:     vi.fn().mockReturnThis(),
    order:  vi.fn(() => Promise.resolve({ data, error: null })),
    single: vi.fn(() => Promise.resolve({ data, error: null })),
    then:   (resolve, reject) =>
      Promise.resolve({ data, error: null }).then(resolve, reject),
  };
  return chain;
}

/** 排出所有 pending 的 microtask / Promise（用於 fire-and-forget 的 async 呼叫）。 */
const flushPromises = () => new Promise(r => setTimeout(r, 0));

/** 直接讀 localStorage（with PREFIX），用於測試驗證。 */
function lsGet(key) {
  try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; }
}

/** 直接寫 localStorage（with PREFIX），用於測試準備。 */
function lsSet(key, val) {
  localStorage.setItem(PREFIX + key, JSON.stringify(val));
}

// ─── Setup ────────────────────────────────────────────────────────────────────

beforeEach(() => {
  localStorage.clear();
  // The page has read nothing of anyone's yet (BUG-209, BUG-210: a save
  // compares with what it last read or saved).
  storage.getTasks();
  storage.getSessions({ forPage: true });
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: null } });
  mockFrom.mockImplementation(() => makeChain());
  // Never PGRST202 here: the page would stop sending events for the rest of
  // this file (tests/integration/bug207c-xp-events.test.js covers it).
  mockRpc.mockImplementation((fn, { events }) => Promise.resolve({
    data: [{ total_xp: 0, applied: events.length, duplicates: 0, rejected: 0 }], error: null,
  }));
  mockStorageFrom.mockImplementation(() => ({
    upload: vi.fn(() => Promise.resolve({ data: {}, error: null })),
    createSignedUrl: vi.fn(() => Promise.resolve({ data: { signedUrl: 'signed-avatar-url' }, error: null })),
  }));
});

// ═══════════════════════════════════════════════════════════════════════════════
// localStorage 層（storage object）
// ═══════════════════════════════════════════════════════════════════════════════

describe('storage.getUser()', () => {
  it('returns null when nothing stored', () => {
    expect(storage.getUser()).toBeNull();
  });

  it('returns stored user', () => {
    const user = { id: 'u1', name: 'Alice', totalXP: 50 };
    lsSet('user', user);
    expect(storage.getUser()).toEqual(user);
  });
});

describe('storage.saveUser()', () => {
  it('writes user to localStorage with prefix', () => {
    const user = { id: 'u1', name: 'Alice', totalXP: 0 };
    storage.saveUser(user);
    expect(lsGet('user')).toEqual(user);
  });

  it('saved user is retrievable via getUser()', () => {
    const user = { id: 'u1', name: 'Bob', totalXP: 120 };
    storage.saveUser(user);
    expect(storage.getUser()).toEqual(user);
  });

  it('calls Supabase profiles.upsert when authenticated', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    storage.saveUser({ id: 'user-abc', name: 'Alice', totalXP: 0, streakDays: 0 });
    await flushPromises();

    expect(mockFrom).toHaveBeenCalledWith('profiles');
    expect(chain.upsert).toHaveBeenCalled();
  });

  it('skips Supabase when not authenticated', async () => {
    storage.saveUser({ name: 'Alice' });
    await flushPromises();
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

describe('storage.getTasks()', () => {
  it('returns empty array when nothing stored', () => {
    expect(storage.getTasks()).toEqual([]);
  });

  it('returns stored tasks', () => {
    const tasks = [{ id: 't1', name: '讀書' }];
    lsSet('tasks', tasks);
    expect(storage.getTasks()).toEqual(tasks);
  });
});

// 建立最小合法 task 物件（供 saveTasks 測試用）
function makeTask(overrides = {}) {
  return {
    id: 't1', name: '讀書', value: 'A', category: 'focus',
    impactType: 'task', taskNature: 'growth', difficulty: 0.7,
    resistance: 1.2, emoji: '📚', dailyXpCap: 200, cooldownMinutes: 0,
    minEffectiveMinutes: 25, isDefault: false, valueConfidence: 100,
    reason: null, successCriteria: null,
    ...overrides,
  };
}

describe('storage.saveTasks()', () => {
  beforeEach(() => lsSet('user', { id: 'user-abc' }));

  it('writes tasks to localStorage', () => {
    const tasks = [makeTask()];
    storage.saveTasks(tasks);
    expect(lsGet('tasks')).toEqual(tasks);
  });

  it('calls Supabase tasks.upsert when authenticated', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    storage.saveTasks([makeTask()]);
    await flushPromises();

    expect(mockFrom).toHaveBeenCalledWith('tasks');
    expect(chain.upsert).toHaveBeenCalled();
  });

  it('calls db.deleteTasks for removed tasks', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    // 先存兩筆
    lsSet('tasks', [{ id: 't1', name: 'A' }, { id: 't2', name: 'B' }]);

    // 只留 t2（t1 被移除）
    storage.saveTasks([makeTask({ id: 't2', name: 'B' })]);
    await flushPromises();

    expect(chain.delete).toHaveBeenCalled();
    expect(chain.in).toHaveBeenCalledWith('id', ['t1']);
  });

  it('does not call deleteTasks when nothing was removed', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    lsSet('tasks', [{ id: 't1' }]);
    storage.saveTasks([makeTask({ id: 't1' })]);
    await flushPromises();

    // chain.in 不應被以 deleteTasks 路徑呼叫
    expect(chain.in).not.toHaveBeenCalledWith('id', expect.any(Array));
  });

  it('clears the pending-task sidecar once the upsert is confirmed', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    mockFrom.mockImplementation(() => makeChain());

    storage.saveTasks([makeTask()]);
    // 寫入當下即標記為未同步，避免中途關閉 App 造成遺失
    expect(lsGet('taskSyncPending:user-abc')).not.toBeNull();

    await flushPromises();
    expect(lsGet('taskSyncPending:user-abc')).toBeNull();
  });

  it('keeps the pending-task sidecar when the upsert is rejected', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    chain.upsert = vi.fn(() => Promise.resolve({ data: null, error: { message: 'offline' } }));
    mockFrom.mockImplementation(() => chain);

    storage.saveTasks([makeTask({ id: 't-new', name: '新任務' })]);
    await flushPromises();

    const pending = lsGet('taskSyncPending:user-abc');
    expect(pending.ownerId).toBe('user-abc');
    expect(pending.value.map(t => t.id)).toEqual(['t-new']);
  });

  it('keeps the tombstone when the delete is rejected', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    // delete 走 chain 的 thenable 解析路徑；upsert 有自己的 mock，不受影響
    chain.then = (resolve, reject) =>
      Promise.resolve({ data: null, error: { message: 'delete blocked' } }).then(resolve, reject);
    mockFrom.mockImplementation(() => chain);

    lsSet('tasks', [makeTask({ id: 't1' }), makeTask({ id: 't2', name: 'B' })]);
    storage.saveTasks([makeTask({ id: 't2', name: 'B' })]);
    await flushPromises();

    // upsert 成功但 delete 失敗 → pending 不可清除，否則 t1 下次拉取會復活
    expect(lsGet('taskSyncPending:user-abc').deletedIds).toEqual(['t1']);
  });

  it('records every removed task as a tombstone when the list is emptied', async () => {
    lsSet('tasks', [makeTask({ id: 't1' }), makeTask({ id: 't2', name: 'B' })]);
    storage.saveTasks([]);
    await flushPromises();

    const pending = lsGet('taskSyncPending:user-abc');
    expect(pending.value).toEqual([]);
    expect(pending.deletedIds).toEqual(['t1', 't2']);
  });

  it('accumulates tombstones and drops one that comes back locally', async () => {
    lsSet('tasks', [makeTask({ id: 't1' }), makeTask({ id: 't2', name: 'B' })]);

    storage.saveTasks([makeTask({ id: 't2', name: 'B' })]);   // 刪掉 t1
    await flushPromises();
    expect(lsGet('taskSyncPending:user-abc').deletedIds).toEqual(['t1']);

    storage.saveTasks([]);                                    // 再刪掉 t2
    await flushPromises();
    expect(lsGet('taskSyncPending:user-abc').deletedIds).toEqual(['t1', 't2']);

    storage.saveTasks([makeTask({ id: 't1' })]);              // t1 又出現
    await flushPromises();
    expect(lsGet('taskSyncPending:user-abc').deletedIds).toEqual(['t2']);
  });
});

// BUG-206: a list this device has not pulled for a while is not the server's.
// Sending all of it brought back what another device deleted and put back
// that device's edits of tasks this one never touched.
describe('storage.saveTasks() sends only what it adds, changes or removes (BUG-206)', () => {
  const T1 = makeTask({ id: 't1', name: '讀書' });
  const T2 = makeTask({ id: 't2', name: '寫作' });
  const T3 = makeTask({ id: 't3', name: '運動' });
  let chain;
  /** The rows each upsert sent, by id → name. */
  const upserted = () => chain.upsert.mock.calls.map(([rows]) => Object.fromEntries(rows.map(r => [r.id, r.name])));
  const waiting = () => lsGet('taskSyncPending:user-abc');
  const failUpserts = () => {
    chain.upsert = vi.fn(() => Promise.resolve({ data: null, error: { message: 'offline' } }));
  };
  const failDeletes = () => {
    chain.then = (resolve, reject) =>
      Promise.resolve({ data: null, error: { message: 'delete blocked' } }).then(resolve, reject);
  };

  beforeEach(() => {
    lsSet('user', { id: 'user-abc' });
    lsSet('tasks', [T1, T2, T3]);         // as the last pull left them
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    chain = makeChain();
    mockFrom.mockImplementation(() => chain);
  });

  it('sends the task changed and the one added, not the ones left as they were', async () => {
    const T4 = makeTask({ id: 't4', name: '冥想' });
    storage.saveTasks([T1, { ...T2, name: '寫作 30 分鐘' }, T3, T4]);
    expect(waiting().value.map(t => t.id)).toEqual(['t2', 't4']);
    await flushPromises();

    expect(upserted()).toEqual([{ t2: '寫作 30 分鐘', t4: '冥想' }]);
    expect(chain.delete).not.toHaveBeenCalled();
    expect(waiting()).toBeNull();
    expect(lsGet('tasks').map(t => t.id)).toEqual(['t1', 't2', 't3', 't4']);
  });

  it('a delete sends the delete only', async () => {
    storage.saveTasks([T1, T3]);
    await flushPromises();

    expect(chain.upsert).not.toHaveBeenCalled();
    expect(chain.in).toHaveBeenCalledWith('id', ['t2']);
    expect(waiting()).toBeNull();
  });

  it('nothing added, changed or removed (a drag reorders): nothing sent, nothing waiting', async () => {
    storage.saveTasks([T3, T1, T2]);
    expect(waiting()).toBeNull();          // not even until the (empty) upload is confirmed
    await flushPromises();

    expect(mockFrom).not.toHaveBeenCalled();
    expect(waiting()).toBeNull();
    expect(lsGet('tasks').map(t => t.id)).toEqual(['t3', 't1', 't2']);   // the order is this device's
  });

  it('a change only to what the cloud has no column for (an uploaded icon), or to a default written the same: not sent', async () => {
    storage.saveTasks([
      { ...T1, iconImg: 'data:image/png;base64,AAAA' },
      { ...T2, cooldownMinutes: undefined, valueConfidence: undefined },   // written as 0 and 100, as before
      T3,
    ]);
    await flushPromises();

    expect(mockFrom).not.toHaveBeenCalled();
    expect(waiting()).toBeNull();
  });

  it('a change still waiting is sent again with the next save, in its latest version, until confirmed', async () => {
    failUpserts();
    storage.saveTasks([{ ...T1, name: '讀書 A' }, T2, T3]);
    await flushPromises();
    storage.saveTasks([{ ...T1, name: '讀書 B' }, { ...T2, name: '寫作 B' }, T3]);
    await flushPromises();
    expect(upserted()).toEqual([{ t1: '讀書 A' }, { t1: '讀書 B', t2: '寫作 B' }]);
    expect(waiting().value.map(t => [t.id, t.name])).toEqual([['t1', '讀書 B'], ['t2', '寫作 B']]);

    // Online again: a save that changes nothing still sends what waits.
    chain.upsert = vi.fn(() => Promise.resolve({ data: null, error: null }));
    storage.saveTasks([{ ...T1, name: '讀書 B' }, { ...T2, name: '寫作 B' }, T3]);
    await flushPromises();
    expect(chain.upsert.mock.calls.map(([rows]) => rows.map(r => r.id))).toEqual([['t1', 't2']]);
    expect(waiting()).toBeNull();
  });

  it('a task changed, then deleted before the change was confirmed: only its delete is sent', async () => {
    failUpserts();
    storage.saveTasks([{ ...T1, name: '讀書 A' }, T2, T3]);
    await flushPromises();
    chain.upsert = vi.fn(() => Promise.resolve({ data: null, error: null }));
    storage.saveTasks([T2, T3]);
    expect(waiting()).toMatchObject({ value: [], deletedIds: ['t1'] });
    await flushPromises();

    expect(chain.upsert).not.toHaveBeenCalled();
    expect(chain.in).toHaveBeenCalledWith('id', ['t1']);
    expect(waiting()).toBeNull();
  });

  it('a task deleted (the delete not confirmed) and then present again is sent, and is no longer deleted', async () => {
    failDeletes();
    storage.saveTasks([T2, T3]);
    await flushPromises();
    expect(waiting()).toMatchObject({ value: [], deletedIds: ['t1'] });

    storage.saveTasks([T1, T2, T3]);
    expect(waiting()).toMatchObject({ deletedIds: [] });
    expect(waiting().value.map(t => t.id)).toEqual(['t1']);
    await flushPromises();
    expect(upserted()).toEqual([{ t1: '讀書' }]);
  });

  it('a whole list waiting since before this version: sent with each save (current versions) until confirmed, then only what changes', async () => {
    lsSet('taskSyncPending:user-abc', { ownerId: 'user-abc', value: [T1, T2, T3], deletedIds: [] });
    storage.saveTasks([T1, { ...T2, name: '寫作 B' }, T3]);
    await flushPromises();
    expect(upserted()).toEqual([{ t1: '讀書', t2: '寫作 B', t3: '運動' }]);
    expect(waiting()).toBeNull();

    storage.saveTasks([T1, { ...T2, name: '寫作 B' }, { ...T3, name: '運動 B' }]);
    await flushPromises();
    expect(upserted()[1]).toEqual({ t3: '運動 B' });
  });

  it('what waits for another account is not carried into this one', async () => {
    lsSet('taskSyncPending:user-abc', { ownerId: 'someone-else', value: [T1, T2, T3], deletedIds: ['t9'] });
    storage.saveTasks([T1, { ...T2, name: '寫作 B' }, T3]);
    expect(waiting()).toMatchObject({ ownerId: 'user-abc', deletedIds: [] });
    expect(waiting().value.map(t => t.id)).toEqual(['t2']);
    await flushPromises();
    expect(upserted()).toEqual([{ t2: '寫作 B' }]);
  });

  describe('the snapshot cannot be stored (storage full)', () => {
    const names = list => list.map(t => [t.id, t.name]);
    let quota;
    let setItemSpy;
    /** The row the server holds for a task. */
    const toDbTask = t => ({
      id: t.id, user_id: 'user-abc', name: t.name, category: t.category, impact_type: t.impactType,
      task_nature: t.taskNature, value: t.value, difficulty: t.difficulty, resistance: t.resistance,
      emoji: t.emoji, daily_xp_cap: t.dailyXpCap, cooldown_minutes: t.cooldownMinutes,
      min_effective_minutes: t.minEffectiveMinutes, is_default: t.isDefault,
      value_confidence: t.valueConfidence, reason: null, success_criteria: null,
    });
    beforeEach(() => {
      const setItem = Storage.prototype.setItem;
      quota = { full: true, cache: false };
      setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
        if ((quota.full && String(key).startsWith('yoyo_taskSyncPending'))
          || (quota.cache && key === 'yoyo_tasks')) {
          throw new globalThis.DOMException('full', 'QuotaExceededError');
        }
        return setItem.call(this, key, value);
      });
    });
    // What this page keeps in memory outlives the test: a save once there is
    // room stores it in a snapshot (localStorage is cleared before each test).
    afterEach(async () => {
      setItemSpy.mockRestore();
      chain.upsert = vi.fn(() => Promise.resolve({ data: null, error: null }));
      mockFrom.mockImplementation(() => chain);
      storage.saveTasks(lsGet('tasks') ?? []);
      await flushPromises();
    });

    /** T1 changed, its snapshot not stored, its upload failed: only the cache has it. */
    async function lostUpload() {
      failUpserts();
      // A task without an id (none is made so) has no row to write.
      storage.saveTasks([{ ...T1, name: '讀書 B' }, T2, T3, { name: '沒有 id' }]);
      await flushPromises();
      expect(upserted()).toEqual([{ t1: '讀書 B' }]);
      expect(waiting()).toBeNull();
      expect(lsGet('tasks').map(t => t.name)).toEqual(['讀書 B', '寫作', '運動', '沒有 id']);
      chain.upsert = vi.fn(() => Promise.resolve({ data: null, error: null }));
    }

    it('the change is sent again by a save that changes nothing (a drag), until confirmed', async () => {
      await lostUpload();
      expect(storage.getPendingSyncSummary('user-abc').tasks).toBe(true);
      storage.saveTasks([T2, { ...T1, name: '讀書 B' }, T3]);
      await flushPromises();
      expect(upserted()).toEqual([{ t1: '讀書 B' }]);
      expect(chain.delete).not.toHaveBeenCalled();                // t1 is still here (by id)
      expect(storage.getPendingSyncSummary('user-abc').tasks).toBe(false);

      storage.saveTasks([{ ...T1, name: '讀書 B' }, T2, T3]);    // confirmed: nothing left
      await flushPromises();
      expect(chain.upsert).toHaveBeenCalledTimes(1);
    });

    it('once there is room, the next save stores it in the snapshot with its own change', async () => {
      await lostUpload();
      quota.full = false;
      failUpserts();
      storage.saveTasks([{ ...T1, name: '讀書 B' }, { ...T2, name: '寫作 B' }, T3]);
      expect(waiting().value.map(t => [t.id, t.name])).toEqual([['t1', '讀書 B'], ['t2', '寫作 B']]);
      await flushPromises();

      chain.upsert = vi.fn(() => Promise.resolve({ data: null, error: null }));
      storage.saveTasks([{ ...T1, name: '讀書 B' }, { ...T2, name: '寫作 B' }, T3]);
      await flushPromises();
      expect(upserted()).toEqual([{ t1: '讀書 B', t2: '寫作 B' }]);
      expect(waiting()).toBeNull();
    });

    it('an older version confirmed after a newer one failed: the newer one is still sent', async () => {
      await lostUpload();
      let confirmOlder;
      chain.upsert = vi.fn()
        .mockImplementationOnce(() => new Promise(resolve => {
          confirmOlder = () => resolve({ data: null, error: null });
        }))
        .mockImplementationOnce(() => Promise.resolve({ data: null, error: { message: 'offline' } }));
      storage.saveTasks([T2, { ...T1, name: '讀書 B' }, T3]);       // a drag: sends 讀書 B, not yet answered
      storage.saveTasks([T2, { ...T1, name: '讀書 C' }, T3]);       // sends 讀書 C: refused
      await flushPromises();
      confirmOlder();
      await flushPromises();
      expect(upserted()).toEqual([{ t1: '讀書 B' }, { t1: '讀書 C' }]);

      chain.upsert = vi.fn(() => Promise.resolve({ data: null, error: null }));
      storage.saveTasks([{ ...T1, name: '讀書 C' }, T2, T3]);
      await flushPromises();
      expect(upserted()).toEqual([{ t1: '讀書 C' }]);
    });

    it('changed meanwhile by another tab: the other tab\'s version is the one sent again', async () => {
      await lostUpload();
      lsSet('tasks', [{ ...T1, name: '讀書 C' }, T2, T3]);      // the other tab's later edit
      storage.saveTasks([T2, { ...T1, name: '讀書 B' }, T3]);    // a drag here
      expect(lsGet('tasks').find(t => t.id === 't1').name).toBe('讀書 C');
      await flushPromises();
      expect(upserted()).toEqual([{ t1: '讀書 C' }]);
    });

    it('the cache could not be written either: the change is sent again by the next save, and stored once there is room', async () => {
      quota.full = false;
      quota.cache = true;
      failUpserts();
      storage.saveTasks([{ ...T1, name: '讀書 B' }, T2, T3]);
      expect(lsGet('tasks')[0].name).toBe('讀書');
      await flushPromises();

      quota.cache = false;
      chain.upsert = vi.fn(() => Promise.resolve({ data: null, error: null }));
      storage.saveTasks([T2, { ...T1, name: '讀書 B' }, T3]);    // a drag
      expect(names(lsGet('tasks'))).toEqual([['t2', '寫作'], ['t1', '讀書 B'], ['t3', '運動']]);
      await flushPromises();
      expect(upserted()).toEqual([{ t1: '讀書 B' }]);
      expect(waiting()).toBeNull();
    });

    it('deleted before it was sent: only its delete goes', async () => {
      await lostUpload();
      storage.saveTasks([T2, T3]);
      await flushPromises();
      expect(chain.upsert).not.toHaveBeenCalled();
      expect(chain.in).toHaveBeenCalledWith('id', ['t1']);
    });

    it('added when neither the cache nor the snapshot could be stored, then deleted: its delete goes, and the next pull does not bring it back', async () => {
      quota.cache = true;
      failUpserts();
      const N = makeTask({ id: 'tn', name: '新任務' });
      storage.saveTasks([T1, T2, T3, N]);
      await flushPromises();
      expect(upserted()).toEqual([{ tn: '新任務' }]);
      expect(lsGet('tasks').map(t => t.id)).toEqual(['t1', 't2', 't3']);

      chain.upsert = vi.fn(() => Promise.resolve({ data: null, error: null }));
      storage.saveTasks([T1, T2, T3]);
      await flushPromises();
      expect(chain.upsert).not.toHaveBeenCalled();
      expect(chain.in).toHaveBeenCalledWith('id', ['tn']);

      quota.cache = false;
      const tasksChain = makeChain([toDbTask(T1), toDbTask(T2), toDbTask(T3)]);
      mockFrom.mockImplementation(table => (table === 'tasks' ? tasksChain : makeChain(null)));
      await db.loadFromRemote('user-abc');
      expect(tasksChain.upsert).not.toHaveBeenCalled();
    });

    it('the next pull sends it first, so the pull does not overwrite it', async () => {
      await lostUpload();
      // What the server holds once the push landed.
      const tasksChain = makeChain([{ ...toDbTask(T1), name: '讀書 B' }, toDbTask(T2), toDbTask(T3)]);
      mockFrom.mockImplementation(table => (table === 'tasks' ? tasksChain : makeChain(null)));
      await db.loadFromRemote('user-abc');

      expect(tasksChain.upsert).toHaveBeenCalledTimes(1);
      expect(tasksChain.upsert.mock.calls[0][0].map(r => [r.id, r.name])).toEqual([['t1', '讀書 B']]);
      // Confirmed: a later save that changes nothing sends nothing.
      mockFrom.mockClear();
      mockFrom.mockImplementation(() => chain);
      storage.saveTasks(lsGet('tasks'));
      await flushPromises();
      expect(mockFrom).not.toHaveBeenCalledWith('tasks');
    });
  });

  // BUG-209: the page saves from the list it last read or saved; the cache can
  // be newer (a pull the app has not read yet, another tab).
  describe('a list older than the cache (BUG-209)', () => {
    const T4 = makeTask({ id: 't4', name: '冥想' });
    const names = list => list.map(t => [t.id, t.name]);
    /** Another device deleted t1, renamed t3 and added t4; a pull (or another tab) wrote that. */
    const pulled = () => lsSet('tasks', [T2, { ...T3, name: '運動 B' }, T4]);

    beforeEach(() => {
      storage.getTasks();                   // the page holds [T1, T2, T3]
      pulled();
    });

    it('a save sends only what this page changed; the cache keeps what came in, without what was deleted elsewhere', async () => {
      storage.saveTasks([T1, { ...T2, name: '寫作 B' }, T3]);
      expect(names(lsGet('tasks'))).toEqual([['t2', '寫作 B'], ['t3', '運動 B'], ['t4', '冥想']]);
      expect(waiting()).toMatchObject({ deletedIds: [] });
      expect(names(waiting().value)).toEqual([['t2', '寫作 B']]);
      await flushPromises();
      expect(upserted()).toEqual([{ t2: '寫作 B' }]);
      expect(chain.delete).not.toHaveBeenCalled();
    });

    it('the next save from the same page (not read again) sends only its own next change', async () => {
      storage.saveTasks([T1, { ...T2, name: '寫作 B' }, T3]);
      await flushPromises();
      const T5 = makeTask({ id: 't5', name: '散步' });
      storage.saveTasks([T1, { ...T2, name: '寫作 B' }, T3, T5]);
      await flushPromises();
      expect(upserted()[1]).toEqual({ t5: '散步' });
      expect(names(lsGet('tasks'))).toEqual([['t2', '寫作 B'], ['t3', '運動 B'], ['t5', '散步'], ['t4', '冥想']]);
      expect(chain.delete).not.toHaveBeenCalled();
    });

    it('a task this page deletes is deleted; one added elsewhere is not', async () => {
      storage.saveTasks([T1, T3]);
      expect(names(lsGet('tasks'))).toEqual([['t3', '運動 B'], ['t4', '冥想']]);
      expect(waiting()).toMatchObject({ value: [], deletedIds: ['t2'] });
      await flushPromises();
      expect(chain.in).toHaveBeenCalledWith('id', ['t2']);
      expect(chain.upsert).not.toHaveBeenCalled();
    });

    it('a task changed here that was deleted elsewhere is sent (the later save wins) and kept', async () => {
      storage.saveTasks([{ ...T1, name: '讀書 B' }, T2, T3]);
      expect(names(lsGet('tasks'))).toEqual([['t1', '讀書 B'], ['t2', '寫作'], ['t3', '運動 B'], ['t4', '冥想']]);
      await flushPromises();
      expect(upserted()).toEqual([{ t1: '讀書 B' }]);
    });

    it('a drag here keeps its order and what came in; nothing is sent', async () => {
      storage.saveTasks([T3, T2, T1]);
      expect(names(lsGet('tasks'))).toEqual([['t3', '運動 B'], ['t2', '寫作'], ['t4', '冥想']]);
      expect(waiting()).toBeNull();
      await flushPromises();
      expect(mockFrom).not.toHaveBeenCalledWith('tasks');
    });

    it('a change only this device keeps (an uploaded icon) is stored, and not sent', async () => {
      storage.saveTasks([T1, { ...T2, iconImg: 'data:image/png;base64,AAAA' }, T3]);
      const cached = lsGet('tasks');
      expect(cached.find(t => t.id === 't2').iconImg).toBe('data:image/png;base64,AAAA');
      expect(names(cached)).toEqual([['t2', '寫作'], ['t3', '運動 B'], ['t4', '冥想']]);
      await flushPromises();
      expect(mockFrom).not.toHaveBeenCalledWith('tasks');
    });

    it('what another tab still has waiting is carried in its latest version', async () => {
      // That tab added t4 and renamed it since (the cache holds '冥想').
      lsSet('taskSyncPending:user-abc', { ownerId: 'user-abc', value: [{ ...T4, name: '冥想（舊）' }], deletedIds: ['t1'] });
      storage.saveTasks([T1, { ...T2, name: '寫作 B' }, T3]);
      expect(names(waiting().value)).toEqual([['t2', '寫作 B'], ['t4', '冥想']]);
      expect(waiting().deletedIds).toEqual(['t1']);
      await flushPromises();
      expect(upserted()).toEqual([{ t2: '寫作 B', t4: '冥想' }]);
      expect(chain.in).toHaveBeenCalledWith('id', ['t1']);
    });

    it('a task saved as it was, in an object rebuilt with other fields (the settings form): the newer version stays', async () => {
      const { name, value, ...rest } = T3;
      storage.saveTasks([T1, T2, { requiresReasonIfS: false, value, ...rest, name, hasDeliverable: false }]);
      expect(names(lsGet('tasks'))).toEqual([['t2', '寫作'], ['t3', '運動 B'], ['t4', '冥想']]);
      expect(waiting()).toBeNull();
      await flushPromises();
      expect(mockFrom).not.toHaveBeenCalledWith('tasks');
    });

    it('once the page reads the cache again, a save compares with that', async () => {
      const read = storage.getTasks();
      storage.saveTasks(read.map(t => (t.id === 't4' ? { ...t, name: '冥想 B' } : t)));
      await flushPromises();
      expect(upserted()).toEqual([{ t4: '冥想 B' }]);
      expect(chain.delete).not.toHaveBeenCalled();
    });

    it('what the page read for another account is not compared with', async () => {
      lsSet('user', { id: 'user-xyz' });
      mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'user-xyz' } } } });
      const X1 = makeTask({ id: 'x1', name: '另一個帳號的任務' });
      lsSet('tasks', [X1]);
      storage.saveTasks([X1, makeTask({ id: 'x2', name: '新的' })]);
      expect(names(lsGet('tasks'))).toEqual([['x1', '另一個帳號的任務'], ['x2', '新的']]);
      await flushPromises();
      expect(upserted()).toEqual([{ x2: '新的' }]);
      expect(chain.delete).not.toHaveBeenCalled();
    });
  });

  it('not a list: nothing stored, nothing sent, nothing deleted', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(storage.saveTasks(null)).toBe(true);
    expect(storage.saveTasks({ id: 't1' })).toBe(true);
    await flushPromises();
    warn.mockRestore();

    expect(mockFrom).not.toHaveBeenCalled();
    expect(waiting()).toBeNull();
    expect(lsGet('tasks').map(t => t.id)).toEqual(['t1', 't2', 't3']);
  });

  it('nothing changed and no session (signed out meanwhile): nothing left waiting', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null } });
    storage.saveTasks([T2, T1, T3]);
    await flushPromises();

    expect(waiting()).toBeNull();
    expect(storage.getPendingSyncSummary('user-abc').total).toBe(0);
  });
});

describe('storage.getSessions()', () => {
  it('returns empty array when nothing stored', () => {
    expect(storage.getSessions()).toEqual([]);
  });

  it('returns stored sessions', () => {
    const sessions = [{ id: 's1', taskName: '讀書', finalXP: 20 }];
    lsSet('sessions', sessions);
    expect(storage.getSessions()).toEqual(sessions);
  });

  it('finishes an interrupted local undo exactly once from its recovery journal', () => {
    lsSet('user', { id: 'owner-recovery', totalXP: 140 });
    lsSet('energy', { currentEnergy: 0, maxEnergy: 100, lastResetDate: '' });
    lsSet('sessions', [makeSession({
      id: 'crashed-delete',
      finalXP: 40,
      energyCost: 10,
      _energyDeltaApplied: -3,
    })]);
    recordSessionDeletion(
      'owner-recovery',
      'crashed-delete',
      '2026-07-17T01:00:00.000Z',
      { targetTotalXP: 100, targetEnergyCurrent: 3 },
    );

    const recovered = storage.recoverPendingSessionDeletions(
      'owner-recovery',
      '2026-07-17T02:00:00.000Z',
    );
    expect(recovered.recoveredIds).toEqual(['crashed-delete']);
    expect(lsGet('sessions')).toEqual([]);
    expect(lsGet('user').totalXP).toBe(100);
    expect(lsGet('energy').currentEnergy).toBe(3);
    expect(loadSessionDeletionLog('owner-recovery')['crashed-delete'].localSettledAt)
      .toBe('2026-07-17T02:00:00.000Z');

    lsSet('user', { id: 'owner-recovery', totalXP: 125 });
    storage.recoverPendingSessionDeletions(
      'owner-recovery',
      '2026-07-17T03:00:00.000Z',
    );
    expect(lsGet('user').totalXP).toBe(125);
  });
});

function makeSession(overrides = {}) {
  return {
    id: 's1', taskId: 't1', taskName: '讀書', taskEmoji: '📚',
    date: '2026-04-13', startedAt: '', completedAt: '',
    durationMinutes: 30, result: 'complete',
    baseXP: 20, finalXP: 20, energyCost: 5, energyGain: 0,
    impactType: 'task', taskNature: 'growth',
    value: 'A', resistance: 1.2, isProductiveXP: true,
    ...overrides,
  };
}

describe('storage.saveSessions()', () => {
  beforeEach(() => lsSet('user', { id: 'user-abc' }));

  it('writes sessions to localStorage', () => {
    storage.saveSessions([makeSession()]);
    expect(lsGet('sessions')).toHaveLength(1);
    expect(lsGet('sessions')[0]._syncPending).toBe(true);
    expect(lsGet('sessionSyncPending:user-abc').value).toHaveLength(1);
  });

  it('inserts only NEW sessions (not already-stored ones)', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    lsSet('sessions', [makeSession({ id: 's1' })]);

    // s1 舊有、s2 全新
    storage.saveSessions([
      makeSession({ id: 's1' }),
      makeSession({ id: 's2', taskName: '運動' }),
    ]);
    await flushPromises();

    // insert 只被呼叫一次（s2）
    expect(chain.insert).toHaveBeenCalledTimes(1);
    expect(lsGet('sessions').find(session => session.id === 's2')._syncPending).toBeUndefined();
  });

  it('does not call insertSession when all sessions already exist', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    lsSet('sessions', [makeSession({ id: 's1' })]);
    storage.saveSessions([makeSession({ id: 's1' })]);
    await flushPromises();

    expect(chain.insert).not.toHaveBeenCalled();
  });

  it('marks a new local session as pending when remote insert fails', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    chain.insert = vi.fn(() => Promise.resolve({
      data: null,
      error: new Error('remote insert failed'),
    }));
    mockFrom.mockImplementation(() => chain);
    vi.spyOn(console, 'error').mockImplementation(() => {});

    storage.saveSessions([makeSession({ id: 's-pending' })]);
    await flushPromises();

    expect(lsGet('sessions')[0]._syncPending).toBe(true);
    console.error.mockRestore();
  });
});

describe('a session list older than the cache (BUG-210)', () => {
  // The page keeps in memory the sessions it read; a pull or another tab may
  // have written the cache since. A save compared memory with the cache: what
  // was undone elsewhere looked added here (and was inserted again), and what
  // was added elsewhere was dropped, from the cache and from the pending list.
  const ids = list => (list ?? []).map(session => session.id).sort();
  let chain;
  const inserted = () => chain.insert.mock.calls.map(([row]) => row.id).sort();
  /** The page fills its memory from the cache, as the app does (controller.js). */
  const readIntoPage = () => storage.getSessions({ forPage: true });

  beforeEach(() => {
    lsSet('user', { id: 'user-abc' });
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    chain = makeChain();
    mockFrom.mockImplementation(() => chain);
  });

  it('a session gone from the cache since this page read it (undone, or gone from the server) is not inserted again, nor written back', async () => {
    lsSet('sessions', [makeSession({ id: 's1' })]);
    const memory = readIntoPage();
    lsSet('sessions', []);                                   // a pull: the server no longer has it

    storage.saveSessions([...memory, makeSession({ id: 's2' })], 'user-abc');
    await flushPromises();

    expect(inserted()).toEqual(['s2']);
    expect(ids(lsGet('sessions'))).toEqual(['s2']);
    expect(lsGet('sessionSyncPending:user-abc')).toBeNull();
  });

  it('a session another tab added and has not uploaded yet stays, in the cache and in the pending list', async () => {
    const memory = readIntoPage();                           // nothing yet
    const theirs = { ...makeSession({ id: 'sB' }), _syncPending: true };
    lsSet('sessions', [theirs]);
    lsSet('sessionSyncPending:user-abc', { ownerId: 'user-abc', value: [theirs] });

    storage.saveSessions([...memory, makeSession({ id: 'sA' })], 'user-abc');
    expect(ids(lsGet('sessions'))).toEqual(['sA', 'sB']);
    expect(ids(lsGet('sessionSyncPending:user-abc').value)).toEqual(['sA', 'sB']);
    await flushPromises();

    expect(inserted()).toEqual(['sA']);                      // theirs is sent by its own tab, or the next pull
    expect(ids(lsGet('sessionSyncPending:user-abc').value)).toEqual(['sB']);
    expect(lsGet('sessions').find(session => session.id === 'sB')._syncPending).toBe(true);

    // This page saves again: what it remembers is what it holds, not the cache
    // it wrote, so theirs is still not this page's to remove (#337 review).
    storage.saveSessions([...memory, makeSession({ id: 'sA' }), makeSession({ id: 'sC' })], 'user-abc');
    await flushPromises();
    expect(ids(lsGet('sessions'))).toEqual(['sA', 'sB', 'sC']);
    expect(ids(lsGet('sessionSyncPending:user-abc').value)).toEqual(['sB']);
  });

  it('a session waiting only in the pending list (its tab could not write the cache) stays waiting', async () => {
    const memory = readIntoPage();
    const theirs = { ...makeSession({ id: 'sB' }), _syncPending: true };
    lsSet('sessionSyncPending:user-abc', { ownerId: 'user-abc', value: [theirs] });

    storage.saveSessions([...memory, makeSession({ id: 'sA' })], 'user-abc');
    await flushPromises();

    expect(inserted()).toEqual(['sA']);
    expect(ids(lsGet('sessionSyncPending:user-abc').value)).toEqual(['sB']);
  });

  it('a session this page undid goes, from the cache and the pending list; another tab\'s stays', async () => {
    const mine = { ...makeSession({ id: 's1' }), _syncPending: true };
    lsSet('sessions', [mine, makeSession({ id: 's2' })]);
    lsSet('sessionSyncPending:user-abc', { ownerId: 'user-abc', value: [mine] });
    const memory = readIntoPage();
    lsSet('sessions', [...lsGet('sessions'), makeSession({ id: 's3' })]);   // another tab's

    storage.saveSessions(memory.filter(session => session.id !== 's1'), 'user-abc');
    await flushPromises();

    expect(ids(lsGet('sessions'))).toEqual(['s2', 's3']);
    expect(lsGet('sessionSyncPending:user-abc')).toBeNull();
    expect(chain.insert).not.toHaveBeenCalled();
  });

  it('a session this page had keeps the cache\'s sync state: one confirmed since is not queued again', async () => {
    const pending = { ...makeSession({ id: 's1' }), _syncPending: true };
    lsSet('sessions', [pending]);
    lsSet('sessionSyncPending:user-abc', { ownerId: 'user-abc', value: [pending] });
    const memory = readIntoPage();                           // s1, waiting
    // Its upload went through meanwhile (another tab, or the pull's backfill).
    lsSet('sessions', [makeSession({ id: 's1' })]);
    localStorage.removeItem(`${PREFIX}sessionSyncPending:user-abc`);

    storage.saveSessions([...memory, makeSession({ id: 's2' })], 'user-abc');
    await flushPromises();

    expect(inserted()).toEqual(['s2']);
    expect(lsGet('sessions').find(session => session.id === 's1')._syncPending).toBeUndefined();
    expect(lsGet('sessionSyncPending:user-abc')).toBeNull();
  });

  it('a read for anything but memory (export, the proof sync) does not change what a save compares with', async () => {
    lsSet('sessions', [makeSession({ id: 's1' })]);
    const memory = readIntoPage();
    lsSet('sessions', []);
    expect(storage.getSessions()).toEqual([]);              // e.g. an export, meanwhile

    storage.saveSessions([...memory, makeSession({ id: 's2' })], 'user-abc');
    await flushPromises();

    expect(inserted()).toEqual(['s2']);
    expect(ids(lsGet('sessions'))).toEqual(['s2']);
  });

  it('a page that has read nothing of this account compares with the cache, as before', async () => {
    lsSet('sessions', [makeSession({ id: 's1' }), makeSession({ id: 's2' })]);

    storage.saveSessions([makeSession({ id: 's2' }), makeSession({ id: 's3' })], 'user-abc');
    await flushPromises();

    expect(inserted()).toEqual(['s3']);
    expect(ids(lsGet('sessions'))).toEqual(['s2', 's3']);   // s1 removed here
  });

  it('what this page saved is what the next save compares with', async () => {
    readIntoPage();
    storage.saveSessions([makeSession({ id: 's1' })], 'user-abc');
    await flushPromises();
    lsSet('sessions', []);                                   // undone in another tab

    storage.saveSessions([makeSession({ id: 's1' }), makeSession({ id: 's2' })], 'user-abc');
    await flushPromises();

    expect(inserted()).toEqual(['s1', 's2']);                // s1 once, when it was added
    expect(ids(lsGet('sessions'))).toEqual(['s2']);
  });

  it('when the cache cannot be written, the page keeps comparing with what it had: the session is still new to the next save', async () => {
    const memory = readIntoPage();
    const setItem = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === `${PREFIX}sessions`) throw new globalThis.DOMException('full', 'QuotaExceededError');
      return setItem.call(this, key, value);
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    chain.insert = vi.fn(() => Promise.resolve({ data: null, error: new Error('offline') }));
    storage.saveSessions([...memory, makeSession({ id: 's1' })], 'user-abc');
    await flushPromises();
    spy.mockRestore();
    console.error.mockRestore();
    expect(lsGet('sessions')).toBeNull();

    chain.insert = vi.fn(() => Promise.resolve({ data: null, error: null }));
    storage.saveSessions([...memory, makeSession({ id: 's1' }), makeSession({ id: 's2' })], 'user-abc');
    await flushPromises();

    expect(inserted()).toEqual(['s1', 's2']);
    expect(ids(lsGet('sessions'))).toEqual(['s1', 's2']);
  });

  it('a session added while the cache could not be written, then undone here, leaves the pending list', async () => {
    // Its cache write fails, the pending list's does not, and its upload fails:
    // it waits in the pending list only, and this page never remembered it.
    const memory = readIntoPage();
    const setItem = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === `${PREFIX}sessions`) throw new globalThis.DOMException('full', 'QuotaExceededError');
      return setItem.call(this, key, value);
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    chain.insert = vi.fn(() => Promise.resolve({ data: null, error: new Error('offline') }));
    storage.saveSessions([...memory, makeSession({ id: 's1' })], 'user-abc');
    await flushPromises();
    expect(ids(lsGet('sessionSyncPending:user-abc').value)).toEqual(['s1']);

    // Undone here, as sessionFlow.js does: the deletion log first, then the save.
    recordSessionDeletion('user-abc', 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    storage.saveSessions([...memory], 'user-abc');
    await flushPromises();
    spy.mockRestore();
    console.error.mockRestore();

    expect(lsGet('sessionSyncPending:user-abc')).toBeNull();
  });

  it('a session waiting in the cache that was undone (in the deletion log) is not queued again', async () => {
    // The cache can hold one: written back by a pull before BUG-211, or by a
    // version without the deletion log check.
    const memory = readIntoPage();
    lsSet('sessions', [makeSession({ id: 's9', _syncPending: true })]);
    recordSessionDeletion('user-abc', 's9', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });

    storage.saveSessions([...memory, makeSession({ id: 's2' })], 'user-abc');
    await flushPromises();

    expect(ids(lsGet('sessionSyncPending:user-abc')?.value)).toEqual([]);   // s2 is confirmed; s9 never queued
    expect(inserted()).toEqual(['s2']);
  });

  it('a guest: the same merge, with nothing sent', async () => {
    // A guest has a local id (app.js setup) and no signed-in session.
    lsSet('user', { id: 'guest-local' });
    mockGetSession.mockResolvedValue({ data: { session: null } });
    const memory = readIntoPage();
    lsSet('sessions', [makeSession({ id: 'g1' })]);          // another guest tab

    storage.saveSessions([...memory, makeSession({ id: 'g2' })], 'guest-local');
    await flushPromises();

    expect(ids(lsGet('sessions'))).toEqual(['g1', 'g2']);
    expect(chain.insert).not.toHaveBeenCalled();
  });
});

describe('storage.getEnergy()', () => {
  it('returns default energy when nothing stored', () => {
    expect(storage.getEnergy()).toEqual({
      currentEnergy: 100,
      maxEnergy: 100,
      lastResetDate: '',
    });
  });

  it('returns stored energy', () => {
    const energy = { currentEnergy: 75, maxEnergy: 100, lastResetDate: '2026-04-13' };
    lsSet('energy', energy);
    expect(storage.getEnergy()).toEqual(energy);
  });
});

describe('storage.saveEnergy()', () => {
  beforeEach(() => lsSet('user', { id: 'user-abc' }));

  it('writes energy to localStorage', () => {
    const energy = { currentEnergy: 80, maxEnergy: 100, lastResetDate: '2026-04-13' };
    storage.saveEnergy(energy);
    expect(lsGet('energy')).toEqual(energy);
  });

  it('calls Supabase energy.upsert when authenticated', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    storage.saveEnergy({ currentEnergy: 80, maxEnergy: 100, lastResetDate: '2026-04-13' });
    await flushPromises();

    expect(mockFrom).toHaveBeenCalledWith('energy');
    expect(chain.upsert).toHaveBeenCalled();
  });
});

describe('storage.clearAll()', () => {
  it('removes all prefixed keys from localStorage', () => {
    lsSet('user',     { name: 'Alice' });
    lsSet('tasks',    [{ id: 't1' }]);
    lsSet('sessions', [{ id: 's1' }]);
    lsSet('energy',   { currentEnergy: 80 });
    lsSet('theme',    'dark-purple');
    lsSet('uiSkin',   'modern');

    storage.clearAll();

    ['user', 'tasks', 'sessions', 'energy', 'theme', 'uiSkin'].forEach(k => {
      expect(localStorage.getItem(PREFIX + k)).toBeNull();
    });
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// storage.getUiSkin() / storage.saveUiSkin()
// ═══════════════════════════════════════════════════════════════════════════════

describe('storage.getUiSkin()', () => {
  beforeEach(() => localStorage.clear());

  it("returns 'classic' when nothing stored", () => {
    expect(storage.getUiSkin()).toBe('classic');
  });

  it("returns 'modern' when saved as modern", () => {
    lsSet('uiSkin', 'modern');
    expect(storage.getUiSkin()).toBe('modern');
  });

  it("returns 'classic' when stored value is 'classic'", () => {
    lsSet('uiSkin', 'classic');
    expect(storage.getUiSkin()).toBe('classic');
  });
});

describe('storage.saveUiSkin()', () => {
  beforeEach(() => localStorage.clear());

  it("saves 'modern' to localStorage", () => {
    storage.saveUiSkin('modern');
    expect(lsGet('uiSkin')).toBe('modern');
  });

  it("saves 'classic' to localStorage", () => {
    storage.saveUiSkin('classic');
    expect(lsGet('uiSkin')).toBe('classic');
  });

  it('sanitizes unknown values to classic', () => {
    storage.saveUiSkin('hacker');
    expect(lsGet('uiSkin')).toBe('classic');
  });

  it('sanitizes undefined to classic', () => {
    storage.saveUiSkin(undefined);
    expect(lsGet('uiSkin')).toBe('classic');
  });

  it('saved skin is retrievable via getUiSkin()', () => {
    storage.saveUiSkin('modern');
    expect(storage.getUiSkin()).toBe('modern');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Supabase 同步層（db object）
// ═══════════════════════════════════════════════════════════════════════════════

// ─── db.loadFromRemote() ──────────────────────────────────────────────────────

const PROFILE_DB = {
  user_id: 'user-abc', name: 'Alice', avatar_url: null,
  total_xp: 150, streak_days: 5,
  last_streak_date: '2026-04-12', last_weekly_bonus_date: null,
  morning_state: 'good', mode: 'normal', is_public: false,
  created_at: '2026-01-01',
};

const TASKS_DB = [{
  id: 't1', name: '深度學習', category: 'focus',
  impact_type: 'task', task_nature: 'growth', value: 'A',
  difficulty: 0.7, resistance: 1.2, emoji: '🧠',
  daily_xp_cap: 200, cooldown_minutes: 0, min_effective_minutes: 25,
  is_default: true, reason: null, success_criteria: null,
  value_confidence: 100, created_at: '2026-01-01',
}];

const SESSIONS_DB = [{
  id: 's1', task_id: 't1', task_name: '深度學習', task_emoji: '🧠',
  date: '2026-04-13',
  started_at: '2026-04-13T10:00:00Z', completed_at: '2026-04-13T10:30:00Z',
  duration_minutes: 30, result: 'complete',
  base_xp: 20, final_xp: 22, energy_cost: 8, energy_gain: 0,
  impact_type: 'task', task_nature: 'growth',
  value: 'A', resistance: 1.2, is_productive_xp: true,
}];

const ENERGY_DB = {
  current_energy: 80, max_energy: 100, last_reset_date: '2026-04-13',
};

describe('db.loadFromRemote()', () => {
  beforeEach(() => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    lsSet('user', { id: 'user-abc' });
    mockFrom.mockImplementation((table) => {
      if (table === 'profiles') return makeChain(PROFILE_DB);
      if (table === 'tasks')    return makeChain(TASKS_DB);
      if (table === 'sessions') return makeChain(SESSIONS_DB);
      if (table === 'energy')   return makeChain(ENERGY_DB);
      return makeChain(null);
    });
  });

  it('writes profile fields to localStorage user (snake_case → camelCase)', async () => {
    await db.loadFromRemote('user-abc');
    const user = lsGet('user');
    expect(user.id).toBe('user-abc');
    expect(user.name).toBe('Alice');
    expect(user.totalXP).toBe(150);
    expect(user.streakDays).toBe(5);
    expect(user.morningState).toBe('good');
    expect(user.mode).toBe('normal');
    expect(user.isPublic).toBe(false);
  });

  it('writes tasks to localStorage with camelCase field mapping', async () => {
    await db.loadFromRemote('user-abc');
    const tasks = lsGet('tasks');
    expect(tasks).toHaveLength(1);
    expect(tasks[0].id).toBe('t1');
    expect(tasks[0].impactType).toBe('task');
    expect(tasks[0].taskNature).toBe('growth');
    expect(tasks[0].dailyXpCap).toBe(200);
    expect(tasks[0].minEffectiveMinutes).toBe(25);
    expect(tasks[0].isDefault).toBe(true);
  });

  it('pushes a pending local task before treating remote tasks as canonical', async () => {
    const tasksChain = makeChain(TASKS_DB);
    mockFrom.mockImplementation((table) => {
      if (table === 'profiles') return makeChain(PROFILE_DB);
      if (table === 'tasks')    return tasksChain;
      if (table === 'sessions') return makeChain(SESSIONS_DB);
      if (table === 'energy')   return makeChain(ENERGY_DB);
      return makeChain(null);
    });
    lsSet('taskSyncPending:user-abc', {
      ownerId: 'user-abc',
      value: [{
        id: 't-offline', name: '離線新增', category: 'instant',
        impactType: 'task', taskNature: 'growth', value: 'B',
        difficulty: 0.4, resistance: 1.0,
      }],
    });

    await db.loadFromRemote('user-abc');

    expect(tasksChain.upsert).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 't-offline', user_id: 'user-abc' }),
      ]),
      { onConflict: 'id' },
    );
    expect(lsGet('taskSyncPending:user-abc')).toBeNull();
  });

  it('keeps the local task cache when the pending task push fails', async () => {
    mockFrom.mockImplementation((table) => {
      if (table === 'profiles') return makeChain(PROFILE_DB);
      if (table === 'tasks') {
        const chain = makeChain(TASKS_DB);
        chain.upsert = vi.fn(() => Promise.resolve({ data: null, error: { message: 'network down' } }));
        return chain;
      }
      if (table === 'sessions') return makeChain(SESSIONS_DB);
      if (table === 'energy')   return makeChain(ENERGY_DB);
      return makeChain(null);
    });
    lsSet('tasks', [{ id: 't-offline', name: '離線新增' }]);
    lsSet('taskSyncPending:user-abc', {
      ownerId: 'user-abc',
      value: [{ id: 't-offline', name: '離線新增' }],
    });

    await expect(db.loadFromRemote('user-abc')).rejects.toEqual({ message: 'network down' });

    // 遠端快照沒有這筆任務；推送失敗時必須維持本機資料，不可被覆蓋
    expect(lsGet('tasks').map(t => t.id)).toEqual(['t-offline']);
    expect(lsGet('taskSyncPending:user-abc')).not.toBeNull();
  });

  it('replays a pending task deletion so the remote pull cannot resurrect it', async () => {
    const tasksChain = makeChain(TASKS_DB);
    mockFrom.mockImplementation((table) => {
      if (table === 'profiles') return makeChain(PROFILE_DB);
      if (table === 'tasks')    return tasksChain;
      if (table === 'sessions') return makeChain(SESSIONS_DB);
      if (table === 'energy')   return makeChain(ENERGY_DB);
      return makeChain(null);
    });
    // 離線刪掉 t1：本機清單已無 t1，但遠端還在
    lsSet('tasks', []);
    lsSet('taskSyncPending:user-abc', { ownerId: 'user-abc', value: [], deletedIds: ['t1'] });

    await db.loadFromRemote('user-abc');

    expect(tasksChain.delete).toHaveBeenCalled();
    expect(tasksChain.in).toHaveBeenCalledWith('id', ['t1']);
    expect(lsGet('taskSyncPending:user-abc')).toBeNull();
  });

  it('aborts the pull and keeps the tombstone when the delete is rejected', async () => {
    mockFrom.mockImplementation((table) => {
      if (table === 'profiles') return makeChain(PROFILE_DB);
      if (table === 'tasks') {
        const chain = makeChain(TASKS_DB);
        chain.then = (resolve, reject) =>
          Promise.resolve({ data: null, error: { message: 'delete blocked' } }).then(resolve, reject);
        return chain;
      }
      if (table === 'sessions') return makeChain(SESSIONS_DB);
      if (table === 'energy')   return makeChain(ENERGY_DB);
      return makeChain(null);
    });
    lsSet('tasks', []);
    lsSet('taskSyncPending:user-abc', { ownerId: 'user-abc', value: [], deletedIds: ['t1'] });

    await expect(db.loadFromRemote('user-abc')).rejects.toEqual({ message: 'delete blocked' });

    // 刪除未獲遠端確認 → 不可用遠端快照覆蓋本機，也不可丟掉 tombstone
    expect(lsGet('tasks')).toEqual([]);
    expect(lsGet('taskSyncPending:user-abc').deletedIds).toEqual(['t1']);
  });

  it('writes sessions to localStorage with camelCase field mapping', async () => {
    await db.loadFromRemote('user-abc');
    const sessions = lsGet('sessions');
    expect(sessions).toHaveLength(1);
    expect(sessions[0].id).toBe('s1');
    expect(sessions[0].taskId).toBe('t1');
    expect(sessions[0].taskName).toBe('深度學習');
    expect(sessions[0].durationMinutes).toBe(30);
    expect(sessions[0].finalXP).toBe(22);
    expect(sessions[0].energyCost).toBe(8);
    expect(sessions[0].isProductiveXP).toBe(true);
  });

  it('preserves local-only sessions when remote data is loaded', async () => {
    lsSet('sessions', [
      makeSession({
        id: 's-local',
        _syncPending: true,
        taskName: '本機新紀錄',
        date: '2026-04-14',
        completedAt: '2026-04-14T08:00:00Z',
      }),
    ]);

    await db.loadFromRemote('user-abc');
    const sessions = lsGet('sessions');

    expect(sessions.map(s => s.id)).toEqual(['s-local', 's1']);
    expect(sessions.find(s => s.id === 's-local').taskName).toBe('本機新紀錄');
  });

  it('protects and backfills an unmarked legacy local-only Session during the v1.21 cutover', async () => {
    lsSet('sessions', [
      makeSession({
        id: 'legacy-local-only',
        taskName: '舊版離線紀錄',
        date: '2026-04-14',
        completedAt: '2026-04-14T08:00:00Z',
      }),
    ]);
    const sessionChain = makeChain(SESSIONS_DB);
    sessionChain.insert = vi.fn(() => Promise.resolve({
      data: null,
      error: new Error('still offline'),
    }));
    mockFrom.mockImplementation((table) => {
      if (table === 'profiles') return makeChain(PROFILE_DB);
      if (table === 'tasks') return makeChain(TASKS_DB);
      if (table === 'sessions') return sessionChain;
      if (table === 'energy') return makeChain(ENERGY_DB);
      return makeChain(null);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await db.loadFromRemote('user-abc');
    await flushPromises();

    expect(lsGet('sessions').map(session => session.id)).toEqual([
      'legacy-local-only',
      's1',
    ]);
    expect(lsGet('sessions').find(session => session.id === 'legacy-local-only')._syncPending)
      .toBe(true);
    expect(sessionChain.insert).toHaveBeenCalledTimes(1);
    expect(lsGet('sessionSyncCutover:v1.21:user-abc')).toMatchObject({
      ownerId: 'user-abc',
      completed: true,
    });
    console.warn.mockRestore();
  });

  it('rejects before querying when the requested owner is no longer authenticated', async () => {
    const ownerBSession = { user: { id: 'user-b' } };
    mockGetSession.mockResolvedValue({ data: { session: ownerBSession } });
    lsSet('user', { id: 'user-b', name: 'Bob' });
    lsSet('tasks', [{ id: 'b-task' }]);

    await expect(db.loadFromRemote('user-abc')).rejects.toBeInstanceOf(OwnerSessionChangedError);

    expect(mockFrom).not.toHaveBeenCalled();
    expect(lsGet('user')).toEqual({ id: 'user-b', name: 'Bob' });
    expect(lsGet('tasks')).toEqual([{ id: 'b-task' }]);
  });

  it('does not write a completed response after the authenticated owner changes', async () => {
    const ownerBSession = { user: { id: 'user-b' } };
    mockGetSession
      .mockResolvedValueOnce({ data: { session: FAKE_SESSION } })
      .mockResolvedValue({ data: { session: ownerBSession } });
    lsSet('user', { id: 'user-abc', name: 'Cached A', totalXP: 9 });
    lsSet('tasks', [{ id: 'cached-a-task' }]);

    await expect(db.loadFromRemote('user-abc')).rejects.toBeInstanceOf(OwnerSessionChangedError);

    expect(lsGet('user')).toMatchObject({ name: 'Cached A', totalXP: 9 });
    expect(lsGet('tasks')).toEqual([{ id: 'cached-a-task' }]);
  });

  it('never merges a previous owner pending Session into the next owner snapshot', async () => {
    const ownerBSession = { user: { id: 'user-b' } };
    mockGetSession.mockResolvedValue({ data: { session: ownerBSession } });
    lsSet('user', { id: 'user-abc', name: 'Alice' });
    lsSet('sessions', [makeSession({ id: 'a-pending', _syncPending: true })]);
    lsSet('sessionSyncPending:user-abc', {
      ownerId: 'user-abc',
      value: [makeSession({ id: 'a-pending', _syncPending: true })],
    });
    mockFrom.mockImplementation((table) => {
      if (table === 'profiles') return makeChain({ ...PROFILE_DB, user_id: 'user-b', name: 'Bob' });
      if (table === 'tasks') return makeChain([]);
      if (table === 'sessions') return makeChain(SESSIONS_DB);
      if (table === 'energy') return makeChain(ENERGY_DB);
      return makeChain(null);
    });

    await db.loadFromRemote('user-b');

    expect(lsGet('user')).toMatchObject({ id: 'user-b', name: 'Bob' });
    expect(lsGet('sessions').map(session => session.id)).toEqual(['s1']);
    expect(lsGet('sessionSyncPending:user-abc').value.map(session => session.id))
      .toEqual(['a-pending']);
  });

  it('restores the matching owner pending Session after another account replaced the shared cache', async () => {
    lsSet('user', { id: 'user-b', name: 'Bob' });
    lsSet('sessions', [makeSession({ id: 'b-session' })]);
    lsSet('sessionSyncPending:user-abc', {
      ownerId: 'user-abc',
      value: [makeSession({
        id: 'a-pending',
        taskName: 'Alice offline work',
        _syncPending: true,
      })],
    });
    const sessionChain = makeChain(SESSIONS_DB);
    sessionChain.insert = vi.fn(() => Promise.resolve({
      data: null,
      error: new Error('still offline'),
    }));
    mockFrom.mockImplementation((table) => {
      if (table === 'profiles') return makeChain(PROFILE_DB);
      if (table === 'tasks') return makeChain(TASKS_DB);
      if (table === 'sessions') return sessionChain;
      if (table === 'energy') return makeChain(ENERGY_DB);
      return makeChain(null);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await db.loadFromRemote('user-abc');
    await flushPromises();

    expect(lsGet('user')).toMatchObject({ id: 'user-abc', name: 'Alice' });
    expect(lsGet('sessions').map(session => session.id).sort()).toEqual(['a-pending', 's1']);
    expect(lsGet('sessionSyncPending:user-abc').value.map(session => session.id))
      .toEqual(['a-pending']);
    expect(lsGet('sessions').some(session => session.id === 'b-session')).toBe(false);
    console.warn.mockRestore();
  });

  it('drops a stale non-pending local Session absent from an authoritative remote snapshot', async () => {
    lsSet('sessionSyncCutover:v1.21:user-abc', {
      ownerId: 'user-abc',
      completed: true,
      completedAt: '2026-04-13T00:00:00.000Z',
    });
    lsSet('sessions', [makeSession({
      id: 'stale-on-this-device',
      completedAt: '2026-04-14T08:00:00Z',
    })]);

    await db.loadFromRemote('user-abc');

    expect(lsGet('sessions').map(session => session.id)).toEqual(['s1']);
  });

  it('filters a remotely resurrected session and keeps retry state while offline', async () => {
    recordSessionDeletion('user-abc', 's1', '2026-04-13T11:00:00.000Z');

    await db.loadFromRemote('user-abc');

    expect(lsGet('sessions')).toEqual([]);
    expect(loadSessionDeletionLog('user-abc').s1.retryCount).toBe(1);
  });

  it('marks cloud confirmation until the V2 tombstone save clears the deletion log', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    recordSessionDeletion('user-abc', 's1', '2026-04-13T11:00:00.000Z');

    const { backfilled } = await db.loadFromRemote('user-abc');
    await backfilled;                                        // BUG-255: the deletes settle with it

    expect(lsGet('sessions')).toEqual([]);
    expect(loadSessionDeletionLog('user-abc').s1.remoteConfirmedAt).toBeTruthy();
  });

  it('pushes an offline undo profile and Energy checkpoint before pulling stale remote values', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null } });
    const localUser = { id: 'user-abc', name: 'Alice', totalXP: 100, streakDays: 5 };
    const localEnergy = { currentEnergy: 3, maxEnergy: 100, lastResetDate: '2026-04-13' };
    storage.saveUser(localUser);
    storage.saveEnergy(localEnergy);
    await flushPromises();
    recordSessionDeletion(
      'user-abc',
      's1',
      '2026-04-13T11:00:00.000Z',
      { targetTotalXP: 100, targetEnergyCurrent: 3, xpDelta: -40 },
    );
    // BUG-207C: the undo takes its XP back as an event (sessionFlow.deleteSession).
    storage.recordXpEvent('user-abc', 'undo:s1', -40);
    recordSessionDeletionLocalSettled('user-abc', 's1', '2026-04-13T11:01:00.000Z');
    storage.clearAll();
    expect(lsGet('user')).toBeNull();

    // A second offline owner must not overwrite the first owner's pending
    // snapshots while both survive sign-out on the same device.
    storage.saveUser({ id: 'user-b', name: 'Bob', totalXP: 7 });
    storage.saveEnergy({ currentEnergy: 91, maxEnergy: 100, lastResetDate: '2026-04-13' });
    await flushPromises();
    storage.clearAll();
    expect(lsGet('profileSyncPending:user-abc').value.totalXP).toBe(100);
    expect(lsGet('profileSyncPending:user-b').value.totalXP).toBe(7);
    expect(lsGet('energySyncPending:user-abc').value.currentEnergy).toBe(3);
    expect(lsGet('energySyncPending:user-b').value.currentEnergy).toBe(91);

    let remoteProfile = { ...PROFILE_DB, total_xp: 140 };
    let remoteEnergy = { ...ENERGY_DB, current_energy: 0 };
    const profileUpserts = [];
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    mockRpc.mockImplementation((fn, { expected_owner: owner, events }) => {
      expect(owner).toBe('user-abc');
      remoteProfile = { ...remoteProfile, total_xp: remoteProfile.total_xp + events.reduce((sum, e) => sum + e.delta, 0) };
      return Promise.resolve({
        data: [{ total_xp: remoteProfile.total_xp, applied: events.length, duplicates: 0, rejected: 0 }], error: null,
      });
    });
    mockFrom.mockImplementation((table) => {
      if (table === 'profiles') {
        const chain = makeChain(remoteProfile);
        chain.upsert = vi.fn(payload => {
          profileUpserts.push(payload);
          remoteProfile = { ...remoteProfile, ...payload };
          return Promise.resolve({ data: remoteProfile, error: null });
        });
        return chain;
      }
      if (table === 'energy') {
        const chain = makeChain(remoteEnergy);
        chain.upsert = vi.fn(payload => {
          remoteEnergy = { ...remoteEnergy, ...payload };
          return Promise.resolve({ data: remoteEnergy, error: null });
        });
        return chain;
      }
      if (table === 'tasks') return makeChain(TASKS_DB);
      if (table === 'sessions') return makeChain(SESSIONS_DB);
      return makeChain(null);
    });

    await db.loadFromRemote('user-abc');

    expect(profileUpserts).toHaveLength(1);
    expect(profileUpserts[0]).toMatchObject({ user_id: 'user-abc', streak_days: 5 });
    expect(profileUpserts[0]).not.toHaveProperty('total_xp');
    // The event, not the row, set the server's total: the row left it out.
    expect(mockRpc).toHaveBeenCalledTimes(1);
    expect(mockRpc).toHaveBeenCalledWith('apply_xp_events', {
      expected_owner: 'user-abc', events: [{ key: 'undo:s1', delta: -40 }],
    });
    expect(remoteProfile.total_xp).toBe(100);
    expect(lsGet('xpEventsPending:user-abc')).toBeNull();
    expect(lsGet('user').totalXP).toBe(100);
    expect(lsGet('energy').currentEnergy).toBe(3);
    expect(lsGet('sessions')).toEqual([]);
    expect(lsGet('profileSyncPending:user-abc')).toBeNull();
    expect(lsGet('energySyncPending:user-abc')).toBeNull();
    expect(lsGet('profileSyncPending:user-b').value.totalXP).toBe(7);
    expect(lsGet('energySyncPending:user-b').value.currentEnergy).toBe(91);
  });

  it('keeps owner-scoped pending data when its pre-pull upload fails', async () => {
    mockGetSession.mockResolvedValue({ data: { session: null } });
    storage.saveUser({ id: 'user-abc', name: 'Offline Alice', totalXP: 222 });
    storage.saveEnergy({ currentEnergy: 44, maxEnergy: 100, lastResetDate: '2026-04-13' });
    await flushPromises();

    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const uploadError = new Error('profile upload unavailable');
    mockFrom.mockImplementation((table) => {
      const chain = makeChain(null);
      if (table === 'profiles') {
        chain.upsert = vi.fn(() => Promise.resolve({ data: null, error: uploadError }));
      }
      return chain;
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(db.loadFromRemote('user-abc')).rejects.toBe(uploadError);

    expect(lsGet('profileSyncPending:user-abc').value.totalXP).toBe(222);
    expect(lsGet('energySyncPending:user-abc').value.currentEnergy).toBe(44);
    console.warn.mockRestore();
  });

  it('writes energy to localStorage with camelCase field mapping', async () => {
    await db.loadFromRemote('user-abc');
    const energy = lsGet('energy');
    expect(energy.currentEnergy).toBe(80);
    expect(energy.maxEnergy).toBe(100);
    expect(energy.lastResetDate).toBe('2026-04-13');
  });

  it('handles null data gracefully (no crash when tables are empty)', async () => {
    mockFrom.mockImplementation(() => makeChain(null));
    await expect(db.loadFromRemote('user-abc')).resolves.toEqual({ backfilled: expect.any(Promise) });
  });

  it('rejects a failed Session query before replacing the local canonical snapshot', async () => {
    const remoteError = new Error('sessions unavailable');
    lsSet('sessions', [makeSession({ id: 's-local' })]);
    mockFrom.mockImplementation((table) => {
      const chain = makeChain(null);
      if (table === 'sessions') {
        chain.order = vi.fn(() => Promise.resolve({ data: null, error: remoteError }));
      }
      return chain;
    });

    await expect(db.loadFromRemote('user-abc')).rejects.toBe(remoteError);
    expect(lsGet('sessions').map(session => session.id)).toEqual(['s-local']);
  });

  it('rejects a failed profile query before finalizing an incomplete remote snapshot', async () => {
    const remoteError = new Error('profile unavailable');
    lsSet('user', { id: 'user-abc', name: 'Cached', totalXP: 77 });
    lsSet('sessions', [makeSession({ id: 's-local', _syncPending: true })]);
    mockFrom.mockImplementation((table) => {
      const chain = makeChain(table === 'sessions' ? SESSIONS_DB : null);
      if (table === 'profiles') {
        chain.single = vi.fn(() => Promise.resolve({ data: null, error: remoteError }));
      }
      return chain;
    });

    await expect(db.loadFromRemote('user-abc')).rejects.toBe(remoteError);
    expect(lsGet('user')).toMatchObject({ name: 'Cached', totalXP: 77 });
    expect(lsGet('sessions').map(session => session.id)).toEqual(['s-local']);
  });
});

describe('a session undone or completed while a pull runs (BUG-211)', () => {
  // The pull merges what this device had when it started and writes once the
  // server has answered: what was undone meanwhile came back (and was sent,
  // when it was waiting), and what was added meanwhile was dropped (for good,
  // when its upload had failed).
  const ids = list => (list ?? []).map(session => session.id).sort();
  const undo = 'the deletion log, the save, the confirmed delete (sessionFlow.js)';
  let chain;
  let answer;
  const inserted = () => chain.insert.mock.calls.map(([row]) => row.id);
  const readIntoPage = () => storage.getSessions({ forPage: true });
  const remoteRow = id => ({ ...SESSIONS_DB[0], id, user_id: 'user-abc' });
  /** Starts a pull whose query of sessions answers `rows` once `answer()` is called. */
  async function pullHeld(rows) {
    let open;
    const answered = new Promise(resolve => { open = resolve; });
    chain.order = vi.fn(() => answered.then(() => ({ data: rows, error: null })));
    const pull = db.loadFromRemote('user-abc');
    await vi.waitFor(() => expect(chain.order).toHaveBeenCalled());
    answer = async () => { open(); await pull; await flushPromises(); };
  }
  /** Undoes a session as sessionFlow.js does, its delete confirmed. */
  function undoHere(memory, sessionId) {
    recordSessionDeletion('user-abc', sessionId, '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    storage.saveSessions(memory.filter(session => session.id !== sessionId), 'user-abc');
    clearSessionDeletion('user-abc', sessionId);
  }

  beforeEach(() => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    lsSet('user', { id: 'user-abc' });
    lsSet('sessionSyncCutover:v1.21:user-abc', { ownerId: 'user-abc', completed: true });
    chain = makeChain(SESSIONS_DB);
    mockFrom.mockImplementation(table => {
      if (table === 'profiles') return makeChain(PROFILE_DB);
      if (table === 'tasks') return makeChain(TASKS_DB);
      if (table === 'sessions') return chain;
      if (table === 'energy') return makeChain(ENERGY_DB);
      return makeChain(null);
    });
  });

  it(`undone while it runs (${undo}): it is not written back`, async () => {
    lsSet('sessions', [makeSession({ id: 's1' })]);
    const memory = readIntoPage();
    await pullHeld([remoteRow('s1')]);                       // the server still had it

    undoHere(memory, 's1');
    await answer();

    expect(ids(lsGet('sessions'))).toEqual([]);
    expect(inserted()).toEqual([]);
  });

  it('undone before it was uploaded, while the pull that sends it runs: it is not sent', async () => {
    lsSet('sessions', [makeSession({ id: 's1', _syncPending: true })]);
    lsSet('sessionSyncPending:user-abc', { ownerId: 'user-abc', value: [makeSession({ id: 's1' })] });
    const memory = readIntoPage();
    await pullHeld([]);

    undoHere(memory, 's1');
    await answer();

    expect(inserted()).toEqual([]);
    expect(ids(lsGet('sessions'))).toEqual([]);
    expect(lsGet('sessionSyncPending:user-abc')).toBeNull();
  });

  it('undone in another tab while it runs, its delete not yet confirmed (in the deletion log): not written back', async () => {
    // This device's cache never had it when the pull started; the server did.
    lsSet('sessions', []);
    await pullHeld([remoteRow('s1')]);

    recordSessionDeletion('user-abc', 's1', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    await answer();

    expect(ids(lsGet('sessions'))).toEqual([]);
  });

  it('completed while it runs, its upload failing: it is kept, in the cache and in the pending list, and not sent by this pull', async () => {
    lsSet('sessions', []);
    const memory = readIntoPage();
    await pullHeld([]);

    chain.insert = vi.fn(() => Promise.resolve({ data: null, error: new Error('offline') }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    storage.saveSessions([...memory, makeSession({ id: 's2' })], 'user-abc');
    await flushPromises();
    await answer();
    console.error.mockRestore();

    expect(ids(lsGet('sessions'))).toEqual(['s2']);
    expect(lsGet('sessions')[0]._syncPending).toBe(true);
    expect(ids(lsGet('sessionSyncPending:user-abc')?.value)).toEqual(['s2']);
    expect(inserted()).toEqual(['s2']);                      // its save's upload only
  });

  it('completed while it runs, its upload succeeding: it stays in the cache, with nothing waiting', async () => {
    lsSet('sessions', [makeSession({ id: 's1' })]);
    const memory = readIntoPage();
    await pullHeld([remoteRow('s1')]);

    storage.saveSessions([...memory, makeSession({ id: 's2' })], 'user-abc');
    await flushPromises();
    await answer();

    expect(ids(lsGet('sessions'))).toEqual(['s1', 's2']);
    expect(lsGet('sessions').every(session => session._syncPending === undefined)).toBe(true);
    expect(lsGet('sessionSyncPending:user-abc')).toBeNull();
    expect(inserted()).toEqual(['s2']);
  });

  it('completed while it runs, its upload confirmed only after the pull wrote: nothing is left waiting', async () => {
    lsSet('sessions', []);
    const memory = readIntoPage();
    await pullHeld([]);

    let confirm;
    chain.insert = vi.fn(() => new Promise(resolve => { confirm = () => resolve({ data: null, error: null }); }));
    storage.saveSessions([...memory, makeSession({ id: 's2' })], 'user-abc');
    await answer();
    expect(ids(lsGet('sessionSyncPending:user-abc')?.value)).toEqual(['s2']);   // still on its way
    confirm();
    await flushPromises();

    expect(ids(lsGet('sessions'))).toEqual(['s2']);
    expect(lsGet('sessions')[0]._syncPending).toBeUndefined();
    expect(lsGet('sessionSyncPending:user-abc')).toBeNull();
    expect(inserted()).toEqual(['s2']);
  });

  it('uploaded while it runs (its earlier save\'s insert confirmed): it is not sent again, and is no longer marked waiting', async () => {
    lsSet('sessions', []);
    const memory = readIntoPage();
    let confirm;
    chain.insert = vi.fn(() => new Promise(resolve => { confirm = () => resolve({ data: null, error: null }); }));
    storage.saveSessions([...memory, makeSession({ id: 's1' })], 'user-abc');
    await flushPromises();
    await pullHeld([]);                                      // the server did not have it yet

    confirm();
    await flushPromises();
    chain.insert = vi.fn(() => Promise.resolve({ data: null, error: null }));
    await answer();

    expect(inserted()).toEqual([]);                          // not sent by the pull
    expect(ids(lsGet('sessions'))).toEqual(['s1']);
    expect(lsGet('sessions')[0]._syncPending).toBeUndefined();
    expect(lsGet('sessionSyncPending:user-abc')).toBeNull();
  });

  it('written back while it ran by another tab, though undone (in the deletion log): it is neither kept nor queued', async () => {
    // An older tab can write back a session undone here (BUG-210's known limit).
    lsSet('sessions', []);
    await pullHeld([]);

    recordSessionDeletion('user-abc', 's3', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 100 });
    lsSet('sessions', [makeSession({ id: 's3', _syncPending: true })]);
    lsSet('sessionSyncPending:user-abc', { ownerId: 'user-abc', value: [makeSession({ id: 's3' })] });
    await answer();

    expect(ids(lsGet('sessions'))).toEqual([]);
    expect(lsGet('sessionSyncPending:user-abc')).toBeNull();
    expect(inserted()).toEqual([]);
  });

  it('completed while it runs, its insert reaching the server before the query: it is not listed as waiting', async () => {
    lsSet('sessions', []);
    const memory = readIntoPage();
    let confirm;
    chain.insert = vi.fn(() => new Promise(resolve => { confirm = () => resolve({ data: null, error: null }); }));
    await pullHeld([remoteRow('s2')]);                       // the server has it; its reply has not arrived

    storage.saveSessions([...memory, makeSession({ id: 's2' })], 'user-abc');
    await answer();

    expect(lsGet('sessionSyncPending:user-abc')).toBeNull();
    expect(ids(lsGet('sessions'))).toEqual(['s2']);
    expect(lsGet('sessions')[0]._syncPending).toBeUndefined();
    confirm();
    await flushPromises();
    expect(inserted()).toEqual(['s2']);
  });

  it('another account\'s sessions, stored in the cache while it ran, are not taken for this account\'s', async () => {
    lsSet('sessions', [makeSession({ id: 's1' })]);
    await pullHeld([remoteRow('s1')]);

    lsSet('user', { id: 'user-b' });                         // another tab, another account
    lsSet('sessions', [makeSession({ id: 'b1' })]);
    await answer();

    expect(ids(lsGet('sessions'))).toEqual(['s1']);
  });
});

// ─── db.upsertProfile() ───────────────────────────────────────────────────────

describe('db.upsertProfile()', () => {
  it('refuses to write an obsolete owner profile into the current account', async () => {
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'user-b' } } } });

    await expect(db.upsertProfile({ id: 'user-a', name: 'Alice' }, 'user-a'))
      .resolves.toBe(false);

    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('skips Supabase when not authenticated', async () => {
    await db.upsertProfile({ name: 'Alice', totalXP: 0 });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('calls profiles.upsert with snake_case field mapping', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);
    // BUG-259: morning_state goes up with today's reset stored for this account.
    localStorage.setItem('yoyo_user', JSON.stringify({ id: 'user-abc', name: 'Alice', newDayHour: 0 }));
    localStorage.setItem('yoyo_energy', JSON.stringify({
      currentEnergy: 90, maxEnergy: 100, lastResetDate: new Date().toLocaleDateString('sv'),
    }));

    await db.upsertProfile({
      name: 'Alice', avatar: null, totalXP: 100,
      streakDays: 3, lastStreakDate: '2026-04-12',
      lastWeeklyBonusDate: null, morningState: 'good', newDayHour: 0,
      mode: 'advanced', isPublic: true,
    }, undefined, { totalXP: true });   // BUG-207C: by default the total stays out

    expect(mockFrom).toHaveBeenCalledWith('profiles');
    expect(chain.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id:       'user-abc',
        name:          'Alice',
        total_xp:      100,
        streak_days:   3,
        morning_state: 'good',
        mode:          'advanced',
      })
    );
    // PRO-014E2: the leaderboard opt-in is written on its own, never here.
    expect(chain.upsert.mock.calls[0][0]).not.toHaveProperty('is_public');
  });

  it('does not sync base64 avatar to Supabase (omits data-URL)', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    await db.upsertProfile({
      name: 'Alice',
      avatar: 'data:image/png;base64,abc123',
      totalXP: 0, streakDays: 0,
    });

    expect(chain.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ avatar_url: null })
    );
  });

  it('syncs avatarPath to profiles.avatar_url', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    await db.upsertProfile({
      name: 'Alice',
      avatar: 'data:image/png;base64,abc123',
      avatarPath: 'user-abc/avatar.jpg',
      totalXP: 0, streakDays: 0,
    });

    expect(chain.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ avatar_url: 'user-abc/avatar.jpg' })
    );
  });
});

describe('db.uploadAvatar()', () => {
  it('uploads to avatars bucket and returns storage path with signed url', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const upload = vi.fn(() => Promise.resolve({ data: {}, error: null }));
    const createSignedUrl = vi.fn(() => Promise.resolve({ data: { signedUrl: 'signed-url' }, error: null }));
    mockStorageFrom.mockImplementation(() => ({ upload, createSignedUrl }));

    const result = await db.uploadAvatar({ name: 'me.png' });

    expect(mockStorageFrom).toHaveBeenCalledWith('avatars');
    expect(upload).toHaveBeenCalled();
    expect(createSignedUrl).toHaveBeenCalled();
    expect(result.path).toMatch(/^user-abc\/avatar-/);
    expect(result.url).toBe('signed-url');
  });
});

describe('storage leaderboard cache', () => {
  it('clearAll drops both leaderboard caches (PRO-014E2 and the leaderboard_view one before it)', () => {
    localStorage.setItem('yoyo_leaderboardCache', '{"rows":[]}');
    localStorage.setItem('yoyo_leaderboardCacheV2', '{"rows":[]}');
    storage.clearAll();
    expect(localStorage.getItem('yoyo_leaderboardCache')).toBeNull();
    expect(localStorage.getItem('yoyo_leaderboardCacheV2')).toBeNull();
  });
});

// ─── db.upsertTasks() ────────────────────────────────────────────────────────

describe('db.upsertTasks()', () => {
  it('skips when not authenticated', async () => {
    await db.upsertTasks([makeTask()]);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('skips when tasks array is empty', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    await db.upsertTasks([]);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('calls tasks.upsert with snake_case field mapping', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    await db.upsertTasks([{
      id: 't1', name: '深度學習', category: 'focus',
      impactType: 'task', taskNature: 'growth', value: 'A',
      difficulty: 0.7, resistance: 1.2, emoji: '🧠',
      dailyXpCap: 200, cooldownMinutes: 0, minEffectiveMinutes: 25,
      isDefault: true, reason: null, successCriteria: null, valueConfidence: 100,
    }]);

    expect(mockFrom).toHaveBeenCalledWith('tasks');
    expect(chain.upsert).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({
          id:                    't1',
          user_id:               'user-abc',
          impact_type:           'task',
          task_nature:           'growth',
          daily_xp_cap:          200,
          min_effective_minutes: 25,
          is_default:            true,
        }),
      ]),
      { onConflict: 'id' }
    );
  });

  it('throws when Supabase rejects the write', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    chain.upsert = vi.fn(() => Promise.resolve({
      data: null,
      error: { message: 'new row violates check constraint' },
    }));
    mockFrom.mockImplementation(() => chain);

    await expect(db.upsertTasks([makeTask()])).rejects.toEqual({
      message: 'new row violates check constraint',
    });
  });
});

// ─── db.deleteTasks() ────────────────────────────────────────────────────────

describe('db.deleteTasks()', () => {
  it('skips when ids array is empty', async () => {
    await db.deleteTasks([]);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('skips when not authenticated', async () => {
    await db.deleteTasks(['t1']);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('calls tasks.delete().in() with given ids', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    await db.deleteTasks(['t1', 't2']);

    expect(mockFrom).toHaveBeenCalledWith('tasks');
    expect(chain.delete).toHaveBeenCalled();
    expect(chain.in).toHaveBeenCalledWith('id', ['t1', 't2']);
  });

  it('throws when Supabase rejects the delete', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    chain.then = (resolve, reject) =>
      Promise.resolve({ data: null, error: { message: 'delete blocked' } }).then(resolve, reject);
    mockFrom.mockImplementation(() => chain);

    await expect(db.deleteTasks(['t1'])).rejects.toEqual({ message: 'delete blocked' });
  });
});

// ─── db.insertSession() ──────────────────────────────────────────────────────

describe('db.insertSession()', () => {
  it('skips when not authenticated', async () => {
    await db.insertSession(makeSession());
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('calls sessions.insert with snake_case field mapping', async () => {
    // A real task id is a uuid (`sessions.task_id`; BUG-150 sends any other as null).
    const TASK_ID = '0b6f4e2a-8c1d-4a7e-9f3b-5d2c1e0a9b84';
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    await db.insertSession({
      id: 's1', taskId: TASK_ID, taskName: '深度學習', taskEmoji: '🧠',
      date: '2026-04-13',
      startedAt: '2026-04-13T10:00:00Z', completedAt: '2026-04-13T10:30:00Z',
      durationMinutes: 30, result: 'complete',
      baseXP: 20, finalXP: 22, energyCost: 8, energyGain: 0,
      impactType: 'task', taskNature: 'growth',
      value: 'A', resistance: 1.2, isProductiveXP: true,
      taskIconImg: 'assets/personal-space/props/book.png',
    });

    expect(mockFrom).toHaveBeenCalledWith('sessions');
    expect(chain.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        id:               's1',
        user_id:          'user-abc',
        task_id:          TASK_ID,
        task_name:        '深度學習',
        duration_minutes: 30,
        final_xp:         22,
        energy_cost:      8,
        is_productive_xp: true,
      })
    );
    expect(chain.insert.mock.calls[0][0]).not.toHaveProperty('task_icon_img');
  });

  it('does not send task_icon_img when taskIconImg is absent', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    await db.insertSession({
      id: 's2', taskId: 't2', taskName: '跑步', taskEmoji: '🏃',
      date: '2026-04-13',
      startedAt: '2026-04-13T07:00:00Z', completedAt: '2026-04-13T07:30:00Z',
      durationMinutes: 30, result: 'complete',
      baseXP: 10, finalXP: 10, energyCost: 5, energyGain: 0,
      impactType: 'task', taskNature: 'maintenance',
      value: 'B', resistance: 1.0, isProductiveXP: false,
      // taskIconImg intentionally omitted
    });

    expect(chain.insert.mock.calls[0][0]).not.toHaveProperty('task_icon_img');
  });

  it('throws when Supabase rejects a session insert', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const insertError = new Error('column sessions.task_icon_img does not exist');
    const chain = makeChain();
    chain.insert = vi.fn(() => Promise.resolve({ data: null, error: insertError }));
    mockFrom.mockImplementation(() => chain);

    await expect(db.insertSession(makeSession())).rejects.toBe(insertError);
  });
});

// ─── db.deleteSession() ──────────────────────────────────────────────────────

describe('db.deleteSession()', () => {
  it('skips when not authenticated', async () => {
    await db.deleteSession('s1', 'user-abc');
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('binds the delete to both the session id and expected owner', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    await db.deleteSession('s1', 'user-abc');

    expect(mockFrom).toHaveBeenCalledWith('sessions');
    expect(chain.delete).toHaveBeenCalled();
    expect(chain.eq).toHaveBeenCalledWith('id', 's1');
    expect(chain.eq).toHaveBeenCalledWith('user_id', 'user-abc');
  });

  it('does not confirm owner A deletion after auth has switched to owner B', async () => {
    mockGetSession.mockResolvedValue({ data: { session: { user: { id: 'user-b' } } } });

    await expect(db.deleteSession('s1', 'user-abc')).resolves.toBe(false);
    expect(mockFrom).not.toHaveBeenCalled();
  });
});

// ─── db.upsertEnergy() ───────────────────────────────────────────────────────

describe('db.upsertEnergy()', () => {
  it('skips when not authenticated', async () => {
    await db.upsertEnergy({ currentEnergy: 80, maxEnergy: 100, lastResetDate: '2026-04-13' });
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it('calls energy.upsert with snake_case field mapping', async () => {
    mockGetSession.mockResolvedValue({ data: { session: FAKE_SESSION } });
    const chain = makeChain();
    mockFrom.mockImplementation(() => chain);

    await db.upsertEnergy({ currentEnergy: 80, maxEnergy: 100, lastResetDate: '2026-04-13' });

    expect(mockFrom).toHaveBeenCalledWith('energy');
    expect(chain.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_id:         'user-abc',
        current_energy:  80,
        max_energy:      100,
        last_reset_date: '2026-04-13',
      }),
      { onConflict: 'user_id' }
    );
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 資料遷移：migrateV1toV2()
// ═══════════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// Daily Plan: getDailyPlan / saveDailyPlan
// ═══════════════════════════════════════════════════════════════════════════════

// HW-113: the plan is dated by the effective day (newDayHour, default 05:00),
// not the calendar day. Pin the clock to midday so "today" is unambiguous, and
// cover the 00:00–05:00 window explicitly.
describe('storage.getDailyPlan()', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 20, 12, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns [] when nothing stored', () => {
    expect(storage.getDailyPlan()).toEqual([]);
  });

  it('returns [] when stored plan is for a different date', () => {
    lsSet('dailyPlan', { date: '2020-01-01', taskIds: ['t1', 't2'] });
    expect(storage.getDailyPlan()).toEqual([]);
  });

  it('returns taskIds when plan date matches today', () => {
    lsSet('dailyPlan', { date: '2026-10-20', taskIds: ['a', 'b', 'c'] });
    expect(storage.getDailyPlan()).toEqual(['a', 'b', 'c']);
  });

  it('before the new-day hour, today is still the previous effective day', () => {
    vi.setSystemTime(new Date(2026, 9, 21, 0, 30));
    lsSet('dailyPlan', { date: '2026-10-20', taskIds: ['a'] });
    expect(storage.getDailyPlan()).toEqual(['a']);
  });
});

describe('storage.saveDailyPlan()', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 20, 12, 0));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves plan with today date', () => {
    storage.saveDailyPlan(['x', 'y']);
    const raw = lsGet('dailyPlan');
    expect(raw.date).toBe('2026-10-20');
    expect(raw.taskIds).toEqual(['x', 'y']);
  });

  it('a save before the new-day hour keeps the effective day', () => {
    vi.setSystemTime(new Date(2026, 9, 21, 0, 30));
    storage.saveDailyPlan(['x']);
    expect(lsGet('dailyPlan').date).toBe('2026-10-20');
  });

  it('saved plan is retrievable via getDailyPlan()', () => {
    storage.saveDailyPlan(['task-1', 'task-2']);
    expect(storage.getDailyPlan()).toEqual(['task-1', 'task-2']);
  });

  it('overwrites a previously saved plan', () => {
    storage.saveDailyPlan(['old']);
    storage.saveDailyPlan(['new-1', 'new-2']);
    expect(storage.getDailyPlan()).toEqual(['new-1', 'new-2']);
  });
});

describe('storage.clearAll()', () => {
  it('also removes dailyPlan', () => {
    storage.saveDailyPlan(['t1']);
    storage.clearAll();
    expect(storage.getDailyPlan()).toEqual([]);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 資料遷移：migrateDefaultFlags()
// ═══════════════════════════════════════════════════════════════════════════════

describe('migrateDefaultFlags()', () => {
  it('no-op when no tasks stored', () => {
    migrateDefaultFlags(); // should not throw
    expect(lsGet('tasks')).toBeNull();
  });

  it('sets isDefault:true for known default task names', () => {
    lsSet('tasks', [
      { id: 't1', name: '運動 30 分鐘' },
      { id: 't2', name: '深度學習 45 分鐘' },
    ]);
    migrateDefaultFlags();
    const tasks = lsGet('tasks');
    expect(tasks[0].isDefault).toBe(true);
    expect(tasks[1].isDefault).toBe(true);
  });

  it('does not override isDefault when already set', () => {
    lsSet('tasks', [
      { id: 't1', name: '運動 30 分鐘', isDefault: false }, // explicitly false
    ]);
    migrateDefaultFlags();
    // Should not change — only fills in undefined
    const tasks = lsGet('tasks');
    expect(tasks[0].isDefault).toBe(false);
  });

  it('leaves custom (non-default) tasks without isDefault', () => {
    lsSet('tasks', [
      { id: 't1', name: '我的自訂任務' },
    ]);
    migrateDefaultFlags();
    const tasks = lsGet('tasks');
    expect(tasks[0].isDefault).toBeUndefined();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// 資料遷移：migrateV1toV2()
// ═══════════════════════════════════════════════════════════════════════════════

describe('migrateV1toV2()', () => {
  it('no-op when tasks already exist (migration already done)', () => {
    lsSet('tasks', [{ id: 't1', name: '讀書' }]);
    migrateV1toV2('2026-04-13');
    // tasks 不被覆蓋
    expect(lsGet('tasks')).toEqual([{ id: 't1', name: '讀書' }]);
  });

  it('creates empty tasks and sessions when goals/logs are empty', () => {
    migrateV1toV2('2026-04-13');
    expect(lsGet('tasks')).toEqual([]);
    expect(lsGet('sessions')).toEqual([]);
  });

  it('migrates goals → tasks with correct default fields', () => {
    lsSet('goals', [{ id: 'g1', name: '讀書', emoji: '📚', iconImg: null }]);
    migrateV1toV2('2026-04-13');

    const tasks = lsGet('tasks');
    expect(tasks).toHaveLength(1);
    expect(tasks[0].id).toBe('g1');
    expect(tasks[0].name).toBe('讀書');
    expect(tasks[0].emoji).toBe('📚');
    expect(tasks[0].category).toBe('instant');
    expect(tasks[0].impactType).toBe('task');
    expect(tasks[0].taskNature).toBe('maintenance');
    expect(tasks[0].value).toBe('B');
    expect(tasks[0].createdAt).toBe('2026-04-13');
  });

  it('migrates logs → sessions and links them to migrated tasks', () => {
    lsSet('goals', [{ id: 'g1', name: '讀書', emoji: '📚' }]);
    lsSet('logs', [{
      id: 'l1', goalId: 'g1', goalName: '讀書', goalEmoji: '📚',
      date: '2026-04-13', completedAt: '2026-04-13T09:00:00Z', xp: 10,
    }]);

    migrateV1toV2('2026-04-13');

    const sessions = lsGet('sessions');
    expect(sessions).toHaveLength(1);
    expect(sessions[0].id).toBe('l1');
    expect(sessions[0].taskId).toBe('g1');
    expect(sessions[0].taskName).toBe('讀書');
    expect(sessions[0].finalXP).toBe(10);
    expect(sessions[0].result).toBe('instant');
    expect(sessions[0].isProductiveXP).toBe(true);
  });

  it('fills what an old goal or log left out, and a log of a goal no longer there (TEST-051)', () => {
    lsSet('goals', [{ id: 'g1', name: '散步' }]);
    lsSet('logs', [
      { id: 'l1', goalId: 'g1', goalName: '散步', date: '2026-04-12', completedAt: '2026-04-12T08:00:00Z', xp: 5 },
      { id: 'l2', goalId: 'gone', goalName: '舊目標', date: '2026-04-13', completedAt: '2026-04-13T08:00:00Z', xp: 7 },
    ]);

    migrateV1toV2('2026-04-13');

    expect(lsGet('tasks')[0]).toMatchObject({ emoji: '🎯', iconImg: null });
    const defaults = {
      taskEmoji: '🎯', impactType: 'task', taskNature: 'maintenance', value: 'B', resistance: 1.0,
    };
    const [linked, orphan] = lsGet('sessions');
    expect(linked).toMatchObject({ taskId: 'g1', ...defaults });
    expect(orphan).toMatchObject({ id: 'l2', taskId: 'gone', taskName: '舊目標', finalXP: 7, ...defaults });
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// storage.isPaidProUser() / storage.isProUser() / storage.getProExpiry()
// ═══════════════════════════════════════════════════════════════════════════════

describe('legacy source (the rollback path, PRO-014H)', () => {
  beforeEach(() => { proSource.legacy = true; });
  afterEach(() => { proSource.legacy = false; });

  describe('storage.isPaidProUser()', () => {
    beforeEach(() => localStorage.clear());

    it('returns false when no user in localStorage', () => {
      expect(storage.isPaidProUser()).toBe(false);
    });

    it('returns false when isPro is false', () => {
      localStorage.setItem('yoyo_user', JSON.stringify({ isPro: false }));
      expect(storage.isPaidProUser()).toBe(false);
    });

    it('returns true when isPro is true and proExpiresAt is null (lifetime)', () => {
      localStorage.setItem('yoyo_user', JSON.stringify({ isPro: true, proExpiresAt: null }));
      expect(storage.isPaidProUser()).toBe(true);
    });

    it('returns true when isPro is true and proExpiresAt is in the future', () => {
      const future = new Date(Date.now() + 86400_000).toISOString();
      localStorage.setItem('yoyo_user', JSON.stringify({ isPro: true, proExpiresAt: future }));
      expect(storage.isPaidProUser()).toBe(true);
    });

    it('returns false when isPro is true but proExpiresAt is in the past', () => {
      const past = new Date(Date.now() - 86400_000).toISOString();
      localStorage.setItem('yoyo_user', JSON.stringify({ isPro: true, proExpiresAt: past }));
      expect(storage.isPaidProUser()).toBe(false);
    });

    it('returns false for trial-only user', () => {
      const start = new Date(Date.now() - 86400_000).toISOString();
      localStorage.setItem('yoyo_user', JSON.stringify({ trialStartedAt: start }));
      expect(storage.isPaidProUser()).toBe(false);
    });
  });

  describe('storage.isProUser() — includes trial', () => {
    beforeEach(() => localStorage.clear());

    it('returns false for free user', () => {
      localStorage.setItem('yoyo_user', JSON.stringify({ isPro: false }));
      expect(storage.isProUser()).toBe(false);
    });

    it('returns true for paid Pro', () => {
      localStorage.setItem('yoyo_user', JSON.stringify({ isPro: true, proExpiresAt: null }));
      expect(storage.isProUser()).toBe(true);
    });

    it('returns true for active trial user', () => {
      const start = new Date(Date.now() - 86400_000).toISOString();
      localStorage.setItem('yoyo_user', JSON.stringify({ trialStartedAt: start }));
      expect(storage.isProUser()).toBe(true);
    });

    it('returns false for expired trial user', () => {
      const start = new Date(Date.now() - 20 * 86400_000).toISOString();
      localStorage.setItem('yoyo_user', JSON.stringify({ trialStartedAt: start }));
      expect(storage.isProUser()).toBe(false);
    });
  });

  describe('storage.getProExpiry()', () => {
    beforeEach(() => localStorage.clear());

    it('returns null when no user stored', () => {
      expect(storage.getProExpiry()).toBeNull();
    });

    it('returns null when proExpiresAt is not set', () => {
      localStorage.setItem('yoyo_user', JSON.stringify({ isPro: true }));
      expect(storage.getProExpiry()).toBeNull();
    });

    it('returns the stored proExpiresAt string', () => {
      const expiry = '2027-01-01T00:00:00.000Z';
      localStorage.setItem('yoyo_user', JSON.stringify({ isPro: true, proExpiresAt: expiry }));
      expect(storage.getProExpiry()).toBe(expiry);
    });
  });

  // ═══════════════════════════════════════════════════════════════════════════════
  // storage.isTrialUser() / storage.getTrialDaysRemaining()
  // ═══════════════════════════════════════════════════════════════════════════════

  describe('storage.isTrialUser()', () => {
    beforeEach(() => localStorage.clear());

    it('returns false when no user stored', () => {
      expect(storage.isTrialUser()).toBe(false);
    });

    it('returns false when trialStartedAt is null', () => {
      localStorage.setItem('yoyo_user', JSON.stringify({ trialStartedAt: null }));
      expect(storage.isTrialUser()).toBe(false);
    });

    it('returns true when trial started recently (day 1)', () => {
      const now = new Date().toISOString();
      localStorage.setItem('yoyo_user', JSON.stringify({ trialStartedAt: now }));
      expect(storage.isTrialUser()).toBe(true);
    });

    it('returns false when trial started more than 15 days ago', () => {
      const past = new Date(Date.now() - 16 * 24 * 60 * 60 * 1000).toISOString();
      localStorage.setItem('yoyo_user', JSON.stringify({ trialStartedAt: past }));
      expect(storage.isTrialUser()).toBe(false);
    });

    it('a start that is not a time is no trial, with no days and no bar (TEST-051)', () => {
      localStorage.setItem('yoyo_user', JSON.stringify({ trialStartedAt: 'soon' }));
      expect(storage.isTrialUser()).toBe(false);
      expect(storage.getTrialDaysRemaining()).toBe(0);
      expect(storage.getTrialProgressPercent()).toBeNull();
    });
  });

  describe('storage.getTrialDaysRemaining()', () => {
    beforeEach(() => localStorage.clear());

    it('returns 0 when no trialStartedAt', () => {
      expect(storage.getTrialDaysRemaining()).toBe(0);
    });

    it('returns ~15 on day 1 of trial', () => {
      const now = new Date().toISOString();
      localStorage.setItem('yoyo_user', JSON.stringify({ trialStartedAt: now }));
      expect(storage.getTrialDaysRemaining()).toBeGreaterThanOrEqual(14);
      expect(storage.getTrialDaysRemaining()).toBeLessThanOrEqual(15);
    });

    it('returns 0 when trial has expired', () => {
      const past = new Date(Date.now() - 16 * 24 * 60 * 60 * 1000).toISOString();
      localStorage.setItem('yoyo_user', JSON.stringify({ trialStartedAt: past }));
      expect(storage.getTrialDaysRemaining()).toBe(0);
    });

    it('returns ~5 when 10 days into trial', () => {
      const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
      localStorage.setItem('yoyo_user', JSON.stringify({ trialStartedAt: tenDaysAgo }));
      const remaining = storage.getTrialDaysRemaining();
      expect(remaining).toBeGreaterThanOrEqual(4);
      expect(remaining).toBeLessThanOrEqual(5);
    });
  });
});

describe('server source (production since PRO-014H)', () => {
  beforeEach(() => localStorage.clear());

  it('ignores Pro and trial written in the profile fields', () => {
    const soon = new Date(Date.now() + 86_400_000).toISOString();
    localStorage.setItem('yoyo_user', JSON.stringify({ id: 'u1', isPro: true, proExpiresAt: soon, trialStartedAt: new Date().toISOString() }));
    expect(storage.isPaidProUser()).toBe(false);
    expect(storage.isTrialUser()).toBe(false);
    expect(storage.isProUser()).toBe(false);
  });
});
