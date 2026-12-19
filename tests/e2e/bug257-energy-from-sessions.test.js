// BUG-257: one account on two devices, each spending energy. The `energy` row
// is upserted whole with the device's number: a device that had not pulled
// (the app left open: it pulls when it starts, on a reconnect and on a manual
// sync) sent its own number, and the other device's cost was gone; its next
// pull wrote that number back over its own. Energy is now worked out from the
// morning's base and the sessions since the reset, which sync row by row: each
// device's next pull shows both costs, whatever the row holds.
//
// Two browser contexts against one fake server (support/fakeSupabase.js), with
// the real vendored supabase-js; helpers in support/taskDevices.js. Both start
// reset today with the base for 'normal', 90 (profileRow, energyRow).

import { test, expect } from '@playwright/test';
import {
  A, X, Y, openDevice, restart, completeTask, undoSession, SLOW, DEVICE_TEST_TIMEOUT,
} from './support/taskDevices.js';

const localEnergy = page => page.evaluate(() => JSON.parse(localStorage.getItem('yoyo_energy')).currentEnergy);
const serverEnergy = server => server.db.energy.find(row => row.user_id === A.id).current_energy;
const onServer = (server, sessionId) => server.db.sessions.find(s => s.id === sessionId);
const shownEnergy = page => page.locator('#hdr-energy-text');

test.describe('BUG-257 one account, two devices: energy from the sessions', () => {
  test.describe.configure({ timeout: DEVICE_TEST_TIMEOUT });   // TEST-203

  test('a device that has not pulled no longer drops the other\'s cost; an undo gives back just that one', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    const two = await openDevice(browser, baseURL, one.server);

    const s1 = await completeTask(one.page, X);
    await expect.poll(() => Boolean(onServer(one.server, s1)), SLOW).toBe(true);
    const c1 = onServer(one.server, s1).energy_cost;
    expect(c1).toBeGreaterThan(0);
    expect(await localEnergy(one.page)).toBe(90 - c1);

    // Device 2 has not pulled since it started: it knows only its own cost,
    // and its row goes over device 1's (still uploaded whole, for the
    // clients that have not updated).
    const s2 = await completeTask(two.page, Y);
    await expect.poll(() => Boolean(onServer(one.server, s2)), SLOW).toBe(true);
    const c2 = onServer(one.server, s2).energy_cost;
    expect(await localEnergy(two.page)).toBe(90 - c2);
    await expect.poll(() => serverEnergy(one.server), SLOW).toBe(90 - c2);

    // Device 1's next pull wrote that row over its own number: c1 was gone.
    await restart(one);
    await expect.poll(() => localEnergy(one.page), SLOW).toBe(90 - c1 - c2);
    await expect(shownEnergy(one.page)).toHaveText(String(90 - c1 - c2));
    // Worked out differently from the row: stored, and so uploaded.
    await expect.poll(() => serverEnergy(one.server), SLOW).toBe(90 - c1 - c2);
    await restart(two);
    await expect.poll(() => localEnergy(two.page), SLOW).toBe(90 - c1 - c2);
    await expect(shownEnergy(two.page)).toHaveText(String(90 - c1 - c2));

    // Device 2 undoes device 1's session: only its cost comes back.
    await undoSession(two.page, s1);
    await expect.poll(() => localEnergy(two.page), SLOW).toBe(90 - c2);
    await expect.poll(() => Boolean(onServer(one.server, s1)), SLOW).toBe(false);
    await restart(one);
    await expect.poll(() => localEnergy(one.page), SLOW).toBe(90 - c2);
    await expect(shownEnergy(one.page)).toHaveText(String(90 - c2));

    expect(one.server.violations).toEqual([]);
    expect(two.server.violations).toEqual([]);
    await one.context.close();
    await two.context.close();
  });
});
