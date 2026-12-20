// @vitest-environment jsdom
/**
 * appBootSequence.test.js — 啟動時序：`SIGNED_IN` 早於 `getSession()` resolve（BUG-106）
 * 環境：jsdom
 *
 * 背景：`bootWithLocalState()` 有兩條呼叫路徑 —— `init()` 的快取使用者分支，
 * 以及 `onAuthStateChange('SIGNED_IN')` → `loadAndStart()`。後者的守門條件比對
 * `_currentSession`，但那個變數要到 `getSession()` resolve 後才被賦值。當
 * Supabase 先送出 `SIGNED_IN`（token 需要 refresh、網路慢、PWA 由背景恢復）時，
 * 同一次啟動就會跑兩次完整 boot：疊兩層日報／晨間 modal，並且用剛拉回來、可能
 * 還沒帶到本機剛寫入的 `lastStreakDate` 的遠端 profile 再跑一次連勝與週獎勵。
 *
 * 這裡直接在那個時序下驅動 app.js，鎖住四件事：
 *   1. 早到的 `SIGNED_IN` 不會讓 boot 序列跑第二次（但遠端仍然會載入）
 *   2. 後到的 `getSession()` 不會重複拉遠端
 *   3. 登出後重新登入會重跑 boot 序列
 *   4. 直接切換到另一個帳號會重跑 boot 序列
 */

import { readFileSync } from 'node:fs';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const TODAY     = '2026-08-26';
const YESTERDAY = '2026-08-25';

function makeUser(id) {
  return {
    id, name: `User ${id}`, totalXP: 0, newDayHour: 5,
    streakDays: 3, lastStreakDate: YESTERDAY, trialStartedAt: '2026-01-01',
  };
}

/** localStorage stand-in shared by the storage and controller mocks. */
const cache = vi.hoisted(() => ({
  user: null,
  tasks: [],
  sessions: [],
  energy: { currentEnergy: 100, maxEnergy: 100, lastResetDate: '' },
}));

// ─── Module mocks ─────────────────────────────────────────────────────────────

const auth = vi.hoisted(() => ({
  callback: null,
  sessionResolve: null,
  getSession: vi.fn(),
  signOut: vi.fn(() => Promise.resolve()),
}));

vi.mock('../../pwa/js/auth.js', () => ({
  signOut: auth.signOut,
  getSession: auth.getSession,
  onAuthStateChange: cb => { auth.callback = cb; },
}));

const dayCycle = vi.hoisted(() => ({
  processYesterdayStreak: vi.fn(),
  checkWeeklyBonus: vi.fn(),
  showDailyReport: vi.fn(),
  showMorningModal: vi.fn(),
  showStreakUnlockModal: vi.fn(),
  startDayWatcher: vi.fn(),
  clearDayCycleModals: vi.fn(),
}));

vi.mock('../../pwa/js/dayCycle.js', () => ({
  ...dayCycle,
  eToday: () => TODAY,
}));

const storage = vi.hoisted(() => ({
  getUser: vi.fn(),
  getTheme: vi.fn(() => 'dark'),
  getUiSkin: vi.fn(() => 'default'),
  getBgImage: vi.fn(() => null),
  isTrialUser: vi.fn(() => false),
  isProUser: vi.fn(() => false),
  recoverPendingSessionDeletions: vi.fn(),
  getPendingSyncSummary: vi.fn(() => ({ total: 0 })),
  getSessions: vi.fn(() => [{ id: 'cached-session' }]),
  getTasks: vi.fn(() => []),
  saveUser: vi.fn(),
  saveTasks: vi.fn(),
  saveDailyPlan: vi.fn(),
  currentDailyPlan: vi.fn(plan => plan),
  clearAll: vi.fn(),
}));

const db = vi.hoisted(() => ({
  loadFromRemote: vi.fn(() => Promise.resolve()),
  refreshProEntitlement: vi.fn(() => Promise.resolve(false)),
  startTrial: vi.fn(() => Promise.resolve({ ok: true, ownerChanged: false, trialStartedAt: null })),
}));

const authFlow = vi.hoisted(() => ({
  showLoginScreen: vi.fn(),
  hideLoading: vi.fn(),
}));

const feedback = vi.hoisted(() => ({
  showToast: vi.fn(),
  showSyncBanner: vi.fn(),
}));

vi.mock('../../pwa/js/storage.js', () => ({
  storage, db,
  migrateV1toV2: vi.fn(),
  migrateDefaultFlags: vi.fn(),
}));

// Mirrors the real controller's contract: republish the cache into central state.
vi.mock('../../pwa/js/personalSpace/v2/controller.js', () => ({
  refreshCanonicalStateAndReconcilePersonalSpaceV2: vi.fn(({ centralState }) => {
    centralState.user     = cache.user;
    centralState.tasks    = cache.tasks;
    centralState.sessions = cache.sessions;
    centralState.energy   = cache.energy;
  }),
}));

const network = vi.hoisted(() => ({
  online: true,
  handlers: [],
  emit(value) {
    network.online = value;
    return Promise.all(network.handlers.map(handler => handler(value)));
  },
}));

vi.mock('../../pwa/js/platform/network.js', () => ({
  isOnline: () => network.online,
  onConnectivityChange: handler => { network.handlers.push(handler); return () => {}; },
}));

vi.mock('../../pwa/js/authFlow.js', () => authFlow);
// PRO-014P: the deferred Pro effects of a rollover are applied after each refresh.
const proRollover = vi.hoisted(() => ({ resolvePendingProRollover: vi.fn(() => false) }));
vi.mock('../../pwa/js/proRollover.js', () => proRollover);
// PRO-014L2: SUB-16 is asked for after each remote load and its backfills.
const streakUnlock = vi.hoisted(() => ({ requestStreakUnlock: vi.fn(() => Promise.resolve(null)) }));
vi.mock('../../pwa/js/streakUnlock.js', () => streakUnlock);
vi.mock('../../pwa/js/ui/header.js', () => ({ updateHeader: vi.fn() }));
vi.mock('../../pwa/js/ui/feedback.js', () => feedback);
vi.mock('../../pwa/js/sessionFlow.js', () => ({ setBadgeUpdater: vi.fn() }));
// HW-112C1: proof photos queued for upload are sent after each remote load.
const proofSync = vi.hoisted(() => ({ flushProofSync: vi.fn(() => Promise.resolve()) }));
vi.mock('../../pwa/js/platform/proofSync.js', () => proofSync);
// HW-112D (c): then, at most weekly, orphaned cloud photos (proofSweep.js decides).
const proofSweep = vi.hoisted(() => ({ sweepOrphanCloudProofs: vi.fn(() => Promise.resolve(null)) }));
vi.mock('../../pwa/js/platform/proofSweep.js', () => proofSweep);
// HW-112E: before the sweep, photos deleted on another device (proofPrune.js decides).
const proofPrune = vi.hoisted(() => ({ pruneDeletedCloudProofs: vi.fn(() => Promise.resolve(null)) }));
vi.mock('../../pwa/js/platform/proofPrune.js', () => proofPrune);
vi.mock('../../pwa/js/focusTimer.js', () => ({}));
vi.mock('../../pwa/js/defaultTasks.js', () => ({ createDefaultTasks: () => [] }));
vi.mock('../../pwa/js/timeBand.js', () => ({ applyTimeBand: vi.fn() }));
vi.mock('../../pwa/js/theme.js', () => ({
  applyRandomThemeForToday: vi.fn(),
  renderBg: vi.fn(),
  initLiquidGlassReflection: vi.fn(),
}));
vi.mock('../../pwa/js/router.js', () => ({
  renderPage: vi.fn(),
  currentHash: () => 'home',
  isTextInputTarget: () => false,
  isTextInputActive: () => false,
  markTextInputFocus: vi.fn(),
  teardownActivePageRenderer: vi.fn(),
}));
vi.mock('../../pwa/js/personalSpace/v2/runtime/pixiSceneRuntime.js', () => ({
  orbitWindowRuntimeDestroyer: { destroyNow: vi.fn() },
}));

