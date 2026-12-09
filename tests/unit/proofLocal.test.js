// @vitest-environment jsdom
/**
 * HW-112C2b: an account's proof photos on this device.
 * - What counts as surely uploaded (only then may sign-out drop the local copy).
 * - Settings: "clear this device's photos" (keeps photos waiting to upload; a
 *   guest's are deleted) and "delete all proof photos" (here and the cloud).
 * Uses the real proofSync.js, so the backfill marker is the one it writes.
 */

/* global btoa, DOMException -- jsdom provides them */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '11111111-1111-4111-8111-111111111111';
const sid = n => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;

const auth = vi.hoisted(() => ({ userId: null }));
const local = vi.hoisted(() => ({ user: null, sessions: [] }));
const mockUpload = vi.hoisted(() => vi.fn());
const mockRemove = vi.hoisted(() => vi.fn());
const mockList = vi.hoisted(() => vi.fn());
const clearCloudProofs = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: {
    auth: { getSession: vi.fn(async () => ({ data: { session: auth.userId ? { user: { id: auth.userId } } : null } })) },
    storage: { from: vi.fn(() => ({ upload: mockUpload, remove: mockRemove, list: mockList })) },
  },
}));
vi.mock('../../pwa/js/storage.js', () => ({
  storage: { getUser: () => local.user, getSessions: () => local.sessions },
}));
vi.mock('../../pwa/js/platform/sessionDeletionLog.js', () => ({ getDeletedSessionIds: () => [] }));
vi.mock('../../pwa/js/platform/proofCloud.js', () => ({ clearCloudProofs }));

import { flushProofSync, queueProofUpload } from '../../pwa/js/platform/proofSync.js';
import {
  accountProofStats,
  clearDeviceProofs,
  deleteAllProofs,
  dropUploadedLocalProofs,
  photosNotSurelyUploaded,
  signOutProofCleanup,
  uploadedLocalProofIds,
} from '../../pwa/js/platform/proofLocal.js';
import { getAchievementPhotoSelection, getProof, saveProof, setAchievementPhotoSelection } from '../../pwa/js/platform/proofStore.js';
import { supabase } from '../../pwa/js/supabase.js';

const jpeg = (bytes = 8) => `data:image/jpeg;base64,${btoa('\xff\xd8\xff' + 'x'.repeat(bytes))}`;
const png = 'data:image/png;base64,iVBORw0KGgo=';
const sessions = (...ids) => ids.map(id => ({ id }));
const has = sessionId => localStorage.getItem(`orbit_proof_${sessionId}`) !== null;

function signIn(...ids) {
  auth.userId = OWNER;
  local.user = { id: OWNER };
  local.sessions = sessions(...ids);
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  auth.userId = null;
  local.user = null;
  local.sessions = [];
  mockUpload.mockResolvedValue({ data: {}, error: null });
  mockRemove.mockResolvedValue({ data: [], error: null });
  mockList.mockResolvedValue({ data: [], error: null });
});

describe('accountProofStats', () => {
  it('counts only this account\'s photos on this device', () => {
    saveProof(sid(1), jpeg(1000));
    saveProof(sid(9), jpeg()); // another account's session
    expect(accountProofStats(sessions(sid(1), sid(2)))).toEqual({ count: 1, kb: 1 });
  });
});

