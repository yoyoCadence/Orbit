// TEST-037: the parts of buildPersonalSpaceV2Snapshot (viewModels.js) that
// personalSpaceV2ViewModel.test.js does not reach: which day is "today",
// where project progress is read from, a Main Quest completed only by the
// dated summary, which rewards a pending reveal shows, the recent world
// change fallbacks, the protagonist with strong Momentum, the most recent
// Session, and the snapshot being a frozen copy of its inputs.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildPersonalSpaceV2Snapshot,
  getTimeBand,
  getWeather,
  isMainQuestSessionEligible,
  selectProtagonistState,
} from '../../pwa/js/personalSpace/v2/viewModels.js';
import { RELATIONSHIP_STAGES } from '../../pwa/js/personalSpace/v2/content/worldLabels.js';

const DATE = '2026-07-20';
const NOON = new Date(2026, 6, 20, 12);

const focusTask = { id: 'focus-a', name: 'Focus A', category: 'focus', impactType: 'task', value: 'A' };

function build({ coreState = {}, v2State = {}, ledgerSnapshot = {}, ...rest } = {}) {
  return buildPersonalSpaceV2Snapshot({
    coreState: { user: {}, tasks: [], dailyPlan: [], sessions: [], ...coreState },
    v2State: { world: {}, ...v2State },
    ledgerSnapshot,
    effectiveDate: DATE,
    now: NOON,
    ...rest,
  });
}

function reward(id, overrides = {}) {
  return {
    id,
    sourceId: 'session-1',
    rewardType: 'hidden_stat',
    rewardKey: 'depth',
    amount: 1,
    createdAt: `${DATE}T09:00:00.000Z`,
    reversedAt: null,
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('the effective day', () => {
  it('an explicit date wins, then the core state one, else the clock with the user\'s new-day hour', () => {
    expect(build({ effectiveDate: ' 2026-07-19 ' }).effectiveDate).toBe('2026-07-19');
    expect(build({ effectiveDate: '  ', coreState: { effectiveDate: ' 2026-07-18 ' } }).effectiveDate)
      .toBe('2026-07-18');
    expect(build({ effectiveDate: undefined, now: new Date(2026, 6, 20, 4, 59) }).effectiveDate)
      .toBe('2026-07-19');
    expect(build({ effectiveDate: undefined, now: new Date(2026, 6, 20, 5) }).effectiveDate).toBe(DATE);
    expect(build({
      effectiveDate: undefined,
      now: new Date(2026, 6, 20, 0, 30),
      coreState: { user: { newDayHour: 0 } },
    }).effectiveDate).toBe(DATE);
    expect(build({
      effectiveDate: undefined,
      now: new Date(2026, 6, 20, 2, 59),
      coreState: { user: { newDayHour: 3 } },
    }).effectiveDate).toBe('2026-07-19');
  });

  it('an unreadable or missing time falls back to the real clock', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 6, 21, 18));
    const unreadable = build({ effectiveDate: undefined, now: 'not a time' });
    expect(unreadable.effectiveDate).toBe('2026-07-21');
    expect(unreadable.timeBand).toBe('evening');
    expect(build({ effectiveDate: undefined, now: undefined }).effectiveDate).toBe('2026-07-21');
  });

  it('the time band follows the given time, as a Date, a timestamp string or an hour', () => {
    expect(build({ now: new Date(2026, 6, 20, 4) }).timeBand).toBe('night');
    expect(build({ now: new Date(2026, 6, 20, 6) }).timeBand).toBe('morning');
    expect(getTimeBand(new Date(2026, 6, 20, 18))).toBe('evening');
    expect(getTimeBand('2026-07-20T12:00:00')).toBe('day');
    // Hours, not timestamps: as timestamps 12 ms and 22 ms fall in the same
    // local hour in every time zone, so they could not give two bands.
    expect(getTimeBand(12)).toBe('day');
    expect(getTimeBand(22)).toBe('night');
  });
});

