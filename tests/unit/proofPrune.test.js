// @vitest-environment jsdom
/**
 * HW-112E: after "delete all proof photos" on another device, this device lets
 * go of the photos the cloud no longer has: only the ones surely uploaded (the
 * sign-out test), only once the account is shown to read as itself, and the
 * downloaded copies. Uses the real proofSync.js / proofLocal.js / proofStore.js,
 * so "surely uploaded" is the real one.
 */

/* global btoa, DOMException -- jsdom provides them */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const OWNER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const sid = n => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;

const auth = vi.hoisted(() => ({ userId: null, sequence: null }));
const local = vi.hoisted(() => ({ user: null, sessions: [] }));
const cloud = vi.hoisted(() => ({
  objects: [],          // { name, created_at } in upload order
  clock: 0,
  listCalls: [],
  listAnswer: null,     // answered as is (an error, no list)
  searchAnswer: null,   // answered as is to a search for one photo
  afterRead: null,      // runs after a listing read the folder, before it answers
  profileReads: [],
  profileAnswer: null,  // answered as is instead of the own row
  duringProof: null,    // runs while the proof is read, before it answers
}));
const proofCloud = vi.hoisted(() => ({
  clearCloudProofs: vi.fn(async () => {}),
  shown: new Set(),
}));

vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => {
        const id = auth.sequence?.length ? auth.sequence.shift() : auth.userId;
        return { data: { session: id ? { user: { id } } : null } };
      }),
    },
    storage: {
      from: vi.fn(() => ({
        upload: vi.fn(async path => {
          cloud.clock += 1;
          cloud.objects.push({ name: path.split('/')[1], created_at: new Date(Date.UTC(2026, 11, 1, 0, 0, cloud.clock)).toISOString() });
          return { data: {}, error: null };
        }),
        remove: vi.fn(async () => ({ data: [], error: null })),
        list: vi.fn(async (folder, options) => {
          cloud.listCalls.push({ folder, ...options });
          if (options.search && cloud.searchAnswer) return cloud.searchAnswer;
          if (cloud.listAnswer) return cloud.listAnswer;
          const byName = options.sortBy?.column === 'name' || options.search;
          // storage-api's search: the names that start with it, ignoring case
          const found = options.search
            ? cloud.objects.filter(object => object.name.toLowerCase().startsWith(options.search.toLowerCase()))
            : cloud.objects;
          const sorted = byName
            ? [...found].sort((a, b) => a.name.localeCompare(b.name))
            : [...found].sort((a, b) => a.created_at.localeCompare(b.created_at));
          const answer = { data: sorted.slice(options.offset, options.offset + options.limit), error: null };
          const after = cloud.afterRead;
          cloud.afterRead = null;
          if (after) await after(options);
          return answer;
        }),
      })),
    },
    from: vi.fn(table => {
      const read = { table, filters: {} };
      const chain = {
        select: columns => { read.columns = columns; return chain; },
        eq: (column, value) => { read.filters[column] = value; return chain; },
        maybeSingle: async () => {
          cloud.profileReads.push(read);
          const during = cloud.duringProof;
          cloud.duringProof = null;
          if (during) await during();
          if (cloud.profileAnswer) return cloud.profileAnswer;
          // RLS: only the signed-in user's own row, found by its key.
          const own = auth.userId && read.filters.user_id === auth.userId;
          return { data: own ? { user_id: auth.userId } : null, error: null };
        },
      };
      return chain;
    }),
  },
}));
vi.mock('../../pwa/js/storage.js', () => ({
  storage: { getUser: () => local.user, getSessions: () => local.sessions },
}));
vi.mock('../../pwa/js/platform/sessionDeletionLog.js', () => ({ getDeletedSessionIds: () => [] }));
vi.mock('../../pwa/js/platform/proofCloud.js', () => ({
  clearCloudProofs: proofCloud.clearCloudProofs,
  cloudProofUrl: (ownerId, sessionId) => (proofCloud.shown.has(`${ownerId}/${sessionId}`) ? 'blob:shown' : null),
}));

