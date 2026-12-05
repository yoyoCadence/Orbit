// BUG-206: one account on two devices. A device uploads the tasks it added or
// changed, not its whole list: a list it has not pulled for a while (the app
// left open, or offline) would otherwise bring back a task the other device
// deleted, and put back the other device's edits of tasks it never touched.
//
// Two browser contexts (two devices, each its own storage) against one fake
// server (support/fakeSupabase.js, the second passes the first's `db`), with
// the real vendored supabase-js; helpers in support/taskDevices.js. The app
// pulls when it starts, on a reconnect and on a manual sync; not when it comes
// back to the foreground.

import { test, expect } from '@playwright/test';
import {
  A, X, Y, Z, openDevice, deleteTask, renameTask, addTask, serverTasks, localTasks, taskWrites, DEVICE_TEST_TIMEOUT, SLOW,
} from './support/taskDevices.js';

test.describe('BUG-206 one account, two devices: a device sends the tasks it changed', () => {
  test.describe.configure({ timeout: DEVICE_TEST_TIMEOUT });   // TEST-203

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
    await expect.poll(() => two.page.evaluate(() => Boolean(navigator.serviceWorker.controller)), SLOW).toBe(true);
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
