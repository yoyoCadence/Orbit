// BUG-206: one account on two devices. A device uploads the tasks it added or
// changed, not its whole list: a list it has not pulled for a while (the app
// left open, or offline) would otherwise bring back a task the other device
// deleted, and put back the other device's edits of tasks it never touched.
//
// Two browser contexts (two devices, each its own storage) against one fake
// server (support/fakeSupabase.js, the second passes the first's `db`), with
// the real vendored supabase-js. The app pulls when it starts, on a reconnect
// and on a manual sync; not when it comes back to the foreground.

import { test, expect } from '@playwright/test';
import { GUEST_USER, TODAY } from './support/seed.js';
import { SESSION_KEY, fakeSupabase, profileRow, taskRow, energyRow, sessionFor } from './support/fakeSupabase.js';

const A = { id: '00000000-0000-4000-8000-0000020600a1', email: 'a206@example.test' };
const X = '00000000-0000-4000-8000-000002060001';    // deleted on device 1
const Y = '00000000-0000-4000-8000-000002060002';    // changed on device 2
const Z = '00000000-0000-4000-8000-000002060003';    // changed on device 1

const NAMES = { [X]: '喝水', [Y]: '讀書', [Z]: '伸展' };
const CREATED = { [X]: '2026-01-01T00:00:01Z', [Y]: '2026-01-01T00:00:02Z', [Z]: '2026-01-01T00:00:03Z' };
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

/** A device that has used the account before: its cache, and supabase-js's session. */
async function openDevice(browser, baseURL, shared = null) {
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const server = await fakeSupabase(page, shared
    ? { db: shared.db, tokens: { [`access-${A.id}`]: A.id } }
    : { rows: rows(), tokens: { [`access-${A.id}`]: A.id } });
  await page.addInitScript(({ key, session, user, tasks, today }) => {
    if (localStorage.getItem('yoyo_user')) return;
    localStorage.setItem('yoyo_user', JSON.stringify(user));
    localStorage.setItem('yoyo_tasks', JSON.stringify(tasks));
    localStorage.setItem('yoyo_sessions', '[]');
    localStorage.setItem('yoyo_energy', JSON.stringify({ currentEnergy: 90, maxEnergy: 100, lastResetDate: today }));
    localStorage.setItem('yoyo_tourDone', '1');
    localStorage.setItem(key, JSON.stringify(session));
  }, {
    key: SESSION_KEY, session: sessionFor(A),
    user: { ...GUEST_USER, id: A.id, name: 'Alice', newDayHour: 0 }, tasks: cachedTasks(), today: TODAY,
  });
  await page.goto('/');
  await expect(page.locator('#main-app')).toBeVisible();
  // The cached boot's pull has run, and the Pro check that follows it.
  await expect.poll(() => server.log.some(line => line.startsWith('POST /rest/v1/rpc/'))).toBe(true);
  await expect(page.locator('#sync-banner')).toHaveClass('hidden');
  return { context, page, server };
}

const toSettings = page => page.evaluate(() => { window.location.hash = '#settings'; });

async function deleteTask(page, id) {
  await toSettings(page);
  page.once('dialog', dialog => dialog.accept());
  await page.locator(`#tasks-list [data-del="${id}"]`).click();
  await expect(page.locator(`#tasks-list [data-del="${id}"]`)).toHaveCount(0);
}

async function renameTask(page, id, name) {
  await toSettings(page);
  await page.locator(`#tasks-list [data-edit="${id}"]`).click();
  // The modal moves the focus to the name 80 ms after it opens (BUG-128 e2e).
  await expect(page.locator('#tm-name')).toBeFocused();
  await page.locator('#tm-name').fill(name);
  await page.locator('#tm-save').click();
  await expect(page.locator('#tm-save')).toHaveCount(0);
}

async function addTask(page, name) {
  await toSettings(page);
  await page.locator('#add-task-btn').click();
  await expect(page.locator('#tm-name')).toBeFocused();
  await page.locator('#tm-name').fill(name);
  await page.locator('#tm-save').click();
  await expect(page.locator('#tm-save')).toHaveCount(0);
}

const serverTasks = server => Object.fromEntries(server.db.tasks.map(t => [t.id, t.name]));
const localTasks = page => page.evaluate(() => Object.fromEntries(
  JSON.parse(localStorage.getItem('yoyo_tasks')).map(t => [t.id, t.name])));
const taskWrites = server => server.log.filter(line => line.startsWith('POST /rest/v1/tasks'));

test.describe('BUG-206 one account, two devices: a device sends the tasks it changed', () => {
  test('a device left open edits a task: the task the other device deleted stays deleted, its edit of another task stays', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    const two = await openDevice(browser, baseURL, one.server);

    await deleteTask(one.page, X);
    await renameTask(one.page, Z, '伸展 10 分鐘');
    await expect.poll(() => serverTasks(one.server)).toEqual({ [Y]: '讀書', [Z]: '伸展 10 分鐘' });

    // Device 2 has not pulled since it started: it still lists X, and Z as it was.
    two.server.log.length = 0;
    await renameTask(two.page, Y, '讀書 20 頁');
    await expect.poll(() => serverTasks(one.server)[Y]).toBe('讀書 20 頁');
    await expect.poll(() => two.page.evaluate(id => localStorage.getItem(`yoyo_taskSyncPending:${id}`), A.id)).toBeNull();
    expect(serverTasks(one.server)).toEqual({ [Y]: '讀書 20 頁', [Z]: '伸展 10 分鐘' });
    expect(taskWrites(two.server)).toHaveLength(1);

    // Its next start pulls the list both devices now agree on.
    await two.page.reload();
    await expect.poll(() => localTasks(two.page)).toEqual({ [Y]: '讀書 20 頁', [Z]: '伸展 10 分鐘' });
    await expect(two.page.locator(`#tasks-list [data-del="${X}"]`)).toHaveCount(0);
    expect(one.server.violations).toEqual([]);
    expect(two.server.violations).toEqual([]);
    await one.context.close();
    await two.context.close();
  });

  test('a device offline edits and adds tasks: its reconnect sends those, and brings back nothing the other device deleted', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    const two = await openDevice(browser, baseURL, one.server);

    // Offline once the service worker serves the app (the settings page and
    // the task form keep working).
    await expect.poll(() => two.page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    two.server.net.offline = true;
    await two.context.setOffline(true);
    await expect(two.page.locator('#sync-banner')).toHaveClass('sync-offline');
    await renameTask(two.page, Y, '讀書 20 頁');
    await addTask(two.page, '散步');
    expect(serverTasks(one.server)).toEqual({ [X]: '喝水', [Y]: '讀書', [Z]: '伸展' });

    await deleteTask(one.page, X);
    await renameTask(one.page, Z, '伸展 10 分鐘');
    await expect.poll(() => serverTasks(one.server)).toEqual({ [Y]: '讀書', [Z]: '伸展 10 分鐘' });

    two.server.net.offline = false;
    await two.context.setOffline(false);
    await expect(two.page.locator('#sync-banner')).toHaveText('✓ 已更新', { timeout: 10_000 });

    const added = one.server.db.tasks.find(t => t.name === '散步');
    expect(added?.user_id).toBe(A.id);
    expect(serverTasks(one.server)).toEqual({ [Y]: '讀書 20 頁', [Z]: '伸展 10 分鐘', [added.id]: '散步' });
    // The reconnect's pull: device 2 now lists what the server has.
    expect(await localTasks(two.page)).toEqual(serverTasks(one.server));
    expect(one.server.violations).toEqual([]);
    expect(two.server.violations).toEqual([]);
    await one.context.close();
    await two.context.close();
  });
});
