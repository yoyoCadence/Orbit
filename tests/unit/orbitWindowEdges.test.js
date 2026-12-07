/**
 * @vitest-environment jsdom
 */

// TEST-042: the Orbit Window paths no other test reaches. A missing root or
// button; a reveal whose time ran out while it was held; the scene failing,
// or settling after cleanup; the idle start; a runtime without release; the
// uncover without animation frames; no MutationObserver; the photo update
// without a frame; and the reward lines.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mountOrbitWindow,
  renderOrbitWindow,
  updateOrbitWindowAchievementPhoto,
} from '../../pwa/js/personalSpace/v2/ui/orbitWindow.js';
import {
  createLocalTelemetryAdapter,
  setPersonalSpaceTelemetryAdapter,
} from '../../pwa/js/personalSpace/v2/telemetry.js';

const DEFAULT_NOTE = '場景會在進入可視區後載入；任務功能不需等待。';
const FALLBACK_NOTE = '互動場景暫時無法載入，已保留靜態世界與所有任務功能。';

// Telemetry drops an event id it has already seen, for the whole module, so
// every model gets its own world revision and every reveal its own id.
let revision = 0;
const nextRevision = () => {
  revision += 1;
  return revision;
};

function makeRuntime(overrides = {}) {
  return {
    mount: vi.fn(() => Promise.resolve()),
    suspend: vi.fn(),
    resume: vi.fn(),
    release: vi.fn(),
    ...overrides,
  };
}

