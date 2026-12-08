/**
 * @vitest-environment jsdom
 */

// TEST-048: the V2 page's own wording of the world model, the edit-mode
// telemetry band, results without a ledger snapshot, and the two callbacks
// that can arrive after the page changed (a cloud photo, the reminder window).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ctl = vi.hoisted(() => ({
  patchModel: null,
  remindCallbacks: [],
  remindStops: 0,
  cloudCallbacks: [],
  cloudPhoto: null,
}));

vi.mock('../../pwa/js/personalSpace/v2/viewModels.js', async importOriginal => {
  const actual = await importOriginal();
  const wrap = build => (...args) => {
    const model = build(...args);
    return ctl.patchModel ? ctl.patchModel(model) : model;
  };
  return {
    ...actual,
    buildFullWorldViewModel: wrap(actual.buildFullWorldViewModel),
    buildEditViewModel: wrap(actual.buildEditViewModel),
  };
});

vi.mock('../../pwa/js/personalSpace/v2/remindWindow.js', async importOriginal => {
  const actual = await importOriginal();
  return {
    ...actual,
    watchRemindWindow: vi.fn(onChange => {
      ctl.remindCallbacks.push(onChange);
      return () => { ctl.remindStops += 1; };
    }),
  };
});

vi.mock('../../pwa/js/platform/proofCloud.js', async importOriginal => {
  const actual = await importOriginal();
  return {
    ...actual,
    withCloudAchievementPhoto: vi.fn((ownerId, sessions, photo, onLoaded) => {
      ctl.cloudCallbacks.push(onLoaded);
      return ctl.cloudPhoto || photo;
    }),
  };
});

vi.mock('../../pwa/js/personalSpace/v2/ui/orbitWindow.js', async importOriginal => {
  const actual = await importOriginal();
  return { ...actual, updateOrbitWindowAchievementPhoto: vi.fn() };
});

const { renderPersonalSpaceV2 } = await import('../../pwa/js/pages/personalSpaceV2.js');
const { updateOrbitWindowAchievementPhoto } = await import('../../pwa/js/personalSpace/v2/ui/orbitWindow.js');
const { formatRewardLine } = await import('../../pwa/js/personalSpace/v2/content/worldLabels.js');
const { orbitWindowRuntimeDestroyer } = await import('../../pwa/js/personalSpace/v2/runtime/pixiSceneRuntime.js');
const {
  createLocalTelemetryAdapter,
  setPersonalSpaceTelemetryAdapter,
} = await import('../../pwa/js/personalSpace/v2/telemetry.js');

function v2State(overrides = {}) {
  return {
    version: 2,
    ownerId: 'user-1',
    worldRevision: 3,
    weather: 'clear',
    economy: { openingGold: 50, earnedGold: 100, spentGold: 0, balanceGold: 150 },
    hiddenStats: { discipline: 1, depth: 3, vitality: 0, order: 0, courage: 0, craft: 0 },
    companion: { relationshipStage: 'stranger-observer' },
    activeProject: { id: 'workspace-upgrade', label: 'Workspace Upgrade', progress: 50 },
    inventory: { ownedItems: [{ id: 'plant' }] },
    world: { selectedSceneId: 'office-corner', selectedThemeId: 'default', placedItems: [], idleWindowLayouts: {} },
    rewardLedger: [],
    rewardTombstones: [],
    pendingRewardReveals: [],
    ...overrides,
  };
}

function coreState() {
  return {
    user: { id: 'user-1', name: 'Tester', totalXP: 600, streakDays: 3, newDayHour: 5 },
    tasks: [{ id: 'focus-a', name: 'Deep Work', category: 'focus', impactType: 'task', value: 'A' }],
    dailyPlan: ['focus-a'],
    sessions: [],
  };
}

function controllerResult(state = v2State()) {
  return {
    state,
    ledgerSnapshot: {
      ledger: state.rewardLedger,
      summary: {},
      project: state.activeProject,
      wallet: state.economy,
      hiddenStats: state.hiddenStats,
      companion: state.companion,
      pendingRewardReveals: state.pendingRewardReveals,
      worldRevision: state.worldRevision,
    },
  };
}

// A scene with one focusable spot that is none of the page's controls.
const sceneStub = () => '<div data-orbit-window><button type="button" class="scene-spot">spot</button></div>';

