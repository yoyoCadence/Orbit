/**
 * @vitest-environment jsdom
 *
 * TEST-040: the Personal Space V2 controller (`v2/controller.js`) paths the
 * other controller tests do not reach: the post-sync entry point's guards and
 * flags, the owner id spellings, the opening Gold of a migration, what a queued
 * reveal keeps (old formats, BUG-114 progress, junk and duplicates), what a
 * first run under AI-202B2 takes as not yet seen, and how a sync shrinks a
 * queued unlock.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLevelInfo } from '../../pwa/js/leveling.js';
import { estimateAvailableGold } from '../../pwa/js/personalSpace/economy.js';
import { REWARD_EPOCH, RULESET_ID, getPersonalSpaceV2StorageKey } from '../../pwa/js/personalSpace/v2/config.js';
import {
  buildStoredPersonalSpaceV2LedgerSnapshot,
  consumePersonalSpaceV2Reveal,
  loadAndReconcilePersonalSpaceV2,
  reconcileAndSavePersonalSpaceV2,
  refreshCanonicalStateAndReconcilePersonalSpaceV2,
} from '../../pwa/js/personalSpace/v2/controller.js';
import {
  loadPersonalSpaceV2State,
  savePersonalSpaceV2State,
} from '../../pwa/js/personalSpace/v2/store.js';
import {
  loadSessionDeletionLog,
  recordSessionDeletion,
  recordSessionDeletionLocalSettled,
  recordSessionDeletionRemoteConfirmed,
} from '../../pwa/js/platform/sessionDeletionLog.js';

const EPOCH_DATE = REWARD_EPOCH.slice(0, 10);
const STORAGE_PREFIX = 'orbit_platform_bridge_v1:';
const UNLOCK = '解鎖：正式工作站';
const UNLOCK_TAKEN_BACK = '收回解鎖：正式工作站';
const FAMILIAR = '夥伴關係：熟悉夥伴';
const OWNER = { id: 'controller-edges-owner', totalXP: 2000 };

function dateAtOffset(offset) {
  const date = new Date(`${EPOCH_DATE}T12:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

function mainQuestDay(day, extra = {}) {
  const date = dateAtOffset(day - 1);
  return {
    id: `day-${day}`,
    taskId: 'task-1',
    date,
    completedAt: `${date}T10:00:00.000Z`,
    result: 'complete',
    durationMinutes: 30,
    impactType: 'task',
    taskNature: 'growth',
    value: 'A',
    resistance: 1.2,
    finalXP: 50,
    isProductiveXP: true,
    ...extra,
  };
}

const days = (first, last) => Array.from({ length: last - first + 1 }, (_, index) => mainQuestDay(first + index));

/** Records Sessions here (a reveal is queued), as finishing a task does. */
function settle(sessions, extra = {}) {
  return reconcileAndSavePersonalSpaceV2({
    user: OWNER,
    sessions,
    queueReveal: true,
    reconciledAt: `${dateAtOffset(sessions.length)}T12:00:00.000Z`,
    ...extra,
  }).state;
}

/** Opening the app or a sync: nothing is recorded here. */
function sync(sessions, extra = {}) {
  return settle(sessions, { queueReveal: false, ...extra });
}

function stored() {
  return loadPersonalSpaceV2State(OWNER.id);
}

function store(patch) {
  return savePersonalSpaceV2State(OWNER.id, { ...stored(), ...patch });
}

function seeAll() {
  for (const reveal of stored().pendingRewardReveals) {
    consumePersonalSpaceV2Reveal({ user: OWNER, revealId: reveal.id });
  }
}

