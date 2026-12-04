// TEST-036: edges of the V2 reward input (sessionAdapter.js) and of the
// ledger reconciliation (reconciler.js) that personalSpaceV2Rewards.test.js
// does not reach: other field spellings, duplicate Session ids that disagree,
// Sessions deleted in the snapshot, a demoted winner coming back, other
// rulesets' entries, and the positional / state entry points.
import { describe, expect, it } from 'vitest';
import { REWARD_EPOCH, RULESET_ID } from '../../pwa/js/personalSpace/v2/config.js';
import {
  adaptSession,
  compareSessionsEarliest,
  dedupeSessionsById,
  getSessionDate,
  getSessionOccurredAt,
  isDailyMainQuestCandidate,
  isSessionDeleted,
  isSessionOnOrAfterEpoch,
  isValidRewardSession,
} from '../../pwa/js/personalSpace/v2/sessionAdapter.js';
import { selectDailyMainQuestWinners } from '../../pwa/js/personalSpace/v2/questEngine.js';
import { getOrdinaryHiddenStatReward } from '../../pwa/js/personalSpace/v2/rewardRules.js';
import { getTombstonedSourceIds } from '../../pwa/js/personalSpace/v2/rewardLedger.js';
import {
  reconcileGameRewards,
  reconcileRewardLedger,
  reconcileRewardState,
  reconcileRewards,
} from '../../pwa/js/personalSpace/v2/reconciler.js';

const DAY = '2026-07-20';

function session(overrides = {}) {
  return {
    id: 's1',
    taskId: 'task-1',
    date: DAY,
    completedAt: `${DAY}T10:00:00.000Z`,
    result: 'complete',
    durationMinutes: 30,
    impactType: 'task',
    taskNature: 'growth',
    value: 'A',
    resistance: 1.2,
    ...overrides,
  };
}

const ids = list => list.map(entry => entry.id).sort();

describe('sessionAdapter: where the date and time come from', () => {
  it('the date: the Session date, else the completion time, else the start time, in either spelling', () => {
    expect(getSessionDate({ date: ' 2026-07-20 ', completedAt: '2026-07-21T01:00:00Z' })).toBe('2026-07-20');
    expect(getSessionDate({ date: '  ', completedAt: '2026-07-21T01:00:00Z' })).toBe('2026-07-21');
    expect(getSessionDate({ completed_at: '2026-07-21T01:00:00Z', startedAt: '2026-07-22T01:00:00Z' }))
      .toBe('2026-07-21');
    expect(getSessionDate({ startedAt: '2026-07-22T01:00:00Z' })).toBe('2026-07-22');
    expect(getSessionDate({ started_at: '2026-07-23T01:00:00Z' })).toBe('2026-07-23');
    // Only a string that starts with a calendar date gives one.
    expect(getSessionDate({ completedAt: Date.parse('2026-07-21T01:00:00Z') })).toBe('');
    expect(getSessionDate({ completedAt: 'yesterday' })).toBe('');
    expect(getSessionDate({ completedAt: 'x2026-07-21T01:00:00Z' })).toBe('');
    expect(getSessionDate()).toBe('');
  });

  it('the time: completion, else start, else midnight UTC of the date, else nothing', () => {
    expect(getSessionOccurredAt({ completed_at: '2026-07-21T01:00:00Z', startedAt: '2026-07-21T00:30:00Z' }))
      .toBe('2026-07-21T01:00:00Z');
    expect(getSessionOccurredAt({ completedAt: '  ', startedAt: '2026-07-21T00:30:00Z', date: DAY }))
      .toBe('2026-07-21T00:30:00Z');
    expect(getSessionOccurredAt({ started_at: '2026-07-21T00:40:00Z' })).toBe('2026-07-21T00:40:00Z');
    expect(getSessionOccurredAt({ date: DAY })).toBe(`${DAY}T00:00:00.000Z`);
    expect(getSessionOccurredAt({})).toBe('');
  });

  it('the epoch: the completion time decides when it can be read, else the date; an unreadable epoch lets all through', () => {
    expect(isSessionOnOrAfterEpoch({ completed_at: '2026-07-16T23:59:59.999Z', date: '2026-07-17' })).toBe(false);
    expect(isSessionOnOrAfterEpoch({ completed_at: REWARD_EPOCH, date: '2026-07-16' })).toBe(true);
    expect(isSessionOnOrAfterEpoch({ date: '2026-07-17' })).toBe(true);
    expect(isSessionOnOrAfterEpoch({ date: '2026-07-16' })).toBe(false);
    expect(isSessionOnOrAfterEpoch({})).toBe(false);
    expect(isSessionOnOrAfterEpoch({ date: '2000-01-01' }, 'not a date')).toBe(true);
    expect(isSessionOnOrAfterEpoch({}, 'not a date')).toBe(true);
    expect(isSessionOnOrAfterEpoch({ date: DAY }, '2026-08-01T00:00:00.000Z')).toBe(false);
  });
});

