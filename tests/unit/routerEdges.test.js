/**
 * @vitest-environment jsdom
 *
 * routerEdges.test.js — TEST-049: what routerLifecycle.test.js and
 * routerNavigation.test.js do not reach in pwa/js/router.js:
 *   - a page that finishes rendering later (a promise) and is overtaken by a
 *     newer page: its cleanup runs at once, and it does not mark the bar;
 *   - a renderer that hands back `{ cleanup }`, or an object without one;
 *   - a cleanup that throws, and a cleanup that itself changes the page;
 *   - the loading placeholder's timer, and a load failure, after a newer page;
 *   - Home shown later (a promise) when a page cannot load, and overtaken;
 *   - `navigate()` through the address.
 */

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  let openSpace;
  const spaceGate = new Promise(resolve => { openSpace = resolve; });
  return {
    renderHome: vi.fn(),
    renderGoals: vi.fn(),
    renderReview: vi.fn(),
    renderPersonalSpace: vi.fn(),
    // Each import of the leaderboard waits for this, then fails (offline).
    leaderboardLoad: vi.fn(() => Promise.resolve()),
    showToast: vi.fn(),
    spaceGate,
    openSpace,
  };
});

vi.mock('../../pwa/js/pages/home.js', () => ({ renderHome: mocks.renderHome }));
vi.mock('../../pwa/js/pages/goals.js', () => ({ renderGoals: mocks.renderGoals }));
vi.mock('../../pwa/js/pages/review.js', () => ({ renderReview: mocks.renderReview }));
vi.mock('../../pwa/js/pages/profile.js', () => ({ renderProfile: vi.fn() }));
vi.mock('../../pwa/js/pages/settings.js', () => ({ renderSettings: vi.fn() }));
vi.mock('../../pwa/js/pages/personalSpace.js', async () => {
  await mocks.spaceGate;
  return { renderPersonalSpace: mocks.renderPersonalSpace };
});
// A module that fails to load is imported again next time (vitest runs the
// factory again), as a browser tries the fetch again.
vi.mock('../../pwa/js/pages/leaderboard.js', async () => {
  await mocks.leaderboardLoad();
  throw new Error('Failed to fetch dynamically imported module');
});
vi.mock('../../pwa/js/ui/feedback.js', () => ({ showToast: mocks.showToast }));

const { renderPage, teardownActivePageRenderer } = await import('../../pwa/js/router.js');
const { orbitWindowRuntimeDestroyer } = await import('../../pwa/js/personalSpace/v2/runtime/pixiSceneRuntime.js');

const content = () => document.getElementById('content');
const active = () => [...document.querySelectorAll('.nav-item.active')].map(item => item.dataset.page);
const writes = name => content => { content.textContent = name; };

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

beforeAll(() => {
  // Personal Space loads at once here; the slow load is the leaderboard's.
  mocks.openSpace();
});

beforeEach(() => {
  teardownActivePageRenderer();
  vi.clearAllMocks();
  mocks.renderHome.mockImplementation(writes('home'));
  mocks.renderGoals.mockImplementation(writes('goals'));
  mocks.renderReview.mockImplementation(writes('review'));
  mocks.renderPersonalSpace.mockImplementation(writes('space'));
  mocks.leaderboardLoad.mockImplementation(() => Promise.resolve());
  document.body.innerHTML = `
    <main id="content"></main>
    <nav>
      <button class="nav-item" data-page="home"></button>
      <button class="nav-item" data-page="goals"></button>
      <button class="nav-item" data-page="review"></button>
      <button class="nav-item" data-page="personalSpace"></button>
      <button class="nav-item" data-page="leaderboard"></button>
    </nav>`;
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', window.location.pathname);
});

describe('a page that finishes rendering later', () => {
  it('keeps its cleanup for the next page change', async () => {
    const goalsCleanup = vi.fn();
    mocks.renderGoals.mockImplementation(content => {
      content.textContent = 'goals';
      return Promise.resolve(goalsCleanup);
    });
    await renderPage('goals');
    expect(active()).toEqual(['goals']);
    expect(goalsCleanup).not.toHaveBeenCalled();
    await renderPage('review');
    expect(goalsCleanup).toHaveBeenCalledTimes(1);
  });

  it('overtaken by a newer page: its cleanup runs at once, and the bar keeps the newer page', async () => {
    const goals = deferred();
    const goalsCleanup = vi.fn();
    mocks.renderGoals.mockImplementation(content => {
      content.textContent = 'goals';
      return goals.promise;
    });
    const first = renderPage('goals');
    await renderPage('review');
    expect(content().textContent).toBe('review');
    expect(active()).toEqual(['review']);
    // The router remembers the last page across tests, so Review's own slide
    // depends on what ran before; Goals must not change it.
    const reviewSlide = content().className;

    goals.resolve(goalsCleanup);
    await first;
    expect(goalsCleanup).toHaveBeenCalledTimes(1);
    expect(active()).toEqual(['review']);
    expect(content().dataset.route).toBe('review');
    expect(content().className).toBe(reviewSlide);
  });

  it('a page loaded later, rendering later and overtaken, is cleaned up the same way', async () => {
    const space = deferred();
    const spaceCleanup = vi.fn();
    mocks.renderPersonalSpace.mockImplementation(content => {
      content.textContent = 'space';
      return space.promise;
    });
    const first = renderPage('personalSpace');
    await vi.waitFor(() => expect(mocks.renderPersonalSpace).toHaveBeenCalledTimes(1));
    await renderPage('goals');
    space.resolve({ cleanup: spaceCleanup });
    await first;
    expect(spaceCleanup).toHaveBeenCalledTimes(1);
    expect(content().textContent).toBe('goals');
    expect(active()).toEqual(['goals']);
  });

  it('a page outside the order (Home shown) rendering later and overtaken, too', async () => {
    const home = deferred();
    const homeCleanup = vi.fn();
    mocks.renderHome.mockImplementationOnce(content => {
      content.textContent = 'home';
      return home.promise;
    });
    const first = renderPage('nowhere');
    await renderPage('review');
    home.resolve(homeCleanup);
    await first;
    expect(homeCleanup).toHaveBeenCalledTimes(1);
    expect(active()).toEqual(['review']);
  });
});