const revealOf = (state, sourceId) => state.pendingRewardReveals.filter(reveal => reveal.sourceId === sourceId).at(-1);
const entryOf = (state, sourceId, rewardType) => state.rewardLedger
  .find(entry => entry.sourceId === sourceId && entry.rewardType === rewardType && !entry.reversedAt);

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('refreshCanonicalStateAndReconcilePersonalSpaceV2', () => {
  const snapshot = {
    user: { id: 'synced-owner', totalXP: 300 },
    tasks: [{ id: 'task' }],
    sessions: [],
    energy: { currentEnergy: 70 },
    dailyPlan: ['task'],
  };

  function storageApi(user = snapshot.user) {
    return {
      getUser: vi.fn(() => user),
      getTasks: vi.fn(() => snapshot.tasks),
      getSessions: vi.fn(() => snapshot.sessions),
      getEnergy: vi.fn(() => snapshot.energy),
      getDailyPlan: vi.fn(() => snapshot.dailyPlan),
    };
  }

  it('needs a state object and a storage object', () => {
    // Checked up front (a string would otherwise fail later, on its own terms).
    for (const centralState of [undefined, null, 'state']) {
      expect(() => refreshCanonicalStateAndReconcilePersonalSpaceV2({ centralState, storageApi: storageApi() }))
        .toThrow(new TypeError('A mutable centralState object is required.'));
    }
    for (const api of [undefined, null, 'storage']) {
      expect(() => refreshCanonicalStateAndReconcilePersonalSpaceV2({ centralState: {}, storageApi: api }))
        .toThrow(new TypeError('A storageApi object is required.'));
    }
    expect(() => refreshCanonicalStateAndReconcilePersonalSpaceV2()).toThrow(TypeError);
  });

  it('with V2 off, or no owner, refreshes the state and reconciles nothing', () => {
    const reconcile = vi.fn();
    for (const [v2Enabled, user] of [
      [false, snapshot.user],
      [true, { totalXP: 300 }],
      [true, { id: '   ' }],
      [true, { id: 42 }],
      [true, null],
    ]) {
      const centralState = {};
      expect(refreshCanonicalStateAndReconcilePersonalSpaceV2({
        centralState, storageApi: storageApi(user), v2Enabled, reconcile,
      })).toEqual({ centralState, reconciliationResult: null, reconciliationError: null });
      expect(centralState).toEqual({ ...snapshot, user });
    }
    expect(reconcile).not.toHaveBeenCalled();
  });

  it('reads the owner from userId or user_id as well', () => {
    for (const user of [{ userId: 'u-2' }, { user_id: 'u-3' }]) {
      const reconcile = vi.fn(() => ({ persisted: true }));
      refreshCanonicalStateAndReconcilePersonalSpaceV2({
        centralState: {}, storageApi: storageApi(user), v2Enabled: true, reconcile,
      });
      expect(reconcile).toHaveBeenCalledWith(expect.objectContaining({ user }));
    }
  });

  it('passes the migration flags and the time only when given; a non-authoritative load does not finalize', () => {
    const reconcile = vi.fn();
    const run = options => refreshCanonicalStateAndReconcilePersonalSpaceV2({
      centralState: {}, storageApi: storageApi(), v2Enabled: true, reconcile, ...options,
    });
    run({ authoritative: false });
    run({ authoritative: false, provisionalMigration: true, reconciledAt: '2026-07-20T12:00:00.000Z' });
    run({ authoritative: true, finalizeMigration: false });
    // Strict: an option not given is left out, not passed as undefined.
    expect(reconcile.mock.calls.map(([input]) => input)).toStrictEqual([
      { user: snapshot.user, sessions: [], authoritative: false, queueReveal: false },
      {
        user: snapshot.user,
        sessions: [],
        authoritative: false,
        queueReveal: false,
        provisionalMigration: true,
        reconciledAt: '2026-07-20T12:00:00.000Z',
      },
      { user: snapshot.user, sessions: [], authoritative: true, queueReveal: false },
    ]);
  });

  it('a reconcile that throws is reported and returned; the refreshed state stays', () => {
    const error = new Error('quota');
    const reconcile = () => { throw error; };
    const onReconcileError = vi.fn();
    const centralState = {};
    expect(refreshCanonicalStateAndReconcilePersonalSpaceV2({
      centralState, storageApi: storageApi(), v2Enabled: true, reconcile, onReconcileError,
    })).toEqual({ centralState, reconciliationResult: null, reconciliationError: error });
    expect(onReconcileError).toHaveBeenCalledWith(error);
    expect(centralState.user).toEqual(snapshot.user);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    refreshCanonicalStateAndReconcilePersonalSpaceV2({
      centralState: {}, storageApi: storageApi(), v2Enabled: true, reconcile,
    });
    expect(warn).toHaveBeenCalledWith('Personal Space V2 silent reconciliation failed:', error);

    // No handler at all: still returned, never thrown.
    expect(refreshCanonicalStateAndReconcilePersonalSpaceV2({
      centralState: {}, storageApi: storageApi(), v2Enabled: true, reconcile, onReconcileError: null,
    }).reconciliationError).toBe(error);
  });
});

