// BUG-253: two tabs of one browser share the cache, the pending list and the
// deletion log (localStorage), not their requests. A session one tab
// completed, its upload on its way, undone in another tab: that tab's delete
// went first (no row: confirmed), the upload landed after it and put the row
// back, and with the undo's log entry cleared the next pull brought it back.
// A session's upload and its delete now take turns in every tab (Web Locks,
// by session id).
//
// Real Chromium (real Web Locks), one browser context, two tabs, one fake
// server (support/fakeSupabase.js); helpers in support/taskDevices.js.

import { test, expect } from '@playwright/test';
import {
  X, openDevice, openTab, restart, completeTask, undoSession,
  serverSessions, localSessions, loggedDeletions, sessionWrites, SLOW, DEVICE_TEST_TIMEOUT,
} from './support/taskDevices.js';

const deletes = server => server.log.filter(line => line.startsWith('DELETE /rest/v1/sessions'));
const proChecked = server => server.log.some(line => line.startsWith('POST /rest/v1/rpc/my_pro_status'));

test.describe('BUG-253 two tabs: a session one tab is uploading, undone in the other', () => {
  test.describe.configure({ timeout: DEVICE_TEST_TIMEOUT });   // TEST-203

  test('the undo\'s delete waits for the upload: the session does not come back', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    const tab = await openTab(one, one.server);

    // The first tab completes a task; its upload is on its way.
    let land;
    one.server.net.holdSessionInserts = new Promise(resolve => { land = resolve; });
    const s1 = await completeTask(one.page, X);
    await expect.poll(() => sessionWrites(one.server)).toHaveLength(1);
    expect(serverSessions(one.server)).toEqual([]);

    // The other tab starts again (it shows the session: the cache) and undoes it.
    tab.server.log.length = 0;
    await tab.page.reload();
    await expect(tab.page.locator('#main-app')).toBeVisible(SLOW);
    await expect.poll(() => proChecked(tab.server), SLOW).toBe(true);
    await undoSession(tab.page, s1);
    await tab.page.waitForTimeout(500);
    const deletedBeforeItLanded = deletes(tab.server).length;

    one.server.net.holdSessionInserts = null;
    land();
    await expect.poll(() => deletes(tab.server), SLOW).toHaveLength(1);
    await expect.poll(() => loggedDeletions(tab.page), SLOW).toEqual([]);   // the delete is confirmed

    // Neither tab's next pull brings it back.
    await restart(tab);
    await restart(one);
    expect(serverSessions(one.server)).toEqual([]);
    expect(await localSessions(tab.page)).toEqual([]);
    expect(await localSessions(one.page)).toEqual([]);
    // Because its delete waited for the upload (10 s at most).
    expect(deletedBeforeItLanded).toBe(0);
    expect(one.server.violations).toEqual([]);
    expect(tab.server.violations).toEqual([]);
    await one.context.close();
  });
});