describe('what a renderer hands back', () => {
  it('a { cleanup } object is cleaned up on the next page change; an object without one is ignored', async () => {
    const goalsCleanup = vi.fn();
    mocks.renderGoals.mockImplementation(content => {
      content.textContent = 'goals';
      return { cleanup: goalsCleanup };
    });
    mocks.renderReview.mockImplementation(content => {
      content.textContent = 'review';
      return { cleanup: 'not a function' };
    });
    await renderPage('goals');
    await renderPage('review');
    expect(goalsCleanup).toHaveBeenCalledTimes(1);
    await expect(renderPage('home')).resolves.toBeUndefined();
    expect(content().textContent).toBe('home');
  });

  it('a cleanup that throws is reported, and the next page still shows', async () => {
    const failure = new Error('cleanup broke');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.renderGoals.mockImplementation(content => {
      content.textContent = 'goals';
      return () => { throw failure; };
    });
    await renderPage('goals');
    await renderPage('review');
    expect(error).toHaveBeenCalledWith('Route renderer cleanup failed:', failure);
    expect(content().textContent).toBe('review');
    expect(active()).toEqual(['review']);
  });

  it('a cleanup that changes the page itself: that page wins, and the change that ran it stops (BUG-167)', async () => {
    const reviewCleanup = vi.fn();
    mocks.renderGoals.mockImplementation(content => {
      content.textContent = 'goals';
      return () => { renderPage('review'); };
    });
    mocks.renderReview.mockImplementation(content => {
      content.textContent = 'review';
      return reviewCleanup;
    });
    await renderPage('goals');
    await renderPage('home');
    expect(mocks.renderHome).not.toHaveBeenCalled();
    expect(content().textContent).toBe('review');
    expect(content().dataset.route).toBe('review');
    expect(active()).toEqual(['review']);
    // Review's cleanup was kept: it runs on the next page change.
    await renderPage('goals');
    expect(reviewCleanup).toHaveBeenCalledTimes(1);
  });
});

describe('a slow lazy page overtaken by a newer one', () => {
  it('its loading placeholder does not cover the newer page', async () => {
    vi.useFakeTimers();
    const load = deferred();
    mocks.leaderboardLoad.mockImplementation(() => load.promise);
    const first = renderPage('leaderboard');
    await vi.advanceTimersByTimeAsync(100);
    await renderPage('goals');
    await vi.advanceTimersByTimeAsync(200);
    expect(content().querySelector('.lazy-page-loading')).toBe(null);
    expect(content().textContent).toBe('goals');

    // When it then fails, nothing is said and Home does not replace Goals.
    load.resolve();
    await first;
    expect(mocks.showToast).not.toHaveBeenCalled();
    expect(mocks.renderHome).not.toHaveBeenCalled();
    expect(content().textContent).toBe('goals');
    expect(window.location.hash).toBe('');
  });
});

