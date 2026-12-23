// Data persistence abstraction layer
// Sync reads/writes → localStorage (always available, used as cache)
// Async background sync → Supabase (when authenticated + online)

import { supabase }  from './supabase.js';
import { effectiveToday, mergeSessionsById, uid } from './utils.js';
import { morningAnswerOf } from './energyFromSessions.js';
import { FLAG_DEV_BACKUP, FLAG_SHIELD_PENDING } from './flags.js';
import {
  applyProStatusResponse,
  clearProEntitlementSnapshot,
  getPaidProStateFromSnapshot,
  getTrialEndsAtFromSnapshot,
  isProFromSnapshot,
  isServerProEntitlementEnabled,
} from './platform/proEntitlement.js';
import {
  filterDeletedSessions,
  loadSessionDeletionLog,
  recordSessionDeletionAttempt,
  recordSessionDeletionLocalSettled,
  recordSessionDeletionTargetsApplied,
  recordSessionDeletionRemoteConfirmed,
} from './platform/sessionDeletionLog.js';

const PREFIX = 'yoyo_';
// BUG-133: the manual sync in progress (Settings' button) and the stored
// account it was started for, shared by a second request from that account
// instead of starting another load.
let _manualSync = null;
// Not exported (INFRA-105): app.js listens for the same name.
const STORED_ACCOUNT_CHANGED_EVENT = 'orbit:stored-account-changed';
// The leaderboard caches belong to leaderboardPublic.js (PRO-014E2); sign-out
// clears both, the old key from versions before it included.
const LEADERBOARD_CACHE_KEYS = ['leaderboardCache', 'leaderboardCacheV2'];
const PROFILE_SYNC_PENDING_KEY = 'profileSyncPending';
const ENERGY_SYNC_PENDING_KEY = 'energySyncPending';
// BUG-218 (#353 review): a fresh token each energy save on this device writes
// (any tab), per owner. A pull's own write leaves it, so a pull tells a save
// made here from another pull's write of an older or newer answer.
const ENERGY_SAVED_HERE_KEY = 'energySavedHere';
// BUG-260 (#409 review): likewise for a save that changes the morning state.
const MORNING_ANSWER_SAVED_HERE_KEY = 'morningAnswerSavedHere';
const SESSION_SYNC_PENDING_KEY = 'sessionSyncPending';
const TASK_SYNC_PENDING_KEY = 'taskSyncPending';
// BUG-231: deletes a save could not record in the pending snapshot (see
// rememberTaskTombstones).
const TASK_SYNC_DELETED_KEY = 'taskSyncDeleted';
// BUG-220: what a pull writes to the cache for its account.
const ACCOUNT_CACHE_KEYS = ['user', 'tasks', 'sessions', 'energy'];
const SESSION_SYNC_CUTOVER_KEY = 'sessionSyncCutover:v1.21';

// Mirrors pro_trial_duration() in pwa/db/011_leaderboard_pro.sql. Only the
// `legacy` source needs it — under `server` the trial end comes from the
// projection, so this copy disappears with the legacy path at PRO-014H.
const TRIAL_DURATION_MS = 15 * 24 * 60 * 60 * 1000;

function get(key) {
  try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; }
}
/**
 * Writes to localStorage and reports success instead of throwing.
 *
 * BUG-105: a QuotaExceededError（配額用盡 / Safari 隱私模式）used to propagate
 * into whatever UI handler triggered the write. The morning modal's click
 * handler had no try/catch, so the throw skipped `modal.remove()` and left the
 * user permanently stuck on a modal with no close button. Callers that need to
 * tell the user something went wrong check the return value.
 */
function set(key, val) {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(val));
    return true;
  } catch (err) {
    console.error(`localStorage write failed for "${key}":`, err);
    return false;
  }
}

function remove(key) {
  localStorage.removeItem(PREFIX + key);
}

/** The effective day the Daily Plan belongs to; the default hour matches dayCycle's eToday(). */
function dailyPlanDate() {
  return effectiveToday(get('user')?.newDayHour ?? 5);
}

/**
 * BUG-259: whether the owner's morning state may go up with their profile.
 * Since BUG-257 it is every device's energy base for the day, and the profile
 * goes up whole: a device not asked today yet (the first cached boot of a new
 * day, a tab the browser restores in the background) held an earlier day's
 * answer and wrote it over the one another device gave this morning; the
 * other devices then worked energy out from that base until this one was
 * answered, or, if one of them pushed it back, until the next day.
 *
 * Today's answer is one the stored energy holds today's reset for: set here
 * answering the morning modal (the profile's upload reaches this after its
 * awaits, the reset having run since), or pulled along with the profile of the
 * device that answered. Otherwise the row leaves morning_state out and the
 * server keeps its own (a new row takes the column's default, 'normal').
 * BUG-260 (#408 review): or one this page saved today's reset for, stored or
 * not: with storage full the energy is not stored but still uploaded
 * (saveEnergy), and the answer saved with it must go too.
 */
function holdsTodaysMorningState(ownerId, user) {
  if (!ownerId || (get('user')?.id ?? null) !== ownerId) return false;
  const today = effectiveToday(user?.newDayHour ?? 5);
  return get('energy')?.lastResetDate === today || _resetDateSavedHere.get(ownerId) === today
    || answeredHereToday(ownerId, user, today);
}

/**
 * BUG-263 (#410 review P3-1): this page answered the morning modal today, and
 * the row carries that answer. With nothing storable a pull running at the
 * answer saw no energy saved (BUG-218's token is stored too), wrote the
 * energy (not stored) and forgot this page's reset date (BUG-261); a profile
 * row built after that (an XP event sent first) then left the answer out.
 * Only this page's own answer, of today, unchanged: not a state it pulled.
 */
function answeredHereToday(ownerId, user, today) {
  const record = _morningAnswersSavedHere.get(ownerId);
  return record?.day === today && typeof user?.morningState === 'string'
    && record.morningState === user.morningState;
}

/**
 * BUG-260: ownerId -> the `lastResetDate` of the energy this page last saved
 * for them. BUG-261 (#409 review): forgotten when a pull writes the energy;
 * from then the stored energy says which reset this page holds. Kept, an older
 * reset the pull brought (an older client wrote yesterday's row back) still
 * passed as today's. Set to the pulled date instead, a pull whose writes all
 * failed (storage full) passed with yesterday's user still cached (#410 review).
 */
const _resetDateSavedHere = new Map();

function createPendingSnapshot(ownerId, value) {
  return {
    ownerId,
    value: { ...value },
  };
}

// PRO-014E2: profile snapshots written since is_public stopped riding along
// with the profile push. A snapshot without the marker comes from v1.41.17 or
// earlier, whose push still carried is_public (see loadFromRemote).
const PROFILE_SNAPSHOT_FIELDS = 'pro014e2';

// BUG-207C: profile snapshots written since XP went as events (see
// sendXpEvents): their upload leaves total_xp out. One without the marker was
// written before, and its total holds gains never recorded as events: sent
// once with total_xp, as before; so is one that replaced it before it was
// confirmed (carriesTotalXP), as it holds that total too.
const PROFILE_SNAPSHOT_XP = 'bug207c';

// #378 reviews: one written without it while this page holds events it could
// not store (storage full): its total holds them for a reload, which loses
// them. This page's own uploads of it leave the total out, its events going:
// sent whole each save, it wrote over the other devices' gains, and two in
// flight landed in either order. Each one this page wrote: one that could not
// be stored leaves the one before (the pull sends that).
const _reloadOnlyTotals = new Map();   // ownerId -> Set(snapshot as JSON, see reloadOnlyForm)
// BUG-237 (#397 review): nor the mark of one written over the v1.21 global one.
const reloadOnlyForm = snapshot => JSON.stringify(withoutLegacyOptOut(withoutReplacingMark(snapshot)));

function createProfileSnapshot(ownerId, user, { carriesTotal = false } = {}) {
  const snapshot = { ...createPendingSnapshot(ownerId, user), fields: PROFILE_SNAPSHOT_FIELDS };
  return carriesTotal ? snapshot : { ...snapshot, xp: PROFILE_SNAPSHOT_XP };
}

/** BUG-207C: whether the owner's profile snapshot holds total_xp (see PROFILE_SNAPSHOT_XP). */
function carriesTotalXP(ownerId, snapshot) {
  return Boolean(ownerId) && snapshot?.ownerId === ownerId && snapshot.xp !== PROFILE_SNAPSHOT_XP;
}

/** Whether this page's upload of the owner's snapshot carries total_xp (see _reloadOnlyTotals). */
function uploadsTotalXP(ownerId, snapshot) {
  if (!carriesTotalXP(ownerId, snapshot)) return false;
  return !_reloadOnlyTotals.get(ownerId)?.has(reloadOnlyForm(snapshot));
}

// An unmarked snapshot whose isPublic is false may hold a leaderboard opt-out
// made offline in v1.41.17 or earlier (that version pushed is_public with the
// profile; this one does not). Anything that replaces or pushes such a snapshot
// first moves the opt-out here, so a saveUser() at boot (processYesterdayStreak
// runs before the remote load) cannot drop it. loadFromRemote sends it before
// its pull; an explicit choice in settings (clearLeaderboardOptOutPending)
// supersedes it. Opt-ins are never replayed: the snapshot is a copy of the
// whole user, so isPublic true proves nothing was asked.
const LEADERBOARD_OPT_OUT_PENDING_KEY = 'leaderboardOptOutPending';

/**
 * BUG-227: a snapshot written since that holds such an opt-out, because the
 * key could not be stored when it replaced the one that held it (storage
 * full). Without it, the opt-out was lost with the older snapshot.
 */
const LEGACY_OPT_OUT_FIELD = 'legacyOptOut';

/**
 * BUG-227: the owner made a choice in settings (`clearLeaderboardOptOutPending`):
 * it supersedes every legacy opt-out a snapshot still holds, all made before
 * it. Recorded beside the snapshots, not written into them (#370 Codex
 * review): one being sent stays as it was sent, so that it is cleared once
 * confirmed, and an upload or pull that read it before the choice sees the
 * choice when it ends. In memory when the key cannot be stored, and then
 * stripped from the owner's snapshots (BUG-236), or a reload lost it.
 */
const LEADERBOARD_CHOICE_KEY = 'leaderboardChoiceMade';
const _leaderboardChoicesInMemory = new Set();

const madeLeaderboardChoice = ownerId => _leaderboardChoicesInMemory.has(ownerId)
  || get(ownerSyncPendingKey(LEADERBOARD_CHOICE_KEY, ownerId))?.ownerId === ownerId;

/** Whether the owner's snapshot holds a legacy opt-out (see above) that no choice superseded. */
function holdsLegacyOptOut(ownerId, snapshot) {
  if (!ownerId || snapshot?.ownerId !== ownerId) return false;
  if (madeLeaderboardChoice(ownerId)) return false;
  if (snapshot[LEGACY_OPT_OUT_FIELD] === true) return true;
  return snapshot.fields !== PROFILE_SNAPSHOT_FIELDS && snapshot.value?.isPublic === false;
}

/**
 * BUG-227: owners whose legacy opt-out nothing stored holds any more (a write
 * error, not storage full: see dropOwnersLegacySnapshot). This run's next
 * pull sends it.
 */
const _legacyOptOutsInMemory = new Set();

/** False only when the snapshot holds an opt-out that could not be stored (storage full). */
function keepLegacyLeaderboardOptOut(ownerId, snapshot) {
  if (!holdsLegacyOptOut(ownerId, snapshot)) return true;
  return set(ownerSyncPendingKey(LEADERBOARD_OPT_OUT_PENDING_KEY, ownerId), { ownerId });
}

/** Replace the owner's pending profile snapshot, keeping a legacy opt-out it held. */
function writeProfileSnapshot(ownerId, user) {
  const scopedKey = ownerSyncPendingKey(PROFILE_SYNC_PENDING_KEY, ownerId);
  // BUG-227: one that could not be stored goes on in the new snapshot.
  const optOutKept = !scopedKey || keepLegacyLeaderboardOptOut(ownerId, get(scopedKey));
  // BUG-207C: so does the total of one written before XP went as events.
  const holdsTotal = [scopedKey, PROFILE_SYNC_PENDING_KEY]
    .some(key => key && uploadsTotalXP(ownerId, get(key)));
  // And, for a reload, while this page holds events it could not store.
  const forReload = !holdsTotal && _unstoredXpEvents.has(ownerId);
  const snapshot = createProfileSnapshot(ownerId, user, { carriesTotal: holdsTotal || forReload });
  const pending = optOutKept ? snapshot : { ...snapshot, [LEGACY_OPT_OUT_FIELD]: true };
  if (forReload) {
    if (!_reloadOnlyTotals.has(ownerId)) _reloadOnlyTotals.set(ownerId, new Set());
    _reloadOnlyTotals.get(ownerId).add(reloadOnlyForm(pending));
  }
  return { key: writeOwnerPendingSnapshot(PROFILE_SYNC_PENDING_KEY, ownerId, pending), pending };
}

/** The owner's energy snapshot, replacing a v1.21 global one (BUG-219). */
function writeEnergySnapshot(ownerId, energy) {
  const pending = createPendingSnapshot(ownerId, energy);
  return { key: writeOwnerPendingSnapshot(ENERGY_SYNC_PENDING_KEY, ownerId, pending), pending };
}

/**
 * BUG-237: marks the owner's global snapshot as one a save wrote over the
 * v1.21 one (BUG-228), not the v1.21 one. Unmarked, a confirmation of an
 * older save cleared it: the newer save it held was lost.
 */
const REPLACING_FIELD = 'replacing';

/**
 * BUG-237 (#397 review): with no room for the mark, the save's snapshot is
 * stored unmarked, in the space the older one had; this page then knows it
 * as that save's: baseKey -> the stored snapshot's JSON.
 */
const _replacedUnmarkedHere = new Map();

/**
 * BUG-237 (#397 review): a save here could store its snapshot neither in its
 * own key nor over the global one: the global one is older than that save,
 * whichever it is: baseKey -> its JSON.
 */
const _supersededHere = new Map();

/**
 * Whether the owner's global snapshot is one a save wrote over the v1.21 one,
 * and no save since: the newest save not yet confirmed.
 */
function isReplacingSnapshot(baseKey, legacy) {
  const json = JSON.stringify(legacy);
  if (_supersededHere.get(baseKey) === json) return false;
  return legacy[REPLACING_FIELD] === true || _replacedUnmarkedHere.get(baseKey) === json;
}

/** The snapshot as its save wrote it, without the mark above. */
function withoutReplacingMark(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || !(REPLACING_FIELD in snapshot)) return snapshot;
  const unmarked = { ...snapshot };
  delete unmarked[REPLACING_FIELD];
  return unmarked;
}

/**
 * BUG-219: the owner's v1.21 global profile or energy snapshot (see
 * loadOwnerPendingSnapshot) is older than any snapshot of theirs written since:
 * kept, a pull after the newer one is sent would migrate it and send the older
 * value. It goes once a newer one is stored (#362 review: not before, or with
 * storage full neither would be left), or sent (`settleOwnerPendingSnapshot`).
 * A leaderboard opt-out it held is kept (PRO-014E2). With storage full, its
 * own space is what that needs: it goes first, and comes back only while the
 * opt-out still cannot be stored, the only thing holding it (#362 reviews:
 * kept whole, it was sent later, putting back the older XP, streak and
 * shields; isPublic defaults to false, so most of these hold one).
 */
function dropOwnersLegacySnapshot(baseKey, ownerId, { confirmed } = {}) {
  const legacy = get(baseKey);
  if (!ownerId || legacy?.ownerId !== ownerId) return;
  // BUG-237: one a save wrote over it here (replaceOwnersLegacySnapshot) is
  // that save's, newer than an older save confirmed: it goes once it is sent.
  if (confirmed && isReplacingSnapshot(baseKey, legacy) && !isSnapshotAsSent(legacy, confirmed)) return;
  _replacedUnmarkedHere.delete(baseKey);
  _supersededHere.delete(baseKey);
  if (keepLegacyLeaderboardOptOut(ownerId, legacy)) {
    clearPendingSnapshot(baseKey, legacy);
    return;
  }
  remove(baseKey);
  if (keepLegacyLeaderboardOptOut(ownerId, legacy)) return;
  // BUG-227: put back as the only holder; if even that fails (a write error,
  // not storage full: the space it had is free), this run still sends it.
  if (!set(baseKey, legacy)) _legacyOptOutsInMemory.add(ownerId);
}

/**
 * BUG-228: the owner's newer snapshot could not be stored (storage full). An
 * older global one of theirs, migrated and sent by a later pull, would undo it
 * on the server (after it, if its upload was still on its way; instead of it,
 * if that failed): the newer one takes its place, about its size, keeping an
 * opt-out the older one held.
 */
function replaceOwnersLegacySnapshot(baseKey, ownerId, pending) {
  const legacy = get(baseKey);
  if (!ownerId || legacy?.ownerId !== ownerId) return;
  const optOutKept = keepLegacyLeaderboardOptOut(ownerId, legacy);
  // BUG-237: marked as a save's, not the v1.21 one (dropOwnersLegacySnapshot).
  const replacement = optOutKept ? pending : { ...pending, [LEGACY_OPT_OUT_FIELD]: true };
  if (set(baseKey, { ...replacement, [REPLACING_FIELD]: true })) {
    _replacedUnmarkedHere.delete(baseKey);
  } else if (set(baseKey, replacement)) {
    _replacedUnmarkedHere.set(baseKey, JSON.stringify(replacement));
  } else {
    _supersededHere.set(baseKey, JSON.stringify(legacy));
  }
}

/**
 * BUG-246: the owner's newer snapshot this page could not store (storage
 * full, it is larger) over an older one of theirs, still stored: key ->
 * { stored, pending }. Kept, the older one is sent by a later pull, after the
 * newer one (setting the server back) or instead of it (its upload failed).
 * The pull sends the newer one in its place; either sent, the older one goes
 * (settleUnstoredSnapshot). Only while the stored one is still that one: one
 * written since (another tab) is newer than both, or as new; one that reads
 * as that one again, written since, too (forgetUnstoredSnapshotsWrittenElsewhere).
 */
const _unstoredSnapshots = new Map();

/** Stores the owner's pending snapshot; returns its key. */
function writeOwnerPendingSnapshot(baseKey, ownerId, pending) {
  const key = ownerSyncPendingKey(baseKey, ownerId);
  if (!key) return null;
  _pendingWrittenHere.add(key);   // BUG-238
  const stored = get(key);
  if (set(key, pending)) {
    _unstoredSnapshots.delete(key);
    dropOwnersLegacySnapshot(baseKey, ownerId);
  } else {
    replaceOwnersLegacySnapshot(baseKey, ownerId, pending);
    if (stored?.ownerId === ownerId) _unstoredSnapshots.set(key, { stored, pending });
    else _unstoredSnapshots.delete(key);
  }
  return key;
}

/**
 * BUG-250 (#381 review): another tab wrote one of these keys after this page
 * read the one it recorded: that write is newer than this page's unstored
 * one, even should the key later read as the recorded one again (that tab
 * writing it back, A→B→A): the record goes. Told by the event's old value:
 * the first write since the read moves the key away from the recorded one.
 * One whose new value is the recorded one is a write this page read, its
 * event late; so is one from another value (#382 Codex review: events queued
 * before the read, 3 then 5 with 5 read, dropped it at 3). `key` null, that
 * tab cleared storage: those whose key no longer reads as the recorded one go.
 * Not told apart (#382 review): an A→B→A that tab wrote before this page's
 * read, its events late (the record goes); a clear after the read, then the
 * recorded one written back, the clear's event handled only after that write
 * (it stays: its events read as a clear before the read). Only localStorage's
 * events (as app.js's listeners).
 */
