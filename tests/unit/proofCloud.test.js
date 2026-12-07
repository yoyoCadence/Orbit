// @vitest-environment jsdom
/**
 * HW-112C2a: cloud proof photos on a device without the local copy.
 * Who may fetch, the download path, "not found" that expires, other errors not
 * remembered, at most 3 at a time, one request per photo, the account check
 * after the download, the IndexedDB cache (survives a restart, capped per
 * account, cleared on sign-out), rows fetched only when in view, and the
 * achievement photo.
 */

/* global Blob, indexedDB, IDBDatabase, IDBObjectStore -- jsdom and fake-indexeddb provide them */

import 'fake-indexeddb/auto';
import { forceCloseDatabase } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const sid = n => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;

const auth = vi.hoisted(() => ({ userId: null, stored: true }));
const local = vi.hoisted(() => ({ user: null }));
const mockDownload = vi.hoisted(() => vi.fn());
const mockFrom = vi.hoisted(() => vi.fn());

vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: {
    auth: { getSession: vi.fn(async () => ({ data: { session: auth.userId ? { user: { id: auth.userId } } : null } })) },
    storage: { from: mockFrom },
  },
}));
vi.mock('../../pwa/js/storage.js', () => ({ storage: { getUser: () => local.user } }));
vi.mock('../../pwa/js/sessionPresence.js', () => ({ hasStoredSession: () => auth.stored }));
vi.mock('../../pwa/js/platform/proofSync.js', () => ({
  PROOF_BUCKET: 'proofs',
  proofObjectPath: (ownerId, sessionId) => `${ownerId}/${sessionId}.jpg`,
}));

const jpeg = (size = 8) => new Blob([new Uint8Array(size).fill(0xff)], { type: 'image/jpeg' });
const notFound = () => ({ data: null, error: { status: 400, statusCode: '404', message: 'Object not found' } });

let cloud;
let urls = 0;

function signIn(id = OWNER) {
  auth.userId = id;
  auth.stored = true;
  local.user = { id };
}

async function freshModule() {
  vi.resetModules();
  cloud = await import('../../pwa/js/platform/proofCloud.js');
  return cloud;
}

function deleteDatabase() {
  return new Promise(resolve => {
    const request = indexedDB.deleteDatabase('orbit-proofs');
    request.onsuccess = request.onerror = request.onblocked = () => resolve();
  });
}

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  auth.userId = null;
  auth.stored = true;
  local.user = null;
  urls = 0;
  URL.createObjectURL = vi.fn(() => `blob:orbit/${++urls}`);
  URL.revokeObjectURL = vi.fn();
  mockDownload.mockResolvedValue({ data: jpeg(), error: null });
  mockFrom.mockImplementation(() => ({ download: mockDownload }));
  await deleteDatabase();
  await freshModule();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('who asks for a cloud photo', () => {
  it('a signed-in account\'s own row without a photo on this device', () => {
    signIn();
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(true);
  });

  it('not a guest, not another account, not a photo already here, not an invalid id', () => {
    signIn();
    auth.stored = false;
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(false);
    signIn(OTHER);
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(false);
    signIn();
    localStorage.setItem(`orbit_proof_${sid(1)}`, 'data:image/jpeg;base64,/9j/');
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(false);
    expect(cloud.wantsCloudProof(OWNER, 'not-a-uuid')).toBe(false);
  });
});

describe('download', () => {
  it('downloads {owner}/{session}.jpg from the proofs bucket and shows it as a blob: URL', async () => {
    signIn();
    const url = await cloud.loadCloudProof(OWNER, sid(1));
    expect(mockFrom).toHaveBeenCalledWith('proofs');
    expect(mockDownload).toHaveBeenCalledWith(`${OWNER}/${sid(1)}.jpg`);
    expect(url).toBe('blob:orbit/1');
    expect(cloud.cloudProofUrl(OWNER, sid(1))).toBe(url);
    // Loaded once: shown again without another request.
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe(url);
    expect(mockDownload).toHaveBeenCalledTimes(1);
    expect(localStorage.length).toBe(0); // never in localStorage
  });

  it('remembers "not found" for 10 minutes only', async () => {
    signIn();
    vi.useFakeTimers({ toFake: ['Date'] });
    mockDownload.mockResolvedValueOnce(notFound());
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull();
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(false);
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull();
    expect(mockDownload).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + cloud.MISS_TTL_MS + 1);
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe('blob:orbit/1');
    expect(mockDownload).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['a 404 status', { status: 404, statusCode: '404', message: 'Not Found' }],
    ['the not_found error', { status: 400, statusCode: '400', error: 'not_found', message: 'x' }],
  ])('counts %s as not found', async (_label, error) => {
    signIn();
    mockDownload.mockResolvedValueOnce({ data: null, error });
    await cloud.loadCloudProof(OWNER, sid(1));
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(false);
  });

  it('forgets "not found" after a sync and when the app comes back to the foreground', async () => {
    signIn();
    mockDownload.mockResolvedValue(notFound());
    await cloud.loadCloudProof(OWNER, sid(1));
    cloud.forgetCloudProofMisses();
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(true);

    await cloud.loadCloudProof(OWNER, sid(1));
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(false);
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(true);
  });

  it.each([
    ['offline', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['an expired token (400 InvalidJWT)', () => Promise.resolve({
      data: null, error: { status: 400, statusCode: '400', code: 'InvalidJWT', message: '"exp" claim timestamp check failed' },
    })],
    ['a server error', () => Promise.resolve({ data: null, error: { status: 500, statusCode: '500', message: 'boom' } })],
  ])('does not remember %s: tries again next time', async (_label, failure) => {
    signIn();
    mockDownload.mockImplementationOnce(failure);
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull();
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(true);
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe('blob:orbit/1');
  });

  it('sends at most 3 requests at a time, and one per photo', async () => {
    signIn();
    let running = 0;
    let most = 0;
    const releases = [];
    mockDownload.mockImplementation(() => {
      running += 1;
      most = Math.max(most, running);
      return new Promise(resolve => releases.push(() => { running -= 1; resolve({ data: jpeg(), error: null }); }));
    });
    const loads = [1, 2, 3, 4, 5, 1, 2].map(n => cloud.loadCloudProof(OWNER, sid(n)));
    await vi.waitFor(() => expect(releases.length).toBe(3));
    while (releases.length) {
      releases.shift()();
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    await vi.waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(5));
    while (releases.length) releases.shift()();
    const results = await Promise.all(loads);
    expect(most).toBe(3);
    expect(mockDownload).toHaveBeenCalledTimes(5);
    expect(results[5]).toBe(results[0]);
    expect(results[6]).toBe(results[1]);
  });

  it('shows and keeps nothing when the account changed during the download', async () => {
    signIn();
    mockDownload.mockImplementationOnce(async () => {
      signIn(OTHER);
      return { data: jpeg(), error: null };
    });
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull();
    expect(cloud.cloudProofUrl(OWNER, sid(1))).toBeNull();
    signIn();
    await freshModule();
    mockDownload.mockClear();
    mockDownload.mockResolvedValueOnce(notFound());
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull(); // not cached either
    expect(mockDownload).toHaveBeenCalledTimes(1);
  });

  it('shows nothing that is not a JPEG (a proxy\'s error page), and tries again later', async () => {
    signIn();
    mockDownload.mockResolvedValueOnce({ data: new Blob(['{"ok":true}'], { type: 'application/json' }), error: null });
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull();
    expect(cloud.cloudProofUrl(OWNER, sid(1))).toBeNull();
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(true);
  });

  it('gives up on a request that never answers, so the next photos still load', async () => {
    signIn();
    const timers = [];
    const realSetTimeout = globalThis.setTimeout;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn, delay, ...args) => {
      if (delay === cloud.DOWNLOAD_TIMEOUT_MS) { timers.push(fn); return 0; }
      return realSetTimeout(fn, delay, ...args);
    });
    try {
      mockDownload.mockImplementation(path => (path.includes(sid(4))
        ? Promise.resolve({ data: jpeg(), error: null })
        : new Promise(() => {}))); // hangs
      const loads = [1, 2, 3, 4].map(n => cloud.loadCloudProof(OWNER, sid(n)));
      await vi.waitFor(() => expect(timers).toHaveLength(3));
      expect(mockDownload).toHaveBeenCalledTimes(3);
      timers.forEach(fire => fire());
      expect(await loads[3]).toMatch(/^blob:/);
      expect(await loads[0]).toBeNull();
      expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(true); // tried again later
    } finally {
      spy.mockRestore();
    }
  });

  it('lets go of the oldest photos past the memory limit, never one on the page', async () => {
    signIn();
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = await cloud.loadCloudProof(OWNER, sid(1));
    const second = await cloud.loadCloudProof(OWNER, sid(2));
    const shown = document.createElement('img');
    shown.setAttribute('src', first);
    document.body.appendChild(shown);
    vi.setSystemTime(Date.now() + 60 * 1000); // no longer just loaded
    for (let n = 3; n <= cloud.MEMORY_MAX_PHOTOS + 1; n += 1) await cloud.loadCloudProof(OWNER, sid(n));
    expect(cloud.cloudProofUrl(OWNER, sid(1))).toBe(first); // on the page
    expect(cloud.cloudProofUrl(OWNER, sid(2))).toBeNull(); // let go…
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(second);
    mockDownload.mockClear();
    expect(await cloud.loadCloudProof(OWNER, sid(2))).toMatch(/^blob:/); // …back from the cache
    expect(mockDownload).not.toHaveBeenCalled();
    shown.remove();
  });

  it('keeps a new photo past the memory limit when all the others are on the page', async () => {
    signIn();
    const shown = [];
    for (let n = 1; n <= cloud.MEMORY_MAX_PHOTOS; n += 1) {
      const img = document.createElement('img');
      img.setAttribute('src', await cloud.loadCloudProof(OWNER, sid(n)));
      document.body.appendChild(img);
      shown.push(img);
    }
    const added = await cloud.loadCloudProof(OWNER, sid(cloud.MEMORY_MAX_PHOTOS + 1));
    expect(added).toMatch(/^blob:/);
    expect(cloud.cloudProofUrl(OWNER, sid(cloud.MEMORY_MAX_PHOTOS + 1))).toBe(added);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    shown.forEach(img => img.remove());
  });

  it('never lets go of photos still on their way to the page (several loading at once)', async () => {
    signIn();
    vi.useFakeTimers({ toFake: ['Date'] });
    const shown = [];
    for (let n = 1; n <= cloud.MEMORY_MAX_PHOTOS; n += 1) {
      const img = document.createElement('img');
      img.setAttribute('src', await cloud.loadCloudProof(OWNER, sid(n)));
      document.body.appendChild(img);
      shown.push(img);
    }
    vi.setSystemTime(Date.now() + 60 * 1000);
    const urls = await Promise.all([1, 2, 3].map(n => cloud.loadCloudProof(OWNER, sid(cloud.MEMORY_MAX_PHOTOS + n))));
    [1, 2, 3].forEach((n, i) => expect(cloud.cloudProofUrl(OWNER, sid(cloud.MEMORY_MAX_PHOTOS + n))).toBe(urls[i]));
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();
    shown.forEach(img => img.remove());
  });

  it('never joins a download started before a sign-out (same account signing in again)', async () => {
    signIn();
    mockDownload.mockImplementationOnce(() => new Promise(() => {})); // still out at sign-out
    void cloud.loadCloudProof(OWNER, sid(1));
    await vi.waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1));
    await cloud.clearCloudProofs(OWNER);
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toMatch(/^blob:/);
    expect(mockDownload).toHaveBeenCalledTimes(2);
  });

  it('sends nothing while signed out', async () => {
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull();
    expect(mockDownload).not.toHaveBeenCalled();
  });
});

