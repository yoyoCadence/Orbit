// Hash router, page slide animation, and swipe navigation.
// Moved verbatim from app.js. window.navigate keeps its global name —
// the data-action buttons (domActions.js) and the pages depend on it.

import { renderHome }           from './pages/home.js';
import { renderGoals }          from './pages/goals.js';
import { renderReview }         from './pages/review.js';
import { renderProfile }        from './pages/profile.js';
import { renderSettings }       from './pages/settings.js';
import { showToast }            from './ui/feedback.js';
import { orbitWindowRuntimeDestroyer } from './personalSpace/v2/runtime/pixiSceneRuntime.js';

// ─── Router ──────────────────────────────────────────────────────────────────

const SYNC_ROUTES = {
  home:          renderHome,
  goals:         renderGoals,
  review:        renderReview,
  profile:       renderProfile,
  settings:      renderSettings,
};

// Lazy routes: module is not imported at startup; loaded on first navigation.
const LAZY_ROUTES = {
  leaderboard: () => import('./pages/leaderboard.js').then(m => m.renderLeaderboard),
  personalSpace: () => import('./pages/personalSpace.js').then(m => m.renderPersonalSpace),
};

export function createRouteRenderLifecycle() {
  let generation = 0;
  let activeCleanup = null;

  function runActiveCleanup() {
    const cleanup = activeCleanup;
    activeCleanup = null;
    if (!cleanup) return;
    try {
      cleanup();
    } catch (error) {
      console.error('Route renderer cleanup failed:', error);
    }
  }

  return {
    begin() {
      generation += 1;
      // BUG-167: the token is taken before the old page's cleanup runs. A
      // cleanup that starts a render itself moves the generation on; reading
      // it afterwards gave both renders one token, so both went ahead and the
      // inner page's cleanup was overwritten, never to run.
      const token = generation;
      runActiveCleanup();
      return token;
    },
    isCurrent(token) {
      return token === generation;
    },
    commit(token, candidate) {
      const cleanup = toCleanup(candidate);
      if (token !== generation) {
        cleanup?.();
        return false;
      }
      activeCleanup = cleanup;
      return true;
    },
    dispose() {
      generation += 1;
      runActiveCleanup();
    },
  };
}

function toCleanup(candidate) {
  const cleanup = typeof candidate === 'function'
    ? candidate
    : candidate && typeof candidate.cleanup === 'function'
      ? candidate.cleanup
      : null;
  if (!cleanup) return null;

  let called = false;
  return () => {
    if (called) return;
    called = true;
    cleanup();
  };
}

const routeRenderLifecycle = createRouteRenderLifecycle();

export function teardownActivePageRenderer() {
  routeRenderLifecycle.dispose();
}

export function currentHash() { return window.location.hash.slice(1) || 'home'; }

// ─── Page slide animation + dot indicator ─────────────────────────────────────

const PAGE_ORDER = ['home', 'goals', 'review', 'profile', 'personalSpace', 'leaderboard', 'settings'];
let _prevPageIdx = -1;   // -1 = first render, skip animation

