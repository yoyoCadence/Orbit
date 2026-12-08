/**
 * proRolloverEdges.test.js — TEST-045: the paths of `proRollover.js` that
 * `pro014pRollover.test.js` leaves out: dates that do not parse, records that
 * are not what the module wrote, and storage that refuses a write or a removal.
 *
 * Environment: jsdom; the real storage, proEntitlement and state, with the
 * network stubbed.
 */
// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: {
    rpc: vi.fn(),
    from: vi.fn(),
    auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
  },
}));

import { FLAG_PRO_ENTITLEMENT, FLAG_SHIELD_PENDING } from '../../pwa/js/flags.js';
import {
  enableServerProEntitlementLocally,
  isProFromSnapshot,
  resetProEntitlementStorageState,
} from '../../pwa/js/platform/proEntitlement.js';
import {
  PRO_ROLLOVER_PENDING_KEY,
  clearShieldOffer,
  getProStatusFromSnapshot,
  readPendingProRollover,
  readShieldOffer,
  recordPendingProRollover,
  resolvePendingProRollover,
  writeShieldOffer,
} from '../../pwa/js/proRollover.js';
import { state } from '../../pwa/js/state.js';

const OWNER = 'owner-1';
const NOW = Date.parse('2026-12-07T12:00:00Z');
const iso = ms => new Date(ms).toISOString();

function snapshot(fields = {}, fetchedAtMs = NOW - 60_000) {
  localStorage.setItem(FLAG_PRO_ENTITLEMENT, JSON.stringify({
    ownerId: OWNER, isActive: true, expiresAt: null, trialEndsAt: null, fetchedAtMs, ...fields,
  }));
}

const stored = key => {
  const raw = localStorage.getItem(key);
  return raw === null ? null : JSON.parse(raw);
};

// Makes one Storage method throw (or do nothing) until the test ends.
function breakStorage(method, impl = () => { throw new Error('storage unavailable'); }) {
  vi.spyOn(Storage.prototype, method).mockImplementation(impl);
}

beforeEach(() => {
  localStorage.clear();
  resetProEntitlementStorageState();
  state.user = null;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  state.user = null;
});

describe('getProStatusFromSnapshot() with an end date that does not parse', () => {
  // isProFromSnapshot() ignores such a date; so does this split of its "no".
  it.each([
    ['the trial ended after the fetch', NOW - 30_000, 'unknown'],
    ['the trial had ended before the fetch', NOW - 3 * 60_000, 'not-pro'],
  ])('reads the other date: %s → %s', (_label, trialEndsMs, expected) => {
    snapshot({ expiresAt: 'not a date', trialEndsAt: iso(trialEndsMs) });
    expect(getProStatusFromSnapshot(OWNER, NOW)).toBe(expected);
    expect(isProFromSnapshot(OWNER, NOW)).toBe(false);
  });

  it('counts an active snapshot whose only end date does not parse as Pro, as isProFromSnapshot() does', () => {
    snapshot({ expiresAt: 'not a date' });
    expect(getProStatusFromSnapshot(OWNER, NOW)).toBe('pro');
    expect(isProFromSnapshot(OWNER, NOW)).toBe(true);
  });
});

describe('the shield offer', () => {
  it.each([
    ['null', 'null'],
    ['a number', '42'],
    ['a string', '"offer"'],
  ])('ignores an offer that is %s', (_label, raw) => {
    localStorage.setItem(FLAG_SHIELD_PENDING, raw);
    expect(readShieldOffer(OWNER)).toBeNull();
  });

  it('reports a write the storage refuses, and stores nothing', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    breakStorage('setItem');
    expect(writeShieldOffer(OWNER, 12)).toBe(false);
    expect(warn).toHaveBeenCalledWith('Shield offer could not be saved:', expect.any(Error));
    vi.mocked(Storage.prototype.setItem).mockRestore();
    expect(localStorage.getItem(FLAG_SHIELD_PENDING)).toBeNull();
  });

  it('writes the owner with the streak, and clears without throwing when the storage refuses', () => {
    expect(writeShieldOffer(OWNER, 12)).toBe(true);
    expect(stored(FLAG_SHIELD_PENDING)).toEqual({ ownerId: OWNER, prevStreak: 12 });
    breakStorage('removeItem');
    expect(() => clearShieldOffer()).not.toThrow();
    vi.mocked(Storage.prototype.removeItem).mockRestore();
    clearShieldOffer();
    expect(localStorage.getItem(FLAG_SHIELD_PENDING)).toBeNull();
  });
});

