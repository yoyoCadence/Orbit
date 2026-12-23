// @vitest-environment jsdom
/**
 * sessionFlowRules.test.js — the settlement rules in sessionFlow.js (TEST-030)
 * 環境：jsdom
 *
 * sessionFlowSettlement.test.js covers the safety of commit and undo (another
 * tab's account, duplicates, the deletion log and the V2 ledger). Here: the
 * rules a completion goes through — 3 completions of a task a day, the B-class
 * daily XP cap, energy for instant recovery and entertainment, the focus time
 * multiplier, an invalid focus session — the feedback after a commit (XP
 * label, haptic, level-up 600 ms later, the badge), and undo for Sessions
 * saved before exact Energy deltas, signed out, and with the later checkpoints
 * failing. Expected values come from the real engine.js, so these tests pin
 * how sessionFlow combines the rules, not the formulas.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const TODAY = '2026-07-17';
const YESTERDAY = '2026-07-16';

const mocks = vi.hoisted(() => ({
  storedUser: null,
  // BUG-257: the stored list energy is worked out from; this page's here.
  storedSessions: () => [],
  saveSessions: vi.fn(),
  saveEnergy: vi.fn(),
  saveUser: vi.fn(),
  recordXpEvent: vi.fn(),
  deleteSession: vi.fn(() => Promise.resolve(false)),
  renderPage: vi.fn(),
  showToast: vi.fn(),
  showXPFloat: vi.fn(),
  showLevelUp: vi.fn(),
  updateHeader: vi.fn(),
  showProofSheet: vi.fn(),
  haptic: vi.fn(),
  proofSessionDeleted: vi.fn(),
  hasStoredSession: vi.fn(() => true),
  v2Enabled: vi.fn(() => false),
  reconcile: vi.fn(() => ({ persisted: true })),
  log: {
    clearSessionDeletion: vi.fn(() => true),
    recordSessionDeletion: vi.fn(),
    recordSessionDeletionAttempt: vi.fn(),
    recordSessionDeletionLocalSettled: vi.fn(),
    recordSessionDeletionRemoteConfirmed: vi.fn(),
    recordSessionDeletionTargetsApplied: vi.fn(),
  },
}));

vi.mock('../../pwa/js/storage.js', () => ({
  storage: {
    saveSessions: mocks.saveSessions,
    saveEnergy: mocks.saveEnergy,
    saveUser: mocks.saveUser,
    recordXpEvent: mocks.recordXpEvent,
    // As storage's, its XP event stored: settled now (in the log), unless
    // the list could not be stored (#380 review).
    settleSessionDeletion: (ownerId, sessionId, settledAt, { sessionsStored = true } = {}) => {
      if (!sessionsStored) {
        mocks.log.recordSessionDeletionTargetsApplied(ownerId, sessionId);
        return false;
      }
      mocks.log.recordSessionDeletionLocalSettled(ownerId, sessionId, settledAt);
      return true;
    },
    getUser: () => mocks.storedUser,
    getSessions: () => mocks.storedSessions(),
  },
  db: { deleteSession: mocks.deleteSession },
}));
vi.mock('../../pwa/js/dayCycle.js', () => ({ eToday: () => TODAY }));
vi.mock('../../pwa/js/router.js', () => ({ renderPage: mocks.renderPage, currentHash: () => 'home' }));
vi.mock('../../pwa/js/ui/feedback.js', () => ({
  showToast: mocks.showToast,
  showXPFloat: mocks.showXPFloat,
  showLevelUp: mocks.showLevelUp,
}));
vi.mock('../../pwa/js/ui/header.js', () => ({ updateHeader: mocks.updateHeader }));
vi.mock('../../pwa/js/ui/proofSheet.js', () => ({ showProofSheet: mocks.showProofSheet }));
vi.mock('../../pwa/js/platform/haptics.js', () => ({ haptic: mocks.haptic }));
vi.mock('../../pwa/js/platform/proofSync.js', () => ({ proofSessionDeleted: mocks.proofSessionDeleted }));
vi.mock('../../pwa/js/sessionPresence.js', () => ({ hasStoredSession: mocks.hasStoredSession }));
vi.mock('../../pwa/js/platform/sessionDeletionLog.js', () => mocks.log);
vi.mock('../../pwa/js/personalSpace/v2/featureFlag.js', () => ({ isPersonalSpaceV2Enabled: mocks.v2Enabled }));
vi.mock('../../pwa/js/personalSpace/v2/controller.js', () => ({ reconcileAndSavePersonalSpaceV2: mocks.reconcile }));

import { state } from '../../pwa/js/state.js';
import {
  calcBaseXP, calcFinalXP, calcEnergyCost, calcEnergyGain, getLevelInfo,
} from '../../pwa/js/engine.js';
import { getDisplayTitle } from '../../pwa/js/leveling.js';
import { commitSession, setBadgeUpdater, submitFocusResult } from '../../pwa/js/sessionFlow.js';

function task(overrides = {}) {
  return {
    id: 'task-a', name: '讀書', category: 'focus', impactType: 'task', taskNature: 'growth',
    value: 'A', difficulty: 0.4, resistance: 1, dailyXpCap: 100, cooldownMinutes: 0, minEffectiveMinutes: 0,
    ...overrides,
  };
}

/** A Session already saved, as the rules read it (only the fields they use). */
function saved(overrides = {}) {
  return {
    id: `s-${Math.random().toString(36).slice(2)}`, taskId: 'task-a', taskName: '讀書', date: TODAY,
    result: 'complete', finalXP: 10, isProductiveXP: true, impactType: 'task',
    durationMinutes: 0, energyCost: 0, energyGain: 0, ...overrides,
  };
}