import { flushProofSync, queueProofUpload } from '../../pwa/js/platform/proofSync.js';
import { pruneDeletedCloudProofs } from '../../pwa/js/platform/proofPrune.js';
import { getAchievementPhotoSelection, getProof, saveProof, setAchievementPhotoSelection } from '../../pwa/js/platform/proofStore.js';

const jpeg = (bytes = 8) => `data:image/jpeg;base64,${btoa('\xff\xd8\xff' + 'x'.repeat(bytes))}`;
const png = 'data:image/png;base64,iVBORw0KGgo=';
const has = sessionId => getProof(sessionId) !== null;
const pendingKey = `yoyo_sessionSyncPending:${encodeURIComponent(OWNER)}`;
const oldestKey = `orbit_proofprune_oldest:${encodeURIComponent(OWNER)}`;
const clearedKey = `orbit_proofprune_cleared:${encodeURIComponent(OWNER)}`;
const fullLists = () => cloud.listCalls.filter(call => call.sortBy?.column === 'name' && !call.search);
const searches = () => cloud.listCalls.filter(call => call.search).map(call => call.search);
const prune = () => pruneDeletedCloudProofs(OWNER, { sessions: local.sessions });

function signIn(...ids) {
  auth.userId = OWNER;
  local.user = { id: OWNER };
  local.sessions = ids.map(id => ({ id }));
}

/** This device took photos for these sessions and the sync sent them. */
async function uploaded(...ids) {
  for (const id of ids) saveProof(id, jpeg());
  await flushProofSync(OWNER);
}

/** Another device pressed "delete all proof photos". */
function deleteAllElsewhere() {
  cloud.objects = [];
}