// ─── Harness ──────────────────────────────────────────────────────────────────

// The real setTimeout, so flush() still works where setTimeout is faked.
const realSetTimeout = globalThis.setTimeout;
const flush = () => new Promise(resolve => { realSetTimeout(resolve, 0); });

/**
 * TEST-028: finishing setup schedules the onboarding tour 600 ms later
 * (app.js). On real timers that outlives the test: it could start the tour in
 * a later test, and after the file it reads a `window` jsdom no longer has.
 * Describes that finish setup fake setTimeout and drop it after each test.
 */
function fakeTimersForSetup() {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });
}

function seedCachedUser(id) {
  cache.user     = makeUser(id);
  cache.tasks    = [{ id: 't1', name: 'Task' }];
  cache.sessions = [];
  cache.energy   = { currentEnergy: 100, maxEnergy: 100, lastResetDate: YESTERDAY };
}

/**
 * Boots app.js against a cached user whose energy is still on yesterday, with
 * `getSession()` left pending so `SIGNED_IN` can be delivered first.
 */
async function bootWithPendingSession(cachedUserId = 'owner-a') {
  seedCachedUser(cachedUserId);
  auth.getSession.mockImplementation(
    () => new Promise(resolve => { auth.sessionResolve = resolve; }),
  );
  await import('../../pwa/js/app.js');
  await flush();
}

function sessionFor(userId) {
  return { user: { id: userId }, access_token: `token-${userId}` };
}

beforeEach(() => {
  vi.resetModules();
  Object.values(dayCycle).forEach(fn => fn.mockClear());
  // As dayCycle.js does: the report is an overlay on <body> (BUG-201 looks for one).
  dayCycle.showDailyReport.mockImplementation(() => {
    const report = document.createElement('div');
    report.id = 'daily-report-modal';
    report.className = 'modal-overlay';
    document.body.appendChild(report);
  });
  db.loadFromRemote.mockClear();
  db.loadFromRemote.mockResolvedValue();
  db.refreshProEntitlement.mockClear();
  db.refreshProEntitlement.mockResolvedValue(false);
  db.startTrial.mockClear();
  db.startTrial.mockResolvedValue({ ok: true, ownerChanged: false, trialStartedAt: null });
  proRollover.resolvePendingProRollover.mockClear();
  streakUnlock.requestStreakUnlock.mockClear();
  Object.values(authFlow).forEach(fn => fn.mockClear());
  Object.values(feedback).forEach(fn => fn.mockClear());
  storage.saveUser.mockClear();
  storage.getUser.mockImplementation(() => cache.user);
  storage.saveUser.mockImplementation(user => { cache.user = user; });
  storage.getTasks.mockImplementation(() => cache.tasks ?? []);
  storage.clearAll.mockImplementation(() => { cache.user = null; cache.tasks = []; });
  auth.callback = null;
  auth.sessionResolve = null;
  network.online = true;
  network.handlers = [];
  storage.getPendingSyncSummary.mockImplementation(() => ({ total: 0 }));
  sessionStorage.clear();
  // Keeps warmEnhancementModules() from dynamically importing the real modules.
  window.requestIdleCallback = () => 0;
  document.body.innerHTML = `
    <div id="login-screen" class="hidden"></div>
    <div id="setup-screen" class="hidden"></div>
    <div id="main-app" class="hidden"></div>
    <div id="header"></div>
    <div id="content"></div>
    <div id="trial-banner" class="hidden"></div>
    <button id="setup-avatar-btn" type="button"></button>
    <input id="setup-avatar-input" type="file">
    <div id="setup-avatar-preview"></div>
    <form id="setup-form"><input id="setup-name"></form>
  `;
});