function forgetUnstoredSnapshotsWrittenElsewhere(event) {
  if (!_unstoredSnapshots.size || event.storageArea !== localStorage) return;
  if (event.key === null) {
    for (const [key, unstored] of _unstoredSnapshots) {
      if (!isSnapshotAsSent(get(key), unstored.stored)) _unstoredSnapshots.delete(key);
    }
    return;
  }
  if (typeof event.key !== 'string' || !event.key.startsWith(PREFIX)) return;
  const key = event.key.slice(PREFIX.length);
  const unstored = _unstoredSnapshots.get(key);
  if (!unstored) return;
  const parsed = value => { try { return JSON.parse(value); } catch { return null; } };
  if (isSnapshotAsSent(parsed(event.oldValue), unstored.stored)
    && !isSnapshotAsSent(parsed(event.newValue), unstored.stored)) {
    _unstoredSnapshots.delete(key);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', forgetUnstoredSnapshotsWrittenElsewhere);
}

/** BUG-246: the newer snapshot this page holds in place of the one stored, if any. */
function unstoredInPlaceOf(key, stored) {
  const unstored = key ? _unstoredSnapshots.get(key) : null;
  return unstored && isSnapshotAsSent(stored, unstored.stored) ? unstored.pending : null;
}

/**
 * BUG-238: the order of the owner's profile or energy saves, kept beside the
 * cache and the snapshot (not in them: the cached user and energy are read
 * everywhere). With storage full the cache may take a save the stored
 * snapshot could not (it is larger): BUG-246 sends that one in the stored
 * one's place, but only while this page holds it. After a reload the pull
 * sent the stored one, putting the server and the cache back to the older
 * value. Each save records its mark (later than the ones recorded), and what
 * it wrote, cache and snapshot each, by a fingerprint: so a cache or snapshot
 * written since by anything else (a pull, another version, a local-only
 * write) is not taken for a save's. Fixed size: rewritten, it takes no more
 * space, and is stored with storage full (once it exists). Not a clock: one
 * set back still marks a save after the last one recorded.
 */
const SAVED_MARKS_KEYS = { [PROFILE_SYNC_PENDING_KEY]: 'profileSavedMarks', [ENERGY_SYNC_PENDING_KEY]: 'energySavedMarks' };
const NO_SAVED_MARK = `${'0'.repeat(13)}:${'0'.repeat(8)}`;
const SAVED_MARK_FORM = /^(\d{13}):([0-9a-f]{8})$/;

/** FNV-1a of the value as stored (JSON): 8 hex digits. */
function storedFingerprint(value) {
  const text = JSON.stringify(value) ?? '';
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

const readSavedMark = text => {
  const match = typeof text === 'string' ? SAVED_MARK_FORM.exec(text) : null;
  return match ? { mark: Number(match[1]), of: match[2] } : null;
};

function savedMarksOf(baseKey, ownerId) {
  const key = ownerSyncPendingKey(SAVED_MARKS_KEYS[baseKey], ownerId);
  const stored = key ? get(key) : null;
  return { key, cache: readSavedMark(stored?.cache), snapshot: readSavedMark(stored?.snapshot) };
}

/** The mark of a save now: later than every one recorded. */
function nextSavedMark(baseKey, ownerId) {
  const { cache, snapshot } = savedMarksOf(baseKey, ownerId);
  return Math.max(Date.now(), (cache?.mark ?? 0) + 1, (snapshot?.mark ?? 0) + 1);
}

/** Records a save: `mark`, and each of the cache and the snapshot it wrote (stored as written). */
function recordSave(baseKey, ownerId, mark, { cacheKey, cached, snapshotKey, snapshot }) {
  const marks = savedMarksOf(baseKey, ownerId);
  if (!marks.key) return;
  const form = (value, as) => `${String(mark).padStart(13, '0')}:${storedFingerprint(as ?? value)}`;
  const previous = recorded => (recorded ? `${String(recorded.mark).padStart(13, '0')}:${recorded.of}` : NO_SAVED_MARK);
  const wrote = (key, value) => key && JSON.stringify(get(key)) === JSON.stringify(value);
  set(marks.key, {
    cache: wrote(cacheKey, cached) ? form(cached) : previous(marks.cache),
    snapshot: wrote(snapshotKey, snapshot) ? form(snapshot) : previous(marks.snapshot),
  });
}

/** BUG-238: the snapshot keys this page wrote: what it holds of them (BUG-246, BUG-250) is what counts. */
const _pendingWrittenHere = new Set();

/**
 * BUG-238: after a reload, the newer snapshot the stored one could not take,
 * as the owner's cache holds it (a later save's, as recorded), put back in
 * its place as BUG-246 records it: the pull sends it, then the stored one
 * goes. Only from the owner's own key, and only one this page has not
 * written; a cache or snapshot not as a save recorded it, or the stored one
 * as new, leaves the stored one to be sent, as before.
 */
function recoverUnstoredSnapshot(baseKey, ownerId, key, stored, cacheKey, inPlaceOf) {
  if (!key || key !== ownerSyncPendingKey(baseKey, ownerId) || stored?.ownerId !== ownerId) return;
  if (_pendingWrittenHere.has(key) || unstoredInPlaceOf(key, stored) || get('user')?.id !== ownerId) return;
  const cached = get(cacheKey);
  const marks = savedMarksOf(baseKey, ownerId);
  if (!marks.cache || !marks.snapshot || marks.cache.mark <= marks.snapshot.mark) return;
  if (marks.cache.of !== storedFingerprint(cached) || marks.snapshot.of !== storedFingerprint(stored)) return;
  _unstoredSnapshots.set(key, { stored, pending: inPlaceOf(cached) });
}

/**
 * BUG-246: `sent`, the server confirmed, is the newer snapshot this page could
 * not store over the one stored: that one goes too. A total it holds, the
 * server has: one this page wrote for a reload (see _reloadOnlyTotals) holds
 * events it held, all sent before this one's row (syncProfile); one from
 * before BUG-207C made this one carry the total (writeProfileSnapshot). As
 * settleOwnerPendingSnapshot, unless it holds a leaderboard opt-out that still
 * cannot be stored: the next pull sends it, this one in its place.
 */
function settleUnstoredSnapshot(ownerId, key, sent) {
  const unstored = key ? _unstoredSnapshots.get(key) : null;
  if (!unstored || unstored.pending !== sent) return;
  const stored = get(key);
  if (isSnapshotAsSent(stored, unstored.stored)) {
    if (!keepLegacyLeaderboardOptOut(ownerId, stored)) return;
    remove(key);
  }
  _unstoredSnapshots.delete(key);
}

/**
 * The server confirmed this snapshot's value: it, and any older global one,
 * go. BUG-227: unless it holds an opt-out that still cannot be stored, the
 * only thing holding it (the next pull sends it).
 * BUG-236: an opt-out only while it is still the one stored, read as it is
 * now. Replaced since, the save that replaced it kept the opt-out
 * (writeProfileSnapshot); gone, a pull sent it. Read when the upload began,
 * one a pull had sent since went back to the key and was sent again; and one a
 * choice made in settings stripped since (in another tab, whose memory this
 * page does not share) went back too.
 */
function settleOwnerPendingSnapshot(baseKey, ownerId, key, pending) {
  const stored = get(key);
  if (isSnapshotAsSent(stored, pending) && keepLegacyLeaderboardOptOut(ownerId, stored)) remove(key);
  else settleUnstoredSnapshot(ownerId, key, pending);
  dropOwnersLegacySnapshot(baseKey, ownerId, { confirmed: pending });
}

function clearPendingSnapshot(key, expected) {
  const current = get(key);
  if (JSON.stringify(current) === JSON.stringify(expected)) remove(key);
}

/**
 * BUG-236: the snapshot without a legacy opt-out it holds (see
 * holdsLegacyOptOut): the new field, or an unmarked one's isPublic false. Its
 * value is sent as before: is_public is not pushed with the profile.
 */
function withoutLegacyOptOut(snapshot) {
  if (!snapshot || typeof snapshot !== 'object') return snapshot;
  const stripped = { ...snapshot };
  delete stripped[LEGACY_OPT_OUT_FIELD];
  if (stripped.fields === PROFILE_SNAPSHOT_FIELDS || stripped.value?.isPublic !== false) return stripped;
  const value = { ...stripped.value };
  delete value.isPublic;
  return { ...stripped, value };
}

/**
 * BUG-236: the owner's profile snapshots no longer hold a legacy opt-out:
 * superseded by a choice made in settings whose record cannot be stored, or
 * sent (BUG-239). Stripped, smaller, so it fits with storage full; an upload or
 * pull sending one still takes it for the one sent (isSnapshotAsSent).
 */
function stripLegacyOptOuts(ownerId) {
  for (const key of [ownerSyncPendingKey(PROFILE_SYNC_PENDING_KEY, ownerId), PROFILE_SYNC_PENDING_KEY]) {
    const snapshot = get(key);
    if (!key || snapshot?.ownerId !== ownerId) continue;
    const stripped = withoutLegacyOptOut(snapshot);
    if (JSON.stringify(stripped) !== JSON.stringify(snapshot)) set(key, stripped);
  }
}

/**
 * BUG-236: whether the stored snapshot is the one sent, but for a legacy
 * opt-out a choice made in settings may have stripped since
 * (clearLeaderboardOptOutPending): it still goes once its value is confirmed.
 */
function isSnapshotAsSent(stored, sent) {
  // BUG-237: nor for the mark of one a save wrote over the v1.21 one.
  const asSaved = snapshot => withoutLegacyOptOut(withoutReplacingMark(snapshot));
  return stored != null && JSON.stringify(asSaved(stored)) === JSON.stringify(asSaved(sent));
}

function ownerSyncPendingKey(baseKey, ownerId) {
  if (!ownerId) return null;
  return `${baseKey}:${encodeURIComponent(String(ownerId))}`;
}

function hasCompletedSessionSyncCutover(ownerId) {
  const marker = get(ownerSyncPendingKey(SESSION_SYNC_CUTOVER_KEY, ownerId));
  return marker?.ownerId === ownerId && marker?.completed === true;
}

function completeSessionSyncCutover(ownerId, completedAt = new Date().toISOString()) {
  set(ownerSyncPendingKey(SESSION_SYNC_CUTOVER_KEY, ownerId), {
    ownerId,
    completed: true,
    completedAt,
  });
}

function loadOwnerPendingSessions(ownerId) {
  const snapshot = get(ownerSyncPendingKey(SESSION_SYNC_PENDING_KEY, ownerId));
  if (snapshot?.ownerId !== ownerId || !Array.isArray(snapshot.value)) return [];
  return snapshot.value
    .filter(session => session?.id)
    .map(session => ({ ...session, _syncPending: true }));
}

function saveOwnerPendingSessions(ownerId, sessions) {
  const key = ownerSyncPendingKey(SESSION_SYNC_PENDING_KEY, ownerId);
  if (!key) return;
  const byId = new Map((Array.isArray(sessions) ? sessions : [])
    .filter(session => session?.id)
    .map(session => [session.id, { ...session, _syncPending: true }]));
  if (!byId.size) {
    remove(key);
    return;
  }
  set(key, { ownerId, value: [...byId.values()] });
}

function addOwnerPendingSession(ownerId, session) {
  if (!ownerId || !session?.id) return;
  const pending = loadOwnerPendingSessions(ownerId)
    .filter(candidate => candidate.id !== session.id);
  saveOwnerPendingSessions(ownerId, [...pending, session]);
}

function clearOwnerPendingSession(ownerId, sessionId) {
  if (!ownerId || !sessionId) return;
  saveOwnerPendingSessions(
    ownerId,
    loadOwnerPendingSessions(ownerId).filter(session => session.id !== sessionId),
  );
}

function sessionIdsOf(list) {
  return new Set((Array.isArray(list) ? list : []).filter(session => session?.id).map(session => session.id));
}

/** The ids of the sessions the cache marks as waiting. */
function markedIdsOf(list) {
  return sessionIdsOf((Array.isArray(list) ? list : []).filter(session => session?._syncPending === true));
}

/**
 * BUG-211: the owner's session ids on this device: its cache (null when it is
 * not theirs), those it marks as waiting (BUG-212), and the pending list. And
 * the ids a cache that was not theirs held (`othersIds`): a guest's or another
 * account's, which signing in replaces, never adopts (#352 review).
 */
function sessionSnapshot(ownerId) {
  const owners = get('user')?.id === ownerId;
  const cache = owners ? get('sessions') : null;
  return {
    cacheIds: cache ? sessionIdsOf(cache) : null,
    othersIds: owners ? new Set() : sessionIdsOf(get('sessions')),
    markedIds: cache ? markedIdsOf(cache) : new Set(),
    pendingIds: sessionIdsOf(loadOwnerPendingSessions(ownerId)),
  };
}

/**
 * The uploads `saveSessions()` has started and not finished, by session id: a
 * pull waits for those it leaves waiting before its sync result is read (or
 * the result would report them as not sent: #339 review). BUG-251: an undo's
 * delete waits for its session's (deleteSession), a pull's backfill too.
 * #383 review: all of them, a set per id: a save's still on its way when a
 * pull sends it again, the delete waited only for the last one started.
 */
const _sessionInserts = new Map();
// BUG-252 (#384 review): this page's deletes (deleteSession) on their way, by
// session id: a pull that leaves one to the undo's waits for it before its
// sync result is read.
const _sessionDeletes = new Map();

/** Records `request` (one that does not reject) in `byId` as the session's, until it ends; returns it. */
function trackSessionRequest(byId, sessionId, request) {
  const tracked = request.finally(() => {
    const requests = byId.get(sessionId);
    requests?.delete(tracked);
    if (requests && !requests.size) byId.delete(sessionId);
  });
  if (!byId.has(sessionId)) byId.set(sessionId, new Set());
  byId.get(sessionId).add(tracked);
  return tracked;
}

const trackSessionInsert = (sessionId, upload) => trackSessionRequest(_sessionInserts, sessionId, upload);

// BUG-253 (#384 review): the requests of the browser's other pages are not in
// these. A session another page completed, its upload on its way, undone
// here: the delete went first (no row: confirmed), the upload landed after it
// and put the row back, and with the undo's log entry cleared, the next pull
// brought it back. A session's upload and its delete, in every page, take
// turns: each holds the session's lock (Web Locks, see withLock) from its
// first request to its last answer.
const withSessionLock = (sessionId, task) => withLock(
  `orbit-session:${encodeURIComponent(String(sessionId))}`, 'exclusive', task);

/** This page's uploads of the session still on their way. */
const sessionInsertsOf = sessionId => [...(_sessionInserts.get(sessionId) ?? [])];
/** This page's deletes of the session still on their way (settled, not rejected). */
const sessionDeletesOf = sessionId => [...(_sessionDeletes.get(sessionId) ?? [])];

/**
 * BUG-211 (#339 review): once the server has answered, and before the pull
 * checks the account again, adds to the pending list the sessions it will send
 * that are not in it (those the v1.21 cutover marks, and those only the cache
 * marks: BUG-212), as the pull did before
 * BUG-211: a pull stopped before it writes (the account changed or was signed
 * out) leaves them there. Never one the list already has or had, nor one
 * undone since: in the deletion log, or gone from the cache while it is still
 * this owner's (signed out, the cache is gone: the deletion log decides).
 * Returns the ids the list now holds (none when it could not be written,
 * storage being full: the pull still sends them).
 */
function queueCacheMarkedSessions(ownerId, candidates, startedWith) {
  const cachedIds = get('user')?.id === ownerId ? sessionIdsOf(get('sessions')) : null;
  const pending = loadOwnerPendingSessions(ownerId);
  const pendingIds = sessionIdsOf(pending);
  const deleted = new Set(Object.keys(loadSessionDeletionLog(ownerId)));
  const queued = candidates.filter(session => (
    !startedWith.pendingIds.has(session.id) && !pendingIds.has(session.id)
    && (!cachedIds || cachedIds.has(session.id)) && !deleted.has(session.id)
  ));
  if (!queued.length) return new Set();
  saveOwnerPendingSessions(ownerId, [...pending, ...queued]);
  const stored = sessionIdsOf(loadOwnerPendingSessions(ownerId));
  return sessionIdsOf(queued.filter(session => stored.has(session.id)));
}

/**
 * BUG-211: the owner's sessions this device undid, uploaded or added while a
 * pull ran. The pull merges what it had when it started (`startedWith`, a
 * sessionSnapshot) and writes after the server answers: it would put back a
 * session undone meanwhile (and send it, when it was waiting), and drop one
 * added meanwhile (for good, when its upload failed).
 * - goneIds: held when the pull started or when it sent its queries
 *   (`queriedWith`), and in neither the cache nor the pending list now
 *   (undone); or in the deletion log. A cache is compared only when it was the
 *   owner's then and is now, otherwise the pending list alone. (What the pull
 *   queued itself, `queuedIds`, came from the cache it started with.)
 * - uploadedIds: left the pending list (as it was at the start, or as the
 *   pull queued it), or no longer marked in the cache (BUG-212: marked only
 *   there at the start, its list could not be written), and still in the
 *   cache: its insert was confirmed while the pull ran. Not sent again.
 * - added: new in the pending list; or, when the cache was the owner's at the
 *   start and is now, new in the cache; or, when it is only now, marked in the
 *   cache as waiting (BUG-215), and not held by the cache while it was not the
 *   owner's (#352 review). Not in the server's answer.
 * - addedPending: the ones new in the pending list (their save is sending
 *   them; the next pull sends any that fail).
 */
function sessionsChangedDuringPull(ownerId, { startedWith, queriedWith, queuedIds }, remoteIds) {
  const deleted = new Set(Object.keys(loadSessionDeletionLog(ownerId)));
  const cache = get('user')?.id === ownerId ? get('sessions') : null;
  const cacheList = Array.isArray(cache) ? cache.filter(session => session?.id) : [];
  const cacheIds = cache ? sessionIdsOf(cacheList) : null;
  const pending = loadOwnerPendingSessions(ownerId);
  const pendingIds = sessionIdsOf(pending);
  const pendingThen = new Set([...startedWith.pendingIds, ...queuedIds]);
  const idsThen = snapshot => [...(cacheIds && snapshot.cacheIds ? snapshot.cacheIds : []), ...snapshot.pendingIds];
  const nowIds = new Set([...(cacheIds ?? []), ...pendingIds]);
  const goneIds = new Set([
    ...deleted,
    ...[...idsThen(startedWith), ...idsThen(queriedWith)].filter(id => !nowIds.has(id)),
  ]);
  const markedNow = markedIdsOf(cacheList);
  const unmarked = cacheIds
    ? [...startedWith.markedIds].filter(id => cacheIds.has(id) && !markedNow.has(id))
    : [];
  const uploadedIds = new Set([
    ...[...pendingThen].filter(id => !pendingIds.has(id)),
    ...unmarked,
  ].filter(id => !goneIds.has(id)));
  const notOnServer = session => !remoteIds.has(session.id) && !deleted.has(session.id);
  const startIds = new Set(idsThen(startedWith));
  const addedPending = pending.filter(session => !pendingThen.has(session.id) && notOnServer(session));
  // BUG-215: when the cache became the owner's meanwhile (another tab signed
  // in), only those it marks as waiting: nothing else holds them (their pending
  // list could not be written). The others come with the next pull. Not one
  // the cache held while it was another account's or a guest's: the mark does
  // not say whose it is, and another tab's write of the user alone (storage
  // full) would leave it there (#352 review).
  const othersIds = new Set([...startedWith.othersIds, ...queriedWith.othersIds]);
  const addedCached = cacheIds
    ? cacheList.filter(session => !startIds.has(session.id) && notOnServer(session)
      && (startedWith.cacheIds || (session._syncPending === true && !othersIds.has(session.id))))
    : [];
  return { goneIds, uploadedIds, added: [...addedCached, ...addedPending], addedPending };
}

/**
 * A pulled task with this device's fields carried over for the same owner's
 * tasks: `iconImg` (the cloud has no column for it), and `sSince` (the day it
 * was changed into S, BUG-127). Since 020 the cloud keeps `s_since` (BUG-128):
 * the later of the cloud's day and this device's is kept. A row without one
 * (written before 020 was applied, or by an older version) keeps this
 * device's, or a sync would drop it and let the S-task limit be passed again;
 * and a writer that does not send the column can leave an older day on a task
 * it changed out of S and back (#332 review). Only an S task keeps a day.
 */
function withDeviceTaskFields(task, cached) {
  const kept = { ...task };
  if (!kept.sSince || kept.value !== 'S') delete kept.sSince;
  if (!cached) return kept;
  // YYYY-MM-DD: the later day is the larger string.
  if (cached.sSince && kept.value === 'S' && !(kept.sSince >= cached.sSince)) kept.sSince = cached.sSince;
  if (cached.iconImg) kept.iconImg = cached.iconImg;
  return kept;
}

/**
 * BUG-208: the order the tasks were dragged into on Home is this device's
 * only (`tasks` has no column for it; the server answers in the order they
 * were created). A pull keeps it: the tasks this device lists stay in its
 * order, and those it does not list (added on another device) come after
 * them, in the server's order.
 */
function inDeviceOrder(tasks, cached) {
  const position = new Map();
  for (const task of Array.isArray(cached) ? cached : []) {
    if (task?.id && !position.has(task.id)) position.set(task.id, position.size);
  }
  const listed = tasks.filter(task => position.has(task.id))
    .sort((a, b) => position.get(a.id) - position.get(b.id));
  return [...listed, ...tasks.filter(task => !position.has(task.id))];
}

/**
 * A cached task list a pull can compare with: a list whose every entry is a
 * task with an id. Anything else (none, unreadable, corrupt) says nothing of
 * what this device did (#349 review).
 */
const isTaskList = list => Array.isArray(list) && list.every(task => task?.id);

/**
 * The owner's tasks waiting to upload, as this device saved them: the pending
 * snapshot's, then those this page kept (storage full) that no stored
 * snapshot held.
 */
function waitingTasks(ownerId) {
  const { snapshot } = loadOwnerPendingSnapshot(TASK_SYNC_PENDING_KEY, ownerId);
  const saved = snapshot?.ownerId === ownerId && Array.isArray(snapshot.value) ? snapshot.value : [];
  const byId = new Map(saved.filter(task => task?.id).map(task => [task.id, task]));
  // #369 review: one a stored snapshot held waits as the snapshot has it now.
  // Another tab may have sent it, deleted the task or changed it again since;
  // this page's copy, written back, would undo that (and the next save upload
  // it). It is not this page's to send either: the next pull forgets it.
  const held = _unstoredTasksInSnapshot.get(ownerId);
  for (const [id, task] of _unstoredTaskChanges.get(ownerId) ?? []) {
    if (held?.has(id)) continue;
    if (task) byId.set(id, task);
    else byId.delete(id);                                  // deleted here since (BUG-217)
  }
  return [...byId.values()];
}

/** The owner's tasks waiting to upload: in the pending snapshot (added, changed or deleted), or kept by the page (storage full). */
function pendingTaskIds(ownerId) {
  const { snapshot } = loadOwnerPendingSnapshot(TASK_SYNC_PENDING_KEY, ownerId);
  const own = snapshot?.ownerId === ownerId ? snapshot : null;
  return new Set([
    ...(Array.isArray(own?.value) ? own.value.map(task => task?.id) : []),
    ...(Array.isArray(own?.deletedIds) ? own.deletedIds : []),
    ...(_unstoredTaskChanges.get(ownerId)?.keys() ?? []),
  ].filter(Boolean));
}

/**
 * BUG-214: what a pull compares the tasks with, taken as it sends its
 * queries: the owner's cached tasks (`taskView`; null when the cache is not
 * theirs, or holds no task list: #349 review), and those waiting to upload.
 */
function taskSnapshot(ownerId) {
  const cached = get('user')?.id === ownerId ? get('tasks') : null;
  return {
    view: isTaskList(cached) ? taskView(cached) : null,
    waitingIds: pendingTaskIds(ownerId),
  };
}

/**
 * BUG-214: the owner's tasks whose version is this device's when a pull
 * writes. The server's answer may predate what this device did while the pull
 * ran: written back, it put back a task deleted here (sent again by its next
 * edit), undid an edit, and dropped a task added here; in a first sign-in
 * whose setup another tab finished meanwhile, every task, and setup was shown
 * again. Those tasks are
 * - waiting to upload when the queries were sent, or now;
 * - added, changed or removed in the cache since the queries were sent, when
 *   the cache was the owner's then (`queried`, a taskSnapshot). Changed in
 *   its row: a change of icon alone is not uploaded, so it does not outweigh
 *   another device's rename or delete (#349 review); the write keeps the icon
 *   (`withDeviceTaskFields`);
 * - when it was not (another tab signed in to this account meanwhile, or the
 *   cache held no task list): those in the cache that the server's answer
 *   lacks.
 * `cachedNow` is the owner's cache now (taskView).
 */
function tasksChangedDuringPull(ownerId, queried, cachedNow, remoteIds) {
  const ids = new Set([...queried.waitingIds, ...pendingTaskIds(ownerId)]);
  if (queried.view) {
    for (const [id, now] of cachedNow) {
      if (queried.view.get(id)?.row !== now.row) ids.add(id);
    }
    for (const id of queried.view.keys()) {
      if (!cachedNow.has(id)) ids.add(id);
    }
  } else {
    for (const id of cachedNow.keys()) {
      if (!remoteIds.has(id)) ids.add(id);
    }
  }
  return ids;
}

/** BUG-218: records that this device saved the owner's energy. */
function markEnergySavedHere(ownerId) {
  const key = ownerSyncPendingKey(ENERGY_SAVED_HERE_KEY, ownerId);
  if (key) set(key, uid());
}

/** The owner's last energy-save token on this device; null before any. */
const energySavedHere = ownerId => get(ownerSyncPendingKey(ENERGY_SAVED_HERE_KEY, ownerId)) ?? null;

/** BUG-260: ownerId -> this page's last morning-answer record (kept when the stored one cannot be written). */
const _morningAnswersSavedHere = new Map();

/**
 * BUG-260 (#409 review): records that this device (any tab) saved a morning
 * answer for the owner, and the answer: `{ token, morningState, at, day }`
 * (`day`: the effective day it was given on, BUG-263).
 * A pull's own write of the user leaves it, so a pull tells an answer given
 * here from another tab's pull writing the answer it read, older or newer
 * than its own. The answer is kept with it, not read back from the cached
 * user: with storage full that write may have failed (#409 review).
 * BUG-261 (#409 review): only the morning modal's save records one
 * (`saveUser(…, { morningAnswer: true })`). Inferred from a change to the
 * stored state, an answer the same as yesterday's was not recorded, and a
 * tab still holding yesterday's user recorded its old state as an answer.
 */
function markMorningAnswerSavedHere(ownerId, morningState, day) {
  const record = { token: uid(), morningState, at: Date.now(), day };
  _morningAnswersSavedHere.set(ownerId, record);
  const key = ownerSyncPendingKey(MORNING_ANSWER_SAVED_HERE_KEY, ownerId);
  if (key) set(key, record);
}

/** The owner's morning-answer records: the stored one (any tab's) and this page's. */
const morningAnswersSavedHere = ownerId => ({
  stored: get(ownerSyncPendingKey(MORNING_ANSWER_SAVED_HERE_KEY, ownerId)) ?? null,
  page: _morningAnswersSavedHere.get(ownerId) ?? null,
});

/** The latest morning answer saved on this device since `start` (morningAnswersSavedHere), or null. */
function morningAnswerSince(ownerId, start) {
  const now = morningAnswersSavedHere(ownerId);
  const changed = [[now.stored, start.stored], [now.page, start.page]]
    .filter(([record, before]) => record && typeof record === 'object'
      && typeof record.morningState === 'string' && record.token !== before?.token)
    .map(([record]) => record);
  if (!changed.length) return null;
  return changed.reduce((latest, record) => ((record.at ?? 0) > (latest.at ?? 0) ? record : latest)).morningState;
}

/** The owner's energy waits to upload: its pending snapshot is stored. */
const energyWaiting = ownerId => loadOwnerPendingSnapshot(ENERGY_SYNC_PENDING_KEY, ownerId).snapshot?.ownerId === ownerId;

/**
 * BUG-218: what a pull compares the energy with, taken as it sends its
 * queries: the owner's last energy-save token on this device, and whether the
 * energy waits to upload.
 */
function energySnapshot(ownerId) {
  return { savedHere: energySavedHere(ownerId), waiting: energyWaiting(ownerId) };
}

/**
 * BUG-218: whether the owner's cached energy is this device's when a pull
 * writes. The server's answer may predate energy used here while the pull ran:
 * written back, the app read it, and the next save, computed from it, undid
 * the spend on the server too. It is when it waits to upload, as the queries
 * were sent or now, or this device saved it since they were sent. Not merely
 * because the cache changed: another tab's pull may have written its own
 * answer, older or newer than this one (#353 review). `cachedNow` is the
 * owner's cached energy now.
 */
function energyChangedDuringPull(ownerId, queried, cachedNow) {
  if (!cachedNow || typeof cachedNow !== 'object') return false;
  if (queried.waiting || energyWaiting(ownerId)) return true;
  return energySavedHere(ownerId) !== queried.savedHere;
}

// BUG-128: until 020 is applied in production, `tasks` has no `s_since` and
// PostgREST refuses a write that names it (PGRST204). Sent without it then,
// and not named again until the app is opened next.
let _tasksHaveSSince = true;
const isMissingSSinceColumn = error => error?.code === 'PGRST204' && String(error?.message ?? '').includes("'s_since'");
const withoutSSince = row => {
  const { s_since: _dropped, ...rest } = row;
  return rest;
};

// BUG-262C: the same for `energy.morning_state` and `morning_state_on` (023):
// a client that ships before the owner applies 023 sends the energy row again
// without them, and leaves them out until the app is opened next.
let _energyHasMorningState = true;
const isMissingMorningStateColumn = error =>
  error?.code === 'PGRST204' && String(error?.message ?? '').includes("'morning_state");
const withoutMorningState = row => {
  const { morning_state: _state, morning_state_on: _on, ...rest } = row;
  return rest;
};

/**
 * Trims a task down to the fields `upsertTasks` actually writes. The pending
 * sidecar exists purely to retry the remote write, and a full copy would
 * double the localStorage cost of inline `iconImg` data URLs.
 */
function syncableTask(task) {
  const slim = {};
  for (const [jsKey, , , write] of TASK_FIELDS) {
    if (write) slim[jsKey] = task?.[jsKey];
  }
  return slim;
}

/**
 * BUG-206: the tasks a save adds or changes: those the page did not have
 * (`view`: what it last read or saved, BUG-209), or whose row (what
 * `upsertTasks` writes) differs from the one it had. The rest are only as
 * this device last pulled them; another device may have changed or deleted
 * them since, so sending them too (the whole list, as before) put those edits
 * back and brought those tasks back.
 */
function changedTasks(list, view) {
  return list.filter(task => task?.id && view.get(task.id)?.row !== taskRow(task));
}

const taskRow = task => JSON.stringify(toRow(TASK_FIELDS, task));
/**
 * What a task holds that this device keeps: its row, and the icon only this
 * device has (`withDeviceTaskFields`). Other fields a task object carries
 * (the defaults' fixed hints, the key order a form rebuilds it in) are not a
 * change: the next pull drops them.
 */
const taskKept = (task, row = taskRow(task)) => JSON.stringify([row, task?.iconImg ?? null]);

/** A task list as `changedTasks` and `mergeTasksIntoCache` compare it: id → its row and what this device keeps, as JSON. */
function taskView(list) {
  const view = new Map();
  for (const task of Array.isArray(list) ? list : []) {
    if (!task?.id) continue;
    const row = taskRow(task);
    view.set(task.id, { row, kept: taskKept(task, row) });
  }
  return view;
}

/**
 * BUG-209: the task list this page last read from the cache (`getTasks`) or
 * saved, and whose it is. The app keeps that list in memory and saves from
 * it, but the cache can be newer: a pull writes it before the app reads it
 * again (the app first waits for the Pro check), and another tab of the same
 * account writes the same cache. Compared with the cache, an old list made
 * what another device deleted look added here, what it changed look changed
 * here and what it added look deleted here. A save compares with this
 * instead, and folds its changes into the cache.
 */
let _pageTasks = null;
/** Counts the lists the page read or stored (`rememberPageTasks`). */
let _pageTaskReads = 0;

function rememberPageTasks(ownerId, list) {
  _pageTasks = { ownerId: ownerId ?? null, view: taskView(list) };
  _pageTaskReads += 1;
  _confirmedUnstoredTaskIds.clear();
}

/** What this page holds for this owner; the cache when it has read nothing of theirs. */
function pageTaskView(ownerId, cached) {
  return _pageTasks?.ownerId === (ownerId ?? null) ? _pageTasks.view : taskView(cached);
}

/**
 * BUG-209: the cache after a save. The saved list, in its order: the task as
 * saved where this page added or changed it (its row, or its icon); where it
 * left a task as it had it, the cache's version (a pull or another tab may have changed it since),
 * or none when the cache has none (deleted elsewhere since). Then what the
 * cache has and this page never had (added elsewhere since). What this page
 * removed goes.
 */
function mergeTasksIntoCache(list, view, cached) {
  const cachedById = new Map(cached.filter(task => task?.id).map(task => [task.id, task]));
  const merged = [];
  const listed = new Set();
  for (const task of list) {
    if (!task?.id) { merged.push(task); continue; }
    listed.add(task.id);
    const had = view.get(task.id);
    if (!had || had.kept !== taskKept(task)) merged.push(task);
    else if (cachedById.has(task.id)) merged.push(cachedById.get(task.id));
  }
  for (const [id, task] of cachedById) {
    if (!listed.has(id) && !view.has(id)) merged.push(task);
  }
  return merged;
}

/**
 * BUG-210: the sessions this page last read into memory or saved, and whose
 * they are: the BUG-209 window for sessions. Only the read that fills memory
 * counts (`getSessions({ forPage: true })`): export and the proof sync read
 * the cache too, and must not change what a later save compares with.
 */
let _pageSessions = null;

function rememberPageSessions(ownerId, list) {
  _pageSessions = {
    ownerId: ownerId ?? null,
    ids: new Set(list.filter(session => session?.id).map(session => session.id)),
  };
}

/** The ids this page holds for this owner; the cache's when it has read nothing of theirs. */
function pageSessionIds(ownerId, cached) {
  return _pageSessions?.ownerId === (ownerId ?? null)
    ? _pageSessions.ids
    : new Set(cached.filter(session => session?.id).map(session => session.id));
}

/**
 * BUG-210: the cache after a save. The saved list, in its order: a session
 * this page added, waiting to sync; one it had, as the cache has it now (its
 * sync flag may have changed since), or none when the cache has none (undone
 * elsewhere, or gone from the server, since). Then what the cache has and this
 * page never had (added elsewhere since: another tab's, maybe not uploaded
 * yet). What this page removed goes. Sessions are never changed once saved,
 * so there is nothing else to keep from the page.
 */
function mergeSessionsIntoCache(list, seen, cached) {
  const cachedById = new Map(cached.filter(session => session?.id).map(session => [session.id, session]));
  const merged = [];
  const listed = new Set();
  for (const session of list) {
    if (!session?.id) { merged.push(session); continue; }
    listed.add(session.id);
    if (!seen.has(session.id)) merged.push({ ...session, _syncPending: true });
    else if (cachedById.has(session.id)) merged.push(cachedById.get(session.id));
  }
  for (const [id, session] of cachedById) {
    if (!listed.has(id) && !seen.has(id)) merged.push(session);
  }
  return merged;
}

/**
 * Changes a save could not record in its snapshot (storage full) and whose
 * upload has not been confirmed, per owner: task id → the task as last sent,
 * or null for a task deleted here (BUG-217: otherwise nothing held the delete,
 * and a pull whose answer predated it wrote the task back).
 * What the page last saved already holds them, so the next save's diff would
 * not see them again; they are kept here, in this page's memory, and sent with every save
 * and before every pull until the server confirms them, or a snapshot that
 * holds them is stored (#335 review) with the cache (#363 review). Lost with
 * the page, as the change would have been before the snapshot existed.
 */
const _unstoredTaskChanges = new Map();
/** Per owner, task id → `_pageTaskReads` when the save that recorded its change above ran. */
const _unstoredTaskReads = new Map();
/**
 * Per owner, those of the changes above a stored snapshot holds (only the
 * cache could not be written, #363 review). The snapshot is the device's:
 * another tab may since have sent it, or changed or deleted the task in it.
 * Kept here to see the task deleted here, not to send it after the snapshot.
 */
const _unstoredTasksInSnapshot = new Map();
/**
 * BUG-234: per owner, task id → the task's version in the cache
 * (`cacheVersion`: its row and BUG-235 mark; null: not in it) when this page
 * made the change kept above. A pull writing back a task another tab changed
 * in the cache while it ran takes the cache's version as the later one,
 * unless the cache still holds this row: then the other tab's change came
 * before this page's (the row only: a pull's write-back carries no mark).
 * BUG-232: a save sends the change again in the version kept while the cache
 * still holds this version (row and mark, #392 review).
 */
const _unstoredTaskCacheRows = new Map();

/** Keeps these unstored changes ([id, task or null, read, inSnapshot, cacheRow]) for the owner; none: forgets theirs. */
/**
 * BUG-229: per owner, for each delete this page keeps (null above), the save
 * that recorded it (`_taskSaveSeq`): kept since, through later saves, it keeps
 * that one. A confirmation forgets a delete only if its save was sent at or
 * after it: an older save's, answered last, confirmed an earlier delete of
 * the same id (the task added again since), and forgot this one.
 */
const _unstoredTaskDeleteSeqs = new Map();

/** BUG-229: counts the task saves (and marks a pull's sends) of this page. */
let _taskSaveSeq = 0;

function keepUnstoredTaskChanges(ownerId, entries) {
  if (!entries.length) {
    _unstoredTaskChanges.delete(ownerId);
    _unstoredTaskReads.delete(ownerId);
    _unstoredTasksInSnapshot.delete(ownerId);
    _unstoredTaskCacheRows.delete(ownerId);
    _unstoredTaskDeleteSeqs.delete(ownerId);
    return;
  }
  _unstoredTaskChanges.set(ownerId, new Map(entries.map(([id, task]) => [id, task])));
  _unstoredTaskReads.set(ownerId, new Map(entries.map(([id, , read]) => [id, read])));
  _unstoredTasksInSnapshot.set(ownerId, new Set(entries.filter(([, , , held]) => held).map(([id]) => id)));
  _unstoredTaskCacheRows.set(ownerId, new Map(entries
    .filter(([, , , , cacheRow]) => cacheRow !== undefined)
    .map(([id, , , , cacheRow]) => [id, cacheRow])));
  _unstoredTaskDeleteSeqs.set(ownerId, new Map(entries
    .filter(([, task, , , , seq]) => task === null && seq !== undefined)
    .map(([id, , , , , seq]) => [id, seq])));
}

/** Forgets one unstored change of the owner's. */
function forgetUnstoredTaskChange(ownerId, id) {
  const unstored = _unstoredTaskChanges.get(ownerId);
  unstored?.delete(id);
  _unstoredTaskReads.get(ownerId)?.delete(id);
  _unstoredTasksInSnapshot.get(ownerId)?.delete(id);
  _unstoredTaskCacheRows.get(ownerId)?.delete(id);
  _unstoredTaskDeleteSeqs.get(ownerId)?.delete(id);
  if (unstored && !unstored.size) keepUnstoredTaskChanges(ownerId, []);
}

/**
 * #369 second review: forgets what this page kept that a stored snapshot held
 * (only the cache full), once the snapshot no longer holds it: another tab
 * sent it, or deleted the task. It is not this page's to send (the next pull
 * forgets it anyway); kept, the next save would send it in the cache's
 * version: a rename another tab sent was undone. A delete kept here stays: it
 * keeps the task out of what a pull writes back.
 */
function forgetTaskChangesGoneFromSnapshot(ownerId) {
  const held = _unstoredTasksInSnapshot.get(ownerId);
  if (!held?.size) return;
  const { snapshot } = loadOwnerPendingSnapshot(TASK_SYNC_PENDING_KEY, ownerId);
  const value = snapshot?.ownerId === ownerId && Array.isArray(snapshot.value) ? snapshot.value : [];
  const inSnapshot = new Set(value.map(task => task?.id));
  for (const id of [...held]) {
    if (_unstoredTaskChanges.get(ownerId)?.get(id) !== null && !inSnapshot.has(id)) forgetUnstoredTaskChange(ownerId, id);
  }
}

/** Whether this page keeps a change of the owner's that no stored snapshot holds. */
function keepsUnsnapshottedTaskChange(ownerId) {
  const held = _unstoredTasksInSnapshot.get(ownerId);
  return [...(_unstoredTaskChanges.get(ownerId)?.keys() ?? [])].some(id => !held?.has(id));
}

/**
 * BUG-222: per owner, the tasks whose unstored change (above) the server has
 * confirmed. What a save compares with (`_pageTasks`) is written only with the
 * cache, so it may not hold one (added with storage full): deleted here after,
 * the delete was not seen, nor sent, and a pull brought the task back. A save
 * sends the delete of one no longer in its list. Until the page reads or
 * stores a list again (`rememberPageTasks`), which then holds it, or not. One
 * whose change was recorded before the page read a list again is not
 * recorded (#363 reviews), whenever it is sent and confirmed: the list read
 * may not hold it, and the next save would delete it.
 */
const _confirmedUnstoredTaskIds = new Map();

/** Forgets the unstored changes the server has now confirmed in this version. */
function forgetConfirmedTaskChanges(ownerId, sent) {
  const unstored = _unstoredTaskChanges.get(ownerId);
  if (!unstored) return;
  const rowOf = task => JSON.stringify(toRow(TASK_FIELDS, task));
  for (const task of sent) {
    const kept = unstored.get(task?.id);
    if (kept && rowOf(kept) === rowOf(task)) {
      const recordedInThisRead = _unstoredTaskReads.get(ownerId)?.get(task.id) === _pageTaskReads;
      forgetUnstoredTaskChange(ownerId, task.id);
      if (!recordedInThisRead) continue;
      if (!_confirmedUnstoredTaskIds.has(ownerId)) _confirmedUnstoredTaskIds.set(ownerId, new Set());
      _confirmedUnstoredTaskIds.get(ownerId).add(task.id);
    }
  }
}

/**
 * BUG-217: forgets the unstored deletes the server has now confirmed.
 * BUG-222: and those tasks among the confirmed ones, however the delete was
 * sent (with a snapshot too), or every later save would send it again.
 */
function forgetConfirmedTaskDeletes(ownerId, deletedIds, sentSeq = Infinity) {
  const confirmed = _confirmedUnstoredTaskIds.get(ownerId);
  if (confirmed) {
    for (const id of deletedIds) confirmed.delete(id);
    if (!confirmed.size) _confirmedUnstoredTaskIds.delete(ownerId);
  }
  // BUG-229: only a delete recorded before the save (or pull) that sent it.
  const seqs = _unstoredTaskDeleteSeqs.get(ownerId);
  for (const id of deletedIds) {
    if (_unstoredTaskChanges.get(ownerId)?.get(id) !== null) continue;
    if ((seqs?.get(id) ?? 0) > sentSeq) continue;
    forgetUnstoredTaskChange(ownerId, id);
  }
}

/**
 * Records what this device has not yet had confirmed by the server and
 * returns the stored snapshot (re-read so `clearPendingSnapshot` compares like
 * for like). Returns null when there is no owner or the write did not land.
 *
 * `value` holds the tasks added or changed here (BUG-206), in their latest
 * version: those of this save and of earlier saves still unconfirmed. A
 * snapshot written before 1.42.31 holds the whole list; it is carried the same
 * way (each task in its current version, less those deleted since), so the
 * whole list is sent with every save until one is confirmed; after that, only
 * what changes.
 *
 * `deletedIds` are tombstones: a task list alone cannot express "delete this
 * remotely", so an offline delete would be undone by the next canonical pull
 * (and `saveTasks([])` — delete everything — would resurrect the whole list).
 * Tombstones accumulate across saves until the remote delete is confirmed.
 */
// BUG-235: what tells one cache version of a task from another: its row, and
// the mark a save puts on it when it stores a task the snapshot is ahead of.
const CACHE_REV_FIELD = '_cacheRev';
const cacheVersion = task => ({ row: taskRow(task), rev: task?.[CACHE_REV_FIELD] ?? null });
const sameCacheVersion = (recorded, version) => Boolean(recorded) && typeof recorded === 'object'
  && recorded.row === version.row && (recorded.rev ?? null) === version.rev;

/** BUG-235: the cache version of each task the owner's snapshot is ahead of (id → version). */
function snapshotAheadOfCache(ownerId) {
  const { snapshot } = loadOwnerPendingSnapshot(TASK_SYNC_PENDING_KEY, ownerId);
  const ahead = snapshot?.ownerId === ownerId ? snapshot.aheadOfCache : null;
  return ahead && typeof ahead === 'object' ? ahead : {};
}

function saveOwnerPendingTasks(ownerId, tasks, changed, removedIds = [], { cacheRows = new Map() } = {}) {
  const key = ownerSyncPendingKey(TASK_SYNC_PENDING_KEY, ownerId);
  if (!key) return null;
  const list = Array.isArray(tasks) ? tasks : [];
  const liveIds = new Set(list.map(task => task?.id).filter(Boolean));
  const { snapshot: previous } = loadOwnerPendingSnapshot(TASK_SYNC_PENDING_KEY, ownerId);
  const own = previous?.ownerId === ownerId;
  const carried = own && Array.isArray(previous.deletedIds) ? previous.deletedIds : [];
  // BUG-231 (#393 review): the deletes recorded apart that the save could
  // not fold into the snapshot (`foldTaskTombstones`) are applied here, as
  // the snapshot's own tombstones: a task this save lists again (changed
  // after the delete) is live, and stays; the record goes once stored. Kept,
  // the next fold deleted the later change.
  const apartRecord = get(ownerSyncPendingKey(TASK_SYNC_DELETED_KEY, ownerId));
  const apartIds = taskTombstonesOf(ownerId, apartRecord);
  const apart = new Set(apartIds);
  const previousValue = own && Array.isArray(previous.value)
    ? previous.value.filter(task => !apart.has(task?.id))
    : [];
  const waitingIds = new Set([
    ...previousValue,
    ...changed,
  ].map(task => task?.id).filter(Boolean));
  // BUG-235: a task waiting in the snapshot in a version the cache could not
  // store (storage full) is listed by another page in the cache's older one.
  // Taken from that list, as a save that did not change it, its waiting
  // version went back to the older one and was uploaded. The snapshot records
  // the cache's version it is ahead of (`aheadOfCache`); while the cache still
  // has that version, the snapshot's stays. One a save stored in the cache
  // since (a newer row, or the same row marked: #389 review) is sent as before.
  const changedIds = new Set(changed.map(task => task?.id).filter(Boolean));
  const changedById = new Map(changed.filter(task => task?.id).map(task => [task.id, task]));
  const waitingById = new Map(previousValue.filter(task => task?.id).map(task => [task.id, task]));
  const wasAhead = own && previous.aheadOfCache && typeof previous.aheadOfCache === 'object'
    ? previous.aheadOfCache
    : {};
  const aheadOfCache = {};
  const waitingVersion = task => {
    const id = task.id;
    if (!changedIds.has(id) && waitingById.has(id) && sameCacheVersion(wasAhead[id], cacheVersion(task))) {
      aheadOfCache[id] = wasAhead[id];
      return waitingById.get(id);
    }
    if (changedIds.has(id) && cacheRows.has(id)) aheadOfCache[id] = cacheRows.get(id);
    // BUG-232: a change sent again in the version kept, not the list's.
    return syncableTask(changedById.get(id) ?? task);
  };
  // A task present locally again is no longer a tombstone.
  const deletedIds = [...new Set([...carried, ...(removedIds ?? []), ...apartIds])]
    .filter(id => id && !liveIds.has(id));
  // #363 review (Codex): one waiting that the device's list does not hold,
  // and not deleted, still waits, as it was: the cache never held it (storage
  // full), and the page that added it read a list without it since. Dropped,
  // no one sent it; and the page, trusting the snapshot, did not either.
  const unlisted = previousValue.filter(task => task?.id && !liveIds.has(task.id) && !deletedIds.includes(task.id));
  const snapshot = {
    ownerId,
    // A task deleted here since is no longer sent: its tombstone is.
    value: [...list.filter(task => waitingIds.has(task?.id)).map(waitingVersion), ...unlisted],
    deletedIds,
  };
  if (Object.keys(aheadOfCache).length) snapshot.aheadOfCache = aheadOfCache;
  if (!set(key, snapshot)) return null;
  if (apartIds.length || apartRecord != null) retireTaskTombstones(ownerId, apartRecord, apartIds);
  // BUG-228: an older global one of theirs, whose tasks and tombstones this
  // one carries (`previous`), goes: kept, a pull after this one is sent would
  // migrate it and send it again.
  dropOwnersLegacySnapshot(TASK_SYNC_PENDING_KEY, ownerId);
  return get(key);
}

/**
 * BUG-231: a task waiting in the owner's pending snapshot, deleted by a save
 * whose snapshot write failed (its cache write and its delete may land): the
 * snapshot still held the task, without its tombstone, and a later save
 * (which keeps a waiting task no list holds) or pull, on any page, sent it
 * again: the deleted task came back. Its id is recorded apart, in a small key
 * every page reads (`foldTaskTombstones`). Only for one the stored snapshot
 * holds: none other is sent again from there.
 */
function rememberTaskTombstones(ownerId, removedIds) {
  const key = ownerSyncPendingKey(TASK_SYNC_DELETED_KEY, ownerId);
  if (!key || !removedIds.length) return;
  const { snapshot } = loadOwnerPendingSnapshot(TASK_SYNC_PENDING_KEY, ownerId);
  if (snapshot?.ownerId !== ownerId || !Array.isArray(snapshot.value)) return;
  const removed = new Set(removedIds);
  const held = snapshot.value.map(task => task?.id).filter(id => id && removed.has(id));
  if (!held.length) return;
  set(key, { ownerId, ids: [...new Set([...taskTombstonesOf(ownerId, get(key)), ...held])] });
}

/** The ids a record of `rememberTaskTombstones` holds for the owner. */
function taskTombstonesOf(ownerId, record) {
  return record?.ownerId === ownerId && Array.isArray(record.ids)
    ? record.ids.filter(id => typeof id === 'string' && id)
    : [];
}

/**
 * BUG-231: moves the tombstones recorded apart into the owner's pending
 * snapshot, before a save or a pull reads it: the task leaves what waits to
 * upload (and what a pull writes back), its delete is sent with the rest. The
 * record goes once the snapshot holds them (or none is stored: nothing waits
 * to send the task again); ids another page recorded since stay.
 */
function foldTaskTombstones(ownerId) {
  const key = ownerSyncPendingKey(TASK_SYNC_DELETED_KEY, ownerId);
  if (!key) return;
  const record = get(key);
  if (record == null) return;
  const ids = taskTombstonesOf(ownerId, record);
  const { key: pendingKey, snapshot } = loadOwnerPendingSnapshot(TASK_SYNC_PENDING_KEY, ownerId);
  if (ids.length && snapshot?.ownerId === ownerId) {
    const gone = new Set(ids);
    const folded = {
      ...snapshot,
      value: (Array.isArray(snapshot.value) ? snapshot.value : []).filter(task => !gone.has(task?.id)),
      deletedIds: [...new Set([...(Array.isArray(snapshot.deletedIds) ? snapshot.deletedIds : []), ...ids])],
    };
    if (snapshot.aheadOfCache && typeof snapshot.aheadOfCache === 'object') {
      const ahead = Object.fromEntries(Object.entries(snapshot.aheadOfCache).filter(([id]) => !gone.has(id)));
      if (Object.keys(ahead).length) folded.aheadOfCache = ahead;
      else delete folded.aheadOfCache;
    }
    if (!set(pendingKey, folded)) return;
  }
  retireTaskTombstones(ownerId, record, ids);
}

/** Clears the record the snapshot now applies (`record`, its `ids`); ids another page recorded since stay. */
function retireTaskTombstones(ownerId, record, ids) {
  const key = ownerSyncPendingKey(TASK_SYNC_DELETED_KEY, ownerId);
  const now = get(key);
  if (now == null) return;
  if (JSON.stringify(now) === JSON.stringify(record)) {
    remove(key);
    return;
  }
  const rest = taskTombstonesOf(ownerId, now).filter(id => !ids.includes(id));
  if (rest.length) set(key, { ownerId, ids: rest });
  else remove(key);
}

/**
 * BUG-230: whether the server refused the rows themselves (Postgres's data
 * exception and integrity constraint classes, 22 and 23: a CHECK broken, a
 * value out of range), which sending again never changes. Not a refusal of
 * access (RLS, 42501), a network or schema error: those may pass later.
 */
const refusesRows = err => typeof err?.code === 'string' && /^2[23][0-9A-Z]{3}$/.test(err.code);

/**
 * BUG-230: uploads the tasks; when the server refuses the rows, one by one,
 * so the ones it accepts are not held back by one it always refuses. Returns
 * those it refused ([] when it took them all). Throws when an upload fails
 * otherwise, or no session can send it (`upsertTasks` false), or one no
 * longer waits as it did (`stillWaiting`).
 */
async function upsertTasksKeepingRefused(store, tasks, ownerId, stillWaiting) {
  try {
    if (!await store.upsertTasks(tasks, ownerId)) throw new Error('No authenticated task sync session');
    return [];
  } catch (err) {
    if (!refusesRows(err)) throw err;
    if (tasks.length === 1) return tasks;
    const refused = [];
    for (const task of tasks) {
      // #394 review: each one only while it still waits as it was read: a
      // save meanwhile (a delete, confirmed) may have made it obsolete, and
      // sent, it came back. The pull then stops, as for any other failure;
      // what waits now is sent by the next one.
      if (!stillWaiting(task)) throw new Error('Tasks waiting to upload changed meanwhile');
      try {
        if (!await store.upsertTasks([task], ownerId)) throw new Error('No authenticated task sync session');
      } catch (each) {
        if (!refusesRows(each)) throw each;
        refused.push(task);
      }
    }
    return refused;
  }
}

/**
 * BUG-230: the snapshot sent, but for the tasks the server refused: it holds
 * only them, so the pull writes them back into the list (where the user sees
 * them, and can correct or delete them), and the next pull sends only them.
 * Not when another page changed the snapshot meanwhile: it is sent again as
 * it is now.
 */
function keepOnlyRefusedTasks(key, sent, refused) {
  const current = get(key);
  if (JSON.stringify(current) !== JSON.stringify(sent)) return;
  const ids = new Set(refused.map(task => task?.id));
  const kept = { ...sent, value: refused, deletedIds: [] };
  if (sent.aheadOfCache && typeof sent.aheadOfCache === 'object') {
    const ahead = Object.fromEntries(Object.entries(sent.aheadOfCache).filter(([id]) => ids.has(id)));
    if (Object.keys(ahead).length) kept.aheadOfCache = ahead;
    else delete kept.aheadOfCache;
  }
  set(key, kept);
}

function loadOwnerPendingSnapshot(baseKey, ownerId) {
  const key = ownerSyncPendingKey(baseKey, ownerId);
  if (!key) return { key: null, snapshot: null };

  const scoped = get(key);
  if (scoped?.ownerId === ownerId) {
    // BUG-219 (#362 review): a global one of theirs is older (only v1.21
    // pre-release builds wrote it, before any of these): sent after this one,
    // it would put the older value back.
    if (baseKey === PROFILE_SYNC_PENDING_KEY || baseKey === ENERGY_SYNC_PENDING_KEY) {
      dropOwnersLegacySnapshot(baseKey, ownerId);
    }
    return { key, snapshot: scoped };
  }

  // v1.21 pre-release builds used one global sidecar per data type. Migrate it
  // only for its recorded owner so another account can never claim it.
  const legacy = get(baseKey);
  if (legacy?.ownerId === ownerId) {
    // BUG-228: moved only once stored there. With storage full it stays where
    // it is and is sent from there (the pull clears the key it returns);
    // cleared, it was lost, with a leaderboard opt-out it held.
    // BUG-237: moved, it is the account's own, as the save wrote it.
    const moved = withoutReplacingMark(legacy);
    if (!set(key, moved)) return { key: baseKey, snapshot: legacy };
    clearPendingSnapshot(baseKey, legacy);
    return { key, snapshot: moved };
  }

  return { key, snapshot: null };
}

function isCachedOwner(expectedOwnerId) {
  return Boolean(expectedOwnerId && get('user')?.id === expectedOwnerId);
}

// A window whose memory still holds one account while another tab has switched
// the stored one must not write that memory under the stored account (its
// sessions would be inserted into the other account). Callers pass the owner of
// the data they hold (null for none); leaving it out keeps the old behaviour.
function refusesStoredOwner(expectedOwnerId, what) {
  if (expectedOwnerId === undefined) return false;
  if ((expectedOwnerId ?? null) === (get('user')?.id ?? null)) return false;
  console.warn(`Not saving ${what}: another window switched the stored account.`);
  // The page tells the user (app.js): an edit shown here was not saved.
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(STORED_ACCOUNT_CHANGED_EVENT));
  return true;
}

function markSessionSyncPending(sessionOrId, expectedOwnerId) {
  const sessionId = typeof sessionOrId === 'string' ? sessionOrId : sessionOrId?.id;
  if (!sessionId) return;
  const sessions = get('sessions') ?? [];
  const idx = sessions.findIndex(s => s?.id === sessionId);
  const pendingSession = typeof sessionOrId === 'object' ? sessionOrId : sessions[idx];
  if (pendingSession) addOwnerPendingSession(expectedOwnerId, pendingSession);
  if (!isCachedOwner(expectedOwnerId)) return;
  if (idx === -1) return;
  sessions[idx] = { ...sessions[idx], _syncPending: true };
  set('sessions', sessions);
}

function clearSessionSyncPending(sessionId, expectedOwnerId) {
  clearOwnerPendingSession(expectedOwnerId, sessionId);
  if (!isCachedOwner(expectedOwnerId)) return;
  const sessions = get('sessions') ?? [];
  const idx = sessions.findIndex(s => s?.id === sessionId);
  if (idx === -1 || sessions[idx]._syncPending !== true) return;
  const syncedSession = { ...sessions[idx] };
  delete syncedSession._syncPending;
  sessions[idx] = syncedSession;
  set('sessions', sessions);
}

function legacyUndoEnergyTarget(session, energy) {
  const maxEnergy = Number.isFinite(energy.maxEnergy) ? energy.maxEnergy : 100;
  let current = Number.isFinite(energy.currentEnergy) ? energy.currentEnergy : maxEnergy;
  if (Number.isFinite(session?._energyDeltaApplied)) {
    return Math.min(maxEnergy, Math.max(0, current - session._energyDeltaApplied));
  }
  if (session?.energyCost > 0) current = Math.min(maxEnergy, current + session.energyCost);
  if (session?.energyGain > 0) current = Math.max(0, current - session.energyGain);
  return current;
}

// ─── BUG-207C: XP as events ──────────────────────────────────────────────────
//
// The profile upload carried total_xp, this device's total: two devices (or an
// app left open for days, which pulls only at launch, reconnect and a manual
// sync) each added to their own older total, and the later upload overwrote
// the other's gains (BUG-207). Each change of XP is now also an event with a
// key of its own (`session:<id>` +finalXP, `undo:<id>` -finalXP,
// `weekly:<date>` +60), sent with apply_xp_events() (021) before the profile,
// which then leaves total_xp out: the server adds each key once, so an event
// sent twice (a retry, another tab, both devices' weekly bonus) counts once.
// Kept per owner until the server confirms them; in this page's memory when
// they cannot be stored (storage full), and the profile snapshot then holds
// the total for a reload (_reloadOnlyTotals).
// Until 021 is applied (the RPC is missing, PGRST202), the upload carries
// total_xp as before, and the events its total holds go once it is confirmed:
// sent after 021 is applied, they would count twice. Design:
// docs/bug-207-xp-events.md.
const XP_EVENTS_PENDING_KEY = 'xpEventsPending';
const XP_EVENT_KEY = /^[a-z]{1,20}:[A-Za-z0-9_.:-]{1,100}$/;   // 021's CHECK
const XP_EVENT_MAX_DELTA = 100000;                             // 021's CHECK
const XP_EVENTS_PER_CALL = 200;                                // 021's limit
// ownerId -> { events: Map(key -> delta), stale: Map(key -> delta) }: the
// events this page holds, and those stored that it no longer waits for.
const _unstoredXpEvents = new Map();
// ownerId -> Map(event key -> Session id): undos replayed from the deletion
// log whose event this page holds only in memory; their entries settle once
// the server confirms it (recoverPendingSessionDeletions).
const _settleOnXpConfirm = new Map();
// Not called again until the app is opened next (as BUG-128's s_since).
let _xpEventsRpcMissing = false;
// This page's calls per owner, started and answered: a pull's answer is
// ambiguous when one ran while its queries did (pulledTotalXP).
const _xpSends = new Map();   // ownerId -> { started, settled }

const xpSendCounts = ownerId => {
  if (!_xpSends.has(ownerId)) _xpSends.set(ownerId, { started: 0, settled: 0 });
  return _xpSends.get(ownerId);
};

// BUG-243: the pages of this browser share the events waiting (localStorage),
// not their calls: another page's call applied by the server, its answer not
// back, has a pull here count its events twice (the server's total and those
// waiting); one applied after the queries read and answered before the pull
// writes, not at all. So a call holds the owner's lock (Web Locks, shared by
// the browser's pages) from its first call to its last answer, and a pull
// holds it, shared, from its queries to their answers (pulledTotalXP).
// Waiting longer than this (a call or query that does not end), or without
// Web Locks, each goes on without it, as before (BUG-253: a session's upload
// and delete too).
const LOCK_WAIT_MS = 10000;
// BUG-252 (#384 review): the events a call holding the lock had the server
// record (all of its batch new: none recorded before, none refused), shared by
// the pages, each with the number of its call (one more each time): those
// recorded after a pull's answers (which held the lock) are not in them.
// Gone from those waiting, they are added to the total it writes; not those
// of a call without the lock (a page on the version before BUG-243, one whose
// wait timed out, the whole row's upload), which may have been applied before
// the queries read. Dropped after this long, by the next call that records
// (all of its batch new) or pull holding the lock (BUG-254).
const XP_EVENTS_CONFIRMED_KEY = 'xpEventsConfirmed';
const XP_CONFIRMED_KEEP_MS = 10 * 60 * 1000;

/** Runs `task(held)` holding the Web Lock `name` (see above), or without it (held false). */
async function withLock(name, mode, task) {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  const { AbortController } = globalThis;
  if (typeof locks?.request !== 'function' || typeof AbortController !== 'function') return task(false);
  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), LOCK_WAIT_MS);
  let held = false;
  try {
    return await locks.request(name, { mode, signal: waiting.signal }, () => {
      held = true;
      clearTimeout(timer);
      return task(true);
    });
  } catch (error) {
    if (held) throw error;   // the task's own
    clearTimeout(timer);
    return task(false);      // waited too long, or no lock could be requested
  }
}

