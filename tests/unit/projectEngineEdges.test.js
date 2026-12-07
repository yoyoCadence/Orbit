/**
 * TEST-041: the Personal Space V2 project engine (`v2/projectEngine.js`) on
 * its own: which entry counts for a day, how progress is clamped, and what
 * completes the Workspace Upgrade.
 */

import { describe, expect, it } from 'vitest';
import {
  PROJECT_MAX_PROGRESS,
  PROJECT_REQUIRED_DAILY_ENTRIES,
  deriveActiveProject,
  getDailyProjectEntries,
  getProjectCompletionTrigger,
} from '../../pwa/js/personalSpace/v2/projectEngine.js';
import { createRewardTombstone } from '../../pwa/js/personalSpace/v2/rewardLedger.js';
import {
  REWARD_TYPES,
  WORKSPACE_PROJECT_KEY,
  getProjectCompletionRewardSpecs,
} from '../../pwa/js/personalSpace/v2/rewardRules.js';

// The entry id differs from its Source (the Session) so that what names a
// day (contributingSessionIds, completedBySessionId, the trigger's sourceId)
// is shown to be the Source.
function progress(sourceId, extra = {}) {
  const { sessionDate = null, ...rest } = extra;
  return {
    id: `reward:${sourceId}`,
    sourceId,
    rewardType: REWARD_TYPES.PROJECT_PROGRESS,
    rewardKey: WORKSPACE_PROJECT_KEY,
    amount: 25,
    createdAt: '2026-07-20T10:00:00.000Z',
    metadata: sessionDate ? { sessionDate } : {},
    ...rest,
  };
}

const ids = entries => entries.map(entry => entry.sourceId);

describe('getDailyProjectEntries', () => {
  it('keeps one entry a day: the earliest by creation time, then by id', () => {
    const entries = [
      progress('late', { sessionDate: '2026-07-20', createdAt: '2026-07-20T12:00:00.000Z' }),
      progress('b-early', { sessionDate: '2026-07-20', createdAt: '2026-07-20T09:00:00.000Z' }),
      progress('a-early', { sessionDate: '2026-07-20', createdAt: '2026-07-20T09:00:00.000Z' }),
      progress('day-before', { sessionDate: '2026-07-19', createdAt: '2026-07-21T00:00:00.000Z' }),
    ];
    expect(ids(getDailyProjectEntries(entries))).toEqual(['day-before', 'a-early']);
  });

  it('without a Session date each Source counts once, ahead of the dated ones', () => {
    const entries = [
      progress('dated', { sessionDate: '2026-07-20' }),
      progress('undated-b', { createdAt: undefined }),
      progress('undated-a', { createdAt: undefined }),
      // A second entry of the same Source is the same day.
      progress('same-source', { sourceId: 'undated-a', createdAt: '2026-07-20T11:00:00.000Z' }),
    ];
    // The Source's first entry is the one kept.
    expect(getDailyProjectEntries(entries).map(entry => entry.id))
      .toEqual(['reward:undated-a', 'reward:undated-b', 'reward:dated']);
  });

  it('counts only active progress of the project asked for', () => {
    const reversed = progress('reversed', { sessionDate: '2026-07-18', reversedAt: '2026-07-21T00:00:00.000Z' });
    const tombstoned = progress('tombstoned', { sessionDate: '2026-07-17' });
    const entries = [
      progress('counted', { sessionDate: '2026-07-20' }),
      progress('other-project', { sessionDate: '2026-07-19', rewardKey: 'garden' }),
      progress('gold', { sessionDate: '2026-07-16', rewardType: REWARD_TYPES.GOLD }),
      reversed,
      tombstoned,
    ];
    const tombstones = [createRewardTombstone(tombstoned)];
    expect(ids(getDailyProjectEntries(entries, tombstones))).toEqual(['counted']);
    expect(ids(getDailyProjectEntries(entries, tombstones, { projectId: 'garden' }))).toEqual(['other-project']);
  });
});

describe('deriveActiveProject', () => {
  const daysOf = (amounts, extra = {}) => amounts.map((amount, index) => progress(`day-${index + 1}`, {
    sessionDate: `2026-07-${String(20 + index).padStart(2, '0')}`,
    createdAt: `2026-07-${String(20 + index).padStart(2, '0')}T10:00:00.000Z`,
    amount,
    ...extra,
  }));

  it('an empty ledger is a project not started', () => {
    expect(deriveActiveProject()).toEqual({
      id: WORKSPACE_PROJECT_KEY,
      label: 'Workspace Upgrade',
      progress: 0,
      currentPhase: 0,
      completed: false,
      contributionCount: 0,
      contributingSessionIds: [],
      completedBySessionId: null,
      completedAt: null,
      nextRequirement: { type: 'daily-main-quest', remainingCompletions: PROJECT_REQUIRED_DAILY_ENTRIES },
    });
  });

  it('progress counts numbers only and stays within 0 to 100', () => {
    expect(deriveActiveProject(daysOf([25, '25', 'many', null])).progress).toBe(50);
    expect(deriveActiveProject(daysOf([-80, 25])).progress).toBe(0);
    expect(deriveActiveProject(daysOf([60, 60, 60])).progress).toBe(PROJECT_MAX_PROGRESS);
    expect(deriveActiveProject(daysOf([10, 15, 40])).currentPhase).toBe(2); // 65%: phase 2 until 75%
  });

  it('completes only on four days and full progress; the fourth day completes it', () => {
    const threeFull = deriveActiveProject(daysOf([50, 50, 50]));
    expect(threeFull).toMatchObject({ progress: 100, completed: false, currentPhase: 4 });
    expect(threeFull.nextRequirement).toEqual({ type: 'daily-main-quest', remainingCompletions: 1 });

    expect(deriveActiveProject(daysOf([10, 10, 10, 10, 10])).completed).toBe(false);
    expect(deriveActiveProject(daysOf([10, 10, 10, 10, 10])).nextRequirement.remainingCompletions).toBe(0);

    const done = deriveActiveProject(daysOf([25, 25, 25, 25, 25]));
    expect(done).toMatchObject({
      progress: 100,
      completed: true,
      contributionCount: 5,
      completedBySessionId: 'day-4',
      completedAt: '2026-07-23T10:00:00.000Z',
      nextRequirement: null,
    });
    expect(done.contributingSessionIds).toEqual(['day-1', 'day-2', 'day-3', 'day-4', 'day-5']);
  });

  it('a completing entry without a creation time leaves completedAt empty', () => {
    const days = daysOf([25, 25, 25, 25]);
    delete days[3].createdAt;
    expect(deriveActiveProject(days)).toMatchObject({ completed: true, completedBySessionId: 'day-4', completedAt: null });
  });
});

describe('getProjectCompletionTrigger', () => {
  it('is null until the project completes, then names the fourth day and the completion rewards', () => {
    const days = [1, 2, 3, 4, 5].map(day => progress(`day-${day}`, { sessionDate: `2026-07-2${day}` }));
    expect(getProjectCompletionTrigger(days.slice(0, 3))).toBeNull();
    // A fifth day changes nothing: the fourth completed it.
    const trigger = getProjectCompletionTrigger(days);
    expect(trigger.sourceId).toBe('day-4');
    expect(trigger.sourceEntry).toBe(days[3]);
    expect(trigger.project.completed).toBe(true);
    expect(trigger.rewardSpecs).toEqual(getProjectCompletionRewardSpecs(WORKSPACE_PROJECT_KEY));
  });
});