describe('cache on this device (IndexedDB)', () => {
  it('shows a downloaded photo again after a restart without downloading it', async () => {
    signIn();
    await cloud.loadCloudProof(OWNER, sid(1));
    await freshModule();
    mockDownload.mockClear();
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toMatch(/^blob:/);
    expect(mockDownload).not.toHaveBeenCalled();
  });

  it(`keeps at most ${15} MB per account, the longest unseen going first`, async () => {
    signIn();
    const big = () => jpeg(6 * 1024 * 1024);
    for (const n of [1, 2, 3]) {
      mockDownload.mockResolvedValueOnce({ data: big(), error: null });
      await cloud.loadCloudProof(OWNER, sid(n));
      await new Promise(resolve => setTimeout(resolve, 2)); // distinct viewedAt
    }
    await freshModule();
    mockDownload.mockClear();
    mockDownload.mockResolvedValue(notFound());
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull(); // evicted: 18 MB > 15 MB
    expect(await cloud.loadCloudProof(OWNER, sid(2))).toMatch(/^blob:/);
    expect(await cloud.loadCloudProof(OWNER, sid(3))).toMatch(/^blob:/);
    expect(mockDownload).toHaveBeenCalledTimes(1);
  });

  it('keeps nothing that arrives after sign-out cleared the cache', async () => {
    signIn();
    let release;
    const slow = jpeg();
    const bytes = slow.arrayBuffer.bind(slow);
    slow.arrayBuffer = () => new Promise(resolve => { release = () => resolve(bytes()); });
    mockDownload.mockResolvedValueOnce({ data: slow, error: null });
    const loading = cloud.loadCloudProof(OWNER, sid(1));
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    await cloud.clearCloudProofs(OWNER); // sign-out while the photo is being stored
    release();
    await loading;

    await freshModule();
    mockDownload.mockClear();
    mockDownload.mockResolvedValue(notFound());
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull(); // not in the cache
    expect(mockDownload).toHaveBeenCalledTimes(1);
  });

  it('keeps only the signed-in account\'s photos at a sync (another account never signed out here)', async () => {
    signIn(OTHER);
    await cloud.loadCloudProof(OTHER, sid(9));
    signIn();
    await cloud.loadCloudProof(OWNER, sid(1));
    await cloud.keepCloudProofsOf(OWNER);
    await freshModule();
    mockDownload.mockClear();
    mockDownload.mockResolvedValue(notFound());
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toMatch(/^blob:/);
    signIn(OTHER);
    expect(await cloud.loadCloudProof(OTHER, sid(9))).toBeNull(); // gone from the cache
    expect(mockDownload).toHaveBeenCalledTimes(1);
  });

  it('a sync of an account switched away from leaves the signed-in account\'s photos', async () => {
    signIn();
    await cloud.loadCloudProof(OWNER, sid(1));
    await cloud.keepCloudProofsOf(OTHER); // OTHER's late sync: not signed in any more
    await freshModule();
    mockDownload.mockClear();
    mockDownload.mockResolvedValue(notFound());
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toMatch(/^blob:/);
    expect(mockDownload).not.toHaveBeenCalled();
  });

  it('signing out forgets that account\'s photos here (memory, misses and cache) only', async () => {
    signIn(OTHER);
    await cloud.loadCloudProof(OTHER, sid(9));
    signIn();
    await cloud.loadCloudProof(OWNER, sid(1));
    mockDownload.mockResolvedValueOnce(notFound());
    await cloud.loadCloudProof(OWNER, sid(2));

    await cloud.clearCloudProofs(OWNER);
    expect(cloud.cloudProofUrl(OWNER, sid(1))).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:orbit/2');
    expect(cloud.wantsCloudProof(OWNER, sid(2))).toBe(true);

    await freshModule();
    mockDownload.mockClear();
    mockDownload.mockResolvedValue(notFound());
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull();
    expect(mockDownload).toHaveBeenCalledTimes(1);
    signIn(OTHER);
    expect(await cloud.loadCloudProof(OTHER, sid(9))).toMatch(/^blob:/); // still cached
    expect(mockDownload).toHaveBeenCalledTimes(1);
  });
});