/** Runs `task(held)` holding the owner's XP lock (see above), or without it (held false). */
const withXpLock = (ownerId, mode, task) => withLock(`orbit-xp-events:${encodeURIComponent(String(ownerId))}`, mode, task);

function storedXpEvents(ownerId) {
  const stored = get(ownerSyncPendingKey(XP_EVENTS_PENDING_KEY, ownerId));
  if (stored?.ownerId !== ownerId || !stored.events || typeof stored.events !== 'object') return {};
  return Object.fromEntries(Object.entries(stored.events).filter(([, delta]) => Number.isInteger(delta)));
}

/** The owner's XP events waiting for the server: stored, and those only this page holds. */
function pendingXpEvents(ownerId) {
  if (!ownerId) return new Map();
  const held = _unstoredXpEvents.get(ownerId);
  const events = new Map();
  for (const [key, delta] of Object.entries(storedXpEvents(ownerId))) {
    if (held?.stale.get(key) !== delta) events.set(key, delta);
  }
  for (const [key, delta] of held?.events ?? []) events.set(key, delta);
  return events;
}

/** Whether the event is only in this page's memory: recorded, not stored (storage full). */
function xpEventHeldOnly(ownerId, key) {
  const held = _unstoredXpEvents.get(ownerId)?.events;
  return !!held?.has(key) && storedXpEvents(ownerId)[key] !== held.get(key);
}

