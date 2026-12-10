import { readJSON, removeValue, writeJSON } from './storageBridge.js';

const SESSION_DELETION_LOG_PREFIX = 'session-deletion-log-v1';

function requireIdentifier(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`${label} must be a non-empty string`);
  }
  return value.trim();
}

export function getSessionDeletionLogKey(ownerId) {
  return `${SESSION_DELETION_LOG_PREFIX}:${encodeURIComponent(requireIdentifier(ownerId, 'ownerId'))}`;
}

function normalizeEntry(entry, fallbackId) {
  if (!entry || typeof entry !== 'object') return null;
  const sessionId = typeof entry.sessionId === 'string' && entry.sessionId.trim()
    ? entry.sessionId.trim()
    : fallbackId;
  if (!sessionId) return null;
  const localSettledAt = typeof entry.localSettledAt === 'string' && entry.localSettledAt
    ? entry.localSettledAt
    : null;
  return {
    sessionId,
    deletedAt: typeof entry.deletedAt === 'string' && entry.deletedAt
      ? entry.deletedAt
      : null,
    retryCount: Number.isInteger(entry.retryCount) && entry.retryCount > 0
      ? entry.retryCount
      : 0,
    lastAttemptAt: typeof entry.lastAttemptAt === 'string' && entry.lastAttemptAt
      ? entry.lastAttemptAt
      : null,
    remoteConfirmedAt: typeof entry.remoteConfirmedAt === 'string' && entry.remoteConfirmedAt
      ? entry.remoteConfirmedAt
      : null,
    localSettledAt,
    // BUG-244: an entry settled here is never replayed: its targets go, and an
    // older one's shape is kept, so a rewrite of the log does not grow it
    // (#379 review: but one from before these fields grows, the first time).
    recovery: !localSettledAt && entry.recovery && typeof entry.recovery === 'object'
      ? normalizeRecovery(entry.recovery)
      : null,
  };
}

function normalizeRecovery(recovery) {
  const xpDelta = Number.isFinite(recovery.xpDelta) ? { xpDelta: recovery.xpDelta } : {};
  // BUG-248: its targets applied here, only its XP event is left to replay.
  if (recovery.applied === true) return { applied: true, ...xpDelta };
  return {
    targetTotalXP: Number.isFinite(recovery.targetTotalXP)
      ? Math.max(0, recovery.targetTotalXP)
      : null,
    targetEnergyCurrent: Number.isFinite(recovery.targetEnergyCurrent)
      ? Math.max(0, recovery.targetEnergyCurrent)
      : null,
    // BUG-207C: the undo's XP event, replayed with the rest.
    ...xpDelta,
  };
}

function persistEntries(ownerId, entries) {
  const key = getSessionDeletionLogKey(ownerId);
  const persisted = Object.keys(entries).length
    ? writeJSON(key, entries)
    : removeValue(key);
  if (!persisted) {
    throw new Error(`Failed to persist Session deletion log for owner "${ownerId}"`);
  }
}

export function loadSessionDeletionLog(ownerId) {
  const raw = readJSON(getSessionDeletionLogKey(ownerId), {});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};

  return Object.entries(raw).reduce((entries, [sessionId, entry]) => {
    const normalized = normalizeEntry(entry, sessionId);
    if (normalized) entries[normalized.sessionId] = normalized;
    return entries;
  }, {});
}

export function recordSessionDeletion(ownerId, sessionId, deletedAt, recovery = null) {
  const id = requireIdentifier(sessionId, 'sessionId');
  const entries = loadSessionDeletionLog(ownerId);
  if (entries[id]) return entries[id];

  const entry = {
    sessionId: id,
    deletedAt: typeof deletedAt === 'string' && deletedAt ? deletedAt : null,
    retryCount: 0,
    lastAttemptAt: null,
    remoteConfirmedAt: null,
    localSettledAt: null,
    recovery: recovery && typeof recovery === 'object'
      ? {
          targetTotalXP: Number.isFinite(recovery.targetTotalXP)
            ? Math.max(0, recovery.targetTotalXP)
            : null,
          targetEnergyCurrent: Number.isFinite(recovery.targetEnergyCurrent)
            ? Math.max(0, recovery.targetEnergyCurrent)
            : null,
          // BUG-207C: the undo's XP event, replayed with the rest (as read:
          // none when it is not a number).
          ...(Number.isFinite(recovery.xpDelta) ? { xpDelta: recovery.xpDelta } : {}),
        }
      : null,
  };
  entries[id] = entry;
  persistEntries(ownerId, entries);
  return entry;
}