describe('project progress', () => {
  it('a custom project reads its own key from the ledger progress', () => {
    const snapshot = build({ ledgerSnapshot: { project: { id: 'custom', label: 'Custom' }, projectProgress: { custom: 60 } } });
    expect(snapshot.activeProject).toMatchObject({
      id: 'custom',
      label: 'Custom',
      progress: 60,
      currentPhase: 'light-and-storage',
      completed: false,
      nextRequirement: { amount: 15, targetProgress: 75, nextPhase: 'monitor-and-planning-board' },
    });
  });

  it('the summary\'s progress under a known key; a plain number is rounded', () => {
    expect(build({ ledgerSnapshot: { summary: { projectProgress: { 'workspace-upgrade-v1': 30 } } } }).activeProject)
      .toMatchObject({ id: 'workspace-upgrade', progress: 30, currentPhase: 'basic-desk' });
    expect(build({ ledgerSnapshot: { aggregate: { project_progress: 74.6 } } }).activeProject)
      .toMatchObject({ progress: 75, currentPhase: 'monitor-and-planning-board' });
    expect(build({ ledgerSnapshot: { aggregates: { projectProgress: { 'main-focus': 25 } } } }).activeProject)
      .toMatchObject({ progress: 25, currentPhase: 'basic-desk' });
  });

  it('progress is kept between 0 and 100; at 100 the project is complete with no next step', () => {
    expect(build({ v2State: { activeProject: { progress: 140, completedAt: '2026-07-19T10:00:00.000Z' } } }).activeProject)
      .toMatchObject({
        progress: 100,
        completed: true,
        currentPhase: 'formal-workstation',
        completedAt: '2026-07-19T10:00:00.000Z',
        nextRequirement: null,
      });
    expect(build({ v2State: { activeProject: { progress: -5 } } }).activeProject).toMatchObject({
      progress: 0,
      currentPhase: 'empty-work-corner',
      nextRequirement: { amount: 25, targetProgress: 25, nextPhase: 'basic-desk' },
    });
    expect(build({ v2State: { activeProject: { amount: 10 } } }).activeProject).toMatchObject({
      progress: 10,
      nextRequirement: { amount: 15, targetProgress: 25 },
    });
    expect(build({ v2State: { activeProject: { value: 55 } } }).activeProject.progress).toBe(55);
    expect(build().activeProject).toMatchObject({ id: 'workspace-upgrade', progress: 0, label: 'Workspace Upgrade' });
  });
});

describe('the Main Quest', () => {
  it('an S-value Session of 25 minutes counts; shorter, partial or another day does not', () => {
    const session = { date: DATE, result: 'complete', impactType: 'task', value: 'S', durationMinutes: 25 };
    expect(isMainQuestSessionEligible(session, DATE)).toBe(true);
    expect(isMainQuestSessionEligible(session)).toBe(true);
    expect(isMainQuestSessionEligible({ ...session, durationMinutes: 24 }, DATE)).toBe(false);
    expect(isMainQuestSessionEligible({ ...session, result: 'partial' }, DATE)).toBe(false);
    expect(isMainQuestSessionEligible({ ...session, value: 'B' }, DATE)).toBe(false);
    expect(isMainQuestSessionEligible(session, '2026-07-21')).toBe(false);
  });

  it('completed only by the dated summary: the button names the planned task', () => {
    for (const ledgerSnapshot of [
      { summary: { questProgress: { [`main-focus:${DATE}`]: 1 } } },
      { summary: { quest_progress: { [`main-focus:${DATE}`]: 1 } } },
      { questProgress: { [`main-focus:${DATE}`]: 1 } },
    ]) {
      const { mainQuest } = build({ coreState: { tasks: [focusTask], dailyPlan: ['focus-a'] }, ledgerSnapshot });
      expect(mainQuest).toMatchObject({
        completed: true,
        progress: 1,
        percent: 100,
        completionSourceSessionId: null,
        taskId: 'focus-a',
        ctaLabel: 'Daily Main Quest complete',
        actionTarget: { kind: 'completed', taskName: 'Focus A', route: null, source: 'completed-session' },
      });
    }
  });

  it('a quest reward of 0 is not a completion and does not hide the day\'s winner; more than 1 still counts as one', () => {
    const quest = amount => reward('quest', { rewardType: 'quest_progress', rewardKey: `main-focus:${DATE}`, amount });
    expect(build({ ledgerSnapshot: { activeRewards: [quest(0)] } }).mainQuest.completed).toBe(false);
    expect(build({
      ledgerSnapshot: { activeRewards: [quest(0)], dailyQuestWinners: [{ id: 'winner', date: DATE }] },
    }).mainQuest).toMatchObject({ completed: true, completionSourceSessionId: 'winner' });
    expect(build({ ledgerSnapshot: { activeRewards: [quest(3)] } }).mainQuest).toMatchObject({ progress: 1, percent: 100 });
  });

  it('a completed quest names the winning Session\'s own task over the planned one', () => {
    const { mainQuest } = build({
      coreState: {
        tasks: [focusTask],
        dailyPlan: ['focus-a'],
        sessions: [{ id: 'session-1', date: DATE, taskId: 'focus-b', taskName: 'Focus B' }],
      },
      ledgerSnapshot: {
        activeRewards: [reward('quest', { rewardType: 'quest_progress', rewardKey: `main-focus:${DATE}` })],
      },
    });
    expect(mainQuest).toMatchObject({
      completionSourceSessionId: 'session-1',
      taskId: 'focus-b',
      actionTarget: { taskName: 'Focus B' },
    });
  });
});

