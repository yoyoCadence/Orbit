// BUG-207C: one account on two devices, each adding XP. The profile upload
// carried the device's whole total: a device that had not pulled for a while
// (the app left open: it pulls when it starts, on a reconnect and on a manual
// sync) sent its old total plus its own gain, and the other device's gain was
// gone for good. Each change of XP now goes as an event of its own
// (apply_xp_events, pwa/db/021_xp_events.sql), which the server adds once per
// key; the profile upload leaves total_xp out.
//
// Until 021 is applied the server has no such RPC (PGRST202): the upload then
// carries the total, as before, and the events it holds are dropped.
//
// Two browser contexts against one fake server (support/fakeSupabase.js, which
// applies the events as 021 does), with the real vendored supabase-js;
// helpers in support/taskDevices.js.

import { test, expect } from '@playwright/test';
import {
  A, X, Y, openDevice, restart, completeTask, undoSession, SLOW, DEVICE_TEST_TIMEOUT,
} from './support/taskDevices.js';

const serverTotal = server => server.db.profiles.find(p => p.user_id === A.id).total_xp;
/** key → delta, as the server recorded them. */
const ledger = server => Object.fromEntries(server.db.xp_events.filter(e => e.user_id === A.id)
  .map(e => [e.event_key, e.delta]));
const finalXP = (server, sessionId) => server.db.sessions.find(s => s.id === sessionId).final_xp;
const localTotal = page => page.evaluate(() => JSON.parse(localStorage.getItem('yoyo_user')).totalXP);
const waitingEvents = page => page.evaluate(owner => localStorage.getItem(
  `yoyo_xpEventsPending:${encodeURIComponent(owner)}`), A.id);
const xpCalls = server => server.log.filter(line => line.startsWith('POST /rest/v1/rpc/apply_xp_events'));
const profileWrites = server => server.log.filter(line => line.startsWith('POST /rest/v1/profiles'));
/** The weekly bonus, if the day the test runs on gives it: the same event on both devices. */
const weeklyXP = server => Object.entries(ledger(server))
  .filter(([key]) => key.startsWith('weekly:')).reduce((sum, [, delta]) => sum + delta, 0);

test.describe('BUG-207C one account, two devices: XP goes as events', () => {
  test.describe.configure({ timeout: DEVICE_TEST_TIMEOUT });   // TEST-203

  test('a device that has not pulled adds its XP to the other device\'s; an undo takes back just its own', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    const two = await openDevice(browser, baseURL, one.server);

    const s1 = await completeTask(one.page, X);
    await expect.poll(() => ledger(one.server)[`session:${s1}`], SLOW).toBeGreaterThan(0);
    await expect.poll(() => waitingEvents(one.page)).toBeNull();
    const x1 = finalXP(one.server, s1);
    expect(ledger(one.server)[`session:${s1}`]).toBe(x1);

    // Device 2 has not pulled since it started: its total does not have x1.
    two.server.log.length = 0;
    const s2 = await completeTask(two.page, Y);
    await expect.poll(() => ledger(one.server)[`session:${s2}`], SLOW).toBeGreaterThan(0);
    await expect.poll(() => waitingEvents(two.page)).toBeNull();
    await expect.poll(() => profileWrites(two.server).length, SLOW).toBeGreaterThan(0);
    const x2 = finalXP(one.server, s2);
    // Its upload (events, then the profile without its total) kept x1.
    expect(serverTotal(one.server)).toBe(x1 + x2 + weeklyXP(one.server));
    expect(Object.keys(ledger(one.server)).filter(key => key.startsWith('session:')).sort())
      .toEqual([`session:${s1}`, `session:${s2}`].sort());

    // Its next start pulls the total both devices made.
    await restart(two);
    await expect.poll(() => localTotal(two.page), SLOW).toBe(serverTotal(one.server));

    // Device 2 undoes device 1's session: the server takes back x1 only.
    await undoSession(two.page, s1);
    await expect.poll(() => ledger(one.server)[`undo:${s1}`], SLOW).toBe(-x1);
    await expect.poll(() => serverTotal(one.server)).toBe(x2 + weeklyXP(one.server));
    await restart(one);
    await expect.poll(() => localTotal(one.page), SLOW).toBe(serverTotal(one.server));
    expect(one.server.violations).toEqual([]);
    expect(two.server.violations).toEqual([]);
    await one.context.close();
    await two.context.close();
  });

  test('before 021 is applied (no apply_xp_events): the upload carries the total, as before, and asks once', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL, null, { missingRpcs: ['apply_xp_events'] });

    const s1 = await completeTask(one.page, X);
    await expect.poll(() => one.server.db.sessions.length, SLOW).toBe(1);
    const x1 = finalXP(one.server, s1);
    await expect.poll(() => serverTotal(one.server), SLOW).toBe(await localTotal(one.page));
    expect(await localTotal(one.page)).toBeGreaterThanOrEqual(x1);
    // The events its total holds are gone: sent once 021 is applied, they
    // would count twice.
    await expect.poll(() => waitingEvents(one.page)).toBeNull();
    expect(one.server.db.xp_events).toEqual([]);
    const asked = xpCalls(one.server).length;
    expect(asked).toBeGreaterThan(0);

    // This page does not ask again; the next completion's total goes too.
    const s2 = await completeTask(one.page, Y);
    await expect.poll(() => one.server.db.sessions.map(s => s.id)).toContain(s2);
    await expect.poll(() => serverTotal(one.server), SLOW).toBe(await localTotal(one.page));
    expect(xpCalls(one.server)).toHaveLength(asked);
    expect(await waitingEvents(one.page)).toBeNull();
    expect(one.server.violations).toEqual([]);
    await one.context.close();
  });
});