describe('rows in view', () => {
  let observed;
  let observerCallback;

  beforeEach(() => {
    observed = [];
    globalThis.IntersectionObserver = class {
      constructor(callback) { observerCallback = callback; this.callback = callback; }
      observe(element) { observed.push(element); }
      unobserve(element) { observed = observed.filter(entry => entry !== element); }
      disconnect() { observed = []; }
    };
  });

  afterEach(() => {
    delete globalThis.IntersectionObserver;
    document.body.innerHTML = '';
  });

  function rows(...ids) {
    const container = document.createElement('div');
    container.innerHTML = ids.map(id => `
      <div class="log-item"><span data-proof-cloud-session-id="${id}" hidden></span></div>`).join('');
    document.body.appendChild(container);
    return container;
  }

  it('fetches only the rows that come into view', async () => {
    signIn();
    const container = rows(sid(1), sid(2));
    const onLoaded = vi.fn();
    cloud.observeCloudProofs(container, OWNER, onLoaded);
    expect(observed).toHaveLength(2);
    expect(mockDownload).not.toHaveBeenCalled();

    const [first] = container.querySelectorAll('.log-item');
    observerCallback([{ target: first, isIntersecting: true }]);
    await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
    expect(mockDownload).toHaveBeenCalledTimes(1);
    expect(mockDownload).toHaveBeenCalledWith(`${OWNER}/${sid(1)}.jpg`);
    expect(onLoaded.mock.calls[0][0].dataset.proofCloudSessionId).toBe(sid(1));
    expect(observed).toHaveLength(1);
  });

  it('looks again at a row that found nothing once "not found" is forgotten (sync, foreground)', async () => {
    signIn();
    const container = rows(sid(1));
    const onLoaded = vi.fn();
    mockDownload.mockResolvedValueOnce(notFound());
    cloud.observeCloudProofs(container, OWNER, onLoaded);
    const [row] = container.querySelectorAll('.log-item');
    observerCallback([{ target: row, isIntersecting: true }]);
    await vi.waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(observed).toHaveLength(0));

    cloud.forgetCloudProofMisses(); // the other device has uploaded it since
    expect(observed).toEqual([row]);
    observerCallback([{ target: row, isIntersecting: true }]);
    await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
    expect(mockDownload).toHaveBeenCalledTimes(2);
  });

  it('looks again after an offline failure when the next sync runs', async () => {
    signIn();
    const container = rows(sid(1));
    mockDownload.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    cloud.observeCloudProofs(container, OWNER, vi.fn());
    const [row] = container.querySelectorAll('.log-item');
    observerCallback([{ target: row, isIntersecting: true }]);
    await vi.waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(observed).toHaveLength(0);
    cloud.forgetCloudProofMisses();
    expect(observed).toEqual([row]);
  });

  it('looks again when "not found" runs out, and not before', async () => {
    signIn();
    const timers = [];
    const realSetTimeout = globalThis.setTimeout;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn, delay, ...args) => {
      if (delay >= cloud.MISS_TTL_MS) { timers.push(fn); return 0; }
      return realSetTimeout(fn, delay, ...args);
    });
    try {
      const container = rows(sid(1));
      mockDownload.mockResolvedValueOnce(notFound());
      cloud.observeCloudProofs(container, OWNER, vi.fn());
      const [row] = container.querySelectorAll('.log-item');
      observerCallback([{ target: row, isIntersecting: true }]);
      await vi.waitFor(() => expect(timers).toHaveLength(1));
      vi.useFakeTimers({ toFake: ['Date'] });
      timers[0](); // too early: the "not found" still holds
      expect(observed).toHaveLength(0);
      vi.setSystemTime(Date.now() + cloud.MISS_TTL_MS + 1);
      await vi.waitFor(() => expect(timers).toHaveLength(2));
      timers[1]();
      expect(observed).toEqual([row]);
    } finally {
      spy.mockRestore();
    }
  });

  it('shows a row\'s photo that arrived by another path (the achievement photo) when looking again', async () => {
    signIn();
    const container = rows(sid(1));
    const onLoaded = vi.fn();
    mockDownload.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    cloud.observeCloudProofs(container, OWNER, onLoaded);
    const [row] = container.querySelectorAll('.log-item');
    observerCallback([{ target: row, isIntersecting: true }]);
    await vi.waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setTimeout(resolve, 0));
    const url = await cloud.loadCloudProof(OWNER, sid(1)); // loaded elsewhere
    cloud.forgetCloudProofMisses();
    expect(onLoaded).toHaveBeenCalledWith(row.querySelector('[data-proof-cloud-session-id]'), url);
    expect(observed).toHaveLength(0);
  });

  it('a row drawn again during a recent "not found" keeps its place and is looked at once it is forgotten', async () => {
    signIn();
    mockDownload.mockResolvedValueOnce(notFound());
    await cloud.loadCloudProof(OWNER, sid(1)); // seen on another page a moment ago
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(false);
    expect(cloud.wantsCloudProof(OWNER, sid(1), { evenIfMissed: true })).toBe(true);

    const container = rows(sid(1)); // the page drawn again
    const onLoaded = vi.fn();
    cloud.observeCloudProofs(container, OWNER, onLoaded);
    const [row] = container.querySelectorAll('.log-item');
    observerCallback([{ target: row, isIntersecting: true }]);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mockDownload).toHaveBeenCalledTimes(1); // still a fresh miss: no request

    cloud.forgetCloudProofMisses();
    expect(observed).toEqual([row]);
    observerCallback([{ target: row, isIntersecting: true }]);
    await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
    expect(mockDownload).toHaveBeenCalledTimes(2);
  });

  it('looks again when the "not found" runs out, not a whole period later', async () => {
    signIn();
    vi.useFakeTimers({ toFake: ['Date'] });
    mockDownload.mockResolvedValueOnce(notFound());
    await cloud.loadCloudProof(OWNER, sid(1)); // seen missing on another page
    vi.setSystemTime(Date.now() + 9 * 60 * 1000); // nine minutes later
    const delays = [];
    const realSetTimeout = globalThis.setTimeout;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn, delay, ...args) => {
      if (delay > 30 * 1000) { delays.push(delay); return 0; }
      return realSetTimeout(fn, delay, ...args);
    });
    try {
      const container = rows(sid(1));
      cloud.observeCloudProofs(container, OWNER, vi.fn());
      const [row] = container.querySelectorAll('.log-item');
      observerCallback([{ target: row, isIntersecting: true }]);
      await vi.waitFor(() => expect(delays).toHaveLength(1));
      expect(delays[0]).toBeLessThanOrEqual(61 * 1000);
    } finally {
      spy.mockRestore();
    }
  });

  it('does nothing for a guest', () => {
    signIn();
    auth.stored = false;
    cloud.observeCloudProofs(rows(sid(1)), OWNER, vi.fn());
    expect(observed).toHaveLength(0);
  });

  it('replaces the observer when the list is drawn again', () => {
    signIn();
    const container = rows(sid(1));
    cloud.observeCloudProofs(container, OWNER, vi.fn());
    container.innerHTML = '<div class="log-item"><span data-proof-cloud-session-id="' + sid(2) + '" hidden></span></div>';
    cloud.observeCloudProofs(container, OWNER, vi.fn());
    expect(observed).toHaveLength(1);
  });
});