describe('the pending reveal', () => {
  const entries = [
    reward('e1'),
    reward('e2', { createdAt: `${DATE}T10:00:00.000Z` }),
    reward('e3', { sourceId: 'session-2' }),
    reward('gone', { reversedAt: `${DATE}T11:00:00.000Z` }),
  ];

  it('the first reveal not yet played, with the rewards of its Session', () => {
    const { pendingReveal } = build({
      v2State: {
        pendingRewardReveals: [
          { id: 'played', consumed: true, sourceId: 'session-2' },
          { id: 'seen', consumedAt: `${DATE}T08:00:00.000Z`, sourceId: 'session-2' },
          null,
          { id: 'next', sourceId: 'session-1' },
        ],
      },
      ledgerSnapshot: { activeRewards: entries },
    });
    expect(pendingReveal.id).toBe('next');
    expect(pendingReveal.rewards.map(entry => entry.id)).toEqual(['e1', 'e2']);
  });

  it('its rewards by its list of ids (missing and reversed ones left out), by its own id, or as given', () => {
    const withReveal = reveal => build({
      ledgerSnapshot: { ledger: entries, pendingRewardReveals: [reveal] },
    }).pendingReveal;
    expect(withReveal({ id: 'r', rewardIds: ['e3', 'missing', 'gone', 'e1'] }).rewards.map(entry => entry.id))
      .toEqual(['e3', 'e1']);
    expect(withReveal({ id: 'e3', sourceId: 'session-1' }).rewards.map(entry => entry.id)).toEqual(['e3']);
    expect(withReveal({ id: 'r', rewards: [{ id: 'given' }] }).rewards).toEqual([{ id: 'given' }]);
    expect(withReveal({ id: 'r' }).rewards).toEqual([]);
  });

  it('a reveal given directly wins over the queue; none means none', () => {
    expect(build({
      v2State: { pendingRewardReveals: [{ id: 'queued' }] },
      ledgerSnapshot: { pendingRewardReveal: { id: 'direct' } },
    }).pendingReveal.id).toBe('direct');
    expect(build().pendingReveal).toBeNull();
  });
});

describe('the recent world change', () => {
  const entries = [
    reward('e1', { createdAt: `${DATE}T09:00:00.000Z` }),
    reward('e2', { createdAt: `${DATE}T10:00:00.000Z`, rewardType: 'gold', rewardKey: 'daily-main-quest', amount: 100 }),
    reward('e3', { createdAt: `${DATE}T10:00:00.000Z`, rewardType: undefined, type: 'legacy', rewardKey: undefined, key: 'k' }),
    // The largest id, but older: real ids (reward:<ruleset>:<source>:…) do not sort by time.
    reward('e9', { createdAt: `${DATE}T08:00:00.000Z` }),
  ];

  it('the stored one, else the pending reveal\'s, else the remembered reward, else the newest reward', () => {
    const stored = { id: 'stored' };
    expect(build({ v2State: { recentWorldChange: stored }, ledgerSnapshot: { activeRewards: entries } }).recentWorldChange)
      .toEqual(stored);

    expect(build({
      v2State: { pendingRewardReveals: [{ id: 'r', worldChange: { id: 'from-reveal' } }] },
      ledgerSnapshot: { activeRewards: entries },
    }).recentWorldChange).toEqual({ id: 'from-reveal' });

    expect(build({
      v2State: { recentWorldChangeEventId: 'e2' },
      ledgerSnapshot: { activeRewards: entries },
    }).recentWorldChange).toEqual({
      id: 'e2',
      sourceId: 'session-1',
      type: 'gold',
      key: 'daily-main-quest',
      amount: 100,
      createdAt: `${DATE}T10:00:00.000Z`,
      metadata: {},
    });

    // Newest by time; between two at the same time, the larger id.
    expect(build({ ledgerSnapshot: { activeRewards: entries } }).recentWorldChange)
      .toMatchObject({ id: 'e3', type: 'legacy', key: 'k' });
  });

  it('a remembered reward that is no longer active shows nothing; no rewards, nothing', () => {
    expect(build({
      ledgerSnapshot: { recentWorldChangeEventId: 'reversed', activeRewards: entries },
    }).recentWorldChange).toBeNull();
    expect(build().recentWorldChange).toBeNull();
  });
});

