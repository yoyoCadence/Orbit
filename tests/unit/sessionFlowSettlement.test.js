// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  saveSessions: vi.fn(),
  saveEnergy: vi.fn(),
  saveUser: vi.fn(),
  recordXpEvent: vi.fn(),
  settleSessionDeletion: vi.fn(),
  deleteSession: vi.fn(),
  renderPage: vi.fn(),
  showToast: vi.fn(),
  showProofSheet: vi.fn(),
  storedUser: null,
  // BUG-257: the stored list energy is worked out from; this page's here.
  storedSessions: () => [],
}));

vi.mock('../../pwa/js/storage.js', () => ({
  storage: {
    saveSessions: mocks.saveSessions,
    saveEnergy: mocks.saveEnergy,
    saveUser: mocks.saveUser,
    recordXpEvent: mocks.recordXpEvent,
    settleSessionDeletion: mocks.settleSessionDeletion,
    getUser: () => mocks.storedUser,
    getSessions: () => mocks.storedSessions(),
  },
  db: { deleteSession: mocks.deleteSession },
}));
vi.mock('../../pwa/js/router.js', () => ({
  renderPage: mocks.renderPage,
  currentHash: () => 'home',
}));
vi.mock('../../pwa/js/ui/feedback.js', () => ({
  showToast: mocks.showToast,
  showXPFloat: vi.fn(),
  showLevelUp: vi.fn(),
}));
vi.mock('../../pwa/js/ui/header.js', () => ({ updateHeader: vi.fn() }));
vi.mock('../../pwa/js/ui/proofSheet.js', () => ({ showProofSheet: mocks.showProofSheet }));
vi.mock('../../pwa/js/platform/haptics.js', () => ({ haptic: vi.fn() }));

import { state } from '../../pwa/js/state.js';
import { commitSession, submitFocusResult } from '../../pwa/js/sessionFlow.js';
import { loadSessionDeletionLog, recordSessionDeletionLocalSettled } from '../../pwa/js/platform/sessionDeletionLog.js';
import { setPersonalSpaceRuntime } from '../../pwa/js/personalSpace/v2/featureFlag.js';
import { loadPersonalSpaceV2State } from '../../pwa/js/personalSpace/v2/store.js';
import { listActiveRewards } from '../../pwa/js/personalSpace/v2/rewardLedger.js';

function session(overrides = {}) {
  return {
    id: 'session-1',
    taskId: 'task-1',
    taskName: 'Deep work',
    date: '2026-07-17',
    completedAt: '2026-07-17T02:00:00.000Z',
    durationMinutes: 25,
    result: 'complete',
    finalXP: 0,
    energyCost: 0,
    energyGain: 0,
    impactType: 'task',
    taskNature: 'growth',
    value: 'A',
    resistance: 1,
    ...overrides,
  };
}