describe('achievement photo', () => {
  const sessions = [{ id: sid(1), taskName: 'Deep work', completedAt: '2026-11-18T08:00:00.000Z' }];
  const unavailable = { status: 'unavailable', sessionId: sid(1), src: null, taskName: 'Deep work', completedAt: sessions[0].completedAt };

  it('downloads the selected photo when this device has none, then shows it as a data URL', async () => {
    signIn();
    const onLoaded = vi.fn();
    expect(cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, onLoaded)).toEqual(unavailable);
    await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
    const shown = cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, onLoaded);
    expect(shown.status).toBe('selected');
    expect(shown.src).toMatch(/^data:image\/jpeg;base64,/);
    expect(onLoaded).toHaveBeenCalledTimes(1);
  });

  it('tells only the latest caller, once, when asked again while it downloads', async () => {
    signIn();
    let release;
    mockDownload.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve({ data: jpeg(), error: null }); }));
    const callers = [vi.fn(), vi.fn(), vi.fn()];
    for (const caller of callers) cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, caller);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    release();
    await vi.waitFor(() => expect(callers[2]).toHaveBeenCalledTimes(1));
    expect(callers[0]).not.toHaveBeenCalled();
    expect(callers[1]).not.toHaveBeenCalled();
    expect(mockDownload).toHaveBeenCalledTimes(1);
  });

  it('tries a selected photo that found nothing again when "not found" is forgotten; the page drawn last is told', async () => {
    signIn();
    mockDownload.mockResolvedValueOnce(notFound());
    const first = vi.fn();
    cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, first);
    await vi.waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(false));
    const later = vi.fn();
    cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, later); // drawn again meanwhile
    expect(mockDownload).toHaveBeenCalledTimes(1);

    cloud.forgetCloudProofMisses(); // sync or back to the foreground: it is there now
    await vi.waitFor(() => expect(later).toHaveBeenCalledTimes(1));
    expect(first).not.toHaveBeenCalled();
    expect(mockDownload).toHaveBeenCalledTimes(2);
    expect(cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, vi.fn()).status).toBe('selected');
  });

  it('updates the frame without downloading when a row loaded the photo meanwhile', async () => {
    signIn();
    mockDownload.mockResolvedValueOnce({ data: null, error: { status: 500, statusCode: '500', message: 'boom' } });
    const onLoaded = vi.fn();
    cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, onLoaded);
    await vi.waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1));
    await new Promise(resolve => setTimeout(resolve, 0));
    await cloud.loadCloudProof(OWNER, sid(1)); // the history row, scrolled into view
    expect(mockDownload).toHaveBeenCalledTimes(2);
    cloud.forgetCloudProofMisses();
    await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
    expect(mockDownload).toHaveBeenCalledTimes(2);
  });

  it('tries a selected photo a history row just found missing once that is forgotten', async () => {
    signIn();
    mockDownload.mockResolvedValueOnce(notFound());
    await cloud.loadCloudProof(OWNER, sid(1)); // the row's lookup
    const onLoaded = vi.fn();
    cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, onLoaded);
    expect(mockDownload).toHaveBeenCalledTimes(1);
    cloud.forgetCloudProofMisses();
    await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
    expect(mockDownload).toHaveBeenCalledTimes(2);
  });

  it('stops trying a photo that is no longer the selected one', async () => {
    signIn();
    mockDownload.mockResolvedValueOnce(notFound());
    cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, vi.fn());
    await vi.waitFor(() => expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(false));
    // The selection is cleared (or moved): the page draws an empty frame.
    cloud.withCloudAchievementPhoto(OWNER, sessions, { status: 'empty', sessionId: null }, vi.fn());
    mockDownload.mockClear();
    cloud.forgetCloudProofMisses();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mockDownload).not.toHaveBeenCalled();
  });

  it('a sign-out drops the page waiting for a photo, so the next page loads its own', async () => {
    signIn();
    mockDownload.mockImplementationOnce(() => new Promise(() => {})); // still out
    const before = vi.fn();
    cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, before);
    await vi.waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1));
    await cloud.clearCloudProofs(OWNER); // sign-out, then the same account again
    const after = vi.fn();
    cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, after);
    await vi.waitFor(() => expect(after).toHaveBeenCalledTimes(1));
    expect(before).not.toHaveBeenCalled();
    expect(mockDownload).toHaveBeenCalledTimes(2);
  });

  it('stops trying the photo of a session deleted while it was selected', async () => {
    signIn();
    mockDownload.mockResolvedValueOnce(notFound());
    cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, vi.fn());
    await vi.waitFor(() => expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(false));
    cloud.withCloudAchievementPhoto(OWNER, [], unavailable, vi.fn()); // the session is gone
    mockDownload.mockClear();
    cloud.forgetCloudProofMisses();
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(mockDownload).not.toHaveBeenCalled();
  });

  it('keeps the photo the frame shows in memory past the limit', async () => {
    signIn();
    vi.useFakeTimers({ toFake: ['Date'] });
    const onLoaded = vi.fn();
    cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, onLoaded);
    await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
    vi.setSystemTime(Date.now() + 60 * 1000);
    for (let n = 2; n <= cloud.MEMORY_MAX_PHOTOS + 2; n += 1) await cloud.loadCloudProof(OWNER, sid(n));
    vi.setSystemTime(Date.now() + 60 * 1000);
    await cloud.loadCloudProof(OWNER, sid(cloud.MEMORY_MAX_PHOTOS + 3));
    expect(cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, vi.fn()).status).toBe('selected');
  });

  it('leaves it as it is for a guest, a selection whose session is gone, or a photo already shown', () => {
    signIn();
    const selected = { ...unavailable, status: 'selected', src: 'data:image/jpeg;base64,/9j/' };
    expect(cloud.withCloudAchievementPhoto(OWNER, sessions, selected, vi.fn())).toBe(selected);
    expect(cloud.withCloudAchievementPhoto(OWNER, [], unavailable, vi.fn())).toBe(unavailable);
    auth.stored = false;
    expect(cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, vi.fn())).toBe(unavailable);
    expect(mockDownload).not.toHaveBeenCalled();
  });
});

// ─── TEST-025: without this device's cache, and when it fails ───────────────

