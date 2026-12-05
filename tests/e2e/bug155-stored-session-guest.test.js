// BUG-155: a guest's data and an account's session stored on one device. The
// next launch keeps the guest and ends that session on this device, whatever
// the token's age (BUG-200 did so only for an expired one; a valid one loaded
// the account over the guest's data, which has no copy in the cloud).
//
// The real vendored supabase-js: with a valid token it announces SIGNED_IN as
// it starts, with an expired one it refreshes first (TOKEN_REFRESHED). The
// unit tests (appShell) assume that order; this runs it.

import { test, expect } from '@playwright/test';
import { GUEST_USER, INSTANT_TASK, TODAY } from './support/seed.js';
import { SESSION_KEY, fakeSupabase, profileRow, taskRow, energyRow, sessionFor } from './support/fakeSupabase.js';

const A = { id: '00000000-0000-4000-8000-0000015500a1', email: 'a155@example.test', password: 'pass-a-155' };

async function openGuestWithStoredSession(page, { expired }) {
  const server = await fakeSupabase(page, {
    rows: {
      profiles: [profileRow(A.id, 'Alice')],
      tasks: [taskRow(A.id, '00000000-0000-4000-8000-000001550001', 'A 的任務')],
      energy: [energyRow(A.id, TODAY)],
    },
    accounts: [A],
  });
  const stored = sessionFor(A);
  if (expired) stored.expires_at = Math.floor(Date.now() / 1000) - 60;
  await page.addInitScript(({ key, session, user, task, today }) => {
    if (localStorage.getItem('yoyo_user')) return;
    localStorage.setItem('yoyo_user', JSON.stringify(user));
    localStorage.setItem('yoyo_tasks', JSON.stringify([task]));
    localStorage.setItem('yoyo_sessions', '[]');
    localStorage.setItem('yoyo_energy', JSON.stringify({ currentEnergy: 90, maxEnergy: 100, lastResetDate: today }));
    localStorage.setItem('yoyo_tourDone', '1');
    localStorage.setItem(key, JSON.stringify(session));
  }, { key: SESSION_KEY, session: stored, user: GUEST_USER, task: INSTANT_TASK, today: TODAY });
  await page.goto('/');
  return server;
}

async function expectGuestKept(page, server) {
  await expect(page.locator('#main-app')).toBeVisible();
  // The session is ended on this device.
  await expect.poll(() => page.evaluate(key => localStorage.getItem(key), SESSION_KEY)).toBeNull();
  await expect(page.locator(`.task-card[data-task-id="${INSTANT_TASK.id}"]`)).toBeVisible();
  const local = await page.evaluate(() => ({
    user: JSON.parse(localStorage.getItem('yoyo_user'))?.id,
    tasks: JSON.parse(localStorage.getItem('yoyo_tasks')).map(t => t.id),
  }));
  expect(local).toEqual({ user: GUEST_USER.id, tasks: [INSTANT_TASK.id] });
  // Nothing of the account was loaded, nothing written.
  expect(server.log.filter(line => line.includes('/rest/v1/'))).toEqual([]);
  await expect(page.locator('#sync-banner')).toHaveClass('hidden');
  await expect(page.locator('#login-screen')).toBeHidden();
}

test.describe('BUG-155 a guest\'s data and a stored account session', () => {
  test('token still valid: the guest stays, the session ends on this device, the account is not loaded', async ({ page }) => {
    const server = await openGuestWithStoredSession(page, { expired: false });
    await expectGuestKept(page, server);
  });

  test('token expired (refreshed as it starts, BUG-200): the same outcome', async ({ page }) => {
    const server = await openGuestWithStoredSession(page, { expired: true });
    await expectGuestKept(page, server);
    expect(server.log.some(line => line.startsWith('POST /auth/v1/token?grant_type=refresh_token'))).toBe(true);
  });
});
