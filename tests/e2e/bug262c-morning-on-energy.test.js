// BUG-262C: the morning answer rides the energy row (`morning_state`,
// `morning_state_on`, migration 023) with the reset it answers, so every
// device reads the answer for the reset it pulled, whatever the profile holds.
// Before, the answer reached the other devices only through the profile, a
// second write with its own gates (BUG-259–261). See
// docs/bug-262-morning-answer-with-reset.md.
//
// One account on two devices against one fake server (support/fakeSupabase.js,
// its columns read from pwa/db/*.sql), with the real vendored supabase-js;
// helpers in support/taskDevices.js.

import { test, expect } from '@playwright/test';
import { A, X, openDevice, restart, completeTask, SLOW, DEVICE_TEST_TIMEOUT } from './support/taskDevices.js';
import { TODAY } from './support/seed.js';

const YESTERDAY = (() => {
  const d = new Date(`${TODAY}T12:00:00`);
  d.setDate(d.getDate() - 1);
  return d.toLocaleDateString('sv');
})();
const localEnergy = page => page.evaluate(() => JSON.parse(localStorage.getItem('yoyo_energy')));
const localCurrent = page => page.evaluate(() => JSON.parse(localStorage.getItem('yoyo_energy'))?.currentEnergy);
const serverProfile = server => server.db.profiles.find(row => row.user_id === A.id);
const serverEnergy = server => server.db.energy.find(row => row.user_id === A.id);
const energyWrites = server => server.log.filter(line => line.startsWith('POST /rest/v1/energy'));
const shownEnergy = page => page.locator('#hdr-energy-text');
const ANSWER_COLUMNS = ['morning_state', 'morning_state_on'];

/** A device not asked today yet: its daily report, then the morning modal. */
async function answerMorning(page, morningState) {
  await page.locator('#daily-report-modal #rpt-next-btn').click();
  await page.locator(`#morning-modal .morning-btn[data-state="${morningState}"]`).click();
  await expect(page.locator('#morning-modal')).toHaveCount(0);
}