describe('the owner and the opening Gold', () => {
  const raw = ownerId => localStorage.getItem(`${STORAGE_PREFIX}${getPersonalSpaceV2StorageKey(ownerId)}`);

  it('reads the owner from id, userId or user_id (trimmed); none is an error', () => {
    reconcileAndSavePersonalSpaceV2({ user: { userId: ' u-2 ' }, sessions: [] });
    reconcileAndSavePersonalSpaceV2({ user: { user_id: 'u-3' }, sessions: [] });
    expect(raw('u-2')).not.toBeNull();
    expect(raw('u-3')).not.toBeNull();
    for (const user of [undefined, {}, { id: '   ' }, { id: 7 }]) {
      expect(() => reconcileAndSavePersonalSpaceV2({ user, sessions: [] })).toThrow('requires user.id');
    }
  });

  it('a migration takes only valid Sessions since the epoch out of the opening XP', () => {
    const before = `${dateAtOffset(-3)}`;
    const sessions = [
      mainQuestDay(1),                                                     // 50 XP since the epoch
      mainQuestDay(2, { deletedAt: `${dateAtOffset(1)}T11:00:00.000Z`, finalXP: 600 }),
      { ...mainQuestDay(3), date: before, completedAt: `${before}T10:00:00.000Z`, finalXP: 700 },
      mainQuestDay(4, { finalXP: -1000 }),
      mainQuestDay(5, { finalXP: 'many' }),
      null,
      'not a session',
    ];
    const opening = xp => estimateAvailableGold(getLevelInfo(xp).level, 0);
    // The cases are far enough apart to change the level.
    expect(opening(2000 - 50)).not.toBe(opening(2000 - 650));
    expect(opening(2000 - 50)).not.toBe(opening(2000 - 750));
    expect(opening(2000 - 50)).not.toBe(opening(2000 + 950));

    const state = loadAndReconcilePersonalSpaceV2({ user: OWNER, sessions }).state;
    expect(state.economy.openingGold).toBe(opening(2000 - 50));
  });
});