afterEach(() => {
  delete window.requestIdleCallback;
});

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('app boot sequencing', () => {
  fakeTimersForSetup();   // 「初始設定只更新表單欄位…」 finishes setup (#314 review)

  it('快取分支已 boot 後，早到的 SIGNED_IN 不會再跑一次 boot 序列', async () => {
    await bootWithPendingSession('owner-a');

    // 快取分支：boot 序列跑過一次，日報已排隊
    expect(dayCycle.showDailyReport).toHaveBeenCalledTimes(1);
    expect(dayCycle.processYesterdayStreak).toHaveBeenCalledTimes(1);
    expect(dayCycle.checkWeeklyBonus).toHaveBeenCalledTimes(1);

    // getSession() 仍未 resolve —— 這正是 _currentSession 還是 null 的空窗期
    await auth.callback('SIGNED_IN', sessionFor('owner-a'));
    await flush();

    expect(dayCycle.showDailyReport).toHaveBeenCalledTimes(1);
    expect(dayCycle.processYesterdayStreak).toHaveBeenCalledTimes(1);
    expect(dayCycle.checkWeeklyBonus).toHaveBeenCalledTimes(1);
    // 收斂的是 boot 序列，不是遠端同步：資料仍然要拉回來
    expect(db.loadFromRemote).toHaveBeenCalledWith('owner-a');
    expect(document.getElementById('main-app').classList.contains('hidden')).toBe(false);
  });

  it('後到的 getSession() 不會因為 SIGNED_IN 已處理而重複載入遠端', async () => {
    await bootWithPendingSession('owner-a');
    await auth.callback('SIGNED_IN', sessionFor('owner-a'));
    await flush();

    auth.sessionResolve(sessionFor('owner-a'));
    await flush();

    expect(db.loadFromRemote).toHaveBeenCalledTimes(1);
    expect(dayCycle.showDailyReport).toHaveBeenCalledTimes(1);
  });

  it('登出後重新登入同一個帳號會重跑 boot 序列', async () => {
    await bootWithPendingSession('owner-a');
    await auth.callback('SIGNED_IN', sessionFor('owner-a'));
    await flush();
    expect(dayCycle.showDailyReport).toHaveBeenCalledTimes(1);

    auth.callback('SIGNED_OUT', null);
    expect(dayCycle.clearDayCycleModals).toHaveBeenCalled();

    seedCachedUser('owner-a');
    await auth.callback('SIGNED_IN', sessionFor('owner-a'));
    await flush();

    expect(dayCycle.showDailyReport).toHaveBeenCalledTimes(2);
  });

  // ── PRO-014C：trial 啟動不得中斷開機 ───────────────────────────────────────
  //
  // app.js 的提前返回位在 hideLoading() 與隱藏 login screen 之前，所以
  // startTrial() 的回傳語意直接決定使用者會不會卡在 loading 畫面。
  //
  // 用「切換帳號」情境測，因為那是 loadAndStart() 必須自己跑完 boot 序列的
  // 情況 —— 快取分支已經替 owner-a 開過機，showDailyReport 要到 2 只能靠
  // loadAndStart() 沒有中途返回。

  async function switchAccountWithoutTrial(nextOwnerId) {
    await bootWithPendingSession('owner-a');
    expect(dayCycle.showDailyReport).toHaveBeenCalledTimes(1);

    cache.user = { ...makeUser(nextOwnerId), trialStartedAt: null };
    await auth.callback('SIGNED_IN', sessionFor(nextOwnerId));
    await flush();
  }

  it('RPC 失敗時仍能完成開機 —— 試用啟動失敗是非致命的', async () => {
    db.startTrial.mockResolvedValueOnce({ ok: false, ownerChanged: false, trialStartedAt: null });

    await switchAccountWithoutTrial('owner-b');

    expect(db.startTrial).toHaveBeenCalledWith('owner-b');
    expect(dayCycle.showDailyReport).toHaveBeenCalledTimes(2);
    expect(document.getElementById('main-app').classList.contains('hidden')).toBe(false);
  });

  it('owner 改變時仍會中斷 —— 那是唯一該中止開機的情況', async () => {
    db.startTrial.mockResolvedValueOnce({ ok: false, ownerChanged: true, trialStartedAt: null });

    await switchAccountWithoutTrial('owner-b');

    expect(db.startTrial).toHaveBeenCalledWith('owner-b');
    expect(dayCycle.showDailyReport).toHaveBeenCalledTimes(1);   // 沒有跑完
  });

  it('第二次登入不再呼叫 start_trial —— 相容層已寫入 trialStartedAt', async () => {
    await bootWithPendingSession('owner-a');   // makeUser 帶有 trialStartedAt
    await auth.callback('SIGNED_IN', sessionFor('owner-a'));
    await flush();

    expect(db.startTrial).not.toHaveBeenCalled();
    expect(document.getElementById('main-app').classList.contains('hidden')).toBe(false);
  });

  it('初始設定只更新表單欄位，完整保留既有 profile 與 start_trial 時間戳', async () => {
    const startedAt = '2026-08-30T05:14:06.352515+00:00';
    const existingProfile = {
      ...makeUser('owner-new'),
      name: '',
      avatar: 'https://example.test/avatar.png',
      avatarPath: 'avatars/owner-new.png',
      totalXP: 1234,
      streakDays: 45,
      lastStreakDate: '2026-08-29',
      lastWeeklyBonusDate: '2026-08-25',
      morningState: 'great',
      mode: 'expert',
      isPublic: true,
      titleTemplate: 'builder',
      customTitle: 'Orbit Builder',
      newDayHour: 3,
      isPro: true,
      proExpiresAt: '2027-08-30T00:00:00.000Z',
      trialStartedAt: null,
      streakShieldCount: 2,
      streakShieldResetMonth: '2026-08',
      streakUnlockUsed: true,
      focusDefaultMinutes: 50,
      focusSoundEnabled: false,
      createdAt: '2025-01-02',
      futureProfileField: 'preserve-me',
    };
    cache.user = null;
    cache.tasks = [];
    auth.getSession.mockImplementation(
      () => new Promise(resolve => { auth.sessionResolve = resolve; }),
    );
    db.loadFromRemote.mockImplementationOnce(async userId => {
      cache.user = { ...existingProfile, id: userId };
      cache.tasks = [];
    });
    db.startTrial.mockImplementationOnce(async () => {
      cache.user = { ...cache.user, trialStartedAt: startedAt };
      return { ok: true, ownerChanged: false, trialStartedAt: startedAt };
    });

    await import('../../pwa/js/app.js');
    await flush();
    await auth.callback('SIGNED_IN', sessionFor('owner-new'));
    await flush();

    expect(document.getElementById('setup-screen').classList.contains('hidden')).toBe(false);
    document.getElementById('setup-name').value = 'PRO014J Smoke';
    document.getElementById('setup-form').dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );

    expect(storage.saveUser).toHaveBeenLastCalledWith({
      ...existingProfile,
      id: 'owner-new',
      name: 'PRO014J Smoke',
      trialStartedAt: startedAt,
    });
  });

  // #336 review: another tab of this account may finish setup first. Its tasks
  // are this account's already; seeding defaults here as well would keep both
  // sets, since a save keeps what this page never had (BUG-209).
  it.each([
    ['另一個分頁已經建立任務時，沿用快取裡的任務，不再建立預設任務', [{ id: 'other-tab-task', name: '喝水' }], false],
    ['快取仍然沒有任務時，照常建立並儲存預設任務', [], true],
  ])('初始設定：%s', async (_label, tasksMeanwhile, seeds) => {
    cache.user = null;
    cache.tasks = [];
    auth.getSession.mockImplementation(
      () => new Promise(resolve => { auth.sessionResolve = resolve; }),
    );
    db.loadFromRemote.mockImplementationOnce(async userId => {
      cache.user = { ...makeUser(userId), name: '' };
      cache.tasks = [];
    });

    await import('../../pwa/js/app.js');
    await flush();
    await auth.callback('SIGNED_IN', sessionFor('owner-tabs'));
    await flush();
    expect(document.getElementById('setup-screen').classList.contains('hidden')).toBe(false);

    cache.tasks = tasksMeanwhile;   // what the other tab saved meanwhile
    storage.saveTasks.mockClear();
    document.getElementById('setup-name').value = 'Two Tabs';
    document.getElementById('setup-form').dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );

    if (seeds) {
      // createDefaultTasks() is mocked to [] in this file: what counts is that the
      // defaults are seeded and saved for this account.
      expect(storage.saveTasks).toHaveBeenCalledTimes(1);
      expect(storage.saveTasks.mock.lastCall[1]).toBe('owner-tabs');
    } else {
      expect(storage.saveTasks).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['沒有', null],
    ['只有其他帳號的', makeUser('owner-other')],
  ])('遠端載入失敗且%s快取時，不得進入 setup 或寫回 profile', async (_label, cachedUser) => {
    cache.user = cachedUser;
    cache.tasks = [];
    auth.getSession.mockImplementation(
      () => new Promise(resolve => { auth.sessionResolve = resolve; }),
    );
    db.loadFromRemote.mockRejectedValueOnce(new Error('offline'));

    await import('../../pwa/js/app.js');
    await flush();
    await auth.callback('SIGNED_IN', sessionFor('owner-no-cache'));
    await flush();

    expect(authFlow.showLoginScreen).toHaveBeenCalled();
    expect(feedback.showSyncBanner).toHaveBeenCalledWith('error', { pending: 0 });
    expect(feedback.showToast).toHaveBeenCalledWith('無法載入雲端資料，請檢查連線後重新整理。');
    expect(document.getElementById('setup-screen').classList.contains('hidden')).toBe(true);
    expect(storage.saveUser).not.toHaveBeenCalled();
    expect(db.startTrial).not.toHaveBeenCalled();
  });

  // BUG-224: the pull could not store the account's data (storage full) and
  // left no one's cache: the toast says so, not to check the connection.
  it.each([
    ['沒有', null],
    ['只有其他帳號的', makeUser('owner-other')],
  ])('儲存空間不足、帳號資料寫不進快取且%s快取時，提示清出儲存空間，不說檢查連線', async (_label, cachedUser) => {
    cache.user = cachedUser;
    cache.tasks = [];
    auth.getSession.mockImplementation(
      () => new Promise(resolve => { auth.sessionResolve = resolve; }),
    );
    const notStored = new Error('Could not store the account\'s data in this device\'s cache');
    notStored.name = 'AccountCacheNotStoredError';
    db.loadFromRemote.mockRejectedValueOnce(notStored);

    await import('../../pwa/js/app.js');
    await flush();
    await auth.callback('SIGNED_IN', sessionFor('owner-no-cache'));
    await flush();

    expect(authFlow.showLoginScreen).toHaveBeenCalled();
    expect(feedback.showToast).toHaveBeenCalledWith('這台裝置的儲存空間不足，無法載入帳號資料；請清出瀏覽器的儲存空間後重新整理。');
    expect(feedback.showToast).not.toHaveBeenCalledWith('無法載入雲端資料，請檢查連線後重新整理。');
    expect(document.getElementById('setup-screen').classList.contains('hidden')).toBe(true);
    expect(storage.saveUser).not.toHaveBeenCalled();
  });

  it('遠端載入失敗但有同帳號快取時，即使任務為空也只離線開機、不進 setup', async () => {
    cache.user = makeUser('owner-offline');
    cache.tasks = [];
    auth.getSession.mockImplementation(
      () => new Promise(resolve => { auth.sessionResolve = resolve; }),
    );
    db.loadFromRemote.mockRejectedValueOnce(new Error('offline'));

    await import('../../pwa/js/app.js');
    await flush();
    await auth.callback('SIGNED_IN', sessionFor('owner-offline'));
    await flush();

    expect(document.getElementById('setup-screen').classList.contains('hidden')).toBe(true);
    expect(document.getElementById('main-app').classList.contains('hidden')).toBe(false);
    expect(authFlow.showLoginScreen).not.toHaveBeenCalled();
    expect(feedback.showSyncBanner).toHaveBeenCalledWith('error', { pending: 0 });
    expect(storage.saveUser).not.toHaveBeenCalled();
  });

  it('直接切換到另一個帳號會重跑 boot 序列', async () => {
    await bootWithPendingSession('owner-a');
    expect(dayCycle.showDailyReport).toHaveBeenCalledTimes(1);

    seedCachedUser('owner-b');
    await auth.callback('SIGNED_IN', sessionFor('owner-b'));
    await flush();

    expect(dayCycle.showDailyReport).toHaveBeenCalledTimes(2);
    expect(db.loadFromRemote).toHaveBeenCalledWith('owner-b');
  });
});