describe('TEST-025：沒有或打不開這台裝置的快取（IndexedDB）', () => {
  /** An indexedDB.open() whose request ends the given way, a tick later. */
  function failingOpen(outcome) {
    return vi.fn(() => {
      const request = {};
      setTimeout(() => (outcome === 'blocked' ? request.onblocked?.() : request.onerror?.()), 0);
      return request;
    });
  }

  /** Photos still show, from memory, and a restart downloads them again. */
  async function showsFromMemoryOnly() {
    signIn();
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe('blob:orbit/1');
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(false);   // loaded: not asked for again
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe('blob:orbit/1');
    expect(mockDownload).toHaveBeenCalledTimes(1);
    await freshModule();
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe('blob:orbit/2');
    expect(mockDownload).toHaveBeenCalledTimes(2);
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('沒有 IndexedDB 的瀏覽器：照樣下載並顯示，只留在記憶體', async () => {
    vi.stubGlobal('indexedDB', undefined);
    await showsFromMemoryOnly();
    await expect(cloud.clearCloudProofs(OWNER)).resolves.toBeUndefined();
  });

  it('打開時丟出例外（例如私密瀏覽）：一樣只留在記憶體', async () => {
    vi.spyOn(indexedDB, 'open').mockImplementation(() => { throw new Error('SecurityError'); });
    await showsFromMemoryOnly();
  });

  it.each(['error', 'blocked'])('打開失敗（%s）：一樣只留在記憶體', async outcome => {
    vi.spyOn(indexedDB, 'open').mockImplementation(failingOpen(outcome));
    await showsFromMemoryOnly();
  });

  it('讀寫快取時出錯：照樣下載並顯示', async () => {
    const brokenDb = { transaction: () => { throw new Error('InvalidStateError'); } };
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      const request = { result: brokenDb };
      setTimeout(() => request.onsuccess?.(), 0);
      return request;
    });
    signIn();
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe('blob:orbit/1');
    expect(mockDownload).toHaveBeenCalledTimes(1);
  });

  it('瀏覽器關掉資料庫（iOS 記憶體不足）後，下一次重新打開', async () => {
    const realOpen = indexedDB.open.bind(indexedDB);
    let opened = null;
    const open = vi.spyOn(indexedDB, 'open').mockImplementation((...args) => {
      const request = realOpen(...args);
      request.addEventListener('success', () => { opened = request.result; });
      return request;
    });
    signIn();
    await cloud.loadCloudProof(OWNER, sid(1));
    expect(open).toHaveBeenCalledTimes(1);
    await cloud.loadCloudProof(OWNER, sid(2));
    expect(open).toHaveBeenCalledTimes(1);      // the same connection

    forceCloseDatabase(opened);                 // a real close, with its event (#309 review)
    await cloud.loadCloudProof(OWNER, sid(3));
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('取得 session 出錯時當作沒有登入：不下載', async () => {
    const { supabase } = await import('../../pwa/js/supabase.js');
    supabase.auth.getSession.mockRejectedValueOnce(new Error('storage unavailable'));
    signIn();
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull();
    expect(supabase.auth.getSession).toHaveBeenCalled();
    expect(mockDownload).not.toHaveBeenCalled();
    // Not remembered as "not found": asked for again (#309 review).
    expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(true);
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe('blob:orbit/1');
  });
});

// ─── BUG-154: a failed open is not kept for the run ─────────────────────────

describe('BUG-154：快取打不開一次，不會一直當作沒有', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  /** indexedDB.open() that fails (error) the next `times` calls, then opens for real. */
  function failNextOpens(times) {
    const realOpen = indexedDB.open.bind(indexedDB);
    let left = times;
    return vi.spyOn(indexedDB, 'open').mockImplementation((...args) => {
      if (left > 0) {
        left -= 1;
        const request = {};
        setTimeout(() => request.onerror?.(), 0);
        return request;
      }
      return realOpen(...args);
    });
  }

  async function cachedOnThisDevice(sessionId) {
    // A new run: loads from this device's cache without downloading, or not.
    await freshModule();
    signIn();
    const before = mockDownload.mock.calls.length;
    await cloud.loadCloudProof(OWNER, sessionId);
    return mockDownload.mock.calls.length === before;
  }

  it('打開失敗過一次，登出時仍刪掉這台裝置上的照片', async () => {
    signIn();
    await cloud.loadCloudProof(OWNER, sid(1));           // run 1: cached here
    await freshModule();                                 // run 2
    signIn();
    failNextOpens(1);
    await cloud.loadCloudProof(OWNER, sid(2));           // this open fails
    await cloud.clearCloudProofs(OWNER);                 // sign-out
    expect(await cachedOnThisDevice(sid(1))).toBe(false); // run 3: gone
  });

  it('登出時那一次打開失敗，再試一次', async () => {
    signIn();
    await cloud.loadCloudProof(OWNER, sid(1));
    await freshModule();
    signIn();
    const open = failNextOpens(1);
    await cloud.clearCloudProofs(OWNER);
    expect(open).toHaveBeenCalledTimes(2);
    expect(await cachedOnThisDevice(sid(1))).toBe(false);
  });

  it('讀取時打開失敗，同一張照片寫入時照樣存進快取', async () => {
    signIn();
    failNextOpens(1);
    await cloud.loadCloudProof(OWNER, sid(1));   // read: open fails; write: opens
    expect(await cachedOnThisDevice(sid(1))).toBe(true);
  });

  it('連線無聲無息斷掉（沒有 close 事件）後，下一次重新打開', async () => {
    const realOpen = indexedDB.open.bind(indexedDB);
    let opened = null;
    vi.spyOn(indexedDB, 'open').mockImplementation((...args) => {
      const request = realOpen(...args);
      request.addEventListener('success', () => { opened = request.result; });
      return request;
    });
    signIn();
    await cloud.loadCloudProof(OWNER, sid(1));
    opened.close();                                // no close event: the handle just stops working
    await cloud.loadCloudProof(OWNER, sid(2));     // read fails; the write opens again
    vi.restoreAllMocks();
    expect(await cachedOnThisDevice(sid(2))).toBe(true);
  });
});

describe('#310 review：丟掉的連線會關掉', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('快取寫入一直失敗（例如空間不足）時，不會留下一堆打開的連線', async () => {
    const realOpen = indexedDB.open.bind(indexedDB);
    const connections = [];
    vi.spyOn(indexedDB, 'open').mockImplementation((...args) => {
      const request = realOpen(...args);
      request.addEventListener('success', () => {
        const db = request.result;
        const entry = { open: true };
        const close = db.close.bind(db);
        db.close = () => { entry.open = false; close(); };
        connections.push(entry);
      });
      return request;
    });
    // A photo whose bytes cannot be read: the cache write fails every time.
    const unreadable = jpeg();
    unreadable.arrayBuffer = () => Promise.reject(new window.DOMException('quota', 'QuotaExceededError'));
    mockDownload.mockResolvedValue({ data: unreadable, error: null });
    signIn();
    for (let i = 1; i <= 4; i++) {
      expect(await cloud.loadCloudProof(OWNER, sid(i))).not.toBeNull();   // still shown
    }
    expect(connections.length).toBeGreaterThan(1);           // reopened after each failure
    expect(connections.filter(c => c.open).length).toBeLessThanOrEqual(1);
  });

  it('打開被擋住而放棄後，晚到的成功會把那個連線關掉', async () => {
    const close = vi.fn();
    let request;
    vi.spyOn(indexedDB, 'open').mockImplementation(() => {
      request = {};
      setTimeout(() => request.onblocked?.(), 0);
      return request;
    });
    signIn();
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe('blob:orbit/1');   // memory only
    // The other tab lets go: the open finishes after all.
    request.result = { close };
    request.onsuccess?.();
    expect(close).toHaveBeenCalled();
  });
});

describe('TEST-026：舊連線晚一步失敗時，不清掉新的連線', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  /** Wraps indexedDB.open(): every connection it hands out, with whether it is still open. */
  function trackConnections() {
    const realOpen = indexedDB.open.bind(indexedDB);
    const connections = [];
    const open = vi.spyOn(indexedDB, 'open').mockImplementation((...args) => {
      const request = realOpen(...args);
      request.addEventListener('success', () => {
        const db = request.result;
        const entry = { db, open: true };
        const close = db.close.bind(db);
        db.close = () => { entry.open = false; close(); };
        connections.push(entry);
      });
      return request;
    });
    return { connections, open };
  }

  it('慢的寫入在已失效的連線上失敗時，已換上的新連線照樣使用', async () => {
    const { connections, open } = trackConnections();
    signIn();
    await cloud.loadCloudProof(OWNER, sid(1));            // connection 1
    expect(open).toHaveBeenCalledTimes(1);

    // sid(2): its write takes the connection, then waits for the bytes.
    let release;
    const slow = jpeg();
    slow.arrayBuffer = () => new Promise(resolve => { release = () => resolve(new ArrayBuffer(8)); });
    mockDownload.mockResolvedValueOnce({ data: slow, error: null });
    const second = cloud.loadCloudProof(OWNER, sid(2));
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));

    // Connection 1 dies without a close event; sid(3) moves on to connection 2.
    const first = connections[0].db;
    first.close();
    await cloud.loadCloudProof(OWNER, sid(3));
    expect(open).toHaveBeenCalledTimes(2);

    // The slow write now fails on connection 1: connection 2 stays in use.
    release();
    await second;
    await cloud.loadCloudProof(OWNER, sid(4));
    expect(open).toHaveBeenCalledTimes(2);
    expect(connections.filter(c => c.open)).toHaveLength(1);
  });

  it('讀取在正常的連線上出錯時，那個連線會關掉（不會留著）', async () => {
    const { connections } = trackConnections();
    let failed = false;
    const realTransaction = IDBDatabase.prototype.transaction;
    vi.spyOn(IDBDatabase.prototype, 'transaction').mockImplementation(function (...args) {
      // The app's read (readwrite on photos + meta), not fake-indexeddb's own.
      if (!failed && args[1] === 'readwrite') {
        failed = true;
        throw new window.DOMException('read failed', 'UnknownError');
      }
      return realTransaction.apply(this, args);
    });
    signIn();
    expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe('blob:orbit/1');  // read fails, write reopens
    expect(connections.length).toBe(2);
    expect(connections.filter(c => c.open)).toHaveLength(1);
  });
});

