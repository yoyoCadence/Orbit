// TEST-201: an account's offline → reconnect sync in a real browser.
//
// The unit tests mock network.js and the client; nothing ran the real
// vendored supabase-js through the browser's own offline/online events. Here a
// small stateful fake of PostgREST (profiles, tasks, sessions, energy) answers
// the real client: the account boots online, the connection drops, a task is
// completed (queued, "N 筆待同步"; the app still tries to send it, and the
// server receives nothing), and the reconnect sends it.
//
// The fake (support/fakeSupabase.js) takes its columns from pwa/db/*.sql and
// applies RLS as this repo's policies do; see there for what it checks.

import { test, expect } from '@playwright/test';
import { GUEST_USER, TODAY } from './support/seed.js';
import {
  SESSION_KEY, fakeSupabase as fakeServer, profileRow, taskRow, energyRow,
} from './support/fakeSupabase.js';

const USER_ID = '00000000-0000-4000-8000-0000000e2e01';
const TASK_ID = '00000000-0000-4000-8000-00000000a001';

const USER = { ...GUEST_USER, id: USER_ID, name: 'Sync Tester', newDayHour: 0 };
const TASK = {
  id: TASK_ID, name: '喝水', category: 'instant', impactType: 'task', taskNature: 'maintenance',
  value: 'B', difficulty: 0.4, resistance: 1, emoji: '💧', dailyXpCap: 100, cooldownMinutes: 0,
  minEffectiveMinutes: 0, isDefault: false, createdAt: TODAY,
};
const ENERGY = { currentEnergy: 90, maxEnergy: 100, lastResetDate: TODAY };

/** The account's rows on the server, and the token its stored session carries. */
const fakeSupabase = page => fakeServer(page, {
  rows: {
    profiles: [profileRow(USER_ID, USER.name)],
    tasks: [taskRow(USER_ID, TASK_ID, TASK.name, { created_at: `${TODAY}T00:00:00Z` })],
    energy: [energyRow(USER_ID, TODAY)],
  },
  tokens: { 'access-token': USER_ID },
});

async function seedAccount(page) {
  await page.addInitScript(({ key, user, task, energy }) => {
    if (localStorage.getItem('yoyo_user')) return;
    localStorage.setItem('yoyo_user', JSON.stringify(user));
    localStorage.setItem('yoyo_tasks', JSON.stringify([task]));
    localStorage.setItem('yoyo_sessions', '[]');
    localStorage.setItem('yoyo_energy', JSON.stringify(energy));
    localStorage.setItem('yoyo_tourDone', '1');
    localStorage.setItem(key, JSON.stringify({
      access_token: 'access-token', refresh_token: 'refresh-token', token_type: 'bearer',
      expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: user.id, aud: 'authenticated', role: 'authenticated', email: 'test201@example.test' },
    }));
  }, { key: SESSION_KEY, user: USER, task: TASK, energy: ENERGY });
}

const syncBanner = page => page.locator('#sync-banner');
/** The app's own count of writes waiting to sync (the banner's "N 筆待同步"). */
const localPending = page => page.evaluate(
  async ownerId => (await import('/js/storage.js')).getPendingSyncSummary(ownerId).total,
  USER_ID,
);

async function bootOnline(page, server) {
  await seedAccount(page);
  await page.goto('/');
  await expect(page.locator('#main-app')).toBeVisible();
  // The cached-user boot's remote load (all four tables) has run, quietly.
  await expect.poll(() => server.log.filter(line => line.startsWith('GET /rest/v1/energy')).length).toBeGreaterThan(0);
  await expect(syncBanner(page)).toHaveClass('hidden');
}

async function goOffline(page, context, server) {
  server.net.offline = true;
  await context.setOffline(true);
  await expect(syncBanner(page)).toHaveClass('sync-offline');
}

async function goOnline(context, server) {
  server.net.offline = false;
  await context.setOffline(false);
}

/** Completes the task from Home (adds it to the plan, taps the plan card). */
async function completeTask(page) {
  await page.locator(`.task-card[data-task-id="${TASK_ID}"]`).click();
  await page.locator(`#plan-list .plan-card[data-task-id="${TASK_ID}"]`).click();
  await expect(page.locator(`#plan-list .plan-card[data-task-id="${TASK_ID}"] .plan-count-badge`)).toHaveText('1');
}

const localState = page => page.evaluate(() => ({
  sessions: JSON.parse(localStorage.getItem('yoyo_sessions') || '[]'),
  user: JSON.parse(localStorage.getItem('yoyo_user')),
  energy: JSON.parse(localStorage.getItem('yoyo_energy')),
}));

const sessionWrites = server => server.log.filter(line => line.startsWith('POST /rest/v1/sessions'));