describe('the reveal queue', () => {
  it('drops entries without a usable id and keeps the first of two with the same id, in order', () => {
    store({
      pendingRewardReveals: [
        { id: '' },
        { id: 5 },
        { id: 'b', createdAt: '2026-07-18T00:00:00.000Z' },
        { id: 'a', createdAt: '2026-07-17T00:00:00.000Z' },
        { id: 'c', sourceOccurredAt: '2026-07-16T00:00:00.000Z', createdAt: '2026-07-19T00:00:00.000Z' },
        { id: 'd', sourceOccurredAt: '2026-07-15T00:00:00.000Z', createdAt: '2026-07-20T00:00:00.000Z' },
        { id: 'b', createdAt: '2026-07-19T00:00:00.000Z', copy: true },
      ],
    });
    const result = consumePersonalSpaceV2Reveal({ user: OWNER, revealId: 'a' });
    expect(result.consumedReveal).toEqual({ id: 'a', createdAt: '2026-07-17T00:00:00.000Z' });
    // By the Source's time first (none sorts first), then by creation time.
    expect(stored().pendingRewardReveals).toEqual([
      { id: 'b', createdAt: '2026-07-18T00:00:00.000Z' },
      { id: 'd', sourceOccurredAt: '2026-07-15T00:00:00.000Z', createdAt: '2026-07-20T00:00:00.000Z' },
      { id: 'c', sourceOccurredAt: '2026-07-16T00:00:00.000Z', createdAt: '2026-07-19T00:00:00.000Z' },
    ]);

    const missing = consumePersonalSpaceV2Reveal({ user: OWNER, revealId: 'gone' });
    expect(missing).toMatchObject({ consumedReveal: null, persisted: false });
  });

  it('an old-format reversal reveal stays while its reward stays taken back, and goes once it is back', () => {
    const state = settle(days(1, 1));
    seeAll();
    const gold = entryOf(state, 'day-1', 'gold');
    const reversal = rewardId => ({
      id: `reveal:old-reversal:${rewardId}`,
      sourceId: 'day-1',
      direction: 'reversal',
      rewardIds: [rewardId],
      rewards: [{ id: rewardId, sourceId: 'day-1', rewardType: 'gold', amount: 100, direction: 'reversed' }],
      createdAt: `${dateAtOffset(1)}T12:00:00.000Z`,
    });
    store({ pendingRewardReveals: [reversal('reward:gone'), reversal(gold.id)] });

    const after = sync(days(1, 1));
    expect(after.pendingRewardReveals.map(reveal => reveal.id)).toEqual(['reveal:old-reversal:reward:gone']);
    expect(after.pendingRewardReveals[0].lines).toEqual(['金幣 −100']);
  });

  it('BUG-114: a queued reveal that shows only progress past 100% goes; one with more keeps the rest', () => {
    const state = settle(days(1, 5));
    seeAll();
    expect(state.activeProject.completed).toBe(true);
    const uncounted = entryOf(state, 'day-5', 'project_progress');
    const gold = entryOf(state, 'day-5', 'gold');
    expect(uncounted).toBeTruthy(); // a 5th Main Quest day still records progress
    const shown = entry => ({ ...entry, direction: 'added' });
    store({
      pendingRewardReveals: [
        {
          id: 'reveal:pre-1319:only-progress',
          sourceId: 'day-5',
          direction: 'settlement',
          rewards: [shown(uncounted)],
          rewardIds: [uncounted.id],
          addedRewardIds: [uncounted.id],
          createdAt: `${dateAtOffset(5)}T12:00:00.000Z`,
        },
        {
          // Older still: no id lists at all.
          id: 'reveal:pre-1319:with-gold',
          sourceId: 'day-5',
          direction: 'settlement',
          rewards: [shown(uncounted), shown(gold)],
          createdAt: `${dateAtOffset(5)}T13:00:00.000Z`,
        },
      ],
    });

    const after = sync(days(1, 5));
    expect(after.pendingRewardReveals).toHaveLength(1);
    const [kept] = after.pendingRewardReveals;
    expect(kept.id).toBe('reveal:pre-1319:with-gold');
    expect(kept.rewards.map(reward => reward.id)).toEqual([gold.id]);
    expect(kept.rewardIds).toBeUndefined();
    expect(kept.worldChange.metadata.rewardId).toBe(gold.id);
  });

  it('the world change names the most important reward: by type, then a gain over a loss, then the smaller id', () => {
    settle(days(1, 1));
    seeAll();
    const reward = (id, rewardType, direction) => ({ id, sourceId: 'hand', rewardType, amount: 3, direction });
    store({
      pendingRewardReveals: [{
        id: 'reveal:by-hand',
        sourceId: 'hand',
        createdAt: `${dateAtOffset(1)}T12:00:00.000Z`,
        rewards: [
          reward('z-sticker', 'sticker', 'added'),
          reward('a-gold-lost', 'gold', 'reversed'),
          reward('c-gold', 'gold', 'added'),
          reward('b-gold', 'gold', 'added'),
          reward('d-stat', 'hidden_stat', 'added'),
        ],
      }],
    });
    const [reveal] = sync(days(1, 1)).pendingRewardReveals;
    expect(reveal.worldChange.metadata).toEqual({ direction: 'added', rewardId: 'b-gold', rewardType: 'gold' });
  });
});

