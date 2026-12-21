// HW-112E: "delete all proof photos" on one device reaches the account's other
// devices. After its next sync, device 2 lets go of its photos the cloud no
// longer has (only the ones surely uploaded, and only once its own profile
// row comes back), clears its downloaded copies and draws the page again. A
// photo still waiting to upload stays, and uploads later.
//
// Two browser contexts (two devices) against one fake server
// (support/fakeSupabase.js) and one Storage stub shared by both (below), with
// the real vendored supabase-js; helpers in support/taskDevices.js.

import { Buffer } from 'node:buffer';
import { test, expect } from '@playwright/test';
import { TODAY } from './support/seed.js';
import { A, X, openDevice, restart, DEVICE_TEST_TIMEOUT, SLOW } from './support/taskDevices.js';

const S1 = 'eeeeeeee-eeee-4eee-8eee-00000011e001'; // photo taken on device 2, uploaded
const S2 = 'eeeeeeee-eeee-4eee-8eee-00000011e002'; // photo taken on device 2, uploaded
const S3 = 'eeeeeeee-eeee-4eee-8eee-00000011e003'; // photo taken on device 1: device 2 shows a downloaded copy
const S4 = 'eeeeeeee-eeee-4eee-8eee-00000011e004'; // photo taken on device 2 later, still waiting to upload

const sessionRow = (id, minutesAgo) => ({
  id, user_id: A.id, task_id: X, task_name: '喝水', date: TODAY,
  completed_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  result: 'instant', impact_type: 'task', final_xp: 5,
});

/** A small real JPEG, made in a page. */
async function makeJpeg(browser) {
  const page = await browser.newPage();
  await page.setContent('<html><body></body></html>');
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 40; canvas.height = 30;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#3366cc'; ctx.fillRect(0, 0, 40, 30);
    return canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
  });
  await page.close();
  return base64;
}

/**
 * The account's `proofs` bucket, shared by every device: list (with limit,
 * offset, sortBy and search, as storage-api answers), upload, download and
 * remove.
 */
