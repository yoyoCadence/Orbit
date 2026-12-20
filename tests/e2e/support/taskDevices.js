// One account on two devices, or in two tabs of one device (BUG-206, BUG-209):
// each device is a browser context of its own (its own storage), each tab a
// page; every page has its own fake (support/fakeSupabase.js) and all of them
// share the first one's tables.

import { expect } from '@playwright/test';
import { GUEST_USER, TODAY } from './seed.js';
import { SESSION_KEY, fakeSupabase, profileRow, taskRow, energyRow, sessionFor } from './fakeSupabase.js';

export const A = { id: '00000000-0000-4000-8000-0000020600a1', email: 'a206@example.test' };
export const X = '00000000-0000-4000-8000-000002060001';    // deleted on device 1
export const Y = '00000000-0000-4000-8000-000002060002';    // changed on device 2
export const Z = '00000000-0000-4000-8000-000002060003';    // changed on device 1

const NAMES = { [X]: '喝水', [Y]: '讀書', [Z]: '伸展' };
const CREATED = { [X]: '2026-01-01T00:00:01Z', [Y]: '2026-01-01T00:00:02Z', [Z]: '2026-01-01T00:00:03Z' };
const TOKENS = { [`access-${A.id}`]: A.id };
const rows = () => ({
  profiles: [profileRow(A.id, 'Alice')],
  tasks: [X, Y, Z].map(id => taskRow(A.id, id, NAMES[id], { created_at: CREATED[id] })),
  energy: [energyRow(A.id, TODAY)],
});
/** The same tasks as this device last pulled them. */
const cachedTasks = () => [X, Y, Z].map(id => ({
  id, name: NAMES[id], category: 'instant', impactType: 'task', taskNature: 'maintenance', value: 'B',
  difficulty: 0.4, resistance: 1, emoji: '💧', dailyXpCap: 100, cooldownMinutes: 0, minEffectiveMinutes: 0,
  isDefault: false, reason: null, successCriteria: null, valueConfidence: 100, createdAt: CREATED[id],
}));

/**
 * TEST-203: these tests run two or three pages of the app at once, each
 * drawing its scene in software, and CI runs two such tests side by side.
 * Starting up (the pull, then the Pro check) and the service worker taking
 * over can then outlast expect's 5 s, and a whole test the 45 s of
 * test.slow(). These limits are not what the tests check. Locally, on an
 * idle machine, the longest test takes 14 s.
 */
export const SLOW = { timeout: 20_000 };
/** Per test in these files, before test.slow() triples it. */
export const DEVICE_TEST_TIMEOUT = 30_000;

/**
 * The app is shown, its cached boot's pull has run, and the Pro check that
 * follows it. The sync banner is often hidden all along (a boot that goes
 * through sign-in shows none when its load succeeds: app.js, BUG-142), so its
 * check here and in the helpers below does not wait for the app to read the
 * pulled cache: a test checks what the page shows for that.
 */
/**
 * Whether the Pro check that follows a pull has been sent. Not any RPC: a pull
 * starts by sending the XP events waiting to upload (apply_xp_events, BUG-207C).
 */
const proChecked = server => server.log.some(line => line.startsWith('POST /rest/v1/rpc/my_pro_status'));

async function started(page, server) {
  await page.goto('/');
  await expect(page.locator('#main-app')).toBeVisible(SLOW);
  await expect.poll(() => proChecked(server), SLOW).toBe(true);
  await expect(page.locator('#sync-banner')).toHaveClass('hidden', SLOW);
}

/**
 * A device that has used the account before: its cache, and supabase-js's
 * session. `options`: more for its fake (e.g. missingRpcs); `cache.user` and
 * `cache.energy`: what differs in its cache (BUG-259: last used yesterday);
 * `beforeStart(page)`: routes and init scripts this device needs before it
 * opens (HW-112E: a Storage stub; a route added after the fake's takes
 * precedence over it).
 */