describe('Home shown when a page cannot load', () => {
  it('Home rendering later: its cleanup is kept for the next page change', async () => {
    const homeCleanup = vi.fn();
    mocks.renderHome.mockImplementationOnce(content => {
      content.textContent = 'home';
      return Promise.resolve(homeCleanup);
    });
    await renderPage('leaderboard');
    expect(mocks.showToast).toHaveBeenCalledWith('頁面載入失敗，請稍後再試');
    expect(active()).toEqual(['home']);
    await renderPage('goals');
    expect(homeCleanup).toHaveBeenCalledTimes(1);
  });

  it('Home rendering later and overtaken: its cleanup runs at once, and the bar keeps the newer page', async () => {
    const home = deferred();
    const homeCleanup = vi.fn();
    mocks.renderHome.mockImplementationOnce(content => {
      content.textContent = 'home';
      return home.promise;
    });
    window.history.replaceState(null, '', '#leaderboard');
    const first = renderPage('leaderboard');
    await vi.waitFor(() => expect(mocks.renderHome).toHaveBeenCalledTimes(1));
    expect(window.location.hash).toBe('#home');
    // Goals tapped while Home is still rendering.
    window.history.replaceState(null, '', '#goals');
    await renderPage('goals');
    home.resolve(homeCleanup);
    await first;
    expect(homeCleanup).toHaveBeenCalledTimes(1);
    expect(content().textContent).toBe('goals');
    expect(active()).toEqual(['goals']);
    // The address stays on Goals (#367 review P3-3).
    expect(window.location.hash).toBe('#goals');
  });

  it('a tab tapped as the load fails keeps its address, and its page shows (#367 review P3-1)', async () => {
    const load = deferred();
    mocks.leaderboardLoad.mockImplementation(() => load.promise);
    window.history.replaceState(null, '', '#leaderboard');
    const first = renderPage('leaderboard');
    // Review tapped: the address changes now, its hashchange comes later.
    window.location.hash = '#review';
    load.resolve();
    await first;
    expect(mocks.showToast).toHaveBeenCalledWith('頁面載入失敗，請稍後再試');
    expect(window.location.hash).toBe('#review');
    await vi.waitFor(() => expect(content().textContent).toBe('review'));
    expect(active()).toEqual(['review']);
    expect(window.location.hash).toBe('#review');
  });
});

describe('the Pixi runtime kept for a lazy page (PS-211B)', () => {
  // The route holds the Orbit Window runtime the previous page let go until
  // its own render settles, then releases it whatever happened (#367 review P3-4).
  function trackHolds() {
    const releases = [];
    vi.spyOn(orbitWindowRuntimeDestroyer, 'hold').mockImplementation(() => {
      const release = vi.fn();
      releases.push(release);
      return release;
    });
    return releases;
  }

  it('held while the page loads and renders, released once it is shown', async () => {
    const releases = trackHolds();
    let heldDuringRender = false;
    mocks.renderPersonalSpace.mockImplementation(content => {
      heldDuringRender = releases.length === 1 && releases[0].mock.calls.length === 0;
      content.textContent = 'space';
    });
    await renderPage('personalSpace');
    expect(heldDuringRender).toBe(true);
    expect(releases).toHaveLength(1);
    expect(releases[0]).toHaveBeenCalledTimes(1);
  });

  it('released when the page cannot load, and when a newer page overtakes it', async () => {
    const releases = trackHolds();
    const load = deferred();
    mocks.leaderboardLoad.mockImplementation(() => load.promise);
    const failing = renderPage('leaderboard');
    await Promise.resolve();
    expect(releases[0]).not.toHaveBeenCalled();
    load.resolve();
    await failing;
    expect(releases[0]).toHaveBeenCalledTimes(1);

    const space = deferred();
    mocks.renderPersonalSpace.mockImplementation(content => {
      content.textContent = 'space';
      return space.promise;
    });
    const overtaken = renderPage('personalSpace');
    await vi.waitFor(() => expect(mocks.renderPersonalSpace).toHaveBeenCalledTimes(1));
    await renderPage('goals');
    space.resolve(null);
    await overtaken;
    expect(releases).toHaveLength(2);
    expect(releases[1]).toHaveBeenCalledTimes(1);
  });

  it('released on every early stop: overtaken while loading, failing after it, or Home overtaken (#368 review P3-1)', async () => {
    const releases = trackHolds();
    // Overtaken while its module is still loading (it then loads).
    const loading = renderPage('personalSpace');
    await renderPage('goals');
    await loading;
    expect(mocks.renderPersonalSpace).not.toHaveBeenCalled();
    expect(releases[0]).toHaveBeenCalledTimes(1);

    // Overtaken while loading, and the load then fails.
    const load = deferred();
    mocks.leaderboardLoad.mockImplementation(() => load.promise);
    const failing = renderPage('leaderboard');
    await renderPage('goals');
    load.resolve();
    await failing;
    expect(mocks.showToast).not.toHaveBeenCalled();
    expect(releases[1]).toHaveBeenCalledTimes(1);

    // Failed, and Home (rendering later) overtaken.
    mocks.leaderboardLoad.mockImplementation(() => Promise.resolve());
    const home = deferred();
    mocks.renderHome.mockImplementationOnce(content => {
      content.textContent = 'home';
      return home.promise;
    });
    const fallback = renderPage('leaderboard');
    await vi.waitFor(() => expect(mocks.renderHome).toHaveBeenCalledTimes(1));
    await renderPage('goals');
    home.resolve(null);
    await fallback;
    expect(releases).toHaveLength(3);
    expect(releases[2]).toHaveBeenCalledTimes(1);
    expect(content().textContent).toBe('goals');
  });
});

describe('navigate()', () => {
  it('sets the address, and the router shows that page', async () => {
    window.navigate('goals');
    expect(window.location.hash).toBe('#goals');
    await vi.waitFor(() => expect(mocks.renderGoals).toHaveBeenCalledWith(content()));
    expect(content().textContent).toBe('goals');
    expect(active()).toEqual(['goals']);
  });
});