describe('sessionAdapter: which Sessions are deleted or rewardable', () => {
  it('any deletion marker, or a deleted or reversed result, marks a Session deleted; a false marker does not', () => {
    for (const marker of ['deletedAt', 'deleted_at', 'reversedAt', 'reversed_at']) {
      expect(isSessionDeleted({ [marker]: '2026-07-21T00:00:00Z' }), marker).toBe(true);
    }
    for (const marker of ['isDeleted', 'is_deleted', 'tombstone']) {
      expect(isSessionDeleted({ [marker]: true }), marker).toBe(true);
    }
    expect(isSessionDeleted({ result: ' Deleted ' })).toBe(true);
    expect(isSessionDeleted({ result: 'REVERSED' })).toBe(true);

    expect(isSessionDeleted({})).toBe(false);
    expect(isSessionDeleted({ isDeleted: false, result: 'complete' })).toBe(false);
    expect(isSessionDeleted({ deletedAt: null, is_deleted: true })).toBe(true);
    // Cancelled is not rewardable, but it is not a deletion either.
    expect(isSessionDeleted({ result: 'cancelled' })).toBe(false);
  });

  it('a rewardable Session has an id (any spelling), a date, a completed result and is after the epoch', () => {
    expect(isValidRewardSession(session({ id: undefined, sessionId: 'camel' }))).toBe(true);
    expect(isValidRewardSession(session({ id: undefined, session_id: 'snake' }))).toBe(true);
    expect(isValidRewardSession(session({ id: '  ' }))).toBe(false);
    expect(isValidRewardSession(session({ date: undefined, completedAt: undefined }))).toBe(false);
    // A readable time after the epoch is not enough without a calendar date.
    expect(isValidRewardSession(session({ date: undefined, completedAt: 'Mon, 20 Jul 2026 10:00:00 GMT' })))
      .toBe(false);
    expect(isValidRewardSession(session({ deleted_at: '2026-07-21T00:00:00Z' }))).toBe(false);

    for (const result of ['Complete', 'completed', 'INSTANT', 'partial']) {
      expect(isValidRewardSession(session({ result })), result).toBe(true);
    }
    for (const result of ['', 'invalid', 'cancelled', 'canceled', 'skipped', 'failed']) {
      expect(isValidRewardSession(session({ result })), result).toBe(false);
    }
    expect(isValidRewardSession(session(), { rewardEpoch: '2026-08-01T00:00:00.000Z' })).toBe(false);
  });

  it('reads snake_case records and lowercases tags', () => {
    const adapted = adaptSession({
      session_id: 'snake',
      task_id: 'task-9',
      completed_at: '2026-07-20T09:00:00Z',
      result: 'Completed',
      duration_minutes: '45',
      impact_type: 'Task',
      task_nature: 'Maintenance',
      value: 's',
      hidden_stat: 'Order',
      proof_id: 'proof-1',
      tags: [' High-Resistance ', 7, '', 'Deep'],
    });

    expect(adapted).toMatchObject({
      id: 'snake',
      taskId: 'task-9',
      date: '2026-07-20',
      occurredAt: '2026-07-20T09:00:00Z',
      result: 'completed',
      durationMinutes: 45,
      impactType: 'task',
      taskNature: 'maintenance',
      value: 'S',
      hiddenStat: 'order',
      hasProof: true,
      tags: ['high-resistance', 'deep'],
      isDeleted: false,
      isValid: true,
      isDailyMainQuestCandidate: true,
    });
    expect(isDailyMainQuestCandidate({ ...adapted.original, impact_type: 'recovery' })).toBe(false);
    expect(isDailyMainQuestCandidate({ ...adapted.original, duration_minutes: 24 })).toBe(false);
  });

  it('a high-resistance tag in any case earns courage', () => {
    const plain = session({ value: 'B', resistance: 1, durationMinutes: 10 });
    expect(getOrdinaryHiddenStatReward(plain)).toMatchObject({ rewardKey: 'craft', amount: 1 });
    expect(getOrdinaryHiddenStatReward({ ...plain, tags: [' High-Resistance '] }))
      .toMatchObject({ rewardKey: 'courage', amount: 2 });
  });
});

