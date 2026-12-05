// BUG-210: a save from a session list older than this device's cache (the
// same window as BUG-209, for sessions). The page keeps the sessions it last
// read in memory; the cache can be newer:
//   (a) a pull has written the cache, and the app has not read it yet (it
//       first waits for the Pro check, an RPC, that follows every pull);
//   (b) another tab of the same device has saved or pulled since.
// A save took every session in memory that the cache did not have for a new
// one (and inserted it), and wrote memory over the cache and over the shared
// pending list: a session undone elsewhere came back to the server, and one
// another tab had not uploaded yet was lost for good.
//
// Helpers: support/taskDevices.js.

import { test, expect } from '@playwright/test';
import {
  X, Y, Z, openDevice, openTab, completeTask, undoSession,
  serverSessions, localSessions, pendingSessions, sessionWrites,
} from './support/taskDevices.js';

test.describe('BUG-210 a save from a session list older than the cache', () => {
  test('(a) right after a pull, before the app has read it: a session undone on another device does not come back', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    const two = await openDevice(browser, baseURL, one.server);

    // Device 1 completes X; device 2 starts again and has it.
    const s1 = await completeTask(one.page, X);
    await expect.poll(() => serverSessions(one.server)).toEqual([s1]);
    await two.page.reload();
    await expect.poll(() => localSessions(two.page)).toEqual([s1]);

    // Device 1 undoes it.
    await undoSession(one.page, s1);
    await expect.poll(() => serverSessions(one.server)).toEqual([]);

    // Device 2 starts again: its cached boot shows the sessions it had, then
    // pulls. The Pro check after the pull waits until released.
    let release;
    two.server.net.holdRpc = new Promise(resolve => { release = resolve; });
    two.server.log.length = 0;
    await two.page.reload();
    await expect(two.page.locator('#main-app')).toBeVisible();
    await expect.poll(() => two.server.log.some(line => line.startsWith('POST /rest/v1/rpc/'))).toBe(true);
    expect(await localSessions(two.page)).toEqual([]);                        // the pull wrote the cache
    await expect(two.page.locator(`.session-del-btn[data-session-id="${s1}"]`)).toHaveCount(1);   // not read yet

    const s2 = await completeTask(two.page, Y);
    await expect.poll(() => serverSessions(one.server)).toContain(s2);
    expect(sessionWrites(two.server)).toHaveLength(1);                        // s2 only
    expect(serverSessions(one.server)).toEqual([s2]);
    expect(await localSessions(two.page)).toEqual([s2]);

    release();
    await expect(two.page.locator('#sync-banner')).toHaveClass('hidden');
    await two.page.reload();
    await expect.poll(() => localSessions(two.page)).toEqual([s2]);
    expect(serverSessions(one.server)).toEqual([s2]);
    expect(one.server.violations).toEqual([]);
    expect(two.server.violations).toEqual([]);
    await one.context.close();
    await two.context.close();
  });

  test('(b) two tabs: a session the other tab has not uploaded yet is kept, and sent once it can be', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    const tab = await openTab(one, one.server);

    // The second tab completes X; its upload fails, so it waits there.
    tab.server.net.failSessionWrites = true;
    const sB = await completeTask(tab.page, X);
    await expect.poll(() => pendingSessions(tab.page)).toEqual([sB]);
    expect(serverSessions(one.server)).toEqual([]);

    // The first tab, which never read it, completes Y.
    const sA = await completeTask(one.page, Y);
    await expect.poll(() => serverSessions(one.server)).toEqual([sA]);
    expect(await localSessions(one.page)).toEqual([sA, sB].sort());
    expect(await pendingSessions(one.page)).toEqual([sB]);

    // The next pull sends it.
    tab.server.net.failSessionWrites = false;
    await one.page.reload();
    await expect.poll(() => serverSessions(one.server)).toEqual([sA, sB].sort());
    await expect.poll(() => pendingSessions(one.page)).toEqual([]);
    expect(await localSessions(one.page)).toEqual([sA, sB].sort());
    expect(one.server.violations).toEqual([]);
    expect(tab.server.violations).toEqual([]);
    await one.context.close();
  });

  test('(c) two tabs: a session undone in the other tab does not come back', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    const tab = await openTab(one, one.server);

    // The first tab completes X; the second starts again and has it, then undoes it.
    const s1 = await completeTask(one.page, X);
    await expect.poll(() => serverSessions(one.server)).toEqual([s1]);
    await tab.page.reload();
    await expect(tab.page.locator(`.session-del-btn[data-session-id="${s1}"]`)).toHaveCount(1);
    await undoSession(tab.page, s1);
    await expect.poll(() => serverSessions(one.server)).toEqual([]);

    // The first tab, whose memory still holds it, completes Z.
    one.server.log.length = 0;
    const s2 = await completeTask(one.page, Z);
    await expect.poll(() => serverSessions(one.server)).toContain(s2);
    expect(sessionWrites(one.server)).toHaveLength(1);                        // s2 only
    expect(serverSessions(one.server)).toEqual([s2]);
    expect(await localSessions(one.page)).toEqual([s2]);

    await one.page.reload();
    await expect.poll(() => localSessions(one.page)).toEqual([s2]);
    expect(serverSessions(one.server)).toEqual([s2]);
    expect(one.server.violations).toEqual([]);
    expect(tab.server.violations).toEqual([]);
    await one.context.close();
  });
});