const last = () => state.sessions[state.sessions.length - 1];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  vi.setSystemTime(new Date('2026-07-17T10:00:00Z'));
  // Reset, not just clear: a *Once value a failing test did not use must not
  // reach the next test (#322 review). vitest 5's reset restores each
  // vi.fn(impl) default itself; they are set again below to keep them in view.
  vi.resetAllMocks();
  mocks.deleteSession.mockImplementation(() => Promise.resolve(false));
  mocks.hasStoredSession.mockReturnValue(true);
  mocks.v2Enabled.mockReturnValue(false);
  mocks.reconcile.mockReturnValue({ persisted: true });
  state.user = { id: 'owner-1', totalXP: 0, streakDays: 0 };
  mocks.storedUser = state.user;
  state.tasks = [];
  state.sessions = [];
  // BUG-257: no morning reset yet, so the energy rules here are applied to
  // the number in memory. After one, energy is worked out from the sessions
  // (bug257-energy-from-sessions.test.js).
  state.energy = { currentEnergy: 50, maxEnergy: 100, lastResetDate: '' };
  mocks.storedSessions = () => state.sessions;
  globalThis.confirm = vi.fn(() => true);
  setBadgeUpdater(() => {});
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

// ─── Instant completion ─────────────────────────────────────────────────────

