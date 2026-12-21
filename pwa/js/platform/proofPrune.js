// HW-112E: after "delete all proof photos" on another device, this device
// lets go of the photos the cloud no longer has
// (docs/hw-112e-delete-all-other-devices.md).
//
// After each sync, one small request lists the oldest photo in this account's
// cloud folder:
//   - the folder is empty: the downloaded copies go, and so do this device's
//     photos that are surely uploaded (there is nothing in the cloud). This is
//     never compared with what was seen last time: this device's own uploads
//     (sent when a photo is saved, not by a sync) would leave an "empty" record
//     unchanged across a second "delete all";
//   - the oldest photo differs from the one seen last time (or nothing was
//     seen yet): the whole folder is listed; this device's surely uploaded
//     photos missing from it go, and so do the downloaded copies (they are
//     downloaded again when shown);
//   - otherwise nothing happens.
// "Surely uploaded" is the sign-out test (proofLocal.js uploadedLocalProofIds):
// a photo never in the cloud is never one of them. Before any of them goes,
// the account must be shown to read as itself (its own profile row comes
// back): a token gone anonymous makes a Storage listing come back empty with
// no error, the same as "everything was deleted". Photos still waiting to be
// uploaded are not touched: they upload later, as the settings text says.
//
// A module of its own (INFRA-105): app.js imports only this new export; this
// module imports only exports its dependencies already had.

import { supabase } from '../supabase.js';
import { PROOF_BUCKET } from './proofSync.js';
import { dropUploadedLocalProofs, uploadedLocalProofIds } from './proofLocal.js';
import { clearCloudProofs, cloudProofUrl } from './proofCloud.js';
import {
  clearAchievementPhotoSelection,
  getAchievementPhotoSelection,
  getProof,
} from './proofStore.js';

const LIST_PAGE = 100;
const OLDEST_PREFIX = 'orbit_proofprune_oldest:';
const CLEARED_PREFIX = 'orbit_proofprune_cleared:';
const EMPTY = 'empty';
const OBJECT_NAME = /^([0-9a-f-]{36})\.jpg$/i;
const SESSION_ID = /^[0-9a-f-]{36}$/i;

const running = new Map();
// Only a record that could not be stored (storage full): it still stops this
// app run from comparing on every sync.
const unsaved = new Map();

// Tabs of one device share the record and the local photos, not the
// downloaded copies each one holds in memory (proofCloud.js) or what each one
// shows (#422 Codex P2). A tab that lets go of the copies after a change also
// writes when it did (this device's clock, shared by its tabs); another tab
// whose own last clear is older (or that started before it) clears its own and
// draws again at its next sync, even when the record already matches.
const TAB_STARTED = Date.now();
const clearedHere = new Map(); // ownerId → when this tab last let go of them

function oldestKey(ownerId) {
  return `${OLDEST_PREFIX}${encodeURIComponent(String(ownerId))}`;
}

function lastSeen(ownerId) {
  if (unsaved.has(ownerId)) return unsaved.get(ownerId);
  try {
    return localStorage.getItem(oldestKey(ownerId));
  } catch {
    return null;
  }
}

function markSeen(ownerId, marker) {
  try {
    localStorage.setItem(oldestKey(ownerId), marker);
    unsaved.delete(ownerId);
  } catch {
    // kept for this app run only: the next launch compares once more, which is harmless
    unsaved.set(ownerId, marker);
  }
}

function clearedKey(ownerId) {
  return `${CLEARED_PREFIX}${encodeURIComponent(String(ownerId))}`;
}

function clearedInThisTab(ownerId) {
  // A clear in the very millisecond this tab started counts as after it.
  return clearedHere.get(ownerId) ?? TAB_STARTED - 1;
}

function clearedInAnotherTab(ownerId) {
  try {
    const at = Number(localStorage.getItem(clearedKey(ownerId)));
    return Number.isFinite(at) && at > clearedInThisTab(ownerId) ? at : null;
  } catch {
    return null;
  }
}