/** Another device uploaded a photo. */
function uploadedElsewhere(id) {
  cloud.clock += 1;
  cloud.objects.push({ name: `${id}.jpg`, created_at: new Date(Date.UTC(2026, 11, 1, 0, 0, cloud.clock)).toISOString() });
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  auth.userId = null;
  auth.sequence = null;
  local.user = null;
  local.sessions = [];
  cloud.objects = [];
  cloud.clock = 0;
  cloud.listCalls = [];
  cloud.listAnswer = null;
  cloud.searchAnswer = null;
  cloud.afterRead = null;
  cloud.profileReads = [];
  cloud.profileAnswer = null;
  cloud.duringProof = null;
  proofCloud.shown = new Set();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('nothing changed in the cloud', () => {
  it('one small request (the oldest photo); no full listing, no clearing, no proof read', async () => {
    signIn(sid(1), sid(2));
    await uploaded(sid(1), sid(2));
    await prune(); // the first run after the update compares once
    cloud.listCalls = [];
    proofCloud.clearCloudProofs.mockClear();

    expect(await prune()).toEqual({ repaint: false, dropped: 0 });
    expect(cloud.listCalls).toEqual([
      { folder: OWNER, limit: 1, offset: 0, sortBy: { column: 'created_at', order: 'asc' } },
    ]);
    expect(proofCloud.clearCloudProofs).not.toHaveBeenCalled();
    expect(cloud.profileReads).toEqual([]);
    expect([has(sid(1)), has(sid(2))]).toEqual([true, true]);
  });

  it('the first run after the update compares once and keeps every photo still in the cloud', async () => {
    signIn(sid(1), sid(2));
    await uploaded(sid(1), sid(2));
    expect(await prune()).toEqual({ repaint: false, dropped: 0 });
    expect(fullLists()).toHaveLength(1);
    expect([has(sid(1)), has(sid(2))]).toEqual([true, true]);
    expect(localStorage.getItem(oldestKey)).not.toBeNull();
  });
});

describe('"delete all" on another device', () => {
  it('the folder is empty: this device\'s surely uploaded photos go, and the downloaded copies', async () => {
    signIn(sid(1), sid(2), sid(3), sid(4), sid(5), sid(6));
    await uploaded(sid(1), sid(2));
    await prune();
    // Not surely uploaded, so kept: waiting to upload; session not on the server
    // yet; never sendable as is (an older PNG, an oversized photo).
    saveProof(sid(3), jpeg());
    queueProofUpload(OWNER, sid(3));
    saveProof(sid(4), jpeg());
    localStorage.setItem(pendingKey, JSON.stringify({ ownerId: OWNER, value: [{ id: sid(4) }] }));
    saveProof(sid(5), png);
    saveProof(sid(6), jpeg(210 * 1024));

    deleteAllElsewhere();
    expect(await prune()).toEqual({ repaint: true, dropped: 2 });
    expect([1, 2, 3, 4, 5, 6].map(n => has(sid(n)))).toEqual([false, false, true, true, true, true]);
    expect(proofCloud.clearCloudProofs).toHaveBeenCalledWith(OWNER);
    // An empty folder needs no full listing.
    expect(fullLists()).toHaveLength(1); // the first run's
  });

  it('the proof reads the own profile row by its key, user_id (profiles has no id column)', async () => {
    signIn(sid(1));
    await uploaded(sid(1));
    deleteAllElsewhere();
    await prune();
    expect(cloud.profileReads).toEqual([
      { table: 'profiles', columns: 'user_id', filters: { user_id: OWNER } },
    ]);
  });

  it('#421 review P2-2: an "empty" record, then this device\'s own upload, then "delete all" again: still cleared', async () => {
    signIn(sid(1));
    await prune(); // empty folder, nothing here: recorded as empty
    expect(localStorage.getItem(oldestKey)).toBe('empty');
    await uploaded(sid(1)); // sent when saved, not by a sync: the record stays "empty"
    deleteAllElsewhere();   // empty again, the same as the record
    expect(await prune()).toEqual({ repaint: true, dropped: 1 });
    expect(has(sid(1))).toBe(false);
  });

  it('new photos arrived after the delete: the oldest one changed, so the folder is compared', async () => {
    signIn(sid(1), sid(2), sid(3));
    await uploaded(sid(1), sid(2));
    await prune();
    deleteAllElsewhere();
    uploadedElsewhere(sid(3)); // taken on the other device afterwards
    expect(await prune()).toEqual({ repaint: true, dropped: 2 });
    expect([has(sid(1)), has(sid(2))]).toEqual([false, false]);
    expect(fullLists()).toHaveLength(2);
  });

  it('a whole folder is read page by page: a photo on a later page stays', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => sid(i + 1));
    signIn(...ids);
    await uploaded(sid(150));
    for (const id of ids.slice(0, 149)) uploadedElsewhere(id);
    await prune();
    expect(fullLists().map(call => call.offset)).toEqual([0, 100]);
    expect(has(sid(150))).toBe(true);
  });

  it('only photos missing from the cloud go; the others stay', async () => {
    signIn(sid(1), sid(2), sid(3));
    await uploaded(sid(1), sid(2), sid(3));
    await prune();
    // The oldest photo's session was deleted on another device.
    cloud.objects = cloud.objects.filter(object => object.name !== `${sid(1)}.jpg`);
    expect(await prune()).toEqual({ repaint: true, dropped: 1 });
    expect([has(sid(1)), has(sid(2)), has(sid(3))]).toEqual([false, true, true]);
  });

  it('a photo whose upload completes during the full listing is not removed (candidates are taken first)', async () => {
    signIn(sid(1), sid(2));
    await uploaded(sid(1));
    await prune();
    saveProof(sid(2), jpeg());
    queueProofUpload(OWNER, sid(2)); // still waiting when the run starts
    deleteAllElsewhere();
    uploadedElsewhere(sid(9));       // the folder is not empty: a full listing runs
    let fullListing = false;
    cloud.afterRead = async () => {
      // Not the detection request: wait for the full listing.
      cloud.afterRead = async () => {
        fullListing = true;
        await flushProofSync(OWNER); // sid(2) goes up after the listing read the folder
      };
    };
    await prune();
    expect(fullListing).toBe(true);
    expect(has(sid(1))).toBe(false);
    expect(has(sid(2))).toBe(true);
  });

  it('#421 review: a photo whose upload completes during the detection request (empty answer) is not removed', async () => {
    signIn(sid(1), sid(2));
    await uploaded(sid(1));
    await prune();
    saveProof(sid(2), jpeg());
    queueProofUpload(OWNER, sid(2));
    deleteAllElsewhere();
    cloud.afterRead = () => flushProofSync(OWNER); // up after the folder read empty
    expect(await prune()).toEqual({ repaint: true, dropped: 1 });
    expect(has(sid(1))).toBe(false);
    expect(has(sid(2))).toBe(true);
  });
});