describe('Personal Space V2 page: model wording, telemetry band and late callbacks (TEST-048)', () => {
  let container;
  const cleanups = [];

  function render(extra = {}) {
    const mountWindow = extra.mountWindow || vi.fn(() => () => {});
    const cleanup = renderPersonalSpaceV2(container, {
      user: coreState().user,
      coreState: coreState(),
      reconcile: () => controllerResult(),
      renderWindow: sceneStub,
      effectiveDate: '2026-07-17',
      ...extra,
      mountWindow,
    });
    cleanups.push(cleanup);
    return { cleanup, mountWindow, mounted: () => mountWindow.mock.lastCall[1].model };
  }

  const detail = id => container.querySelector(`[data-v2-detail="${id}"]`);
  const detailLines = id => [...detail(id).querySelectorAll('p')].map(p => p.textContent);
  const hud = () => [...container.querySelectorAll('.personal-space-v2-hud-stats [role="listitem"]')].map(item => item.textContent);

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    ctl.patchModel = null;
    ctl.remindCallbacks = [];
    ctl.remindStops = 0;
    ctl.cloudCallbacks = [];
    ctl.cloudPhoto = null;
    vi.mocked(updateOrbitWindowAchievementPhoto).mockClear();
  });

  afterEach(() => {
    while (cleanups.length) cleanups.pop()();
    // Cleanup schedules the scene runtime's destruction in 0 ms: no timer
    // outlives the test.
    orbitWindowRuntimeDestroyer.destroyNow();
    setPersonalSpaceTelemetryAdapter(null);
    delete window.navigate;
    delete window.startFocus;
    localStorage.clear();
    document.body.innerHTML = '';
  });

  describe('the Main Quest', () => {
    it('with no target and no task name, offers 開始「專注任務」 and the button goes home', () => {
      window.navigate = vi.fn();
      ctl.patchModel = model => ({ ...model, mainQuest: { ...model.mainQuest, completed: false, actionTarget: null, taskId: null } });
      const { mounted } = render();

      expect(mounted().mainQuest.ctaLabel).toBe('開始「專注任務」');
      expect(mounted().mainQuest.label).toBe('完成一段至少 25 分鐘的 A／S 級專注任務');
      expect(detailLines('quest')).toEqual(['開始「專注任務」']);

      container.querySelector('[data-v2-main-quest]').click();
      expect(window.navigate).toHaveBeenCalledWith('home');
    });

    it('with a target that names no task, still offers 開始「專注任務」', () => {
      ctl.patchModel = model => ({
        ...model,
        mainQuest: { ...model.mainQuest, completed: false, actionTarget: { kind: 'start-focus' } },
      });
      const { mounted } = render();
      expect(mounted().mainQuest.ctaLabel).toBe('開始「專注任務」');
    });
  });

  describe('a pending reveal', () => {
    const renderReveal = reveal => {
      ctl.patchModel = model => ({ ...model, pendingReveal: reveal });
      return render().mounted().pendingReveal;
    };

    it('a stage-up keeps its own title and the lines the controller wrote', () => {
      const shown = renderReveal({ id: 'r1', title: '成為熟識', relationshipStage: 'acquaintance', lines: ['夥伴更了解你了'] });
      expect(shown).toMatchObject({ id: 'r1', title: '成為熟識', lines: ['夥伴更了解你了'] });
      expect(hud()).toContain('待揭曉事件 1');
    });

    it('a title without a stage is replaced; a reversal says the world went back, its rewards become lines', () => {
      const rewards = [{ rewardType: 'project_progress', amount: 25, direction: 'reversed' }, { rewardType: 'gold', amount: 0 }];
      const shown = renderReveal({ id: 'r2', title: '不該出現', direction: 'reversal', rewards });
      expect(shown.title).toBe('世界狀態已回復');
      expect(shown.lines).toEqual(rewards.map(reward => formatRewardLine(reward)));
      expect(shown.lines).toHaveLength(2);
    });

    it('a stage without a title, and no lines or rewards: the general title and no lines', () => {
      const shown = renderReveal({ id: 'r3', relationshipStage: 'acquaintance', direction: 'forward', lines: 'not a list' });
      expect(shown.title).toBe('世界有了新變化');
      expect(shown.lines).toEqual([]);
    });

    it('none: the HUD says there is nothing waiting', () => {
      const shown = renderReveal(null);
      expect(shown).toBeNull();
      expect(hud()).toContain('無待處理事件');
    });
  });

  describe('the active project', () => {
    it('another project keeps its own name; an unknown phase keeps its own label; a finished one says so', () => {
      ctl.patchModel = model => ({
        ...model,
        activeProject: {
          ...model.activeProject,
          id: 'garden',
          label: '<花園>',
          progress: 40,
          currentPhase: 'unknown-phase',
          currentPhaseLabel: '自訂階段',
          nextRequirement: null,
        },
      });
      const { mounted } = render();

      expect(mounted().activeProject).toMatchObject({ label: '<花園>', currentPhaseLabel: '自訂階段', nextRequirement: null });
      expect(detail('project').querySelector('h2').textContent).toBe('<花園> · 40%');
      expect(detail('project').innerHTML).toContain('&lt;花園&gt;');
      expect(detailLines('project')).toEqual(['自訂階段', '專案已完成']);
    });

    it('a known phase is named by the page; an unknown phase with no label shows nothing rather than "undefined"', () => {
      ctl.patchModel = model => ({
        ...model,
        activeProject: { ...model.activeProject, currentPhase: 'basic-desk', currentPhaseLabel: 'Basic desk' },
      });
      render();
      expect(detailLines('project')[0]).toBe('基礎書桌');

      cleanups.pop()();
      ctl.patchModel = model => ({
        ...model,
        activeProject: { ...model.activeProject, currentPhase: 'unknown-phase', currentPhaseLabel: undefined },
      });
      render();
      expect(detailLines('project')[0]).toBe('');
    });

    it('the next requirement always reads as the page wrote it, whatever the model counted', () => {
      ctl.patchModel = model => ({
        ...model,
        activeProject: { ...model.activeProject, nextRequirement: { remainingCompletions: 2, label: 'Two more' } },
      });
      const { mounted } = render();
      expect(mounted().activeProject.nextRequirement).toEqual({
        remainingCompletions: 2,
        label: '完成每日主線任務，推進下一個工作空間階段',
      });
      expect(detailLines('project')[1]).toBe('完成每日主線任務，推進下一個工作空間階段');
    });
  });

  describe('the HUD', () => {
    it('without a player level shows level 1; an unknown momentum is shown as given, escaped', () => {
      ctl.patchModel = model => ({ ...model, player: undefined, momentum: 'surging<b>' });
      render();
      expect(hud()).toEqual(expect.arrayContaining(['等級 1', 'Momentum surging<b>']));
      expect(container.querySelector('.personal-space-v2-hud-stats').innerHTML).toContain('surging&lt;b&gt;');
    });

    it('a Pro member gets the ✦ Pro mark; others do not (#364 review P3-1)', () => {
      ctl.patchModel = model => ({ ...model, proMark: true });
      render();
      const mark = container.querySelector('.personal-space-v2-hud-stats .personal-space-v2-pro');
      expect(mark.textContent).toBe('✦ Pro');
      expect(mark.getAttribute('aria-label')).toBe('Orbit Pro 會員');
      expect(mark.getAttribute('role')).toBe('listitem');

      cleanups.pop()();
      ctl.patchModel = model => ({ ...model, proMark: false });
      render();
      expect(container.querySelector('.personal-space-v2-pro')).toBeNull();
    });

    it('a known momentum is named', () => {
      ctl.patchModel = model => ({ ...model, player: { level: { level: 7 } }, momentum: 'peak' });
      render();
      expect(hud()).toEqual(expect.arrayContaining(['等級 7', 'Momentum 巔峰']));
    });
  });

  describe('what the reconciliation returns', () => {
    it('a player with no sessions list is reconciled with an empty one', () => {
      const reconcile = vi.fn(() => controllerResult());
      const { sessions: _sessions, ...withoutSessions } = coreState();
      render({ coreState: withoutSessions, reconcile });
      expect(reconcile).toHaveBeenCalledWith(expect.objectContaining({ sessions: [] }));
      expect(container.querySelector('[data-personal-space-v2]')).not.toBeNull();
    });

    it('a result with only the reconciliation is read from it; with neither snapshot, from the stored state', () => {
      const state = v2State();   // the stored project is at 50%
      const progress = () => container.querySelector('[data-v2-open-detail="project"] small').textContent;
      render({ reconcile: () => ({ state, reconciliation: { ledger: [], summary: {}, project: { ...state.activeProject, progress: 80 } } }) });
      expect(container.querySelector('[data-personal-space-v2]').dataset.mode).toBe('full-world');
      expect(progress()).toBe('80%');

      cleanups.pop()();
      render({ reconcile: () => ({ state }) });
      expect(container.querySelector('[data-personal-space-v2]').dataset.mode).toBe('full-world');
      expect(progress()).toBe('50%');
    });
  });

  describe('edit_mode_opened', () => {
    const bandFor = inventory => {
      const telemetry = createLocalTelemetryAdapter();
      setPersonalSpaceTelemetryAdapter(telemetry);
      render({ reconcile: () => controllerResult(v2State({ inventory })) });
      container.querySelector('.personal-space-v2-mode-switch [data-v2-mode="edit"]').click();
      // Asking for Edit Mode while in it redraws but is not a second opening.
      container.querySelector('.personal-space-v2-mode-switch [data-v2-mode="edit"]').click();
      const events = telemetry.getEvents().filter(event => event.eventName === 'edit_mode_opened');
      cleanups.pop()();
      expect(events).toHaveLength(1);
      return events[0].properties.ownedCountBand;
    };
    const owned = count => ({ ownedItems: Array.from({ length: count }, (_, index) => ({ id: `item-${index}` })) });

    it('a model with no scene id is reported as the office corner', () => {
      const telemetry = createLocalTelemetryAdapter();
      setPersonalSpaceTelemetryAdapter(telemetry);
      ctl.patchModel = model => ({ ...model, sceneId: undefined });
      render();
      container.querySelector('[data-v2-mode="edit"]').click();
      const [event] = telemetry.getEvents().filter(entry => entry.eventName === 'edit_mode_opened');
      expect(event.properties).toEqual(expect.objectContaining({ sceneId: 'office-corner', ownedCountBand: '1-4' }));
    });

    it('bands the number of owned items: 0, 1-4, 5-9, 10+', () => {
      expect(bandFor(undefined)).toBe('0');
      expect(bandFor({ ownedItems: 'not a list' })).toBe('0');
      expect(bandFor(owned(0))).toBe('0');
      expect(bandFor(owned(1))).toBe('1-4');
      expect(bandFor(owned(4))).toBe('1-4');
      expect(bandFor(owned(5))).toBe('5-9');
      expect(bandFor(owned(9))).toBe('5-9');
      expect(bandFor(owned(10))).toBe('10+');
    });
  });

  describe('a cloud photo that arrives later', () => {
    it('updates the frame in place: no redraw, the open detail stays; after cleanup it is ignored', () => {
      const { cleanup, mountWindow } = render();
      container.querySelector('[data-v2-open-detail="companion"]').click();
      const frame = container.querySelector('[data-orbit-window]');
      const mounts = mountWindow.mock.calls.length;

      ctl.cloudPhoto = { status: 'selected', src: 'data:image/png;base64,AAAA', sessionId: 's-1' };
      ctl.cloudCallbacks.at(-1)();
      expect(updateOrbitWindowAchievementPhoto).toHaveBeenCalledTimes(1);
      expect(updateOrbitWindowAchievementPhoto).toHaveBeenCalledWith(frame, ctl.cloudPhoto);
      expect(mountWindow.mock.calls.length).toBe(mounts);
      expect(container.querySelector('[data-orbit-window]')).toBe(frame);
      expect(detail('companion').hidden).toBe(false);

      const late = ctl.cloudCallbacks.at(-1);
      cleanup();
      late();
      expect(updateOrbitWindowAchievementPhoto).toHaveBeenCalledTimes(1);
    });
  });

  describe('the reminder window', () => {
    it('a change after cleanup draws nothing', () => {
      const { cleanup, mountWindow } = render();
      const onChange = ctl.remindCallbacks.at(-1);
      cleanup();
      expect(ctl.remindStops).toBe(1);
      const html = container.innerHTML;
      onChange();
      expect(mountWindow).toHaveBeenCalledTimes(1);
      expect(container.innerHTML).toBe(html);
    });

    it('a detail opened from a scene spot the new page has not: closing returns focus to the dock button', () => {
      const { mountWindow } = render();
      const spot = container.querySelector('.scene-spot');
      spot.focus();
      mountWindow.mock.lastCall[1].onProject();
      expect(detail('project').hidden).toBe(false);

      ctl.remindCallbacks.at(-1)();
      expect(mountWindow).toHaveBeenCalledTimes(2);
      expect(container.contains(spot)).toBe(false);
      expect(detail('project').hidden).toBe(false);

      container.querySelector('[data-v2-close-detail]').click();
      expect(container.querySelector('[data-v2-detail-panel]').hidden).toBe(true);
      expect(document.activeElement).toBe(container.querySelector('[data-v2-open-detail="project"]'));
    });
  });
});
