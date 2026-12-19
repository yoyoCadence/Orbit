// BUG-259: since BUG-257 the profile's morning_state is every device's energy
// base for the day, and the profile goes up whole. A device last used
// yesterday saves its user on its first boot of the day (processYesterdayStreak)
// and sent yesterday's morning state with it, over the answer another device
// gave this morning: every device then worked energy out from yesterday's
// base. The upload now leaves it out until this device holds today's reset.
//
// One account on two devices against one fake server (support/fakeSupabase.js),
// with the real vendored supabase-js; helpers in support/taskDevices.js.

import { test, expect } from '@playwright/test';
import { A, X, openDevice, restart, completeTask, SLOW, DEVICE_TEST_TIMEOUT } from './support/taskDevices.js';
import { TODAY } from './support/seed.js';

const YESTERDAY = (() => {
  const d = new Date(`${TODAY}T12:00:00`);
  d.setDate(d.getDate() - 1);
  return d.toLocaleDateString('sv');
})();
const localEnergy = page => page.evaluate(() => JSON.parse(localStorage.getItem('yoyo_energy')).currentEnergy);
const localMorningState = page => page.evaluate(() => JSON.parse(localStorage.getItem('yoyo_user')).morningState);
const serverProfile = server => server.db.profiles.find(row => row.user_id === A.id);
const profileWrites = server => server.log.filter(line => line.startsWith('POST /rest/v1/profiles'));
const shownEnergy = page => page.locator('#hdr-energy-text');

/** A device not asked today yet: its daily report, then the morning modal. */
async function answerMorning(page, morningState) {
  await page.locator('#daily-report-modal #rpt-next-btn').click();
  await page.locator(`#morning-modal .morning-btn[data-state="${morningState}"]`).click();
  await expect(page.locator('#morning-modal')).toHaveCount(0);
}

test.describe('BUG-259 one account, two devices: the morning state', () => {
  test.describe.configure({ timeout: DEVICE_TEST_TIMEOUT });   // TEST-203

  test('a device last used yesterday no longer sends yesterday\'s morning state over this morning\'s', async ({ browser, baseURL }) => {
    test.slow();
    // The phone, opened first today: asked, it answers tired (75), then
    // does a task (its cost on the server).
    const phone = await openDevice(browser, baseURL, null, {
      cache: { energy: { currentEnergy: 40, lastResetDate: YESTERDAY } },
    });
    await answerMorning(phone.page, 'tired');
    await expect.poll(() => serverProfile(phone.server).morning_state, SLOW).toBe('tired');
    expect(await localEnergy(phone.page)).toBe(75);
    const s1 = await completeTask(phone.page, X);
    await expect.poll(() => Boolean(phone.server.db.sessions.find(s => s.id === s1)), SLOW).toBe(true);
    const cost = phone.server.db.sessions.find(s => s.id === s1).energy_cost;
    expect(cost).toBeGreaterThan(0);
    expect(await localEnergy(phone.page)).toBe(75 - cost);

    // The laptop, last used yesterday, answered good then. Its boot saves the
    // user (yesterday's streak) and pulls; its report and morning modal wait.
    const laptop = await openDevice(browser, baseURL, phone.server, {
      cache: {
        user: { morningState: 'good', lastStreakDate: YESTERDAY },
        energy: { currentEnergy: 40, lastResetDate: YESTERDAY },
      },
    });
    await expect.poll(() => profileWrites(laptop.server).length, SLOW).toBeGreaterThan(0);
    await expect(laptop.page.locator('#daily-report-modal')).toHaveCount(1);
    expect(serverProfile(phone.server).morning_state).toBe('tired');
    // It pulled this morning's answer, and works energy out from it.
    await expect.poll(() => localMorningState(laptop.page), SLOW).toBe('tired');
    await expect.poll(() => localEnergy(laptop.page), SLOW).toBe(75 - cost);

    // The phone's next pull still has its own answer: 75 − cost.
    await restart(phone);
    await expect.poll(() => localEnergy(phone.page), SLOW).toBe(75 - cost);
    await expect(shownEnergy(phone.page)).toHaveText(String(75 - cost));

    // The laptop's own answer, once given, goes up and is the base everywhere.
    await answerMorning(laptop.page, 'normal');
    await expect.poll(() => serverProfile(phone.server).morning_state, SLOW).toBe('normal');
    expect(await localEnergy(laptop.page)).toBe(90 - cost);
    await expect(shownEnergy(laptop.page)).toHaveText(String(90 - cost));
    await restart(phone);
    await expect.poll(() => localEnergy(phone.page), SLOW).toBe(90 - cost);

    expect(phone.server.violations).toEqual([]);
    expect(laptop.server.violations).toEqual([]);
    await phone.context.close();
    await laptop.context.close();
  });
});
