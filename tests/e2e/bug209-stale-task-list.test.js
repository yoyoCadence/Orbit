// BUG-209: a save from a task list older than this device's cache. The page
// keeps the list it last read in memory; the cache can be newer:
//   (a) a pull has written the cache, and the app has not read it yet (it
//       first waits for the Pro check, an RPC, that follows every pull);
//   (b) another tab of the same device has pulled since.
// A save then compared that old list with the newer cache: what the other
// device deleted looked added here, what it changed looked changed here, and
// what it added looked deleted here.
//
// Device 1 deletes X, renames Z and adds W; device 2, whose list is from
// before, renames Y. Helpers: support/taskDevices.js.

import { test, expect } from '@playwright/test';
import { TODAY } from './support/seed.js';
import { SESSION_KEY, fakeSupabase, profileRow, energyRow, sessionFor } from './support/fakeSupabase.js';
import {
  X, Y, Z, openDevice, openTab, deleteTask, renameTask, addTask, serverTasks, localTasks, DEVICE_TEST_TIMEOUT,
} from './support/taskDevices.js';

/** Device 1's changes, once the server has them. Returns W's id. */
async function changeOnDeviceOne(one) {
  await deleteTask(one.page, X);
  await renameTask(one.page, Z, '伸展 10 分鐘');
  await addTask(one.page, '散步');
  await expect.poll(() => Object.values(serverTasks(one.server)).sort()).toEqual(['伸展 10 分鐘', '散步', '讀書']);
  return one.server.db.tasks.find(t => t.name === '散步').id;
}

/** The page still shows the list it had: X, which device 1 deleted, is in it. */
async function stillListsX(page) {
  await page.evaluate(() => { window.location.hash = '#settings'; });
  await expect(page.locator(`#tasks-list [data-del="${X}"]`)).toHaveCount(1);
}

test.describe('BUG-209 a save from a list older than the cache', () => {
  test.describe.configure({ timeout: DEVICE_TEST_TIMEOUT });   // TEST-203

  test('(a) right after a pull, before the app has read it: only the change made here is sent', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    const two = await openDevice(browser, baseURL, one.server);
    const W = await changeOnDeviceOne(one);
    const agreed = { [Y]: '讀書 20 頁', [Z]: '伸展 10 分鐘', [W]: '散步' };

    // Device 2 starts again: its cached boot shows the list it had, then pulls.
    // The Pro check after the pull waits until released.
    let release;
    two.server.net.holdRpc = new Promise(resolve => { release = resolve; });
    two.server.log.length = 0;
    await two.page.reload();
    await expect(two.page.locator('#main-app')).toBeVisible();
    await expect.poll(() => two.server.log.some(line => line.startsWith('POST /rest/v1/rpc/'))).toBe(true);
    expect(await localTasks(two.page)).toEqual(serverTasks(one.server));     // the pull wrote the cache
    await stillListsX(two.page);                                             // the app has not read it

    await renameTask(two.page, Y, '讀書 20 頁');
    await expect.poll(() => serverTasks(one.server)[Y]).toBe('讀書 20 頁');
    expect(serverTasks(one.server)).toEqual(agreed);
    expect(await localTasks(two.page)).toEqual(agreed);

    release();
    await expect(two.page.locator('#sync-banner')).toHaveClass('hidden');
    await expect.poll(() => localTasks(two.page)).toEqual(agreed);
    await expect(two.page.locator(`#tasks-list [data-del="${X}"]`)).toHaveCount(0);
    expect(serverTasks(one.server)).toEqual(agreed);
    expect(one.server.violations).toEqual([]);
    expect(two.server.violations).toEqual([]);
    await one.context.close();
    await two.context.close();
  });

  test('(b) another tab of the device has pulled since: only the change made in this tab is sent', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    const two = await openDevice(browser, baseURL, one.server);
    const twoTab = await openTab(two, one.server);
    const W = await changeOnDeviceOne(one);
    const agreed = { [Y]: '讀書 20 頁', [Z]: '伸展 10 分鐘', [W]: '散步' };

    // The second tab starts again and pulls; the first has not reloaded.
    await twoTab.page.reload();
    await expect.poll(() => localTasks(twoTab.page)).toEqual(serverTasks(one.server));
    await stillListsX(two.page);

    await renameTask(two.page, Y, '讀書 20 頁');
    await expect.poll(() => serverTasks(one.server)[Y]).toBe('讀書 20 頁');
    expect(serverTasks(one.server)).toEqual(agreed);
    expect(await localTasks(two.page)).toEqual(agreed);

    await two.page.reload();
    await expect.poll(() => localTasks(two.page)).toEqual(agreed);
    await expect(two.page.locator(`#tasks-list [data-del="${X}"]`)).toHaveCount(0);
    expect(one.server.violations).toEqual([]);
    expect(two.server.violations).toEqual([]);
    await one.context.close();
    await two.context.close();
  });

  // Setup seeds the default tasks when the list is empty. A save now keeps
  // what this page never had, so a second setup of the same account must not
  // seed again: it would keep both sets (#336 review).
  test('(c) an account with no tasks, open in two tabs: setup finished in both keeps one set of default tasks', async ({ browser, baseURL }) => {
    test.slow();
    const B = { id: '00000000-0000-4000-8000-0000020900b1', email: 'b209@example.test' };
    const tokens = { [`access-${B.id}`]: B.id };
    const context = await browser.newContext({ baseURL });
    const openSetup = async shared => {
      const page = await context.newPage();
      const server = await fakeSupabase(page, shared
        ? { db: shared.db, tokens }
        : { rows: { profiles: [profileRow(B.id, 'Bob')], energy: [energyRow(B.id, TODAY)] }, tokens });
      await page.addInitScript(({ key, session }) => {
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(session));
      }, { key: SESSION_KEY, session: sessionFor(B) });
      await page.goto('/');
      await expect(page.locator('#setup-screen')).toBeVisible();
      return { page, server };
    };
    const finishSetup = async (page, name) => {
      await page.bringToFront();
      await page.locator('#setup-name').fill(name);
      await page.locator('#setup-form button[type="submit"]').click();
      await expect(page.locator('#main-app')).toBeVisible();
    };
    const one = await openSetup(null);
    const two = await openSetup(one.server);

    await finishSetup(one.page, 'Bob');
    await expect.poll(() => one.server.db.tasks.length).toBeGreaterThan(0);
    const first = serverTasks(one.server);
    await finishSetup(two.page, 'Bob');
    await expect.poll(() => localTasks(two.page)).toEqual(first);
    await two.page.waitForTimeout(500);                         // anything the second setup would send
    expect(serverTasks(one.server)).toEqual(first);
    expect(one.server.violations).toEqual([]);
    expect(two.server.violations).toEqual([]);
    await context.close();
  });
});