// ─── PRO-014O：cached-user 啟動也要 refresh Pro entitlement projection ─────────
//
// 回訪使用者通常走 init() 的快取分支：getSession() → 背景 loadFromRemote()，
// 只有 SIGNED_IN 搶在 getSession() 之前才會進 loadAndStart()。若快取分支不
// refresh，切到 `server` source 後 projection 會在 SNAPSHOT_TTL_MS 後 fail closed，
// 付費使用者失去 Pro。

describe('PRO-014O：快取分支的 entitlement refresh', () => {
  it('getSession() 先 resolve（沒有 SIGNED_IN）時，遠端同步後仍會 refresh', async () => {
    await bootWithPendingSession('owner-a');
    expect(db.refreshProEntitlement).not.toHaveBeenCalled();

    auth.sessionResolve(sessionFor('owner-a'));
    await flush();

    expect(db.loadFromRemote).toHaveBeenCalledWith('owner-a');
    expect(db.refreshProEntitlement).toHaveBeenCalledTimes(1);
    expect(db.refreshProEntitlement).toHaveBeenCalledWith('owner-a');
    // 與 loadAndStart() 相同的順序：先拉遠端，再 refresh，最後才宣告同步完成
    expect(db.loadFromRemote.mock.invocationCallOrder[0])
      .toBeLessThan(db.refreshProEntitlement.mock.invocationCallOrder[0]);
    expect(feedback.showSyncBanner).toHaveBeenCalledWith('synced');
  });

  it('遠端同步失敗（離線）時不 refresh，保留既有 snapshot 讓 grace window 生效', async () => {
    db.loadFromRemote.mockRejectedValueOnce(new Error('offline'));
    await bootWithPendingSession('owner-a');

    auth.sessionResolve(sessionFor('owner-a'));
    await flush();

    expect(db.refreshProEntitlement).not.toHaveBeenCalled();
    expect(feedback.showSyncBanner).toHaveBeenCalledWith('error', { pending: 0 });
  });

  it('SIGNED_IN 先到時只 refresh 一次，後到的 getSession() 不重複', async () => {
    await bootWithPendingSession('owner-a');
    await auth.callback('SIGNED_IN', sessionFor('owner-a'));
    await flush();
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();

    expect(db.refreshProEntitlement).toHaveBeenCalledTimes(1);
  });

  it('refresh 期間登出時，不再以舊 owner 宣告同步完成', async () => {
    await bootWithPendingSession('owner-a');
    db.refreshProEntitlement.mockImplementationOnce(async () => {
      await auth.callback('SIGNED_OUT', null);
      return false;
    });

    auth.sessionResolve(sessionFor('owner-a'));
    await flush();

    expect(db.refreshProEntitlement).toHaveBeenCalledTimes(1);
    expect(feedback.showSyncBanner).not.toHaveBeenCalledWith('synced');
  });
});

// ─── PRO-014P：refresh 之後補做換日延後的 Pro 效果 ────────────────────────────
//
// server source 下，cached-user 的換日常在過期的 snapshot 上執行，補卡與 offer
// 被記成待補做。每個 refresh 之後都要補做，否則要等到下一次換日。

describe('PRO-014P：refresh 之後補做', () => {
  const resolve = () => proRollover.resolvePendingProRollover;

  it('快取分支：背景 refresh 之後補做', async () => {
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();

    expect(resolve()).toHaveBeenCalledTimes(1);
    expect(db.refreshProEntitlement.mock.invocationCallOrder[0])
      .toBeLessThan(resolve().mock.invocationCallOrder[0]);
  });

  it('SIGNED_IN 先到（BUG-106）：loadAndStart() 在 refresh 之後明確補做，第二次開機不換日', async () => {
    await bootWithPendingSession('owner-a');
    expect(dayCycle.processYesterdayStreak).toHaveBeenCalledTimes(1);

    await auth.callback('SIGNED_IN', sessionFor('owner-a'));
    await flush();
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();

    expect(dayCycle.processYesterdayStreak).toHaveBeenCalledTimes(1);   // 換日沒有再跑
    expect(db.refreshProEntitlement).toHaveBeenCalledTimes(1);          // 背景同步被略過
    expect(resolve()).toHaveBeenCalledTimes(1);
    expect(db.refreshProEntitlement.mock.invocationCallOrder[0])
      .toBeLessThan(resolve().mock.invocationCallOrder[0]);
  });

  it('沒有快取（loadAndStart）：補做在 startTrial() 之後、換日之前', async () => {
    cache.user = { ...makeUser('owner-a'), trialStartedAt: null };
    cache.tasks = [{ id: 't1', name: 'Task' }];
    storage.getUser.mockImplementation(() => null);
    auth.getSession.mockImplementation(() => Promise.resolve(sessionFor('owner-a')));
    db.loadFromRemote.mockImplementationOnce(async () => {
      storage.getUser.mockImplementation(() => cache.user);
    });
    await import('../../pwa/js/app.js');
    await flush();

    expect(db.startTrial).toHaveBeenCalledWith('owner-a');
    expect(resolve()).toHaveBeenCalledTimes(1);
    const order = resolve().mock.invocationCallOrder[0];
    expect(db.refreshProEntitlement.mock.invocationCallOrder[0]).toBeLessThan(order);
    expect(db.startTrial.mock.invocationCallOrder[0]).toBeLessThan(order);
    expect(order).toBeLessThan(dayCycle.processYesterdayStreak.mock.invocationCallOrder[0]);
  });

  it('連線恢復同步：refresh 之後補做', async () => {
    network.online = false;
    db.loadFromRemote.mockRejectedValueOnce(new Error('Failed to fetch'));
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();
    expect(resolve()).not.toHaveBeenCalled();

    await network.emit(true);
    await flush();

    expect(resolve()).toHaveBeenCalledTimes(1);
    expect(db.refreshProEntitlement.mock.invocationCallOrder.at(-1))
      .toBeLessThan(resolve().mock.invocationCallOrder[0]);
  });
});