export function recordSessionDeletionAttempt(ownerId, sessionId, attemptedAt) {
  const id = requireIdentifier(sessionId, 'sessionId');
  const entries = loadSessionDeletionLog(ownerId);
  const current = entries[id];
  if (!current) return null;

  entries[id] = {
    ...current,
    retryCount: current.retryCount + 1,
    lastAttemptAt: typeof attemptedAt === 'string' && attemptedAt ? attemptedAt : current.lastAttemptAt,
  };
  persistEntries(ownerId, entries);
  return entries[id];
}

export function recordSessionDeletionRemoteConfirmed(ownerId, sessionId, confirmedAt) {
  const id = requireIdentifier(sessionId, 'sessionId');
  const entries = loadSessionDeletionLog(ownerId);
  const current = entries[id];
  if (!current) return null;

  entries[id] = {
    ...current,
    remoteConfirmedAt: typeof confirmedAt === 'string' && confirmedAt
      ? confirmedAt
      : current.remoteConfirmedAt,
  };
  persistEntries(ownerId, entries);
  return entries[id];
}

export function recordSessionDeletionLocalSettled(ownerId, sessionId, settledAt) {
  const id = requireIdentifier(sessionId, 'sessionId');
  const entries = loadSessionDeletionLog(ownerId);
  const current = entries[id];
  if (!current) return null;

  const localSettledAt = typeof settledAt === 'string' && settledAt
    ? settledAt
    : current.localSettledAt;
  // BUG-244: its targets go with it (see normalizeEntry), so this write makes
  // the log smaller: with storage full, a larger one failed, and every launch
  // replayed the undo, setting this device's XP and Energy back to them.
  entries[id] = { ...current, localSettledAt, recovery: localSettledAt ? null : current.recovery };
  persistEntries(ownerId, entries);
  return entries[id];
}

/**
 * BUG-248: its targets applied here, its XP event (`xpDelta`, the one
 * recorded) not yet safe: stored nowhere but this page's memory. The entry
 * stays to replay the event alone, its targets gone: replayed, they set this
 * device's XP and Energy back over what changed since (#379 review). A
 * smaller write: it fits with storage full. Also while its Session is still
 * in the stored list (#380 review: the list could not be written).
 */
export function recordSessionDeletionTargetsApplied(ownerId, sessionId, xpDelta) {
  const id = requireIdentifier(sessionId, 'sessionId');
  const entries = loadSessionDeletionLog(ownerId);
  const current = entries[id];
  if (!current || current.localSettledAt || current.recovery?.applied) return current ?? null;
  // Its own, when none is given (its event stored: #380 review).
  const delta = Number.isFinite(xpDelta) ? xpDelta : current.recovery?.xpDelta;
  entries[id] = {
    ...current,
    recovery: { applied: true, ...(Number.isFinite(delta) ? { xpDelta: delta } : {}) },
  };
  persistEntries(ownerId, entries);
  return entries[id];
}

/**
 * `onlySettled`: not one still to replay here (BUG-248: its XP event not yet
 * safe, or its targets not yet written): it stays; false.
 */
export function clearSessionDeletion(ownerId, sessionId, { onlySettled = false } = {}) {
  const id = requireIdentifier(sessionId, 'sessionId');
  const entries = loadSessionDeletionLog(ownerId);
  if (!entries[id]) return false;
  if (onlySettled && !entries[id].localSettledAt) return false;
  delete entries[id];
  persistEntries(ownerId, entries);
  return true;
}

/**
 * Clears the entries the server confirmed and this device settled: nothing is
 * left to replay or to send. Not one still to replay here (BUG-248, see
 * `onlySettled`). Personal Space V2 does this once its projection is saved;
 * BUG-249: the legacy runtime after each canonical refresh. One write; the
 * cleared ids.
 */
export function clearConfirmedSessionDeletions(ownerId) {
  const entries = loadSessionDeletionLog(ownerId);
  const cleared = Object.values(entries)
    .filter(entry => entry.remoteConfirmedAt && entry.localSettledAt)
    .map(entry => entry.sessionId);
  if (!cleared.length) return [];
  cleared.forEach(id => { delete entries[id]; });
  persistEntries(ownerId, entries);
  return cleared;
}

export function getDeletedSessionIds(ownerId) {
  return new Set(Object.keys(loadSessionDeletionLog(ownerId)));
}

export function filterDeletedSessions(sessions, deletionLogOrIds) {
  const deletedIds = deletionLogOrIds instanceof Set
    ? deletionLogOrIds
    : new Set(Object.keys(deletionLogOrIds || {}));
  return (Array.isArray(sessions) ? sessions : []).filter(session => (
    session?.id && !deletedIds.has(session.id)
  ));
}