describe('milestones (AI-202B2)', () => {
  it.each([
    ['not a yes or no', { projectCompleted: 'yes', relationshipStage: 'familiar' }],
    ['an unknown stage', { projectCompleted: false, relationshipStage: 'best-friend' }],
  ])('a stored baseline that is %s is read again from the queue, as on a first run', (_label, broken) => {
    const state = settle(days(1, 4));
    const carrier = revealOf(state, 'day-4');
    expect(carrier.milestone).toEqual({ project: 'completed', stage: { from: 'stranger-observer', to: 'familiar' } });
    // The unplayed milestone sits on the wrong reveal: a valid baseline would
    // leave it there (a sync only shrinks), a first run places it again on
    // the Session that reached it.
    store({
      presentedMilestones: broken,
      pendingRewardReveals: stored().pendingRewardReveals.map(reveal => ({
        ...reveal,
        milestone: reveal.sourceId === 'day-3' ? carrier.milestone : null,
      })),
    });

    const after = sync(days(1, 4));
    expect(revealOf(after, 'day-3').milestone).toBeNull();
    const kept = revealOf(after, 'day-4');
    expect(kept.milestone).toEqual(carrier.milestone);
    expect(kept.lines).toEqual(expect.arrayContaining([UNLOCK, FAMILIAR]));
    expect(after.presentedMilestones).toEqual({
      projectCompleted: false,
      relationshipStage: 'stranger-observer',
      pending: { revealId: kept.id, to: { projectCompleted: true, relationshipStage: 'familiar' } },
    });
  });

  it('a sync takes a queued unlock and stage the world no longer holds off a reveal it keeps', () => {
    // A sync that takes the completion back reverses the unlock entry, so the
    // reveal that carried it goes with it; one without id lists (written by
    // hand) is kept as it is, and only its milestone shrinks.
    const state = settle(days(1, 2));
    seeAll();
    const gold = entryOf(state, 'day-2', 'gold');
    store({
      presentedMilestones: { projectCompleted: false, relationshipStage: 'stranger-observer', pending: null },
      pendingRewardReveals: [{
        id: 'reveal:by-hand',
        sourceId: 'day-2',
        createdAt: `${dateAtOffset(2)}T12:00:00.000Z`,
        rewards: [{ ...gold, direction: 'added' }],
        milestone: { project: 'completed', stage: { from: 'stranger-observer', to: 'familiar' } },
      }],
    });

    const after = sync(days(1, 2));
    expect(after.activeProject.completed).toBe(false);
    const [kept] = after.pendingRewardReveals;
    expect(kept.milestone).toBeNull();
    expect(kept.lines).toEqual(['金幣 +100']);
    expect(after.presentedMilestones).toEqual({
      projectCompleted: false, relationshipStage: 'stranger-observer', pending: null,
    });
  });

  it('a sync that completes the project again drops the queued "unlock taken back"', () => {
    settle(days(1, 4));
    seeAll();
    const undone = settle(days(1, 3), { deletedSourceIds: ['day-4'] });
    const undo = revealOf(undone, 'day-4');
    expect(undo.lines).toContain(UNLOCK_TAKEN_BACK);

    // Another device records day 5: four Main Quest days again.
    const after = sync([...days(1, 3), mainQuestDay(5)], { authoritative: true });
    expect(after.activeProject.completed).toBe(true);
    const kept = revealOf(after, 'day-4');
    expect(kept.lines).not.toContain(UNLOCK_TAKEN_BACK);
    expect(kept.milestone?.project ?? null).toBeNull();
  });

  it('a reveal from before reveals said whether they complete the project still counts as unplayed completion', () => {
    // Older still than asPreviousVersion in ai202b2MilestoneReveals.test.js:
    // no `projectCompleted` either, only the reward's tier tells.
    const state = settle(days(1, 4));
    const veryOld = state.pendingRewardReveals.map(({ milestone: _m, lines: _l, projectCompleted: _p, ...rest }) => rest);
    const { presentedMilestones: _presented, ...rest } = state;
    savePersonalSpaceV2State(OWNER.id, { ...rest, pendingRewardReveals: veryOld });
    expect(revealOf(stored(), 'day-4').rewards.some(reward => reward.metadata?.tier === 'project-completion'))
      .toBe(true);

    const after = sync(days(1, 4));
    expect(revealOf(after, 'day-4').milestone?.project).toBe('completed');
    expect(after.presentedMilestones.projectCompleted).toBe(false);
  });

  it('playing a reveal that shows only the unlock keeps the stage already seen', () => {
    store({
      presentedMilestones: { projectCompleted: false, relationshipStage: 'familiar', pending: null },
      pendingRewardReveals: [{ id: 'reveal:unlock-only', milestone: { project: 'completed', stage: null } }],
    });
    consumePersonalSpaceV2Reveal({ user: OWNER, revealId: 'reveal:unlock-only' });
    expect(stored().presentedMilestones).toEqual({
      projectCompleted: true, relationshipStage: 'familiar', pending: null,
    });
  });
});