describe('PRO-014H：Pro 狀態更新後重新套用相依的畫面', () => {
  const STALE = () => Date.now() - 2 * 60 * 60 * 1000;

  function writeSnapshot(ownerId, fetchedAtMs) {
    localStorage.setItem('orbit_pro_entitlement', JSON.stringify({
      ownerId, isActive: true, expiresAt: null, trialEndsAt: null, fetchedAtMs,
    }));
  }

  afterEach(() => localStorage.removeItem('orbit_pro_entitlement'));

  it('快取分支：refresh 之後才套用隨機主題（開機時狀態還不明）', async () => {
    await bootWithPendingSession('owner-a');
    const theme = await import('../../pwa/js/theme.js');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();

    const refreshAt = db.refreshProEntitlement.mock.invocationCallOrder.at(-1);
    expect(theme.applyRandomThemeForToday.mock.invocationCallOrder.some(order => order > refreshAt)).toBe(true);
  });

  it('回到前景：上次的結果超過一小時就 refresh，之後套用相依的畫面', async () => {
    await bootWithPendingSession('owner-a');
    const theme = await import('../../pwa/js/theme.js');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();
    writeSnapshot('owner-a', STALE());
    const before = db.refreshProEntitlement.mock.calls.length;

    document.dispatchEvent(new Event('visibilitychange'));
    await flush();

    expect(db.refreshProEntitlement.mock.calls.slice(before)).toContainEqual(['owner-a']);
    const refreshAt = db.refreshProEntitlement.mock.invocationCallOrder.at(-1);
    expect(theme.applyRandomThemeForToday.mock.invocationCallOrder.some(order => order > refreshAt)).toBe(true);
    expect(proRollover.resolvePendingProRollover.mock.invocationCallOrder.some(order => order > refreshAt)).toBe(true);
  });

  it('回到前景：一小時內的結果不再 refresh', async () => {
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();
    writeSnapshot('owner-a', Date.now());
    const before = db.refreshProEntitlement.mock.calls.length;

    document.dispatchEvent(new Event('visibilitychange'));
    await flush();

    expect(db.refreshProEntitlement.mock.calls.slice(before)).not.toContainEqual(['owner-a']);
  });
});

describe('PRO-014L2：遠端載入與 Session 補傳之後才向 server 詢問 SUB-16', () => {
  const ask = () => streakUnlock.requestStreakUnlock;

  /** A remote load whose Session backfills settle only when `finish()` is called. */
  function pendingBackfills() {
    let finish;
    const backfilled = new Promise(resolve => { finish = resolve; });
    db.loadFromRemote.mockImplementationOnce(() => Promise.resolve({ backfilled }));
    return () => finish();
  }

  it('快取分支：補傳完成後才詢問，並以目前的 owner', async () => {
    const finish = pendingBackfills();
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();
    expect(ask()).not.toHaveBeenCalled();

    finish();
    await flush();
    expect(ask()).toHaveBeenCalledTimes(1);
    expect(ask().mock.calls[0][0]).toBe('owner-a');
    expect(ask().mock.calls[0][1].isCurrent()).toBe(true);
  });

  it('SIGNED_IN 先到（BUG-106）：loadAndStart() 在換日之後、補傳完成後詢問', async () => {
    await bootWithPendingSession('owner-a');
    const finish = pendingBackfills();
    await auth.callback('SIGNED_IN', sessionFor('owner-a'));
    await flush();
    expect(ask()).not.toHaveBeenCalled();

    finish();
    await flush();
    expect(ask()).toHaveBeenCalledTimes(1);
    expect(dayCycle.processYesterdayStreak.mock.invocationCallOrder[0])
      .toBeLessThan(ask().mock.invocationCallOrder[0]);
  });

  it('遠端載入失敗（離線）時不詢問；連線恢復同步完成後才詢問', async () => {
    network.online = false;
    db.loadFromRemote.mockRejectedValueOnce(new Error('Failed to fetch'));
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();
    expect(ask()).not.toHaveBeenCalled();

    await network.emit(true);
    await flush();
    expect(ask()).toHaveBeenCalledTimes(1);
    expect(db.refreshProEntitlement.mock.invocationCallOrder.at(-1))
      .toBeLessThan(ask().mock.invocationCallOrder[0]);
  });

  it('補傳完成前已登出：不詢問', async () => {
    const finish = pendingBackfills();
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();
    await auth.callback('SIGNED_OUT', null);
    finish();
    await flush();
    expect(ask()).not.toHaveBeenCalled();
  });
});

// ─── HW-110：離線時顯示待同步數量，連線恢復後立即推送 ─────────────────────────

describe('HW-110：離線佇列提示與連線恢復同步', () => {
  async function bootOfflineWithPending(pending = 3) {
    network.online = false;
    storage.getPendingSyncSummary.mockImplementation(() => ({ total: pending }));
    db.loadFromRemote.mockRejectedValueOnce(new Error('Failed to fetch'));
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();
  }

  it('離線啟動時顯示離線狀態與待同步數量，而不是一般的同步錯誤', async () => {
    await bootOfflineWithPending(3);

    expect(storage.getPendingSyncSummary).toHaveBeenCalledWith('owner-a');
    expect(feedback.showSyncBanner).toHaveBeenLastCalledWith('offline', { pending: 3 });
  });

  it('連線恢復後立即推送並重新整理，不必等下次開啟 App', async () => {
    await bootOfflineWithPending(2);
    expect(db.loadFromRemote).toHaveBeenCalledTimes(1);

    db.loadFromRemote.mockImplementationOnce(async () => {
      storage.getPendingSyncSummary.mockImplementation(() => ({ total: 0 }));
    });
    await network.emit(true);
    await flush();

    expect(db.loadFromRemote).toHaveBeenCalledTimes(2);
    expect(db.refreshProEntitlement).toHaveBeenCalledWith('owner-a');
    expect(feedback.showSyncBanner).toHaveBeenLastCalledWith('synced');
  });

  it('Session 補傳完成前不顯示「已更新」；佇列清空後才顯示', async () => {
    await bootOfflineWithPending(1);

    let finishBackfill;
    db.loadFromRemote.mockResolvedValueOnce({
      backfilled: new Promise(resolve => { finishBackfill = resolve; }),
    });
    await network.emit(true);
    await flush();
    expect(feedback.showSyncBanner).not.toHaveBeenCalledWith('synced');

    storage.getPendingSyncSummary.mockImplementation(() => ({ total: 0 }));
    finishBackfill();
    await flush();
    expect(feedback.showSyncBanner).toHaveBeenLastCalledWith('synced');
  });

  it('載入成功但仍有寫入留在佇列（補傳或刪除失敗）時顯示待同步，下次上線再推送', async () => {
    await bootOfflineWithPending(2);

    db.loadFromRemote.mockResolvedValueOnce({ backfilled: Promise.resolve() });
    await network.emit(true);
    await flush();
    expect(feedback.showSyncBanner).toHaveBeenLastCalledWith('error', { pending: 2 });
    expect(feedback.showSyncBanner).not.toHaveBeenCalledWith('synced');

    await network.emit(false);
    await network.emit(true);
    await flush();
    expect(db.loadFromRemote).toHaveBeenCalledTimes(3);
  });

  it('啟動同步仍在進行時恢復連線，不會同時跑第二個載入，而是等它結束再推送', async () => {
    let finishStartup;
    db.loadFromRemote.mockImplementationOnce(() => new Promise(resolve => { finishStartup = resolve; }));
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();
    expect(db.loadFromRemote).toHaveBeenCalledTimes(1);

    storage.getPendingSyncSummary.mockImplementation(() => ({ total: 1 }));
    await network.emit(false);
    const reconnect = network.emit(true);
    await flush();
    expect(db.loadFromRemote).toHaveBeenCalledTimes(1);

    finishStartup();
    await reconnect;
    await flush();
    expect(db.loadFromRemote).toHaveBeenCalledTimes(2);
  });

  it('連線恢復後的同步仍失敗時，保留佇列並顯示待同步數量', async () => {
    await bootOfflineWithPending(2);

    db.loadFromRemote.mockRejectedValueOnce(new Error('503'));
    await network.emit(true);
    await flush();

    expect(feedback.showSyncBanner).toHaveBeenLastCalledWith('error', { pending: 2 });
  });

  it('啟動同步成功、之後只是網路短暫切換時，不重複拉取', async () => {
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();
    expect(db.loadFromRemote).toHaveBeenCalledTimes(1);

    await network.emit(true);
    await flush();

    expect(db.loadFromRemote).toHaveBeenCalledTimes(1);
  });

  it('離線事件會把之後的上線標記為需要同步', async () => {
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();

    storage.getPendingSyncSummary.mockImplementation(() => ({ total: 1 }));
    await network.emit(false);
    expect(feedback.showSyncBanner).toHaveBeenLastCalledWith('offline', { pending: 1 });

    await network.emit(true);
    await flush();
    expect(db.loadFromRemote).toHaveBeenCalledTimes(2);
  });

  it('沒有登入 session（遊客）時不顯示離線同步提示，也不嘗試推送', async () => {
    seedCachedUser('guest-local');
    auth.getSession.mockResolvedValue(null);
    await import('../../pwa/js/app.js');
    await flush();

    await network.emit(false);
    await network.emit(true);
    await flush();

    expect(feedback.showSyncBanner).not.toHaveBeenCalledWith('offline', expect.anything());
    expect(db.loadFromRemote).not.toHaveBeenCalled();
  });
});