export async function renderPage(hash) {
  const content = document.getElementById('content');
  const renderToken = routeRenderLifecycle.begin();
  if (!routeRenderLifecycle.isCurrent(renderToken)) return;
  // The page on screen: Home when a lazy page cannot load (BUG-166).
  let shownRoute = hash;
  content.dataset.route = shownRoute;

  // Own properties only: `#__proto__` or `navigate('constructor')` must not
  // reach Object.prototype (INFRA-113 review).
  const syncFn = Object.hasOwn(SYNC_ROUTES, hash) ? SYNC_ROUTES[hash] : null;
  if (syncFn) {
    const result = syncFn(content);
    const cleanup = isThenable(result) ? await result : result;
    if (!routeRenderLifecycle.commit(renderToken, cleanup)) return;
  } else if (Object.hasOwn(LAZY_ROUTES, hash)) {
    let loadTimer;
    // PS-211B: the route may mount an Orbit Window that takes over the Pixi
    // runtime the previous page released; keep it until this render settles.
    const releaseRuntime = orbitWindowRuntimeDestroyer.hold();
    try {
      // Only show loading skeleton if the import takes longer than 200ms
      // (avoids flicker when the module is already in the browser module cache)
      loadTimer = setTimeout(() => {
        if (routeRenderLifecycle.isCurrent(renderToken)) {
          content.innerHTML = '<div class="lazy-page-loading"></div>';
        }
      }, 200);
      const renderFn = await LAZY_ROUTES[hash]();
      clearTimeout(loadTimer);
      if (!routeRenderLifecycle.isCurrent(renderToken)) return;
      const result = renderFn(content);
      const cleanup = isThenable(result) ? await result : result;
      if (!routeRenderLifecycle.commit(renderToken, cleanup)) return;
    } catch {
      clearTimeout(loadTimer);
      if (!routeRenderLifecycle.isCurrent(renderToken)) return;
      showToast('頁面載入失敗，請稍後再試');
      // BUG-166: Home is what shows, so the address, the bottom bar and the
      // slide say Home. Left on the failed page's address, tapping its tab
      // set the same address: no hashchange, so it could not be tried again.
      shownRoute = 'home';
      content.dataset.route = shownRoute;
      // Only while the address still names the failed page: a tab tapped as
      // the load failed has set a newer one, whose hashchange is on its way
      // (#367 review P3-1).
      if (currentHash() === hash) {
        window.history.replaceState(window.history.state, '', '#home');
      }
      const fallbackResult = renderHome(content);
      const fallbackCleanup = isThenable(fallbackResult) ? await fallbackResult : fallbackResult;
      if (!routeRenderLifecycle.commit(renderToken, fallbackCleanup)) return;
    } finally {
      releaseRuntime();
    }
  } else {
    const result = renderHome(content);
    const cleanup = isThenable(result) ? await result : result;
    if (!routeRenderLifecycle.commit(renderToken, cleanup)) return;
  }

  if (!routeRenderLifecycle.isCurrent(renderToken)) return;

  document.querySelectorAll('.nav-item').forEach(el => {
    el.classList.toggle('active', el.dataset.page === shownRoute);
  });

  // Slide animation — skip on first render
  const newIdx = PAGE_ORDER.indexOf(shownRoute);
  if (_prevPageIdx !== -1 && newIdx !== _prevPageIdx) {
    const cls = newIdx > _prevPageIdx ? 'page-slide-left' : 'page-slide-right';
    content.classList.remove('page-slide-left', 'page-slide-right');
    void content.offsetWidth;   // force reflow so re-adding the class re-triggers
    content.classList.add(cls);
    content.addEventListener('animationend', () => content.classList.remove(cls), { once: true });
  }
  _prevPageIdx = newIdx === -1 ? 0 : newIdx;
}

function isThenable(value) {
  return value && typeof value.then === 'function';
}

window.navigate = function (page) { window.location.hash = '#' + page; };
window.addEventListener('hashchange', () => renderPage(currentHash()));

// ─── Swipe navigation ─────────────────────────────────────────────────────────

let _swipeStartX = 0, _swipeStartY = 0;
let _lastTextInputFocusAt = 0;

export function isTextInputTarget(target) {
  return Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"]'));
}

export function isTextInputActive() {
  return isTextInputTarget(document.activeElement);
}

/** Called on focusin/focusout so a recent keyboard session suppresses swipe nav. */
export function markTextInputFocus() {
  _lastTextInputFocusAt = Date.now();
}

document.addEventListener('touchstart', e => {
  if (isTextInputTarget(e.target) || isTextInputActive()) {
    _swipeStartX = 0;
    _swipeStartY = 0;
    return;
  }
  _swipeStartX = e.touches[0].clientX;
  _swipeStartY = e.touches[0].clientY;
}, { passive: true });

document.addEventListener('touchend', e => {
  if (window._isDragging) return;
  // A photo shown full screen (the proof lightbox or HW-112D's sheet) stays put.
  if (document.querySelector('.proof-lightbox')) return;
  if (isTextInputTarget(e.target) || isTextInputActive() || Date.now() - _lastTextInputFocusAt < 900) return;
  const dx = e.changedTouches[0].clientX - _swipeStartX;
  const dy = e.changedTouches[0].clientY - _swipeStartY;
  // Only trigger for clearly horizontal swipes (not vertical scrolling)
  if (Math.abs(dx) < 60 || Math.abs(dy) > Math.abs(dx) * 0.75) return;
  const hash = currentHash();
  const idx  = PAGE_ORDER.indexOf(hash);
  if (idx === -1) return;
  if (dx < 0 && idx < PAGE_ORDER.length - 1) window.navigate(PAGE_ORDER[idx + 1]);
  else if (dx > 0 && idx > 0) window.navigate(PAGE_ORDER[idx - 1]);
}, { passive: true });