/** This tab has let go of the account's downloaded copies (and tells the others). */
function clearedCopies(ownerId, { tellOtherTabs, elsewhere }) {
  const now = Date.now();
  clearedHere.set(ownerId, Math.max(now, elsewhere ?? 0));
  if (!tellOtherTabs) return;
  try {
    localStorage.setItem(clearedKey(ownerId), String(now));
  } catch {
    // storage full: other tabs of this device catch up at their own next change
  }
}

async function signedInUserId() {
  try {
    const { data } = await supabase.auth.getSession();
    return data?.session?.user?.id ?? null;
  } catch {
    return null;
  }
}

const sessionIdOf = session => String(session?.id ?? '');

/** The oldest object in the folder (null: empty). Throws on any error. */
async function oldestCloudProof(ownerId) {
  const { data, error } = await supabase.storage
    .from(PROOF_BUCKET)
    .list(ownerId, { limit: 1, offset: 0, sortBy: { column: 'created_at', order: 'asc' } });
  if (error || !Array.isArray(data)) throw error || new Error('list failed');
  return data[0] ?? null;
}

// A changed name or a changed upload time (the same name sent again) both
// count as a change.
const markerOf = object => JSON.stringify([String(object?.name ?? ''), String(object?.created_at ?? '')]);

/** Every session id with a photo in the folder (lower case). Throws on any error. */
async function cloudProofIds(ownerId) {
  const ids = new Set();
  for (let offset = 0; ; offset += LIST_PAGE) {
    const { data, error } = await supabase.storage
      .from(PROOF_BUCKET)
      .list(ownerId, { limit: LIST_PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error || !Array.isArray(data)) throw error || new Error('list failed');
    for (const entry of data) {
      const match = OBJECT_NAME.exec(entry?.name ?? '');
      if (match) ids.add(match[1].toLowerCase());
    }
    if (data.length < LIST_PAGE) return ids;
  }
}

/**
 * Whether the folder holds this one session's photo, by a search on its name
 * (storage-api lists the names that start with it, ignoring case). Throws on
 * any error.
 */
async function cloudHasProof(ownerId, sessionId) {
  const id = String(sessionId).toLowerCase();
  if (!SESSION_ID.test(id)) return false; // never the name of a photo this app uploads
  const { data, error } = await supabase.storage
    .from(PROOF_BUCKET)
    .list(ownerId, { limit: LIST_PAGE, offset: 0, search: id });
  if (error || !Array.isArray(data)) throw error || new Error('list failed');
  // The last part only: before its migration 0063, storage-api could answer a
  // search with names that were not relative to the folder.
  return data.some(entry => {
    const match = OBJECT_NAME.exec(String(entry?.name ?? '').split('/').pop());
    return match?.[1].toLowerCase() === id;
  });
}

/**
 * Whether this client reads as `ownerId` now: its own profile row comes back
 * (profiles' key is user_id; RLS shows a user only their own row), and the
 * signed-in account is still the same.
 */
async function readsAsOwner(ownerId) {
  const { data, error } = await supabase
    .from('profiles')
    .select('user_id')
    .eq('user_id', ownerId)
    .maybeSingle();
  if (error || String(data?.user_id ?? '') !== String(ownerId)) return false;
  return await signedInUserId() === ownerId;
}

/**
 * The achievement photo selection is still `selected`, and its photo is
 * neither on this device nor in the cloud.
 */
function selectionMissing(ownerId, selected, inCloud) {
  return Boolean(selected)
    && getAchievementPhotoSelection(ownerId) === selected
    && !getProof(selected)
    && !inCloud.has(selected.toLowerCase());
}

async function prune(ownerId, sessions) {
  if (await signedInUserId() !== ownerId) return null;

  // Taken before any request (#421 review): a photo whose upload completes
  // after the folder was read is not a candidate, so a read without it (the
  // empty answer included) cannot remove it. Local reads only.
  const candidates = uploadedLocalProofIds(ownerId, sessions);

  const oldest = await oldestCloudProof(ownerId);
  const marker = oldest ? markerOf(oldest) : EMPTY;
  // Another tab of this device let go of photos since this one last did: its
  // page may still show them. Used here, where the record matches and no wait
  // follows; the comparison reads it again before its copies go.
  const elsewhere = clearedInAnotherTab(ownerId);
  if (oldest && lastSeen(ownerId) === marker) {
    if (elsewhere === null) return { repaint: false, dropped: 0 };
    void clearCloudProofs(ownerId);
    clearedCopies(ownerId, { tellOtherTabs: false, elsewhere });
    return { repaint: true, dropped: 0 };
  }

  const inCloud = oldest ? await cloudProofIds(ownerId) : new Set();
  const selected = getAchievementPhotoSelection(ownerId);
  // BUG-266: a folder read page by page misses a photo when another device
  // deletes one from an earlier page in between. Before the listing's word
  // takes the selection away (its photo is not on this device, or is about to
  // go from it), that one photo is looked for: one small request, only then.
  if (oldest && selected && !inCloud.has(selected.toLowerCase())
    && (!getProof(selected) || candidates.includes(selected))
    && await cloudHasProof(ownerId, selected)) {
    inCloud.add(selected.toLowerCase());
  }
  const gone = new Set(candidates.filter(id => !inCloud.has(id.toLowerCase())));
  const selectionWasGone = selectionMissing(ownerId, selected, inCloud);

  if ((gone.size > 0 || selectionWasGone) && !await readsAsOwner(ownerId)) return null;

  // Read right before the copies go, with no wait in between (#422 Codex P2):
  // a photo that finished loading while the folder was listed is on the page
  // too, and its copy goes with the others.
  const shown = sessions.some(session => cloudProofUrl(ownerId, sessionIdOf(session)));
  // Read again here for the same reason (#422 review P2): on reconnect every
  // tab syncs at once, and another tab whose run ended meanwhile let go of
  // photos this page may still show.
  const clearedElsewhere = clearedInAnotherTab(ownerId);
  let dropped = 0;
  if (gone.size > 0) {
    // The sign-out function, on just these sessions: it checks each one again
    // and also lets go of the downloaded copies.
    dropped = dropUploadedLocalProofs(ownerId, sessions.filter(session => gone.has(sessionIdOf(session))));
  } else {
    void clearCloudProofs(ownerId);
  }
  // Asked again once the photos have gone, with no wait in between (#422
  // Codex P2): a selected photo among them was still on this device above.
  // One the drop kept keeps its selection, and so does a selection changed
  // while the proof was read.
  const selectionGone = (selectionWasGone || gone.size > 0)
    && selectionMissing(ownerId, selected, inCloud);
  if (selectionGone) clearAchievementPhotoSelection(ownerId);
  // An empty folder clears on every sync in every tab: the others are told
  // only when this tab let go of something they share.
  clearedCopies(ownerId, {
    tellOtherTabs: Boolean(oldest) || dropped > 0 || selectionGone,
    elsewhere: clearedElsewhere,
  });
  markSeen(ownerId, marker);
  // `gone`, not only `dropped`: a photo of this page that another tab removed
  // first (its run ran alongside this one) is gone from this page too.
  return {
    repaint: gone.size > 0 || shown || selectionGone || clearedElsewhere !== null,
    dropped,
  };
}

/**
 * Let go of this account's photos the cloud no longer has (see above).
 * `sessions` are this account's sessions on this device as stored (with their
 * `_syncPending` flags); without them nothing happens. Never throws.
 * @returns {Promise<{ repaint: boolean, dropped: number } | null>} null:
 *   skipped or stopped (nothing removed, nothing recorded). `repaint`: a photo
 *   on screen (or the achievement photo) may be gone.
 */
export function pruneDeletedCloudProofs(ownerId, { sessions = null } = {}) {
  if (!ownerId || !Array.isArray(sessions)) return Promise.resolve(null);
  if (running.has(ownerId)) return running.get(ownerId);
  const run = prune(ownerId, sessions)
    .catch(error => {
      console.warn('Proof photo prune stopped; nothing removed:', error);
      return null;
    })
    .finally(() => running.delete(ownerId));
  running.set(ownerId, run);
  return run;
}