// ─── TEST-039: the paths the tests above do not reach ──────────────────────

describe('TEST-039：其餘的下載、快取、列表與成就照片路徑', () => {
  const sessions = [{ id: sid(1), taskName: 'Deep work', completedAt: '2026-11-18T08:00:00.000Z' }];
  const unavailable = { status: 'unavailable', sessionId: sid(1), src: null, taskName: 'Deep work', completedAt: sessions[0].completedAt };
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));

  let observed;
  let observerCallback;

  /** A stand-in IntersectionObserver: `observed` is what it watches. */
  function fakeObserver() {
    observed = [];
    globalThis.IntersectionObserver = class {
      constructor(callback) { observerCallback = callback; }
      observe(element) { observed.push(element); }
      unobserve(element) { observed = observed.filter(entry => entry !== element); }
      disconnect() { observed = []; }
    };
  }

  function rows(...ids) {
    const container = document.createElement('div');
    container.innerHTML = ids.map(id => `
      <div class="log-item"><span data-proof-cloud-session-id="${id}" hidden></span></div>`).join('');
    document.body.appendChild(container);
    return container;
  }

  /** Holds back the long "look again" timers (about 10 minutes) and returns them. */
  function holdLongTimers() {
    const held = [];
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn, delay, ...args) => {
      if (delay > 60 * 1000) {
        held.push(fn);
        return 1e9 + held.length; // a real timer id is never 0
      }
      return realSetTimeout(fn, delay, ...args);
    });
    return held;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete globalThis.IntersectionObserver;
    document.body.innerHTML = '';
  });

  describe('下載', () => {
    it.each([
      ['NoSuchKey', { code: 'NoSuchKey' }],
      ['not_found 代碼', { code: 'not_found' }],
      ['只有 404 status', { status: 404 }],
      ['數字的 statusCode 404', { statusCode: 404 }],
      ['沒有 message、只有 error 文字 "Not Found"', { error: 'Not Found' }],
    ])('%s 算是「沒有這張照片」', async (_label, error) => {
      signIn();
      mockDownload.mockResolvedValueOnce({ data: null, error });
      expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull();
      expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(false);
    });

    it.each([
      ['什麼都讀不到的錯誤', {}],
      ['沒有說明的 400', { status: 400, statusCode: '400' }],
    ])('%s 不算「沒有這張照片」：下次再試', async (_label, error) => {
      signIn();
      mockDownload.mockResolvedValueOnce({ data: null, error });
      expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull();
      expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(true);
    });

    it('Storage 回空的答覆：不顯示，也不記成沒有', async () => {
      signIn();
      mockDownload.mockResolvedValueOnce(undefined);
      expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull();
      expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(true);
    });

    it('下載以意料外的方式出錯時讓出位子，後面的照片照樣下載', async () => {
      signIn();
      const broken = { get data() { throw new Error('unreadable answer'); } };
      mockDownload
        .mockResolvedValueOnce(broken)
        .mockResolvedValueOnce(broken)
        .mockResolvedValueOnce(broken);
      const loads = [1, 2, 3, 4].map(n => cloud.loadCloudProof(OWNER, sid(n)));
      expect(await Promise.all(loads)).toEqual([null, null, null, expect.stringMatching(/^blob:/)]);
      expect(mockDownload).toHaveBeenCalledTimes(4);
      expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(true); // not remembered as missing
    });

    it('瀏覽器做不出 blob: 網址時回 null，不丟例外', async () => {
      signIn();
      URL.createObjectURL = vi.fn(() => { throw new Error('out of memory'); });
      expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull();
      expect(cloud.cloudProofUrl(OWNER, sid(1))).toBeNull();
    });

    it('沒有標類型的照片當作 JPEG 顯示', async () => {
      signIn();
      mockDownload.mockResolvedValueOnce({ data: new Blob([new Uint8Array(8).fill(0xff)]), error: null });
      expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe('blob:orbit/1');
      expect(URL.createObjectURL.mock.calls[0][0].type).toBe('image/jpeg');
    });

    it('SDK 已經沒有登入、這台裝置還記著帳號：不下載，也不記成沒有', async () => {
      signIn();
      auth.userId = null; // the token is gone (another tab signed out)
      expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull();
      expect(mockDownload).not.toHaveBeenCalled();
      expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(true);
    });

    it('切到背景不會忘掉「沒有這張照片」', async () => {
      signIn();
      mockDownload.mockResolvedValueOnce(notFound());
      await cloud.loadCloudProof(OWNER, sid(1));
      try {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        expect(cloud.wantsCloudProof(OWNER, sid(1))).toBe(false);
      } finally {
        delete document.visibilityState;
      }
    });
  });

  describe('這台裝置的快取', () => {
    it('讀快取時帳號登出了：不顯示，也不下載', async () => {
      signIn();
      await cloud.loadCloudProof(OWNER, sid(1));
      await freshModule();
      mockDownload.mockClear();
      const reading = cloud.loadCloudProof(OWNER, sid(1));
      auth.stored = false; // signed out while the cache is read
      expect(await reading).toBeNull();
      expect(cloud.cloudProofUrl(OWNER, sid(1))).toBeNull();
      expect(URL.createObjectURL).toHaveBeenCalledTimes(1); // only the first run's
      expect(mockDownload).not.toHaveBeenCalled();
    });

    it('讀快取的請求失敗：不會卡住，照樣下載並顯示', async () => {
      vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(() => {
        const request = {};
        setTimeout(() => request.onerror?.(), 0);
        return request;
      });
      signIn();
      expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe('blob:orbit/1');
      expect(mockDownload).toHaveBeenCalledTimes(1);
    });

    it.each([
      // A request that fails (here the same key added twice): error, then abort.
      ['請求失敗', 'error'],
      // The browser aborts the transaction with no request left (quota): abort only.
      ['交易被中止', 'abort'],
    ])('寫入快取時%s：不會卡住，照樣顯示，什麼都沒存', async (_label, outcome) => {
      const realPut = IDBObjectStore.prototype.put;
      const realAdd = IDBObjectStore.prototype.add;
      vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (value) {
        if (outcome === 'abort') {
          if (this.name === 'meta') this.transaction.abort();
          return {};
        }
        if (this.name !== 'photos') return realPut.call(this, value);
        realAdd.call(this, value);
        return realAdd.call(this, value); // ConstraintError
      });
      signIn();
      expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe('blob:orbit/1');

      vi.restoreAllMocks();
      await freshModule();
      expect(await cloud.loadCloudProof(OWNER, sid(1))).toBe('blob:orbit/2'); // downloaded again
      expect(mockDownload).toHaveBeenCalledTimes(2);
    });

    it('連線無聲無息斷掉後馬上登出：換一個新連線再刪一次，照片照樣刪掉', async () => {
      const realOpen = indexedDB.open.bind(indexedDB);
      let opened = null;
      const open = vi.spyOn(indexedDB, 'open').mockImplementation((...args) => {
        const request = realOpen(...args);
        request.addEventListener('success', () => { opened = request.result; });
        return request;
      });
      signIn();
      await cloud.loadCloudProof(OWNER, sid(1));
      opened.close(); // no close event: the handle just stops working
      await cloud.clearCloudProofs(OWNER);
      expect(open).toHaveBeenCalledTimes(2);

      vi.restoreAllMocks();
      await freshModule();
      mockDownload.mockClear();
      mockDownload.mockResolvedValue(notFound());
      expect(await cloud.loadCloudProof(OWNER, sid(1))).toBeNull(); // not in the cache
      expect(mockDownload).toHaveBeenCalledTimes(1);
    });

    it('沒有帳號 id 的登出什麼都不清，也不打開快取', async () => {
      signIn();
      const url = await cloud.loadCloudProof(OWNER, sid(1));
      await expect(cloud.clearCloudProofs(null)).resolves.toBeUndefined();
      expect(cloud.cloudProofUrl(OWNER, sid(1))).toBe(url);

      await freshModule();
      const open = vi.spyOn(indexedDB, 'open');
      await expect(cloud.clearCloudProofs('')).resolves.toBeUndefined();
      expect(open).not.toHaveBeenCalled();
    });
  });

  describe('列表', () => {
    it('沒有 IntersectionObserver：每列馬上載入，找不到的列之後直接再找', async () => {
      signIn();
      const held = holdLongTimers();
      const missing = new Set([sid(1)]);
      mockDownload.mockImplementation(async path => (
        [...missing].some(id => path.includes(id)) ? notFound() : { data: jpeg(), error: null }
      ));
      const container = rows(sid(1), sid(2));
      const onLoaded = vi.fn();
      cloud.observeCloudProofs(container, OWNER, onLoaded);
      await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
      expect(onLoaded.mock.calls[0][0].dataset.proofCloudSessionId).toBe(sid(2));
      await vi.waitFor(() => expect(held).toHaveLength(1)); // sid(1): look again later
      expect(mockDownload).toHaveBeenCalledTimes(2);

      missing.clear(); // uploaded from the other device since
      cloud.forgetCloudProofMisses();
      await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(2));
      expect(onLoaded.mock.calls[1][0].dataset.proofCloudSessionId).toBe(sid(1));
      expect(mockDownload).toHaveBeenCalledTimes(3);
    });

    it('不在畫面裡的項目、不是監看中的列，都不理', async () => {
      fakeObserver();
      signIn();
      const container = rows(sid(1));
      const [row] = container.querySelectorAll('.log-item');
      cloud.observeCloudProofs(container, OWNER, vi.fn());
      observerCallback([
        { target: row, isIntersecting: false },
        { target: document.createElement('div'), isIntersecting: true },
      ]);
      await tick();
      expect(mockDownload).not.toHaveBeenCalled();
      expect(observed).toEqual([row]); // still watched
    });

    it('照片標記不在 .log-item 裡：監看它的上一層', () => {
      fakeObserver();
      signIn();
      const container = document.createElement('div');
      container.innerHTML = `<p class="card"><span data-proof-cloud-session-id="${sid(1)}" hidden></span></p>`;
      document.body.appendChild(container);
      cloud.observeCloudProofs(container, OWNER, vi.fn());
      expect(observed).toEqual([container.querySelector('p')]);
    });

    /** Downloads that wait to be released, by session number. */
    function heldDownloads() {
      const releases = new Map();
      mockDownload.mockImplementation(path => new Promise(resolve => {
        const n = [1, 2].find(m => path.includes(sid(m)));
        releases.set(n, () => resolve({ data: jpeg(), error: null }));
      }));
      return releases;
    }

    it('照片下載中列離開畫面：不通知那一列，其他列照常', async () => {
      fakeObserver();
      signIn();
      const releases = heldDownloads();
      const container = rows(sid(1), sid(2));
      const onLoaded = vi.fn();
      cloud.observeCloudProofs(container, OWNER, onLoaded);
      const [first, second] = container.querySelectorAll('.log-item');
      observerCallback([{ target: first, isIntersecting: true }, { target: second, isIntersecting: true }]);
      await vi.waitFor(() => expect(releases.size).toBe(2));
      const firstLoad = cloud.loadCloudProof(OWNER, sid(1)); // the row's own load (joined)
      const secondLoad = cloud.loadCloudProof(OWNER, sid(2));

      first.remove();
      releases.get(1)();
      expect(await firstLoad).toMatch(/^blob:/);
      expect(onLoaded).not.toHaveBeenCalled();

      releases.get(2)();
      await secondLoad;
      expect(onLoaded).toHaveBeenCalledTimes(1);
      expect(onLoaded.mock.calls[0][0].dataset.proofCloudSessionId).toBe(sid(2));
    });

    it('照片下載中列表重畫：舊的通知不會用，新的監看照樣拿到照片', async () => {
      fakeObserver();
      signIn();
      const releases = heldDownloads();
      const container = rows(sid(1));
      const before = vi.fn();
      cloud.observeCloudProofs(container, OWNER, before);
      const [row] = container.querySelectorAll('.log-item');
      observerCallback([{ target: row, isIntersecting: true }]);
      await vi.waitFor(() => expect(releases.size).toBe(1));
      const load = cloud.loadCloudProof(OWNER, sid(1));

      const after = vi.fn();
      cloud.observeCloudProofs(container, OWNER, after); // drawn again
      releases.get(1)();
      await load;
      expect(before).not.toHaveBeenCalled();

      observerCallback([{ target: row, isIntersecting: true }]);
      await vi.waitFor(() => expect(after).toHaveBeenCalledTimes(1));
      expect(mockDownload).toHaveBeenCalledTimes(1);
    });

    it.each([
      ['列表離開畫面', container => container.remove(), container => document.body.appendChild(container)],
      ['帳號登出', () => { auth.stored = false; }, () => signIn()],
    ])('%s後不再重找，回來後也不會（下一次畫列表才重新監看）', async (_label, leave, back) => {
      fakeObserver();
      signIn();
      holdLongTimers();
      mockDownload.mockResolvedValueOnce(notFound());
      const container = rows(sid(1), sid(2));
      cloud.observeCloudProofs(container, OWNER, vi.fn());
      const [row, unseen] = container.querySelectorAll('.log-item');
      observerCallback([{ target: row, isIntersecting: true }]);
      await vi.waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1));
      await tick();
      expect(observed).toEqual([unseen]); // not scrolled into view yet

      leave(container);
      cloud.forgetCloudProofMisses();
      expect(observed).toHaveLength(0); // the observer is let go
      back(container);
      cloud.forgetCloudProofMisses(); // that watcher is gone
      expect(observed).toHaveLength(0);
    });

    it('離開畫面的列不再重找；同一個列表裡還在的列照常重找', async () => {
      fakeObserver();
      signIn();
      holdLongTimers();
      mockDownload.mockResolvedValue(notFound());
      const container = rows(sid(1), sid(2));
      cloud.observeCloudProofs(container, OWNER, vi.fn());
      const [first, second] = container.querySelectorAll('.log-item');
      observerCallback([{ target: first, isIntersecting: true }, { target: second, isIntersecting: true }]);
      await vi.waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(2));
      await tick();

      first.remove();
      cloud.forgetCloudProofMisses();
      expect(observed).toEqual([second]);
      container.prepend(first); // back in the same list: no longer one to look at again
      cloud.forgetCloudProofMisses();
      expect(observed).toEqual([second]);
    });
  });

  describe('成就照片', () => {
    it.each([
      ['讀取失敗', class { readAsDataURL() { setTimeout(() => this.onerror(), 0); } }],
      ['無法開始', class { constructor() { throw new Error('no FileReader'); } }],
      ['給的不是文字', class { readAsDataURL() { this.result = new ArrayBuffer(1); setTimeout(() => this.onload(), 0); } }],
      ['給的不是圖片', class { readAsDataURL() { this.result = 'data:text/html;base64,PGI+'; setTimeout(() => this.onload(), 0); } }],
    ])('瀏覽器把照片轉成 data URL 時%s：先不顯示，下次同步時從記憶體再轉（不再下載）', async (_label, Reader) => {
      signIn();
      const held = holdLongTimers();
      vi.stubGlobal('FileReader', Reader);
      const onLoaded = vi.fn();
      cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, onLoaded);
      await vi.waitFor(() => expect(held).toHaveLength(1)); // to try again later
      expect(onLoaded).not.toHaveBeenCalled();
      expect(cloud.cloudProofUrl(OWNER, sid(1))).toMatch(/^blob:/);

      vi.unstubAllGlobals();
      cloud.forgetCloudProofMisses();
      await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
      expect(mockDownload).toHaveBeenCalledTimes(1);
      expect(cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, vi.fn()).src).toMatch(/^data:image\/jpeg;base64,/);
    });

    it('同步時再轉一次還是失敗：先不顯示，頁面下次重畫時再轉', async () => {
      signIn();
      const held = holdLongTimers();
      vi.stubGlobal('FileReader', class { readAsDataURL() { setTimeout(() => this.onerror(), 0); } });
      const onLoaded = vi.fn();
      cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, onLoaded);
      await vi.waitFor(() => expect(held).toHaveLength(1));
      cloud.forgetCloudProofMisses(); // converted again from memory: fails again
      await tick();
      await tick();
      expect(onLoaded).not.toHaveBeenCalled();

      vi.unstubAllGlobals();
      const later = vi.fn();
      expect(cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, later).status).toBe('unavailable');
      await vi.waitFor(() => expect(later).toHaveBeenCalledTimes(1));
      expect(mockDownload).toHaveBeenCalledTimes(1);
    });

    it('紀錄清單不是陣列、或項目沒有 id：照常判斷', async () => {
      signIn();
      expect(cloud.withCloudAchievementPhoto(OWNER, null, unavailable, vi.fn())).toBe(unavailable);
      expect(mockDownload).not.toHaveBeenCalled();
      const onLoaded = vi.fn();
      cloud.withCloudAchievementPhoto(OWNER, [null, {}, ...sessions], unavailable, onLoaded);
      await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
    });

    it('下載中帳號登出了（沒經過登出流程）：不通知，也不排下一次', async () => {
      signIn();
      const held = holdLongTimers();
      mockDownload.mockImplementationOnce(async () => {
        auth.stored = false; // the session ended in another tab
        return { data: jpeg(), error: null };
      });
      const onLoaded = vi.fn();
      cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, onLoaded);
      await vi.waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1));
      await tick();
      expect(held).toHaveLength(0);

      signIn();
      cloud.forgetCloudProofMisses();
      await tick();
      expect(mockDownload).toHaveBeenCalledTimes(1);
      expect(onLoaded).not.toHaveBeenCalled();
    });

    it('頁面的更新丟出例外：不留下未處理的錯誤，照片下次照常顯示', async () => {
      signIn();
      const onLoaded = vi.fn(() => { throw new Error('page gone'); });
      cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, onLoaded);
      await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
      await tick();
      expect(cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, vi.fn()).status).toBe('selected');
    });

    it('登出又登入同一個帳號：登出前的下載晚到，不會搶走新頁面的通知', async () => {
      signIn();
      holdLongTimers();
      const releases = [];
      mockDownload.mockImplementation(() => new Promise(resolve => {
        releases.push(() => resolve({ data: jpeg(), error: null }));
      }));
      const before = vi.fn();
      cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, before);
      await vi.waitFor(() => expect(releases).toHaveLength(1));
      await cloud.clearCloudProofs(OWNER); // sign-out, then the same account again
      const after = vi.fn();
      cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, after);
      await vi.waitFor(() => expect(releases).toHaveLength(2));

      releases[0](); // the download from before the sign-out arrives first
      await tick();
      releases[1]();
      await vi.waitFor(() => expect(after).toHaveBeenCalledTimes(1));
      expect(before).not.toHaveBeenCalled();
    });

    it('「沒有這張照片」到期時再試一次，還沒到期時繼續等', async () => {
      signIn();
      const held = holdLongTimers();
      mockDownload.mockResolvedValueOnce(notFound());
      const onLoaded = vi.fn();
      cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, onLoaded);
      await vi.waitFor(() => expect(held).toHaveLength(1));
      expect(held).toHaveLength(1);

      vi.useFakeTimers({ toFake: ['Date'] });
      held[0](); // too early: still "not found"
      expect(held).toHaveLength(2); // waits again
      await tick();
      expect(mockDownload).toHaveBeenCalledTimes(1);

      vi.setSystemTime(Date.now() + cloud.MISS_TTL_MS + 1);
      held[1]();
      await vi.waitFor(() => expect(onLoaded).toHaveBeenCalledTimes(1));
      expect(mockDownload).toHaveBeenCalledTimes(2);
    });

    it('登出時取消那個帳號的下一次嘗試（同一個帳號再登入也不會再試）', async () => {
      signIn();
      holdLongTimers();
      mockDownload.mockResolvedValueOnce(notFound());
      const onLoaded = vi.fn();
      cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, onLoaded);
      await vi.waitFor(() => expect(mockDownload).toHaveBeenCalledTimes(1));
      await tick();
      await cloud.clearCloudProofs(OWNER); // sign-out, then the same account again
      cloud.forgetCloudProofMisses();
      await tick();
      expect(mockDownload).toHaveBeenCalledTimes(1);
      expect(onLoaded).not.toHaveBeenCalled();
    });

    it('帳號登出後，那張照片的下一次嘗試就取消', async () => {
      signIn();
      const held = holdLongTimers();
      mockDownload.mockResolvedValueOnce(notFound());
      cloud.withCloudAchievementPhoto(OWNER, sessions, unavailable, vi.fn());
      await vi.waitFor(() => expect(held).toHaveLength(1));

      auth.stored = false;            // the session ended (expired, another tab)
      cloud.forgetCloudProofMisses(); // the next try is dropped here
      signIn();
      cloud.forgetCloudProofMisses();
      await tick();
      expect(mockDownload).toHaveBeenCalledTimes(1);
    });
  });

  describe('清掉一個帳號時，另一個帳號的不動（切換帳號）', () => {
    const otherSessions = [{ id: sid(9) }];
    const otherPhoto = { status: 'unavailable', sessionId: sid(9), src: null };

    it('另一個帳號的「沒有這張照片」和下一次嘗試都留著', async () => {
      const held = holdLongTimers();
      signIn(OTHER);
      mockDownload.mockResolvedValueOnce(notFound());
      const onOther = vi.fn();
      cloud.withCloudAchievementPhoto(OTHER, otherSessions, otherPhoto, onOther);
      await vi.waitFor(() => expect(held).toHaveLength(1));

      signIn();
      await cloud.clearCloudProofs(OWNER);
      signIn(OTHER);
      expect(cloud.wantsCloudProof(OTHER, sid(9))).toBe(false); // its "not found" stays
      cloud.forgetCloudProofMisses();
      await vi.waitFor(() => expect(onOther).toHaveBeenCalledTimes(1)); // its next try too
      expect(mockDownload).toHaveBeenCalledTimes(2);
    });

    it('另一個帳號正在等的頁面照樣收到通知', async () => {
      signIn(OTHER);
      let release;
      mockDownload.mockImplementationOnce(() => new Promise(resolve => {
        release = () => resolve({ data: jpeg(), error: null });
      }));
      const onOther = vi.fn();
      cloud.withCloudAchievementPhoto(OTHER, otherSessions, otherPhoto, onOther);
      await vi.waitFor(() => expect(release).toBeTypeOf('function'));
      await cloud.clearCloudProofs(OWNER);
      release();
      await vi.waitFor(() => expect(onOther).toHaveBeenCalledTimes(1));
    });
  });
});