describe('deleted Sources and the stored snapshot', () => {
  it('deletedSourceIds that is not an array is ignored', () => {
    settle(days(1, 1));
    for (const deletedSourceIds of ['day-1', { 0: 'day-1', length: 1 }]) {
      const ignored = loadAndReconcilePersonalSpaceV2({ user: OWNER, sessions: days(1, 1), deletedSourceIds });
      expect(ignored.reconciliation.changes.reversedIds).toEqual([]);
    }
    const listed = loadAndReconcilePersonalSpaceV2({ user: OWNER, sessions: days(1, 1), deletedSourceIds: ['day-1'] });
    expect(listed.reconciliation.changes.reversedIds.length).toBeGreaterThan(0);
  });

  it('a deletion the server confirmed is cleared from the log after the save; a failed clear waits for the next one', () => {
    settle(days(1, 2));
    recordSessionDeletion(OWNER.id, 'day-1', `${dateAtOffset(2)}T09:00:00.000Z`);
    recordSessionDeletion(OWNER.id, 'day-2', `${dateAtOffset(2)}T09:00:00.000Z`);
    // As the undo does: settled here, then confirmed by the server.
    recordSessionDeletionLocalSettled(OWNER.id, 'day-1', `${dateAtOffset(2)}T09:00:00.000Z`);
    recordSessionDeletionRemoteConfirmed(OWNER.id, 'day-1', `${dateAtOffset(2)}T09:01:00.000Z`);

    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const setItem = Storage.prototype.setItem;
    const failLog = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (String(key).includes('session-deletion-log')) throw new Error('quota');
      return setItem.call(this, key, value);
    });
    // The log still names both: they are reversed, and the state is saved.
    const failed = sync(days(1, 2));
    expect(entryOf(failed, 'day-1', 'gold')).toBeUndefined();
    expect(entryOf(failed, 'day-2', 'gold')).toBeUndefined();
    expect(stored().rewardLedger).toEqual(failed.rewardLedger);
    expect(warn).toHaveBeenCalledWith('Session deletion log cleanup will retry later:', expect.any(Error));
    expect(Object.keys(loadSessionDeletionLog(OWNER.id)).sort()).toEqual(['day-1', 'day-2']);

    failLog.mockRestore();
    sync(days(1, 2));
    // Only the confirmed one goes; the other is still waiting for the server.
    expect(Object.keys(loadSessionDeletionLog(OWNER.id))).toEqual(['day-2']);
  });

  it('BUG-248: one the server confirmed but still to replay here stays (its XP event not yet safe)', () => {
    settle(days(1));
    recordSessionDeletion(OWNER.id, 'day-1', `${dateAtOffset(2)}T09:00:00.000Z`, { targetTotalXP: 0, targetEnergyCurrent: 50, xpDelta: -40 });
    recordSessionDeletionRemoteConfirmed(OWNER.id, 'day-1', `${dateAtOffset(2)}T09:01:00.000Z`);
    sync(days(1));
    expect(loadSessionDeletionLog(OWNER.id)['day-1']).toMatchObject({ localSettledAt: null, recovery: { xpDelta: -40 } });
    recordSessionDeletionLocalSettled(OWNER.id, 'day-1', `${dateAtOffset(2)}T09:02:00.000Z`);
    sync(days(1));
    expect(loadSessionDeletionLog(OWNER.id)).toEqual({});
  });

  it('the stored snapshot counts only this ruleset, by the entry\'s, then the state\'s ruleset', () => {
    const gold = (id, extra) => ({
      id, sourceId: id, rewardType: 'gold', rewardKey: 'k', amount: 10, createdAt: REWARD_EPOCH, ...extra,
    });
    const ledger = [
      gold('in-metadata', { metadata: { rulesetId: 'old-rules' } }),
      gold('on-entry', { rulesetId: 'old-rules' }),
      gold('current-in-metadata', { metadata: { rulesetId: RULESET_ID }, rulesetId: 'old-rules' }),
      gold('unmarked'),
    ];
    const ids = state => buildStoredPersonalSpaceV2LedgerSnapshot(state).activeRewards.map(entry => entry.id).sort();
    expect(ids({ rewardLedger: ledger })).toEqual(['current-in-metadata', 'unmarked']);
    expect(ids({ rewardLedger: ledger, rulesetId: 'old-rules' })).toEqual(['current-in-metadata']);
    expect(buildStoredPersonalSpaceV2LedgerSnapshot({ worldRevision: 3 })).toMatchObject({
      ledger: [], tombstones: [], activeRewards: [], revision: 3, worldRevision: 3,
    });
  });
});