describe('nothing is removed unless the account is shown to read as itself', () => {
  async function emptiedWithPhoto() {
    signIn(sid(1));
    await uploaded(sid(1));
    await prune();
    deleteAllElsewhere();
    proofCloud.clearCloudProofs.mockClear();
    const before = localStorage.getItem(oldestKey);
    return before;
  }

  it('its own profile row does not come back (a token gone anonymous: the listing looked empty too)', async () => {
    const before = await emptiedWithPhoto();
    cloud.profileAnswer = { data: null, error: null };
    expect(await prune()).toBeNull();
    expect(has(sid(1))).toBe(true);
    expect(proofCloud.clearCloudProofs).not.toHaveBeenCalled();
    expect(localStorage.getItem(oldestKey)).toBe(before); // nothing recorded: tried again next sync
  });

  it('the proof read fails', async () => {
    await emptiedWithPhoto();
    cloud.profileAnswer = { data: null, error: { message: 'Failed to fetch' } };
    expect(await prune()).toBeNull();
    expect(has(sid(1))).toBe(true);
  });

  it('the signed-in account changed before the proof', async () => {
    await emptiedWithPhoto();
    auth.sequence = [OWNER, OTHER];
    expect(await prune()).toBeNull();
    expect(has(sid(1))).toBe(true);
  });

  it('another account is signed in: no request at all', async () => {
    await emptiedWithPhoto();
    cloud.listCalls = [];
    auth.userId = OTHER;
    expect(await prune()).toBeNull();
    expect(cloud.listCalls).toEqual([]);
    expect(has(sid(1))).toBe(true);
  });

  it('a listing error, or an answer without a list: nothing removed, nothing recorded', async () => {
    const before = await emptiedWithPhoto();
    cloud.listAnswer = { data: null, error: { message: 'Failed to fetch' } };
    expect(await prune()).toBeNull();
    cloud.listAnswer = { data: undefined, error: null };
    expect(await prune()).toBeNull();
    expect(has(sid(1))).toBe(true);
    expect(localStorage.getItem(oldestKey)).toBe(before);
  });
});

describe('the downloaded copies and the page', () => {
  it('copies on screen ask for a repaint even when no local photo went', async () => {
    signIn(sid(1));
    uploadedElsewhere(sid(1)); // taken on the other device, shown here from the cloud
    await prune();
    proofCloud.shown.add(`${OWNER}/${sid(1)}`);
    deleteAllElsewhere();
    expect(await prune()).toEqual({ repaint: true, dropped: 0 });
    expect(proofCloud.clearCloudProofs).toHaveBeenCalledWith(OWNER);
    expect(cloud.profileReads).toEqual([]); // nothing local to remove: no proof needed
  });

  it('#422 Codex P2: a photo that finished loading while the folder was listed asks for a repaint too', async () => {
    signIn(sid(1));
    uploadedElsewhere(sid(1)); // the first run after the update lists the whole folder
    let listedWhole = false;
    cloud.afterRead = () => {
      cloud.afterRead = () => {
        listedWhole = true;
        proofCloud.shown.add(`${OWNER}/${sid(1)}`); // loaded from this device's cache meanwhile
      };
    };
    expect(await prune()).toEqual({ repaint: true, dropped: 0 });
    expect(listedWhole).toBe(true);
    expect(proofCloud.clearCloudProofs).toHaveBeenCalledWith(OWNER);
  });

  it('#422 review P3: a photo that finished loading while the proof was read asks for a repaint too', async () => {
    signIn(sid(1), sid(2), sid(3));
    uploadedElsewhere(sid(2));
    await prune();
    setAchievementPhotoSelection(OWNER, sid(1)); // its photo is nowhere: the proof is read
    deleteAllElsewhere();
    uploadedElsewhere(sid(3)); // the folder changed: compared
    cloud.duringProof = () => {
      setAchievementPhotoSelection(OWNER, sid(3)); // chosen meanwhile: kept, so no repaint for it
      proofCloud.shown.add(`${OWNER}/${sid(3)}`);   // and its copy finished loading
    };
    expect(await prune()).toEqual({ repaint: true, dropped: 0 });
    expect(cloud.profileReads).toHaveLength(1);
    expect(getAchievementPhotoSelection(OWNER)).toBe(sid(3));
  });

  it('an empty folder with nothing on screen: copies cleared, no repaint', async () => {
    signIn(sid(1));
    expect(await prune()).toEqual({ repaint: false, dropped: 0 });
    expect(proofCloud.clearCloudProofs).toHaveBeenCalledWith(OWNER);
  });
});

