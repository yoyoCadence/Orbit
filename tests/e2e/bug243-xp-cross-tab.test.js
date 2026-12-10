// BUG-243: two tabs of one browser share the XP events waiting (localStorage),
// not their calls. A tab's pull read the server's total, and another tab's
// call, sent while the pull's queries ran, was applied and its events taken
// off the list before the pull wrote: the total it wrote lacked them (or, the
// call applied before the queries and its answer not back yet, held them
// twice). The calls and a pull's queries now take turns (Web Locks), and the
// pull adds the events waiting when its queries were answered.
//
// Real Chromium (real Web Locks), one browser context, two tabs, one fake
// server (support/fakeSupabase.js, which applies the events as 021 does);
// helpers in support/taskDevices.js.

import { test, expect } from '@playwright/test';
import {
  A, X, openDevice, openTab, restartHeld, completeTask, SLOW, DEVICE_TEST_TIMEOUT,
} from './support/taskDevices.js';

const serverTotal = server => server.db.profiles.find(p => p.user_id === A.id).total_xp;
const localTotal = page => page.evaluate(() => JSON.parse(localStorage.getItem('yoyo_user')).totalXP);
const waitingEvents = page => page.evaluate(owner => localStorage.getItem(
  `yoyo_xpEventsPending:${encodeURIComponent(owner)}`), A.id);
const xpCalls = server => server.log.filter(line => line.startsWith('POST /rest/v1/rpc/apply_xp_events'));

test.describe('BUG-243 two tabs: a pull and the other tab\'s XP events', () => {
  test.describe.configure({ timeout: DEVICE_TEST_TIMEOUT });   // TEST-203

  test('a completion in one tab while the other pulls: its call waits for the pull\'s queries, and the pull counts it once', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    const tab = await openTab(one, one.server);
    await expect.poll(() => waitingEvents(one.page)).toBeNull();
    const before = serverTotal(one.server);

    // The first tab starts again: its pull has queried, its answers held.
    const release = await restartHeld(one);
    tab.server.log.length = 0;
    await completeTask(tab.page, X);
    await expect.poll(() => waitingEvents(tab.page)).not.toBeNull();
    // Its call waits for the pull's queries (it would wait 10 s at most).
    await tab.page.waitForTimeout(500);
    expect(xpCalls(tab.server)).toEqual([]);
    expect(serverTotal(one.server)).toBe(before);

    await release();
    await expect.poll(() => xpCalls(tab.server).length, SLOW).toBeGreaterThan(0);
    await expect.poll(() => waitingEvents(tab.page), SLOW).toBeNull();
    const after = serverTotal(one.server);
    expect(after).toBeGreaterThan(before);
    // The pull read the total without them, and added them: what the server has now.
    await expect.poll(() => localTotal(one.page), SLOW).toBe(after);
    expect(one.server.violations).toEqual([]);
    expect(tab.server.violations).toEqual([]);
    await one.context.close();
  });
});