export async function openDevice(browser, baseURL, shared = null, { cache = {}, beforeStart = null, ...options } = {}) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const server = await fakeSupabase(page, {
    ...(shared ? { db: shared.db, tokens: TOKENS } : { rows: rows(), tokens: TOKENS }),
    ...options,
  });
  await page.addInitScript(({ key, session, user, tasks, energy }) => {
    if (localStorage.getItem('yoyo_user')) return;
    localStorage.setItem('yoyo_user', JSON.stringify(user));
    localStorage.setItem('yoyo_tasks', JSON.stringify(tasks));
    localStorage.setItem('yoyo_sessions', '[]');
    localStorage.setItem('yoyo_energy', JSON.stringify(energy));
    localStorage.setItem('yoyo_tourDone', '1');
    localStorage.setItem(key, JSON.stringify(session));
  }, {
    key: SESSION_KEY, session: sessionFor(A),
    user: { ...GUEST_USER, id: A.id, name: 'Alice', newDayHour: 0, ...cache.user }, tasks: cachedTasks(),
    energy: { currentEnergy: 90, maxEnergy: 100, lastResetDate: TODAY, ...cache.energy },
  });
  await beforeStart?.(page);
  await started(page, server);
  return { context, page, server };
}

/**
 * Starts a device or tab again and waits, as on opening, for its pull and the
 * Pro check after it: what is done there next does not race the pull (a pull
 * still running writes back what it fetched).
 */
export async function restart({ page, server }) {
  server.log.length = 0;
  await page.reload();
  await expect(page.locator('#main-app')).toBeVisible(SLOW);
  await expect.poll(() => proChecked(server), SLOW).toBe(true);
  await expect(page.locator('#sync-banner')).toHaveClass('hidden', SLOW);
}

/** Another tab of a device (its storage), on the same tables. */
export async function openTab(device, shared) {
  const page = await device.context.newPage();
  const server = await fakeSupabase(page, { db: shared.db, tokens: TOKENS });
  await started(page, server);
  return { context: device.context, page, server };
}

const toSettings = page => page.evaluate(() => { window.location.hash = '#settings'; });

export async function deleteTask(page, id) {
  await toSettings(page);
  page.once('dialog', dialog => dialog.accept());
  await page.locator(`#tasks-list [data-del="${id}"]`).click();
  await expect(page.locator(`#tasks-list [data-del="${id}"]`)).toHaveCount(0);
}

export async function renameTask(page, id, name) {
  await toSettings(page);
  await page.locator(`#tasks-list [data-edit="${id}"]`).click();
  // The modal moves the focus to the name 80 ms after it opens (BUG-128 e2e).
  await expect(page.locator('#tm-name')).toBeFocused();
  await page.locator('#tm-name').fill(name);
  await page.locator('#tm-save').click();
  await expect(page.locator('#tm-save')).toHaveCount(0);
}

export async function addTask(page, name) {
  await toSettings(page);
  await page.locator('#add-task-btn').click();
  await expect(page.locator('#tm-name')).toBeFocused();
  await page.locator('#tm-name').fill(name);
  await page.locator('#tm-save').click();
  await expect(page.locator('#tm-save')).toHaveCount(0);
}

/** id → name, on the server. */
export const serverTasks = server => Object.fromEntries(server.db.tasks.map(t => [t.id, t.name]));
/** id → name, in a device's cache. */
export const localTasks = page => page.evaluate(() => Object.fromEntries(
  JSON.parse(localStorage.getItem('yoyo_tasks')).map(t => [t.id, t.name])));
export const taskWrites = server => server.log.filter(line => line.startsWith('POST /rest/v1/tasks'));

// ─── Sessions (BUG-210) ──────────────────────────────────────────────────────

const toHome = page => page.evaluate(() => { window.location.hash = '#home'; });
const shownSessionIds = page => page.locator('.session-del-btn').evaluateAll(
  buttons => [...new Set(buttons.map(b => b.dataset.sessionId))]);
