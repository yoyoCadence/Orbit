/**
 * bug225-stale-user-tab.test.js — BUG-225
 *
 * Another tab switched the stored account while this one still shows the
 * previous one, and has not heard of it yet (a frozen tab, the moment before
 * the storage event, or a sign-in link opened in a new tab while this one was
 * still loading the new account). Changing a setting or the name here must not
 * put this account's user over the stored one: the cache would then read as
 * this account's while holding the other's Sessions, and this account's next
 * pull would send the other's unsent ones as its own.
 */

import { test, expect } from '@playwright/test';
import { GUEST_USER, INSTANT_TASK, mockSupabase, seedStorage } from './support/seed.js';

const OTHER = { ...GUEST_USER, id: 'e2e-other-account', name: '另一個帳號' };

async function openApp(page, hash) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockSupabase(page);
  await seedStorage(page, [INSTANT_TASK]);
  await page.goto('/');
  await page.waitForSelector('#main-app:not(.hidden)', { timeout: 8000 });
  await page.evaluate(h => { window.location.hash = h; }, hash);
}

// Written by this page itself, so no storage event reaches it.
const switchAccount = user => localStorage.setItem('yoyo_user', JSON.stringify(user));
const storedUser = page => page.evaluate(() => JSON.parse(localStorage.getItem('yoyo_user')));

test('a settings change is not saved over the other account', async ({ page }) => {
  await openApp(page, '#settings');
  const select = page.locator('#new-day-hour-select');
  await expect(select).toBeVisible({ timeout: 5000 });
  await page.evaluate(switchAccount, OTHER);

  await select.selectOption('3');
  await expect(page.locator('.toast').filter({ hasText: '另一個分頁已切換帳號' })).toBeVisible({ timeout: 3000 });
  expect(await storedUser(page)).toEqual(OTHER);
});

test('a new name is not saved over the other account, and the window says so', async ({ page }) => {
  await openApp(page, '#profile');
  await page.locator('#profile-name-display').click();
  await expect(page.locator('#name-input')).toBeVisible({ timeout: 5000 });
  await page.evaluate(switchAccount, OTHER);

  await page.locator('#name-input').fill('新名字');
  await page.locator('#name-save-btn').click();
  await expect(page.locator('#name-save-status')).toContainText('沒有儲存');
  await expect(page.locator('#name-save-btn')).toBeEnabled();
  expect(await storedUser(page)).toEqual(OTHER);
  await expect(page.locator('#header')).not.toContainText('新名字');
});