describe('#422 Codex P2: another tab of this device', () => {
  // Each tab has its own module instance (its downloaded copies, what it
  // shows), sharing localStorage. Only Date is faked: when each tab started
  // and when each let go of the copies.
  async function anotherTab() {
    vi.resetModules();
    return import('../../pwa/js/platform/proofPrune.js');
  }
  const at = ms => vi.setSystemTime(new Date(Date.UTC(2026, 11, 20, 0, 0, 0, ms)));

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('a tab that let go of copies after a change: the other clears its own and draws again, once', async () => {
    signIn(sid(1), sid(2));
    uploadedElsewhere(sid(2)); // shown in both tabs from the cloud
    await uploaded(sid(1));
    at(1000);
    await prune();
    at(2000);
    const other = await anotherTab(); // open before the change
    const pruneOther = () => other.pruneDeletedCloudProofs(OWNER, { sessions: local.sessions });
    expect(await pruneOther()).toEqual({ repaint: false, dropped: 0 });

    deleteAllElsewhere();
    uploadedElsewhere(sid(9)); // the folder is not empty again
    at(3000);
    expect(await prune()).toEqual({ repaint: true, dropped: 1 });

    at(4000);
    proofCloud.clearCloudProofs.mockClear();
    const listed = fullLists().length;
    // The record already matches: no listing again, but its copies go.
    expect(await pruneOther()).toEqual({ repaint: true, dropped: 0 });
    expect(proofCloud.clearCloudProofs).toHaveBeenCalledWith(OWNER);
    expect(fullLists()).toHaveLength(listed);

    at(5000);
    proofCloud.clearCloudProofs.mockClear();
    expect(await pruneOther()).toEqual({ repaint: false, dropped: 0 });
    expect(proofCloud.clearCloudProofs).not.toHaveBeenCalled();
    // ...and the first tab is not sent back by the other's catching up.
    expect(await prune()).toEqual({ repaint: false, dropped: 0 });
  });

  it('a tab opened after that clear has nothing old to let go of', async () => {
    signIn(sid(1));
    await uploaded(sid(1));
    at(1000);
    await prune();
    deleteAllElsewhere();
    uploadedElsewhere(sid(9));
    at(2000);
    await prune(); // drops sid(1), tells the other tabs
    at(3000);
    const later = await anotherTab();
    proofCloud.clearCloudProofs.mockClear();
    expect(await later.pruneDeletedCloudProofs(OWNER, { sessions: local.sessions })).toEqual({ repaint: false, dropped: 0 });
    expect(proofCloud.clearCloudProofs).not.toHaveBeenCalled();
  });

  it('#422 review P2: two tabs at once (reconnect): the one that ends second draws again too', async () => {
    signIn(sid(1));
    await uploaded(sid(1));
    at(1000);
    await prune();
    at(2000);
    const other = await anotherTab();
    const pruneOther = () => other.pruneDeletedCloudProofs(OWNER, { sessions: local.sessions });
    await pruneOther();

    deleteAllElsewhere();
    at(3000);
    let first = null;
    // This tab's whole run ends while the other tab reads its proof.
    cloud.duringProof = async () => { first = await prune(); };
    expect(await pruneOther()).toEqual({ repaint: true, dropped: 0 });
    expect(first).toEqual({ repaint: true, dropped: 1 });
    expect(has(sid(1))).toBe(false);
    at(4000);
    expect(await pruneOther()).toEqual({ repaint: false, dropped: 0 });
  });

  it('#422 review P2: the other tab\'s clear is read again right before this tab\'s copies go', async () => {
    signIn(sid(1));
    await uploaded(sid(1));
    at(1000);
    await prune();
    at(2000);
    const other = await anotherTab();
    const pruneOther = () => other.pruneDeletedCloudProofs(OWNER, { sessions: local.sessions });
    await pruneOther();

    deleteAllElsewhere();
    uploadedElsewhere(sid(9));
    at(3000);
    // The tabs run side by side: this tab's photo went before the other took
    // its candidates; when it went is written while the other lists the folder.
    localStorage.removeItem(`orbit_proof_${sid(1)}`);
    cloud.afterRead = () => {
      cloud.afterRead = () => localStorage.setItem(clearedKey, String(Date.now()));
    };
    expect(await pruneOther()).toEqual({ repaint: true, dropped: 0 });
  });

  it('#422 review P2: a photo the other tab removed after this one took its candidates still asks for a repaint', async () => {
    signIn(sid(1));
    await uploaded(sid(1));
    at(1000);
    await prune();
    deleteAllElsewhere();
    uploadedElsewhere(sid(9));
    at(2000);
    // Removed by a tab running alongside, which has not yet written when.
    cloud.afterRead = () => {
      cloud.afterRead = () => localStorage.removeItem(`orbit_proof_${sid(1)}`);
    };
    expect(await prune()).toEqual({ repaint: true, dropped: 0 });
  });

  it('an empty folder: the other tab draws again once after this one dropped its photos, not on every sync', async () => {
    signIn(sid(1));
    await uploaded(sid(1));
    at(1000);
    await prune();
    at(2000);
    const other = await anotherTab();
    const pruneOther = () => other.pruneDeletedCloudProofs(OWNER, { sessions: local.sessions });
    await pruneOther();

    deleteAllElsewhere();
    at(3000);
    expect(await prune()).toEqual({ repaint: true, dropped: 1 });
    at(4000);
    // Nothing of its own to drop or on screen, but its page may still show sid(1).
    expect(await pruneOther()).toEqual({ repaint: true, dropped: 0 });
    at(5000);
    expect(await prune()).toEqual({ repaint: false, dropped: 0 });
    at(6000);
    expect(await pruneOther()).toEqual({ repaint: false, dropped: 0 });
  });
});