describe('the protagonist and the most recent Session', () => {
  it('works with strong or peak Momentum when nothing else is going on; otherwise idles', () => {
    expect(selectProtagonistState({ momentum: { state: 'strong' } })).toMatchObject({ state: 'work', reasonKey: 'momentum' });
    expect(selectProtagonistState({ momentum: { state: 'peak' } }).state).toBe('work');
    expect(selectProtagonistState({ momentum: { state: 'stable' } }).state).toBe('idle');
    expect(selectProtagonistState()).toMatchObject({ state: 'idle', reasonKey: 'ready' });
    // A recent rest still wins over Momentum; an invalid Session is passed over.
    expect(selectProtagonistState({
      recentSessions: [{ result: 'invalid', impactType: 'task' }, { result: 'complete', impactType: 'recovery' }],
      momentum: { state: 'peak' },
    }).state).toBe('rest');
  });

  it('the most recent Session today: the latest completion, then the larger id', () => {
    const at = (id, impactType, completedAt = `${DATE}T10:00:00.000Z`) => ({
      id, date: DATE, completedAt, result: 'complete', impactType, value: 'B', durationMinutes: 10,
    });
    expect(build({ coreState: { sessions: [at('b', 'recovery'), at('a', 'task')] } }).playerState).toBe('rest');
    expect(build({ coreState: { sessions: [at('a', 'recovery'), at('b', 'task')] } }).playerState).not.toBe('rest');
    expect(build({
      coreState: { sessions: [at('z', 'task', `${DATE}T09:00:00.000Z`), at('a', 'recovery', `${DATE}T11:00:00.000Z`)] },
    }).playerState).toBe('rest');
    // Yesterday's rest is not today's.
    expect(build({
      coreState: { sessions: [{ ...at('r', 'recovery'), date: '2026-07-19', completedAt: '2026-07-19T23:00:00.000Z' }] },
    }).playerState).not.toBe('rest');
  });
});

describe('the snapshot inputs', () => {
  it('positional arguments give the same snapshot as the input object', () => {
    const coreState = { user: { id: 'u1', name: 'Tester' }, tasks: [focusTask], dailyPlan: ['focus-a'], sessions: [] };
    const v2State = { world: { selectedSceneId: 'office-corner' }, worldRevision: 2 };
    const ledgerSnapshot = { summary: { gold: 40 } };
    const options = { effectiveDate: DATE, now: NOON };

    expect(buildPersonalSpaceV2Snapshot(coreState, v2State, ledgerSnapshot, options))
      .toEqual(buildPersonalSpaceV2Snapshot({ coreState, v2State, ledgerSnapshot, ...options }));
    expect(buildPersonalSpaceV2Snapshot({ coreState, personalSpaceState: v2State, ledgerSnapshot, options }))
      .toEqual(buildPersonalSpaceV2Snapshot({ coreState, v2State, ledgerSnapshot, ...options }));
  });

  it('missing inputs give the defaults', () => {
    const snapshot = buildPersonalSpaceV2Snapshot(null, null, null, { effectiveDate: DATE, now: NOON });
    expect(snapshot).toMatchObject({
      effectiveDate: DATE,
      worldRevision: 0,
      sceneId: 'rough-room',
      selectedThemeId: 'default',
      weather: 'clear',
      relationshipStage: RELATIONSHIP_STAGES[0],
      wallet: { openingGold: 0, earnedGold: 0, spentGold: 0, balanceGold: 0, revision: 0 },
      player: { id: null, name: null, currentStreak: 0 },
      pendingReveal: null,
      recentWorldChange: null,
      achievementPhoto: { status: 'empty' },
    });
    expect(getWeather('snow')).toBe('clear');
    expect(build({ v2State: { world: { weather: 'rain' } } }).weather).toBe('rain');
  });

  it('is a frozen copy: later changes to the inputs, Dates included, do not reach it', () => {
    const placedAt = new Date(2026, 6, 20, 9);
    const desk = { id: 'desk', placedAt };
    const world = { placedItems: [desk, desk] };
    const snapshot = build({ v2State: { world } });

    const [first, second] = snapshot.placedItems;
    expect(first).not.toBe(desk);
    expect(first.placedAt).toBeInstanceOf(Date);
    expect(first.placedAt).not.toBe(placedAt);
    expect(first.placedAt.getTime()).toBe(placedAt.getTime());
    // The same object twice stays one object in the copy.
    expect(second).toBe(first);
    expect(Object.isFrozen(first)).toBe(true);
    expect(Object.isFrozen(snapshot.placedItems)).toBe(true);

    placedAt.setFullYear(2030);
    desk.id = 'changed';
    world.placedItems.push({ id: 'late' });
    expect(snapshot.placedItems).toHaveLength(2);
    expect(first.id).toBe('desk');
    expect(first.placedAt.getFullYear()).toBe(2026);
  });
});
