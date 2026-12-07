/**
 * @vitest-environment jsdom
 */

// TEST-043: the Pixi scene runtime paths no other test reaches. These are
// mounts and renders overtaken by a newer one, a release or destroy; an init
// that fails; resume and context loss in between; the stage details (resolution,
// resting and approaching characters); and the deferred destroyer.

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getWorkspaceSceneAssets,
  ORBIT_WINDOW_LOGICAL_SIZE,
} from '../../pwa/js/personalSpace/v2/content/assetManifest.js';
import {
  createDeferredRuntimeDestroyer,
  createPixiSceneRuntime,
  getCoverTransform,
} from '../../pwa/js/personalSpace/v2/runtime/pixiSceneRuntime.js';

// A small Pixi: what the runtime calls, with hooks to hold init and loads.
// `control.init` and `control.load` are read on each call, so a test can hold
// them after the runtime has started.
function createFakePixi(control = {}) {
  const applications = [];

  class DisplayObject {
    constructor() {
      this.anchor = { set: vi.fn() };
      this.scale = { set: vi.fn() };
      this.destroy = vi.fn();
      this.x = 0;
      this.y = 0;
      this.rotation = 0;
      this.alpha = 1;
    }
  }

  class Sprite extends DisplayObject {
    constructor(texture) {
      super();
      this.texture = texture;
    }
  }

  class Graphics extends DisplayObject {
    rect() { return this; }
    fill() { return this; }
  }

  class Container extends DisplayObject {
    constructor() {
      super();
      this.children = [];
    }
    addChild(...children) {
      this.children.push(...children);
      return children.at(-1);
    }
  }

  class Application {
    constructor() {
      this.canvas = document.createElement('canvas');
      this.stage = new Container();
      this.stage.removeChildren = vi.fn(() => this.stage.children.splice(0));
      this.stage.sortChildren = vi.fn();
      this.ticker = { add: vi.fn(), remove: vi.fn() };
      this.init = vi.fn(async () => { await control.init?.(); });
      this.start = vi.fn();
      this.stop = vi.fn();
      this.render = vi.fn();
      this.destroy = vi.fn();
      applications.push(this);
    }
  }

  const textures = new Map();
  const texture = path => {
    if (!textures.has(path)) {
      textures.set(path, { path, width: 1536, height: 1024, source: { scaleMode: 'linear' } });
    }
    return textures.get(path);
  };
  const Assets = {
    load: vi.fn(async paths => {
      await control.load?.(paths);
      return Object.fromEntries(paths.map(path => [path, texture(path)]));
    }),
  };

  return { applications, control, pixi: { Application, Assets, Sprite, Graphics, Container } };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createRuntimeHost() {
  const root = document.createElement('section');
  root.dataset.orbitWindow = '';
  const host = document.createElement('span');
  host.dataset.orbitRuntimeHost = '';
  root.appendChild(host);
  document.body.appendChild(root);
  return { root, host };
}

// A render loads several parts, each over a few microtasks: wait for all.
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

const MODEL = { activeProject: { progress: 25 } };

describe('Pixi scene runtime edges', () => {
  const runtimes = [];

  afterEach(() => {
    runtimes.splice(0).forEach(runtime => runtime.destroy());
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
  });

  function setup(control = {}) {
    const fake = createFakePixi(control);
    const loadPixi = vi.fn(() => Promise.resolve(fake.pixi));
    const runtime = createPixiSceneRuntime({ loadPixi });
    runtimes.push(runtime);
    return { fake, loadPixi, runtime };
  }

  const lose = app => app.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
  const restore = app => app.canvas.dispatchEvent(new Event('webglcontextrestored'));

  describe('mounting', () => {
    it('refuses a missing host before loading Pixi', async () => {
      const { loadPixi, runtime } = setup();
      await expect(runtime.mount(null, MODEL)).rejects.toThrow('Orbit Window runtime host is required');
      expect(loadPixi).not.toHaveBeenCalled();
      expect(runtime.getStatus()).toBe('idle');
    });

    it('loads Pixi once when a second mount takes over while it loads', async () => {
      const fake = createFakePixi();
      const pixiLoad = deferred();
      const loadPixi = vi.fn(() => pixiLoad.promise);
      const runtime = createPixiSceneRuntime({ loadPixi });
      runtimes.push(runtime);
      const home = createRuntimeHost();
      const world = createRuntimeHost();

      const first = runtime.mount(home.host, MODEL);
      const second = runtime.mount(world.host, MODEL);
      pixiLoad.resolve(fake.pixi);
      await expect(first).resolves.toBe(runtime);
      await expect(second).resolves.toBe(runtime);

      expect(loadPixi).toHaveBeenCalledTimes(1);
      expect(fake.applications).toHaveLength(1);
      const [app] = fake.applications;
      expect(app.init).toHaveBeenCalledTimes(1);
      expect(world.host.querySelector('canvas')).toBe(app.canvas);
      expect(home.host.querySelector('canvas')).toBeNull();
      // The first mount gave up before it built anything to stop.
      expect(app.stop).not.toHaveBeenCalled();
      expect(app.start).toHaveBeenCalledTimes(1);
      expect(world.root.classList.contains('is-runtime-ready')).toBe(true);
      expect(home.root.classList.contains('is-runtime-ready')).toBe(false);
    });

    it('makes a second mount wait for an unfinished init before it draws', async () => {
      const init = deferred();
      const { fake, runtime } = setup({ init: () => init.promise });
      const home = createRuntimeHost();
      const world = createRuntimeHost();

      const first = runtime.mount(home.host, MODEL);
      await settle();
      const [app] = fake.applications;
      const second = runtime.mount(world.host, MODEL);
      await settle();
      expect(fake.pixi.Assets.load).not.toHaveBeenCalled();
      expect(app.render).not.toHaveBeenCalled();
      expect(world.host.querySelector('canvas')).toBeNull();

      init.resolve();
      await expect(first).resolves.toBe(runtime);
      await expect(second).resolves.toBe(runtime);
      expect(fake.applications).toHaveLength(1);
      expect(app.init).toHaveBeenCalledTimes(1);
      expect(world.host.querySelector('canvas')).toBe(app.canvas);
      expect(home.host.querySelector('canvas')).toBeNull();
      expect(runtime.getStatus()).toBe('ready');
      expect(world.host.dataset.runtimeStatus).toBe('ready');
      // The overtaken first mount stops the ticker Pixi's init starts; the
      // second starts it again once its stage is drawn.
      expect(app.stop).toHaveBeenCalledTimes(1);
      expect(app.start).toHaveBeenCalledTimes(1);
      expect(app.start.mock.invocationCallOrder[0]).toBeGreaterThan(app.stop.mock.invocationCallOrder[0]);
    });

    it('disposes an application whose init failed, and builds a new one on the next mount', async () => {
      const control = { init: () => Promise.reject(new Error('webgl unavailable')) };
      const { fake, runtime } = setup(control);
      const { root, host } = createRuntimeHost();

      await expect(runtime.mount(host, MODEL)).rejects.toThrow('webgl unavailable');
      const [failed] = fake.applications;
      expect(failed.destroy).toHaveBeenCalledTimes(1);
      expect(runtime.getApplication()).toBeNull();
      expect(runtime.getStatus()).toBe('fallback');
      expect(host.dataset.runtimeStatus).toBe('fallback');
      expect(root.classList.contains('is-runtime-fallback')).toBe(true);
      expect(host.querySelector('canvas')).toBeNull();

      control.init = null;
      await runtime.mount(host, MODEL);
      expect(fake.applications).toHaveLength(2);
      expect(runtime.getApplication()).toBe(fake.applications[1]);
      expect(runtime.getStatus()).toBe('ready');
      expect(root.classList.contains('is-runtime-fallback')).toBe(false);
      expect(root.classList.contains('is-runtime-ready')).toBe(true);
    });

    it('resolves quietly when destroy cancelled a mount whose init then fails', async () => {
      const init = deferred();
      const { fake, runtime } = setup({ init: () => init.promise });
      const { root, host } = createRuntimeHost();

      const mounting = runtime.mount(host, MODEL);
      await settle();
      const [app] = fake.applications;
      runtime.destroy();
      init.reject(new Error('context lost during init'));

      await expect(mounting).resolves.toBe(runtime);
      await settle();
      // Disposed once, by destroy, after the init settled.
      expect(app.destroy).toHaveBeenCalledTimes(1);
      expect(runtime.getStatus()).toBe('destroyed');
      expect(host.dataset.runtimeStatus).not.toBe('fallback');
      expect(root.classList.contains('is-runtime-fallback')).toBe(false);
    });
  });

  describe('rendering', () => {
    it('does nothing before a mount, after a release or after destroy', async () => {
      const { fake, loadPixi, runtime } = setup();
      await expect(runtime.render(MODEL)).resolves.toBeUndefined();
      expect(loadPixi).not.toHaveBeenCalled();

      const { host } = createRuntimeHost();
      await runtime.mount(host, MODEL);
      const [app] = fake.applications;
      runtime.release(host);
      const loads = fake.pixi.Assets.load.mock.calls.length;
      await expect(runtime.render({ activeProject: { progress: 100 } })).resolves.toBeUndefined();
      expect(fake.pixi.Assets.load).toHaveBeenCalledTimes(loads);
      expect(app.stage.removeChildren).toHaveBeenCalledTimes(1);

      runtime.destroy();
      await expect(runtime.render(MODEL)).resolves.toBeUndefined();
      expect(fake.pixi.Assets.load).toHaveBeenCalledTimes(loads);
    });

    it('does nothing after an init that failed', async () => {
      const { fake, runtime } = setup({ init: () => Promise.reject(new Error('webgl unavailable')) });
      await expect(runtime.mount(createRuntimeHost().host, MODEL)).rejects.toThrow('webgl unavailable');
      await expect(runtime.render(MODEL)).resolves.toBeUndefined();
      expect(fake.pixi.Assets.load).not.toHaveBeenCalled();
    });

    it('draws nothing when it is released while the textures load', async () => {
      const textures = deferred();
      const { fake, runtime } = setup({ load: () => textures.promise });
      const { root, host } = createRuntimeHost();

      const mounting = runtime.mount(host, MODEL);
      await settle();
      expect(fake.pixi.Assets.load).toHaveBeenCalled();
      runtime.release(host);
      textures.resolve();
      await expect(mounting).resolves.toBe(runtime);

      const [app] = fake.applications;
      expect(app.stage.removeChildren).not.toHaveBeenCalled();
      expect(app.stage.children).toEqual([]);
      expect(app.render).not.toHaveBeenCalled();
      expect(app.start).not.toHaveBeenCalled();
      expect(host.querySelector('canvas')).toBeNull();
      expect(root.classList.contains('is-runtime-ready')).toBe(false);
      expect(runtime.getStatus()).toBe('suspended');
    });

    it('draws only the later of two overlapping renders', async () => {
      const control = {};
      const { fake, runtime } = setup(control);
      await runtime.mount(createRuntimeHost().host, { activeProject: { progress: 50 } });
      const [app] = fake.applications;
      expect(app.stage.removeChildren).toHaveBeenCalledTimes(1);

      const textures = deferred();
      control.load = () => textures.promise;
      const older = runtime.render({ activeProject: { progress: 0 } });
      const newer = runtime.render({ activeProject: { progress: 100 } });
      textures.resolve();
      await Promise.all([older, newer]);

      expect(app.stage.removeChildren).toHaveBeenCalledTimes(2);
      const drawn = app.stage.children.map(child => child.texture?.path).filter(Boolean);
      const finished = getWorkspaceSceneAssets(100, {}, {
        protagonist: { state: 'idle' },
        companion: { state: 'observe' },
        weather: 'clear',
        appearance: null,
      }, {}).props.map(entry => entry.path);
      expect(finished.length).toBeGreaterThan(0);
      expect(drawn).toEqual(expect.arrayContaining(finished));
    });
  });

  describe('suspend and resume', () => {
    it('does nothing on resume before a mount, after a release or after destroy', async () => {
      const { fake, runtime } = setup();
      runtime.resume();
      expect(runtime.getStatus()).toBe('idle');

      const { host } = createRuntimeHost();
      await runtime.mount(host, MODEL);
      const [app] = fake.applications;
      runtime.release(host);
      expect(runtime.getStatus()).toBe('suspended');
      runtime.resume();
      expect(runtime.getStatus()).toBe('suspended');
      expect(app.start).toHaveBeenCalledTimes(1);

      runtime.destroy();
      runtime.resume();
      expect(runtime.getStatus()).toBe('destroyed');
      expect(app.start).toHaveBeenCalledTimes(1);
    });

    it('starts again once the context is back when resumed while it was lost', async () => {
      const { fake, runtime } = setup();
      const { host } = createRuntimeHost();
      await runtime.mount(host, MODEL);
      const [app] = fake.applications;
      runtime.suspend();
      lose(app);
      expect(runtime.getStatus()).toBe('fallback');

      runtime.resume();
      expect(runtime.getStatus()).toBe('fallback');
      expect(app.start).toHaveBeenCalledTimes(1);

      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(host.dataset.runtimeStatus).toBe('ready');
      expect(app.start).toHaveBeenCalledTimes(2);
    });

    it('keeps what it was doing before the first loss when the context is lost twice', async () => {
      const { fake, runtime } = setup();
      await runtime.mount(createRuntimeHost().host, MODEL);
      const [app] = fake.applications;
      lose(app);
      lose(app);
      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(app.start).toHaveBeenCalledTimes(2);
    });
  });

  describe('context restore', () => {
    it('ignores a restore without a loss, and one after a release', async () => {
      const { fake, runtime } = setup();
      const { host } = createRuntimeHost();
      await runtime.mount(host, MODEL);
      const [app] = fake.applications;
      const loads = fake.pixi.Assets.load.mock.calls.length;

      restore(app);
      await settle();
      expect(fake.pixi.Assets.load).toHaveBeenCalledTimes(loads);
      expect(runtime.getStatus()).toBe('ready');

      lose(app);
      runtime.release(host);
      restore(app);
      await settle();
      expect(fake.pixi.Assets.load).toHaveBeenCalledTimes(loads);
      expect(runtime.getStatus()).toBe('suspended');
    });

    it('leaves the stage released when the release came while it reloaded', async () => {
      const control = {};
      const { fake, runtime } = setup(control);
      const { root, host } = createRuntimeHost();
      await runtime.mount(host, MODEL);
      const [app] = fake.applications;
      lose(app);
      const textures = deferred();
      control.load = () => textures.promise;
      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('loading');

      runtime.release(host);
      textures.resolve();
      await settle();
      expect(runtime.getStatus()).toBe('suspended');
      expect(host.dataset.runtimeStatus).toBe('suspended');
      expect(root.classList.contains('is-runtime-ready')).toBe(false);
      expect(app.start).toHaveBeenCalledTimes(1);
    });

    it('stays released, not fallen back, when the reload fails after a release', async () => {
      const control = {};
      const { fake, runtime } = setup(control);
      const { root, host } = createRuntimeHost();
      await runtime.mount(host, MODEL);
      const [app] = fake.applications;
      lose(app);
      const textures = deferred();
      control.load = () => textures.promise;
      restore(app);
      await settle();

      runtime.release(host);
      textures.reject(new Error('offline'));
      await settle();
      expect(runtime.getStatus()).toBe('suspended');
      expect(host.dataset.runtimeStatus).toBe('suspended');
      // As the loss left it: the poster is what shows.
      expect(root.classList.contains('is-runtime-fallback')).toBe(true);
      expect(root.classList.contains('is-runtime-ready')).toBe(false);
    });
  });

  describe('the stage', () => {
    it.each([
      [3, 2],
      [1.5, 1.5],
      [0, 1],
    ])('renders at device pixel ratio %s with resolution %s', async (ratio, resolution) => {
      vi.stubGlobal('devicePixelRatio', ratio);
      const { fake, runtime } = setup();
      await runtime.mount(createRuntimeHost().host, MODEL);
      expect(fake.applications[0].init).toHaveBeenCalledWith({
        width: ORBIT_WINDOW_LOGICAL_SIZE.width,
        height: ORBIT_WINDOW_LOGICAL_SIZE.height,
        antialias: true,
        autoDensity: true,
        resolution,
        backgroundAlpha: 0,
        preference: 'webgl',
      });
    });

    async function characters(protagonistState, companionState) {
      const { fake, runtime } = setup();
      await runtime.mount(createRuntimeHost().host, {
        ...MODEL,
        protagonist: { state: protagonistState },
        companion: { state: companionState },
      });
      const [app] = fake.applications;
      const find = label => app.stage.children.find(child => child.label === label);
      return {
        protagonist: find('orbit-protagonist'),
        companion: find('orbit-companion'),
        tick: deltaMS => app.ticker.add.mock.calls.at(-1)[0]({ deltaMS }),
      };
    }

    it('dims a resting protagonist and Companion, and nobody else', async () => {
      const resting = await characters('rest', 'rest');
      expect(resting.protagonist.alpha).toBe(0.88);
      expect(resting.companion.alpha).toBe(0.72);
      const awake = await characters('idle', 'observe');
      expect(awake.protagonist.alpha).toBe(1);
      expect(awake.companion.alpha).toBe(1);
    });

    it.each(['approach', 'remind'])('brings a Companion that comes to %s in from 20 px away', async state => {
      const { companion, tick } = await characters('idle', state);
      const restX = companion.x;
      tick(45);
      expect(companion.x - restX).toBeGreaterThan(18);
      tick(1000);
      expect(Math.abs(companion.x - restX)).toBeLessThanOrEqual(3);
    });

    it('sways a working protagonist sideways and keeps an idle one in place', async () => {
      const working = await characters('work', 'observe');
      const workX = working.protagonist.x;
      working.tick(240);
      expect(Math.abs(working.protagonist.x - workX)).toBeGreaterThan(0.5);

      const idle = await characters('idle', 'observe');
      const idleX = idle.protagonist.x;
      idle.tick(240);
      expect(idle.protagonist.x).toBe(idleX);
    });

    it('covers the stage with the stage size when an image has no usable size', () => {
      const { width, height } = ORBIT_WINDOW_LOGICAL_SIZE;
      const center = { x: width / 2, y: height / 2 };
      expect(getCoverTransform(1536, 1024)).toEqual({ ...center, scale: 0.625 });
      expect(getCoverTransform(0, Number.NaN)).toEqual({ ...center, scale: 1 });
      expect(getCoverTransform(Number.POSITIVE_INFINITY, 1024)).toEqual({ ...center, scale: 1 });
      expect(getCoverTransform(-1536, height / 2)).toEqual({ ...center, scale: 2 });
      expect(getCoverTransform(width * 2, -1024)).toEqual({ ...center, scale: 1 });
      expect(getCoverTransform(width * 2, Number.POSITIVE_INFINITY)).toEqual({ ...center, scale: 1 });
    });
  });

  describe('the deferred destroyer', () => {
    function timers() {
      const callbacks = new Map();
      let next = 0;
      return {
        callbacks,
        setTimeout: vi.fn(callback => {
          next += 1;
          callbacks.set(next, callback);
          return next;
        }),
        clearTimeout: vi.fn(id => callbacks.delete(id)),
        fire: () => [...callbacks.entries()].forEach(([id, callback]) => {
          callbacks.delete(id);
          callback();
        }),
      };
    }

    it('schedules once and destroys now on request, cancelling the timer', () => {
      const runtime = { destroy: vi.fn() };
      const clock = timers();
      const destroyer = createDeferredRuntimeDestroyer(runtime, clock);
      expect(destroyer.isScheduled()).toBe(false);

      destroyer.schedule(500);
      destroyer.schedule(500);
      expect(clock.setTimeout).toHaveBeenCalledTimes(1);
      expect(clock.setTimeout).toHaveBeenCalledWith(expect.any(Function), 500);
      expect(destroyer.isScheduled()).toBe(true);

      destroyer.destroyNow();
      expect(runtime.destroy).toHaveBeenCalledTimes(1);
      expect(clock.clearTimeout).toHaveBeenCalledWith(1);
      expect(destroyer.isScheduled()).toBe(false);
      clock.fire();
      expect(runtime.destroy).toHaveBeenCalledTimes(1);
    });

    it('destroys now a destruction that waits for a hold, and not again on release', () => {
      const runtime = { destroy: vi.fn() };
      const clock = timers();
      const destroyer = createDeferredRuntimeDestroyer(runtime, clock);

      destroyer.schedule();
      const release = destroyer.hold();
      clock.fire();
      expect(runtime.destroy).not.toHaveBeenCalled();
      expect(destroyer.isScheduled()).toBe(true);
      // Waiting for the hold: a second schedule adds no timer.
      destroyer.schedule();
      expect(clock.setTimeout).toHaveBeenCalledTimes(1);

      destroyer.destroyNow();
      expect(runtime.destroy).toHaveBeenCalledTimes(1);
      expect(destroyer.isScheduled()).toBe(false);
      release();
      expect(runtime.destroy).toHaveBeenCalledTimes(1);
    });
  });
});
