// BUG-155: a guest's data and an account's session stored on one device. The
// next launch keeps the guest and ends that session on this device, whatever
// the token's age (BUG-200 did so only for an expired one; a valid one loaded
// the account over the guest's data, which has no copy in the cloud).
//
// The one exception is the sign-in a tab is making or trying again: when an
// account's load fails, the login screen says to reload, and a reload of that
// tab loads the account (#333 review). Closing the app instead is the case
// above.
//
// The real vendored supabase-js: with a valid token it announces SIGNED_IN as
// it starts, with an expired one it refreshes first (TOKEN_REFRESHED), with
// one in its last 90 s whose refresh fails it says nothing (getSession()
// returns it as stored); a session from a link is announced after
// getSession(). The unit tests
// (appShell) assume that order; this runs it.

import { test, expect } from '@playwright/test';
import { GUEST_USER, INSTANT_TASK, TODAY } from './support/seed.js';
import { SESSION_KEY, fakeSupabase, profileRow, taskRow, energyRow, sessionFor } from './support/fakeSupabase.js';

const A = { id: '00000000-0000-4000-8000-0000015500a1', email: 'a155@example.test', password: 'pass-a-155' };
const A_TASK = '00000000-0000-4000-8000-000001550001';

const serverFor = page => fakeSupabase(page, {
  rows: {
    profiles: [profileRow(A.id, 'Alice')],
    tasks: [taskRow(A.id, A_TASK, 'A 的任務')],
    energy: [energyRow(A.id, TODAY)],
  },
  accounts: [A],
});

/** A guest's data on this device, and (if given) a session supabase-js keeps. */
async function seedGuest(page, stored = null) {
  await page.addInitScript(({ key, session, user, task, today }) => {
    if (localStorage.getItem('yoyo_user')) return;
    localStorage.setItem('yoyo_user', JSON.stringify(user));
    localStorage.setItem('yoyo_tasks', JSON.stringify([task]));
    localStorage.setItem('yoyo_sessions', '[]');
    localStorage.setItem('yoyo_energy', JSON.stringify({ currentEnergy: 90, maxEnergy: 100, lastResetDate: today }));
    localStorage.setItem('yoyo_tourDone', '1');
    if (session) localStorage.setItem(key, JSON.stringify(session));
  }, { key: SESSION_KEY, session: stored, user: GUEST_USER, task: INSTANT_TASK, today: TODAY });
}

async function openGuestWithStoredSession(page, { expired }) {
  const server = await serverFor(page);
  const stored = sessionFor(A);
  if (expired) stored.expires_at = Math.floor(Date.now() / 1000) - 60;
  await seedGuest(page, stored);
  await page.goto('/');
  return server;
}

/** A link that signs A in (a confirmation link, implicit flow). */
const linkFor = session => `/#access_token=${session.access_token}&refresh_token=${session.refresh_token}`
  + `&expires_in=3600&expires_at=${session.expires_at}&token_type=bearer&type=signup`;

const storedSession = page => page.evaluate(key => localStorage.getItem(key), SESSION_KEY);

async function expectGuestKept(page, server) {
  await expect(page.locator('#main-app')).toBeVisible();
  // The session is ended on this device.
  await expect.poll(() => storedSession(page)).toBeNull();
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

/** A signs in by a link over the guest's data; the server fails the load. */
async function failedSignInOverGuest(page) {
  const server = await serverFor(page);
  await seedGuest(page);
  server.net.fail = true;
  await page.goto(linkFor(sessionFor(A)));
  await expect(page.locator('#login-screen')).toBeVisible();
  await expect(page.locator('.toast').last()).toHaveText('無法載入雲端資料，請檢查連線後重新整理。');
  expect(await storedSession(page)).not.toBeNull();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yoyo_user'))?.id)).toBe(GUEST_USER.id);
  // supabase-js has taken the tokens out of the address.
  expect(new URL(page.url()).hash).toBe('');
  server.net.fail = false;
  return server;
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

  test('token in its last 90 s whose refresh fails (no event at start; getSession() returns it): the same outcome', async ({ page }) => {
    // The refresh token is no longer known to the server; the access token
    // still is. supabase-js tries the refresh, keeps the still-valid session
    // and says nothing about it; getSession() hands it back unchanged.
    const server = await fakeSupabase(page, {
      rows: {
        profiles: [profileRow(A.id, 'Alice')],
        tasks: [taskRow(A.id, A_TASK, 'A 的任務')],
        energy: [energyRow(A.id, TODAY)],
      },
      tokens: { [`access-${A.id}`]: A.id },
    });
    const stored = sessionFor(A);
    stored.expires_at = Math.floor(Date.now() / 1000) + 60;
    await seedGuest(page, stored);
    await page.goto('/');
    await expectGuestKept(page, server);
    expect(server.log.some(line => line.startsWith('POST /auth/v1/token?grant_type=refresh_token'))).toBe(true);
  });

  test('a link that signs the stored account in again (a new token): a sign-in, so the account loads', async ({ page }) => {
    // The stored session's token is not what the link brings: that tells the
    // two apart, not the account (#333 third review).
    const server = await fakeSupabase(page, {
      rows: {
        profiles: [profileRow(A.id, 'Alice')],
        tasks: [taskRow(A.id, A_TASK, 'A 的任務')],
        energy: [energyRow(A.id, TODAY)],
      },
      accounts: [A],
      tokens: { [`access-${A.id}-link`]: A.id },
    });
    await seedGuest(page, sessionFor(A));
    await page.goto(linkFor(sessionFor(A, `access-${A.id}-link`)));
    await expect(page.locator(`.task-card[data-task-id="${A_TASK}"]`)).toBeVisible();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yoyo_user'))?.id)).toBe(A.id);
    expect(JSON.parse(await storedSession(page)).access_token).toBe(`access-${A.id}-link`);
    expect(server.violations).toEqual([]);
  });

  test('a sign-in whose load failed: reloading the tab, as the login screen says, loads the account', async ({ page }) => {
    const server = await failedSignInOverGuest(page);

    await page.reload();
    await expect(page.locator(`.task-card[data-task-id="${A_TASK}"]`)).toBeVisible();
    await expect(page.locator('#login-screen')).toBeHidden();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('yoyo_user'))?.id)).toBe(A.id);
    expect(await storedSession(page)).not.toBeNull();
    expect(server.violations).toEqual([]);
  });

  test('a sign-in whose load failed, then the app closed: the next launch keeps the guest and ends that session', async ({ page, context }) => {
    test.slow();
    await failedSignInOverGuest(page);
    await page.close();

    const next = await context.newPage();
    const server = await serverFor(next);
    await next.goto('/');
    await expectGuestKept(next, server);
  });
});
