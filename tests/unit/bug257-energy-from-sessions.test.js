// @vitest-environment jsdom
/**
 * BUG-257: energy is worked out from the morning's base and the sessions since
 * the last morning reset (pwa/js/energyFromSessions.js), not taken from the
 * `energy` row, which each device upserted whole with its own number. Here the
 * rule itself and the settling done when the central state is read again from
 * storage; commit and undo are in sessionFlowRules.test.js, the morning reset
 * in dayCycle.test.js, two devices in tests/e2e/bug257-energy-from-sessions.test.js.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  ENERGY_BY_MORNING_STATE,
  deriveCurrentEnergy,
  morningBaseEnergy,
  settleEnergyFromSessions,
} from '../../pwa/js/energyFromSessions.js';
import { refreshCanonicalStateAndReconcilePersonalSpaceV2 } from '../../pwa/js/personalSpace/v2/controller.js';

const TODAY = '2026-07-17';
const YESTERDAY = '2026-07-16';
const reset = (date = TODAY, extra = {}) => ({ currentEnergy: 12, maxEnergy: 100, lastResetDate: date, ...extra });

let n = 0;
function session(overrides = {}) {
  n += 1;
  return {
    id: `s-${String(n).padStart(3, '0')}`, date: TODAY,
    completedAt: `${TODAY}T0${n % 10}:00:00.000Z`, energyCost: 0, energyGain: 0,
    ...overrides,
  };
}

beforeEach(() => { n = 0; });

describe('morningBaseEnergy', () => {
  it('is the morning modal\'s energy: 100, 90 and 75', () => {
    expect(ENERGY_BY_MORNING_STATE).toEqual({ good: 100, normal: 90, tired: 75 });
    expect(morningBaseEnergy('good')).toBe(100);
    expect(morningBaseEnergy('normal')).toBe(90);
    expect(morningBaseEnergy('tired')).toBe(75);
  });

  it('as the reset has always set it: none is normal, one it does not know 90', () => {
    expect(morningBaseEnergy(undefined)).toBe(90);
    expect(morningBaseEnergy('')).toBe(90);
    expect(morningBaseEnergy('sleepy')).toBe(90);
    // Not a key of the table's prototype (the reset used to read it, a function).
    expect(morningBaseEnergy('constructor')).toBe(90);
    expect(morningBaseEnergy('toString')).toBe(90);
  });
});

describe('deriveCurrentEnergy', () => {
  it('is null before any morning reset (a new account): the caller keeps its own arithmetic', () => {
    for (const lastResetDate of ['', undefined, null, '2026-7-17', '17/07/2026', 20260717]) {
      expect(deriveCurrentEnergy({ currentEnergy: 40, maxEnergy: 100, lastResetDate }, [session({ energyCost: 5 })], 'good'))
        .toBeNull();
    }
    expect(deriveCurrentEnergy(null, [], 'good')).toBeNull();
    expect(deriveCurrentEnergy(undefined, [], 'good')).toBeNull();
  });

  it('is the base with no sessions, whatever number the row held', () => {
    expect(deriveCurrentEnergy(reset(), [], 'tired')).toBe(75);
    expect(deriveCurrentEnergy(reset(), undefined, 'good')).toBe(100);
    expect(deriveCurrentEnergy(reset(), 'not a list', 'normal')).toBe(90);
  });

  it('takes each cost and adds each gain, from every device', () => {
    const sessions = [
      session({ energyCost: 10 }),                 // this device
      session({ energyCost: 20 }),                 // the other one
      session({ energyGain: 6 }),
    ];
    expect(deriveCurrentEnergy(reset(), sessions, 'normal')).toBe(90 - 10 - 20 + 6);
  });

  it('counts the sessions on or after the reset date: before today\'s reset, today\'s spend yesterday\'s energy', () => {
    const sessions = [
      session({ date: '2026-07-15', energyCost: 30 }),   // before the reset: not counted
      session({ date: YESTERDAY, energyCost: 10 }),
      session({ date: TODAY, energyCost: 5 }),
    ];
    expect(deriveCurrentEnergy(reset(YESTERDAY), sessions, 'normal')).toBe(75);
    // After today's reset, yesterday's no longer count.
    expect(deriveCurrentEnergy(reset(TODAY), sessions, 'normal')).toBe(85);
  });

  it('leaves out sessions with no date it can compare', () => {
    const sessions = [
      session({ date: undefined, energyCost: 30 }),
      session({ date: '2026-7-18', energyCost: 30 }),   // '2026-7-18' > '2026-07-17' as strings
      session({ date: 20260718, energyCost: 30 }),
      null,
      session({ energyCost: 5 }),
    ];
    expect(deriveCurrentEnergy(reset(), sessions, 'normal')).toBe(85);
  });

  it('applies them in completion order, each step held between 0 and the maximum', () => {
    const gain = session({ completedAt: `${TODAY}T08:00:00.000Z`, energyGain: 30 });
    const cost = session({ completedAt: `${TODAY}T09:00:00.000Z`, energyCost: 50 });
    // 90 + 30 → 100 (held), then − 50 → 50.
    expect(deriveCurrentEnergy(reset(), [gain, cost], 'normal')).toBe(50);
    // The same, whichever order the list is in (each device's list differs).
    expect(deriveCurrentEnergy(reset(), [cost, gain], 'normal')).toBe(50);
    // Done the other way round: 90 − 50 → 40, + 30 → 70.
    const early = { ...cost, completedAt: `${TODAY}T07:00:00.000Z` };
    expect(deriveCurrentEnergy(reset(), [gain, early], 'normal')).toBe(70);
  });

  it('never goes below 0, and a gain then counts from 0', () => {
    const sessions = [
      session({ completedAt: `${TODAY}T08:00:00.000Z`, energyCost: 200 }),
      session({ completedAt: `${TODAY}T09:00:00.000Z`, energyGain: 14 }),
    ];
    expect(deriveCurrentEnergy(reset(), sessions, 'tired')).toBe(14);
  });

  it('orders by the instant, however the time is spelled (the server answers +00:00, not Z)', () => {
    const local = session({ completedAt: `${TODAY}T08:30:00.000Z`, energyGain: 30 });
    const pulled = session({ completedAt: `${TODAY}T08:00:00.000+00:00`, energyCost: 50 });
    // The pulled one first: 90 − 50 → 40, + 30 → 70.
    expect(deriveCurrentEnergy(reset(), [local, pulled], 'normal')).toBe(70);
    // 08:00Z written in another zone: as strings it would sort after 08:30Z
    // (and give 90 + 30 → 100, − 50 → 50); the instant decides.
    const zoned = session({ completedAt: `${TODAY}T10:00:00.000+02:00`, energyCost: 50 });
    expect(deriveCurrentEnergy(reset(), [local, zoned], 'normal')).toBe(70);
  });

  it('breaks a tie by id, so every device gets the same number', () => {
    const at = `${TODAY}T08:00:00.000Z`;
    const a = session({ id: 'a', completedAt: at, energyCost: 95 });
    const b = session({ id: 'b', completedAt: at, energyGain: 30 });
    // a first: 100 − 95 → 5, + 30 → 35. b first: 100 + 30 → 100, − 95 → 5.
    expect(deriveCurrentEnergy(reset(), [a, b], 'good')).toBe(35);
    expect(deriveCurrentEnergy(reset(), [b, a], 'good')).toBe(35);
  });

  it('puts one with no time it can read first', () => {
    const noTime = session({ completedAt: 'not a time', energyGain: 30 });
    const timed = session({ completedAt: `${TODAY}T08:00:00.000Z`, energyCost: 50 });
    // 90 + 30 → 100, − 50 → 50.
    expect(deriveCurrentEnergy(reset(), [timed, noTime], 'normal')).toBe(50);
  });

  it('holds the base and each step to the maximum; 100 when it has none it can read', () => {
    expect(deriveCurrentEnergy(reset(TODAY, { maxEnergy: 80 }), [], 'good')).toBe(80);
    expect(deriveCurrentEnergy(reset(TODAY, { maxEnergy: 80 }), [session({ energyGain: 14 })], 'tired')).toBe(80);
    expect(deriveCurrentEnergy(reset(TODAY, { maxEnergy: undefined }), [], 'good')).toBe(100);
    expect(deriveCurrentEnergy(reset(TODAY, { maxEnergy: -5 }), [session({ energyGain: 14 })], 'good')).toBe(0);
  });

  it('ignores a cost or gain that is not a positive number', () => {
    const sessions = [
      session({ energyCost: Number.NaN, energyGain: undefined }),
      session({ energyCost: -20, energyGain: -20 }),
      session({ energyCost: '10', energyGain: null }),
    ];
    // '10' > 0 is true in JS: a string from an old cache counts, as commitSession counted it.
    expect(deriveCurrentEnergy(reset(), sessions, 'normal')).toBe(80);
  });
});

describe('settleEnergyFromSessions', () => {
  const storageApi = () => ({ saveEnergy: vi.fn(() => true) });

  it('replaces energy the sessions do not explain, and stores it (uploaded for the clients that read the row)', () => {
    const energy = reset();
    const central = { user: { id: 'owner-1', morningState: 'tired' }, sessions: [session({ energyCost: 5 })], energy };
    const api = storageApi();
    expect(settleEnergyFromSessions(central, api, { today: TODAY })).toBe(true);
    expect(central.energy).toEqual({ ...energy, currentEnergy: 70 });
    expect(central.energy).not.toBe(energy);   // not the object read from storage
    expect(energy.currentEnergy).toBe(12);
    expect(api.saveEnergy).toHaveBeenCalledWith(central.energy, 'owner-1');
  });

  it('stores nothing when it already matches', () => {
    const central = { user: { id: 'owner-1' }, sessions: [session({ energyCost: 5 })], energy: reset(TODAY, { currentEnergy: 85 }) };
    const api = storageApi();
    expect(settleEnergyFromSessions(central, api, { today: TODAY })).toBe(false);
    expect(api.saveEnergy).not.toHaveBeenCalled();
  });

  it('leaves it before any morning reset, without a user, or without energy', () => {
    const api = storageApi();
    const noReset = { user: { id: 'owner-1' }, sessions: [], energy: reset('', { currentEnergy: 33 }) };
    expect(settleEnergyFromSessions(noReset, api, { today: TODAY })).toBe(false);
    expect(noReset.energy.currentEnergy).toBe(33);
    const signedOut = { user: null, sessions: [], energy: reset() };
    expect(settleEnergyFromSessions(signedOut, api, { today: TODAY })).toBe(false);
    expect(signedOut.energy.currentEnergy).toBe(12);
    expect(settleEnergyFromSessions({ user: { id: 'owner-1' }, sessions: [], energy: null }, api, { today: TODAY })).toBe(false);
    expect(settleEnergyFromSessions(null, api, { today: TODAY })).toBe(false);
    expect(api.saveEnergy).not.toHaveBeenCalled();
  });

  it('a guest (an id of this device) is settled the same way; a storage with no save only in memory', () => {
    const guest = { user: { id: 'local-guest' }, sessions: [], energy: reset() };
    expect(settleEnergyFromSessions(guest, {}, { today: TODAY })).toBe(true);
    expect(guest.energy.currentEnergy).toBe(90);
  });

  it('#407 review: not before today\'s reset, so an earlier day\'s last_reset_date is not uploaded over today\'s', () => {
    // A cached boot on a new day, the morning modal not answered yet: the
    // number shown stays as stored (as before), and nothing is saved, which
    // would upload {last_reset_date: yesterday} over the row another device
    // already reset today, and ask it again.
    const energy = reset(YESTERDAY, { currentEnergy: 33 });
    const central = { user: { id: 'owner-1', morningState: 'good' }, sessions: [session({ date: YESTERDAY, energyCost: 5 })], energy };
    const api = storageApi();
    expect(settleEnergyFromSessions(central, api, { today: TODAY })).toBe(false);
    expect(central.energy).toBe(energy);
    expect(energy.currentEnergy).toBe(33);
    expect(api.saveEnergy).not.toHaveBeenCalled();
  });

  describe('today by default: the user\'s effective today (newDayHour)', () => {
    afterEach(() => { vi.useRealTimers(); });

    it('before newDayHour it is still the previous day', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 6, 17, 3, 0, 0));   // 03:00 local, 17 July
      const api = storageApi();
      const late = { user: { id: 'owner-1', newDayHour: 5 }, sessions: [], energy: reset(YESTERDAY) };
      expect(settleEnergyFromSessions(late, api)).toBe(true);
      expect(late.energy.currentEnergy).toBe(90);
      const early = { user: { id: 'owner-1', newDayHour: 0 }, sessions: [], energy: reset(YESTERDAY) };
      expect(settleEnergyFromSessions(early, api)).toBe(false);
      // No newDayHour: 5, as eToday() reads it.
      const unset = { user: { id: 'owner-1' }, sessions: [], energy: reset(YESTERDAY) };
      expect(settleEnergyFromSessions(unset, api)).toBe(true);
    });
  });
});

describe('reading the central state again (loading, every sync, the settings sync)', () => {
  // The controller settles against the real today: noon local, 17 July.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 6, 17, 12, 0, 0));
  });
  afterEach(() => { vi.useRealTimers(); });

  function storageWith({ user, sessions, energy }) {
    return {
      getUser: vi.fn(() => user),
      getTasks: vi.fn(() => []),
      getSessions: vi.fn(() => sessions),
      getEnergy: vi.fn(() => energy),
      getDailyPlan: vi.fn(() => []),
      saveEnergy: vi.fn(() => true),
    };
  }

  it('works energy out from the stored sessions: another device\'s, pulled, count', () => {
    const user = { id: 'owner-1', morningState: 'normal' };
    const mine = session({ energyCost: 4 });
    const theirs = session({ energyCost: 4 });
    // The row as the other device uploaded it, without this device's cost.
    const energy = { currentEnergy: 86, maxEnergy: 100, lastResetDate: TODAY };
    const api = storageWith({ user, sessions: [mine, theirs], energy });
    const central = {};
    refreshCanonicalStateAndReconcilePersonalSpaceV2({ centralState: central, storageApi: api, v2Enabled: false });
    expect(central.energy.currentEnergy).toBe(82);
    expect(api.saveEnergy).toHaveBeenCalledTimes(1);
    expect(api.saveEnergy).toHaveBeenCalledWith({ ...energy, currentEnergy: 82 }, 'owner-1');
  });

  it('as stored when the sessions explain it: no save, so no upload on every load', () => {
    const user = { id: 'owner-1', morningState: 'good' };
    const energy = { currentEnergy: 96, maxEnergy: 100, lastResetDate: TODAY };
    const api = storageWith({ user, sessions: [session({ energyCost: 4 })], energy });
    const central = {};
    refreshCanonicalStateAndReconcilePersonalSpaceV2({ centralState: central, storageApi: api, v2Enabled: false });
    expect(central.energy).toBe(energy);
    expect(api.saveEnergy).not.toHaveBeenCalled();
  });

  it('#407 review: a cached boot on a new day, before the morning answer, uploads nothing', () => {
    const user = { id: 'owner-1', morningState: 'normal' };
    // Yesterday's number, as an older version of the app stored it.
    const energy = { currentEnergy: 41, maxEnergy: 100, lastResetDate: YESTERDAY };
    const api = storageWith({ user, sessions: [session({ date: YESTERDAY, energyCost: 4 })], energy });
    const central = {};
    refreshCanonicalStateAndReconcilePersonalSpaceV2({ centralState: central, storageApi: api, v2Enabled: false });
    expect(central.energy).toBe(energy);
    expect(api.saveEnergy).not.toHaveBeenCalled();
  });

  it('with nobody stored (signed out, a failed load that removed the cache), nothing is written', () => {
    const energy = { currentEnergy: 12, maxEnergy: 100, lastResetDate: TODAY };
    const api = storageWith({ user: null, sessions: [], energy });
    const central = {};
    refreshCanonicalStateAndReconcilePersonalSpaceV2({ centralState: central, storageApi: api, v2Enabled: false });
    expect(central.energy).toBe(energy);
    expect(api.saveEnergy).not.toHaveBeenCalled();
  });
});
