// BUG-128: the day a task was changed into S class, kept across devices
// (tasks.s_since, migration 020), and a client that ships before 020 is
// applied in production.
//
// The real vendored supabase-js against support/fakeSupabase.js, whose
// columns come from pwa/db/*.sql (so 020 is there) unless a test says the
// server does not have one yet.

import { test, expect } from '@playwright/test';
import { TODAY } from './support/seed.js';
import { fakeSupabase, profileRow, taskRow, energyRow } from './support/fakeSupabase.js';

const A = { id: '00000000-0000-4000-8000-0000012800a1', email: 'a128@example.test', password: 'pass-a-128' };
const T = n => `00000000-0000-4000-8000-00000128000${n}`;
const growth = (id, name, extra = {}) => taskRow(A.id, id, name, {
  category: 'focus', task_nature: 'growth', value: 'A', difficulty: 0.7, resistance: 1.2,
  daily_xp_cap: 200, min_effective_minutes: 15, ...extra,
});

/** One task made S today on another device, three A tasks. */
const rows = ({ cloudDay = true } = {}) => ({
  profiles: [profileRow(A.id, 'Alice')],
  tasks: [
    growth(T(0), '深度工作', { value: 'S', reason: 'r', success_criteria: 'c', ...(cloudDay ? { s_since: TODAY } : {}) }),
    growth(T(1), '閱讀'),
    growth(T(2), '寫作'),
  ],
  energy: [energyRow(A.id, TODAY)],
});

async function signIn(page) {
  await page.goto('/');
  await page.locator('#auth-email').fill(A.email);
  await page.locator('#auth-password').fill(A.password);
  await page.locator('#auth-submit').click();
  await expect(page.locator('#main-app')).toBeVisible();
}

/** Settings → edit a task → S (reason and success criteria) → save. Returns any alert. */
async function makeS(page, taskId) {
  await page.evaluate(() => { window.location.hash = '#settings'; });
  await page.locator(`#tasks-list [data-edit="${taskId}"]`).click();
  // The modal moves the focus to the name 80 ms after it opens: typing before
  // that would land in the name.
  await expect(page.locator('#tm-name')).toBeFocused();
  await page.locator('#tm-value').selectOption('S');
  await expect(page.locator('#tm-s-fields')).toBeVisible();
  await page.locator('#tm-reason').fill('長期會帶來明顯的改變');
  await page.locator('#tm-success-criteria').fill('每週一份輸出');
  await expect(page.locator('#tm-reason')).toHaveValue('長期會帶來明顯的改變');
  await expect(page.locator('#tm-success-criteria')).toHaveValue('每週一份輸出');
  const alerts = [];
  const onDialog = dialog => { alerts.push(dialog.message()); dialog.accept(); };
  page.on('dialog', onDialog);
  await page.locator('#tm-save').click();
  await page.waitForTimeout(300);
  page.off('dialog', onDialog);
  return alerts;
}

const taskOnServer = (server, id) => server.db.tasks.find(t => t.id === id);
const taskWrites = server => server.log.filter(line => line.startsWith('POST /rest/v1/tasks'));

test.describe('BUG-128 tasks.s_since', () => {
  test('a task made S on another device today counts toward this device\'s daily S limit; a task made S here sends its day', async ({ page }) => {
    test.slow();
    const server = await fakeSupabase(page, { rows: rows(), accounts: [A] });
    await signIn(page);
    // The other device's day came with the pull.
    expect(await page.evaluate(id => JSON.parse(localStorage.getItem('yoyo_tasks')).find(t => t.id === id).sSince, T(0))).toBe(TODAY);

    expect(await makeS(page, T(1))).toEqual([]);                  // 1 from the other device + this one = 2
    await expect.poll(() => taskOnServer(server, T(1))?.value).toBe('S');
    expect(taskOnServer(server, T(1)).s_since).toBe(TODAY);
    // Only the task that changed was sent (BUG-206): the others' rows were
    // never written (a written row would carry s_since).
    expect(taskWrites(server)).toHaveLength(1);
    expect('s_since' in taskOnServer(server, T(2))).toBe(false);

    expect(await makeS(page, T(2))).toEqual(['今日已新增 2 個 S 級任務（每日上限）。']);
    // Refused: not made S, and nothing sent for it.
    expect(taskOnServer(server, T(2))).toMatchObject({ value: 'A' });
    expect(taskWrites(server)).toHaveLength(1);
    expect(server.violations).toEqual([]);
  });

  test('before 020 is applied (no s_since on the server): making a task S still saves, once retried without the day', async ({ page }) => {
    test.slow();
    const server = await fakeSupabase(page, {
      rows: rows({ cloudDay: false }), accounts: [A], missingColumns: { tasks: ['s_since'] },
    });
    await signIn(page);
    server.log.length = 0;

    expect(await makeS(page, T(1))).toEqual([]);
    await expect.poll(() => taskOnServer(server, T(1))?.value).toBe('S');
    expect(taskOnServer(server, T(1))).not.toHaveProperty('s_since');
    expect(taskWrites(server)).toHaveLength(2);                    // refused with the day, sent without it
    await expect(page.locator('#sync-banner')).not.toHaveClass(/sync-error/);
    expect(await page.evaluate(async id => (await import('/js/storage.js')).getPendingSyncSummary(id).tasks, A.id)).toBe(false);
    // The day is kept on this device, as before 020.
    expect(await page.evaluate(id => JSON.parse(localStorage.getItem('yoyo_tasks')).find(t => t.id === id).sSince, T(1))).toBe(TODAY);

    // Later writes in this session leave it out from the start.
    server.log.length = 0;
    expect(await makeS(page, T(2))).toEqual([]);
    await expect.poll(() => taskOnServer(server, T(2))?.value).toBe('S');
    expect(taskWrites(server)).toHaveLength(1);
  });
});