describe('HW-113：day watcher 尚未重設時編輯今日計畫', () => {
  beforeEach(async () => {
    seedCachedUser('owner-a');
    auth.getSession.mockResolvedValue(null);
    await import('../../pwa/js/app.js');
    await flush();
    storage.saveDailyPlan.mockClear();
  });

  afterEach(() => {
    storage.currentDailyPlan.mockImplementation(plan => plan);
  });

  it('記憶體中的計畫已屬於前一天時，新增只存新的任務', async () => {
    const { state } = await import('../../pwa/js/state.js');
    state.dailyPlan = ['yesterday-task'];
    storage.currentDailyPlan.mockImplementation(() => []);

    window.addToDailyPlan('today-task');

    expect(storage.saveDailyPlan).toHaveBeenLastCalledWith(['today-task']);
    expect(state.dailyPlan).toEqual(['today-task']);
  });

  it('移除時同樣不會把前一天的計畫存成今天的', async () => {
    const { state } = await import('../../pwa/js/state.js');
    state.dailyPlan = ['yesterday-a', 'yesterday-b'];
    storage.currentDailyPlan.mockImplementation(() => []);

    window.removeFromDailyPlan('yesterday-a');

    expect(storage.saveDailyPlan).toHaveBeenLastCalledWith([]);
  });

  it('同一天時照常新增', async () => {
    const { state } = await import('../../pwa/js/state.js');
    state.dailyPlan = ['a'];

    window.addToDailyPlan('b');

    expect(storage.saveDailyPlan).toHaveBeenLastCalledWith(['a', 'b']);
  });
});

