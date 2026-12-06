// BUG-211: a session undone or completed while a pull runs. The pull reads
// this device's sessions, pending list and deletion log when it starts, and
// writes the cache and the pending list, and sends what it found waiting,
// only once the server has answered:
//   (a) a session undone meanwhile came back to this device;
//   (b) one undone before it was uploaded was sent to the server;
//   (c) one completed meanwhile left the cache and the pending list, and was
//       lost for good when its upload had failed.
//
// Helpers: support/taskDevices.js (restartHeld holds the pull once its query
// of sessions has run).

import { test, expect } from '@playwright/test';
import {
  X, Y, openDevice, restart, restartHeld, completeTask, undoSession,
  serverSessions, localSessions, pendingSessions, loggedDeletions, sessionWrites, DEVICE_TEST_TIMEOUT,
} from './support/taskDevices.js';

const shown = (page, sessionId) => page.locator(`.session-del-btn[data-session-id="${sessionId}"]`);

test.describe('BUG-211 a session undone or completed while a pull runs', () => {
  test.describe.configure({ timeout: DEVICE_TEST_TIMEOUT });   // TEST-203

  test('(a) undone while the pull runs: it does not come back', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    const s1 = await completeTask(one.page, X);
    await expect.poll(() => serverSessions(one.server)).toEqual([s1]);

    // The pull has read s1 from the server; it is undone before the answer arrives.
    const release = await restartHeld(one);
    await undoSession(one.page, s1);
    await expect.poll(() => serverSessions(one.server)).toEqual([]);
    await expect.poll(() => loggedDeletions(one.page)).toEqual([]);     // the delete is confirmed

    await release();
    expect(await localSessions(one.page)).toEqual([]);
    await expect(shown(one.page, s1)).toHaveCount(0);
    expect(serverSessions(one.server)).toEqual([]);
    expect(one.server.violations).toEqual([]);
    await one.context.close();
  });

  test('(b) undone before it was uploaded, while the pull that sends it runs: it is not sent', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    one.server.net.failSessionWrites = true;
    const s1 = await completeTask(one.page, X);
    await expect.poll(() => pendingSessions(one.page)).toEqual([s1]);
    one.server.net.failSessionWrites = false;

    // The pull finds s1 waiting and will send it; it is undone before the answer arrives.
    const release = await restartHeld(one);
    await undoSession(one.page, s1);
    await expect.poll(() => loggedDeletions(one.page)).toEqual([]);     // nothing to delete: confirmed
    one.server.log.length = 0;

    await release();
    expect(sessionWrites(one.server)).toEqual([]);
    expect(serverSessions(one.server)).toEqual([]);
    expect(await localSessions(one.page)).toEqual([]);
    expect(await pendingSessions(one.page)).toEqual([]);
    await expect(shown(one.page, s1)).toHaveCount(0);

    await restart(one);
    expect(serverSessions(one.server)).toEqual([]);
    expect(await localSessions(one.page)).toEqual([]);
    expect(one.server.violations).toEqual([]);
    await one.context.close();
  });

  test('(c) completed while the pull runs, its upload failing: it is kept, and sent by the next pull', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);

    const release = await restartHeld(one);
    one.server.net.failSessionWrites = true;
    const s2 = await completeTask(one.page, Y);
    await expect.poll(() => pendingSessions(one.page)).toEqual([s2]);

    await release('sync-error');                                               // s2 is not sent yet
    expect(await localSessions(one.page)).toEqual([s2]);
    expect(await pendingSessions(one.page)).toEqual([s2]);
    await expect(shown(one.page, s2)).toHaveCount(1);

    one.server.net.failSessionWrites = false;
    await restart(one);
    await expect.poll(() => serverSessions(one.server)).toEqual([s2]);
    await expect.poll(() => pendingSessions(one.page)).toEqual([]);
    expect(await localSessions(one.page)).toEqual([s2]);
    expect(one.server.violations).toEqual([]);
    await one.context.close();
  });

  test('(d) completed while the pull runs, its upload succeeding: it stays on this device', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);

    const release = await restartHeld(one);
    const s2 = await completeTask(one.page, Y);
    await expect.poll(() => serverSessions(one.server)).toEqual([s2]);
    await expect.poll(() => pendingSessions(one.page)).toEqual([]);

    await release();
    expect(await localSessions(one.page)).toEqual([s2]);
    expect(await pendingSessions(one.page)).toEqual([]);
    await expect(shown(one.page, s2)).toHaveCount(1);
    expect(sessionWrites(one.server)).toHaveLength(1);                         // s2, once
    expect(one.server.violations).toEqual([]);
    await one.context.close();
  });
});
