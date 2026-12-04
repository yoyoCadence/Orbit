// TEST-202: signing in, and switching accounts on one device, in a real browser.
//
// The real vendored supabase-js against support/fakeSupabase.js (GoTrue's
// password sign-in and sign-out; PostgREST with the repo's RLS). What is
// checked is the hand-over between accounts on one device: each sees only its
// own data, nothing of one is written under the other, and what one did
// offline is neither lost by its sign-out nor sent under the next account.
//
// The app stamps each write with the owner it has just checked, so a leak
// would arrive as the current account's row with the other's values, not as
// an RLS violation: the rows' values are checked, not only `violations`.

import { test, expect } from '@playwright/test';
import { TODAY } from './support/seed.js';
import { fakeSupabase, profileRow, taskRow, energyRow } from './support/fakeSupabase.js';

const A = { id: '00000000-0000-4000-8000-00000000aaaa', email: 'a@example.test', password: 'pass-a-123' };
const B = { id: '00000000-0000-4000-8000-00000000bbbb', email: 'b@example.test', password: 'pass-b-123' };
const A_TASK = '00000000-0000-4000-8000-0000000a0001';
const B_TASK = '00000000-0000-4000-8000-0000000b0001';

/** Both accounts on the server: a profile, one task, today's Energy. */
const bothAccounts = () => ({
  profiles: [profileRow(A.id, 'Alice'), profileRow(B.id, 'Bob')],
  tasks: [taskRow(A.id, A_TASK, 'A 的晨跑'), taskRow(B.id, B_TASK, 'B 的閱讀')],
  energy: [energyRow(A.id, TODAY), energyRow(B.id, TODAY)],
});

async function signIn(page, account) {
  await page.locator('#auth-email').fill(account.email);
  await page.locator('#auth-password').fill(account.password);
  await page.locator('#auth-submit').click();
}

async function signOut(page) {
  await page.evaluate(() => { window.location.hash = '#settings'; });
  await page.locator('#signout-btn').click();
  await expect(page.locator('#login-screen')).toBeVisible();
}

async function showHome(page) {
  await page.evaluate(() => { window.location.hash = '#home'; });
  await expect(page.locator('#main-app')).toBeVisible();
}

/** Completes a task from Home (into the plan, then the plan card), skipping the photo. */
async function completeTask(page, taskId) {
  await page.locator(`.task-card[data-task-id="${taskId}"]`).click();
  await page.locator(`#plan-list .plan-card[data-task-id="${taskId}"]`).click();
  await expect(page.locator(`#plan-list .plan-card[data-task-id="${taskId}"] .plan-count-badge`)).toHaveText('1');
  await page.locator('#proof-skip').click();
}

const local = page => page.evaluate(() => ({
  user: JSON.parse(localStorage.getItem('yoyo_user') || 'null')?.id ?? null,
  tasks: JSON.parse(localStorage.getItem('yoyo_tasks') || '[]').map(t => t.id),
  sessions: JSON.parse(localStorage.getItem('yoyo_sessions') || '[]').length,
}));

/** The app's own count of an account's writes waiting to sync. */
const pendingFor = (page, ownerId) => page.evaluate(
  async id => (await import('/js/storage.js')).getPendingSyncSummary(id).total,
  ownerId,
);

const sessionWrites = server => server.log.filter(line => line.startsWith('POST /rest/v1/sessions'));