describe('session settlement safety', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    // As storage's: settled now (its XP event stored).
    mocks.settleSessionDeletion.mockImplementation((ownerId, sessionId, settledAt) => {
      recordSessionDeletionLocalSettled(ownerId, sessionId, settledAt);
      return true;
    });
    state.user = { id: 'owner-1', totalXP: 0 };
    mocks.storedUser = state.user;
    state.sessions = [];
    state.energy = { currentEnergy: 100, maxEnergy: 100, lastResetDate: '' };
    mocks.storedSessions = () => state.sessions;
    globalThis.confirm = vi.fn(() => true);
  });

  it('HW-112D (b): another tab switched the stored account: nothing is committed or undone here', () => {
    mocks.storedUser = { id: 'owner-2' };
    expect(commitSession(session({ finalXP: 30, energyCost: 10 }))).toBe(false);
    expect(state.sessions).toEqual([]);
    expect(state.user.totalXP).toBe(0);
    expect(state.energy.currentEnergy).toBe(100);
    expect(mocks.saveSessions).not.toHaveBeenCalled();
    expect(mocks.saveEnergy).not.toHaveBeenCalled();
    expect(mocks.saveUser).not.toHaveBeenCalled();
    expect(mocks.showToast).toHaveBeenCalledWith('另一個分頁已切換帳號，這筆變更沒有儲存；請重新整理這個頁面');

    state.sessions = [session({ finalXP: 30 })];
    state.user.totalXP = 30;
    expect(window.deleteSession('session-1')).toBe(false);
    expect(state.sessions).toHaveLength(1);
    expect(state.user.totalXP).toBe(30);
    expect(mocks.saveSessions).not.toHaveBeenCalled();
    expect(loadSessionDeletionLog('owner-1')).toEqual({});
  });

  it('BUG-205: the tour\'s practice task is saved but offered no proof photo (it would cover the tour\'s next steps)', () => {
    vi.useFakeTimers();
    try {
      const practice = {
        id: 'tour-task', name: '完成你的第一個任務', category: 'instant', impactType: 'task', taskNature: 'maintenance',
        value: 'B', difficulty: 0.4, resistance: 1, dailyXpCap: 1, cooldownMinutes: 0, minEffectiveMinutes: 0,
        isTutorial: true,
      };
      state.tasks = [practice];
      window.completeInstant('tour-task');
      vi.advanceTimersByTime(1000);
      expect(state.sessions).toHaveLength(1);
      expect(mocks.showProofSheet).not.toHaveBeenCalled();

      // Rebuilt without the flag (an edit drops it, BUG-150): still the tour's.
      state.tasks = [{ ...practice, isTutorial: undefined }];
      state.sessions = [];
      window.completeInstant('tour-task');
      vi.advanceTimersByTime(1000);
      expect(state.sessions).toHaveLength(1);
      expect(mocks.showProofSheet).not.toHaveBeenCalled();

      // Flagged under another id.
      state.tasks = [{ ...practice, id: 'task-practice' }];
      state.sessions = [];
      window.completeInstant('task-practice');
      vi.advanceTimersByTime(1000);
      expect(mocks.showProofSheet).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('HW-112D (b): a session that was not saved is not offered a proof photo (#262 Codex P2)', () => {
    vi.useFakeTimers();
    try {
      state.tasks = [{
        id: 'task-instant', name: '喝水', category: 'instant', impactType: 'task', taskNature: 'maintenance',
        value: 'B', difficulty: 0.4, resistance: 1, dailyXpCap: 100, cooldownMinutes: 0, minEffectiveMinutes: 0,
      }];
      mocks.storedUser = { id: 'owner-2' };
      window.completeInstant('task-instant');
      vi.advanceTimersByTime(1000);
      expect(state.sessions).toEqual([]);
      expect(mocks.showProofSheet).not.toHaveBeenCalled();

      mocks.storedUser = state.user;
      window.completeInstant('task-instant');
      vi.advanceTimersByTime(1000);
      expect(state.sessions).toHaveLength(1);
      expect(mocks.showProofSheet).toHaveBeenCalledTimes(1);

      // A focus session too (submitFocusResult).
      state.tasks.push({ ...state.tasks[0], id: 'task-focus', name: '深度學習', category: 'focus', minEffectiveMinutes: 1 });
      mocks.storedUser = { id: 'owner-2' };
      submitFocusResult('task-focus', 30 * 60, 'complete', 30);
      vi.advanceTimersByTime(1000);
      expect(state.sessions).toHaveLength(1);
      expect(mocks.showProofSheet).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('BUG-131: a B task left at a cap of 0 still earns XP, up to B\'s 100 a day', () => {
    vi.useFakeTimers();
    try {
      const task = {
        id: 'task-stuck', name: '整理房間', category: 'instant', impactType: 'task', taskNature: 'maintenance',
        value: 'B', difficulty: 0.4, resistance: 1, dailyXpCap: 0, cooldownMinutes: 0, minEffectiveMinutes: 0,
      };
      state.tasks = [task];
      window.completeInstant('task-stuck');
      vi.advanceTimersByTime(1000);
      expect(state.sessions).toHaveLength(1);
      expect(state.sessions[0].finalXP).toBeGreaterThan(5);
      // B's 100 a day: with 95 already earned today, the next one gets 5.
      state.sessions[0].finalXP = 95;
      window.completeInstant('task-stuck');
      vi.advanceTimersByTime(1000);
      expect(state.sessions.filter(s => s.taskId === 'task-stuck').map(s => s.finalXP).sort((a, b) => a - b)).toEqual([5, 95]);
      // A custom cap is still a cap.
      state.tasks = [{ ...task, id: 'task-capped', dailyXpCap: 1 }];
      window.completeInstant('task-capped');
      vi.advanceTimersByTime(1000);
      expect(state.sessions.find(s => s.taskId === 'task-capped').finalXP).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('HW-112D (b): its own account: saves name the owner the data belongs to', () => {
    expect(commitSession(session({ finalXP: 5 }))).toBe(true);
    expect(mocks.saveSessions).toHaveBeenCalledWith(state.sessions, 'owner-1');
    expect(mocks.saveEnergy).toHaveBeenCalledWith(state.energy, 'owner-1');
  });

  it('rejects a duplicate Session id before changing XP, Energy, or storage', () => {
    state.sessions = [session()];

    expect(commitSession(session({ finalXP: 99, energyCost: 20 }))).toBe(false);
    expect(state.user.totalXP).toBe(0);
    expect(state.energy.currentEnergy).toBe(100);
    expect(mocks.saveSessions).not.toHaveBeenCalled();
  });

  it('reverses only the Energy delta actually applied at clamp boundaries', async () => {
    state.energy.currentEnergy = 3;
    mocks.deleteSession.mockResolvedValue(false);

    expect(commitSession(session({ energyCost: 10 }))).toBe(true);
    expect(state.energy.currentEnergy).toBe(0);
    expect(state.sessions[0]._energyDeltaApplied).toBe(-3);

    window.deleteSession('session-1');
    await Promise.resolve();
    expect(state.energy.currentEnergy).toBe(3);

    state.sessions = [];
    state.energy.currentEnergy = 97;
    expect(commitSession(session({ id: 'gain-session', energyGain: 10 }))).toBe(true);
    expect(state.energy.currentEnergy).toBe(100);
    expect(state.sessions[0]._energyDeltaApplied).toBe(3);

    window.deleteSession('gain-session');
    await Promise.resolve();
    expect(state.energy.currentEnergy).toBe(97);
  });

  it('does not mutate the Session when its deletion tombstone cannot be persisted', () => {
    state.sessions = [session()];
    const setItem = vi.spyOn(globalThis.Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new globalThis.DOMException('Storage quota exceeded', 'QuotaExceededError');
      });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      expect(window.deleteSession('session-1')).toBe(false);
    } finally {
      setItem.mockRestore();
      warn.mockRestore();
    }

    expect(state.sessions).toHaveLength(1);
    expect(mocks.saveSessions).not.toHaveBeenCalled();
    expect(mocks.deleteSession).not.toHaveBeenCalled();
  });

  it('writes a durable deletion tombstone when cloud deletion is not confirmed', async () => {
    state.sessions = [session()];
    mocks.deleteSession.mockResolvedValue(false);

    window.deleteSession('session-1');
    await Promise.resolve();

    expect(state.sessions).toEqual([]);
    expect(loadSessionDeletionLog('owner-1')['session-1']).toBeTruthy();
  });

  it('clears the sync tombstone only after cloud deletion succeeds', async () => {
    state.sessions = [session()];
    mocks.deleteSession.mockResolvedValue(true);

    window.deleteSession('session-1');

    await vi.waitFor(() => {
      expect(loadSessionDeletionLog('owner-1')).toEqual({});
    });
  });

  it('keeps remote confirmation durable when the V2 tombstone write fails', async () => {
    state.sessions = [session()];
    mocks.deleteSession.mockResolvedValue(true);
    const originalSetItem = globalThis.Storage.prototype.setItem;
    const setItem = vi.spyOn(globalThis.Storage.prototype, 'setItem')
      .mockImplementation(function (key, value) {
        if (String(key).endsWith('personal-space-state-v2:owner-1')) {
          throw new globalThis.DOMException('Storage quota exceeded', 'QuotaExceededError');
        }
        return originalSetItem.call(this, key, value);
      });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      window.deleteSession('session-1');
      await vi.waitFor(() => {
        expect(loadSessionDeletionLog('owner-1')['session-1']?.remoteConfirmedAt).toBeTruthy();
      });
    } finally {
      setItem.mockRestore();
      warn.mockRestore();
    }
  });

  it('BUG-207C: commit and undo record the XP as events, the undo in its deletion log too', () => {
    state.user.totalXP = 500;
    expect(commitSession(session({ finalXP: 40 }))).toBe(true);
    expect(mocks.recordXpEvent).toHaveBeenCalledWith('owner-1', 'session:session-1', 40);
    // The event is recorded before the save that sends it.
    expect(mocks.recordXpEvent.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.saveUser.mock.invocationCallOrder.at(-1));
    expect(state.user.totalXP).toBe(540);

    window.deleteSession('session-1');
    expect(mocks.recordXpEvent).toHaveBeenLastCalledWith('owner-1', 'undo:session-1', -40);
    expect(mocks.recordXpEvent.mock.invocationCallOrder.at(-1))
      .toBeLessThan(mocks.saveUser.mock.invocationCallOrder.at(-1));
    expect(state.user.totalXP).toBe(500);
    // Settled here: its targets (and xpDelta) went with it (BUG-244).
    expect(loadSessionDeletionLog('owner-1')['session-1']).toMatchObject({
      localSettledAt: expect.any(String), recovery: null,
    });
    // #379 review: by storage, which waits while its event is only in memory;
    // after the save that sends it.
    expect(mocks.settleSessionDeletion).toHaveBeenCalledWith('owner-1', 'session-1', expect.any(String), { sessionsStored: true });
    expect(mocks.settleSessionDeletion.mock.invocationCallOrder[0])
      .toBeGreaterThan(mocks.recordXpEvent.mock.invocationCallOrder.at(-1));
  });

  it('#379 review: an undo whose XP event is only in memory stays unsettled (a reload replays it)', () => {
    mocks.settleSessionDeletion.mockReturnValue(false);
    state.user.totalXP = 540;
    state.sessions = [session({ finalXP: 40 })];
    window.deleteSession('session-1');
    expect(loadSessionDeletionLog('owner-1')['session-1']).toMatchObject({
      localSettledAt: null, recovery: { targetTotalXP: 500, xpDelta: -40 },
    });
  });

  it('BUG-207C: the undo takes the session\'s XP off, though this device\'s total stops at 0', () => {
    state.user.totalXP = 10;
    state.sessions = [session({ finalXP: 40 })];
    window.deleteSession('session-1');
    expect(state.user.totalXP).toBe(0);
    // The server's total may hold other devices' gains: it takes off all 40.
    expect(mocks.recordXpEvent).toHaveBeenCalledWith('owner-1', 'undo:session-1', -40);
  });

  it('BUG-207C: no event when the commit or undo is refused (another tab switched the account)', () => {
    mocks.storedUser = { id: 'owner-2' };
    expect(commitSession(session({ finalXP: 40 }))).toBe(false);
    state.sessions = [session({ id: 'session-2', finalXP: 40 })];
    window.deleteSession('session-2');
    expect(mocks.recordXpEvent).not.toHaveBeenCalled();
  });

  it('settles and reverses the real V2 ledger through commit and undo', async () => {
    setPersonalSpaceRuntime('v2');
    mocks.deleteSession.mockResolvedValue(false);

    expect(commitSession(session())).toBe(true);
    let v2State = loadPersonalSpaceV2State('owner-1');
    expect(listActiveRewards(v2State.rewardLedger, v2State.rewardTombstones))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ rewardType: 'gold', amount: 100 }),
        expect.objectContaining({ rewardType: 'project_progress', amount: 25 }),
      ]));

    window.deleteSession('session-1');
    await Promise.resolve();
    v2State = loadPersonalSpaceV2State('owner-1');
    expect(listActiveRewards(v2State.rewardLedger, v2State.rewardTombstones)).toEqual([]);
    expect(v2State.rewardTombstones.some(entry => entry.sourceId === 'session-1')).toBe(true);
  });
});