/** Stores the owner's events (null: none), keeping in memory what cannot be stored. */
function storeXpEvents(ownerId, events) {
  const key = ownerSyncPendingKey(XP_EVENTS_PENDING_KEY, ownerId);
  const entries = Object.entries(events);
  if (!entries.length) {
    remove(key);
    _unstoredXpEvents.delete(ownerId);
    return;
  }
  if (set(key, { ownerId, events })) {
    _unstoredXpEvents.delete(ownerId);
    return;
  }
  // Storage full: this page holds them all and sends them (pendingXpEvents).
  // Those stored stay for a reload (#378 review: dropped, a reload lost them,
  // the user's total holding them); those this page no longer waits for
  // (sent) go, a smaller write: else a reload sends them again, counted once,
  // but a pull adds them to a total that holds them. If even that fails, this
  // page passes them over. A reload loses only the new ones: the profile
  // snapshot holds the total for it meanwhile (_reloadOnlyTotals).
  const stored = Object.entries(storedXpEvents(ownerId));
  const kept = stored.filter(([eventKey, delta]) => events[eventKey] === delta);
  let stale = new Map();
  if (kept.length < stored.length) {
    const written = kept.length ? set(key, { ownerId, events: Object.fromEntries(kept) }) : (remove(key), true);
    if (!written) stale = new Map(stored.filter(([eventKey, delta]) => events[eventKey] !== delta));
  }
  _unstoredXpEvents.set(ownerId, { events: new Map(entries), stale });
}

/**
 * BUG-207C: records a change of the owner's XP, to be sent (see above). The
 * same key again replaces it: it is the same change (an undo replayed from
 * the deletion log). Not without an owner, nor a key or delta the server
 * would refuse: the change then stays only in this device's total; nor while
 * a dev override backup exists: resetting it discards the XP gained meanwhile
 * (PRO-014Q; #378 review: sent, a pull brought it back). A guest's local user
 * has an id: its events stay here unsent, as its sessions do (signing in
 * replaces a guest's data, BUG-155).
 */
export function recordXpEvent(ownerId, key, delta) {
  if (!ownerId || !Number.isFinite(delta)) return;
  if (localStorage.getItem(FLAG_DEV_BACKUP)) return;
  const value = Math.round(delta);   // the server keeps whole XP
  if (value === 0) return;
  if (!XP_EVENT_KEY.test(key) || Math.abs(value) > XP_EVENT_MAX_DELTA) {
    console.warn(`XP event not recorded (the server would refuse it): ${key} ${value}`);
    return;
  }
  storeXpEvents(ownerId, { ...Object.fromEntries(pendingXpEvents(ownerId)), [key]: value });
}

/** BUG-252: the calls recorded (see XP_EVENTS_CONFIRMED_KEY): `{ seq, events: { key: { seq, delta, at } } }`. */
function confirmedXpEvents(ownerId) {
  const stored = get(ownerSyncPendingKey(XP_EVENTS_CONFIRMED_KEY, ownerId));
  if (stored?.ownerId !== ownerId || !Number.isInteger(stored.seq) || !stored.events
    || typeof stored.events !== 'object') return { seq: 0, events: {} };
  return stored;
}

/**
 * BUG-252: records the batch a call holding the lock had the server record
 * (before they go from those waiting: a pull writing meanwhile in another page
 * finds them in one or the other). Not stored (storage full): a pull writing
 * meanwhile leaves them out, as before BUG-243, until the next one.
 */
function recordXpEventsConfirmed(ownerId, batch) {
  const { seq, events } = confirmedXpEvents(ownerId);
  const now = Date.now();
  const kept = recentXpConfirmations(events, now);
  for (const [key, delta] of batch) kept[key] = { seq: seq + 1, delta, at: now };
  set(ownerSyncPendingKey(XP_EVENTS_CONFIRMED_KEY, ownerId), { ownerId, seq: seq + 1, events: kept });
}

/** Those of `events` recorded less than XP_CONFIRMED_KEEP_MS before `now`. */
const recentXpConfirmations = (events, now) => Object.fromEntries(Object.entries(events)
  .filter(([, entry]) => Number.isInteger(entry?.seq) && now - entry.at < XP_CONFIRMED_KEEP_MS));

/**
 * BUG-254 (#385 review): at a pull's answers, holding the lock (shared: no
 * call holding it writes the record meanwhile; another pull drops the same),
 * drops those older than XP_CONFIRMED_KEEP_MS, keeping its number; returns
 * that. Only the next call dropped them: none made, they stayed (a week after
 * 250 confirmed at once, 21 kB).
 */
function pruneXpConfirmations(ownerId) {
  const { seq, events } = confirmedXpEvents(ownerId);
  const recent = recentXpConfirmations(events, Date.now());
  if (Object.keys(recent).length < Object.keys(events).length) {
    set(ownerSyncPendingKey(XP_EVENTS_CONFIRMED_KEY, ownerId), { ownerId, seq, events: recent });
  }
  return seq;
}

/** The events sent (key, delta) go: those still as they were sent. */
function forgetXpEvents(ownerId, sent) {
  const events = Object.fromEntries(pendingXpEvents(ownerId));
  const forgotten = [];
  for (const [key, delta] of sent) {
    if (events[key] !== delta) continue;
    delete events[key];
    forgotten.push(key);
  }
  if (forgotten.length) storeXpEvents(ownerId, events);
  // An undo replayed with its event only here: the server has it now.
  const deferred = _settleOnXpConfirm.get(ownerId);
  for (const key of deferred ? forgotten : []) {
    const sessionId = deferred.get(key);
    if (!sessionId) continue;
    deferred.delete(key);
    try {
      recordSessionDeletionLocalSettled(ownerId, sessionId, new Date().toISOString());
    } catch (error) {
      console.warn('Session deletion recovery checkpoint could not be updated.', error);
    }
  }
}

/**
 * BUG-207C: the XP total a pull writes: the server's, with the owner's events
 * not yet confirmed (gains made here it has not received). `queried`: this
 * page's calls when the queries were sent. One that ran while they did, or
 * still runs, may or may not be in the answer, its events gone from those
 * waiting or not yet: the cache's total is kept, which holds them, and the
 * next pull brings the other devices' gains. Until 021 is applied, the
 * server's, as before (the uploads carry the total).
 * BUG-243: with the lock held for the queries, no other page's call holding
 * it ran while they did. BUG-252: those it ran since (`queried.confirmedSeq`:
 * the last recorded at the answers) the answer does not hold; their events,
 * gone from those waiting, are added. #384 added those waiting at the answers
 * and gone since, but one sent without the lock may have been applied before
 * the queries read: it counted twice.
 */
function pulledTotalXP(ownerId, serverTotal, queried, cachedUser) {
  if (_xpEventsRpcMissing) return serverTotal;
  const now = xpSendCounts(ownerId);
  const sentMeanwhile = now.started !== queried.started || now.settled !== queried.settled
    || now.started !== now.settled;
  if (sentMeanwhile && cachedUser && Number.isFinite(cachedUser.totalXP)) return cachedUser.totalXP;
  let total = Number.isFinite(serverTotal) ? serverTotal : 0;
  const events = pendingXpEvents(ownerId);
  const confirmed = Number.isInteger(queried.confirmedSeq) ? confirmedXpEvents(ownerId).events : {};
  for (const [key, entry] of Object.entries(confirmed)) {
    if (!events.has(key) && entry?.seq > queried.confirmedSeq && Number.isInteger(entry.delta)) events.set(key, entry.delta);
  }
  for (const delta of events.values()) total += delta;
  return Math.max(0, total);
}

/**
 * HW-110: what this owner still has waiting for the server, read only from the
 * existing owner-scoped pending sidecars. `total` counts Sessions and Session
 * deletions one by one, and each of tasks／profile／Energy as one change.
 */
export function getPendingSyncSummary(ownerId) {
  const empty = { sessions: 0, deletions: 0, tasks: false, profile: false, energy: false, total: 0 };
  if (!ownerId) return empty;
  const hasSnapshot = baseKey => Boolean(loadOwnerPendingSnapshot(baseKey, ownerId).snapshot);
  const deletionLog = loadSessionDeletionLog(ownerId);
  // BUG-221: also those only the cache marks (the pending list could not be
  // written: storage full), which the next pull sends (BUG-212), when the
  // cache is this owner's; and, as the pull, none undone here.
  const waitingSessionIds = new Set(loadOwnerPendingSessions(ownerId).map(session => session.id));
  if (isCachedOwner(ownerId)) markedIdsOf(get('sessions')).forEach(id => waitingSessionIds.add(id));
  const undoneIds = new Set(Object.keys(deletionLog));
  const sessions = [...waitingSessionIds].filter(id => !undoneIds.has(id)).length;
  const deletions = Object.values(deletionLog)
    .filter(entry => !entry.remoteConfirmedAt).length;
  // Also changes kept in this page's memory, their snapshot not stored (BUG-206).
  // One a stored snapshot held waits with it, if it still does (#363 review).
  const tasks = hasSnapshot(TASK_SYNC_PENDING_KEY) || keepsUnsnapshottedTaskChange(ownerId);
  // BUG-207C: XP events are the profile's too.
  const profile = hasSnapshot(PROFILE_SYNC_PENDING_KEY) || pendingXpEvents(ownerId).size > 0;
  const energy = hasSnapshot(ENERGY_SYNC_PENDING_KEY);
  return {
    sessions, deletions, tasks, profile, energy,
    total: sessions + deletions + Number(tasks) + Number(profile) + Number(energy),
  };
}

/**
 * Marks an undo settled here (its log entry's targets go, BUG-244), unless
 * its XP event is only in this page's memory (storage full): settled, a
 * reload lost the undo (#379 review). It then settles once the server
 * confirms the event (forgetXpEvents); until then a reload replays it.
 * Nor while its Session is still in the stored list (`sessionsStored` false:
 * the list could not be written): the next launch's replay drops it there,
 * then settles. Settled, the entry was cleared once the cloud confirmed the
 * deletion, and the Session came back here (#380 review).
 * Throws when the log cannot be written.
 * @returns {boolean} whether it was settled now
 */
export function settleSessionDeletion(ownerId, sessionId, settledAt = new Date().toISOString(), {
  sessionsStored = true,
} = {}) {
  const key = `undo:${sessionId}`;
  const heldOnly = xpEventHeldOnly(ownerId, key);
  if (heldOnly || !sessionsStored) {
    if (heldOnly && sessionsStored) {
      if (!_settleOnXpConfirm.has(ownerId)) _settleOnXpConfirm.set(ownerId, new Map());
      _settleOnXpConfirm.get(ownerId).set(key, sessionId);
    }
    // BUG-248: what a reload replays meanwhile is its XP event alone (the one
    // held: from the Session when the entry had none), not its targets.
    try {
      recordSessionDeletionTargetsApplied(ownerId, sessionId, _unstoredXpEvents.get(ownerId)?.events.get(key));
    } catch (error) {
      console.warn('Session deletion recovery checkpoint could not be updated.', error);
    }
    return false;
  }
  recordSessionDeletionLocalSettled(ownerId, sessionId, settledAt);
  return true;
}

/**
 * Finish an undo interrupted after its durable deletion journal was written.
 * Journal targets make the user/Energy writes idempotent across partial local
 * persistence; settled entries only filter a resurfaced Session.
 */
export function recoverPendingSessionDeletions(ownerId, recoveredAt = new Date().toISOString()) {
  if (!isCachedOwner(ownerId)) return { recoveredIds: [], settledIds: [] };
  const entries = loadSessionDeletionLog(ownerId);
  const entryList = Object.values(entries);
  if (!entryList.length) return { recoveredIds: [], settledIds: [] };

  let sessions = get('sessions') ?? [];
  const user = get('user');
  const energy = get('energy') ?? { currentEnergy: 100, maxEnergy: 100, lastResetDate: '' };
  const recoveredIds = [];
  const unsettledEntries = entryList.filter(entry => !entry.localSettledAt);
  // BUG-248: those whose targets were applied replay their XP event alone.
  const targetsApplied = entry => entry.recovery?.applied === true;

  for (const entry of entryList) {
    const session = sessions.find(candidate => candidate?.id === entry.sessionId);
    if (!entry.localSettledAt && targetsApplied(entry)) {
      if (Number.isFinite(entry.recovery.xpDelta)) recordXpEvent(ownerId, `undo:${entry.sessionId}`, entry.recovery.xpDelta);
      recoveredIds.push(entry.sessionId);
    } else if (!entry.localSettledAt) {
      const targetTotalXP = entry.recovery?.targetTotalXP;
      const targetEnergyCurrent = entry.recovery?.targetEnergyCurrent;
      // BUG-245: only while its Session is still here, the undo stopped
      // before it saved the user. Gone, it may have saved it, and gains since
      // count: set back to the target, a snapshot carrying the total (a reload
      // after storage was full) wrote that over them on the server. The XP
      // there goes as the event below; a pull brings this device's in line.
      if (user && session) {
        user.totalXP = Number.isFinite(targetTotalXP)
          ? targetTotalXP
          : Math.max(0, (user.totalXP || 0) - (session.finalXP || 0));
      }
      // BUG-207C: the undo's event, as the undo records it (it may not have
      // been stored before it stopped); sent again, it counts once.
      const xpDelta = entry.recovery?.xpDelta ?? (session ? -(session.finalXP || 0) : null);
      // One from before BUG-207C, its Session gone, has none: the undo saved
      // the user, its snapshot then the old one, carrying the total (#378
      // reviews: unless it stopped right before, a thrown write; this device
      // and the server then keep that Session's XP. Its total written here
      // instead went over every gain since).
      if (Number.isFinite(xpDelta)) recordXpEvent(ownerId, `undo:${entry.sessionId}`, xpDelta);
      if (Number.isFinite(targetEnergyCurrent)) energy.currentEnergy = Math.min(
        energy.maxEnergy,
        Math.max(0, targetEnergyCurrent),
      );
      else if (session) energy.currentEnergy = legacyUndoEnergyTarget(session, energy);
      recoveredIds.push(entry.sessionId);
    }
    sessions = sessions.filter(candidate => candidate?.id !== entry.sessionId);
  }

  // Complete all canonical writes before checkpointing the journal. One that
  // fails (storage full) leaves entries unsettled so the same targets replay
  // (#379 review: set() returns false, it does not throw; the checkpoint,
  // smaller since BUG-244, was written and the targets went with it).
  const written = [
    set('sessions', sessions),
    !user || set('user', user),
    set('energy', energy),
  ].every(Boolean);
  if (unsettledEntries.some(entry => !targetsApplied(entry))) {
    if (user) writeProfileSnapshot(ownerId, user);
    writeEnergySnapshot(ownerId, energy);
    // BUG-218 (#353 review): energy written here, as `saveEnergy` marks it.
    markEnergySavedHere(ownerId);
  }
  const settledIds = written
    ? unsettledEntries
      .filter(entry => settleSessionDeletion(ownerId, entry.sessionId, recoveredAt))
      .map(entry => entry.sessionId)
    : [];

  return { recoveredIds, settledIds };
}