test.describe('TEST-202 sign-in and switching accounts', () => {
  test('a wrong password says so; signing in on a new device loads the account from the server', async ({ page }) => {
    test.slow();
    const server = await fakeSupabase(page, { rows: bothAccounts(), accounts: [A, B] });
    await page.goto('/');
    await expect(page.locator('#login-screen')).toBeVisible();

    await signIn(page, { ...A, password: 'wrong-password' });
    await expect(page.locator('#auth-error')).toHaveText('帳號或密碼錯誤。若你是用 Google 帳號登入，請點上方「用 Google 帳號登入」。');
    expect(await local(page)).toEqual({ user: null, tasks: [], sessions: 0 });

    await signIn(page, A);
    await expect(page.locator(`.task-card[data-task-id="${A_TASK}"]`)).toBeVisible();
    await expect(page.locator('#auth-error')).toBeHidden();
    await expect(page.locator('#setup-screen')).toBeHidden();
    await expect(page.locator('#sync-banner')).toHaveClass('hidden');
    expect(await local(page)).toEqual({ user: A.id, tasks: [A_TASK], sessions: 0 });
    expect(server.violations).toEqual([]);
  });

  test('switching accounts: A\'s data leaves with A, B sees only B\'s, and nothing of A\'s is written under B', async ({ page }) => {
    test.slow();
    const server = await fakeSupabase(page, { rows: bothAccounts(), accounts: [A, B] });
    await page.goto('/');
    await signIn(page, A);
    await completeTask(page, A_TASK);
    await expect.poll(() => server.db.sessions.length).toBe(1);

    await signOut(page);
    expect(await local(page)).toEqual({ user: null, tasks: [], sessions: 0 });

    await signIn(page, B);
    await showHome(page);
    await expect(page.locator(`.task-card[data-task-id="${B_TASK}"]`)).toBeVisible();
    await expect(page.locator(`[data-task-id="${A_TASK}"]`)).toHaveCount(0);
    expect(await local(page)).toEqual({ user: B.id, tasks: [B_TASK], sessions: 0 });

    expect(server.violations).toEqual([]);
    expect(server.db.sessions.map(s => [s.user_id, s.task_id])).toEqual([[A.id, A_TASK]]);
    expect(server.db.tasks.filter(t => t.user_id === B.id).map(t => t.id)).toEqual([B_TASK]);
    // B's own rows keep B's values; A's XP is under A.
    expect(server.db.profiles.find(p => p.user_id === B.id)).toMatchObject({ name: 'Bob', total_xp: 0 });
    expect(server.db.energy.find(e => e.user_id === B.id)).toMatchObject({ current_energy: 90 });
    expect(server.db.profiles.find(p => p.user_id === A.id).total_xp).toBeGreaterThan(0);
  });

  test('a completion made offline survives its account\'s sign-out and another account\'s use, and is sent when that account is back', async ({ page, context }) => {
    test.slow();
    const server = await fakeSupabase(page, { rows: bothAccounts(), accounts: [A, B] });
    await page.goto('/');
    await signIn(page, A);
    await expect(page.locator(`.task-card[data-task-id="${A_TASK}"]`)).toBeVisible();
    // As an installed app: the shell is cached before the connection drops.
    // On a first visit that goes offline at once, the proof sheet's module
    // (proofCapture.js, loaded on demand) cannot load and the sheet is skipped.
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    server.net.offline = true;
    await context.setOffline(true);
    await completeTask(page, A_TASK);
    await expect(page.locator('#sync-banner')).toHaveText('📴 離線中 · 3 筆待同步，連線後自動同步');
    // What A's completion made of A's XP and Energy, before anything is pulled.
    const aOffline = await page.evaluate(() => ({
      xp: JSON.parse(localStorage.getItem('yoyo_user')).totalXP,
      energy: JSON.parse(localStorage.getItem('yoyo_energy')).currentEnergy,
    }));
    expect(aOffline.xp).toBeGreaterThan(0);
    expect(aOffline.energy).toBeLessThan(90);

    await signOut(page);                                            // still offline
    expect(await local(page)).toEqual({ user: null, tasks: [], sessions: 0 });
    expect(await pendingFor(page, A.id)).toBe(3);                    // kept for A, out of sight

    server.net.offline = false;
    await context.setOffline(false);
    server.log.length = 0;
    await signIn(page, B);
    await showHome(page);
    await expect(page.locator(`.task-card[data-task-id="${B_TASK}"]`)).toBeVisible();
    await expect(page.locator(`[data-task-id="${A_TASK}"]`)).toHaveCount(0);
    // B sends none of A's: no session, and B's profile and Energy keep B's
    // values (A's queue also holds A's XP and Energy).
    expect(sessionWrites(server)).toEqual([]);
    expect(server.db.profiles.find(p => p.user_id === B.id)).toMatchObject({ name: 'Bob', total_xp: 0 });
    expect(server.db.energy.find(e => e.user_id === B.id)).toMatchObject({ current_energy: 90 });
    expect(server.violations).toEqual([]);
    expect(await pendingFor(page, A.id)).toBe(3);

    await signOut(page);
    server.log.length = 0;
    await signIn(page, A);
    await expect.poll(() => pendingFor(page, A.id)).toBe(0);
    expect(sessionWrites(server)).toHaveLength(1);                   // once, after all has settled
    expect(server.db.sessions).toHaveLength(1);
    expect(server.db.sessions[0]).toMatchObject({ user_id: A.id, task_id: A_TASK });
    // A's XP and Energy from the offline completion (as they were before the
    // sign-out, not as pulled back), under A.
    expect(server.db.profiles.find(p => p.user_id === A.id)).toMatchObject({ name: 'Alice', total_xp: aOffline.xp });
    expect(server.db.energy.find(e => e.user_id === A.id)).toMatchObject({ current_energy: aOffline.energy });
    expect(server.db.profiles.find(p => p.user_id === B.id)).toMatchObject({ name: 'Bob', total_xp: 0 });
    expect(server.violations).toEqual([]);
  });

  test('an account with no tasks on the server opens setup; what setup writes is that account\'s', async ({ page }) => {
    test.slow();
    const server = await fakeSupabase(page, {
      rows: { profiles: [profileRow(B.id, 'Bob')], energy: [energyRow(B.id, TODAY)] },
      accounts: [B],
    });
    await page.goto('/');
    await signIn(page, B);
    await expect(page.locator('#setup-screen')).toBeVisible();

    await page.locator('#setup-name').fill('Bobby');
    await page.locator('#setup-form button[type="submit"]').click();
    await expect(page.locator('#main-app')).toBeVisible();

    await expect.poll(() => server.db.tasks.length).toBeGreaterThan(0);
    expect(server.db.tasks.every(t => t.user_id === B.id)).toBe(true);
    await expect.poll(() => server.db.profiles[0].name).toBe('Bobby');
    expect(server.violations).toEqual([]);
    expect((await local(page)).user).toBe(B.id);
  });
});
