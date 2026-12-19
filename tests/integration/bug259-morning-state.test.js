// @vitest-environment jsdom
/**
 * BUG-259: since BUG-257 the profile's morning_state is every device's energy
 * base for the day, and the profile goes up whole. A device not asked today
 * yet (the first cached boot of a new day: processYesterdayStreak saves the
 * user; a tab the browser restores in the background) held an earlier day's
 * answer and wrote it over the one another device gave this morning. The
 * upload now carries morning_state only when the stored energy holds today's
 * reset (pwa/js/storage.js, holdsTodaysMorningState).
 *
 * Real storage.js, a fresh copy per test; the Supabase client is faked. The
 * clock is noon, 17 July (local); the user's newDayHour is 0 unless a test
 * says otherwise. Two devices in tests/e2e/bug259-morning-state.test.js.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn());
const mockFrom = vi.hoisted(() => vi.fn());
const mockRpc = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, rpc: mockRpc, storage: { from: vi.fn() } },
}));

const OWNER = 'user-abc';
const OTHER = 'user-other';
const TODAY = '2026-07-17';
const YESTERDAY = '2026-07-16';
const lsSet = (key, val) => localStorage.setItem(`yoyo_${key}`, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const signedIn = (id = OWNER) => mockGetSession.mockResolvedValue({ data: { session: { user: { id } } } });
const signedOut = () => mockGetSession.mockResolvedValue({ data: { session: null } });
const energy = (lastResetDate, currentEnergy = 60) => ({ currentEnergy, maxEnergy: 100, lastResetDate });
const user = (extra = {}) => ({ id: OWNER, name: 'Alice', totalXP: 100, newDayHour: 0, ...extra });

let storage;
let db;
let upserts;
let serverProfile;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 6, 17, 12, 0, 0));
  localStorage.clear();
  vi.clearAllMocks();
  vi.resetModules();
  ({ storage, db } = await import('../../pwa/js/storage.js'));
  signedIn();
  upserts = [];
  // Another device answered tired this morning.
  serverProfile = { user_id: OWNER, name: 'Alice', total_xp: 100, morning_state: 'tired' };
  mockRpc.mockResolvedValue({ data: [{ total_xp: 100, applied: 0, duplicates: 0, rejected: 0 }], error: null });
  mockFrom.mockImplementation(table => ({
    upsert: async payload => {
      if (table === 'profiles') {
        upserts.push({ ...payload });
        serverProfile = { ...serverProfile, ...payload };
      }
      return { data: null, error: null };
    },
  }));
  lsSet('user', user({ morningState: 'good' }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const profileUpserts = () => upserts.filter(row => 'name' in row);

describe('BUG-259: morning_state goes up only as today\'s answer', () => {
  it('the first cached boot of a new day leaves it out: the server keeps this morning\'s answer', async () => {
    // Yesterday's reset here; processYesterdayStreak saves the user it holds.
    lsSet('energy', energy(YESTERDAY));
    storage.saveUser({ ...storage.getUser(), streakDays: 4 });
    await flush();
    await flush();

    expect(profileUpserts()).toHaveLength(1);
    expect(profileUpserts()[0]).not.toHaveProperty('morning_state');
    expect(profileUpserts()[0]).toMatchObject({ user_id: OWNER, streak_days: 4 });
    expect(serverProfile.morning_state).toBe('tired');
  });

  it('the morning answer goes up: the user saved, then the reset (as the modal does), before the upload builds its row', async () => {
    lsSet('energy', energy(YESTERDAY));
    storage.saveUser({ ...storage.getUser(), morningState: 'normal' });
    // Synchronously after saveUser, as in showMorningModal: the upload is
    // still waiting on its session when the reset is stored.
    storage.saveEnergy(energy(TODAY, 90), OWNER);
    await flush();
    await flush();

    expect(profileUpserts()).toHaveLength(1);
    expect(profileUpserts()[0].morning_state).toBe('normal');
    expect(serverProfile.morning_state).toBe('normal');
  });

  it('a device that pulled today\'s reset (stored energy today) sends the state it pulled', async () => {
    lsSet('energy', energy(TODAY));
    lsSet('user', user({ morningState: 'tired' }));
    storage.saveUser({ ...storage.getUser(), name: 'Alice B' });
    await flush();
    await flush();

    expect(profileUpserts()[0]).toMatchObject({ name: 'Alice B', morning_state: 'tired' });
  });

  it('an answer that waited offline overnight leaves it out once it goes, the next day', async () => {
    signedOut();
    lsSet('energy', energy(YESTERDAY));
    storage.saveUser({ ...storage.getUser(), morningState: 'normal' });
    storage.saveEnergy(energy(TODAY, 90), OWNER);
    await flush();
    await flush();
    expect(profileUpserts()).toHaveLength(0);

    // The next day, before its morning modal: the answer waiting is yesterday's.
    vi.setSystemTime(new Date(2026, 6, 18, 9, 0, 0));
    signedIn();
    await db.upsertProfile(storage.getUser(), OWNER);
    expect(profileUpserts()).toHaveLength(1);
    expect(profileUpserts()[0]).not.toHaveProperty('morning_state');
    expect(serverProfile.morning_state).toBe('tired');
  });

  it('newDayHour: before it, today is still the previous day', async () => {
    vi.setSystemTime(new Date(2026, 6, 17, 3, 0, 0));
    lsSet('energy', energy(YESTERDAY));
    await db.upsertProfile(user({ morningState: 'good', newDayHour: 5 }), OWNER);
    await db.upsertProfile(user({ morningState: 'good', newDayHour: 0 }), OWNER);
    // No newDayHour: 5, as eToday() and the energy reset read it.
    await db.upsertProfile(user({ morningState: 'good', newDayHour: undefined }), OWNER);
    expect(profileUpserts().map(row => row.morning_state)).toEqual(['good', undefined, 'good']);
  });

  it('only from the stored account\'s own energy: another account\'s cache, or none, leaves it out', async () => {
    lsSet('energy', energy(TODAY));
    lsSet('user', { id: OTHER, name: 'Bob', newDayHour: 0 });
    await db.upsertProfile(user({ morningState: 'good' }), OWNER);
    localStorage.clear();
    await db.upsertProfile(user({ morningState: 'good' }), OWNER);
    expect(profileUpserts()).toHaveLength(2);
    for (const row of profileUpserts()) expect(row).not.toHaveProperty('morning_state');
  });
});