describe('what is surely uploaded', () => {
  it('nothing before this account\'s photos were queued once (backfill)', () => {
    signIn(sid(1));
    saveProof(sid(1), jpeg());
    expect(uploadedLocalProofIds(OWNER, local.sessions)).toEqual([]);
  });

  it('a JPEG the sync sent, not one still waiting, an older PNG, an oversized one or another account\'s', async () => {
    signIn(sid(1), sid(2), sid(3), sid(4));
    saveProof(sid(1), jpeg());
    saveProof(sid(2), jpeg());
    saveProof(sid(3), png);
    saveProof(sid(4), jpeg(210 * 1024));
    saveProof(sid(9), jpeg());
    mockUpload.mockImplementation(async path => (path.includes(sid(2))
      ? { data: null, error: { message: 'Failed to fetch' } }
      : { data: {}, error: null }));
    await flushProofSync(OWNER); // the real backfill marks the account
    expect(uploadedLocalProofIds(OWNER, local.sessions)).toEqual([sid(1)]);
  });

  it('HW-112D (c): not one whose session the server has not confirmed (a cloud copy without a row may be swept)', async () => {
    signIn(sid(1), sid(2));
    saveProof(sid(1), jpeg());
    saveProof(sid(2), jpeg());
    localStorage.setItem(`yoyo_sessionSyncPending:${encodeURIComponent(OWNER)}`,
      JSON.stringify({ ownerId: OWNER, value: [{ id: sid(2) }] }));
    await flushProofSync(OWNER);
    expect(uploadedLocalProofIds(OWNER, local.sessions)).toEqual([sid(1)]);
    // Sign-out keeps it here.
    expect(signOutProofCleanup({ authOwnerId: OWNER, sessionsOwnerId: OWNER, sessions: local.sessions })).toBe(1);
    expect(has(sid(1))).toBe(false);
    expect(has(sid(2))).toBe(true);
  });

  it('#263 review: a photo uploaded before its session reached the server is sent again once it has, and stays here until then', async () => {
    const pendingKey = `yoyo_sessionSyncPending:${encodeURIComponent(OWNER)}`;
    const recheckKey = `orbit_proofsync_recheck:${encodeURIComponent(OWNER)}`;
    signIn(sid(1));
    saveProof(sid(1), jpeg());
    localStorage.setItem(pendingKey, JSON.stringify({ ownerId: OWNER, value: [{ id: sid(1) }] }));
    await flushProofSync(OWNER); // the photo goes up; its session does not (yet)
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem(recheckKey))).toEqual([sid(1)]);
    expect(uploadedLocalProofIds(OWNER, local.sessions)).toEqual([]);

    // The session reaches the server; another device may have swept the photo meanwhile.
    localStorage.removeItem(pendingKey);
    expect(uploadedLocalProofIds(OWNER, local.sessions)).toEqual([]); // not before it is sent again
    expect(signOutProofCleanup({ authOwnerId: OWNER, sessionsOwnerId: OWNER, sessions: local.sessions })).toBe(0);
    expect(has(sid(1))).toBe(true);

    await flushProofSync(OWNER);
    expect(mockUpload).toHaveBeenCalledTimes(2); // "already exists" would do too
    expect(mockUpload.mock.calls[1][0]).toBe(`${OWNER}/${sid(1)}.jpg`);
    expect(localStorage.getItem(recheckKey)).toBeNull();
    expect(uploadedLocalProofIds(OWNER, local.sessions)).toEqual([sid(1)]);
  });

  it('#263 review: when that record cannot be saved (storage full), the photo is not sent yet and stays queued', async () => {
    const pendingKey = `yoyo_sessionSyncPending:${encodeURIComponent(OWNER)}`;
    const recheckKey = `orbit_proofsync_recheck:${encodeURIComponent(OWNER)}`;
    signIn(sid(1), sid(2));
    saveProof(sid(1), jpeg());
    saveProof(sid(2), jpeg());
    await flushProofSync(OWNER); // the backfill: both on the server, both sent
    mockUpload.mockClear();
    saveProof(sid(3), jpeg());
    local.sessions = sessions(sid(1), sid(2), sid(3));
    localStorage.setItem(pendingKey, JSON.stringify({ ownerId: OWNER, value: [{ id: sid(3) }] }));
    queueProofUpload(OWNER, sid(3));
    const realSetItem = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function setItem(key, value) {
      if (key === recheckKey) throw new DOMException('full', 'QuotaExceededError');
      return realSetItem.call(this, key, value);
    });
    try {
      await flushProofSync(OWNER);
    } finally {
      full.mockRestore();
    }
    expect(mockUpload).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem(`orbit_proofsync_upload:${encodeURIComponent(OWNER)}`))).toEqual([sid(3)]);
    expect(uploadedLocalProofIds(OWNER, local.sessions)).toEqual([sid(1), sid(2)]);

    await flushProofSync(OWNER); // storage has room again: recorded, then sent
    expect(JSON.parse(localStorage.getItem(recheckKey))).toEqual([sid(3)]);
    expect(mockUpload).toHaveBeenCalledTimes(1);
  });

  it('never a session id the bucket would refuse', async () => {
    signIn(sid(1));
    await flushProofSync(OWNER);
    saveProof('legacy-session', jpeg());
    expect(uploadedLocalProofIds(OWNER, sessions(sid(1), 'legacy-session'))).toEqual([]);
  });
});