describe('sessionAdapter: duplicate Session ids', () => {
  it('nothing for a non-array; records without an id are dropped; the rest sorted by id', () => {
    expect(dedupeSessionsById(null)).toEqual([]);
    expect(dedupeSessionsById({ 0: session() })).toEqual([]);
    const result = dedupeSessionsById([
      null,
      {},
      session({ id: '  ' }),
      session({ id: 'b' }),
      session({ id: undefined, sessionId: 'a' }),
    ]);
    expect(result.map(entry => entry.id ?? entry.sessionId)).toEqual(['a', 'b']);
  });

  it('a deleted copy wins over a rewardable one in either order (fails closed)', () => {
    const rewardable = session({ id: 'dup' });
    const deleted = session({
      id: 'dup',
      completedAt: `${DAY}T11:00:00.000Z`,
      deletedAt: '2026-07-21T00:00:00.000Z',
    });
    expect(dedupeSessionsById([rewardable, deleted])).toEqual([deleted]);
    expect(dedupeSessionsById([deleted, rewardable])).toEqual([deleted]);
  });

  it('an unrewardable copy wins over a rewardable one, and a deleted copy over both', () => {
    const rewardable = session({ id: 'dup' });
    const cancelled = session({ id: 'dup', result: 'cancelled', completedAt: `${DAY}T11:00:00.000Z` });
    const deleted = session({ id: 'dup', result: 'deleted', completedAt: `${DAY}T12:00:00.000Z` });
    expect(dedupeSessionsById([rewardable, cancelled])).toEqual([cancelled]);
    expect(dedupeSessionsById([cancelled, rewardable])).toEqual([cancelled]);
    expect(dedupeSessionsById([cancelled, deleted, rewardable])).toEqual([deleted]);
    expect(dedupeSessionsById([deleted, rewardable, cancelled])).toEqual([deleted]);
  });

  it('between equally safe copies: one with a readable time, then the earliest, then a fixed payload order', () => {
    // The categories make the payload order disagree with the expected winner.
    const timed = session({ id: 'dup', category: 'b', completedAt: `${DAY}T12:00:00.000Z` });
    const untimed = session({ id: 'dup', category: 'a', completedAt: 'sometime today' });
    expect(dedupeSessionsById([untimed, timed])).toEqual([timed]);
    expect(dedupeSessionsById([timed, untimed])).toEqual([timed]);

    const earlier = session({ id: 'dup', category: 'c', completedAt: `${DAY}T09:00:00.000Z` });
    expect(dedupeSessionsById([timed, earlier])).toEqual([earlier]);
    expect(dedupeSessionsById([earlier, timed])).toEqual([earlier]);

    // Same time, different content: the same copy wins whatever the input order.
    const taskA = session({ id: 'dup', taskId: 'task-a', tags: ['x'] });
    const taskB = session({ id: 'dup', taskId: 'task-b', tags: ['x'] });
    expect(dedupeSessionsById([taskB, taskA])).toEqual([taskA]);
    expect(dedupeSessionsById([taskA, taskB])).toEqual([taskA]);
    const tagX = session({ id: 'dup', tags: ['x', 'y'] });
    const tagY = session({ id: 'dup', tags: ['y'] });
    expect(dedupeSessionsById([tagY, tagX])).toEqual([tagX]);
    expect(dedupeSessionsById([tagX, tagY])).toEqual([tagX]);
  });
});