describe('completeInstant', () => {
  it('does nothing for a task that is not there, or without a user', () => {
    state.tasks = [task()];
    window.completeInstant('missing');
    state.user = null;
    window.completeInstant('task-a');
    expect(state.sessions).toEqual([]);
    expect(mocks.saveSessions).not.toHaveBeenCalled();
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('stops at 3 completions of a task a day; invalid ones, other days and other tasks do not count', () => {
    state.tasks = [task()];
    state.sessions = [
      saved(), saved(),
      saved({ result: 'invalid', finalXP: 0, isProductiveXP: false }),
      saved({ date: YESTERDAY }),
      saved({ taskId: 'task-b' }),
    ];
    window.completeInstant('task-a');                       // the 3rd today
    expect(state.sessions).toHaveLength(6);
    expect(last()).toMatchObject({ taskId: 'task-a', date: TODAY, result: 'instant' });

    window.completeInstant('task-a');                       // a 4th: refused
    expect(state.sessions).toHaveLength(6);
    expect(mocks.showToast).toHaveBeenCalledWith('今日此任務已達上限（3次）');
  });

  it('a B task gets only what is left of its daily cap, then nothing (and that one is not productive)', () => {
    const b = task({ id: 'task-b', value: 'B', dailyXpCap: 50 });
    const full = calcFinalXP(calcBaseXP(b), 'instant', 0);
    expect(full).toBeGreaterThan(3);                        // so "what is left" is the smaller one
    state.tasks = [b];
    state.sessions = [
      saved({ taskId: 'task-b', finalXP: 47 }),
      // Not counted: unproductive XP today (an invalid session, which is not
      // one of the 3 a day either), and yesterday's.
      saved({ taskId: 'task-b', finalXP: 30, result: 'invalid', isProductiveXP: false }),
      saved({ taskId: 'task-b', finalXP: 30, date: YESTERDAY }),
    ];

    window.completeInstant('task-b');
    expect(last().finalXP).toBe(3);
    expect(last().isProductiveXP).toBe(true);
    expect(state.user.totalXP).toBe(3);
    expect(mocks.showXPFloat).toHaveBeenLastCalledWith('+3 XP');

    window.completeInstant('task-b');
    expect(last().finalXP).toBe(0);
    expect(last().isProductiveXP).toBe(false);
    expect(state.user.totalXP).toBe(3);
    expect(mocks.showXPFloat).toHaveBeenLastCalledWith('完成');
  });

  it('a task that is not B is not capped', () => {
    const a = task();
    state.tasks = [a];
    state.sessions = [saved({ finalXP: 500 })];
    window.completeInstant('task-a');
    expect(last().finalXP).toBe(calcFinalXP(calcBaseXP(a), 'instant', 0));
    expect(last().energyCost).toBe(calcEnergyCost(a));
    expect(last().energyGain).toBe(0);
  });

  it('instant recovery gains energy as for 15 minutes; entertainment counts only today\'s entertainment before it', () => {
    const rest = task({ id: 'rest', name: '散步', impactType: 'recovery', value: 'B' });
    const fun = task({ id: 'fun', name: '看電影', impactType: 'entertainment', value: 'C' });
    state.tasks = [rest, fun];
    state.sessions = [
      saved({ taskId: 'x', impactType: 'entertainment', durationMinutes: 30 }),          // today
      saved({ taskId: 'x', impactType: 'entertainment', durationMinutes: 100, date: YESTERDAY }),
      saved({ taskId: 'x', impactType: 'task', durationMinutes: 100 }),                 // not entertainment
    ];
    // More than 60 minutes of entertainment lowers its gain: today's 30 do
    // not, but counting yesterday's or the task's would.
    expect(calcEnergyGain(fun, 15, 30)).not.toBe(calcEnergyGain(fun, 15, 130));

    window.completeInstant('rest');
    expect(last()).toMatchObject({ energyGain: calcEnergyGain(rest, 15, 30), energyCost: 0, finalXP: 0 });
    expect(mocks.showXPFloat).toHaveBeenLastCalledWith(`+${calcEnergyGain(rest, 15, 30)} ⚡`);
    expect(state.energy.currentEnergy).toBe(50 + calcEnergyGain(rest, 15, 30));

    window.completeInstant('fun');
    expect(last().energyGain).toBe(calcEnergyGain(fun, 15, 30));

    // Today's do count: past 60 minutes the gain is lower (#322 review).
    state.sessions.push(saved({ taskId: 'x', impactType: 'entertainment', durationMinutes: 40 }));
    expect(calcEnergyGain(fun, 15, 70)).not.toBe(calcEnergyGain(fun, 15, 0));
    window.completeInstant('fun');
    expect(last().energyGain).toBe(calcEnergyGain(fun, 15, 70));
  });

  it('the streak bonus applies (10 days: ×1.04)', () => {
    const a = task({ difficulty: 1, resistance: 1.4 });
    state.tasks = [a];
    state.user.streakDays = 10;
    const base = calcBaseXP(a);
    expect(calcFinalXP(base, 'instant', 10)).not.toBe(calcFinalXP(base, 'instant', 0));
    window.completeInstant('task-a');
    expect(last().finalXP).toBe(calcFinalXP(base, 'instant', 10));
  });

  it('records the task\'s emoji and icon (or the defaults) on the Session', () => {
    state.tasks = [task({ emoji: '📚', iconImg: 'data:image/png;base64,AA' }), task({ id: 'plain' })];
    window.completeInstant('task-a');
    expect(last()).toMatchObject({ taskEmoji: '📚', taskIconImg: 'data:image/png;base64,AA' });
    window.completeInstant('plain');
    expect(last()).toMatchObject({ taskEmoji: '🎯', taskIconImg: null });
  });

  it('energy never goes above the maximum, nor below 0', () => {
    state.tasks = [task({ id: 'rest', impactType: 'recovery', value: 'B' }), task({ value: 'S', difficulty: 1, resistance: 1.4 })];
    state.energy.currentEnergy = 99;
    window.completeInstant('rest');
    expect(state.energy.currentEnergy).toBe(100);
    expect(last()._energyDeltaApplied).toBe(1);

    state.energy.currentEnergy = 2;
    window.completeInstant('task-a');
    expect(last().energyCost).toBeGreaterThan(2);
    expect(state.energy.currentEnergy).toBe(0);
    expect(last()._energyDeltaApplied).toBe(-2);
  });
});

// ─── Focus sessions ─────────────────────────────────────────────────────────

describe('submitFocusResult', () => {
  it('does nothing for a task that is not there, or without a user', () => {
    state.tasks = [task()];
    submitFocusResult('missing', 600, 'complete', 10);
    state.user = null;
    submitFocusResult('task-a', 600, 'complete', 10);
    expect(state.sessions).toEqual([]);
  });

  it('scales XP with the minutes (difficulty 0.4: 5 effective minutes), up to 4 times', () => {
    const a = task();
    state.tasks = [a];
    const base = calcFinalXP(calcBaseXP(a), 'complete', 0);

    submitFocusResult('task-a', 600, 'complete', 10);
    expect(last().finalXP).toBe(Math.round(base * 2));

    submitFocusResult('task-a', 3600, 'complete', 60);       // 12 × would be more: 4 ×
    expect(last().finalXP).toBe(Math.round(base * 4));
  });

  it('a B task\'s cap applies after the time multiplier', () => {
    const b = task({ id: 'task-b', value: 'B', dailyXpCap: 20 });
    state.tasks = [b];
    expect(Math.round(calcFinalXP(calcBaseXP(b), 'complete', 0) * 4)).toBeGreaterThan(20);
    submitFocusResult('task-b', 3600, 'complete', 60);
    expect(last().finalXP).toBe(20);
  });

  it('an invalid session: no time multiplier, no energy cost, not productive, and no proof photo', () => {
    const a = task();
    state.tasks = [a];
    submitFocusResult('task-a', 600, 'invalid', 10);
    expect(last()).toMatchObject({
      result: 'invalid',
      finalXP: calcFinalXP(calcBaseXP(a), 'invalid', 0),
      energyCost: 0,
      isProductiveXP: false,
    });
    expect(state.energy.currentEnergy).toBe(50);
    expect(mocks.showXPFloat).toHaveBeenLastCalledWith('無效 0 XP');
    expect(mocks.haptic).toHaveBeenLastCalledWith('warning');
    vi.advanceTimersByTime(1000);
    expect(mocks.showProofSheet).not.toHaveBeenCalled();
  });

  it('recovery: no time multiplier; energy for the minutes it took', () => {
    const rest = task({ id: 'rest', name: '冥想', impactType: 'recovery', value: 'B' });
    state.tasks = [rest];
    submitFocusResult('rest', 1800, 'complete', 30);
    expect(last()).toMatchObject({ finalXP: 0, energyCost: 0, energyGain: calcEnergyGain(rest, 30, 0) });
  });

  it('records when it started (from the seconds it ran) and its note, then offers a proof photo 700 ms later', () => {
    state.tasks = [task()];
    submitFocusResult('task-a', 1500, 'partial', 25, '第三章');
    expect(last()).toMatchObject({
      startedAt: '2026-07-17T09:35:00.000Z',
      completedAt: '2026-07-17T10:00:00.000Z',
      durationMinutes: 25,
      result: 'partial',
      note: '第三章',
    });
    expect(mocks.haptic).toHaveBeenLastCalledWith('taskComplete');
    vi.advanceTimersByTime(699);
    expect(mocks.showProofSheet).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(mocks.showProofSheet).toHaveBeenCalledWith(last().id, '讀書');
  });

  it('a session without a note has no note field', () => {
    state.tasks = [task()];
    submitFocusResult('task-a', 600, 'complete', 10);
    expect(last()).not.toHaveProperty('note');
  });

  it('the streak bonus applies before the time multiplier', () => {
    const a = task({ difficulty: 1, resistance: 1.4 });
    state.tasks = [a];
    state.user.streakDays = 30;
    const base = calcBaseXP(a);
    expect(calcFinalXP(base, 'complete', 30)).not.toBe(calcFinalXP(base, 'complete', 0));
    submitFocusResult('task-a', 3000, 'complete', 50);          // 25 effective minutes: × 2
    expect(last().finalXP).toBe(Math.round(calcFinalXP(base, 'complete', 30) * 2));
  });

  it('the whole Session record: the daily report, rewards, export and the database read these fields', () => {
    const s = task({ id: 't-full', name: '寫作', value: 'S', difficulty: 0.7, resistance: 1.2, taskNature: 'growth' });
    state.tasks = [s];
    submitFocusResult('t-full', 1800, 'complete', 30);
    const cost = calcEnergyCost(s);
    expect(last()).toEqual({
      id: expect.any(String),
      taskId: 't-full',
      taskName: '寫作',
      taskEmoji: '🎯',
      taskIconImg: null,
      date: TODAY,
      startedAt: '2026-07-17T09:30:00.000Z',
      completedAt: '2026-07-17T10:00:00.000Z',
      durationMinutes: 30,
      result: 'complete',
      baseXP: calcBaseXP(s),
      // difficulty 0.7: 15 effective minutes, so 30 minutes are × 2
      finalXP: Math.round(calcFinalXP(calcBaseXP(s), 'complete', 0) * 2),
      energyCost: cost,
      energyGain: 0,
      streakMultiplier: 1,
      impactType: 'task',
      taskNature: 'growth',
      value: 'S',
      resistance: 1.2,
      isProductiveXP: true,
      _energyDeltaApplied: -cost,
    });
  });
});

// ─── After a commit ─────────────────────────────────────────────────────────

describe('after a commit', () => {
  it('a new level is shown 600 ms later, with its title', () => {
    let threshold = 1;
    while (getLevelInfo(threshold).level < 2) threshold += 1;
    state.user.totalXP = threshold - 1;
    expect(commitSession(saved({ id: 'level-up', finalXP: 1 }))).toBe(true);
    vi.advanceTimersByTime(599);
    expect(mocks.showLevelUp).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(mocks.haptic).toHaveBeenCalledWith('levelUp');
    expect(mocks.showLevelUp).toHaveBeenCalledWith(2, getDisplayTitle(2, state.user));
  });

  it('no level-up when the level stays the same', () => {
    expect(commitSession(saved({ id: 'small', finalXP: 1 }))).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(mocks.showLevelUp).not.toHaveBeenCalled();
  });

  it('the badge updater app.js sets runs after each commit and undo', () => {
    const badge = vi.fn();
    setBadgeUpdater(badge);
    commitSession(saved({ id: 'one' }));
    expect(badge).toHaveBeenCalledTimes(1);
    window.deleteSession('one');
    expect(badge).toHaveBeenCalledTimes(2);
  });

  it('missing energy numbers count as 0 now and 100 at most', () => {
    state.energy = { currentEnergy: undefined, maxEnergy: undefined };
    commitSession(saved({ id: 'small', impactType: 'recovery', finalXP: 0, energyGain: 30 }));
    expect(state.energy.currentEnergy).toBe(30);             // from 0 (#322 review)

    state.energy.maxEnergy = undefined;
    commitSession(saved({ id: 'large', impactType: 'recovery', finalXP: 0, energyGain: 150 }));
    expect(state.energy.currentEnergy).toBe(100);
  });
});

// ─── Undo ───────────────────────────────────────────────────────────────────

describe('deleteSession', () => {
  it('nothing happens for a Session that is not there, or when the confirmation is cancelled', () => {
    state.sessions = [saved({ id: 'keep', finalXP: 30 })];
    state.user.totalXP = 30;
    expect(window.deleteSession('missing')).toBeUndefined();
    globalThis.confirm = vi.fn(() => false);
    expect(window.deleteSession('keep')).toBeUndefined();
    expect(state.sessions).toHaveLength(1);
    expect(state.user.totalXP).toBe(30);
    expect(mocks.log.recordSessionDeletion).not.toHaveBeenCalled();
  });

  it('a Session saved before exact deltas: gives back its cost (up to the maximum) and takes back its gain (down to 0)', () => {
    state.sessions = [
      saved({ id: 'cost', finalXP: 40, energyCost: 30 }),
      saved({ id: 'gain', finalXP: 0, impactType: 'recovery', energyGain: 20 }),
    ];
    state.user.totalXP = 25;                                // less than its XP: stops at 0
    state.energy.currentEnergy = 90;
    window.deleteSession('cost');
    expect(state.energy.currentEnergy).toBe(100);
    expect(state.user.totalXP).toBe(0);
    expect(mocks.log.recordSessionDeletion).toHaveBeenCalledWith('owner-1', 'cost', '2026-07-17T10:00:00.000Z', {
      targetTotalXP: 0, targetEnergyCurrent: 100, xpDelta: -40,
    });
    // BUG-207C: the undo event takes back all 40, though this device's total
    // stopped at 0 — the server adds it to its own total.
    expect(mocks.recordXpEvent).toHaveBeenCalledWith('owner-1', 'undo:cost', -40);

    state.energy.currentEnergy = 10;
    window.deleteSession('gain');
    expect(state.energy.currentEnergy).toBe(0);
    expect(state.sessions).toEqual([]);
    expect(mocks.showToast).toHaveBeenLastCalledWith('已撤銷');
  });

  it('the later checkpoints failing does not stop the undo', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      mocks.log.recordSessionDeletionLocalSettled.mockImplementationOnce(() => { throw new Error('full'); });
      mocks.log.recordSessionDeletionAttempt.mockImplementationOnce(() => { throw new Error('full'); });
      state.sessions = [saved({ id: 'gone', finalXP: 10 })];
      state.user.totalXP = 10;
      expect(window.deleteSession('gone')).toBe(true);
      expect(state.sessions).toEqual([]);
      expect(state.user.totalXP).toBe(0);
      expect(mocks.deleteSession).toHaveBeenCalledWith('gone', 'owner-1');
      expect(warn).toHaveBeenCalledWith('Session deletion recovery checkpoint could not be updated.', expect.any(Error));
      expect(warn).toHaveBeenCalledWith('Session deletion retry metadata could not be updated.', expect.any(Error));
    } finally {
      warn.mockRestore();
    }
  });

  it('once the cloud confirms: clears the log, or (V2 world not saved) records the confirmation', async () => {
    mocks.deleteSession.mockImplementation(() => Promise.resolve(true));
    state.sessions = [saved({ id: 'one' }), saved({ id: 'two' })];
    window.deleteSession('one');
    await vi.waitFor(() => expect(mocks.log.clearSessionDeletion)
      .toHaveBeenCalledWith('owner-1', 'one', { onlySettled: true }));
    expect(mocks.log.recordSessionDeletionRemoteConfirmed).not.toHaveBeenCalled();

    mocks.v2Enabled.mockReturnValue(true);
    mocks.reconcile.mockReturnValueOnce({ persisted: false });
    window.deleteSession('two');
    // vi.waitFor moves the fake clock on, so only the day is fixed.
    await vi.waitFor(() => expect(mocks.log.recordSessionDeletionRemoteConfirmed)
      .toHaveBeenCalledWith('owner-1', 'two', expect.stringMatching(/^2026-07-17T10:/)));
    expect(mocks.log.clearSessionDeletion).toHaveBeenCalledTimes(1);
  });

  it('BUG-248: once the cloud confirms one still to replay here (not cleared), the confirmation is recorded', async () => {
    mocks.deleteSession.mockImplementation(() => Promise.resolve(true));
    mocks.log.clearSessionDeletion.mockReturnValueOnce(false);
    state.sessions = [saved({ id: 'one' })];
    window.deleteSession('one');
    await vi.waitFor(() => expect(mocks.log.recordSessionDeletionRemoteConfirmed)
      .toHaveBeenCalledWith('owner-1', 'one', expect.any(String)));
  });

  it('BUG-248: not settled when the undo\'s user or energy cannot be stored (the next launch replays its targets)', () => {
    mocks.saveEnergy.mockReturnValueOnce(false);
    state.sessions = [saved({ id: 'one' })];
    expect(window.deleteSession('one')).toBe(true);
    expect(mocks.log.recordSessionDeletionLocalSettled).not.toHaveBeenCalled();
    mocks.saveUser.mockReturnValueOnce(false);
    state.sessions = [saved({ id: 'two' })];
    window.deleteSession('two');
    expect(mocks.log.recordSessionDeletionLocalSettled).not.toHaveBeenCalled();
    state.sessions = [saved({ id: 'three' })];
    window.deleteSession('three');
    expect(mocks.log.recordSessionDeletionLocalSettled).toHaveBeenCalledWith('owner-1', 'three', expect.any(String));
  });

  it('#380 review: its list not stored (storage full), its user and energy are: the entry keeps its event alone, not settled', () => {
    mocks.saveSessions.mockReturnValueOnce(false);
    state.sessions = [saved({ id: 'one' })];
    expect(window.deleteSession('one')).toBe(true);
    expect(mocks.log.recordSessionDeletionLocalSettled).not.toHaveBeenCalled();
    expect(mocks.log.recordSessionDeletionTargetsApplied).toHaveBeenCalledWith('owner-1', 'one');
    mocks.saveSessions.mockReturnValueOnce(false);
    mocks.saveUser.mockReturnValueOnce(false);
    state.sessions = [saved({ id: 'two' })];
    window.deleteSession('two');
    expect(mocks.log.recordSessionDeletionTargetsApplied).toHaveBeenCalledTimes(1);   // its targets stay
  });

  it('a guest (no account id): no deletion log, and the photo goes only from this device', () => {
    state.user = { totalXP: 10 };
    mocks.storedUser = state.user;
    state.sessions = [saved({ id: 'guest' })];
    expect(window.deleteSession('guest')).toBe(true);
    expect(mocks.log.recordSessionDeletion).not.toHaveBeenCalled();
    expect(mocks.log.recordSessionDeletionAttempt).not.toHaveBeenCalled();
    expect(mocks.proofSessionDeleted).toHaveBeenCalledWith(undefined, 'guest', { signedIn: false });
    expect(mocks.saveSessions).toHaveBeenCalledWith([], null);
  });

  it('signed in, with this device\'s session gone: the photo is not deleted from the cloud', () => {
    mocks.hasStoredSession.mockReturnValue(false);
    state.sessions = [saved({ id: 'local' })];
    window.deleteSession('local');
    expect(mocks.proofSessionDeleted).toHaveBeenCalledWith('owner-1', 'local', { signedIn: false });
  });
});