describe('what an old icon must not be removed with (BUG-118 "check sync")', () => {
  it('counts every photo not surely uploaded: never queued yet, waiting, or not sendable as is', async () => {
    signIn(sid(1), sid(2), sid(3));
    saveProof(sid(1), jpeg());
    saveProof(sid(2), jpeg());
    expect(photosNotSurelyUploaded(OWNER, local.sessions)).toBe(2); // before the first sync queued them
    await flushProofSync(OWNER);
    expect(photosNotSurelyUploaded(OWNER, local.sessions)).toBe(0);
    saveProof(sid(3), png);
    queueProofUpload(OWNER, sid(2));
    expect(photosNotSurelyUploaded(OWNER, local.sessions)).toBe(2);
  });
});

describe('sign-out', () => {
  it('drops the local copies surely in the cloud and the downloaded ones; keeps the rest', async () => {
    signIn(sid(1), sid(2));
    saveProof(sid(1), jpeg());
    saveProof(sid(2), jpeg());
    saveProof(sid(9), jpeg());
    await flushProofSync(OWNER);
    queueProofUpload(OWNER, sid(2)); // taken again offline, say: waiting
    expect(dropUploadedLocalProofs(OWNER, local.sessions)).toBe(1);
    expect([has(sid(1)), has(sid(2)), has(sid(9))]).toEqual([false, true, true]);
    expect(clearCloudProofs).toHaveBeenCalledWith(OWNER);
  });
});

describe('sign-out during an account switch', () => {
  const OTHER = '22222222-2222-4222-8222-222222222222';

  it('checks the photos against the account whose sessions they are, not the newly authenticated one', async () => {
    // Account B is fully backed up here (marker set, empty queue).
    auth.userId = OTHER;
    local.user = { id: OTHER };
    local.sessions = [];
    await flushProofSync(OTHER);
    // A's photo was never queued (A's backfill has not run).
    saveProof(sid(1), jpeg());
    // The session is B already; the sessions in memory are still A's.
    const dropped = signOutProofCleanup({ authOwnerId: OTHER, sessionsOwnerId: OWNER, sessions: sessions(sid(1)) });
    expect(dropped).toBe(0);
    expect(has(sid(1))).toBe(true);
    expect(clearCloudProofs).toHaveBeenCalledWith(OWNER);
    expect(clearCloudProofs).toHaveBeenCalledWith(OTHER);
  });

  it('the usual sign-out: one account, its uploaded photos go', async () => {
    signIn(sid(1));
    saveProof(sid(1), jpeg());
    await flushProofSync(OWNER);
    expect(signOutProofCleanup({ authOwnerId: OWNER, sessionsOwnerId: OWNER, sessions: local.sessions })).toBe(1);
    expect(has(sid(1))).toBe(false);
  });
});

