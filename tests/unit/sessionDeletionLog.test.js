// @vitest-environment jsdom

import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  clearConfirmedSessionDeletions,
  clearSessionDeletion,
  filterDeletedSessions,
  getDeletedSessionIds,
  getSessionDeletionLogKey,
  loadSessionDeletionLog,
  recordSessionDeletion,
  recordSessionDeletionAttempt,
  recordSessionDeletionLocalSettled,
  recordSessionDeletionRemoteConfirmed,
  recordSessionDeletionTargetsApplied,
} from '../../pwa/js/platform/sessionDeletionLog.js';

const BRIDGE = 'orbit_platform_bridge_v1:';
const writeRaw = (ownerId, value) => localStorage.setItem(
  `${BRIDGE}${getSessionDeletionLogKey(ownerId)}`,
  typeof value === 'string' ? value : JSON.stringify(value),
);
const readRaw = ownerId => localStorage.getItem(`${BRIDGE}${getSessionDeletionLogKey(ownerId)}`);

describe('session deletion log', () => {
  beforeEach(() => localStorage.clear());

  it('keeps durable, owner-scoped tombstones without changing their deletion time', () => {
    recordSessionDeletion('owner-a', 'session-1', '2026-07-17T01:00:00.000Z');
    recordSessionDeletion('owner-a', 'session-1', '2026-07-18T01:00:00.000Z');

    expect(loadSessionDeletionLog('owner-a')['session-1']).toMatchObject({
      deletedAt: '2026-07-17T01:00:00.000Z',
      retryCount: 0,
    });
    expect(loadSessionDeletionLog('owner-b')).toEqual({});
  });

  it('filters resurrected local or remote sessions until cloud deletion is confirmed', () => {
    recordSessionDeletion('owner-a', 'deleted', '2026-07-17T01:00:00.000Z');
    const ids = getDeletedSessionIds('owner-a');

    expect(filterDeletedSessions([
      { id: 'kept' },
      { id: 'deleted' },
    ], ids)).toEqual([{ id: 'kept' }]);
  });

  it('records retries and clears only the confirmed id', () => {
    recordSessionDeletion('owner-a', 'one', '2026-07-17T01:00:00.000Z');
    recordSessionDeletion('owner-a', 'two', '2026-07-17T02:00:00.000Z');
    recordSessionDeletionAttempt('owner-a', 'one', '2026-07-17T03:00:00.000Z');

    expect(loadSessionDeletionLog('owner-a').one.retryCount).toBe(1);
    expect(clearSessionDeletion('owner-a', 'one')).toBe(true);
    expect(Object.keys(loadSessionDeletionLog('owner-a'))).toEqual(['two']);
    expect(clearSessionDeletion('owner-a', 'missing')).toBe(false);
  });

  it('persists remote confirmation separately from V2 tombstone completion', () => {
    recordSessionDeletion('owner-a', 'one', '2026-07-17T01:00:00.000Z');
    recordSessionDeletionRemoteConfirmed('owner-a', 'one', '2026-07-17T04:00:00.000Z');

    expect(loadSessionDeletionLog('owner-a').one).toMatchObject({
      deletedAt: '2026-07-17T01:00:00.000Z',
      remoteConfirmedAt: '2026-07-17T04:00:00.000Z',
    });
  });

  it('throws before reporting a deletion when durable storage rejects the write', () => {
    const setItem = vi.spyOn(globalThis.Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new globalThis.DOMException('Storage quota exceeded', 'QuotaExceededError');
      });
    try {
      expect(() => recordSessionDeletion(
        'owner-a',
        'unsafe-session',
        '2026-07-17T01:00:00.000Z',
      )).toThrow(/Failed to persist Session deletion log/);
    } finally {
      setItem.mockRestore();
    }

    expect(loadSessionDeletionLog('owner-a')).toEqual({});
  });
});