describe('PRO-014Q S0（A1）：另一個視窗按「還原」', () => {
  // 開發者面板的「還原」刪掉 backup 後，其他視窗記憶體裡仍可能是模擬的 user，
  // 下一次 saveUser() 就會被 upsert 到 profiles。storage 事件只會送到其他視窗，
  // 所以在這裡模擬「別的視窗」送來的事件。app.js 在每個測試都重新 import，
  // 之前的 listener 也會收到事件，因此只斷言有沒有重新載入，不斷言次數。
  let reload;

  beforeEach(async () => {
    reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    seedCachedUser('owner-a');
    auth.getSession.mockResolvedValue(null);
    await import('../../pwa/js/app.js');
    await flush();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const fire = init => window.dispatchEvent(new window.StorageEvent('storage', { storageArea: localStorage, ...init }));

  it('backup 被移除時重新載入，避免把記憶體中的模擬值推上雲', () => {
    fire({ key: 'orbit_dev_backup', oldValue: '{"id":"owner-a"}', newValue: null });
    expect(reload).toHaveBeenCalled();
  });

  it('localStorage 被整個清空時也重新載入', () => {
    fire({ key: null, oldValue: null, newValue: null });
    expect(reload).toHaveBeenCalled();
  });

  it('建立 backup（開始模擬）或其他 key 變動時不重新載入', () => {
    fire({ key: 'orbit_dev_backup', oldValue: null, newValue: '{"id":"owner-a"}' });
    fire({ key: 'yoyo_user', oldValue: '{"id":"owner-a"}', newValue: null });
    fire({ key: 'yoyo_profileSyncPending:owner-a', oldValue: '{}', newValue: null });
    expect(reload).not.toHaveBeenCalled();
  });

  it('HW-112D (b)：另一個分頁寫入了另一個帳號時重新載入（這個視窗的記憶體不能再寫）', () => {
    fire({ key: 'yoyo_user', oldValue: '{"id":"owner-a"}', newValue: '{"id":"owner-b"}' });
    expect(reload).toHaveBeenCalled();
    expect(sessionStorage.getItem('orbit_account_reloaded')).toBe('1');
    sessionStorage.removeItem('orbit_account_reloaded');
  });

  it('sessionStorage 的事件不算', () => {
    fire({ storageArea: sessionStorage, key: null });
    fire({ storageArea: sessionStorage, key: 'orbit_dev_backup', oldValue: '{}', newValue: null });
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('PRO-014Q Q6：遊客有任務但沒有 user', () => {
  fakeTimersForSetup();

  it('進入設定頁重建 profile，而不是開機到無法記錄 Session 的狀態', async () => {
    // 「清除殘留」刪掉了遊客的本機 user（backup 屬於另一個帳號，無法分辨），任務還在。
    cache.user = null;
    cache.tasks = [{ id: 'task-1', name: '閱讀' }];
    auth.getSession.mockResolvedValue(null);
    await import('../../pwa/js/app.js');
    await flush();
    expect(authFlow.showLoginScreen).toHaveBeenCalled();

    window.continueAsGuest();
    await flush();

    expect(document.getElementById('setup-screen').classList.contains('hidden')).toBe(false);
    expect(document.getElementById('main-app').classList.contains('hidden')).toBe(true);
    expect(dayCycle.showDailyReport).not.toHaveBeenCalled();
  });

  it('帳號載入失敗後改用遊客，設定頁不會沿用該帳號的 id（不得蓋掉雲端 profile）', async () => {
    // 已登入的帳號按了「清除殘留」：任務還在、本機 user 被刪；重新載入時遠端拉取失敗，
    // loadAndStart 已記下 session，回到登入畫面。此時選遊客不得建出帶真實 id 的空白 profile。
    cache.user = null;
    cache.tasks = [{ id: 'task-1', name: '閱讀' }];
    auth.getSession.mockImplementation(
      () => new Promise(resolve => { auth.sessionResolve = resolve; }),
    );
    db.loadFromRemote.mockRejectedValueOnce(new Error('offline'));
    await import('../../pwa/js/app.js');
    await flush();
    await auth.callback('SIGNED_IN', sessionFor('owner-a'));
    await flush();
    expect(authFlow.showLoginScreen).toHaveBeenCalled();

    window.continueAsGuest();
    await flush();
    document.getElementById('setup-name').value = '遊客';
    document.getElementById('setup-form').dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );

    expect(storage.saveUser).toHaveBeenCalled();
    const saved = storage.saveUser.mock.lastCall[0];
    expect(saved.name).toBe('遊客');
    expect(saved.id).toBeTruthy();
    expect(saved.id).not.toBe('owner-a');
  });

  it('已登入的新帳號沒有雲端 profile 時，設定頁使用 session 的 id', async () => {
    cache.user = null;
    cache.tasks = [];
    auth.getSession.mockImplementation(
      () => new Promise(resolve => { auth.sessionResolve = resolve; }),
    );
    db.loadFromRemote.mockImplementationOnce(async () => { cache.user = null; cache.tasks = []; });
    await import('../../pwa/js/app.js');
    await flush();
    await auth.callback('SIGNED_IN', sessionFor('owner-new'));
    await flush();

    expect(document.getElementById('setup-screen').classList.contains('hidden')).toBe(false);
    document.getElementById('setup-name').value = '新帳號';
    document.getElementById('setup-form').dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );

    expect(storage.saveUser.mock.lastCall[0].id).toBe('owner-new');
  });

  it('#266 審查：登入帳號自己的設定（有同步標記）照舊沿用自己的資料，不被當成訪客重設', async () => {
    const owner = 'owner-a';
    const markerKey = `yoyo_sessionSyncCutover:v1.21:${encodeURIComponent(owner)}`;
    localStorage.setItem(markerKey, JSON.stringify({ ownerId: owner, completed: true, completedAt: '2026-11-01T00:00:00.000Z' }));
    try {
      cache.user = null;
      cache.tasks = [];
      auth.getSession.mockImplementation(
        () => new Promise(resolve => { auth.sessionResolve = resolve; }),
      );
      db.loadFromRemote.mockImplementationOnce(async () => {
        cache.user = { ...makeUser(owner), totalXP: 700, streakDays: 9 };
        cache.tasks = [];
      });
      await import('../../pwa/js/app.js');
      await flush();
      await auth.callback('SIGNED_IN', sessionFor(owner));
      await flush();
      expect(document.getElementById('setup-screen').classList.contains('hidden')).toBe(false);

      storage.saveUser.mockClear();
      document.getElementById('setup-name').value = 'A';
      document.getElementById('setup-form').dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
      const [[saved]] = storage.saveUser.mock.calls;
      expect(saved).toMatchObject({ id: owner, name: 'A', totalXP: 700, streakDays: 9 });
    } finally {
      localStorage.removeItem(markerKey);
    }
  });

  it('設定頁開著時另一個分頁換了帳號，舊帳號的設定不會用新帳號的資料寫回舊 id', async () => {
    cache.user = null;
    cache.tasks = [];
    auth.getSession.mockImplementation(
      () => new Promise(resolve => { auth.sessionResolve = resolve; }),
    );
    db.loadFromRemote
      .mockImplementationOnce(async () => { cache.user = makeUser('owner-a'); cache.tasks = []; })
      .mockImplementationOnce(async () => { cache.user = makeUser('owner-b'); cache.tasks = []; });
    await import('../../pwa/js/app.js');
    await flush();
    await auth.callback('SIGNED_IN', sessionFor('owner-a'));
    await flush();
    await auth.callback('SIGNED_IN', sessionFor('owner-b'));
    await flush();

    document.getElementById('setup-name').value = 'B';
    document.getElementById('setup-form').dispatchEvent(
      new Event('submit', { bubbles: true, cancelable: true }),
    );

    const savedIds = storage.saveUser.mock.calls.map(([user]) => user.id);
    expect(savedIds).toContain('owner-b');
    expect(savedIds).not.toContain('owner-a');
  });
});

describe('HW-112D：設定頁與另一個分頁（#262 審查）', () => {
  fakeTimersForSetup();

  const submit = () => document.getElementById('setup-form').dispatchEvent(
    new Event('submit', { bubbles: true, cancelable: true }),
  );

  async function openGuestSetup() {
    cache.user = null;
    cache.tasks = [];
    auth.getSession.mockResolvedValue(null);
    await import('../../pwa/js/app.js');
    await flush();
    window.continueAsGuest();
    await flush();
  }

  it('設定頁開了兩次（兩組 listener）時，只有最新的那組動作：存一次、不重新載入', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    try {
      await openGuestSetup();
      window.continueAsGuest();
      await flush();
      storage.saveUser.mockClear();
      document.getElementById('setup-name').value = '訪客';
      submit();
      expect(storage.saveUser).toHaveBeenCalledTimes(1);
      expect(reload).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('帳號載入失敗後改用遊客：快取的是同步過的帳號時，設定頁不沿用它（#264 審查）', async () => {
    const owner = 'owner-b';
    localStorage.setItem(`yoyo_sessionSyncCutover:v1.21:${encodeURIComponent(owner)}`,
      JSON.stringify({ ownerId: owner, completed: true, completedAt: '2026-11-01T00:00:00.000Z' }));
    try {
      cache.user = { ...makeUser(owner), totalXP: 900, streakDays: 12 };
      cache.tasks = [];
      auth.getSession.mockResolvedValue(null);
      await import('../../pwa/js/app.js');
      await flush();
      window.continueAsGuest();
      await flush();
      storage.saveUser.mockClear();
      document.getElementById('setup-name').value = '訪客';
      submit();
      const [[saved]] = storage.saveUser.mock.calls;
      expect(saved.id).not.toBe(owner);
      expect(saved).toMatchObject({ name: '訪客', totalXP: 0, streakDays: 0 });
    } finally {
      localStorage.removeItem(`yoyo_sessionSyncCutover:v1.21:${encodeURIComponent(owner)}`);
    }
  });

  it('遊客自己的本機使用者（沒有同步標記）照舊沿用', async () => {
    cache.user = { ...makeUser('guest-1'), totalXP: 40 };
    cache.tasks = [];
    auth.getSession.mockResolvedValue(null);
    await import('../../pwa/js/app.js');
    await flush();
    window.continueAsGuest();
    await flush();
    storage.saveUser.mockClear();
    document.getElementById('setup-name').value = '訪客';
    submit();
    const [[saved]] = storage.saveUser.mock.calls;
    expect(saved).toMatchObject({ id: 'guest-1', name: '訪客', totalXP: 40 });
  });

  it('選頭像讀取中又重新開啟設定頁：讀完的照片不會蓋回新的預覽（#265 審查）', async () => {
    await openGuestSetup();
    const input = document.getElementById('setup-avatar-input');
    const file = new File([new Uint8Array([137, 80, 78, 71])], 'a.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { configurable: true, value: [file] });
    input.dispatchEvent(new Event('change'));
    window.continueAsGuest(); // opened again before the read finishes
    await new Promise(resolve => { realSetTimeout(resolve, 50); }); // jsdom's FileReader is real
    await flush();
    const preview = document.getElementById('setup-avatar-preview');
    expect(preview.style.backgroundImage).toBe('');
    expect(preview.textContent).toBe('👤');
  });

  it('同步標記的 key 與 storage.js 一致（app.js 不從 storage.js 匯入：INFRA-105）', () => {
    const storageSource = readFileSync('pwa/js/storage.js', 'utf8');
    expect(storageSource).toContain("const SESSION_SYNC_CUTOVER_KEY = 'sessionSyncCutover:v1.21';");
    expect(storageSource).toContain("const PREFIX = 'yoyo_';");
    expect(readFileSync('pwa/js/app.js', 'utf8')).toContain('`yoyo_sessionSyncCutover:v1.21:${encodeURIComponent(String(userId))}`');
  });

  it('另一個分頁登出（已儲存的帳號變成沒有）時重新載入，但不設「切換了帳號」的提示（#265 審查）', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    try {
      cache.user = makeUser('guest-2');
      cache.tasks = [];
      auth.getSession.mockResolvedValue(null);
      await import('../../pwa/js/app.js');
      await flush();
      window.continueAsGuest();
      await flush();
      cache.user = null; // signed out in another tab
      document.getElementById('setup-name').value = '訪客';
      submit();
      expect(reload).toHaveBeenCalled();
      expect(sessionStorage.getItem('orbit_account_reloaded')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('重新開啟設定頁時，前一次選的頭像不會留在預覽裡（#264 審查）', async () => {
    await openGuestSetup();
    const preview = document.getElementById('setup-avatar-preview');
    preview.style.backgroundImage = 'url(data:image/png;base64,AAAA)';
    preview.textContent = '';
    window.continueAsGuest();
    await flush();
    expect(preview.style.backgroundImage).toBe('');
    expect(preview.textContent).toBe('👤');
    expect(document.getElementById('setup-avatar-input').value).toBe('');
  });

  it('訪客設定開著時另一個分頁存入了帳號：送出時重新載入，不把訪客寫進那個帳號', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    try {
      await openGuestSetup();
      cache.user = makeUser('owner-b'); // stored by the other tab
      storage.saveUser.mockClear();
      storage.saveTasks.mockClear();
      document.getElementById('setup-name').value = '訪客';
      submit();
      expect(reload).toHaveBeenCalled();
      expect(storage.saveUser).not.toHaveBeenCalled();
      expect(storage.saveTasks).not.toHaveBeenCalled();
      expect(sessionStorage.getItem('orbit_account_reloaded')).toBe('1'); // said after the reload
      sessionStorage.removeItem('orbit_account_reloaded');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('HW-112C1：遠端同步之後補傳佐證照片', () => {
  it('遠端讀取成功後，在背景送出這個帳號排隊中的照片', async () => {
    proofSync.flushProofSync.mockClear();
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();

    expect(db.loadFromRemote).toHaveBeenCalledWith('owner-a');
    expect(proofSync.flushProofSync).toHaveBeenCalledWith('owner-a');
    expect(db.loadFromRemote.mock.invocationCallOrder[0])
      .toBeLessThan(proofSync.flushProofSync.mock.invocationCallOrder[0]);
  });

  it('HW-112D (c, #263 審查): backfill 的紀錄確認後再送一次（等待紀錄的照片不必等到下次同步）', async () => {
    let finishBackfills;
    const backfilled = new Promise(resolve => { finishBackfills = resolve; });
    db.loadFromRemote.mockImplementationOnce(async () => ({ backfilled }));
    proofSync.flushProofSync.mockClear();
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();
    expect(proofSync.flushProofSync).toHaveBeenCalledTimes(1);
    finishBackfills([undefined]);
    await flush();
    expect(proofSync.flushProofSync).toHaveBeenCalledTimes(2);
    expect(proofSync.flushProofSync).toHaveBeenLastCalledWith('owner-a');
  });

  it('HW-112D (c, #264 審查): 沒有 backfill 時不多送一次', async () => {
    db.loadFromRemote.mockImplementationOnce(async () => ({ backfilled: Promise.resolve([]) }));
    proofSync.flushProofSync.mockClear();
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();
    expect(proofSync.flushProofSync).toHaveBeenCalledTimes(1);
  });

  it('HW-112D (c) / HW-112E: after the flush, the prune and then the sweep get this account\'s stored sessions', async () => {
    proofPrune.pruneDeletedCloudProofs.mockClear();
    proofSweep.sweepOrphanCloudProofs.mockClear();
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();
    expect(proofPrune.pruneDeletedCloudProofs).toHaveBeenCalledWith('owner-a', { sessions: [{ id: 'cached-session' }] });
    expect(proofSweep.sweepOrphanCloudProofs).toHaveBeenCalledWith('owner-a', { sessions: [{ id: 'cached-session' }] });
    expect(proofSync.flushProofSync.mock.invocationCallOrder.at(-1))
      .toBeLessThan(proofPrune.pruneDeletedCloudProofs.mock.invocationCallOrder.at(-1));
    expect(proofPrune.pruneDeletedCloudProofs.mock.invocationCallOrder.at(-1))
      .toBeLessThan(proofSweep.sweepOrphanCloudProofs.mock.invocationCallOrder.at(-1));
  });

  // Its own test: a second boot in one test reuses the imported app.js and
  // runs nothing, so this part never ran before HW-112E.
  it('HW-112D (c) / HW-112E: a storage that cannot list sessions never breaks the sync', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    proofSync.flushProofSync.mockClear();
    proofPrune.pruneDeletedCloudProofs.mockClear();
    proofSweep.sweepOrphanCloudProofs.mockClear();
    await bootWithPendingSession('owner-a');
    storage.getSessions.mockImplementation(() => { throw new Error('broken'); });
    try {
      auth.sessionResolve(sessionFor('owner-a'));
      await flush();
      expect(proofSync.flushProofSync).toHaveBeenCalledWith('owner-a'); // the sync did run
      expect(warn).toHaveBeenCalledWith('Proof photo prune skipped:', expect.any(Error));
      expect(warn).toHaveBeenCalledWith('Proof photo sweep skipped:', expect.any(Error));
      expect(proofPrune.pruneDeletedCloudProofs).not.toHaveBeenCalled();
      expect(proofSweep.sweepOrphanCloudProofs).not.toHaveBeenCalled();
    } finally {
      storage.getSessions.mockImplementation(() => [{ id: 'cached-session' }]);
      warn.mockRestore();
    }
  });

  it('HW-112E: the sweep waits for the prune', async () => {
    let finishPrune;
    proofPrune.pruneDeletedCloudProofs.mockImplementationOnce(() => new Promise(resolve => { finishPrune = resolve; }));
    proofSweep.sweepOrphanCloudProofs.mockClear();
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();
    expect(proofSweep.sweepOrphanCloudProofs).not.toHaveBeenCalled();
    finishPrune(null);
    await flush();
    expect(proofSweep.sweepOrphanCloudProofs).toHaveBeenCalledTimes(1);
  });

  it('遠端讀取失敗（離線）時不送，留到下次同步', async () => {
    proofSync.flushProofSync.mockClear();
    db.loadFromRemote.mockRejectedValueOnce(new Error('offline'));
    await bootWithPendingSession('owner-a');
    auth.sessionResolve(sessionFor('owner-a'));
    await flush();

    expect(proofSync.flushProofSync).not.toHaveBeenCalled();
  });
});