describe('sessionAdapter: earliest-first order', () => {
  it('raw Sessions: by time, then by date when the times cannot be read, then by id', () => {
    const at9 = { id: 'z', completedAt: `${DAY}T09:00:00.000Z` };
    const at10 = { id: 'a', completedAt: `${DAY}T10:00:00.000Z` };
    expect([at10, at9].sort(compareSessionsEarliest).map(entry => entry.id)).toEqual(['z', 'a']);

    const sameTimeB = { id: 'b', completedAt: `${DAY}T09:00:00.000Z` };
    const sameTimeA = { id: 'a', completedAt: `${DAY}T09:00:00.000Z` };
    expect([sameTimeB, sameTimeA].sort(compareSessionsEarliest).map(entry => entry.id)).toEqual(['a', 'b']);

    const laterDay = { id: 'a', date: '2026-07-21', completedAt: 'evening' };
    const earlierDay = { id: 'z', date: '2026-07-19', completedAt: 'morning' };
    expect([laterDay, earlierDay].sort(compareSessionsEarliest).map(entry => entry.id)).toEqual(['z', 'a']);
  });

  it('two Main Quest candidates finished at the same moment: the smaller id wins, whatever the order', () => {
    const first = session({ id: 'session-b' });
    const second = session({ id: 'session-a' });
    expect(selectDailyMainQuestWinners([first, second]).map(winner => winner.id)).toEqual(['session-a']);
    expect(selectDailyMainQuestWinners([second, first]).map(winner => winner.id)).toEqual(['session-a']);
  });
});

describe('reconcileRewardLedger: deletions, restores and other rulesets', () => {
  it('a Session deleted in the snapshot loses its rewards, dated at its own deletion time', () => {
    const initial = reconcileRewardLedger({ sessions: [session({ id: 'w' })] });
    expect(initial.activeRewards).toHaveLength(4);

    const deleted = reconcileRewardLedger({
      sessions: [session({ id: undefined, session_id: 'w', deleted_at: '2026-07-21T08:00:00.000Z' })],
      rewardLedger: initial.ledger,
      rewardTombstones: initial.tombstones,
      reconciledAt: '2026-07-22T00:00:00.000Z',
    });

    expect(deleted.activeRewards).toEqual([]);
    expect(deleted.summary.gold).toBe(0);
    expect(deleted.changes.reversedIds.sort()).toEqual(ids(initial.ledger));
    expect(deleted.ledger.map(entry => entry.reversedAt))
      .toEqual(initial.ledger.map(() => '2026-07-21T08:00:00.000Z'));
    expect(deleted.tombstones).toHaveLength(4);
    expect(deleted.tombstones.every(tombstone => (
      tombstone.sourceId === 'w' && tombstone.reversedAt === '2026-07-21T08:00:00.000Z'
    ))).toBe(true);
  });

  it('deleting a source that never earned a reward leaves one source tombstone that blocks it later', () => {
    const removed = reconcileRewardLedger({ sessions: [], deletedSourceIds: ['never-rewarded', '', null] });
    expect(removed.tombstones).toEqual([expect.objectContaining({
      sourceId: 'never-rewarded',
      rewardId: null,
      reversedAt: REWARD_EPOCH,
    })]);
    expect(reconcileRewardLedger({
      sessions: [],
      deletedSourceIds: ['never-rewarded'],
      reconciledAt: '2026-07-22T00:00:00.000Z',
    }).tombstones[0].reversedAt).toBe('2026-07-22T00:00:00.000Z');
    expect(reconcileRewardLedger({
      sessions: [],
      deletedSourceIds: ['never-rewarded'],
      rewardEpoch: '2026-08-01T00:00:00.000Z',
    }).tombstones[0].reversedAt).toBe('2026-08-01T00:00:00.000Z');

    const later = reconcileRewardLedger({
      sessions: [session({ id: 'never-rewarded' })],
      rewardTombstones: removed.tombstones,
    });
    expect(later.activeRewards).toEqual([]);
    expect(later.dailyQuestWinners).toEqual([]);
  });

  it('a winner displaced by an earlier Session gets its bundle back when that Session is deleted', () => {
    const late = session({ id: 'late', completedAt: `${DAY}T10:00:00.000Z` });
    const early = session({ id: 'early', completedAt: `${DAY}T09:00:00.000Z` });
    const first = reconcileRewardLedger({ sessions: [late] });
    const lateBundle = ids(first.ledger);
    expect(lateBundle).toHaveLength(4);

    // The earlier Session arrives from another device and takes the day.
    const synced = reconcileRewardLedger({
      sessions: [late, early],
      rewardLedger: first.ledger,
      rewardTombstones: first.tombstones,
    });
    expect(synced.dailyQuestWinners.map(winner => winner.id)).toEqual(['early']);
    expect(synced.changes.reversedIds.sort()).toEqual(lateBundle);
    expect(synced.summary.gold).toBe(100);

    const restored = reconcileRewardLedger({
      sessions: [late],
      rewardLedger: synced.ledger,
      rewardTombstones: synced.tombstones,
      deletedSourceIds: ['early'],
      reconciledAt: `${DAY}T12:00:00.000Z`,
    });
    expect(restored.dailyQuestWinners.map(winner => winner.id)).toEqual(['late']);
    expect(restored.changes.restoredIds.sort()).toEqual(lateBundle);
    expect(restored.changes.addedIds).toEqual([]);
    expect(ids(restored.activeRewards)).toEqual(lateBundle);
    expect(restored.ledger.filter(entry => lateBundle.includes(entry.id))
      .every(entry => entry.reversedAt === null)).toBe(true);
    expect(restored.summary.gold).toBe(100);
    expect(restored.project.contributingSessionIds).toEqual(['late']);
  });

  it('entries of another ruleset are kept as they are; an entry with no ruleset counts as the current one', () => {
    const otherRuleset = {
      id: 'reward:ps-v1:gone:gold:legacy',
      sourceType: 'session',
      sourceId: 'gone',
      rewardType: 'gold',
      rewardKey: 'legacy',
      amount: 50,
      rulesetId: 'ps-v1',
      createdAt: '2026-07-18T00:00:00.000Z',
      metadata: {},
    };
    const noRuleset = {
      id: `reward:${RULESET_ID}:gone:gold:daily-main-quest`,
      sourceType: 'session',
      sourceId: 'gone',
      rewardType: 'gold',
      rewardKey: 'daily-main-quest',
      amount: 100,
      createdAt: '2026-07-18T00:00:00.000Z',
      metadata: {},
    };

    const result = reconcileRewardLedger({
      sessions: [],
      rewardLedger: [otherRuleset, noRuleset],
      authoritative: true,
      reconciledAt: '2026-07-22T00:00:00.000Z',
    });

    expect(result.ledger.find(entry => entry.id === otherRuleset.id)).toEqual(otherRuleset);
    expect(result.ledger.find(entry => entry.id === noRuleset.id).reversedAt).toBe('2026-07-22T00:00:00.000Z');
    expect(result.changes.reversedIds).toEqual([noRuleset.id]);
    expect(result.activeRewards).toEqual([]);
    expect(getTombstonedSourceIds(result.tombstones)).toEqual(new Set(['gone']));
    expect(result.tombstones.every(tombstone => tombstone.rulesetId === RULESET_ID)).toBe(true);
  });
});