describe('settings: clear this device\'s photos', () => {
  it('signed in, before the first sync queued anything: nothing is cleared (not surely uploaded)', () => {
    signIn(sid(1), sid(2));
    saveProof(sid(1), jpeg());
    saveProof(sid(2), jpeg());
    // Opened offline on the new version: the queue is empty, but nothing was sent.
    expect(clearDeviceProofs(OWNER, local.sessions, { signedIn: true })).toEqual({ cleared: 0, kept: 2 });
    expect([has(sid(1)), has(sid(2))]).toEqual([true, true]);
    expect(clearCloudProofs).toHaveBeenCalledWith(OWNER); // the downloaded copies still go
  });

  it('signed in: this account\'s photos surely in the cloud; those waiting stay; the selection stays', async () => {
    signIn(sid(1), sid(2));
    saveProof(sid(1), jpeg());
    saveProof(sid(2), jpeg());
    saveProof(sid(9), jpeg());
    await flushProofSync(OWNER); // the backfill ran and sent both
    queueProofUpload(OWNER, sid(2)); // say, waiting again
    setAchievementPhotoSelection(OWNER, sid(1));
    expect(clearDeviceProofs(OWNER, local.sessions, { signedIn: true })).toEqual({ cleared: 1, kept: 1 });
    expect([has(sid(1)), has(sid(2)), has(sid(9))]).toEqual([false, true, true]);
    expect(getAchievementPhotoSelection(OWNER)).toBe(sid(1)); // shown from the cloud
    expect(clearCloudProofs).toHaveBeenCalledWith(OWNER);
  });

  it('an account seen as a guest (its stored session gone) keeps the photos still waiting to upload', () => {
    saveProof(sid(1), jpeg());
    saveProof(sid(2), jpeg());
    queueProofUpload(OWNER, sid(2));
    expect(clearDeviceProofs(OWNER, sessions(sid(1), sid(2)), { signedIn: false })).toEqual({ cleared: 1, kept: 1 });
    expect([has(sid(1)), has(sid(2))]).toEqual([false, true]);
  });

  it('a guest: the guest\'s photos (no cloud copy) and the Personal Space selection', () => {
    saveProof(sid(1), jpeg());
    saveProof(sid(9), jpeg());
    setAchievementPhotoSelection('guest-1', sid(1));
    expect(clearDeviceProofs('guest-1', sessions(sid(1)), { signedIn: false })).toEqual({ cleared: 1, kept: 0 });
    expect([has(sid(1)), has(sid(9))]).toEqual([false, true]);
    expect(getAchievementPhotoSelection('guest-1')).toBeNull();
    expect(clearCloudProofs).not.toHaveBeenCalled();
  });
});