/** '✓ 已更新', then gone after its 2 s (and whatever is left of the sync). */
async function expectSynced(page) {
  await expect(syncBanner(page)).toHaveText('✓ 已更新', { timeout: 10_000 });
  await expect(syncBanner(page)).toHaveClass('hidden', { timeout: 10_000 });
}

test.describe('TEST-201 an account offline, then back online', () => {
  test('a task completed offline is queued (the server receives nothing), and the reconnect sends it once', async ({ page, context }) => {
    const server = await fakeSupabase(page);
    await bootOnline(page, server);

    await goOffline(page, context, server);
    await expect(syncBanner(page)).toHaveText('📴 離線中 · 變更先存本機，連線後自動同步');
    server.log.length = 0;
    await completeTask(page);

    // The session, the profile (XP) and Energy wait here.
    await expect(syncBanner(page)).toHaveText('📴 離線中 · 3 筆待同步，連線後自動同步');
    expect(await localPending(page)).toBe(3);
    // The app tried to send them (storage writes do not look at the
    // connection); none got through.
    await expect.poll(() => server.attempts.some(line => line.startsWith('POST /rest/v1/sessions'))).toBe(true);
    expect(server.log).toEqual([]);
    expect(server.db.sessions).toEqual([]);

    // The session's upload is slow: "synced" only once it has landed.
    server.net.sessionWriteDelayMs = 1500;
    await goOnline(context, server);
    await expectSynced(page);
    expect(sessionWrites(server)).toHaveLength(1);                     // sent once, not twice
    expect(server.db.sessions).toHaveLength(1);
    expect(await localPending(page)).toBe(0);

    const local = await localState(page);
    expect(local.sessions).toHaveLength(1);
    expect(server.db.sessions[0]).toMatchObject({
      id: local.sessions[0].id, user_id: USER_ID, task_id: TASK_ID, result: 'instant',
      final_xp: local.sessions[0].finalXP,
    });
    expect(server.db.profiles[0].total_xp).toBe(local.user.totalXP);
    expect(local.user.totalXP).toBeGreaterThan(0);
    expect(server.db.energy[0].current_energy).toBe(local.energy.currentEnergy);
  });

  test('reopened offline (service worker): the queue is still there; a failed reconnect keeps it; the next one sends it once', async ({ page, context }) => {
    test.slow();
    const server = await fakeSupabase(page);
    await bootOnline(page, server);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    await goOffline(page, context, server);
    await completeTask(page);
    await expect(syncBanner(page)).toHaveText('📴 離線中 · 3 筆待同步，連線後自動同步');

    await page.reload();                                             // served by the service worker
    await expect(page.locator('#main-app')).toBeVisible();
    await expect(syncBanner(page)).toHaveText('📴 離線中 · 3 筆待同步，連線後自動同步');
    expect((await localState(page)).sessions).toHaveLength(1);

    server.net.fail = true;                                          // the server is down
    await goOnline(context, server);
    await expect(syncBanner(page)).toHaveText('⚠️ 同步暫停，將於下次連線重試 · 3 筆待同步', { timeout: 10_000 });
    expect(server.db.sessions).toEqual([]);

    server.net.fail = false;
    await goOffline(page, context, server);
    server.log.length = 0;
    await goOnline(context, server);
    await expectSynced(page);
    expect(sessionWrites(server)).toHaveLength(1);
    expect(server.db.sessions).toHaveLength(1);
    expect(await localPending(page)).toBe(0);
    expect(server.db.sessions[0]).toMatchObject({ user_id: USER_ID, task_id: TASK_ID });
  });

  test('a reconnect whose load succeeds but whose session upload fails says what is left ("1 筆待同步")', async ({ page, context }) => {
    test.slow();
    const server = await fakeSupabase(page);
    await bootOnline(page, server);
    await goOffline(page, context, server);
    await completeTask(page);
    await expect(syncBanner(page)).toHaveText('📴 離線中 · 3 筆待同步，連線後自動同步');

    server.net.failSessionWrites = true;
    await goOnline(context, server);
    // The profile and Energy went; the session did not.
    await expect(syncBanner(page)).toHaveText('⚠️ 同步暫停，將於下次連線重試 · 1 筆待同步', { timeout: 10_000 });
    expect(server.db.profiles[0].total_xp).toBeGreaterThan(0);
    expect(server.db.sessions).toEqual([]);
    expect(await localPending(page)).toBe(1);

    server.net.failSessionWrites = false;
    await goOffline(page, context, server);
    server.log.length = 0;
    await goOnline(context, server);
    await expectSynced(page);
    expect(sessionWrites(server)).toHaveLength(1);
    expect(server.db.sessions).toHaveLength(1);
    expect(await localPending(page)).toBe(0);
  });
});