describe('the achievement photo selection', () => {
  it('cleared when its photo is gone (not here, not in the cloud); after the proof', async () => {
    signIn(sid(1));
    uploadedElsewhere(sid(1));
    setAchievementPhotoSelection(OWNER, sid(1));
    await prune();
    expect(getAchievementPhotoSelection(OWNER)).toBe(sid(1));
    deleteAllElsewhere();
    expect(await prune()).toEqual({ repaint: true, dropped: 0 });
    expect(getAchievementPhotoSelection(OWNER)).toBeNull();
    expect(cloud.profileReads).toHaveLength(1);
    expect(searches()).toEqual([]); // an empty folder was not read page by page (BUG-266)
  });

  it('kept while this device still has the photo (waiting to upload)', async () => {
    signIn(sid(1));
    saveProof(sid(1), jpeg());
    queueProofUpload(OWNER, sid(1));
    setAchievementPhotoSelection(OWNER, sid(1));
    await prune();
    expect(getAchievementPhotoSelection(OWNER)).toBe(sid(1));
  });

  it('kept when the proof fails', async () => {
    signIn(sid(1));
    setAchievementPhotoSelection(OWNER, sid(1));
    cloud.profileAnswer = { data: null, error: null };
    expect(await prune()).toBeNull();
    expect(getAchievementPhotoSelection(OWNER)).toBe(sid(1));
  });

  it('#422 Codex P2: cleared when its photo is one of this device\'s photos that go, and stays cleared', async () => {
    signIn(sid(1), sid(2));
    await uploaded(sid(1));
    setAchievementPhotoSelection(OWNER, sid(1));
    await prune(); // in the cloud: kept
    expect(getAchievementPhotoSelection(OWNER)).toBe(sid(1));
    deleteAllElsewhere();
    uploadedElsewhere(sid(2)); // not empty: the record is kept and later syncs stop early
    expect(await prune()).toEqual({ repaint: true, dropped: 1 });
    expect(has(sid(1))).toBe(false);
    expect(getAchievementPhotoSelection(OWNER)).toBeNull();
    expect(await prune()).toEqual({ repaint: false, dropped: 0 });
    expect(fullLists()).toHaveLength(2);
    expect(searches()).toEqual([sid(1)]); // looked for once before it went (BUG-266)
  });

  it('kept when its photo was to go but this device keeps it (queued again meanwhile)', async () => {
    signIn(sid(1));
    await uploaded(sid(1));
    setAchievementPhotoSelection(OWNER, sid(1));
    await prune();
    deleteAllElsewhere();
    cloud.afterRead = () => queueProofUpload(OWNER, sid(1)); // after the candidates were taken
    // It was found gone from the cloud, so one repaint is asked for (harmless).
    expect(await prune()).toEqual({ repaint: true, dropped: 0 });
    expect(has(sid(1))).toBe(true);
    expect(getAchievementPhotoSelection(OWNER)).toBe(sid(1));
  });

  it('a selection changed while the proof was read is kept', async () => {
    signIn(sid(1), sid(2));
    await uploaded(sid(2));
    setAchievementPhotoSelection(OWNER, sid(1)); // its photo is nowhere
    cloud.duringProof = () => setAchievementPhotoSelection(OWNER, sid(2));
    await prune();
    expect(cloud.profileReads).toHaveLength(1);
    expect(getAchievementPhotoSelection(OWNER)).toBe(sid(2));
  });
});