// ─── Field maps: snake_case DB row ↔ camelCase JS object ─────────────────────
//
// Each entry: [jsKey, dbKey, fromRow(row), toRow(obj)]
// fromRow/toRow carry the per-field default semantics（`||` 與 `??` 刻意不同，
// 例如 last_streak_date 讀 null→'' 但寫 ''→null）verbatim — locked by
// tests/unit/storage-mapping.test.js. Adding a synced field = one new row here
// (+ DB migration). toRow = null marks read-only fields never written back.
//
// PRO-014E2: is_public and display_name are read here but written only by
// leaderboardPublic.savePublicSettings(), which waits for the server. A whole-
// profile push from a device with an older copy could otherwise switch the
// leaderboard back on or off, or wipe the public name.

const PROFILE_FIELDS = [
  ['name',                   'name',                      p => p.name,                              u => u.name],
  ['totalXP',                'total_xp',                  p => p.total_xp,                          u => u.totalXP              || 0],
  ['streakDays',             'streak_days',               p => p.streak_days,                       u => u.streakDays           || 0],
  ['lastStreakDate',         'last_streak_date',          p => p.last_streak_date         || '',    u => u.lastStreakDate       || null],
  ['lastWeeklyBonusDate',    'last_weekly_bonus_date',    p => p.last_weekly_bonus_date   || '',    u => u.lastWeeklyBonusDate  || null],
  ['morningState',           'morning_state',             p => p.morning_state,                     u => u.morningState         || 'normal'],
  ['mode',                   'mode',                      p => p.mode,                              u => u.mode                 || 'normal'],
  ['isPublic',               'is_public',                 p => p.is_public                ?? false, null],
  ['displayName',            'display_name',              p => p.display_name             ?? null,  null],
  ['titleTemplate',          'title_template',            p => p.title_template           || 'rpg', u => u.titleTemplate        || 'rpg'],
  ['customTitle',            'custom_title',              p => p.custom_title             || '',    u => u.customTitle          || null],
  ['newDayHour',             'new_day_hour',              p => p.new_day_hour             ?? 5,     u => u.newDayHour           ?? 5],
  ['isPro',                  'is_pro',                    p => p.is_pro                   ?? false, u => u.isPro                ?? false],
  ['proExpiresAt',           'pro_expires_at',            p => p.pro_expires_at           || null,  u => u.proExpiresAt         ?? null],
  ['trialStartedAt',         'trial_started_at',          p => p.trial_started_at         || null,  u => u.trialStartedAt       ?? null],
  ['streakShieldCount',      'streak_shield_count',       p => p.streak_shield_count      ?? 2,     u => u.streakShieldCount    ?? 2],
  ['streakShieldResetMonth', 'streak_shield_reset_month', p => p.streak_shield_reset_month || '',   u => u.streakShieldResetMonth || ''],
  ['streakUnlockUsed',       'streak_unlock_used',        p => p.streak_unlock_used       ?? false, u => u.streakUnlockUsed     ?? false],
  ['focusDefaultMinutes',    'focus_default_minutes',     p => p.focus_default_minutes    ?? null,  u => u.focusDefaultMinutes  ?? null],
  ['focusSoundEnabled',      'focus_sound_enabled',       p => p.focus_sound_enabled      ?? true,  u => u.focusSoundEnabled    ?? true],
];

const TASK_FIELDS = [
  ['id',                  'id',                    t => t.id,                       t => t.id],
  ['name',                'name',                  t => t.name,                     t => t.name],
  ['category',            'category',              t => t.category,                 t => t.category],
  ['impactType',          'impact_type',           t => t.impact_type,              t => t.impactType],
  ['taskNature',          'task_nature',           t => t.task_nature,              t => t.taskNature],
  ['value',               'value',                 t => t.value,                    t => t.value],
  ['difficulty',          'difficulty',            t => t.difficulty,               t => t.difficulty],
  ['resistance',          'resistance',            t => t.resistance,               t => t.resistance],
  ['emoji',               'emoji',                 t => t.emoji            || null, t => t.emoji               || null],
  ['dailyXpCap',          'daily_xp_cap',          t => t.daily_xp_cap,             t => t.dailyXpCap          ?? 100],
  ['cooldownMinutes',     'cooldown_minutes',      t => t.cooldown_minutes,         t => t.cooldownMinutes     ?? 0],
  ['minEffectiveMinutes', 'min_effective_minutes', t => t.min_effective_minutes,    t => t.minEffectiveMinutes ?? 0],
  ['isDefault',           'is_default',            t => t.is_default,               t => t.isDefault           ?? false],
  ['reason',              'reason',                t => t.reason           || null, t => t.reason              || null],
  ['successCriteria',     'success_criteria',      t => t.success_criteria || null, t => t.successCriteria     || null],
  ['valueConfidence',     'value_confidence',      t => t.value_confidence,         t => t.valueConfidence     ?? 100],
  ['createdAt',           'created_at',            t => t.created_at,               null],
  // BUG-128 (020): the day the task was changed into S, so the S-task limit
  // holds on every device. Only an S task carries it.
  ['sSince',              's_since',               t => t.s_since          || null, t => (t.value === 'S' ? t.sSince || null : null)],
];

const SESSION_FIELDS = [
  ['id',              'id',               s => s.id,                     s => s.id],
  ['taskId',          'task_id',          s => s.task_id      || null,   s => s.taskId    || null],
  ['taskName',        'task_name',        s => s.task_name,              s => s.taskName],
  ['taskEmoji',       'task_emoji',       s => s.task_emoji   || null,   s => s.taskEmoji || null],
  ['date',            'date',             s => s.date,                   s => s.date],
  ['startedAt',       'started_at',       s => s.started_at,             s => s.startedAt],
  ['completedAt',     'completed_at',     s => s.completed_at,           s => s.completedAt],
  ['durationMinutes', 'duration_minutes', s => s.duration_minutes,       s => s.durationMinutes],
  ['result',          'result',           s => s.result,                 s => s.result],
  ['baseXP',          'base_xp',          s => s.base_xp,                s => s.baseXP],
  ['finalXP',         'final_xp',         s => s.final_xp,               s => s.finalXP],
  ['energyCost',      'energy_cost',      s => s.energy_cost,            s => s.energyCost],
  ['energyGain',      'energy_gain',      s => s.energy_gain,            s => s.energyGain],
  ['impactType',      'impact_type',      s => s.impact_type,            s => s.impactType],
  ['taskNature',      'task_nature',      s => s.task_nature,            s => s.taskNature],
  ['value',           'value',            s => s.value,                  s => s.value],
  ['resistance',      'resistance',       s => s.resistance,             s => s.resistance],
  ['isProductiveXP',  'is_productive_xp', s => s.is_productive_xp,       s => s.isProductiveXP],
  ['taskIconImg',     'task_icon_img',    s => s.task_icon_img || null,  null], // 本機圖示不上雲
];

// BUG-262C: the morning answer and the day it answers (migration 023). Read
// as null where the server has no answer, or no such column yet. Written as a
// pair, only when it answers this energy's reset, or not at all
// (`morningAnswerOf`); `upsertEnergy` leaves both out then.
const ENERGY_FIELDS = [
  ['currentEnergy',  'current_energy',   e => e.current_energy,          en => en.currentEnergy],
  ['maxEnergy',      'max_energy',       e => e.max_energy,              en => en.maxEnergy],
  ['lastResetDate',  'last_reset_date',  e => e.last_reset_date || '',   en => en.lastResetDate || null],
  ['morningState',   'morning_state',    e => e.morning_state ?? null,   en => morningAnswerOf(en)?.morningState ?? null],
  ['morningStateOn', 'morning_state_on', e => e.morning_state_on ?? null, en => morningAnswerOf(en)?.morningStateOn ?? null],
];

/** DB row → JS object（依 fields 表）。 */
function fromRow(fields, row) {
  const obj = {};
  for (const [jsKey, , read] of fields) obj[jsKey] = read(row);
  return obj;
}

/** JS object → DB payload（依 fields 表；toRow 為 null 的欄位不寫回）。 */
function toRow(fields, obj) {
  const row = {};
  for (const [, dbKey, , write] of fields) if (write) row[dbKey] = write(obj);
  return row;
}

// BUG-150/151: `sessions.task_id` is a uuid referencing tasks(id). An id that
// is not a uuid (the tour's 'tour-task') can never be stored, and a task
// deleted before its session reached the server (offline) can never be
// referenced: the insert failed every time and the session stayed "待同步"
// for good. Such a session is kept without the link, as the schema's
// ON DELETE SET NULL does when a task is deleted later.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isTaskLinkMissing(error) {
  if (error?.code !== '23503') return false;
  return /task_id/.test(`${error.message ?? ''} ${error.details ?? ''}`);
}

// Only a task this device no longer has is gone: one it still has may just
// not be uploaded yet (it is pushed before the next pull), so its session
// waits for it. Another account's cache here says nothing either way.
function isTaskGoneHere(ownerId, taskId) {
  if (!isCachedOwner(ownerId)) return false;
  const tasks = get('tasks');
  if (!Array.isArray(tasks) || tasks.some(task => task?.id === taskId)) return false;
  // The list waiting to upload counts too: the cache write can fail (quota)
  // while the upload still sends the task (#302 review).
  const pending = loadOwnerPendingSnapshot(TASK_SYNC_PENDING_KEY, ownerId).snapshot?.value;
  return !(Array.isArray(pending) && pending.some(task => task?.id === taskId));
}

// BUG-150: the tour's task ('tour-task', tour.js) lives only in memory while
// the tour shows it, and no uuid column takes its id. Known by its id as well:
// the settings page rebuilds an edited task without `isTutorial`.
const TOUR_TASK_ID = 'tour-task';
const isTourTask = task => task?.isTutorial === true || task?.id === TOUR_TASK_ID;

// ─── Supabase async operations ────────────────────────────────────────────────

/**
 * BUG-224: a pull could not store the account's data in this device's cache
 * (storage full) over another's, and left no one's (BUG-220). The app says so
 * rather than asking to check the connection.
 */
export class AccountCacheNotStoredError extends Error {
  constructor(ownerId) {
    super('Could not store the account\'s data in this device\'s cache');
    this.name = 'AccountCacheNotStoredError';
    this.ownerId = ownerId;
  }
}

export class OwnerSessionChangedError extends Error {
  constructor(expectedOwnerId, actualOwnerId = null) {
    super(`Authenticated owner changed during sync (expected ${expectedOwnerId}, received ${actualOwnerId || 'none'})`);
    this.name = 'OwnerSessionChangedError';
    this.expectedOwnerId = expectedOwnerId;
    this.actualOwnerId = actualOwnerId;
  }
}

// PRO-014C: start_trial() returns a timestamptz, which PostgREST renders as an
// ISO string. Anything else means the response is not the contract, and a trial
// must not be recorded from a value this client cannot read.
function _normalizeTrialTimestamp(value) {
  if (typeof value !== 'string') return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : new Date(parsed).toISOString();
}

// PRO-014P: failures that say nothing about the entitlement. `status: 0` is how
// the bundled client reports a network failure or a timeout (it does not
// throw); 408, 429 and 5xx are the server or a proxy being unavailable; and
// PostgREST's JWT errors are about the token (a device with a wrong clock gets
// them on every call), not about the user. The snapshot outlives these only up
// to SNAPSHOT_TTL_MS. Everything else (401/403, a missing RPC, a contract
// mismatch) is an answer and still drops it.
const TRANSIENT_JWT_ERROR_CODES = new Set(['PGRST301', 'PGRST303']);
function _isTransientRpcFailure(status, error) {
  if (status === 0 || status === 408 || status === 429) return true;
  if (Number.isInteger(status) && status >= 500) return true;
  return TRANSIENT_JWT_ERROR_CODES.has(error?.code);
}

// PRO-014L2: grant_streak_unlock() answers one row. Anything that does not fit
// the contract is not acted on: a misread answer could write Pro into the
// legacy profile or spend the local "already used" flag.
const STREAK_UNLOCK_STATUSES = new Set(['granted', 'already_granted', 'active_entitlement', 'not_eligible']);
function _parseStreakUnlockResponse(data) {
  const row = Array.isArray(data) ? (data.length === 1 ? data[0] : null) : data;
  if (!row || typeof row !== 'object') return null;
  const { status, granted, is_active: isActive, paid_active: paidActive } = row;
  if (!STREAK_UNLOCK_STATUSES.has(status)) return null;
  if (typeof granted !== 'boolean' || granted !== (status === 'granted')) return null;
  if (typeof isActive !== 'boolean' || typeof paidActive !== 'boolean') return null;
  if (paidActive && !isActive) return null;                       // paid is always active
  if (status === 'granted' && !paidActive) return null;           // a grant is paid
  const timestamp = value => (value === null || value === undefined ? null : _normalizeTrialTimestamp(value));
  const expiresAt = timestamp(row.expires_at);
  const grantedAt = timestamp(row.granted_at);
  if (row.expires_at != null && expiresAt === null) return null;  // present but not a time
  if (row.granted_at != null && grantedAt === null) return null;
  if (status === 'granted' && (expiresAt === null || grantedAt === null)) return null;
  if (status === 'already_granted' && grantedAt === null) return null;
  return { status, granted, isActive, paidActive, expiresAt, grantedAt };
}

// The legacy profile's paid Pro may only grow: a lifetime profile, or one that
// already runs past the server's end, stays as it is. A free profile also has
// no end date, so "no date" only means lifetime when isPro is true.
function _extendsLegacyPro(user, expiresAt) {
  if (user.isPro === true && !user.proExpiresAt) return false;
  if (user.isPro === true && expiresAt !== null) {
    const current = Date.parse(user.proExpiresAt);
    if (!Number.isNaN(current) && current >= Date.parse(expiresAt)) return false;
  }
  return true;
}

/**
 * BUG-242: runs `task` holding the owner's opt-out lock (Web Locks, see
 * withLock), so that two tabs pulling at once decide and send a legacy
 * opt-out one after the other: the second then reads what the first cleared,
 * not what both read before (sent twice, it could undo an "on the
 * leaderboard" chosen in between). Without the lock, as before.
 */
const withOptOutLock = (ownerId, task) => withLock(
  `orbit-leaderboard-opt-out:${encodeURIComponent(String(ownerId))}`, 'exclusive', task);

/** PRO-014E2: sends a legacy leaderboard opt-out; throws unless a row is confirmed updated. */
async function sendLeaderboardOptOut(userId) {
  const { data, error } = await supabase.from('profiles')
    .update({ is_public: false })
    .eq('user_id', userId)
    .select('user_id');
  if (error) throw error;
  if (!data?.length) throw new Error('Leaderboard opt-out updated no profile row');
}