describe('reconciler: other entry points', () => {
  it('reconcileRewards: Sessions with ledger, tombstones and options in order, or one input object', () => {
    const sessions = [session({ id: 'w' })];
    const objectForm = reconcileRewardLedger({ sessions });
    expect(reconcileRewards(sessions).ledger).toEqual(objectForm.ledger);
    expect(reconcileRewards({ sessions }).ledger).toEqual(objectForm.ledger);
    expect(reconcileRewards(sessions, [], [], { rewardEpoch: '2026-08-01T00:00:00.000Z' }).ledger).toEqual([]);

    const empty = reconcileRewards(null);
    expect(empty.ledger).toEqual([]);
    expect(empty.summary.gold).toBe(0);

    const replay = reconcileRewards(sessions, objectForm.ledger, objectForm.tombstones);
    expect(replay.changes).toEqual({ addedIds: [], reversedIds: [], restoredIds: [] });
    expect(reconcileGameRewards).toBe(reconcileRewardLedger);
  });

  it('reconcileRewardState: keeps the rest of the state and replaces the ledger and tombstones', () => {
    const first = reconcileRewardLedger({ sessions: [session({ id: 'w' })] });
    const state = { worldRevision: 3, rewardLedger: first.ledger, rewardTombstones: first.tombstones };

    const next = reconcileRewardState(state, [], { deletedSourceIds: ['w'], reconciledAt: `${DAY}T12:00:00.000Z` });
    expect(next.worldRevision).toBe(3);
    expect(next.rewardLedger.every(entry => entry.reversedAt === `${DAY}T12:00:00.000Z`)).toBe(true);
    expect(getTombstonedSourceIds(next.rewardTombstones)).toEqual(new Set(['w']));
    expect(state.rewardLedger.every(entry => entry.reversedAt == null)).toBe(true);

    expect(reconcileRewardState()).toEqual({ rewardLedger: [], rewardTombstones: [] });
  });
});