describe('BUG-266: a photo the page-by-page listing missed', () => {
  // 150 photos in the folder: a page holds 100, so sid(101) opens the second
  // page. Another device deletes sid(1) while the first page is read, and the
  // second page (offset 100) then starts at sid(102).
  function deleteOneWhileTheFirstPageIsRead() {
    cloud.afterRead = () => {
      // not the detection request: the full listing's first page
      cloud.afterRead = () => {
        cloud.objects = cloud.objects.filter(object => object.name !== `${sid(1)}.jpg`);
      };
    };
  }
  const listedIds = () => fullLists().map(call => call.offset);

  it('the selection whose photo is only in the cloud is looked for and kept', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => sid(i + 1));
    signIn(...ids);
    for (const id of ids) uploadedElsewhere(id);
    setAchievementPhotoSelection(OWNER, sid(101));
    deleteOneWhileTheFirstPageIsRead();
    await prune();
    expect(listedIds()).toEqual([0, 100]);
    expect(searches()).toEqual([sid(101)]);
    expect(getAchievementPhotoSelection(OWNER)).toBe(sid(101));
    expect(cloud.profileReads).toEqual([]); // nothing goes: no proof
  });

  it('a selected photo of this device that the listing missed stays on this device too', async () => {
    const ids = Array.from({ length: 150 }, (_, i) => sid(i + 1));
    signIn(...ids);
    await uploaded(sid(101));
    for (const id of ids) if (id !== sid(101)) uploadedElsewhere(id);
    setAchievementPhotoSelection(OWNER, sid(101));
    deleteOneWhileTheFirstPageIsRead();
    expect(await prune()).toEqual({ repaint: false, dropped: 0 });
    expect(has(sid(101))).toBe(true);
    expect(getAchievementPhotoSelection(OWNER)).toBe(sid(101));
  });

  it('looked for only when the selection would go: not when listed, waiting to upload, or the folder is empty', async () => {
    signIn(sid(1), sid(2));
    uploadedElsewhere(sid(1));
    setAchievementPhotoSelection(OWNER, sid(1)); // listed
    await prune();
    saveProof(sid(2), jpeg());
    queueProofUpload(OWNER, sid(2));
    setAchievementPhotoSelection(OWNER, sid(2)); // waiting to upload: kept anyway
    uploadedElsewhere(sid(9));
    cloud.objects = cloud.objects.filter(object => object.name !== `${sid(1)}.jpg`);
    await prune();
    deleteAllElsewhere(); // empty: nothing was read page by page
    await prune();
    expect(fullLists()).toHaveLength(2);
    expect(searches()).toEqual([]);
    expect(getAchievementPhotoSelection(OWNER)).toBe(sid(2));
  });

  it('a selection that is not a session id is never looked for (no photo of this app has its name)', async () => {
    signIn(sid(1));
    uploadedElsewhere(sid(1));
    setAchievementPhotoSelection(OWNER, 'not-a-session');
    await prune();
    expect(searches()).toEqual([]);
    expect(getAchievementPhotoSelection(OWNER)).toBeNull();
  });

  it('only that photo\'s own name counts', async () => {
    signIn(sid(1), sid(2));
    uploadedElsewhere(sid(1));
    cloud.objects.push({ name: `${sid(2)}.jpg.bak`, created_at: '2026-12-02T00:00:00.000Z' });
    setAchievementPhotoSelection(OWNER, sid(2));
    await prune();
    expect(searches()).toEqual([sid(2)]);
    expect(getAchievementPhotoSelection(OWNER)).toBeNull();
  });

  it('a name answered with its folder in front still counts', async () => {
    signIn(sid(1), sid(2));
    uploadedElsewhere(sid(1));
    setAchievementPhotoSelection(OWNER, sid(2));
    cloud.searchAnswer = { data: [{ name: `${OWNER}/${sid(2).toUpperCase()}.jpg` }], error: null };
    await prune();
    expect(getAchievementPhotoSelection(OWNER)).toBe(sid(2));
  });

  it('the search fails: nothing removed, nothing recorded', async () => {
    signIn(sid(1), sid(2));
    await uploaded(sid(2));
    uploadedElsewhere(sid(1));
    setAchievementPhotoSelection(OWNER, sid(2));
    cloud.objects = cloud.objects.filter(object => object.name !== `${sid(2)}.jpg`);
    cloud.searchAnswer = { data: null, error: new Error('search failed') };
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await prune()).toBeNull();
    expect(has(sid(2))).toBe(true);
    expect(getAchievementPhotoSelection(OWNER)).toBe(sid(2));
    expect(localStorage.getItem(oldestKey)).toBeNull();
  });
});