// ─── BUG-257: energy from the sessions since the morning reset ──────────────

describe('BUG-257: after a morning reset, energy is worked out from the sessions', () => {
  const at = hour => `${TODAY}T${String(hour).padStart(2, '0')}:00:00.000Z`;

  beforeEach(() => {
    state.user.morningState = 'normal';                      // base 90
    state.energy = { currentEnergy: 90, maxEnergy: 100, lastResetDate: TODAY };
  });

  it('a commit counts another tab\'s and device\'s sessions in storage, not only this page\'s', () => {
    // Only in storage: another tab's (BUG-210) or one pulled from another device.
    const elsewhere = saved({ id: 'elsewhere', taskId: 'other', completedAt: at(8), energyCost: 20 });
    mocks.storedSessions = () => [elsewhere, ...state.sessions];
    state.energy.currentEnergy = 90;                         // this page has not seen it
    const s = saved({ id: 'mine', completedAt: at(9), energyCost: 10 });
    expect(commitSession(s)).toBe(true);
    expect(state.energy.currentEnergy).toBe(60);
    expect(mocks.saveEnergy).toHaveBeenLastCalledWith(
      { currentEnergy: 60, maxEnergy: 100, lastResetDate: TODAY }, 'owner-1');
    // Its own effect, for an undo by a version before BUG-257.
    expect(s._energyDeltaApplied).toBe(-10);
  });

  it('BUG-262C: the base is the energy row\'s answer for today\'s reset, not the profile\'s', () => {
    // Another device answered today (tired) and its row was pulled; the
    // profile here still holds an earlier answer (normal).
    state.energy = { currentEnergy: 75, maxEnergy: 100, lastResetDate: TODAY, morningState: 'tired', morningStateOn: TODAY };
    commitSession(saved({ id: 'mine', completedAt: at(9), energyCost: 10 }));
    expect(state.energy.currentEnergy).toBe(65);
    // An answer of an earlier day on the row (an older client reset it): the profile's.
    state.sessions = [];
    mocks.storedSessions = () => state.sessions;
    state.energy = { currentEnergy: 90, maxEnergy: 100, lastResetDate: TODAY, morningState: 'tired', morningStateOn: '2000-01-01' };
    commitSession(saved({ id: 'mine-2', completedAt: at(10), energyCost: 10 }));
    expect(state.energy.currentEnergy).toBe(80);
  });

  it('counts the session committed when storage could not keep it (storage full)', () => {
    const before = saved({ id: 'before', completedAt: at(8), energyCost: 20 });
    state.sessions = [before];
    mocks.storedSessions = () => [before];                   // the new one never stored
    const s = saved({ id: 'mine', completedAt: at(9), energyCost: 10 });
    commitSession(s);
    expect(state.energy.currentEnergy).toBe(60);
    expect(s._energyDeltaApplied).toBe(-10);
  });

  it('a gain held at the maximum records what it changed', () => {
    const rest = saved({ id: 'rest', completedAt: at(9), impactType: 'recovery', energyGain: 14 });
    commitSession(rest);
    expect(state.energy.currentEnergy).toBe(100);
    expect(rest._energyDeltaApplied).toBe(10);
  });

  it('undo works it out as if the session had never been done (not the delta held at 0 then)', () => {
    const a = saved({ id: 'a', finalXP: 0, completedAt: at(8), energyCost: 50 });
    const b = saved({ id: 'b', finalXP: 0, completedAt: at(9), energyCost: 60 });
    state.sessions = [a, b];
    state.energy.currentEnergy = 0;                          // 90 − 50 → 40, − 60 → 0
    a._energyDeltaApplied = -50;
    window.deleteSession('a');
    // Before: 0 + 50 = 50. B's whole cost now counts: 90 − 60.
    expect(state.energy.currentEnergy).toBe(30);
    expect(mocks.log.recordSessionDeletion).toHaveBeenCalledWith('owner-1', 'a', '2026-07-17T10:00:00.000Z', {
      targetTotalXP: 0, targetEnergyCurrent: 30, xpDelta: -0,
    });
    expect(mocks.saveEnergy).toHaveBeenLastCalledWith(
      { currentEnergy: 30, maxEnergy: 100, lastResetDate: TODAY }, 'owner-1');
  });

  it('undo counts what storage holds too, and leaves out the one undone even while storage still has it', () => {
    const elsewhere = saved({ id: 'elsewhere', taskId: 'other', completedAt: at(7), energyCost: 20 });
    const mine = saved({ id: 'mine', completedAt: at(8), energyCost: 10 });
    state.sessions = [mine];
    // The list stored before this undo: the session is still in it.
    mocks.storedSessions = () => [elsewhere, mine];
    window.deleteSession('mine');
    expect(state.energy.currentEnergy).toBe(70);
  });

  it('undoing yesterday\'s session leaves today\'s energy as it is', () => {
    const old = saved({ id: 'old', date: YESTERDAY, completedAt: `${YESTERDAY}T09:00:00.000Z`, energyCost: 40 });
    const today = saved({ id: 'today', completedAt: at(8), energyCost: 10 });
    state.sessions = [old, today];
    state.energy.currentEnergy = 80;
    old._energyDeltaApplied = -40;                           // before: 80 + 40 = 100
    window.deleteSession('old');
    expect(state.energy.currentEnergy).toBe(80);
  });

  it('before any morning reset: the number in memory, as before', () => {
    state.energy = { currentEnergy: 50, maxEnergy: 100, lastResetDate: '' };
    mocks.storedSessions = () => [saved({ id: 'elsewhere', energyCost: 20 }), ...state.sessions];
    commitSession(saved({ id: 'mine', completedAt: at(9), energyCost: 10 }));
    expect(state.energy.currentEnergy).toBe(40);
  });
});