const cachedSessionIds = page => page.evaluate(() => JSON.parse(localStorage.getItem('yoyo_sessions') || '[]')
  .map(s => s.id));

/** Completes a task from Home (adds it to the plan, taps the plan card). Returns the new session's id. */
export async function completeTask(page, id) {
  await toHome(page);
  // What this page shows, not the cache: a stale page may write back to the
  // cache sessions it still holds (BUG-210).
  const before = new Set(await shownSessionIds(page));
  const card = page.locator(`#plan-list .plan-card[data-task-id="${id}"]`);
  if (!await card.count()) await page.locator(`.task-card[data-task-id="${id}"]`).click();
  await card.click();
  let added;
  await expect.poll(async () => {
    added = (await shownSessionIds(page)).filter(sid => !before.has(sid));
    return added.length;
  }).toBe(1);
  // The optional proof sheet opens 700 ms after every completion (sessionFlow.js).
  await page.locator('#proof-skip').click();
  await expect(page.locator('#proof-skip')).toHaveCount(0);
  return added[0];
}

/** Undoes a session from Home's log. */
export async function undoSession(page, sessionId) {
  await toHome(page);
  page.once('dialog', dialog => dialog.accept());
  await page.locator(`.session-del-btn[data-session-id="${sessionId}"]`).first().click();
  await expect(page.locator(`.session-del-btn[data-session-id="${sessionId}"]`)).toHaveCount(0);
}

/** Session ids, sorted: on the server, in a device's cache, in its pending list. */
export const serverSessions = server => server.db.sessions.map(s => s.id).sort();
export const localSessions = async page => (await cachedSessionIds(page)).sort();
export const pendingSessions = page => page.evaluate(owner => (JSON.parse(
  localStorage.getItem(`yoyo_sessionSyncPending:${encodeURIComponent(owner)}`) || 'null')?.value ?? [])
  .map(s => s.id).sort(), A.id);
export const sessionWrites = server => server.log.filter(line => line.startsWith('POST /rest/v1/sessions'));
/** Session ids in a device's deletion log (undone, not yet settled with the server), sorted. */
export const loggedDeletions = page => page.evaluate(owner => Object.keys(JSON.parse(
  localStorage.getItem(`orbit_platform_bridge_v1:session-deletion-log-v1:${encodeURIComponent(owner)}`) || '{}'))
  .sort(), A.id);

/**
 * Starts a device again and holds its pull once its query of `sessions` has
 * run (BUG-211): what is done before `release()` happens while the pull runs.
 * `release(banner)` lets it finish, and waits for it, the Pro check after it,
 * and the sync banner to show `banner` (hidden: nothing is left unsent; see
 * started() on what that does not wait for).
 */
export async function restartHeld({ page, server }) {
  let open;
  server.net.holdSessionReads = new Promise(resolve => { open = resolve; });
  server.log.length = 0;
  await page.reload();
  await expect(page.locator('#main-app')).toBeVisible(SLOW);
  await expect.poll(() => server.log.some(line => line.startsWith('GET /rest/v1/sessions')), SLOW).toBe(true);
  return async (banner = 'hidden') => {
    server.net.holdSessionReads = null;
    open();
    await expect.poll(() => proChecked(server), SLOW).toBe(true);
    await expect(page.locator('#sync-banner')).toHaveClass(banner, SLOW);
  };
}

/**
 * Starts a device again and holds the Pro check that follows its pull: the
 * pull has written the cache, the app has not read it yet. `release()` lets
 * the check finish and waits for the sync banner to hide (see started()).
 */
export async function restartHoldingProCheck({ page, server }) {
  let open;
  server.net.holdRpc = new Promise(resolve => { open = resolve; });
  server.log.length = 0;
  await page.reload();
  await expect(page.locator('#main-app')).toBeVisible(SLOW);
  await expect.poll(() => proChecked(server), SLOW).toBe(true);
  return async () => {
    server.net.holdRpc = null;
    open();
    await expect(page.locator('#sync-banner')).toHaveClass('hidden', SLOW);
  };
}