describe('settings: delete all proof photos', () => {
  const names = count => Array.from({ length: count }, (_, i) => ({ name: `${sid(100 + i)}.jpg`, id: `obj-${i}` }));

  it('deletes this account\'s photos here (waiting ones too), the selection, the downloads and the whole cloud folder', async () => {
    signIn(sid(1), sid(2));
    saveProof(sid(1), jpeg());
    saveProof(sid(2), jpeg());
    saveProof(sid(9), jpeg());
    queueProofUpload(OWNER, sid(2));
    setAchievementPhotoSelection(OWNER, sid(1));
    mockList
      .mockResolvedValueOnce({ data: names(100), error: null })
      .mockResolvedValueOnce({ data: [...names(103).slice(100), { name: 'folder', id: null }], error: null });

    const result = await deleteAllProofs(OWNER, local.sessions);

    expect(result).toEqual({ ok: true, local: 2, cloud: 103 });
    expect([has(sid(1)), has(sid(2)), has(sid(9))]).toEqual([false, false, true]);
    expect(getAchievementPhotoSelection(OWNER)).toBeNull();
    expect(clearCloudProofs).toHaveBeenCalledWith(OWNER);
    expect(mockList).toHaveBeenNthCalledWith(1, OWNER, expect.objectContaining({ limit: 100, offset: 0 }));
    expect(mockList).toHaveBeenNthCalledWith(2, OWNER, expect.objectContaining({ limit: 100, offset: 100 }));
    const removed = mockRemove.mock.calls.flatMap(call => call[0]);
    expect(removed).toHaveLength(103);
    expect(removed[0]).toBe(`${OWNER}/${sid(100)}.jpg`);
    expect(removed.every(path => path.startsWith(`${OWNER}/`))).toBe(true);
    // The queued upload found no photo and left the queue (nothing re-uploaded).
    expect(mockUpload).not.toHaveBeenCalled();
    // Downloaded copies are cleared again once the cloud is empty (a row shown
    // meanwhile may have fetched one back).
    expect(clearCloudProofs).toHaveBeenCalledTimes(2);
  });

  it('empties the cloud folder even when this device\'s cache never answers', async () => {
    signIn(sid(1));
    clearCloudProofs.mockImplementationOnce(() => new Promise(() => {})); // IndexedDB hangs
    mockList.mockResolvedValueOnce({ data: names(1), error: null });
    expect(await deleteAllProofs(OWNER, local.sessions)).toEqual({ ok: true, local: 0, cloud: 1 });
  });

  it('reports a cloud folder it could not empty (offline): pressing again retries', async () => {
    signIn(sid(1));
    saveProof(sid(1), jpeg());
    mockList.mockResolvedValueOnce({ data: null, error: { message: 'Failed to fetch' } });
    expect(await deleteAllProofs(OWNER, local.sessions)).toEqual({ ok: false, local: 1, cloud: 0 });
    mockList.mockResolvedValueOnce({ data: names(2), error: null });
    expect(await deleteAllProofs(OWNER, local.sessions)).toEqual({ ok: true, local: 0, cloud: 2 });
  });

  it('touches no cloud folder unless this account is the one signed in', async () => {
    signIn(sid(1));
    auth.userId = '22222222-2222-4222-8222-222222222222';
    expect((await deleteAllProofs(OWNER, local.sessions)).ok).toBe(false);
    expect(mockList).not.toHaveBeenCalled();
    expect(mockRemove).not.toHaveBeenCalled();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// TEST-053: the remaining paths
// ═══════════════════════════════════════════════════════════════════════════════

describe('TEST-053: storage that refuses, odd input, and a cloud that answers oddly', () => {
  const BACKFILL_KEY = `orbit_proofsync_backfilled:${OWNER}`;
  const names = count => Array.from({ length: count }, (_, i) => ({ name: `${sid(100 + i)}.jpg` }));

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sessions that are not a list, or rows without an id, are no photos', () => {
    saveProof(sid(1), jpeg(1000));
    expect(accountProofStats(null)).toEqual({ count: 0, kb: 0 });
    expect(accountProofStats({ id: sid(1) })).toEqual({ count: 0, kb: 0 });
    expect(accountProofStats([null, {}, { id: null }, { id: sid(1) }, { id: sid(1) }])).toEqual({ count: 1, kb: 1 });
  });

  it('the size limit counts the decoded bytes, padding included (a photo of exactly the limit is sent as is)', async () => {
    // jpeg(n) decodes to n + 3 bytes: 204 799 ends in "==", 204 800 in "=", 204 801 in neither.
    const sizes = [204_799, 204_800, 204_801];
    signIn(sid(1), sid(2), sid(3));
    sizes.forEach((size, i) => saveProof(sid(i + 1), jpeg(size - 3)));
    expect(sizes.map((_, i) => getProof(sid(i + 1)).match(/=*$/)[0].length)).toEqual([2, 1, 0]);

    await flushProofSync(OWNER);

    expect(uploadedLocalProofIds(OWNER, local.sessions)).toEqual([sid(1), sid(2)]);
  });

  it('a backfill marker that cannot be read counts as not done: nothing is surely uploaded', async () => {
    signIn(sid(1));
    saveProof(sid(1), jpeg());
    await flushProofSync(OWNER);
    expect(uploadedLocalProofIds(OWNER, local.sessions)).toEqual([sid(1)]);

    const getItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (key) {
      if (key === BACKFILL_KEY) throw new DOMException('denied', 'SecurityError');
      return getItem.call(this, key);
    });

    expect(uploadedLocalProofIds(OWNER, local.sessions)).toEqual([]);
    expect(dropUploadedLocalProofs(OWNER, local.sessions)).toBe(0);
    expect(has(sid(1))).toBe(true);
  });

  it('a photo storage will not remove is kept and counted as kept, never as cleared or dropped', async () => {
    signIn(sid(1));
    saveProof(sid(1), jpeg());
    await flushProofSync(OWNER);
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });

    expect(dropUploadedLocalProofs(OWNER, local.sessions)).toBe(0);
    expect(clearDeviceProofs(OWNER, local.sessions, { signedIn: true })).toEqual({ cleared: 0, kept: 1 });
    expect(has(sid(1))).toBe(true);
  });

  it('no account at all (before setup): its photos are cleared, no cloud copy or selection is touched', () => {
    saveProof(sid(1), jpeg());
    setAchievementPhotoSelection('guest-1', sid(1));

    expect(dropUploadedLocalProofs(null, sessions(sid(1)))).toBe(0);
    expect(clearDeviceProofs(null, sessions(sid(1)), { signedIn: true })).toEqual({ cleared: 1, kept: 0 });
    expect(has(sid(1))).toBe(false);
    expect(clearCloudProofs).not.toHaveBeenCalled();
    expect(getAchievementPhotoSelection('guest-1')).toBe(sid(1));
  });

  it('delete all, with no account: nothing is touched', async () => {
    saveProof(sid(1), jpeg());
    expect(await deleteAllProofs(null, sessions(sid(1)))).toEqual({ ok: false, local: 0, cloud: 0 });
    expect(has(sid(1))).toBe(true);
    expect(clearCloudProofs).not.toHaveBeenCalled();
    expect(mockList).not.toHaveBeenCalled();
  });

  it.each([
    ['the session cannot be read', async () => { throw new Error('offline'); }],
    ['the session answer has no data', async () => ({})],
  ])('delete all, when %s: never throws; the local photos go, the cloud folder is not touched', async (_, answer) => {
    signIn(sid(1));
    saveProof(sid(1), jpeg());
    const original = supabase.auth.getSession.getMockImplementation();
    supabase.auth.getSession.mockImplementation(answer);
    try {
      expect(await deleteAllProofs(OWNER, local.sessions)).toEqual({ ok: false, local: 1, cloud: 0 });
    } finally {
      supabase.auth.getSession.mockImplementation(original);
    }
    expect(mockList).not.toHaveBeenCalled();
  });

  it('delete all, when the listing answers without a list: reported, nothing removed', async () => {
    signIn(sid(1));
    mockList.mockResolvedValueOnce({ data: null, error: null });
    expect(await deleteAllProofs(OWNER, local.sessions)).toEqual({ ok: false, local: 0, cloud: 0 });
    expect(mockRemove).not.toHaveBeenCalled();
  });

  it('delete all, when a later batch is refused: what went is counted, the rest is reported', async () => {
    signIn(sid(1));
    mockList
      .mockResolvedValueOnce({ data: names(100), error: null })
      .mockResolvedValueOnce({ data: names(150).slice(100), error: null });
    mockRemove
      .mockResolvedValueOnce({ data: [], error: null })
      .mockResolvedValueOnce({ data: null, error: { message: 'refused' } });

    expect(await deleteAllProofs(OWNER, local.sessions)).toEqual({ ok: false, local: 0, cloud: 100 });
    expect(mockRemove).toHaveBeenCalledTimes(2);
    // The copies downloaded meanwhile are not cleared a second time: the folder was not emptied.
    expect(clearCloudProofs).toHaveBeenCalledTimes(1);
  });
});