test.describe('BUG-262C one account, two devices: the answer on the energy row', () => {
  test.describe.configure({ timeout: DEVICE_TEST_TIMEOUT });   // TEST-203

  test('the other device works energy out from the answer pulled with the reset, even with another one on the profile', async ({ browser, baseURL }) => {
    test.slow();
    // The phone, asked first today, answers tired (75), then does a task.
    const phone = await openDevice(browser, baseURL, null, {
      cache: { energy: { currentEnergy: 40, lastResetDate: YESTERDAY } },
    });
    await answerMorning(phone.page, 'tired');
    await expect.poll(() => serverEnergy(phone.server), SLOW)
      .toMatchObject({ last_reset_date: TODAY, morning_state: 'tired', morning_state_on: TODAY });
    const s1 = await completeTask(phone.page, X);
    await expect.poll(() => Boolean(phone.server.db.sessions.find(s => s.id === s1)), SLOW).toBe(true);
    const cost = phone.server.db.sessions.find(s => s.id === s1).energy_cost;
    expect(cost).toBeGreaterThan(0);
    // The upload after the task keeps the answer on the row.
    await expect.poll(() => serverEnergy(phone.server)?.current_energy, SLOW).toBe(75 - cost);
    expect(serverEnergy(phone.server)).toMatchObject({ morning_state: 'tired', morning_state_on: TODAY });

    // A client from before BUG-259 (no gates) then writes the profile with
    // yesterday's answer (good): before BUG-262C, every device took it as
    // today's base (100 − cost).
    serverProfile(phone.server).morning_state = 'good';

    // The laptop, reset today already (its cache): not asked, it pulls.
    const laptop = await openDevice(browser, baseURL, phone.server, {
      cache: { user: { morningState: 'normal' }, energy: { currentEnergy: 90, lastResetDate: TODAY } },
    });
    await expect.poll(() => localEnergy(laptop.page), SLOW)
      .toMatchObject({ currentEnergy: 75 - cost, morningState: 'tired', morningStateOn: TODAY });
    await expect(shownEnergy(laptop.page)).toHaveText(String(75 - cost));
    await expect(laptop.page.locator('#morning-modal')).toHaveCount(0);

    // The phone's next pull too.
    await restart(phone);
    await expect.poll(() => localCurrent(phone.page), SLOW).toBe(75 - cost);
    await expect(shownEnergy(phone.page)).toHaveText(String(75 - cost));

    expect(phone.server.violations).toEqual([]);
    expect(laptop.server.violations).toEqual([]);
    await phone.context.close();
    await laptop.context.close();
  });

  test('a later answer on another device moves the base everywhere with its row', async ({ browser, baseURL }) => {
    test.slow();
    const phone = await openDevice(browser, baseURL, null, {
      cache: { energy: { currentEnergy: 40, lastResetDate: YESTERDAY } },
    });
    await answerMorning(phone.page, 'tired');
    await expect.poll(() => serverEnergy(phone.server)?.morning_state, SLOW).toBe('tired');

    // The laptop, last used yesterday, is asked too and answers good.
    const laptop = await openDevice(browser, baseURL, phone.server, {
      cache: { energy: { currentEnergy: 40, lastResetDate: YESTERDAY } },
    });
    await answerMorning(laptop.page, 'good');
    await expect.poll(() => serverEnergy(phone.server), SLOW)
      .toMatchObject({ current_energy: 100, morning_state: 'good', morning_state_on: TODAY });

    // Started again, the phone saves its user, its earlier answer (tired)
    // with it: the profile gates let it through (this device holds today's
    // reset), over the laptop's. Read from the profile, as before BUG-262C,
    // the base went back to tired (75) here; the row keeps the later answer.
    await restart(phone);
    await expect.poll(() => localEnergy(phone.page), SLOW)
      .toMatchObject({ currentEnergy: 100, morningState: 'good', morningStateOn: TODAY });
    await expect(shownEnergy(phone.page)).toHaveText('100');

    expect(phone.server.violations).toEqual([]);
    await phone.context.close();
    await laptop.context.close();
  });

  test('before 023 is applied (no such columns): the energy row is sent again without them, and the profile carries the answer as before', async ({ browser, baseURL }) => {
    test.slow();
    const missingColumns = { energy: ANSWER_COLUMNS };
    const phone = await openDevice(browser, baseURL, null, {
      cache: { energy: { currentEnergy: 40, lastResetDate: YESTERDAY } }, missingColumns,
    });
    await answerMorning(phone.page, 'tired');
    await expect.poll(() => serverEnergy(phone.server), SLOW)
      .toMatchObject({ current_energy: 75, last_reset_date: TODAY });
    expect(Object.keys(serverEnergy(phone.server))).not.toContain('morning_state');
    await expect.poll(() => serverProfile(phone.server).morning_state, SLOW).toBe('tired');
    const writesAfterAnswer = energyWrites(phone.server).length;
    expect(writesAfterAnswer).toBeGreaterThanOrEqual(2);       // refused, then sent without them

    // Later saves leave them out from the start: one request each.
    const s1 = await completeTask(phone.page, X);
    await expect.poll(() => Boolean(phone.server.db.sessions.find(s => s.id === s1)), SLOW).toBe(true);
    const cost = phone.server.db.sessions.find(s => s.id === s1).energy_cost;
    await expect.poll(() => serverEnergy(phone.server)?.current_energy, SLOW).toBe(75 - cost);
    expect(energyWrites(phone.server).length).toBe(writesAfterAnswer + 1);

    // The laptop works it out from the profile's answer, as before BUG-262C.
    const laptop = await openDevice(browser, baseURL, phone.server, {
      cache: { user: { morningState: 'good' }, energy: { currentEnergy: 90, lastResetDate: TODAY } }, missingColumns,
    });
    await expect.poll(() => localCurrent(laptop.page), SLOW).toBe(75 - cost);

    expect(phone.server.violations).toEqual([]);
    expect(laptop.server.violations).toEqual([]);
    await phone.context.close();
    await laptop.context.close();
  });
});