// TEST-041: the log as other versions, a damaged store or a careless caller
// leave it.
describe('session deletion log: identifiers and stored values', () => {
  beforeEach(() => localStorage.clear());

  it('needs a non-empty owner and Session id; both are trimmed, and the owner is encoded in the key', () => {
    for (const bad of [undefined, null, '', '   ', 7]) {
      expect(() => getSessionDeletionLogKey(bad)).toThrow(new TypeError('ownerId must be a non-empty string'));
      expect(() => recordSessionDeletion('owner-a', bad, null))
        .toThrow(new TypeError('sessionId must be a non-empty string'));
    }
    expect(getSessionDeletionLogKey(' a/b c ')).toBe('session-deletion-log-v1:a%2Fb%20c');

    recordSessionDeletion(' owner-a ', ' one ', '2026-07-17T01:00:00.000Z');
    expect(Object.keys(loadSessionDeletionLog('owner-a'))).toEqual(['one']);
    expect(recordSessionDeletionAttempt('owner-a', ' one ', '2026-07-17T02:00:00.000Z').retryCount).toBe(1);
    expect(clearSessionDeletion('owner-a', ' one ')).toBe(true);
  });

  it('a new entry keeps only a usable time and recovery target', () => {
    const entry = recordSessionDeletion('owner-a', 'one', '', { targetTotalXP: -20, targetEnergyCurrent: 'full' });
    expect(entry).toEqual({
      sessionId: 'one',
      deletedAt: null,
      retryCount: 0,
      lastAttemptAt: null,
      remoteConfirmedAt: null,
      localSettledAt: null,
      // No xpDelta when it is not a number, as an entry is read (#379 review).
      recovery: { targetTotalXP: 0, targetEnergyCurrent: null },
    });
    // Truthy non-strings too: only a non-empty string is a time. The returned
    // entry is checked (reading the log back would normalize it again).
    const two = recordSessionDeletion('owner-a', 'two', 1752710400000, 'not an object');
    expect(two).toMatchObject({ deletedAt: null, recovery: null });
    // BUG-207C: the XP the undo takes back is kept as it is — negative, never
    // clamped like the targets.
    expect(recordSessionDeletion('owner-a', 'three', { at: 'now' }, { targetTotalXP: 40, targetEnergyCurrent: -5, xpDelta: -60 }))
      .toEqual(expect.objectContaining({ deletedAt: null, recovery: { targetTotalXP: 40, targetEnergyCurrent: 0, xpDelta: -60 } }));
  });

  it('reads a damaged or foreign store as empty', () => {
    for (const raw of ['not json', '[{"sessionId":"one"}]', '"text"', '42', 'null']) {
      writeRaw('owner-a', raw);
      expect(loadSessionDeletionLog('owner-a')).toEqual({});
      expect(getDeletedSessionIds('owner-a')).toEqual(new Set());
    }
  });

  it('normalizes each stored entry: unusable fields reset, entries without an id dropped', () => {
    writeRaw('owner-a', {
      // Named by its key when it has no id of its own; a trimmed id wins.
      'by-key': { deletedAt: '2026-07-17T01:00:00.000Z' },
      'old-key': { sessionId: ' renamed ' },
      junk: 'not an entry',
      none: null,
      '': { sessionId: '   ' },
      odd: {
        deletedAt: 5,
        retryCount: 1.5,
        lastAttemptAt: '',
        remoteConfirmedAt: {},
        localSettledAt: false,
        recovery: { targetTotalXP: Infinity, targetEnergyCurrent: -3, xpDelta: '-40' },
      },
      // Truthy, but not strings: still no time.
      truthy: {
        lastAttemptAt: 7,
        localSettledAt: { at: 'now' },
        remoteConfirmedAt: true,
        recovery: { targetTotalXP: -12, targetEnergyCurrent: 30, xpDelta: -15 },
      },
      counted: { retryCount: 3, recovery: 'none' },
      negative: { retryCount: -2 },
    });
    const log = loadSessionDeletionLog('owner-a');
    expect(Object.keys(log).sort()).toEqual(['by-key', 'counted', 'negative', 'odd', 'renamed', 'truthy']);
    expect(log['by-key']).toMatchObject({ sessionId: 'by-key', deletedAt: '2026-07-17T01:00:00.000Z' });
    expect(log.odd).toEqual({
      sessionId: 'odd',
      deletedAt: null,
      retryCount: 0,
      lastAttemptAt: null,
      remoteConfirmedAt: null,
      localSettledAt: null,
      recovery: { targetTotalXP: null, targetEnergyCurrent: 0 },
    });
    expect(log.truthy).toMatchObject({
      lastAttemptAt: null,
      localSettledAt: null,
      remoteConfirmedAt: null,
      recovery: { targetTotalXP: 0, targetEnergyCurrent: 30, xpDelta: -15 },
    });
    expect(log.counted).toMatchObject({ retryCount: 3, recovery: null });
    expect(log.negative.retryCount).toBe(0);
  });

  it('BUG-244: settled, an entry\'s targets go: the write makes the log smaller (it fits with storage full)', () => {
    recordSessionDeletion('owner-a', 'one', '2026-07-17T01:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50, xpDelta: -40 });
    // Written before BUG-207C: no xpDelta; a rewrite keeps its shape.
    const key = `${BRIDGE}${getSessionDeletionLogKey('owner-a')}`;
    const log = JSON.parse(localStorage.getItem(key));
    log.old = { sessionId: 'old', deletedAt: null, retryCount: 0, lastAttemptAt: null, remoteConfirmedAt: null,
      localSettledAt: null, recovery: { targetTotalXP: 60, targetEnergyCurrent: 10 } };
    log.settled = { ...log.old, sessionId: 'settled', localSettledAt: '2026-07-16T01:00:00.000Z' };
    localStorage.setItem(key, JSON.stringify(log));
    const before = localStorage.getItem(key).length;
    const setItem = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (k, value) {
      if (k === key && value.length > (localStorage.getItem(k)?.length ?? 0)) throw new Error('QuotaExceededError');
      return setItem.call(this, k, value);
    });
    expect(recordSessionDeletionLocalSettled('owner-a', 'one', '2026-07-17T04:00:00.000Z'))
      .toMatchObject({ localSettledAt: '2026-07-17T04:00:00.000Z', recovery: null });
    spy.mockRestore();
    expect(localStorage.getItem(key).length).toBeLessThan(before);
    const stored = loadSessionDeletionLog('owner-a');
    expect(stored.old.recovery).toEqual({ targetTotalXP: 60, targetEnergyCurrent: 10 });
    expect(stored.settled.recovery).toBeNull();
  });

  it('BUG-248: its targets applied, the entry keeps its XP event alone (a smaller write), as read; settled, it goes', () => {
    recordSessionDeletion('owner-a', 'one', '2026-07-17T01:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50, xpDelta: -40 });
    recordSessionDeletion('owner-a', 'old', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 0 });
    const before = readRaw('owner-a').length;
    expect(recordSessionDeletionTargetsApplied('owner-a', 'one', -40).recovery).toEqual({ applied: true, xpDelta: -40 });
    // One from before BUG-207C: the event its Session gave.
    expect(recordSessionDeletionTargetsApplied('owner-a', 'old', -25).recovery).toEqual({ applied: true, xpDelta: -25 });
    expect(readRaw('owner-a').length).toBeLessThan(before);
    expect(loadSessionDeletionLog('owner-a').one.recovery).toEqual({ applied: true, xpDelta: -40 });
    // Applied once: a second call writes nothing.
    const raw = readRaw('owner-a');
    expect(recordSessionDeletionTargetsApplied('owner-a', 'one', -10).recovery).toEqual({ applied: true, xpDelta: -40 });
    expect(readRaw('owner-a')).toBe(raw);
    recordSessionDeletionLocalSettled('owner-a', 'one', '2026-07-17T02:00:00.000Z');
    expect(recordSessionDeletionTargetsApplied('owner-a', 'one', -40).recovery).toBeNull();
    expect(recordSessionDeletionTargetsApplied('owner-a', 'missing', -40)).toBeNull();
  });

  it('#380 review: given no event value (its event stored), the entry keeps its own; one without none', () => {
    recordSessionDeletion('owner-a', 'one', '2026-07-17T01:00:00.000Z', { targetTotalXP: 100, targetEnergyCurrent: 50, xpDelta: -40 });
    recordSessionDeletion('owner-a', 'old', '2026-07-17T01:00:00.000Z', { targetTotalXP: 0, targetEnergyCurrent: 0 });
    expect(recordSessionDeletionTargetsApplied('owner-a', 'one').recovery).toEqual({ applied: true, xpDelta: -40 });
    expect(recordSessionDeletionTargetsApplied('owner-a', 'old').recovery).toEqual({ applied: true });
  });

  it('BUG-248: cleared only once settled here, when asked so', () => {
    recordSessionDeletion('owner-a', 'one', '2026-07-17T01:00:00.000Z');
    expect(clearSessionDeletion('owner-a', 'one', { onlySettled: true })).toBe(false);
    expect(loadSessionDeletionLog('owner-a').one).toBeDefined();
    recordSessionDeletionLocalSettled('owner-a', 'one', '2026-07-17T02:00:00.000Z');
    expect(clearSessionDeletion('owner-a', 'one', { onlySettled: true })).toBe(true);
    expect(loadSessionDeletionLog('owner-a')).toEqual({});
  });

  it('BUG-249: clears in one write only those confirmed and settled; nothing to clear writes nothing', () => {
    for (const id of ['done', 'confirmed', 'settled', 'new']) recordSessionDeletion('owner-a', id, '2026-07-17T01:00:00.000Z');
    recordSessionDeletion('owner-b', 'done', '2026-07-17T01:00:00.000Z');
    for (const id of ['done', 'confirmed']) recordSessionDeletionRemoteConfirmed('owner-a', id, '2026-07-17T02:00:00.000Z');
    for (const id of ['done', 'settled']) recordSessionDeletionLocalSettled('owner-a', id, '2026-07-17T03:00:00.000Z');
    recordSessionDeletionRemoteConfirmed('owner-b', 'done', '2026-07-17T02:00:00.000Z');
    recordSessionDeletionLocalSettled('owner-b', 'done', '2026-07-17T03:00:00.000Z');
    const setItem = vi.spyOn(globalThis.Storage.prototype, 'setItem');
    try {
      expect(clearConfirmedSessionDeletions('owner-a')).toEqual(['done']);
      expect(setItem).toHaveBeenCalledTimes(1);
      expect(Object.keys(loadSessionDeletionLog('owner-a')).sort()).toEqual(['confirmed', 'new', 'settled']);
      expect(Object.keys(loadSessionDeletionLog('owner-b'))).toEqual(['done']);
      const before = readRaw('owner-a');
      expect(clearConfirmedSessionDeletions('owner-a')).toEqual([]);
      expect(setItem).toHaveBeenCalledTimes(1);
      expect(readRaw('owner-a')).toBe(before);
    } finally {
      setItem.mockRestore();
    }
    expect(clearConfirmedSessionDeletions('owner-b')).toEqual(['done']);
    expect(readRaw('owner-b')).toBeNull();
  });

  it('updates to a Session not in the log change nothing; a missing time keeps the one stored', () => {
    recordSessionDeletion('owner-a', 'one', '2026-07-17T01:00:00.000Z');
    const before = readRaw('owner-a');
    expect(recordSessionDeletionAttempt('owner-a', 'missing', '2026-07-17T02:00:00.000Z')).toBeNull();
    expect(recordSessionDeletionRemoteConfirmed('owner-a', 'missing', '2026-07-17T02:00:00.000Z')).toBeNull();
    expect(recordSessionDeletionLocalSettled('owner-a', 'missing', '2026-07-17T02:00:00.000Z')).toBeNull();
    expect(readRaw('owner-a')).toBe(before);

    recordSessionDeletionAttempt('owner-a', 'one', '2026-07-17T02:00:00.000Z');
    recordSessionDeletionRemoteConfirmed('owner-a', 'one', '2026-07-17T03:00:00.000Z');
    recordSessionDeletionLocalSettled('owner-a', 'one', '2026-07-17T04:00:00.000Z');
    expect(recordSessionDeletionAttempt('owner-a', 'one', '')).toMatchObject({
      retryCount: 2, lastAttemptAt: '2026-07-17T02:00:00.000Z',
    });
    expect(recordSessionDeletionRemoteConfirmed('owner-a', 'one', null).remoteConfirmedAt)
      .toBe('2026-07-17T03:00:00.000Z');
    expect(recordSessionDeletionLocalSettled('owner-a', 'one', 0).localSettledAt).toBe('2026-07-17T04:00:00.000Z');
    // Truthy non-strings keep the stored time as well.
    expect(recordSessionDeletionAttempt('owner-a', 'one', 1752710400000).lastAttemptAt).toBe('2026-07-17T02:00:00.000Z');
    expect(recordSessionDeletionRemoteConfirmed('owner-a', 'one', { at: 'now' }).remoteConfirmedAt)
      .toBe('2026-07-17T03:00:00.000Z');
    expect(recordSessionDeletionLocalSettled('owner-a', 'one', true).localSettledAt).toBe('2026-07-17T04:00:00.000Z');
    expect(loadSessionDeletionLog('owner-a').one).toMatchObject({
      retryCount: 3,
      lastAttemptAt: '2026-07-17T02:00:00.000Z',
      remoteConfirmedAt: '2026-07-17T03:00:00.000Z',
      localSettledAt: '2026-07-17T04:00:00.000Z',
    });
  });

  it('clearing the last entry removes the stored log; a refused removal throws', () => {
    recordSessionDeletion('owner-a', 'one', null);
    expect(clearSessionDeletion('owner-a', 'one')).toBe(true);
    expect(readRaw('owner-a')).toBeNull();

    recordSessionDeletion('owner-a', 'one', null);
    const removeItem = vi.spyOn(globalThis.Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('denied');
    });
    try {
      expect(() => clearSessionDeletion('owner-a', 'one'))
        .toThrow('Failed to persist Session deletion log for owner "owner-a"');
    } finally {
      removeItem.mockRestore();
    }
    expect(Object.keys(loadSessionDeletionLog('owner-a'))).toEqual(['one']);
  });

  it('filters by a Set of ids or by a log; anything else filters only Sessions without an id', () => {
    recordSessionDeletion('owner-a', 'gone', null);
    const sessions = [{ id: 'kept' }, { id: 'gone' }, { id: '' }, null, { title: 'no id' }];
    expect(filterDeletedSessions(sessions, loadSessionDeletionLog('owner-a'))).toEqual([{ id: 'kept' }]);
    expect(filterDeletedSessions(sessions, new Set(['kept']))).toEqual([{ id: 'gone' }]);
    for (const nothing of [undefined, null]) {
      expect(filterDeletedSessions(sessions, nothing)).toEqual([{ id: 'kept' }, { id: 'gone' }]);
    }
    expect(filterDeletedSessions('not a list', new Set())).toEqual([]);
  });
});
