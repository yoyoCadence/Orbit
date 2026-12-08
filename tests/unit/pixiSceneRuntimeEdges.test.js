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

  // As Pixi 8: the stage exists at once, but the renderer (and with it the
  // canvas, render and destroy) and the ticker with start and stop come with
  // init, and the ticker starts itself.
  class Application {
    constructor() {
      this.renderer = null;
      this.stage = new Container();
      this.stage.removeChildren = vi.fn(() => this.stage.children.splice(0));
      this.stage.sortChildren = vi.fn();
      this.init = vi.fn(async () => {
        await control.init?.();
        this.renderer = { canvas: document.createElement('canvas') };
        this.ticker = { add: vi.fn(), remove: vi.fn(), started: true };
        this.start = vi.fn(() => { this.ticker.started = true; });
        this.stop = vi.fn(() => { this.ticker.started = false; });
      });
      this.render = vi.fn(() => { this.renderer.canvas; });
      this.destroy = vi.fn(() => { this.renderer.canvas; });
      applications.push(this);
    }

    get canvas() {
      return this.renderer.canvas;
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
      expect(app.ticker.started).toBe(true);
    });

    it('lets a release during a pending init stop the ticker that init starts', async () => {
      const init = deferred();
      const { fake, runtime } = setup({ init: () => init.promise });
      const { root, host } = createRuntimeHost();

      const mounting = runtime.mount(host, MODEL);
      await settle();
      const [app] = fake.applications;
      // No ticker before init: nothing to stop yet.
      runtime.suspend();
      runtime.release(host);
      expect(runtime.getStatus()).toBe('suspended');

      init.resolve();
      await expect(mounting).resolves.toBe(runtime);
      expect(app.ticker.started).toBe(false);
      expect(fake.pixi.Assets.load).not.toHaveBeenCalled();
      expect(host.querySelector('canvas')).toBeNull();
      expect(root.classList.contains('is-runtime-ready')).toBe(false);
      expect(runtime.getStatus()).toBe('suspended');

      const world = createRuntimeHost();
      await runtime.mount(world.host, MODEL);
      expect(fake.applications).toHaveLength(1);
      expect(world.host.querySelector('canvas')).toBe(app.canvas);
      expect(app.ticker.started).toBe(true);
      expect(runtime.getStatus()).toBe('ready');
    });

    it('makes a later mount wait for the init of the application that replaced a destroyed one', async () => {
      const inits = [deferred(), deferred()];
      let next = 0;
      const { fake, runtime } = setup({ init: () => inits[next++].promise });
      const first = runtime.mount(createRuntimeHost().host, MODEL);
      await settle();
      runtime.destroy();
      const second = runtime.mount(createRuntimeHost().host, MODEL);
      await settle();
      expect(fake.applications).toHaveLength(2);

      // The destroyed application's init settles first; the second is still
      // pending, and a third mount has to wait for it.
      inits[0].resolve();
      await expect(first).resolves.toBe(runtime);
      const third = createRuntimeHost();
      const mounting = runtime.mount(third.host, MODEL);
      await settle();
      expect(third.host.querySelector('canvas')).toBeNull();
      expect(fake.pixi.Assets.load).not.toHaveBeenCalled();

      inits[1].resolve();
      await expect(second).resolves.toBe(runtime);
      await expect(mounting).resolves.toBe(runtime);
      const [destroyed, app] = fake.applications;
      expect(destroyed.destroy).toHaveBeenCalledTimes(1);
      expect(third.host.querySelector('canvas')).toBe(app.canvas);
      expect(runtime.getStatus()).toBe('ready');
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
    it('does nothing on suspend or resume before a mount, and on resume after a release or destroy', async () => {
      const { fake, runtime } = setup();
      runtime.suspend();
      expect(runtime.getStatus()).toBe('idle');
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

    it('ignores a release of a host it has already left', async () => {
      const { fake, runtime } = setup();
      const home = createRuntimeHost();
      const world = createRuntimeHost();
      await runtime.mount(home.host, MODEL);
      await runtime.mount(world.host, MODEL);
      const [app] = fake.applications;

      runtime.release(home.host);
      expect(runtime.getStatus()).toBe('ready');
      expect(world.host.dataset.runtimeStatus).toBe('ready');
      expect(world.host.querySelector('canvas')).toBe(app.canvas);
      expect(app.ticker.started).toBe(true);
    });

    it('stays on the poster when resumed after a restore that failed', async () => {
      const control = {};
      const { fake, runtime } = setup(control);
      const { root, host } = createRuntimeHost();
      await runtime.mount(host, MODEL);
      const [app] = fake.applications;
      lose(app);
      control.load = () => Promise.reject(new Error('offline'));
      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('fallback');

      runtime.resume();
      expect(runtime.getStatus()).toBe('fallback');
      expect(host.dataset.runtimeStatus).toBe('fallback');
      expect(app.ticker.started).toBe(false);
      expect(root.classList.contains('is-runtime-fallback')).toBe(true);
    });

    it('keeps what it was doing before the first loss when the context is lost twice', async () => {
      const { fake, runtime } = setup();
      await runtime.mount(createRuntimeHost().host, MODEL);
      const [app] = fake.applications;
      lose(app);
      expect(app.ticker.started).toBe(false);
      lose(app);
      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(app.start).toHaveBeenCalledTimes(2);
    });
  });

  describe('context restore', () => {
    it('listens once per application, so a loss after destroy changes nothing', async () => {
      const { fake, runtime } = setup();
      await runtime.mount(createRuntimeHost().host, MODEL);
      await runtime.mount(createRuntimeHost().host, MODEL);
      const [app] = fake.applications;
      runtime.destroy();

      lose(app);
      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('destroyed');
      expect(app.destroy).toHaveBeenCalledTimes(1);
    });

    it('redraws nothing on a restore without a loss, or on one after a release', async () => {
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

    // BUG-159: after a failed mount the Orbit Window keeps the poster and its
    // note, and never resumes; the restore used to put a still stage over them.
    it('keeps the poster on a restore after the mount failed, and draws again from the next mount', async () => {
      const control = { load: () => Promise.reject(new Error('offline')) };
      const { fake, runtime } = setup(control);
      const home = createRuntimeHost();
      await expect(runtime.mount(home.host, MODEL)).rejects.toThrow();
      const [app] = fake.applications;
      expect(runtime.getStatus()).toBe('fallback');

      control.load = null;
      const loads = fake.pixi.Assets.load.mock.calls.length;
      lose(app);
      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('fallback');
      expect(home.host.dataset.runtimeStatus).toBe('fallback');
      expect(home.root.classList.contains('is-runtime-fallback')).toBe(true);
      expect(home.root.classList.contains('is-runtime-ready')).toBe(false);
      expect(fake.pixi.Assets.load).toHaveBeenCalledTimes(loads);
      expect(app.render).not.toHaveBeenCalled();

      const world = createRuntimeHost();
      await runtime.mount(world.host, MODEL);
      expect(runtime.getStatus()).toBe('ready');
      expect(world.root.classList.contains('is-runtime-ready')).toBe(true);
      expect(app.ticker.started).toBe(true);

      // A mount that worked is restored as usual.
      lose(app);
      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(world.root.classList.contains('is-runtime-ready')).toBe(true);
      expect(app.render).toHaveBeenCalledTimes(2);
    });
  });

  // BUG-157: a mount used to finish as ready over a lost context, and the
  // restore that followed was ignored, so the window stayed blank until the
  // next mount.
  describe('a context lost around a mount', () => {
    async function mountThroughLoss() {
      const textures = deferred();
      const control = { load: () => textures.promise };
      const { fake, runtime } = setup(control);
      const { root, host } = createRuntimeHost();
      const mounting = runtime.mount(host, MODEL);
      await settle();
      const [app] = fake.applications;
      lose(app);
      control.load = null;
      textures.resolve();
      await expect(mounting).resolves.toBe(runtime);
      return { app, root, host, runtime };
    }

    it('keeps the poster when the context is lost while the first stage loads, and draws it on the restore', async () => {
      const { app, root, host, runtime } = await mountThroughLoss();
      expect(runtime.getStatus()).toBe('fallback');
      expect(host.dataset.runtimeStatus).toBe('fallback');
      expect(root.classList.contains('is-runtime-fallback')).toBe(true);
      expect(root.classList.contains('is-runtime-ready')).toBe(false);
      expect(app.stage.children).toEqual([]);
      expect(app.render).not.toHaveBeenCalled();
      expect(app.start).not.toHaveBeenCalled();

      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(host.dataset.runtimeStatus).toBe('ready');
      expect(root.classList.contains('is-runtime-ready')).toBe(true);
      expect(root.classList.contains('is-runtime-fallback')).toBe(false);
      expect(app.stage.children.some(child => child.label === 'orbit-protagonist')).toBe(true);
      expect(app.render).toHaveBeenCalledTimes(1);
      expect(app.start).toHaveBeenCalledTimes(1);
    });

    it('draws the stage stopped on the restore when it was suspended after such a mount', async () => {
      const { app, root, runtime } = await mountThroughLoss();
      runtime.suspend();
      expect(runtime.getStatus()).toBe('fallback');

      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('suspended');
      expect(app.render).toHaveBeenCalledTimes(1);
      expect(app.start).not.toHaveBeenCalled();
      expect(root.classList.contains('is-runtime-fallback')).toBe(false);
      expect(root.classList.contains('is-runtime-ready')).toBe(true);
    });

    it('keeps the poster when a stage mounts while the context is lost, and draws it on the restore', async () => {
      const { fake, runtime } = setup();
      const home = createRuntimeHost();
      const world = createRuntimeHost();
      await runtime.mount(home.host, MODEL);
      const [app] = fake.applications;
      // Lost between pages, while no page shows the scene.
      runtime.release(home.host);
      lose(app);
      expect(runtime.getStatus()).toBe('fallback');
      expect(home.host.dataset.runtimeStatus).toBe('suspended');
      expect(home.root.classList.contains('is-runtime-fallback')).toBe(false);

      await runtime.mount(world.host, MODEL);
      expect(world.host.querySelector('canvas')).toBe(app.canvas);
      expect(runtime.getStatus()).toBe('fallback');
      expect(world.host.dataset.runtimeStatus).toBe('fallback');
      expect(world.root.classList.contains('is-runtime-fallback')).toBe(true);
      expect(world.root.classList.contains('is-runtime-ready')).toBe(false);
      // Only the first mount drew and started.
      expect(app.render).toHaveBeenCalledTimes(1);
      expect(app.start).toHaveBeenCalledTimes(1);

      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(world.root.classList.contains('is-runtime-ready')).toBe(true);
      expect(world.root.classList.contains('is-runtime-fallback')).toBe(false);
      expect(app.render).toHaveBeenCalledTimes(2);
      expect(app.start).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['lost after the release', (app, release) => { release(); lose(app); }],
      ['lost before the release', (app, release) => { lose(app); release(); }],
    ])('draws on the next mount when the context came back between pages (%s)', async (_label, loseAndRelease) => {
      const { fake, runtime } = setup();
      const home = createRuntimeHost();
      const world = createRuntimeHost();
      await runtime.mount(home.host, MODEL);
      const [app] = fake.applications;
      loseAndRelease(app, () => runtime.release(home.host));
      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('suspended');

      await runtime.mount(world.host, MODEL);
      expect(runtime.getStatus()).toBe('ready');
      expect(world.host.dataset.runtimeStatus).toBe('ready');
      expect(world.root.classList.contains('is-runtime-ready')).toBe(true);
      expect(world.root.classList.contains('is-runtime-fallback')).toBe(false);
      expect(app.render).toHaveBeenCalledTimes(2);
      expect(app.ticker.started).toBe(true);
    });

    it('waits for the restore, even when resumed, after a loss the last page released', async () => {
      const { fake, runtime } = setup();
      const home = createRuntimeHost();
      const world = createRuntimeHost();
      await runtime.mount(home.host, MODEL);
      const [app] = fake.applications;
      lose(app);
      runtime.release(home.host);
      expect(runtime.getStatus()).toBe('suspended');

      await runtime.mount(world.host, MODEL);
      expect(runtime.getStatus()).toBe('fallback');
      expect(world.root.classList.contains('is-runtime-fallback')).toBe(true);
      // The page shows again, but the context is still lost.
      runtime.resume();
      expect(runtime.getStatus()).toBe('fallback');
      expect(app.start).toHaveBeenCalledTimes(1);

      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(world.root.classList.contains('is-runtime-ready')).toBe(true);
      expect(app.start).toHaveBeenCalledTimes(2);
    });

    it('shows the still stage as ready on the restore under reduced motion', async () => {
      vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
      const { fake, runtime } = setup();
      const home = createRuntimeHost();
      const world = createRuntimeHost();
      await runtime.mount(home.host, MODEL);
      const [app] = fake.applications;
      runtime.release(home.host);
      lose(app);
      await runtime.mount(world.host, MODEL);
      expect(runtime.getStatus()).toBe('fallback');

      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(world.root.classList.contains('is-runtime-ready')).toBe(true);
      expect(app.ticker.started).toBe(false);
      expect(app.start).not.toHaveBeenCalled();
    });
  });

  // BUG-158: the context lost and back while a stage loads. The mount used to
  // reveal its stage even though the restore had taken the drawing over.
  describe('a restore while a stage mounts', () => {
    async function mountWithRestore() {
      const mountTextures = deferred();
      const restoreTextures = deferred();
      const control = { load: () => mountTextures.promise };
      const { fake, runtime } = setup(control);
      const { root, host } = createRuntimeHost();
      const mounting = runtime.mount(host, MODEL);
      await settle();
      const [app] = fake.applications;
      lose(app);
      control.load = () => restoreTextures.promise;
      restore(app);
      return { app, root, host, runtime, mounting, mountTextures, restoreTextures, control };
    }

    it('leaves the reveal to the restore when the mount finishes first', async () => {
      const { app, root, runtime, mounting, mountTextures, restoreTextures } = await mountWithRestore();
      mountTextures.resolve();
      await expect(mounting).resolves.toBe(runtime);
      expect(root.classList.contains('is-runtime-ready')).toBe(false);
      expect(app.render).not.toHaveBeenCalled();
      expect(app.start).not.toHaveBeenCalled();

      restoreTextures.resolve();
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(root.classList.contains('is-runtime-ready')).toBe(true);
      expect(root.classList.contains('is-runtime-fallback')).toBe(false);
      expect(app.stage.children.some(child => child.label === 'orbit-protagonist')).toBe(true);
      expect(app.render).toHaveBeenCalledTimes(1);
      expect(app.start).toHaveBeenCalledTimes(1);
    });

    it('starts the stage the restore drew when the restore finishes first', async () => {
      const { app, root, runtime, mounting, mountTextures, restoreTextures } = await mountWithRestore();
      restoreTextures.resolve();
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(app.start).toHaveBeenCalledTimes(1);

      mountTextures.resolve();
      await expect(mounting).resolves.toBe(runtime);
      expect(runtime.getStatus()).toBe('ready');
      expect(root.classList.contains('is-runtime-ready')).toBe(true);
      expect(app.render).toHaveBeenCalledTimes(1);
      expect(app.start).toHaveBeenCalledTimes(1);
    });

    it('keeps the poster when the restore fails before the mount finishes', async () => {
      const { app, root, host, runtime, mounting, mountTextures, restoreTextures } = await mountWithRestore();
      restoreTextures.reject(new Error('offline'));
      await settle();
      expect(runtime.getStatus()).toBe('fallback');

      mountTextures.resolve();
      await expect(mounting).resolves.toBe(runtime);
      expect(runtime.getStatus()).toBe('fallback');
      expect(host.dataset.runtimeStatus).toBe('fallback');
      expect(root.classList.contains('is-runtime-fallback')).toBe(true);
      expect(root.classList.contains('is-runtime-ready')).toBe(false);
      expect(app.render).not.toHaveBeenCalled();
      expect(app.start).not.toHaveBeenCalled();
    });

    it('starts the stage when a context lost before the mount comes back during it', async () => {
      const control = {};
      const { fake, runtime } = setup(control);
      const home = createRuntimeHost();
      const world = createRuntimeHost();
      await runtime.mount(home.host, MODEL);
      const [app] = fake.applications;
      runtime.release(home.host);
      lose(app);
      const mountTextures = deferred();
      control.load = () => mountTextures.promise;
      const mounting = runtime.mount(world.host, MODEL);
      await settle();

      control.load = null;
      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(app.ticker.started).toBe(true);

      mountTextures.resolve();
      await expect(mounting).resolves.toBe(runtime);
      expect(runtime.getStatus()).toBe('ready');
      expect(world.root.classList.contains('is-runtime-ready')).toBe(true);
      expect(app.start).toHaveBeenCalledTimes(2);
    });

    it('starts the stage for a mount that took over while the one before it still loaded', async () => {
      const homeTextures = deferred();
      const worldTextures = deferred();
      const control = { load: () => homeTextures.promise };
      const { fake, runtime } = setup(control);
      const home = createRuntimeHost();
      const world = createRuntimeHost();
      const homeMount = runtime.mount(home.host, MODEL);
      await settle();
      const [app] = fake.applications;
      control.load = () => worldTextures.promise;
      const worldMount = runtime.mount(world.host, MODEL);
      // The mount it replaced ends first; the newer one is still under way.
      homeTextures.resolve();
      await expect(homeMount).resolves.toBe(runtime);

      lose(app);
      control.load = null;
      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(app.ticker.started).toBe(true);

      worldTextures.resolve();
      await expect(worldMount).resolves.toBe(runtime);
      expect(runtime.getStatus()).toBe('ready');
      expect(world.root.classList.contains('is-runtime-ready')).toBe(true);
      expect(app.start).toHaveBeenCalledTimes(1);
    });

    it('keeps a stage suspended after its mount stopped through a restore', async () => {
      const { fake, runtime } = setup();
      const { root, host } = createRuntimeHost();
      await runtime.mount(host, MODEL);
      const [app] = fake.applications;
      // The mount is over: a loss now is not one during a mount.
      runtime.suspend();
      lose(app);
      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('suspended');
      expect(host.dataset.runtimeStatus).toBe('suspended');
      expect(root.classList.contains('is-runtime-ready')).toBe(true);
      expect(app.ticker.started).toBe(false);
      expect(app.start).toHaveBeenCalledTimes(1);
    });

    // BUG-161 (#357 review): a mount that failed while a restore redrew used to
    // leave a still stage over the poster and its note, or a running one
    // behind them.
    it('leaves the stage to the restore when the mount fails while it reloads', async () => {
      const { app, root, host, runtime, mounting, mountTextures, restoreTextures, control } = await mountWithRestore();
      mountTextures.reject(new Error('offline'));
      await expect(mounting).resolves.toBe(runtime);
      expect(root.classList.contains('is-runtime-ready')).toBe(false);

      restoreTextures.resolve();
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(host.dataset.runtimeStatus).toBe('ready');
      expect(root.classList.contains('is-runtime-ready')).toBe(true);
      expect(root.classList.contains('is-runtime-fallback')).toBe(false);
      expect(app.ticker.started).toBe(true);

      // #358 review P3-1: the mount is not counted as failed, so a later
      // restore draws the stage again (BUG-159 keeps the poster after one).
      control.load = null;
      lose(app);
      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(root.classList.contains('is-runtime-ready')).toBe(true);
      expect(app.ticker.started).toBe(true);
    });

    it('keeps the stage the restore started when the mount fails after it', async () => {
      const { app, root, runtime, mounting, mountTextures, restoreTextures } = await mountWithRestore();
      restoreTextures.resolve();
      await settle();
      expect(runtime.getStatus()).toBe('ready');

      mountTextures.reject(new Error('offline'));
      await expect(mounting).resolves.toBe(runtime);
      expect(runtime.getStatus()).toBe('ready');
      expect(root.classList.contains('is-runtime-ready')).toBe(true);
      expect(root.classList.contains('is-runtime-fallback')).toBe(false);
      expect(app.ticker.started).toBe(true);
    });

    it('does not count the failure of a mount the page already left', async () => {
      const homeTextures = deferred();
      const control = { load: () => homeTextures.promise };
      const { fake, runtime } = setup(control);
      const home = createRuntimeHost();
      const world = createRuntimeHost();
      const homeMount = runtime.mount(home.host, MODEL);
      await settle();
      const [app] = fake.applications;
      runtime.release(home.host);
      control.load = null;
      await runtime.mount(world.host, MODEL);
      expect(runtime.getStatus()).toBe('ready');

      // The left page's images fail only now, offline.
      control.load = () => Promise.reject(new Error('offline'));
      homeTextures.reject(new Error('offline'));
      await expect(homeMount).resolves.toBe(runtime);

      control.load = null;
      lose(app);
      restore(app);
      await settle();
      expect(runtime.getStatus()).toBe('ready');
      expect(world.root.classList.contains('is-runtime-ready')).toBe(true);
      expect(app.render).toHaveBeenCalledTimes(2);
    });

    // #357 review: the latest suspend() wins, whether the restore comes during
    // the mount or after it.
    it.each([
      ['during the mount', async ({ app, mounting, mountTextures, restoreTextures }) => {
        restore(app);
        restoreTextures.resolve();
        await settle();
        mountTextures.resolve();
        await mounting;
      }],
      ['after the mount', async ({ app, mounting, mountTextures, restoreTextures }) => {
        mountTextures.resolve();
        await mounting;
        restore(app);
        restoreTextures.resolve();
        await settle();
      }],
    ])('stays suspended when suspended after a loss while it mounted, with the restore %s', async (_label, finish) => {
      const mountTextures = deferred();
      const restoreTextures = deferred();
      const control = { load: () => mountTextures.promise };
      const { fake, runtime } = setup(control);
      const { root, host } = createRuntimeHost();
      const mounting = runtime.mount(host, MODEL);
      await settle();
      const [app] = fake.applications;
      lose(app);
      runtime.suspend();
      control.load = () => restoreTextures.promise;

      await finish({ app, mounting, mountTextures, restoreTextures });
      expect(runtime.getStatus()).toBe('suspended');
      expect(host.dataset.runtimeStatus).toBe('suspended');
      expect(root.classList.contains('is-runtime-ready')).toBe(true);
      expect(app.ticker.started).toBe(false);
      expect(app.start).not.toHaveBeenCalled();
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
      expect(companion.x - restX).toBeCloseTo(19 + 3 * Math.sin(45 / 520));
      // At its place it only sways: the approach does not overshoot it.
      tick(1000);
      expect(companion.x - restX).toBeCloseTo(3 * Math.sin(1045 / 520));
    });

    it('tilts an inspecting protagonist and rocks it about the tilt', async () => {
      const inspecting = await characters('inspect', 'observe');
      expect(inspecting.protagonist.rotation).toBe(-0.025);
      inspecting.tick(260);
      expect(inspecting.protagonist.rotation).toBeCloseTo(-0.025 + Math.sin(0.5) * 0.025);

      const idle = await characters('idle', 'observe');
      expect(idle.protagonist.rotation).toBe(0);
      idle.tick(260);
      expect(idle.protagonist.rotation).toBe(0);
    });

    it('swaps the ticker callback when it draws the stage again, and draws a still stage at once', async () => {
      const { fake, runtime } = setup();
      await runtime.mount(createRuntimeHost().host, MODEL);
      const [app] = fake.applications;
      const [[first]] = app.ticker.add.mock.calls;

      await runtime.render({ activeProject: { progress: 50 } });
      expect(app.ticker.remove).toHaveBeenCalledWith(first);
      expect(app.ticker.add).toHaveBeenCalledTimes(2);
      const [, [second]] = app.ticker.add.mock.calls;
      expect(second).not.toBe(first);
      expect(app.render).toHaveBeenCalledTimes(1);

      vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
      await runtime.render({ activeProject: { progress: 100 } });
      expect(app.ticker.remove).toHaveBeenLastCalledWith(second);
      expect(app.ticker.add).toHaveBeenCalledTimes(2);
      expect(app.render).toHaveBeenCalledTimes(2);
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

    it('waits for every hold, counting each one once', () => {
      const runtime = { destroy: vi.fn() };
      const clock = timers();
      const destroyer = createDeferredRuntimeDestroyer(runtime, clock);
      const releaseFirst = destroyer.hold();
      const releaseSecond = destroyer.hold();
      destroyer.schedule();
      clock.fire();

      releaseFirst();
      releaseFirst();
      expect(runtime.destroy).not.toHaveBeenCalled();
      expect(destroyer.isScheduled()).toBe(true);
      releaseSecond();
      expect(runtime.destroy).toHaveBeenCalledTimes(1);
      expect(destroyer.isScheduled()).toBe(false);
    });
  });
});