describe('the pending record', () => {
  it.each([
    ['not JSON', '{not json'],
    ['null', 'null'],
    ['without an owner', '{"prevStreak":10}'],
    ['with an empty owner', '{"ownerId":"","prevStreak":10}'],
    ['with an owner that is not a string', '{"ownerId":7,"prevStreak":10}'],
  ])('reads a record that is %s as none', (_label, raw) => {
    localStorage.setItem(PRO_ROLLOVER_PENDING_KEY, raw);
    expect(readPendingProRollover()).toBeNull();
  });

  it('reads none when the storage cannot be read', () => {
    recordPendingProRollover(OWNER, 10);
    breakStorage('getItem');
    expect(readPendingProRollover()).toBeNull();
  });

  it.each([
    ['a string', '"10"'],
    ['infinite', '1e999'],
    ['missing', undefined],
  ])('keeps the owner of a record whose streak is %s, without the streak', (_label, streak) => {
    const fields = streak === undefined ? '' : `,"prevStreak":${streak}`;
    localStorage.setItem(PRO_ROLLOVER_PENDING_KEY, `{"ownerId":"${OWNER}"${fields}}`);
    expect(readPendingProRollover()).toEqual({ ownerId: OWNER, prevStreak: null });
  });

  it.each([null, '', undefined])('records nothing without an owner (%s)', ownerId => {
    expect(recordPendingProRollover(ownerId, 10)).toBe(false);
    expect(localStorage.getItem(PRO_ROLLOVER_PENDING_KEY)).toBeNull();
  });

  it('reports a record the storage refuses', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    breakStorage('setItem');
    expect(recordPendingProRollover(OWNER, 10)).toBe(false);
    expect(warn).toHaveBeenCalledWith('Pending Pro rollover could not be saved:', expect.any(Error));
  });
});

describe('resolvePendingProRollover()', () => {
  beforeEach(() => {
    enableServerProEntitlementLocally();
  });

  function seedUser(fields = {}) {
    const user = { id: OWNER, newDayHour: 5, streakShieldCount: 0, streakShieldResetMonth: '2026-01', ...fields };
    localStorage.setItem('yoyo_user', JSON.stringify(user));
    state.user = { ...user };
  }

  it('does nothing without a signed-in user', () => {
    recordPendingProRollover(OWNER, 10);
    snapshot({}, Date.now() - 60_000);
    expect(resolvePendingProRollover()).toBe(false);
    state.user = { name: 'no id yet' };
    expect(resolvePendingProRollover()).toBe(false);
    expect(readPendingProRollover()).toEqual({ ownerId: OWNER, prevStreak: 10 });
  });

  it.each([
    ['refuses the removal', () => { throw new Error('storage unavailable'); }],
    ['ignores the removal', () => {}],
  ])('applies nothing, and keeps the record, when the storage %s', (_label, removeItem) => {
    seedUser();
    recordPendingProRollover(OWNER, 10);
    snapshot({}, Date.now() - 60_000);
    breakStorage('removeItem', removeItem);

    expect(resolvePendingProRollover()).toBe(false);
    expect(state.user.streakShieldCount).toBe(0);
    expect(localStorage.getItem(FLAG_SHIELD_PENDING)).toBeNull();
    vi.mocked(Storage.prototype.removeItem).mockRestore();
    expect(readPendingProRollover()).toEqual({ ownerId: OWNER, prevStreak: 10 });
  });

  it.each([
    ['without a day start, from 05:00', undefined, '2026-11'],
    ['with the day starting at midnight', 0, '2026-12'],
  ])('refills for the month of the effective day: %s', (_label, newDayHour, month) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 03:00 on the first: before 05:00 it is still the last day of November.
    vi.setSystemTime(new Date(2026, 11, 1, 3, 0));
    seedUser({ newDayHour });
    recordPendingProRollover(OWNER, null);
    snapshot({}, Date.now() - 60_000);

    expect(resolvePendingProRollover()).toBe(true);
    expect(state.user.streakShieldCount).toBe(2);
    expect(state.user.streakShieldResetMonth).toBe(month);
    expect(stored('yoyo_user').streakShieldResetMonth).toBe(month);
    expect(readPendingProRollover()).toBeNull();
  });
});
