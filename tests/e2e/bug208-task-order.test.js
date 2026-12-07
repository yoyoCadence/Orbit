// BUG-208: the order of the tasks, set by dragging them on Home, is kept only
// on this device (`tasks` has no column for it). A pull replaced the device's
// list with the server's rows, in the order they were created, so the order
// the user chose was lost on every start, reconnection or manual sync.
//
// The order stays on the device: a pull keeps it for the tasks this device
// already lists, and puts new ones after them. Helpers: support/taskDevices.js.

import { test, expect } from '@playwright/test';
import { X, Y, Z, openDevice, restart, addTask, serverTasks, SLOW, DEVICE_TEST_TIMEOUT } from './support/taskDevices.js';

const toHome = page => page.evaluate(() => { window.location.hash = '#home'; });
const maintCards = page => page.locator('.task-grid[data-section="maint"] .task-card');
const shownOrder = page => maintCards(page).evaluateAll(cards => cards.map(card => card.dataset.taskId));
const cachedOrder = page => page.evaluate(() => JSON.parse(localStorage.getItem('yoyo_tasks')).map(t => t.id));

/** Drags a task's card onto another's, in the section's edit mode. */
async function dragOnto(page, fromId, toId) {
  await toHome(page);
  await page.locator('.task-edit-btn[data-section="maint"]').click();
  const handle = page.locator(`.task-card[data-task-id="${fromId}"] .task-drag-handle`);
  await expect(handle).toBeVisible();
  const from = await handle.boundingBox();
  const to = await page.locator(`.task-card[data-task-id="${toId}"]`).boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 8 });
  await page.mouse.up();
}

test.describe('BUG-208 the order of the tasks after a pull', () => {
  test.describe.configure({ timeout: DEVICE_TEST_TIMEOUT });   // TEST-203

  test('(a) dragged on this device: the next pull keeps it', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    await toHome(one.page);
    await expect.poll(() => shownOrder(one.page), SLOW).toEqual([X, Y, Z]);

    await dragOnto(one.page, Z, X);
    await expect.poll(() => shownOrder(one.page)).toEqual([Z, X, Y]);
    expect(await cachedOrder(one.page)).toEqual([Z, X, Y]);

    await restart(one);
    await toHome(one.page);
    await expect.poll(() => cachedOrder(one.page)).toEqual([Z, X, Y]);
    await expect.poll(() => shownOrder(one.page), SLOW).toEqual([Z, X, Y]);       // and Home shows it
    expect(one.server.violations).toEqual([]);
    await one.context.close();
  });

  test('(b) a task added on another device comes after the ones this device has ordered', async ({ browser, baseURL }) => {
    test.slow();
    const one = await openDevice(browser, baseURL);
    const two = await openDevice(browser, baseURL, one.server);
    await dragOnto(one.page, Z, X);
    await expect.poll(() => shownOrder(one.page)).toEqual([Z, X, Y]);

    await addTask(two.page, '散步');
    await expect.poll(() => Object.values(serverTasks(one.server))).toContain('散步');
    const W = one.server.db.tasks.find(t => t.name === '散步').id;

    await restart(one);
    await toHome(one.page);
    await expect.poll(() => cachedOrder(one.page)).toEqual([Z, X, Y, W]);
    expect(one.server.violations).toEqual([]);
    expect(two.server.violations).toEqual([]);
    await one.context.close();
    await two.context.close();
  });
});