export const db = {

  async _session() {
    const { data: { session } } = await supabase.auth.getSession();
    return session;
  },

  /**
   * PRO-014Q S0 (B1): a guest's profile exists only on this device, so the dev
   * reset must not delete it. Returns the backup when it was taken from the
   * current local user and there is no Supabase session — that local user is
   * a guest and the backup is its pre-simulation profile. A backup from
   * another account, or any signed-in user, returns null and is discarded.
   */
  async readGuestDevBackup() {
    let backup = null;
    try { backup = JSON.parse(localStorage.getItem(FLAG_DEV_BACKUP)); } catch { return null; }
    const localUserId = get('user')?.id;
    if (!localUserId || backup?.id !== localUserId) return null;
    let result = null;
    try { result = await supabase.auth.getSession(); } catch { return null; }
    // A guest never stored a session, so the read succeeds empty. An error
    // means a stored session could not be refreshed (offline, expired token):
    // that is a signed-in account, whose stale backup must not be written back
    // over newer server data.
    if (result?.error || result?.data?.session) return null;
    // The refresh attempt can sign the account out, which clears the user.
    if (get('user')?.id !== backup.id) return null;
    return backup;
  },

  async _assertOwner(expectedOwnerId) {
    const session = await this._session();
    const actualOwnerId = session?.user?.id || null;
    if (!expectedOwnerId || actualOwnerId !== expectedOwnerId) {
      throw new OwnerSessionChangedError(expectedOwnerId, actualOwnerId);
    }
    return session;
  },

  /** Pull all user data from Supabase → write into localStorage cache. */
  async loadFromRemote(userId) {
    await this._assertOwner(userId);

    // Push any locally pending changes before overwriting with remote data
    const localUser = get('user');
    const answersAtStart = morningAnswersSavedHere(userId);   // BUG-260
    const {
      key: pendingProfileKey,
      snapshot: storedProfile,
    } = loadOwnerPendingSnapshot(PROFILE_SYNC_PENDING_KEY, userId);
    // BUG-238: after a reload, as the cache holds it, as writeProfileSnapshot
    // writes it (a total, a legacy opt-out, as the stored one holds them).
    recoverUnstoredSnapshot(PROFILE_SYNC_PENDING_KEY, userId, pendingProfileKey, storedProfile, 'user', cached => {
      const snapshot = createProfileSnapshot(userId, cached, { carriesTotal: carriesTotalXP(userId, storedProfile) });
      return holdsLegacyOptOut(userId, storedProfile) ? { ...snapshot, [LEGACY_OPT_OUT_FIELD]: true } : snapshot;
    });
    // BUG-246: a newer one this page could not store goes in its place.
    const pendingProfile = unstoredInPlaceOf(pendingProfileKey, storedProfile) ?? storedProfile;
    const sessionDeletionLog = loadSessionDeletionLog(userId);
    const deletedSessionIds = new Set(Object.keys(sessionDeletionLog));
    // BUG-211: what this device had when the pull started; compared with what
    // it has when the pull writes (sessionsChangedDuringPull).
    const startedWith = sessionSnapshot(userId);
    const cachedSessions = localUser?.id === userId
      ? filterDeletedSessions(get('sessions') ?? [], deletedSessionIds)
      : [];
    const ownerPendingSessions = filterDeletedSessions(
      loadOwnerPendingSessions(userId),
      deletedSessionIds,
    );
    // BUG-212: waiting are those in the pending list and those the cache marks
    // (the list could not be written: storage full). The merge drops the
    // cache's marks, the cache being its "remote" side.
    const waitingIds = new Set([
      ...ownerPendingSessions.map(session => session.id),
      ...cachedSessions.filter(session => session?.id && session._syncPending === true).map(session => session.id),
    ]);
    const localSessions = mergeSessionsById(cachedSessions, ownerPendingSessions)
      .map(session => waitingIds.has(session.id)
        ? { ...session, _syncPending: true }
        : session);
    const pendingProfileValue = pendingProfile?.ownerId === userId
      ? pendingProfile.value
      : localUser?._syncPending && localUser?.id === userId
        ? (() => {
            const userToSync = { ...localUser };
            delete userToSync._syncPending;
            return userToSync;
          })()
        : null;
    if (pendingProfileValue) {
      try {
        // PRO-014E2: keep a legacy opt-out this snapshot may hold before the
        // push below clears it (sent after this block).
        keepLegacyLeaderboardOptOut(userId, pendingProfile);
        // BUG-207C: its XP as events, then the row; with total_xp when it was
        // written before they were (the cached user's mark, as old).
        const synced = await this.syncProfile(pendingProfileValue, userId, {
          // BUG-245: the cached user's, as the snapshot this page wrote of it;
          // BUG-247: as its mark says that snapshot was.
          wholeRow: uploadsTotalXP(userId, pendingProfile?.ownerId === userId
            ? pendingProfile
            : createProfileSnapshot(userId, pendingProfileValue, {
              carriesTotal: localUser._syncPending !== PROFILE_SNAPSHOT_XP,
            })),
        });
        if (!synced) throw new Error('No authenticated profile sync session');
        if (pendingProfile?.ownerId === userId) {
          // BUG-240: sent from the v1.21 global key (the account's own could
          // not be stored), it may have been migrated there meanwhile (a sync
          // status read), and replaced there since: the account's own key
          // then holds it. Nothing of theirs was there when this pull
          // started: what is there now is the one sent, moved, or a save's
          // since, which holds an opt-out only if it took it over (from the
          // moved one, or kept in the key when the global one went: sent
          // below). BUG-241: decided again once the opt-out is sent, as it
          // may have been moved only then (left, the next pull uploaded it
          // again, over another device's values).
          const heldIn = () => (pendingProfileKey === PROFILE_SYNC_PENDING_KEY
            && get(pendingProfileKey)?.ownerId !== userId
            ? ownerSyncPendingKey(PROFILE_SYNC_PENDING_KEY, userId)
            : pendingProfileKey);
          // BUG-227: one that cannot be stored (storage full) is sent now,
          // before the snapshot, its only holder, goes; unless a choice made
          // in settings while the upload ran superseded it (#370 Codex
          // review). BUG-236/239: as the snapshot stored now holds it, not
          // the one sent: a choice made in another tab may have stripped it;
          // the one sent without it may hold it now (a v1.21 global one
          // migrated here, an older version's tab), cleared unsent; replaced,
          // the save that replaced it kept it, sent now (left to the next
          // pull, this one read is_public back meanwhile). Gone, a pull in
          // another tab sent it, or an upload that settled stored it in the
          // key, sent below.
          await withOptOutLock(userId, async () => {
            if (keepLegacyLeaderboardOptOut(userId, get(heldIn()))) return;
            await sendLeaderboardOptOut(userId);
            // Sent: a save meanwhile kept it in the snapshot it wrote, which
            // would send it again.
            stripLegacyOptOuts(userId);
          });
          const settledKey = heldIn();
          if (isSnapshotAsSent(get(settledKey), pendingProfile)) remove(settledKey);
          else settleUnstoredSnapshot(userId, pendingProfileKey, pendingProfile);
        }
      } catch (err) {
        console.warn('Could not push pending local profile before remote load:', err);
        throw err;
      }
    } else {
      // BUG-207C: events waiting without a profile snapshot (written in
      // another tab, or the snapshot could not be stored), sent before the
      // query below reads the total.
      try {
        const sent = await this.sendXpEvents(userId);
        if (!sent) throw new Error('No authenticated XP sync session');
      } catch (err) {
        console.warn('Could not send pending XP events before remote load:', err);
        throw err;
      }
    }
    // PRO-014E2: an offline opt-out of v1.41.17 or earlier (see
    // keepLegacyLeaderboardOptOut), sent before the pull below reads is_public
    // back. Kept until a row is confirmed updated, so a failure retries.
    // BUG-227 (#370 Codex review): not once a choice made in settings
    // superseded it, there or in another tab, which cannot clear what this
    // page keeps in memory.
    const optOutKey = ownerSyncPendingKey(LEADERBOARD_OPT_OUT_PENDING_KEY, userId);
    // BUG-242: decided and sent holding the lock, as above.
    await withOptOutLock(userId, async () => {
      if (madeLeaderboardChoice(userId)) {
        remove(optOutKey);
        _legacyOptOutsInMemory.delete(userId);
      } else if (get(optOutKey)?.ownerId === userId || _legacyOptOutsInMemory.has(userId)) {
        await sendLeaderboardOptOut(userId);
        // BUG-240: as above. The key may have become storable during the
        // upload, after a save kept it in the snapshot it wrote.
        stripLegacyOptOuts(userId);
        remove(optOutKey);
        _legacyOptOutsInMemory.delete(userId);
      }
    });
    // BUG-216: the energy and task snapshots are read as they are sent, not
    // when the pull started: a save made while the pushes before them ran
    // wrote a newer one (and may have sent it), which the older one would undo
    // on the server.
    const {
      key: pendingEnergyKey,
      snapshot: storedEnergy,
    } = loadOwnerPendingSnapshot(ENERGY_SYNC_PENDING_KEY, userId);
    // BUG-238, BUG-246: as the profile's above.
    recoverUnstoredSnapshot(ENERGY_SYNC_PENDING_KEY, userId, pendingEnergyKey, storedEnergy, 'energy',
      cached => createPendingSnapshot(userId, cached));
    const pendingEnergy = unstoredInPlaceOf(pendingEnergyKey, storedEnergy) ?? storedEnergy;
    if (pendingEnergy?.ownerId === userId) {
      try {
        const synced = await this.upsertEnergy(pendingEnergy.value, userId);
        if (!synced) throw new Error('No authenticated Energy sync session');
        clearPendingSnapshot(pendingEnergyKey, pendingEnergy);
        settleUnstoredSnapshot(userId, pendingEnergyKey, pendingEnergy);
      } catch (err) {
        console.warn('Could not push pending local Energy before remote load:', err);
        throw err;
      }
    }
    // Tasks have no per-row merge below — `set('tasks', canonicalTasks)` is a
    // straight overwrite. A task the device never managed to upsert (offline,
    // flaky mobile network, rejected write) would therefore disappear on the
    // next launch, which is what "隔天任務就不見了" looked like. The mirror
    // image is just as bad: an unconfirmed delete would let the pull resurrect
    // the task. Replay both halves, and let either failing abort the pull so
    // the local cache stays authoritative.
    foldTaskTombstones(userId);   // BUG-231
    const {
      key: pendingTasksKey,
      snapshot: pendingTasks,
    } = loadOwnerPendingSnapshot(TASK_SYNC_PENDING_KEY, userId);
    if (pendingTasks?.ownerId === userId) {
      // BUG-229: the saves recorded up to now: a delete kept after is not this one's.
      const sentSeq = _taskSaveSeq;
      try {
        // BUG-230: one the server refuses does not hold back the rest, nor
        // the pull: it stays waiting, alone, and shows in the list.
        const value = pendingTasks.value ?? [];
        const refused = await upsertTasksKeepingRefused(this, value, userId,
          () => JSON.stringify(get(pendingTasksKey)) === JSON.stringify(pendingTasks));
        const deleted = await this.deleteTasks(pendingTasks.deletedIds ?? [], userId);
        if (!deleted) throw new Error('No authenticated task sync session');
        // This page's unstored changes it held, in that version (#363 review).
        forgetConfirmedTaskChanges(userId, value.filter(task => !refused.includes(task)));
        forgetConfirmedTaskDeletes(userId, pendingTasks.deletedIds ?? [], sentSeq);
        if (refused.length) {
          console.warn(`The server refused ${refused.length} waiting task(s); kept to correct or delete.`);
          keepOnlyRefusedTasks(pendingTasksKey, pendingTasks, refused);
        } else {
          clearPendingSnapshot(pendingTasksKey, pendingTasks);
        }
      } catch (err) {
        console.warn('Could not push pending local tasks before remote load:', err);
        throw err;
      }
    }
    // #363 review: what this page kept that a stored snapshot held went with
    // it, above or by another tab, which may have changed or deleted the task
    // since: this page's copy is not sent after it.
    for (const id of [...(_unstoredTasksInSnapshot.get(userId) ?? [])]) forgetUnstoredTaskChange(userId, id);
    // Changes a save could not record in its snapshot (storage full): the
    // pull below would overwrite them in the cache (#335 review).
    const unstored = [...(_unstoredTaskChanges.get(userId) ?? [])];
    const unstoredTasks = unstored.map(([, task]) => task).filter(Boolean);
    const unstoredDeletes = unstored.filter(([, task]) => task === null).map(([id]) => id);
    if (unstored.length) {
      const sentSeq = _taskSaveSeq;   // BUG-229
      try {
        // BUG-230: as the snapshot's above: one refused stays kept, and shows.
        const refused = unstoredTasks.length
          ? await upsertTasksKeepingRefused(this, unstoredTasks, userId,
            task => _unstoredTaskChanges.get(userId)?.get(task.id) === task)
          : [];
        const deleted = !unstoredDeletes.length || await this.deleteTasks(unstoredDeletes, userId);
        if (!deleted) throw new Error('No authenticated task sync session');
        forgetConfirmedTaskChanges(userId, unstoredTasks.filter(task => !refused.includes(task)));
        forgetConfirmedTaskDeletes(userId, unstoredDeletes, sentSeq);
      } catch (err) {
        console.warn('Could not push unstored local tasks before remote load:', err);
        throw err;
      }
    }

    // BUG-211 (#339 review): what the queries may see, after the pushes above.
    const queriedWith = sessionSnapshot(userId);
    const queriedTasks = taskSnapshot(userId);   // BUG-214
    const queriedEnergy = energySnapshot(userId);   // BUG-218
    let queriedXp;   // BUG-207C
    const [profileRes, tasksRes, sessionsRes, energyRes] = await withXpLock(userId, 'shared', async held => {
      queriedXp = { ...xpSendCounts(userId) };
      const answers = await Promise.all([
        supabase.from('profiles').select('*').eq('user_id', userId).single(),
        supabase.from('tasks').select('*').eq('user_id', userId).order('created_at'),
        supabase.from('sessions').select('*').eq('user_id', userId)
          .order('completed_at', { ascending: false }),
        supabase.from('energy').select('*').eq('user_id', userId).single(),
      ]);
      if (held) queriedXp.confirmedSeq = pruneXpConfirmations(userId);   // BUG-243, BUG-252, BUG-254
      return answers;
    });

    // Reward reconciliation treats this pull as authoritative. Never let a
    // partial query failure look like a complete snapshot: stale profile XP
    // could otherwise finalize opening Gold, while missing Sessions could
    // reverse valid world history.
    const isMissingSingleRow = error => error?.code === 'PGRST116';
    if (profileRes.error && !isMissingSingleRow(profileRes.error)) throw profileRes.error;
    if (tasksRes.error) throw tasksRes.error;
    if (sessionsRes.error) throw sessionsRes.error;
    if (energyRes.error && !isMissingSingleRow(energyRes.error)) throw energyRes.error;

    let canonicalUser = null;
    if (profileRes.data) {
      const p = profileRes.data;
      let avatar = null;
      try { avatar = await this.resolveAvatarUrl(p.avatar_url, userId); } catch (err) {
        if (err instanceof OwnerSessionChangedError) throw err;
        console.warn('Avatar URL resolve failed:', err);
      }
      canonicalUser = {
        id:         p.user_id,
        avatar,
        avatarPath: p.avatar_url || null,
        createdAt:  p.created_at,
        ...fromRow(PROFILE_FIELDS, p),
      };
    }

    const remoteTasks = (tasksRes.data ?? []).map(t => fromRow(TASK_FIELDS, t));
    const remoteSessions = filterDeletedSessions(
      (sessionsRes.data ?? []).map(s => fromRow(SESSION_FIELDS, s)),
      deletedSessionIds,
    );
    const remoteIds = new Set(remoteSessions.map(s => s.id));
    const needsSessionSyncCutover = !hasCompletedSessionSyncCutover(userId);
    const mergeableLocalSessions = localSessions
      .filter(session => (
        session?.id
        && (remoteIds.has(session.id)
          || session._syncPending === true
          || needsSessionSyncCutover)
      ))
      .map(session => (
        needsSessionSyncCutover && !remoteIds.has(session.id)
          ? { ...session, _syncPending: true }
          : session
      ));
    const queuedIds = queueCacheMarkedSessions(
      userId,
      mergeableLocalSessions.filter(s => s?.id && s._syncPending === true && !remoteIds.has(s.id)),
      startedWith,
    );

    const sendDeletion = async sessionId => {
      recordSessionDeletionAttempt(userId, sessionId, new Date().toISOString());
      const confirmed = await this.deleteSession(sessionId, userId);
      if (confirmed) {
        recordSessionDeletionRemoteConfirmed(userId, sessionId, new Date().toISOString());
      }
    };
    // Not waited for here: nothing the pull writes depends on them (the undone
    // sessions are left out by the log read above, and BUG-211 reads it again
    // before the backfill). A delete waits for the session's upload, this
    // page's (#383 review: the pull wrote nothing until it answered; no fetch
    // has a timeout) or another page's (BUG-253's lock, up to 10 s: #387
    // review). BUG-252 (#384 review): the sync result is read after them
    // (`backfilled`), or one counted as not sent.
    // One this page is uploading goes once that upload answers
    // (deleteSession): the undo's delete if this page sends one (undone here,
    // it is sent at once; its outcome stands, the next pull sends it again if
    // it failed), or this one (undone in another page: even confirmed or
    // cleared there since, it may have gone before this upload landed).
    const deletions = Object.entries(sessionDeletionLog)
      .filter(([, entry]) => !entry.remoteConfirmedAt)
      .map(([sessionId]) => {
        const deleting = _sessionInserts.has(sessionId) ? sessionDeletesOf(sessionId) : [];
        return (deleting.length ? Promise.allSettled(deleting) : sendDeletion(sessionId))
          .catch(error => console.warn('Could not delete an undone session:', error));
      });

    const canonicalEnergy = energyRes.data
      ? fromRow(ENERGY_FIELDS, energyRes.data)
      : null;

    // Sign-out or account switching can complete while these queries are in
    // flight. Re-check immediately before the synchronous canonical writes so
    // an obsolete owner can never repopulate the shared local cache.
    await this._assertOwner(userId);
    // Read the cache only now, with nothing awaited before the write, so an
    // edit made while the pull ran keeps its device-only fields; and whose it
    // is now (another tab may have signed in meanwhile: #341 review, BUG-213).
    const cacheIsOwners = get('user')?.id === userId;
    const cachedTasks = cacheIsOwners ? get('tasks') : null;
    // BUG-214: what this device did while the pull ran, or still waits to
    // upload, is kept as it is here. When the cache holds no task list now
    // (cleared in another tab, unreadable), only what waits to upload, as it
    // was saved: compared with nothing, every task would look removed here
    // (#349 review); and written as the server has it, the next save would
    // take a waiting task for one deleted here and a waiting delete for a task
    // present again, and drop them (#349 second review).
    const hasTaskList = cacheIsOwners && isTaskList(cachedTasks);
    const deviceTasks = hasTaskList ? cachedTasks : cacheIsOwners ? waitingTasks(userId) : [];
    const cachedTaskById = new Map(deviceTasks.map(t => [t.id, t]));
    const localTaskIds = hasTaskList
      ? tasksChangedDuringPull(userId, queriedTasks, taskView(cachedTasks), new Set(remoteTasks.map(t => t.id)))
      : cacheIsOwners ? pendingTaskIds(userId) : new Set();
    // BUG-217 (#354 second review): a task whose delete waits in this page
    // (storage full) is not kept from the cache either: another tab's pull may
    // have written it back, and kept, the app would show it again and the
    // next save upload it.
    const keptHere = _unstoredTaskChanges.get(userId);
    // BUG-223: what waits to upload as this device has it (`waitingTasks()`:
    // the pending snapshot's, then the changes only this page kept), when the
    // cache could not store it (storage full). Written as the server has it,
    // or not at all, the app read that again: it did not show a task added
    // here until a later pull, and the next save dropped a rename (the page
    // kept it only until a save that no longer had it). Its id waits to
    // upload (`pendingTaskIds()`), so it is in `localTaskIds` already.
    // - A task the cache holds keeps the cache's version, unless this page
    //   kept a change to it: a snapshot's may be older than the cache's
    //   (another tab's cache write may have stored where its snapshot did not).
    // - Not when another tab changed it in the cache while the pull ran: that
    //   version is taken as the later one (which came first cannot be told).
    // - One a stored snapshot held, as the snapshot has it now (#369 review):
    //   gone from it (sent, or deleted in another tab), not written back.
    // - Over the cache's version, or the server's: what waits holds only what
    //   uploads, not this device's icon (`iconImg`) or `createdAt`.
    if (hasTaskList) {
      const cachedView = taskView(cachedTasks);
      const remoteById = new Map(remoteTasks.map(t => [t.id, t]));
      // BUG-233: the snapshot's version, too, where the snapshot recorded
      // that it is ahead of the cache's, and the cache still holds that
      // version (BUG-235): a save while this pull sent a change this page
      // kept stored it in the snapshot only; confirmed, the page forgot it,
      // and the cache's older version was written back (and sent after).
      const aheadOfCache = snapshotAheadOfCache(userId);
      for (const task of waitingTasks(userId)) {
        const inCache = cachedView.get(task.id);
        const snapshotAhead = Boolean(inCache) && !keptHere?.has(task.id)
          && sameCacheVersion(aheadOfCache[task.id], cacheVersion(cachedTaskById.get(task.id)));
        if (inCache && !keptHere?.has(task.id) && !snapshotAhead) continue;
        const otherTabChanged = queriedTasks.view && inCache
          && queriedTasks.view.get(task.id)?.row !== inCache.row;
        // BUG-234: unless this page changed it after (the cache holding the
        // version it held then): this page's is the later one; one a stored
        // snapshot holds, as the snapshot has it now (see above).
        const changedHereSince = inCache && keptHere?.has(task.id)
          && _unstoredTaskCacheRows.get(userId)?.get(task.id)?.row === inCache.row;
        if (otherTabChanged && !changedHereSince) continue;
        cachedTaskById.set(task.id, { ...(cachedTaskById.get(task.id) ?? remoteById.get(task.id)), ...task });
      }
    }
    const canonicalTasks = inDeviceOrder([
      ...remoteTasks.filter(t => !localTaskIds.has(t.id))
        .map(t => withDeviceTaskFields(t, cachedTaskById.get(t.id))),
      ...[...cachedTaskById.values()].filter(t => localTaskIds.has(t.id) && keptHere?.get(t.id) !== null),
    ], cachedTasks);
    // Only now: the server's answer was read when the queries were sent, so
    // it may still hold a task another tab deleted since; still this
    // device's above, the task is not written back as the server had it.
    forgetTaskChangesGoneFromSnapshot(userId);
    // BUG-211: likewise for sessions: one undone while the pull ran is not
    // written back (nor sent, if it was waiting), one added is kept.
    const changed = sessionsChangedDuringPull(userId, { startedWith, queriedWith, queuedIds }, remoteIds);
    const kept = session => !changed.goneIds.has(session.id);
    const canonicalSessions = mergeSessionsById(remoteSessions.filter(kept), [
      ...mergeableLocalSessions.filter(kept).map(session => {
        if (!changed.uploadedIds.has(session.id)) return session;
        const uploaded = { ...session };
        delete uploaded._syncPending;
        return uploaded;
      }),
      ...changed.added,
    ]);
    const sessionsToBackfill = mergeableLocalSessions
      .filter(s => s?.id && s._syncPending === true && !remoteIds.has(s.id))
      .filter(s => kept(s) && !changed.uploadedIds.has(s.id));
    // BUG-220: a failed write was ignored: with storage full, a guest's or
    // another account's data stayed in the cache under this account's user,
    // and the next pull uploaded its waiting sessions as this account's.
    // Theirs goes first (signing in replaces it, BUG-155; it frees the space
    // too), and if this account's is not all stored, the cache is left with
    // no one's and the pull fails: the app shows the sign-in again (BUG-141)
    // rather than part of an account, or setup, under its user.
    // BUG-207C: the server's total, with the gains this device has not sent.
    if (canonicalUser) {
      canonicalUser.totalXP = pulledTotalXP(userId, canonicalUser.totalXP, queriedXp, cacheIsOwners ? get('user') : null);
    }
    // BUG-218: energy used here while the pull ran, or still waiting to
    // upload, stays as it is here; its upload brings the server up to date.
    const keepsCachedEnergy = cacheIsOwners && energyChangedDuringPull(userId, queriedEnergy, get('energy'));
    // BUG-260 (#408 review): a morning answer given while the pull ran stays
    // too. The pulled state is the one the server held before it; written
    // over the answer, with today's reset kept above, BUG-259 sent it back on
    // this page's next profile save. Only an answer given on this device
    // since the pull began: one waiting from before went up first
    // (syncProfile above), another device's later answer, pulled, is not
    // undone, and another tab's pull writing the state it read is no answer
    // (#409 review).
    const answerDuringPull = cacheIsOwners ? morningAnswerSince(userId, answersAtStart) : null;
    if (canonicalUser && answerDuringPull) canonicalUser.morningState = answerDuringPull;
    const replacing = !cacheIsOwners;
    if (replacing) ACCOUNT_CACHE_KEYS.forEach(remove);
    const stored = [
      !canonicalUser || set('user', canonicalUser),
      set('tasks', canonicalTasks),
      set('sessions', canonicalSessions),
    ];
    // Sent below; those added while the pull ran are being sent by their save.
    saveOwnerPendingSessions(userId, [...sessionsToBackfill, ...changed.addedPending]);
    if (!keepsCachedEnergy && canonicalEnergy) {
      stored.push(set('energy', canonicalEnergy));
      // BUG-261 (#409, #410 review): the stored energy says it from here.
      _resetDateSavedHere.delete(userId);
    }
    const notStored = replacing && stored.includes(false);
    if (notStored) {
      ACCOUNT_CACHE_KEYS.forEach(remove);
      // BUG-226 (#356 review): written again now that the space is freed:
      // with the cache gone, the pending list is the only place left for the
      // sessions sent below (one only the cache marked was in neither).
      saveOwnerPendingSessions(userId, [...sessionsToBackfill, ...changed.addedPending]);
    } else if (needsSessionSyncCutover) completeSessionSyncCutover(userId);
    // What the pending list holds now (a pull that fails): see the catch below.
    const listedNow = notStored ? sessionIdsOf(loadOwnerPendingSessions(userId)) : null;

    // Boot does not wait for these inserts; callers that report sync status
    // await `backfilled` before reading the pending queue.
    const backfills = sessionsToBackfill.map(s => trackSessionInsert(s.id, this.insertSession(s, userId)
      .then(inserted => {
        if (inserted) clearSessionSyncPending(s.id, userId);
      })
      .catch(err => {
        console.warn('Could not backfill local session after remote load:', err);
        // By id it is found only where it is now: one undone meanwhile (gone
        // from the cache and the pending list) stays gone. BUG-226: a pull
        // that fails has removed the cache, so one it could not list either
        // is put back by itself; not one it listed (#360 review: sent by a
        // later pull and undone meanwhile, its upload failing here only now,
        // it came back).
        markSessionSyncPending(notStored && !listedNow.has(s.id) ? s : s.id, userId);
      })));
    // BUG-224 (#355 review): sent even when the pull fails below: they are
    // this account's own (its pending list, or its cache as the pull started),
    // and one only the cache marked as waiting is in neither any more.
    if (notStored) throw new AccountCacheNotStoredError(userId);
    // Left waiting for their save's upload (#339 review); also one only the
    // cache marks (its list not written, storage full): the sync status counts
    // it until its upload answers (BUG-221), so the caller reading it when this
    // settles would report one sent a moment later as failed (#361 review).
    const uploading = changed.added.flatMap(s => sessionInsertsOf(s.id));
    return { backfilled: Promise.all([...backfills, ...uploading, ...deletions]) };
  },

  /**
   * BUG-207C: the owner's profile upload. Its XP goes first, as events
   * (sendXpEvents); the row then leaves total_xp out, unless the server cannot
   * take them, or `wholeRow`: a snapshot that carries the total (see
   * PROFILE_SNAPSHOT_XP). @returns whether the server confirmed the row.
   */
  async syncProfile(user, ownerId, { wholeRow = false } = {}) {
    // As upsertProfile, but before anything is awaited: a save made under a
    // dev override stays unsent even if the override is undone meanwhile
    // (PRO-014Q).
    if (localStorage.getItem(FLAG_DEV_BACKUP)) return false;
    // Read now, too: the events the user's total holds.
    const events = pendingXpEvents(ownerId);
    const sent = await this.sendXpEvents(ownerId, events);
    if (!sent) return false;
    const synced = await this.upsertProfile(user, ownerId, { totalXP: wholeRow || sent.wholeRow });
    // Sent after 021 is applied, they would count twice.
    if (synced && sent.wholeRow) forgetXpEvents(ownerId, events);
    return synced;
  },

  /**
   * BUG-207C: sends the owner's XP events (`events`, or those waiting), at
   * most 200 a call; each confirmed one goes. `{ wholeRow: true }` when the
   * server cannot take them: 021 is not applied (PGRST202), or the account has
   * no profile row (P0002), which the whole row creates. False without the
   * owner's session. Throws when a call fails: they wait for the next upload
   * or pull. BUG-243: holding the owner's XP lock (withXpLock).
   */
  async sendXpEvents(ownerId, events) {
    if (_xpEventsRpcMissing) return { wholeRow: true };
    if (!(events ?? pendingXpEvents(ownerId)).size) return { wholeRow: false };
    if (localStorage.getItem(FLAG_DEV_BACKUP)) return false;   // as upsertProfile
    const session = await this._session();
    if (!ownerId || session?.user?.id !== ownerId) return false;
    // BUG-243: one page's calls at a time, and none while a pull's queries
    // run. Those waiting are read once it holds the lock (another page may
    // have sent them meanwhile); those given (syncProfile's), as given.
    return withXpLock(ownerId, 'exclusive', held => this._sendXpEventsNow(ownerId, events ?? pendingXpEvents(ownerId), held));
  },

  async _sendXpEventsNow(ownerId, events, held = false) {
    if (!events.size) return { wholeRow: false };
    const counts = xpSendCounts(ownerId);
    counts.started += 1;
    try {
      const batches = [...events];
      for (let i = 0; i < batches.length; i += XP_EVENTS_PER_CALL) {
        const batch = batches.slice(i, i + XP_EVENTS_PER_CALL);
        // The account checked above: the server refuses them if another tab
        // signed in another one since (021).
        const { data, error } = await supabase.rpc('apply_xp_events', {
          expected_owner: ownerId,
          events: batch.map(([key, delta]) => ({ key, delta })),
        });
        if (error?.code === 'PGRST202') {
          _xpEventsRpcMissing = true;
          return { wholeRow: true };
        }
        if (error?.code === 'P0002') return { wholeRow: true };
        if (error) throw error;
        const result = Array.isArray(data) ? data[0] : data;
        if (result?.rejected > 0) console.warn(`The server refused ${result.rejected} XP event(s); not sent again.`);
        if (held && result?.applied === batch.length) recordXpEventsConfirmed(ownerId, batch);   // BUG-252
        forgetXpEvents(ownerId, batch);
      }
      return { wholeRow: false };
    } finally {
      counts.settled += 1;
    }
  },

  /**
   * `totalXP`: whether the row carries total_xp. BUG-207C: only when the XP
   * cannot go as events (syncProfile); by default until 021 is applied.
   */
  async upsertProfile(user, expectedOwnerId = user?.id, { totalXP = _xpEventsRpcMissing } = {}) {
    // Dev-tool guard: never sync to Supabase while a dev override backup exists
    if (localStorage.getItem(FLAG_DEV_BACKUP)) return false;
    const session = await this._session();
    if (!session) return false;
    if (expectedOwnerId && session.user.id !== expectedOwnerId) return false;
    // Keep large local previews out of profiles; avatarPath points to Storage.
    const avatarUrl = user.avatarPath || ((user.avatar && user.avatar.startsWith('data:'))
      ? null : (user.avatar || null));
    const ownerId = expectedOwnerId || session.user.id;
    const row = toRow(PROFILE_FIELDS, user);
    if (!totalXP) delete row.total_xp;
    if (!holdsTodaysMorningState(ownerId, user)) delete row.morning_state;   // BUG-259
    const { error } = await supabase.from('profiles').upsert({
      user_id:    ownerId,
      avatar_url: avatarUrl,
      ...row,
    });
    if (error) throw error;
    return true;
  },

  async uploadAvatar(file) {
    const session = await this._session();
    if (!session) throw new Error('Not authenticated');

    const ext = (file.name?.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const path = `${session.user.id}/avatar-${Date.now()}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(path, file, { cacheControl: '3600', upsert: true });
    if (uploadError) throw uploadError;

    const signed = await supabase.storage.from('avatars').createSignedUrl(path, 60 * 60 * 24 * 7);
    if (signed.error) throw signed.error;
    return { path, url: signed.data?.signedUrl || null };
  },

  async resolveAvatarUrl(pathOrUrl, expectedOwnerId = null) {
    if (!pathOrUrl) return null;
    if (/^(https?:|data:|blob:)/.test(pathOrUrl)) return pathOrUrl;
    const session = await this._session();
    if (!session) return null;
    if (expectedOwnerId && session.user.id !== expectedOwnerId) {
      throw new OwnerSessionChangedError(expectedOwnerId, session.user.id);
    }
    const { data, error } = await supabase.storage
      .from('avatars')
      .createSignedUrl(pathOrUrl, 60 * 60 * 24 * 7);
    if (error) throw error;
    return data?.signedUrl || null;
  },

  async upsertTasks(allTasks, expectedOwnerId = null) {
    const session = await this._session();
    if (!session || (expectedOwnerId && session.user.id !== expectedOwnerId)) return false;
    // BUG-150: a list saved with the tour's task before 1.42.19 still waits to
    // upload; sent as is, it failed (and so did every pull after it).
    const tasks = allTasks.filter(task => !isTourTask(task));
    if (!tasks.length) return true;
    // Unchecked before: a rejected write (RLS, CHECK constraint, PostgREST
    // error) resolved as success, so `saveTasks`'s catch never fired and the
    // task stayed local-only until the next remote pull erased it.
    const rows = tasks.map(t => ({ user_id: expectedOwnerId || session.user.id, ...toRow(TASK_FIELDS, t) }));
    // Whether this write names the column, decided when it is sent: another
    // write in flight may learn meanwhile that the column is missing, and this
    // one, refused for the same reason, must still be sent again (#332 review).
    const withDay = _tasksHaveSSince;
    let { error } = await supabase.from('tasks').upsert(withDay ? rows : rows.map(withoutSSince), { onConflict: 'id' });
    if (error && withDay && isMissingSSinceColumn(error)) {
      _tasksHaveSSince = false;
      ({ error } = await supabase.from('tasks').upsert(rows.map(withoutSSince), { onConflict: 'id' }));
    }
    if (error) throw error;
    return true;
  },

  async deleteTasks(allIds, expectedOwnerId = null) {
    const session = await this._session();
    if (!session || (expectedOwnerId && session.user.id !== expectedOwnerId)) return false;
    // BUG-150: the tour's task, dropped from a cache that held it, is no row,
    // and its id (not a uuid) in the list failed the whole delete.
    const ids = allIds.filter(id => id !== TOUR_TASK_ID);
    if (!ids.length) return true;
    // Unchecked before, exactly like `upsertTasks`: a rejected delete looked
    // like success, so the tombstone was dropped and the task came back.
    const { error } = await supabase.from('tasks').delete()
      .in('id', ids)
      .eq('user_id', expectedOwnerId || session.user.id);
    if (error) throw error;
    return true;
  },

  /** BUG-253: holding the session's lock (withSessionLock) from its first request to its last answer. */
  insertSession(session, expectedOwnerId = null) {
    return withSessionLock(session?.id, () => this._insertSessionNow(session, expectedOwnerId));
  },

  async _insertSessionNow(session, expectedOwnerId) {
    const authSession = await this._session();
    if (!authSession || (expectedOwnerId && authSession.user.id !== expectedOwnerId)) return false;
    const ownerId = expectedOwnerId || authSession.user.id;
    const row = { user_id: ownerId, ...toRow(SESSION_FIELDS, session) };
    if (row.task_id && !UUID_PATTERN.test(row.task_id)) row.task_id = null;   // BUG-150
    let { error } = await supabase.from('sessions').insert(row);
    // BUG-151: once, and only for a task this device no longer has.
    if (error && row.task_id && isTaskLinkMissing(error) && isTaskGoneHere(ownerId, row.task_id)) {
      ({ error } = await supabase.from('sessions').insert({ ...row, task_id: null }));
    }
    if (error) throw error;
    return true;
  },

  /** BUG-252: as _deleteSessionNow, recorded as on its way (sessionDeletesOf) until it ends. */
  deleteSession(id, expectedOwnerId) {
    const deleting = this._deleteSessionNow(id, expectedOwnerId);
    trackSessionRequest(_sessionDeletes, id, deleting.then(() => {}, () => {}));
    return deleting;
  },

  async _deleteSessionNow(id, expectedOwnerId) {
    // BUG-251 (#382 review): after this page's own upload of it, if one is on
    // its way (completed, then undone at once; or sent by a pull). Sent first, the delete found
    // no row and was confirmed; the upload landing after it put the row back,
    // and with the undo's log entry cleared, the next pull brought it back
    // here. Their outcome does not matter: either way the delete goes next
    // (#383 review: nor one whose handling threw).
    await Promise.allSettled(sessionInsertsOf(id));
    // BUG-253: and after another page's (withSessionLock).
    return withSessionLock(id, async () => {
      const session = await this._session();
      if (!session || !expectedOwnerId || session.user.id !== expectedOwnerId) return false;
      const { error } = await supabase
        .from('sessions')
        .delete()
        .eq('id', id)
        .eq('user_id', expectedOwnerId);
      if (error) throw error;
      return true;
    });
  },

  /**
   * Refreshes the owner-scoped Pro entitlement snapshot from the server.
   *
   * No-ops under the legacy source so production never calls an RPC that
   * does not exist there yet. An authoritative error drops the snapshot. A
   * transient failure leaves it in place so the offline grace window in
   * proEntitlement.js can apply.
   *
   * PRO-014P: the bundled client does not throw on a network failure or a
   * timeout; it returns `{ error, status: 0 }`. Treating that as authoritative
   * dropped a paying user's snapshot on the first network blip.
   */
  async refreshProEntitlement(userId) {
    if (!isServerProEntitlementEnabled()) return false;
    // PRO-014M dev-tool guard, mirroring upsertProfile(): while a dev override
    // backup exists, the projection on disk is the simulated one and must not
    // be replaced by the server's. Q6 removed the simulations, so only a backup
    // left by an older version reaches this. It grants nothing a hand-written
    // snapshot could not already (see proEntitlement.js), SNAPSHOT_TTL_MS still
    // expires it, and the panel's 清除殘留 drops both so the next launch refetches.
    if (localStorage.getItem(FLAG_DEV_BACKUP)) return false;

    const session = await this._session();
    if (!session || session.user.id !== userId) {
      clearProEntitlementSnapshot();
      return false;
    }

    try {
      const { data, error, status } = await supabase.rpc('my_pro_status');
      if (error && _isTransientRpcFailure(status, error)) {
        console.warn('Pro entitlement refresh failed, keeping cached snapshot:', error);
        return false;
      }
      return applyProStatusResponse({ ownerId: userId, rows: data, error });
    } catch (err) {
      console.warn('Pro entitlement refresh failed, keeping cached snapshot:', err);
      return false;
    }
  },

  /**
   * PRO-014C: the server grants the trial, the client only reports it.
   *
   * `start_trial()` is idempotent — its `ON CONFLICT … COALESCE` keeps any
   * existing `trial_started_at` and returns it, without resetting, extending,
   * or raising. So a repeat call is a normal result, not an error path, and
   * callers must not treat it as failure.
   *
   * `is_pro` and `pro_expires_at` are no longer written: a trial is not a
   * purchase, and those were the client-writable fields this workstream exists
   * to stop trusting. `trial_started_at` is still written back — see below.
   *
   * @returns {{ok: boolean, ownerChanged: boolean, trialStartedAt: string|null}}
   *   `ownerChanged` is the only outcome a boot sequence may abort on. An RPC
   *   failure returns `ok: false` and must stay non-fatal: the trial is worth
   *   retrying next launch, not worth stranding the user on a loading screen.
   */
  async startTrial(userId) {
    const session = await this._session();
    if (!session || session.user.id !== userId) {
      return { ok: false, ownerChanged: true, trialStartedAt: null };
    }

    let startedAt = null;
    try {
      const { data, error } = await supabase.rpc('start_trial');
      if (error) throw error;
      startedAt = _normalizeTrialTimestamp(data);
    } catch (err) {
      console.warn('start_trial RPC failed:', err);
      return { ok: false, ownerChanged: false, trialStartedAt: null };
    }
    if (!startedAt) return { ok: false, ownerChanged: false, trialStartedAt: null };

    // ── LEGACY COMPATIBILITY LAYER — kept after the cutover (PRO-014H) ──────
    // The `legacy` source's isTrialUser() reads user.trialStartedAt. Production
    // runs `server` since PRO-014H, where this is not read for Pro; it stays so
    // that a rollback is the source flag alone, with no trial lost, and so the
    // boot (app.js: start a trial only while the profile has none) and the
    // settings trial bar still know the start. Removal is PRO-014HB. The value
    // written is always the server's — the client never computes it.
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ trial_started_at: startedAt })
        .eq('user_id', userId);
      if (error) throw error;
    } catch (err) {
      // Non-fatal: the local write below still lets this session behave
      // correctly, and the next successful profile sync carries the value up.
      console.warn('trial_started_at legacy write-back failed:', err);
    }

    const user = get('user');
    if (user?.id === userId) {
      user.trialStartedAt = startedAt;
      set('user', user);
    }
    // PRO-014H: under `server` the trial is Pro only once the projection knows
    // it. The boot refreshed before starting the trial, so without this a new
    // account would see its trial only at the next refresh. No-op on legacy.
    // Only for the same account (a refresh for another one clears the
    // snapshot), and never fatal: the trial itself has started.
    try {
      const current = await this._session();
      if (current?.user?.id === userId) await this.refreshProEntitlement(userId);
    } catch (err) {
      console.warn('Pro refresh after start_trial failed:', err);
    }
    return { ok: true, ownerChanged: false, trialStartedAt: startedAt };
  },

  /**
   * PRO-014L2: ask the server for SUB-16 (45-day streak → 30 days of Pro).
   *
   * The server decides eligibility from the caller's own sessions and records
   * the one-time grant (migration 012). The answer is written back to the
   * profile `getUser()` returns once the answer is in (the caller's current
   * state.user, mutated in place so state and storage agree). It is read after
   * the request, not before: a sync that finished meanwhile may have replaced
   * the profile, and saving the object held from before would revert it:
   *   - granted / already_granted: streakUnlockUsed = true; and, when the server
   *     says the account is paid now (`paid_active`, never the trial-inclusive
   *     is_active), the legacy profile's Pro is extended to the server's end —
   *     never shortened, never cancelled. Retries after a lost answer or a
   *     failed write-back therefore heal on `already_granted`.
   *   - active_entitlement / not_eligible: nothing is written.
   *
   * @param {string} userId
   * @param {() => object|null} getUser  the current profile (state.user)
   * @returns {Promise<{ok: boolean, ownerChanged: boolean, result?: object, recovered?: boolean}>}
   *   `recovered`: a paid already_granted that this device had not recorded.
   */
  async grantStreakUnlock(userId, getUser) {
    const session = await this._session();
    if (!session || session.user.id !== userId) return { ok: false, ownerChanged: true };

    let result;
    try {
      const { data, error } = await supabase.rpc('grant_streak_unlock');
      if (error) throw error;
      result = _parseStreakUnlockResponse(data);
    } catch (err) {
      console.warn('grant_streak_unlock RPC failed:', err);
      return { ok: false, ownerChanged: false };
    }
    if (!result) {
      console.warn('grant_streak_unlock returned an unexpected answer');
      return { ok: false, ownerChanged: false };
    }
    if (result.status !== 'granted' && result.status !== 'already_granted') {
      return { ok: true, ownerChanged: false, result };
    }

    const current = await this._session();
    const user = typeof getUser === 'function' ? getUser() : null;
    if (!current || current.user.id !== userId || !user || user.id !== userId) {
      return { ok: false, ownerChanged: true, result };
    }

    // ── LEGACY COMPATIBILITY LAYER — kept after the cutover (PRO-014H) ──────
    // The legacy source reads Pro from the profile, so the server's paid grant
    // is mirrored there. Production runs `server` since PRO-014H, where these
    // fields are not read for Pro; the mirror stays so that a rollback is the
    // source flag alone, with no grant lost. Removal is PRO-014HB. The values
    // written are the server's.
    const recovered = result.status === 'already_granted' && result.paidActive && !user.streakUnlockUsed;
    user.streakUnlockUsed = true;
    if (result.paidActive && _extendsLegacyPro(user, result.expiresAt)) {
      user.isPro = true;
      user.proExpiresAt = result.expiresAt;
    }
    storage.saveUser(user, userId);

    await this.refreshProEntitlement(userId);   // server source; no-op on legacy
    return { ok: true, ownerChanged: false, result, recovered };
  },

  async upsertEnergy(energy, expectedOwnerId = null) {
    const session = await this._session();
    if (!session) return false;
    if (expectedOwnerId && session.user.id !== expectedOwnerId) return false;
    const row = { user_id: expectedOwnerId || session.user.id, ...toRow(ENERGY_FIELDS, energy) };
    // BUG-262C: the answer goes as a pair, or not at all (`morningAnswerOf`):
    // never NULL, which would clear the answer another device stored with
    // today's reset, nor an earlier day's over it (#425 review).
    // Whether it goes is decided when sent, as in `upsertTasks` (#332 review).
    const withAnswer = _energyHasMorningState && Boolean(row.morning_state && row.morning_state_on);
    let { error } = await supabase.from('energy').upsert(withAnswer ? row : withoutMorningState(row), { onConflict: 'user_id' });
    if (error && withAnswer && isMissingMorningStateColumn(error)) {
      _energyHasMorningState = false;
      ({ error } = await supabase.from('energy').upsert(withoutMorningState(row), { onConflict: 'user_id' }));
    }
    if (error) throw error;
    return true;
  },
};

// ─── Sync localStorage API (unchanged signatures) ─────────────────────────────

export const storage = {
  recoverPendingSessionDeletions,
  settleSessionDeletion,
  getPendingSyncSummary,
  recordXpEvent,

  // ── User ─────────────────────────────────────────────────────────────────────
  getUser:    ()  => get('user'),
  /**
   * @param {string|null} [expectedOwnerId] the account the user in memory belongs
   *   to (null for a guest's); refused when the stored user is another's (BUG-225)
   * @param {{ morningAnswer?: boolean }} [options] `morningAnswer`: this save
   *   is the morning modal's answer (`u.morningState`); a pull running now
   *   keeps it (BUG-260, BUG-261).
   * @returns {boolean} whether the local write succeeded (see `set`); false
   *   when refused.
   */
  saveUser:   (u, expectedOwnerId, { morningAnswer = false } = {}) => {
    // BUG-225: a window that still holds another account (or a guest) would
    // put its user over the stored one: the stored account's cached sessions,
    // marked to upload, would then be read as that user's (its next pull
    // uploads them under it), and the stored account's own saves are refused.
    if (refusesStoredOwner(expectedOwnerId, 'user')) return false;
    const mark = u?.id ? nextSavedMark(PROFILE_SYNC_PENDING_KEY, u.id) : null;   // BUG-238
    const storedUser = get('user');
    const saved = set('user', u);
    const ownerId = u?.id;
    if (!ownerId) return saved;
    // BUG-260 (#409 review): a pull running now keeps this answer.
    if (morningAnswer && storedUser?.id === ownerId && typeof u.morningState === 'string') {
      markMorningAnswerSavedHere(ownerId, u.morningState, effectiveToday(u.newDayHour ?? 5));
    }
    const { key: pendingKey, pending } = writeProfileSnapshot(ownerId, u);
    recordSave(PROFILE_SYNC_PENDING_KEY, ownerId, mark,
      { cacheKey: 'user', cached: u, snapshotKey: pendingKey, snapshot: pending });
    db.syncProfile(u, ownerId, { wholeRow: uploadsTotalXP(ownerId, pending) })
      .then(synced => {
        if (synced) settleOwnerPendingSnapshot(PROFILE_SYNC_PENDING_KEY, ownerId, pendingKey, pending);
      })
      .catch(console.error);
    return saved;
  },
  /**
   * PRO-014E2: the user just joined or left the leaderboard in settings (and
   * the server confirmed); that choice supersedes an opt-out kept from
   * v1.41.17 or earlier. A rename does not call this.
   */
  clearLeaderboardOptOutPending: (ownerId) => {
    const key = ownerSyncPendingKey(LEADERBOARD_OPT_OUT_PENDING_KEY, ownerId);
    if (key) remove(key);
    _legacyOptOutsInMemory.delete(ownerId);
    // BUG-227: nor does one a profile snapshot still holds: a later save or
    // pull moved it back to the key and sent it, undoing this choice.
    const choiceKey = ownerSyncPendingKey(LEADERBOARD_CHOICE_KEY, ownerId);
    if (!choiceKey || set(choiceKey, { ownerId })) return;
    _leaderboardChoicesInMemory.add(ownerId);
    // BUG-236: memory goes with a reload, and here, the opt-out itself
    // unstorable, the record mostly cannot be stored either: the owner's
    // snapshots no longer hold it.
    stripLegacyOptOuts(ownerId);
  },
  /**
   * Local-only write — no Supabase sync（profile 樂觀更新）。
   * @param {string|null} [expectedOwnerId] as for saveUser (BUG-225)
   * @returns {boolean} false when not stored: refused, or storage full.
   */
  saveUserLocal: (u, expectedOwnerId) => {
    if (refusesStoredOwner(expectedOwnerId, 'user')) return false;
    return set('user', u);
  },
  /** @param {string|null} [expectedOwnerId] as for saveUser (BUG-225): refused, nothing is stored or sent. */
  saveUserAndSync: async (u, expectedOwnerId) => {
    if (refusesStoredOwner(expectedOwnerId, 'user')) return false;
    const mark = u?.id ? nextSavedMark(PROFILE_SYNC_PENDING_KEY, u.id) : null;   // BUG-238
    set('user', u);
    const { key: pendingKey, pending } = writeProfileSnapshot(u?.id, u);
    if (u?.id) {
      recordSave(PROFILE_SYNC_PENDING_KEY, u.id, mark,
        { cacheKey: 'user', cached: u, snapshotKey: pendingKey, snapshot: pending });
    }
    const synced = await db.syncProfile(u, u?.id, { wholeRow: uploadsTotalXP(u?.id, pending) });
    if (synced && pendingKey) {
      settleOwnerPendingSnapshot(PROFILE_SYNC_PENDING_KEY, u.id, pendingKey, pending);
    } else if (!synced && (get('user')?.id ?? null) === (u?.id ?? null)) {
      // No active session — mark so loadFromRemote can push before pulling.
      // BUG-139: only while this account is still the one stored here; a
      // late result must not put one account's user over another's.
      // BUG-247: marked as the snapshot written for it: with storage full the
      // mark may be all that is stored, and a pull sending a total it left
      // out wrote over the other devices' gains. `true` (a total) is also
      // what one marked before reads as.
      const marked = { ...u, _syncPending: pending?.xp === PROFILE_SNAPSHOT_XP ? PROFILE_SNAPSHOT_XP : true };
      // BUG-238: still this save's, as marked (recorded as the cache holds it).
      const recorded = savedMarksOf(PROFILE_SYNC_PENDING_KEY, u.id).cache;
      const stillThisSave = recorded?.mark === mark && recorded.of === storedFingerprint(get('user'));
      set('user', marked);
      if (stillThisSave) recordSave(PROFILE_SYNC_PENDING_KEY, u.id, mark, { cacheKey: 'user', cached: marked });
    }
    return synced;
  },

  // ── Tasks ────────────────────────────────────────────────────────────────────
  getTasks:   ()  => {
    const tasks = get('tasks') ?? [];
    rememberPageTasks(get('user')?.id, tasks);      // what this page now holds (BUG-209)
    return tasks;
  },
  /**
   * @param {string|null} [expectedOwnerId] the account the tasks in memory belong to
   * @returns {boolean} false only when refused: the stored account is another one.
   */
  saveTasks:  (tasks, expectedOwnerId) => {
    if (refusesStoredOwner(expectedOwnerId, 'tasks')) return false;
    // Not a list: nothing to store, and above all nothing to delete (read as
    // an empty list, every cached task would be deleted on the server).
    if (!Array.isArray(tasks)) {
      console.warn('saveTasks: not a task list; nothing saved');
      return true;
    }
    // BUG-150: a save while the tour shows its task (a drag on Home, an edit)
    // would store it and send its 'tour-task' id: the pending upload would
    // fail before every pull from then on.
    const list = tasks.filter(task => !isTourTask(task));
    const ownerId = get('user')?.id;
    if (ownerId) foldTaskTombstones(ownerId);   // BUG-231
    const saveSeq = ++_taskSaveSeq;   // BUG-229
    const cache = get('tasks');
    const cached = Array.isArray(cache) ? cache : [];
    // BUG-209: compared with what this page had, not with the cache, which a
    // pull or another tab may have written since; their changes are kept.
    const view = pageTaskView(ownerId, cached);
    // Changes an earlier save could not record (storage full) and the server
    // has not confirmed (deletes included, BUG-217).
    const unstored = _unstoredTaskChanges.get(ownerId);
    const unstoredReads = _unstoredTaskReads.get(ownerId);
    const unstoredHeld = _unstoredTasksInSnapshot.get(ownerId);
    const read = _pageTaskReads;
    // Those of a task deleted since (no longer in the list): sent as deletes
    // below. The cache may never have held one (its write failed too), and the
    // next pull would bring it back. Likewise one the server has confirmed
    // since, what this page compares with not holding it (BUG-222).
    // #363 review (Codex): not a change recorded before the page read a list
    // again (a delete is one still): the list read may not hold it (the cache
    // never did), and the page has not shown it since.
    const unstoredRemovedIds = [...new Set([
      ...[...(unstored ?? [])].filter(([id, task]) => task === null || unstoredReads?.get(id) === read).map(([id]) => id),
      ...(_confirmedUnstoredTaskIds.get(ownerId) ?? []),
    ])].filter(id => !list.some(task => task?.id === id));
    // BUG-217 (#354 review): and they stay deleted, even if another tab's pull
    // wrote one back into the cache: kept, the next pull would keep it too,
    // and the snapshot would drop its tombstone (a live task) or this save
    // would upload it as well.
    const merged = mergeTasksIntoCache(list, view, cached).filter(task => !unstoredRemovedIds.includes(task?.id));
    // BUG-206: only what this save adds, changes or removes; never the tasks
    // it left as they were.
    const changedHere = changedTasks(list, view);
    // The unstored changes: sent again, in their current version.
    const changedIds = new Set(changedHere.map(task => task.id));
    // BUG-232: in the version kept, while the cache still holds the task as it
    // did when this page made the change (it never stored it: storage full,
    // the pull's write-back too, and the page read the old version again);
    // sent in the list's version, the change was undone. One another tab
    // stored since goes in that version. One a stored snapshot holds, as the
    // snapshot has it now (another tab may have changed it there since).
    const unstoredCacheRowsNow = _unstoredTaskCacheRows.get(ownerId);
    const cachedNowById = new Map(cached.filter(task => task?.id).map(task => [task.id, task]));
    const { snapshot: snapshotNow } = unstoredHeld?.size
      ? loadOwnerPendingSnapshot(TASK_SYNC_PENDING_KEY, ownerId) : { snapshot: null };
    const snapshotNowById = new Map((snapshotNow && snapshotNow.ownerId === ownerId && Array.isArray(snapshotNow.value)
      ? snapshotNow.value : []).filter(task => task?.id).map(task => [task.id, task]));
    const keptVersion = task => {
      const kept = unstored?.get(task.id);
      const recorded = unstoredCacheRowsNow?.get(task.id);
      const inCache = cachedNowById.get(task.id);
      if (!kept || recorded === undefined) return task;
      // #392 review: the mark too, so a version another tab stored since,
      // changed back to the recorded row, is told apart (BUG-235).
      if (inCache ? !sameCacheVersion(recorded, cacheVersion(inCache)) : recorded !== null) return task;
      const waiting = unstoredHeld?.has(task.id) ? snapshotNowById.get(task.id) : kept;
      return waiting ? { ...task, ...waiting } : task;
    };
    const changed = [
      ...changedHere,
      ...merged.filter(task => unstored?.has(task?.id) && !changedIds.has(task.id)).map(keptVersion),
    ];
    // BUG-235 (#389 review): a task the snapshot is ahead of the cache for,
    // stored in the cache by this save, is marked as written since: the next
    // save then takes the cache's version, even when its row is the one the
    // snapshot recorded (changed back to it, the snapshot not rewritten).
    // A task this page's list replaces in the cache only for what this device
    // keeps (an icon) keeps the cache's mark, so the replacement is not taken
    // for the version the snapshot recorded (#389 review); one whose row
    // differs from the cache's is written since, and gets a new mark.
    const ahead = ownerId ? snapshotAheadOfCache(ownerId) : {};
    const changedNow = new Set(changed.map(task => task?.id));
    const cachedById = new Map(cached.filter(task => task?.id).map(task => [task.id, task]));
    const toCache = merged.map(task => {
      if (!task?.id || !ahead[task.id]) return task;
      if (changedNow.has(task.id)) return { ...task, [CACHE_REV_FIELD]: uid() };
      const inCache = cachedById.get(task.id);
      if (!inCache || inCache === task) return task;
      const { [CACHE_REV_FIELD]: _rev, ...rest } = task;
      const rev = taskRow(task) === taskRow(inCache) ? inCache[CACHE_REV_FIELD] : uid();
      return rev == null ? rest : { ...rest, [CACHE_REV_FIELD]: rev };
    });
    // Not stored (storage full): what this page changed is not in the cache,
    // so the next save must still see it as changed here.
    const cacheStored = set('tasks', toCache);
    if (cacheStored) rememberPageTasks(ownerId, list);
    if (!ownerId) return true;
    // Treat the list as unsynced until Supabase confirms it. loadFromRemote
    // overwrites the local task cache wholesale, so without this sidecar any
    // task added while offline (or whose upsert failed) is silently dropped
    // on the next authenticated launch — and any delete that never landed is
    // silently undone. The snapshot carries both halves and is only cleared
    // once the upsert AND the delete come back confirmed.
    const pendingKey = ownerSyncPendingKey(TASK_SYNC_PENDING_KEY, ownerId);
    // Tasks this page had (with an id: one without has no row) and removed.
    const removedIds = [...new Set([
      ...[...view.keys()].filter(id => !list.some(task => task?.id === id)),
      ...unstoredRemovedIds,
    ])];
    // Nothing added, changed or removed (a drag only orders this device's
    // list), and nothing from an earlier save still waiting: nothing to send.
    if (!changed.length && !removedIds.length
      && loadOwnerPendingSnapshot(TASK_SYNC_PENDING_KEY, ownerId).snapshot?.ownerId !== ownerId) {
      return true;
    }
    // The device's list now: what waits is sent in its latest version, and a
    // task deleted elsewhere since is not a live one.
    // BUG-235: the cache not stored, what it still has of each task changed
    // here (older than the snapshot's version).
    const cachedRows = new Map(cached.filter(task => task?.id).map(task => [task.id, cacheVersion(task)]));
    const cacheRows = cacheStored ? new Map() : new Map(changed
      .filter(task => cachedRows.has(task.id))
      .map(task => [task.id, cachedRows.get(task.id)]));
    const pendingSnapshot = saveOwnerPendingTasks(ownerId, merged, changed, removedIds, { cacheRows });
    // BUG-231: not stored, the deletes of tasks the stored snapshot holds are
    // recorded apart, or a later save or pull would send them again.
    if (!pendingSnapshot) rememberTaskTombstones(ownerId, removedIds);
    // The stored snapshot and cache now hold every unstored change; otherwise
    // this page keeps them, deletes included (BUG-217), until the server
    // confirms them. The cache too (#363 review): what this page compares
    // with is written only with it, so a task added here and in the snapshot
    // only, then deleted here, was not seen as deleted (nor sent), confirmed
    // or not.
    // An unstored change carried over keeps the read it was recorded in.
    // A stored snapshot holds them (#363 review).
    const held = Boolean(pendingSnapshot);
    // BUG-234: and the task's version in the cache when the change was made: the
    // cache's now (this save's, if stored). One kept already, unchanged (the
    // page saves its whole list, and compares with what it last stored), keeps
    // the version it was recorded with.
    const unstoredCacheRows = _unstoredTaskCacheRows.get(ownerId);
    const storedById = new Map(toCache.filter(task => task?.id).map(task => [task.id, task]));
    const cacheRowOf = (task, version) => {
      const kept = unstored?.get(task.id);
      if (kept && taskRow(kept) === taskRow(version)) return unstoredCacheRows?.get(task.id);
      const inCache = cacheStored ? storedById.get(task.id) : cachedById.get(task.id);
      return inCache ? cacheVersion(inCache) : null;
    };
    const recorded = (pendingSnapshot && cacheStored) || (!changed.length && !removedIds.length) ? [] : [
      // BUG-229: a delete kept already keeps the save that recorded it.
      ...removedIds.map(id => [id, null, _pageTaskReads, held, undefined,
        unstored?.get(id) === null ? (_unstoredTaskDeleteSeqs.get(ownerId)?.get(id) ?? saveSeq) : saveSeq]),
      ...changed.map(task => {
        const version = syncableTask(task);
        return [
          task.id, version, changedIds.has(task.id) ? _pageTaskReads : unstoredReads?.get(task.id), held,
          cacheRowOf(task, version),
        ];
      }),
    ];
    // #363 review (Codex): one recorded before the page read its list again,
    // not in it: still sent before every pull until the server confirms it.
    // Not one a stored snapshot held: the device's snapshot holds it still
    // (`saveOwnerPendingTasks` keeps it), or it was sent, or deleted, by
    // another tab since; not this page's to send (#363 reviews).
    const carried = [...(unstored ?? [])]
      .filter(([id, task]) => task && !merged.some(t => t?.id === id) && !removedIds.includes(id))
      .filter(([id]) => !unstoredHeld?.has(id))
      .map(([id, task]) => [id, task, unstoredReads?.get(id), false, unstoredCacheRows?.get(id)]);
    keepUnstoredTaskChanges(ownerId, [...recorded, ...carried]);
    // Retries the whole backlog (earlier saves' changes and tombstones), not
    // just this save's.
    const upserts = pendingSnapshot?.value ?? changed;
    const deletedIds = pendingSnapshot?.deletedIds ?? removedIds;
    Promise.all([
      db.upsertTasks(upserts, ownerId),
      db.deleteTasks(deletedIds, ownerId),
    ])
      .then(([upserted, deleted]) => {
        // With a snapshot too: the version sent is compared (#363 review).
        if (upserted) forgetConfirmedTaskChanges(ownerId, upserts);
        // A confirmed delete is confirmed whichever save's it was.
        if (deleted) forgetConfirmedTaskDeletes(ownerId, deletedIds, saveSeq);
        if (upserted && deleted && pendingKey && pendingSnapshot) {
          clearPendingSnapshot(pendingKey, pendingSnapshot);
        }
      })
      .catch(console.error);
    return true;
  },

  // ── Sessions ─────────────────────────────────────────────────────────────────
  /**
   * @param {{forPage?: boolean}} [options] forPage: the list the page keeps in
   *   memory, what a later saveSessions() compares with (BUG-210).
   */
  getSessions: options => {
    const sessions = get('sessions') ?? [];
    const ownerId = get('user')?.id;
    const list = ownerId
      ? filterDeletedSessions(sessions, loadSessionDeletionLog(ownerId))
      : sessions;
    if (options?.forPage === true) rememberPageSessions(ownerId, list);
    return list;
  },
  /**
   * @param {string|null} [expectedOwnerId] the account the sessions in memory belong to
   * @returns {boolean} whether the cache was written (see `set`); false also
   *   when refused because the stored account is another one. Its uploads
   *   start either way.
   */
  saveSessions: (s, expectedOwnerId) => {
    if (refusesStoredOwner(expectedOwnerId, 'sessions')) return false;
    const cache = get('sessions');
    const cached = Array.isArray(cache) ? cache : [];
    const ownerId = get('user')?.id;
    // BUG-210: what this page added or removed is what it has that it never
    // had, or had that it no longer has; not what differs from the cache, which
    // a pull or another tab may have written since. The rest of the cache stays.
    const seen = pageSessionIds(ownerId, cached);
    const listed = new Set(s.filter(session => session?.id).map(session => session.id));
    const newIds = new Set([...listed].filter(id => !seen.has(id)));
    const removedIds = new Set([...seen].filter(id => !listed.has(id)));
    const merged = mergeSessionsIntoCache(s, seen, cached);
    const stored = set('sessions', merged);
    if (stored) rememberPageSessions(ownerId, s);
    // Only INSERT the newly added sessions (not the whole array)
    if (!ownerId) return stored;
    // The pending list is shared with the other tabs: keep theirs (#336 review),
    // but none this account undid on this device. A session added while the
    // cache could not be written was never this page's (not in removedIds), and
    // could wait there after its undo (#337 review).
    const deleted = new Set(Object.keys(loadSessionDeletionLog(ownerId)));
    saveOwnerPendingSessions(ownerId, [
      ...loadOwnerPendingSessions(ownerId).filter(session => !removedIds.has(session.id)),
      ...merged.filter(session => session?._syncPending === true),
    ].filter(session => !deleted.has(session?.id)));
    s.filter(ns => newIds.has(ns.id)).forEach(ns => {
      trackSessionInsert(ns.id, db.insertSession(ns, ownerId)
        .then(inserted => {
          if (inserted) clearSessionSyncPending(ns.id, ownerId);
        })
        .catch(err => {
          console.error(err);
          markSessionSyncPending(ns.id, ownerId);
        }));
    });
    return stored;
  },

  // ── Energy ───────────────────────────────────────────────────────────────────
  getEnergy:   ()  => get('energy') ?? { currentEnergy: 100, maxEnergy: 100, lastResetDate: '' },
  /**
   * @param {string|null} [expectedOwnerId] the account the energy in memory belongs to
   * @returns {boolean} whether the local write succeeded (see `set`); false also
   *   when refused because the stored account is another one.
   */
  saveEnergy:  (e, expectedOwnerId) => {
    if (refusesStoredOwner(expectedOwnerId, 'energy')) return false;
    const ownerId = get('user')?.id;
    const mark = ownerId ? nextSavedMark(ENERGY_SYNC_PENDING_KEY, ownerId) : null;   // BUG-238
    const saved = set('energy', e);
    if (ownerId) {
      markEnergySavedHere(ownerId);
      _resetDateSavedHere.set(ownerId, e?.lastResetDate ?? '');   // BUG-260
    }
    if (!ownerId) return saved;
    const { key: pendingKey, pending } = writeEnergySnapshot(ownerId, e);
    recordSave(ENERGY_SYNC_PENDING_KEY, ownerId, mark,
      { cacheKey: 'energy', cached: e, snapshotKey: pendingKey, snapshot: pending });
    db.upsertEnergy(e, ownerId)
      .then(synced => {
        if (synced && pending) settleOwnerPendingSnapshot(ENERGY_SYNC_PENDING_KEY, ownerId, pendingKey, pending);
      })
      .catch(console.error);
    return saved;
  },

  // ── Legacy (migration read-only) ─────────────────────────────────────────────
  getGoals:   ()  => get('goals') ?? [],
  getLogs:    ()  => get('logs')  ?? [],

  // ── Pro / Trial status ───────────────────────────────────────────────────────
  /**
   * PRO-014C: paid-vs-trial must follow the same source as isProUser().
   *
   * Reading the legacy profile fields here while isProUser() read the
   * projection produced a paying customer with isProUser() true and
   * isPaidProUser() false — the settings page then hid the active banner and
   * pitched them the subscription they already own.
   */
  isPaidProUser() {
    if (isServerProEntitlementEnabled()) {
      return getPaidProStateFromSnapshot(get('user')?.id || null)?.isPaid === true;
    }
    const user = get('user');
    if (!user || !user.isPro) return false;
    if (!user.proExpiresAt) return true;            // lifetime Pro
    return new Date(user.proExpiresAt) > new Date();
  },
  /**
   * PRO-014C: under the `server` source the trial end comes from the projection
   * (the server computed it with pro_trial_duration()); under `legacy` it is
   * still derived from the profile field, which is the only thing that source
   * has. Both paths must render the same countdown for the same user.
   */
  _trialEndMs() {
    if (isServerProEntitlementEnabled()) {
      const endsAt = getTrialEndsAtFromSnapshot(get('user')?.id || null);
      return endsAt ? Date.parse(endsAt) : null;
    }
    const startedAt = get('user')?.trialStartedAt;
    if (!startedAt) return null;
    const startedMs = Date.parse(startedAt);
    return Number.isNaN(startedMs) ? null : startedMs + TRIAL_DURATION_MS;
  },
  isTrialUser() {
    const endMs = this._trialEndMs();
    return endMs !== null && Date.now() < endMs;
  },
  /**
   * PRO-014B: under the `server` source the decision comes only from the
   * owner-scoped snapshot built from `my_pro_status()`, never from the
   * client-writable profile fields. The legacy path stays the default until
   * PRO-014H performs the cutover — flipping it before migration 011 exists in
   * the target database would fail closed and strip Pro from paying users.
   */
  isProUser() {
    if (isServerProEntitlementEnabled()) return isProFromSnapshot(get('user')?.id || null);
    return this.isPaidProUser() || this.isTrialUser();
  },
  /** Only meaningful when isPaidProUser(); null there means a lifetime plan. */
  getProExpiry() {
    if (isServerProEntitlementEnabled()) {
      return getPaidProStateFromSnapshot(get('user')?.id || null)?.expiresAt ?? null;
    }
    return get('user')?.proExpiresAt || null;
  },
  getTrialDaysRemaining() {
    const endMs = this._trialEndMs();
    if (endMs === null) return 0;
    return Math.max(0, Math.ceil((endMs - Date.now()) / (24 * 60 * 60 * 1000)));
  },
  /**
   * How far through the trial the user is, 0–100, or null when unknown.
   *
   * The settings page used to compute this as `(15 - daysLeft) / 15`, which
   * hardcodes the trial length on the client. Under the `server` source the
   * end date comes from pro_trial_duration(), so a change there would have
   * produced a wrong — possibly negative — bar. The span is derived from the
   * actual start and end instead, and null (rather than a guess) is returned
   * when the start is not known, so the caller can omit the bar.
   */
  getTrialProgressPercent() {
    const endMs = this._trialEndMs();
    if (endMs === null) return null;

    const startMs = Date.parse(get('user')?.trialStartedAt ?? '');
    if (Number.isNaN(startMs)) return null;

    const totalMs = endMs - startMs;
    if (totalMs <= 0) return null;

    const elapsedMs = totalMs - (endMs - Date.now());
    return Math.max(0, Math.min(100, Math.round(elapsedMs / totalMs * 100)));
  },
  getTrialBannerDismissDate:  ()  => get('trialBannerDismiss') || '',
  saveTrialBannerDismissDate: (d) => set('trialBannerDismiss', d),

  // ── Manual cloud sync ────────────────────────────────────────────────────────
  // Two-tier rate limit: 10 s cooldown between clicks, 3 times per rolling hour.
  // BUG-133: one at a time; a request made meanwhile gets the same result.
  syncFromRemote() {
    const running = this.currentManualSync();
    if (running) return running;
    // Started on a later microtask, so even a synchronous throw is a rejection
    // of `sync`; cleared before the result is seen, so what runs next sees no
    // sync.
    const sync = Promise.resolve()
      .then(() => this._syncFromRemoteNow())
      .finally(() => { if (_manualSync?.promise === sync) _manualSync = null; });
    _manualSync = { ownerId: get('user')?.id ?? null, promise: sync };
    return sync;
  },

  /** The manual sync in progress for the stored account, or null. A sync
   * started before an account switch is not this account's: it does not
   * disable this account's button (and it is not joined). */
  currentManualSync: () => (
    _manualSync && _manualSync.ownerId === (get('user')?.id ?? null) ? _manualSync.promise : null
  ),

  async _syncFromRemoteNow() {
    const COOLDOWN_KEY = 'orbit_sync_last';
    const HISTORY_KEY  = 'orbit_sync_history';
    const COOLDOWN_MS  = 10_000;
    const MAX_PER_HOUR = 3;
    const HOUR_MS      = 60 * 60 * 1000;

    const now = Date.now();

    const lastMs = parseInt(localStorage.getItem(COOLDOWN_KEY) || '0', 10);
    const secondsLeft = Math.ceil((lastMs + COOLDOWN_MS - now) / 1000);
    if (secondsLeft > 0) throw new Error(`cooldown:${secondsLeft}`);

    const history = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]')
      .filter(t => now - t < HOUR_MS);
    if (history.length >= MAX_PER_HOUR) throw new Error('ratelimit');

    const session = await db._session();
    if (!session) throw new Error('unauthenticated');

    await db.loadFromRemote(session.user.id);

    localStorage.setItem(COOLDOWN_KEY, String(now));
    localStorage.setItem(HISTORY_KEY, JSON.stringify([...history, now]));
  },

  // ── Theme / Background (local only) ──────────────────────────────────────────
  getTheme:    ()  => get('theme') || 'dark-purple',
  saveTheme:   (t) => set('theme', t),
  getUiSkin:    ()  => get('uiSkin') || 'classic',
  saveUiSkin:   (s) => set('uiSkin', s === 'modern' ? 'modern' : 'classic'),
  getRandomThemeEnabled: ()  => !!get('randomThemeEnabled'),
  saveRandomThemeEnabled:(v) => set('randomThemeEnabled', !!v),
  getRandomThemeDate:    ()  => get('randomThemeDate') || '',
  saveRandomThemeDate:   (d) => set('randomThemeDate', d),
  getBgImage:  ()  => localStorage.getItem(PREFIX + 'bgImage') || null,
  saveBgImage: (d) => d
    ? localStorage.setItem(PREFIX + 'bgImage', d)
    : localStorage.removeItem(PREFIX + 'bgImage'),

  // ── Daily Plan (local only, resets each effective day) ──────────────────────
  // HW-113: dated by the same effective day as Sessions (`newDayHour`), so the
  // plan survives midnight until the new-day hour instead of vanishing at
  // 00:00, and a save after midnight no longer moves yesterday's plan to the
  // next calendar day.
  //
  // BUG-205: never the tour's task (BUG-150), which lives only in memory: the
  // tour took it out of the plan in memory only, and the stored plan kept its
  // id for the rest of the day. Read without it too (stored before this).
  getDailyPlan: () => {
    const data = get('dailyPlan');
    if (!data || data.date !== dailyPlanDate()) return [];
    return (data.taskIds || []).filter(id => id !== TOUR_TASK_ID);
  },
  saveDailyPlan: (taskIds) => {
    const ids = Array.isArray(taskIds) ? taskIds.filter(id => id !== TOUR_TASK_ID) : taskIds;
    set('dailyPlan', { date: dailyPlanDate(), taskIds: ids });
  },
  /**
   * HW-113: `state.dailyPlan` is loaded for one effective day. Once the stored
   * plan belongs to a different day, dayCycle's minute watcher simply has not
   * reloaded it yet, and an edit must start from an empty plan rather than
   * save yesterday's plan as today's.
   */
  currentDailyPlan: (planInMemory) => {
    const data = get('dailyPlan');
    return data && data.date !== dailyPlanDate() ? [] : planInMemory;
  },

  /**
   * PRO-014Q S0: the developer panel's simulations (removed in Q6) wrote fake
   * values into the real user, and any pending profile on a device that ran
   * them may still carry them — the backup may even belong to another account. Drop the backup, every pending
   * profile, the local user and the projection, so the next launch loads real
   * data from the server. Unsynced Sessions keep their own pending sidecar.
   *
   * `restoreUser` is the guest's own backup (see `db.readGuestDevBackup()`):
   * a guest has nothing on the server to reload, so the backup replaces the
   * local user instead of the user being deleted.
   */
  discardDevSimulation: ({ restoreUser = null } = {}) => {
    const pendingProfileKey = PREFIX + PROFILE_SYNC_PENDING_KEY;
    const pendingProfileKeys = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key === pendingProfileKey || key?.startsWith(`${pendingProfileKey}:`)) pendingProfileKeys.push(key);
    }
    pendingProfileKeys.forEach(key => localStorage.removeItem(key));
    if (restoreUser) set('user', restoreUser);
    else remove('user');
    clearProEntitlementSnapshot();
    localStorage.removeItem(FLAG_DEV_BACKUP);
  },

  // ── Clear all local data (on sign-out) ────────────────────────────────────────
  clearAll: () => {
    // Owner-scoped pending profile/Energy snapshots deliberately survive
    // sign-out so an offline undo can be pushed when that owner returns.
    ['user','tasks','sessions','energy','goals','logs','theme','uiSkin','bgImage','dailyPlan',
      'trialBannerDismiss', ...LEADERBOARD_CACHE_KEYS]
      .forEach(k => localStorage.removeItem(PREFIX + k));
    // The entitlement snapshot must never outlive its owner's session: a
    // leftover snapshot is exactly how the next account would inherit Pro.
    clearProEntitlementSnapshot();
    // BUG-115: a shield offer from before offers carried their owner cannot be
    // attributed, so it must not survive into the next account's session. An
    // owned offer stays for its owner; other accounts never see it.
    try {
      const raw = localStorage.getItem(FLAG_SHIELD_PENDING);
      if (raw !== null) {
        let ownerId = null;
        try { ownerId = JSON.parse(raw)?.ownerId; } catch { /* unreadable: drop it */ }
        if (typeof ownerId !== 'string' || !ownerId) localStorage.removeItem(FLAG_SHIELD_PENDING);
      }
    } catch { /* storage unavailable: nothing to clear */ }
  },
};

// ─── Migration: tag existing default tasks with isDefault:true ───────────────

const _DEFAULT_TASK_NAMES = new Set([
  '高價值深度輸出','深度學習 45 分鐘','運動 30 分鐘','閱讀高品質內容 30 分鐘',
  '例行工作處理','記帳 / 檢查支出','整理環境 10 分鐘','回覆必要訊息 / 行政處理',
  '散步 20 分鐘','午休 / 冥想 / 伸展','追劇 / 看影片 30 分鐘','遊戲 30 分鐘',
  '短影音 / 無目的滑手機 15 分鐘',
]);

export function migrateDefaultFlags() {
  const tasks = get('tasks');
  if (!tasks) return;
  let changed = false;
  tasks.forEach(t => {
    if (t.isDefault === undefined && _DEFAULT_TASK_NAMES.has(t.name)) {
      t.isDefault = true;
      changed = true;
    }
  });
  if (changed) set('tasks', tasks);
}

// ─── Migration: v1 (goals/logs) → v2 (tasks/sessions) ────────────────────────

export function migrateV1toV2(today) {
  if (get('tasks') !== null) return;   // Already migrated

  const oldGoals = get('goals') ?? [];
  const oldLogs  = get('logs')  ?? [];

  const tasks = oldGoals.map(g => ({
    id:                  g.id,
    name:                g.name,
    category:            'instant',
    impactType:          'task',
    taskNature:          'maintenance',
    value:               'B',
    difficulty:          0.4,
    resistance:          1.0,
    emoji:               g.emoji   || '🎯',
    iconImg:             g.iconImg || null,
    minEffectiveMinutes: 0,
    cooldownMinutes:     0,
    dailyXpCap:          100,
    valueConfidence:     100,
    createdAt:           today,
  }));
  set('tasks', tasks);

  const sessions = oldLogs.map(l => {
    const task = tasks.find(t => t.id === l.goalId) || {};
    return {
      id:              l.id,
      taskId:          l.goalId,
      taskName:        l.goalName,
      taskEmoji:       l.goalEmoji || '🎯',
      date:            l.date,
      startedAt:       l.completedAt,
      completedAt:     l.completedAt,
      durationMinutes: 0,
      result:          'instant',
      baseXP:          l.xp,
      finalXP:         l.xp,
      energyCost:      0,
      energyGain:      0,
      impactType:      task.impactType || 'task',
      taskNature:      task.taskNature || 'maintenance',
      value:           task.value      || 'B',
      resistance:      task.resistance || 1.0,
      isProductiveXP:  true,
    };
  });
  set('sessions', sessions);
}
