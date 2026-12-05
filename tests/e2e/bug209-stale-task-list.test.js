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
import {
  X, Y, Z, openDevice, openTab, deleteTask, renameTask, addTask, serverTasks, localTasks,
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
});