describe('Orbit Window edges', () => {
  let hidden;
  let originalHidden;
  let telemetry;
  let cleanups;
  let removedGlobals;

  beforeEach(() => {
    vi.useFakeTimers();
    cleanups = [];
    removedGlobals = [];
    originalHidden = Object.getOwnPropertyDescriptor(document, 'hidden');
    hidden = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    telemetry = createLocalTelemetryAdapter();
    setPersonalSpaceTelemetryAdapter(telemetry);
  });

  afterEach(() => {
    cleanups.forEach(cleanup => cleanup());
    // Before the real timers: a stub over a faked global would otherwise put
    // the fake back.
    vi.unstubAllGlobals();
    vi.useRealTimers();
    removedGlobals.forEach(([name, descriptor]) => Object.defineProperty(globalThis, name, descriptor));
    setPersonalSpaceTelemetryAdapter(null);
    document.body.innerHTML = '';
    if (originalHidden) Object.defineProperty(document, 'hidden', originalHidden);
    else delete document.hidden;
  });

  // `in` still finds a global stubbed as undefined: remove it instead.
  function removeGlobal(name) {
    removedGlobals.push([name, Object.getOwnPropertyDescriptor(globalThis, name)]);
    delete globalThis[name];
    expect(name in globalThis).toBe(false);
  }

  function mount({ model = {}, runtime = makeRuntime(), renderMode, ...options } = {}) {
    const onRevealConsumed = vi.fn();
    const shell = document.createElement('div');
    shell.innerHTML = renderOrbitWindow(model, { renderMode });
    document.body.appendChild(shell);
    const root = shell.querySelector('[data-orbit-window]');
    const cleanup = mountOrbitWindow(root, { model, renderMode, runtime, onRevealConsumed, ...options });
    cleanups.push(cleanup);
    return { root, runtime, onRevealConsumed, cleanup };
  }

  const setHidden = value => {
    hidden = value;
    document.dispatchEvent(new Event('visibilitychange'));
  };
  const events = name => telemetry.getEvents()
    .filter(event => event.eventName === name)
    .map(event => event.properties);
  const host = root => root.querySelector('[data-orbit-runtime-host]');
  const note = root => root.querySelector('[data-orbit-runtime-note]');

  describe('mounting', () => {
    it('returns a cleanup that does nothing for a missing root', async () => {
      const runtime = makeRuntime();
      const cleanup = mountOrbitWindow(null, {
        runtime,
        model: { pendingReveal: { id: 'reveal:t042:no-root' } },
      });
      expect(cleanup).toBeTypeOf('function');
      expect(() => cleanup()).not.toThrow();
      expect(() => mountOrbitWindow()()).not.toThrow();
      await vi.runAllTimersAsync();
      expect(runtime.mount).not.toHaveBeenCalled();
      expect(runtime.release).not.toHaveBeenCalled();
      expect(telemetry.getEvents()).toEqual([]);
    });

    it('binds the buttons that are there and skips the ones that are not', async () => {
      const shell = document.createElement('div');
      shell.innerHTML = renderOrbitWindow({});
      document.body.appendChild(shell);
      const root = shell.querySelector('[data-orbit-window]');
      root.querySelector('[data-orbit-companion]').remove();
      root.querySelector('[data-orbit-main-quest]').remove();
      const onOpenWorld = vi.fn();
      const onProject = vi.fn();
      const onCompanion = vi.fn();
      const onMainQuest = vi.fn();
      const cleanup = mountOrbitWindow(root, {
        runtime: makeRuntime(),
        onOpenWorld,
        onProject,
        onCompanion,
        onMainQuest,
      });
      cleanups.push(cleanup);

      root.querySelector('[data-orbit-open-world]').click();
      root.querySelector('[data-orbit-project]').click();
      expect(onOpenWorld).toHaveBeenCalledTimes(1);
      expect(onProject).toHaveBeenCalledWith(expect.objectContaining({ id: 'workspace-upgrade-v1' }));
      expect(onCompanion).not.toHaveBeenCalled();
      expect(onMainQuest).not.toHaveBeenCalled();
    });

    it('never starts a scene in a root without a runtime host', async () => {
      const root = document.createElement('section');
      document.body.appendChild(root);
      const runtime = makeRuntime();
      // With a phase the telemetry accepts, so a stray viewed event would show.
      const cleanup = mountOrbitWindow(root, {
        runtime,
        model: { worldRevision: nextRevision(), activeProject: { currentPhase: 'basic-desk' } },
      });
      await vi.runAllTimersAsync();
      expect(runtime.mount).not.toHaveBeenCalled();
      expect(telemetry.getEvents()).toEqual([]);
      cleanup();
      expect(runtime.release).toHaveBeenCalledWith(null);
    });
  });

  describe('starting the scene', () => {
    it('starts it when the browser is idle, within 1.2 s', async () => {
      const idle = [];
      const requestIdleCallback = vi.fn(callback => {
        idle.push(callback);
        return 41;
      });
      vi.stubGlobal('requestIdleCallback', requestIdleCallback);
      vi.stubGlobal('cancelIdleCallback', vi.fn());
      const worldRevision = nextRevision();
      const { root, runtime } = mount({ model: { worldRevision } });

      expect(requestIdleCallback).toHaveBeenCalledWith(expect.any(Function), { timeout: 1200 });
      await vi.runAllTimersAsync();
      expect(runtime.mount).not.toHaveBeenCalled();

      idle[0]();
      await vi.advanceTimersByTimeAsync(0);
      expect(runtime.mount).toHaveBeenCalledTimes(1);
      expect(runtime.mount).toHaveBeenCalledWith(host(root), expect.objectContaining({ worldRevision }));
    });

    it('cancels an idle start on cleanup', async () => {
      const idle = [];
      vi.stubGlobal('requestIdleCallback', vi.fn(callback => {
        idle.push(callback);
        return 42;
      }));
      const cancelIdleCallback = vi.fn();
      vi.stubGlobal('cancelIdleCallback', cancelIdleCallback);
      const { runtime, cleanup } = mount({ model: { worldRevision: nextRevision() } });

      cleanup();
      expect(cancelIdleCallback).toHaveBeenCalledWith(42);
      // Too late to cancel: the start still sees the cleanup.
      idle[0]();
      await vi.runAllTimersAsync();
      expect(runtime.mount).not.toHaveBeenCalled();
    });

    it('clears the timeout start on cleanup when there is no idle callback', async () => {
      expect(typeof globalThis.requestIdleCallback).not.toBe('function');
      const { runtime, cleanup } = mount({ model: { worldRevision: nextRevision() } });
      expect(vi.getTimerCount()).toBe(1);
      cleanup();
      expect(vi.getTimerCount()).toBe(0);
      await vi.runAllTimersAsync();
      expect(runtime.mount).not.toHaveBeenCalled();
    });

    it('reports a scene that loaded', async () => {
      const { root } = mount({
        model: { worldRevision: nextRevision(), activeProject: { currentPhase: 'light-and-storage' } },
      });
      await vi.runAllTimersAsync();
      expect(events('orbit_window_viewed')).toEqual([{
        schemaVersion: 1,
        renderPath: 'pixi',
        projectPhase: 'light-and-storage',
        runtimeReady: true,
      }]);
      expect(host(root).dataset.runtimeStatus).toBe('poster');
      expect(note(root).textContent).toBe(DEFAULT_NOTE);
    });

    it('keeps the poster, says so and reports it once when the scene cannot load', async () => {
      const runtime = makeRuntime({ mount: vi.fn(() => Promise.reject(new Error('webgl unavailable'))) });
      const { root } = mount({
        runtime,
        model: { worldRevision: nextRevision(), activeProject: { currentPhase: 'basic-desk' } },
      });
      await vi.runAllTimersAsync();

      expect(host(root).dataset.runtimeStatus).toBe('fallback');
      expect(note(root).textContent).toBe(FALLBACK_NOTE);
      expect(events('orbit_window_viewed')).toEqual([{
        schemaVersion: 1,
        renderPath: 'poster-fallback',
        projectPhase: 'basic-desk',
        runtimeReady: false,
      }]);
      // Nothing to suspend or resume, and the scene is not tried again.
      setHidden(true);
      setHidden(false);
      await vi.runAllTimersAsync();
      expect(runtime.suspend).not.toHaveBeenCalled();
      expect(runtime.resume).not.toHaveBeenCalled();
      expect(runtime.mount).toHaveBeenCalledTimes(1);
      expect(events('orbit_window_viewed')).toHaveLength(1);
    });

    it('starts the scene once while a mount is still loading', async () => {
      const runtime = makeRuntime({ mount: vi.fn(() => new Promise(() => {})) });
      mount({ runtime, model: { worldRevision: nextRevision() } });
      await vi.advanceTimersByTimeAsync(0);
      setHidden(true);
      setHidden(false);
      await vi.runAllTimersAsync();
      expect(runtime.mount).toHaveBeenCalledTimes(1);
    });

    it('falls back without the note when the page has none', async () => {
      const runtime = makeRuntime({ mount: vi.fn(() => Promise.reject(new Error('webgl unavailable'))) });
      const shell = document.createElement('div');
      shell.innerHTML = renderOrbitWindow({});
      document.body.appendChild(shell);
      const root = shell.querySelector('[data-orbit-window]');
      note(root).remove();
      cleanups.push(mountOrbitWindow(root, { runtime, model: { worldRevision: nextRevision() } }));
      await vi.runAllTimersAsync();
      expect(host(root).dataset.runtimeStatus).toBe('fallback');
    });

    it.each([
      ['fails', (resolve, reject) => reject(new Error('late'))],
      ['loads', resolve => resolve()],
    ])('leaves the page alone when the scene %s after cleanup', async (_, settle) => {
      let settleMount;
      const runtime = makeRuntime({
        mount: vi.fn(() => new Promise((resolve, reject) => {
          settleMount = () => settle(resolve, reject);
        })),
      });
      const { root, cleanup } = mount({
        runtime,
        model: { worldRevision: nextRevision(), activeProject: { currentPhase: 'basic-desk' } },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(runtime.mount).toHaveBeenCalledTimes(1);

      cleanup();
      settleMount();
      await vi.runAllTimersAsync();
      expect(host(root).dataset.runtimeStatus).toBe('poster');
      expect(note(root).textContent).toBe(DEFAULT_NOTE);
      expect(events('orbit_window_viewed')).toEqual([]);
      expect(runtime.resume).not.toHaveBeenCalled();
      expect(runtime.suspend).not.toHaveBeenCalled();
      expect(runtime.release).toHaveBeenCalledTimes(1);
    });
  });

  describe('cleanup', () => {
    it('suspends a runtime that has no release, once', async () => {
      const runtime = makeRuntime({ release: undefined });
      const { cleanup } = mount({ runtime, model: { worldRevision: nextRevision() } });
      await vi.runAllTimersAsync();
      expect(runtime.suspend).not.toHaveBeenCalled();
      cleanup();
      cleanup();
      expect(runtime.suspend).toHaveBeenCalledTimes(1);
    });

    it('cleans up a runtime that can only mount', async () => {
      const runtime = { mount: vi.fn(() => Promise.resolve()) };
      const { cleanup } = mount({ runtime, model: { worldRevision: nextRevision() } });
      await vi.runAllTimersAsync();
      setHidden(true);
      setHidden(false);
      expect(() => cleanup()).not.toThrow();
    });
  });

  describe('the reveal', () => {
    it('completes at once when its time ran out while it was held', async () => {
      const revealId = 'reveal:t042:slept';
      const { root, onRevealConsumed } = mount({
        model: { worldRevision: nextRevision(), pendingReveal: { id: revealId, kind: 'small' } },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(events('reward_reveal_started')).toHaveLength(1);

      // The device sleeps: the clock moves on but the 2.2 s timer never fires.
      vi.setSystemTime(Date.now() + 5000);
      setHidden(true);
      expect(root.classList.contains('is-reveal-held')).toBe(true);
      expect(onRevealConsumed).not.toHaveBeenCalled();

      setHidden(false);
      expect(onRevealConsumed).toHaveBeenCalledWith(revealId);
      expect(root.classList.contains('is-reveal-held')).toBe(false);
      expect(events('reward_reveal_completed')).toEqual([{
        schemaVersion: 1,
        rewardBatchType: 'settlement',
        revealClass: 'small',
        renderMode: 'home-window',
        reducedMotion: false,
        durationMs: 2200,
        completionMode: 'timer',
      }]);
      expect(vi.getTimerCount()).toBe(0);

      await vi.advanceTimersByTimeAsync(10_000);
      setHidden(true);
      setHidden(false);
      expect(onRevealConsumed).toHaveBeenCalledTimes(1);
      expect(events('reward_reveal_started')).toHaveLength(1);
      expect(events('reward_reveal_completed')).toHaveLength(1);
    });

    it('reports a reversal with its own class, page and reduced-motion length', async () => {
      vi.stubGlobal('matchMedia', query => ({ matches: query.includes('reduce') }));
      const revealId = 'reveal:t042:reversal';
      const { onRevealConsumed } = mount({
        renderMode: 'full-world',
        // An older version queued an undo as major (BUG-113).
        model: { worldRevision: nextRevision(), pendingReveal: { id: revealId, kind: 'major', direction: 'reversal' } },
      });
      await vi.advanceTimersByTimeAsync(749);
      expect(onRevealConsumed).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(onRevealConsumed).toHaveBeenCalledWith(revealId);
      const properties = {
        schemaVersion: 1,
        rewardBatchType: 'reversal',
        revealClass: 'medium',
        renderMode: 'full-world',
        reducedMotion: true,
      };
      expect(events('reward_reveal_started')).toEqual([properties]);
      expect(events('reward_reveal_completed')).toEqual([{
        ...properties,
        durationMs: 750,
        completionMode: 'timer',
      }]);
    });
  });

  describe('overlays', () => {
    function openModal() {
      const modal = document.createElement('div');
      modal.className = 'modal-overlay';
      document.body.appendChild(modal);
      return modal;
    }

    it('waits 32 ms before the uncover without animation frames, and restarts the wait', async () => {
      vi.stubGlobal('requestAnimationFrame', undefined);
      const { runtime } = mount({ model: { worldRevision: nextRevision() } });
      await vi.advanceTimersByTimeAsync(0);
      expect(runtime.mount).toHaveBeenCalledTimes(1);

      let modal = openModal();
      await vi.advanceTimersByTimeAsync(0);
      expect(runtime.suspend).toHaveBeenCalledTimes(1);
      modal.remove();
      await vi.advanceTimersByTimeAsync(31);
      expect(runtime.resume).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(runtime.resume).toHaveBeenCalledTimes(1);

      // Closed, opened again 16 ms later and closed 4 ms after that: the first
      // wait is dropped, and the scene resumes 32 ms after the last close.
      modal = openModal();
      await vi.advanceTimersByTimeAsync(0);
      expect(runtime.suspend).toHaveBeenCalledTimes(2);
      modal.remove();
      await vi.advanceTimersByTimeAsync(16);
      modal = openModal();
      await vi.advanceTimersByTimeAsync(4);
      modal.remove();
      await vi.advanceTimersByTimeAsync(31);
      expect(runtime.resume).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(runtime.resume).toHaveBeenCalledTimes(2);
      expect(runtime.suspend).toHaveBeenCalledTimes(2);
    });

    it('does not watch overlays without MutationObserver', async () => {
      removeGlobal('MutationObserver');
      const revealId = 'reveal:t042:no-mutation-observer';
      const { root, runtime, onRevealConsumed } = mount({
        model: { worldRevision: nextRevision(), pendingReveal: { id: revealId } },
      });
      await vi.advanceTimersByTimeAsync(0);
      expect(runtime.mount).toHaveBeenCalledTimes(1);

      openModal();
      await vi.advanceTimersByTimeAsync(2200);
      expect(runtime.suspend).not.toHaveBeenCalled();
      expect(root.classList.contains('is-reveal-held')).toBe(false);
      expect(onRevealConsumed).toHaveBeenCalledWith(revealId);
    });
  });

  describe('the markup', () => {
    const render = (model, options) => {
      const shell = document.createElement('div');
      shell.innerHTML = renderOrbitWindow(model, options);
      return shell.querySelector('[data-orbit-window]');
    };

    it('falls back to the Home window for a page it does not know', () => {
      const root = render({}, { renderMode: 'bogus' });
      expect(root.dataset.renderMode).toBe('home-window');
      expect(root.classList.contains('orbit-window--home-window')).toBe(true);
      expect(render({ renderMode: 'edit' }).dataset.renderMode).toBe('edit');
    });

    it('labels an unknown momentum as low', () => {
      const momentum = render({ momentum: 'sky-high' }).querySelector('.orbit-window-momentum');
      expect(momentum.textContent).toBe('Momentum · Low');
      expect(momentum.dataset.momentum).toBe('sky-high');
    });

    it('names a shown photo without a task name as a finished task', () => {
      const frame = render({
        achievementPhoto: { status: 'selected', src: 'data:image/png;base64,AAAA' },
      }).querySelector('[data-achievement-photo]');
      expect(frame.dataset.photoStatus).toBe('selected');
      expect(frame.title).toBe('展示中的成就佐證：已完成任務');
    });
  });

  describe('the achievement photo', () => {
    it('changes nothing and says so without a frame to replace', () => {
      const photo = { status: 'selected', src: 'data:image/png;base64,AAAA', taskName: '寫報告' };
      expect(updateOrbitWindowAchievementPhoto(null, photo)).toBe(false);
      expect(updateOrbitWindowAchievementPhoto({}, photo)).toBe(false);
      const bare = document.createElement('div');
      bare.innerHTML = '<span class="orbit-window-achievement-frame"></span>';
      expect(updateOrbitWindowAchievementPhoto(bare, photo)).toBe(false);
      expect(bare.innerHTML).toBe('<span class="orbit-window-achievement-frame"></span>');
    });
  });

  describe('the reward lines', () => {
    const lines = reveal => {
      const shell = document.createElement('div');
      shell.innerHTML = renderOrbitWindow({ pendingReveal: { id: 'reveal:t042:lines', ...reveal } });
      return shell.querySelector('.orbit-window-reward span');
    };

    it.each([
      ['its own lines first', {
        lines: ['第一行', '第二行'],
        rewards: [{ label: '不會顯示' }],
        message: '不會顯示',
      }, '第一行 · 第二行'],
      ['the rewards, by their label or their name', {
        rewards: [
          { label: '自訂名稱', rewardType: 'gold', amount: 5 },
          { rewardType: 'gold', amount: 12 },
          { rewardType: 'world_unlock', rewardKey: 'no-such-unlock' },
        ],
        message: '不會顯示',
      }, '自訂名稱 · 金幣 +12 · 解鎖：新的空間'],
      ['the message when lines and rewards are not lists', {
        lines: '不是清單',
        rewards: { label: '不是清單' },
        message: '世界已同步完成',
      }, '世界已同步完成'],
      ['a default line', {}, '世界狀態已同步'],
    ])('shows %s', (_, reveal, expected) => {
      expect(lines(reveal).textContent).toBe(expected);
    });

    it('escapes the message', () => {
      const span = lines({ message: '<b>已同步</b>' });
      expect(span.textContent).toBe('<b>已同步</b>');
      expect(span.querySelector('b')).toBeNull();
    });
  });
});