describe('robustness', () => {
  it('a record that cannot be written (storage full) still stops this run from comparing on every sync', async () => {
    signIn(sid(1));
    await uploaded(sid(1));
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (String(key).startsWith('orbit_proofprune_oldest:')) throw new DOMException('full', 'QuotaExceededError');
      return setItem.call(this, key, value);
    });
    await prune();
    await prune();
    expect(fullLists()).toHaveLength(1);
  });

  it('never throws: a session read that fails is a skipped run', async () => {
    signIn(sid(1));
    const { supabase } = await import('../../pwa/js/supabase.js');
    supabase.auth.getSession.mockRejectedValueOnce(new Error('boom'));
    expect(await prune()).toBeNull();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    supabase.storage.from.mockImplementationOnce(() => { throw new Error('boom'); });
    expect(await prune()).toBeNull();
  });

  it('without this account\'s sessions (or an account) nothing runs', async () => {
    signIn(sid(1));
    expect(await pruneDeletedCloudProofs(OWNER, { sessions: null })).toBeNull();
    expect(await pruneDeletedCloudProofs(null, { sessions: [] })).toBeNull();
    expect(cloud.listCalls).toEqual([]);
  });

  it('two calls at once share one run', async () => {
    signIn(sid(1));
    const [a, b] = [prune(), prune()];
    expect(a).toBe(b);
    await a;
    expect(cloud.listCalls.filter(call => call.limit === 1)).toHaveLength(1);
  });
});