function storageStub() {
  const objects = new Map();   // "user/session.jpg" → { body, created_at }
  const failUploads = new Set();
  let clock = Date.UTC(2026, 0, 1);
  const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
  const notFound = route => json(route, 400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
  const entry = (path, object) => ({
    name: path.split('/')[1], id: path, created_at: object.created_at, updated_at: object.created_at,
    last_accessed_at: object.created_at, metadata: { size: object.body.length, mimetype: 'image/jpeg' },
  });

  const put = (path, body) => {
    clock += 1000;
    objects.set(path, { body, created_at: new Date(clock).toISOString() });
  };

  async function route(route) {
    const request = route.request();
    const path = decodeURIComponent(new URL(request.url()).pathname);
    if (path === '/storage/v1/object/list/proofs' && request.method() === 'POST') {
      const { prefix, limit = 100, offset = 0, sortBy = { column: 'name', order: 'asc' }, search = '' } = request.postDataJSON();
      const column = sortBy.column === 'created_at' ? 'created_at' : 'name';
      const sign = sortBy.order === 'desc' ? -1 : 1;
      const rows = [...objects]
        .filter(([key]) => key.startsWith(`${prefix}/`))
        // storage-api: names that start with `search`, ignoring case
        .filter(([key]) => key.slice(prefix.length + 1).toLowerCase().startsWith(String(search).toLowerCase()))
        .map(([key, object]) => entry(key, object))
        .sort((a, b) => sign * String(a[column]).localeCompare(String(b[column])));
      return json(route, 200, rows.slice(offset, offset + limit));
    }
    if (path === '/storage/v1/object/proofs' && request.method() === 'DELETE') {
      const removed = [];
      for (const prefix of request.postDataJSON().prefixes) {
        const object = objects.get(prefix);
        if (object && objects.delete(prefix)) removed.push(entry(prefix, object));
      }
      return json(route, 200, removed);
    }
    const object = /^\/storage\/v1\/object\/proofs\/(.+)$/.exec(path)?.[1];
    if (object && request.method() === 'POST') {
      if (failUploads.has(object)) return json(route, 500, { statusCode: '500', error: 'internal', message: 'e2e: upload failed' });
      if (objects.has(object)) return json(route, 400, { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' });
      put(object, request.postDataBuffer() ?? Buffer.alloc(0));
      return json(route, 200, { Key: `proofs/${object}`, Id: object });
    }
    if (object && request.method() === 'GET') {
      const found = objects.get(object);
      return found ? route.fulfill({ status: 200, contentType: 'image/jpeg', body: found.body }) : notFound(route);
    }
    return notFound(route);
  }

  return { objects, failUploads, put, route };
}

/** Device 2: its photos of S1 and S2, saved on this device before it opens. */
const withPhotos = (cloud, photo, ids) => async page => {
  await page.route('**/storage/v1/**', cloud.route);
  await page.addInitScript(([ids, photo]) => {
    if (localStorage.getItem('e2e_photos_seeded')) return;
    localStorage.setItem('e2e_photos_seeded', '1');
    for (const id of ids) localStorage.setItem(`orbit_proof_${id}`, photo);
  }, [ids, photo]);
};

const localPhotos = page => page.evaluate(ids => ids.filter(id => localStorage.getItem(`orbit_proof_${id}`)), [S1, S2, S3, S4]);
const cloudNames = cloud => [...cloud.objects.keys()].sort();
const rowOf = (page, sessionId) => page.locator('.log-item', {
  has: page.locator(`.session-del-btn[data-session-id="${sessionId}"]`),
});
/** This account's downloaded copies kept on this device (IndexedDB `orbit-proofs`, as HW-112C2a's test reads it). */
const keptCopies = page => page.evaluate(owner => new Promise(resolve => {
  const request = window.indexedDB.open('orbit-proofs');
  request.onsuccess = () => {
    const db = request.result;
    const keys = db.transaction('meta').objectStore('meta').index('owner').getAllKeys(owner);
    keys.onsuccess = () => { db.close(); resolve(keys.result.length); };
    keys.onerror = () => { db.close(); resolve(-1); };
  };
  request.onerror = () => resolve(-1);
}), A.id);
const proofReads = server => server.log.filter(line => line.startsWith('GET /rest/v1/profiles') && line.includes('select=user_id&'));

/**
 * Device 1 holds the account's sessions on the server and its own photo of S3
 * in the cloud; device 2 opens with its photos of S1 and S2, uploads them on
 * its first sync, and shows S3's photo from the cloud.
 */
async function twoDevicesWithPhotos(browser, baseURL, cloud) {
  const photo = await makeJpeg(browser);
  const one = await openDevice(browser, baseURL, null, { beforeStart: page => page.route('**/storage/v1/**', cloud.route) });
  one.server.db.sessions.push(sessionRow(S1, 40), sessionRow(S2, 30), sessionRow(S3, 20), sessionRow(S4, 10));
  cloud.put(`${A.id}/${S3}.jpg`, Buffer.from(photo, 'base64'));

  const two = await openDevice(browser, baseURL, one.server, {
    beforeStart: withPhotos(cloud, `data:image/jpeg;base64,${photo}`, [S1, S2]),
  });
  await expect.poll(() => cloudNames(cloud), SLOW).toEqual([S1, S2, S3].map(id => `${A.id}/${id}.jpg`));
  // Its first run after the update compared the folder once and recorded it.
  await expect.poll(() => two.page.evaluate(id => localStorage.getItem(`orbit_proofprune_oldest:${id}`), A.id), SLOW)
    .not.toBeNull();
  expect(await localPhotos(two.page)).toEqual([S1, S2]);
  // A row in view downloads its cloud photo (HW-112C2a) and keeps a copy.
  await rowOf(two.page, S3).scrollIntoViewIfNeeded();
  await expect(rowOf(two.page, S3).locator('.session-proof-thumb')).toHaveAttribute('src', /^blob:/, SLOW);
  await expect.poll(() => keptCopies(two.page), SLOW).toBe(1);
  return { one, two, photo };
}

test.describe('HW-112E "delete all proof photos" reaches the account\'s other devices', () => {
  test.describe.configure({ timeout: DEVICE_TEST_TIMEOUT });   // TEST-203

  test('device 2 lets go of its uploaded photos and its copies; the photo waiting to upload stays and uploads later', async ({ browser, baseURL }) => {
    test.slow();
    const cloud = storageStub();
    const { one, two, photo } = await twoDevicesWithPhotos(browser, baseURL, cloud);

    // Device 2 takes one more photo; it cannot upload yet.
    cloud.failUploads.add(`${A.id}/${S4}.jpg`);
    await two.page.evaluate(([id, owner, photo]) => {
      localStorage.setItem(`orbit_proof_${id}`, photo);
      localStorage.setItem(`orbit_proofsync_upload:${encodeURIComponent(owner)}`, JSON.stringify([id]));
    }, [S4, A.id, `data:image/jpeg;base64,${photo}`]);

    // Device 1: settings → delete all.
    await one.page.evaluate(() => { window.location.hash = '#settings'; });
    one.page.on('dialog', dialog => dialog.accept()); // asked twice
    await one.page.locator('#proof-delete-all-btn').click();
    await expect(one.page.locator('#toast, .toast').first()).toContainText('已刪除所有佐證照片（雲端 3 張）', SLOW);
    expect(cloudNames(cloud)).toEqual([]);

    // Device 2's next sync (a reconnect: no reload), with S3's photo on screen.
    await expect(rowOf(two.page, S3).locator('.session-proof-thumb')).toHaveAttribute('src', /^blob:/);
    two.server.log.length = 0;
    two.server.net.offline = true;
    await two.context.setOffline(true);
    await expect(two.page.locator('#sync-banner')).toHaveClass('sync-offline');
    two.server.net.offline = false;
    await two.context.setOffline(false);
    await expect(two.page.locator('#sync-banner')).toHaveText('✓ 已更新', SLOW);
    await expect.poll(() => localPhotos(two.page), SLOW).toEqual([S4]);
    // The page was drawn again: S3's photo is gone from it, and from this device.
    await expect(rowOf(two.page, S3).locator('.session-proof-thumb')).toHaveCount(0, SLOW);
    await expect.poll(() => keptCopies(two.page), SLOW).toBe(0);
    // Before removing anything it read its own profile row, by its key.
    expect(proofReads(two.server)).toEqual([`GET /rest/v1/profiles?select=user_id&user_id=eq.${A.id}`]);
    expect(cloudNames(cloud)).toEqual([]);

    // Once it can, the waiting photo goes up, and stays here.
    cloud.failUploads.clear();
    await restart(two);
    await expect.poll(() => cloudNames(cloud), SLOW).toEqual([`${A.id}/${S4}.jpg`]);
    expect(await localPhotos(two.page)).toEqual([S4]);
    expect(one.server.violations).toEqual([]);
    expect(two.server.violations).toEqual([]);
    await one.context.close();
    await two.context.close();
  });

  test('device 2 removes nothing while its own profile row does not come back, and does once it does', async ({ browser, baseURL }) => {
    test.slow();
    const cloud = storageStub();
    const { one, two } = await twoDevicesWithPhotos(browser, baseURL, cloud);
    const recorded = await two.page.evaluate(id => localStorage.getItem(`orbit_proofprune_oldest:${id}`), A.id);
    expect(recorded).not.toBeNull();

    // The proof query reads no row (as under a token gone anonymous: RLS shows
    // it nothing), answered as the fake answers "no row" (support/fakeSupabase.js).
    let hideProfile = true;
    let hidden = 0;
    await two.page.route(url => url.pathname === '/rest/v1/profiles' && url.searchParams.get('select') === 'user_id', route => {
      if (!hideProfile) return route.fallback();
      hidden += 1;
      const single = (route.request().headers().accept || '').includes('vnd.pgrst.object');
      return single
        ? route.fulfill({ status: 406, contentType: 'application/json', body: '{"code":"PGRST116","message":"e2e: not one row"}' })
        : route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
    });
    for (const id of [S1, S2, S3]) cloud.objects.delete(`${A.id}/${id}.jpg`); // deleted on device 1

    await restart(two);
    await expect.poll(() => hidden, SLOW).toBe(1);
    expect(await localPhotos(two.page)).toEqual([S1, S2]);
    // Nothing recorded: the next sync looks again.
    expect(await two.page.evaluate(id => localStorage.getItem(`orbit_proofprune_oldest:${id}`), A.id)).toBe(recorded);

    // The next sync where it reads as itself removes them.
    hideProfile = false;
    await restart(two);
    await expect.poll(() => localPhotos(two.page), SLOW).toEqual([]);
    expect(proofReads(two.server)).toEqual([`GET /rest/v1/profiles?select=user_id&user_id=eq.${A.id}`]);
    await one.context.close();
    await two.context.close();
  });
});
