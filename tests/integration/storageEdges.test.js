// @vitest-environment jsdom
/**
 * storageEdges.test.js — TEST-051: storage.js paths the rest of the suite
 * never took.
 *
 * - finishing an interrupted undo whose journal entry has no recovery targets
 *   (written before the journal kept them): the XP and Energy fall back to the
 *   Session itself (legacyUndoEnergyTarget);
 * - a pull that stops because a query failed, the session ended before a
 *   pending change was sent, or the account changed while the avatar was
 *   signed;
 * - avatar upload and signing, the guest dev-tools backup, the manual sync's
 *   hourly limit, and the small local-only getters.
 *
 * jsdom (localStorage); Supabase mocked.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  from: vi.fn(),
  storageFrom: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: {
    auth: { getSession: mocks.getSession },
    from: mocks.from,
    storage: { from: mocks.storageFrom },
    rpc: mocks.rpc,
  },
}));

import {
  db,
  storage,
  OwnerSessionChangedError,
  recoverPendingSessionDeletions,
} from '../../pwa/js/storage.js';
import {
  loadSessionDeletionLog,
  recordSessionDeletion,
  recordSessionDeletionLocalSettled,
} from '../../pwa/js/platform/sessionDeletionLog.js';
import { FLAG_DEV_BACKUP } from '../../pwa/js/flags.js';

const OWNER = 'owner-1';
const OTHER = 'owner-2';
const T1 = '2026-12-01T01:00:00.000Z';
const T2 = '2026-12-01T02:00:00.000Z';

const signedIn = id => ({ data: { session: id ? { user: { id } } : null } });
const lsGet = key => JSON.parse(localStorage.getItem(`yoyo_${key}`));
const lsSet = (key, value) => localStorage.setItem(`yoyo_${key}`, JSON.stringify(value));

function chain({ data = null, error = null, writeError = null } = {}) {
  const self = {
    select: vi.fn(() => self),
    eq: vi.fn(() => self),
    in: vi.fn(() => self),
    delete: vi.fn(() => self),
    update: vi.fn(() => self),
    upsert: vi.fn(() => Promise.resolve({ error: writeError })),
    order: vi.fn(() => Promise.resolve({ data, error })),
    single: vi.fn(() => Promise.resolve({ data, error })),
    then: (resolve, reject) => Promise.resolve({ data, error: writeError ?? error }).then(resolve, reject),
  };
  return self;
}

function session(fields) {
  return {
    id: 's1', taskId: 't1', taskName: '讀書', date: '2026-12-01',
    result: 'complete', finalXP: 0, energyCost: 0, energyGain: 0, ...fields,
  };
}

let warn;

beforeEach(() => {
  localStorage.clear();
  // The page has read nothing of anyone's yet (BUG-209, BUG-210).
  storage.getTasks();
  storage.getSessions({ forPage: true });
  vi.clearAllMocks();
  // clearAllMocks keeps queued once-values; nothing one test set is left for the next.
  Object.values(mocks).forEach(mock => mock.mockReset());
  mocks.getSession.mockResolvedValue(signedIn(null));
  mocks.from.mockImplementation(() => chain());
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

// ═══════════════════════════════════════════════════════════════════════════════
// recoverPendingSessionDeletions: entries without recovery targets
// ═══════════════════════════════════════════════════════════════════════════════

describe('finishing an interrupted undo from a journal entry without targets', () => {
  beforeEach(() => lsSet('user', { id: OWNER, totalXP: 100 }));

  function undo(sessionFields, energy = { currentEnergy: 50, maxEnergy: 100, lastResetDate: '' }) {
    if (energy) lsSet('energy', energy);
    lsSet('sessions', [session({ id: 'gone', ...sessionFields }), session({ id: 'kept' })]);
    recordSessionDeletion(OWNER, 'gone', T1);
    return recoverPendingSessionDeletions(OWNER, T2);
  }

  it('takes the Session’s XP off, gives back the Energy it cost, and settles the entry', () => {
    const result = undo({ finalXP: 30, energyCost: 20 });

    expect(result).toEqual({ recoveredIds: ['gone'], settledIds: ['gone'] });
    expect(lsGet('user').totalXP).toBe(70);
    expect(lsGet('energy')).toEqual({ currentEnergy: 70, maxEnergy: 100, lastResetDate: '' });
    expect(lsGet('sessions').map(s => s.id)).toEqual(['kept']);
    expect(loadSessionDeletionLog(OWNER).gone.localSettledAt).toBe(T2);
    // Both changes wait for the server, and the Energy counts as written here.
    expect(lsGet(`profileSyncPending:${OWNER}`).value.totalXP).toBe(70);
    expect(lsGet(`energySyncPending:${OWNER}`).value.currentEnergy).toBe(70);
    expect(lsGet(`energySavedHere:${OWNER}`)).toEqual(expect.any(String));
  });

  it.each([
    ['Energy it cost, capped at the maximum', { energyCost: 20 }, { currentEnergy: 95, maxEnergy: 100 }, 100],
    ['Energy it gave, never below zero', { energyGain: 30 }, { currentEnergy: 10, maxEnergy: 100 }, 0],
    // Cost back first (capped at 100), then the gain: 100 − 30. Gain first would give 85.
    ['both, cost back first', { energyCost: 20, energyGain: 30 }, { currentEnergy: 95, maxEnergy: 100 }, 70],
    ['the change it recorded, before its cost', { _energyDeltaApplied: 15, energyCost: 99 }, { currentEnergy: 40, maxEnergy: 100 }, 25],
    ['a recorded cost given back, capped at the maximum', { _energyDeltaApplied: -80 }, { currentEnergy: 40, maxEnergy: 100 }, 100],
    ['a recorded gain taken off, never below zero', { _energyDeltaApplied: 60 }, { currentEnergy: 40, maxEnergy: 100 }, 0],
    // 0 is a recorded change (it was already full), not a missing one: the gain is not taken off.
    ['a recorded change of 0 (already full), before its gain', { _energyDeltaApplied: 0, energyGain: 30 }, { currentEnergy: 100, maxEnergy: 100 }, 100],
    ['a smaller maximum, current missing (full)', { energyGain: 10 }, { maxEnergy: 80 }, 70],
    ['no numbers stored (full of 100)', { energyGain: 30 }, { currentEnergy: 'x', maxEnergy: null }, 70],
  ])('puts back the %s', (_, fields, energy, expected) => {
    undo(fields, energy);
    expect(lsGet('energy').currentEnergy).toBe(expected);
  });

  it('with no Energy stored, starts from a full 100', () => {
    undo({ energyGain: 30 }, null);
    expect(lsGet('energy')).toEqual({ currentEnergy: 70, maxEnergy: 100, lastResetDate: '' });
  });

  it.each([
    ['never below zero', { totalXP: 10 }, { finalXP: 30 }, 0],
    ['no total stored counts as zero', {}, { finalXP: 30 }, 0],
    ['a Session without XP changes nothing', { totalXP: 100 }, { finalXP: undefined }, 100],
  ])('XP: %s', (_, user, fields, expected) => {
    lsSet('user', { id: OWNER, ...user });
    undo(fields);
    expect(lsGet('user').totalXP).toBe(expected);
  });

  it('one target kept: that one is used, the other falls back to the Session', () => {
    lsSet('energy', { currentEnergy: 50, maxEnergy: 100, lastResetDate: '' });
    lsSet('sessions', [session({ id: 'xp-only', finalXP: 30, energyCost: 20 }), session({ id: 'energy-only', finalXP: 5 })]);
    recordSessionDeletion(OWNER, 'xp-only', T1, { targetTotalXP: 60 });
    recordSessionDeletion(OWNER, 'energy-only', T1, { targetEnergyCurrent: 150 });

    recoverPendingSessionDeletions(OWNER, T2);

    // xp-only: XP 60 from its target, Energy +20 from the Session (70);
    // energy-only: XP −5 from the Session (55), Energy from its target, capped.
    expect(lsGet('user').totalXP).toBe(55);
    expect(lsGet('energy').currentEnergy).toBe(100);
  });

  it('a Session no longer in the cache: nothing to take off, the entry still settles', () => {
    lsSet('energy', { currentEnergy: 50, maxEnergy: 100, lastResetDate: '' });
    lsSet('sessions', [session({ id: 'kept', finalXP: 30 })]);
    recordSessionDeletion(OWNER, 'elsewhere', T1);

    const result = recoverPendingSessionDeletions(OWNER, T2);

    expect(result).toEqual({ recoveredIds: ['elsewhere'], settledIds: ['elsewhere'] });
    expect(lsGet('user').totalXP).toBe(100);
    expect(lsGet('energy').currentEnergy).toBe(50);
    expect(lsGet('sessions').map(s => s.id)).toEqual(['kept']);
  });

  it('a settled entry only drops its Session if it came back: no XP, no Energy, nothing to send', () => {
    lsSet('energy', { currentEnergy: 50, maxEnergy: 100, lastResetDate: '' });
    lsSet('sessions', [session({ id: 'back', finalXP: 30, energyCost: 20 }), session({ id: 'kept' })]);
    recordSessionDeletion(OWNER, 'back', T1);
    recordSessionDeletionLocalSettled(OWNER, 'back', T1);

    const result = recoverPendingSessionDeletions(OWNER, T2);

    expect(result).toEqual({ recoveredIds: [], settledIds: [] });
    expect(lsGet('sessions').map(s => s.id)).toEqual(['kept']);
    expect(lsGet('user').totalXP).toBe(100);
    expect(lsGet('energy').currentEnergy).toBe(50);
    expect(lsGet(`profileSyncPending:${OWNER}`)).toBeNull();
    expect(lsGet(`energySyncPending:${OWNER}`)).toBeNull();
    expect(lsGet(`energySavedHere:${OWNER}`)).toBeNull();
    expect(loadSessionDeletionLog(OWNER).back.localSettledAt).toBe(T1);
  });

  it('another account’s cache is not touched', () => {
    lsSet('user', { id: OTHER, totalXP: 100 });
    lsSet('sessions', [session({ id: 'gone', finalXP: 30 })]);
    recordSessionDeletion(OWNER, 'gone', T1);

    expect(recoverPendingSessionDeletions(OWNER, T2)).toEqual({ recoveredIds: [], settledIds: [] });
    expect(lsGet('user').totalXP).toBe(100);
    expect(lsGet('sessions')).toHaveLength(1);
    expect(loadSessionDeletionLog(OWNER).gone.localSettledAt).toBeNull();
  });

  it('nothing in the journal: nothing written', () => {
    lsSet('sessions', [session({ id: 'kept' })]);
    const before = { ...localStorage };

    expect(recoverPendingSessionDeletions(OWNER, T2)).toEqual({ recoveredIds: [], settledIds: [] });
    expect({ ...localStorage }).toEqual(before);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// db.loadFromRemote: a pull that stops
// ═══════════════════════════════════════════════════════════════════════════════

const PROFILE_ROW = {
  user_id: OWNER, name: 'Remote', avatar_url: null, total_xp: 150, streak_days: 5,
  last_streak_date: '2026-11-30', last_weekly_bonus_date: null,
  morning_state: 'good', mode: 'normal', is_public: false, created_at: '2026-01-01',
};
const ENERGY_ROW = { current_energy: 80, max_energy: 100, last_reset_date: '2026-12-01' };

function serve({ profile = { data: PROFILE_ROW }, energy = { data: ENERGY_ROW }, tasks = { data: [] } } = {}) {
  const chains = {
    profiles: chain(profile),
    tasks: chain(tasks),
    sessions: chain({ data: [] }),
    energy: chain(energy),
  };
  mocks.from.mockImplementation(table => chains[table] ?? chain());
  return chains;
}

describe('db.loadFromRemote(): a pull that stops leaves the cache as it was', () => {
  beforeEach(() => {
    mocks.getSession.mockResolvedValue(signedIn(OWNER));
    lsSet('user', { id: OWNER, name: 'Local', totalXP: 10 });
    lsSet('energy', { currentEnergy: 40, maxEnergy: 100, lastResetDate: '2026-12-01' });
  });

  it.each([
    ['the profile', { profile: { error: { code: '500', message: 'profiles down' } } }],
    ['the tasks', { tasks: { error: { code: '500', message: 'tasks down' } } }],
    ['the Energy', { energy: { error: { code: '500', message: 'energy down' } } }],
  ])('%s query failing (not a missing row)', async (_, answer) => {
    serve(answer);
    const error = Object.values(answer)[0].error;
    await expect(db.loadFromRemote(OWNER)).rejects.toBe(error);
    expect(lsGet('user')).toEqual({ id: OWNER, name: 'Local', totalXP: 10 });
    expect(lsGet('energy').currentEnergy).toBe(40);
  });

  it('no Energy row yet is not a failure: the pull completes and keeps the cached Energy', async () => {
    serve({ energy: { error: { code: 'PGRST116', message: 'no rows' } } });
    await (await db.loadFromRemote(OWNER)).backfilled;
    expect(lsGet('user').name).toBe('Remote');
    expect(lsGet('energy').currentEnergy).toBe(40);
  });

  it('no profile row yet is not a failure either: the pull completes and keeps the cached profile', async () => {
    serve({ profile: { error: { code: 'PGRST116', message: 'no rows' } }, tasks: { data: [{ id: 't9', name: 'Remote task' }] } });
    await (await db.loadFromRemote(OWNER)).backfilled;
    expect(lsGet('user')).toEqual({ id: OWNER, name: 'Local', totalXP: 10 });
    expect(lsGet('tasks')).toEqual([expect.objectContaining({ id: 't9', name: 'Remote task' })]);
    expect(lsGet('energy').currentEnergy).toBe(80);
  });

  it('the session ending before the waiting profile is sent: stops, the profile still waits', async () => {
    lsSet('user', { id: OWNER, name: 'Offline', _syncPending: true });
    mocks.getSession.mockResolvedValueOnce(signedIn(OWNER)).mockResolvedValue(signedIn(null));
    const chains = serve();

    await expect(db.loadFromRemote(OWNER)).rejects.toThrow('No authenticated profile sync session');
    expect(chains.profiles.upsert).not.toHaveBeenCalled();
    expect(lsGet('user')).toEqual({ id: OWNER, name: 'Offline', _syncPending: true });
    expect(warn).toHaveBeenCalledWith('Could not push pending local profile before remote load:', expect.any(Error));
  });

  it('the session ending before the waiting Energy is sent: stops, the Energy still waits', async () => {
    const pending = { ownerId: OWNER, value: { currentEnergy: 12, maxEnergy: 100, lastResetDate: '2026-12-01' } };
    lsSet(`energySyncPending:${OWNER}`, pending);
    mocks.getSession.mockResolvedValueOnce(signedIn(OWNER)).mockResolvedValue(signedIn(null));
    const chains = serve();

    await expect(db.loadFromRemote(OWNER)).rejects.toThrow('No authenticated Energy sync session');
    expect(chains.energy.upsert).not.toHaveBeenCalled();
    expect(lsGet(`energySyncPending:${OWNER}`)).toEqual(pending);
    expect(lsGet('energy').currentEnergy).toBe(40);
    expect(warn).toHaveBeenCalledWith('Could not push pending local Energy before remote load:', expect.any(Error));
  });

  it('the server refusing the waiting Energy: stops with its error, the Energy still waits', async () => {
    const pending = { ownerId: OWNER, value: { currentEnergy: 12, maxEnergy: 100, lastResetDate: '2026-12-01' } };
    lsSet(`energySyncPending:${OWNER}`, pending);
    const refused = { code: '42501', message: 'denied' };
    serve().energy.upsert.mockResolvedValueOnce({ error: refused });

    await expect(db.loadFromRemote(OWNER)).rejects.toBe(refused);
    expect(lsGet(`energySyncPending:${OWNER}`)).toEqual(pending);
  });

  it.each([
    ['upload', { value: [{ id: 't-new', name: '新任務' }], deletedIds: [] }, 2],
    ['delete', { value: [], deletedIds: ['t-gone'] }, 3],
  ])('the session ending before the waiting task %s is confirmed: stops, the tasks still wait', async (_, lists, sessionEndsAtCall) => {
    const pending = { ownerId: OWNER, ...lists };
    lsSet(`taskSyncPending:${OWNER}`, pending);
    for (let call = 1; call < sessionEndsAtCall; call += 1) mocks.getSession.mockResolvedValueOnce(signedIn(OWNER));
    mocks.getSession.mockResolvedValue(signedIn(null));
    serve();

    await expect(db.loadFromRemote(OWNER)).rejects.toThrow('No authenticated task sync session');
    expect(lsGet(`taskSyncPending:${OWNER}`)).toEqual(pending);
    expect(warn).toHaveBeenCalledWith('Could not push pending local tasks before remote load:', expect.any(Error));
  });

  it('a task snapshot naming no lists (an older one) is cleared without a write', async () => {
    lsSet(`taskSyncPending:${OWNER}`, { ownerId: OWNER });
    const chains = serve();

    await (await db.loadFromRemote(OWNER)).backfilled;

    expect(lsGet(`taskSyncPending:${OWNER}`)).toBeNull();
    expect(chains.tasks.upsert).not.toHaveBeenCalled();
    expect(chains.tasks.delete).not.toHaveBeenCalled();
  });
});

describe('db.loadFromRemote(): the profile picture', () => {
  let createSignedUrl;

  beforeEach(() => {
    mocks.getSession.mockResolvedValue(signedIn(OWNER));
    lsSet('user', { id: OWNER, name: 'Local' });
    serve({ profile: { data: { ...PROFILE_ROW, avatar_url: `${OWNER}/avatar-1.png` } } });
    createSignedUrl = vi.fn(() => Promise.resolve({ data: { signedUrl: 'https://signed/avatar' }, error: null }));
    mocks.storageFrom.mockImplementation(() => ({ createSignedUrl }));
  });

  it('a stored picture path is signed for a week', async () => {
    await (await db.loadFromRemote(OWNER)).backfilled;
    expect(mocks.storageFrom).toHaveBeenCalledWith('avatars');
    expect(createSignedUrl).toHaveBeenCalledWith(`${OWNER}/avatar-1.png`, 7 * 24 * 60 * 60);
    expect(lsGet('user')).toMatchObject({ avatar: 'https://signed/avatar', avatarPath: `${OWNER}/avatar-1.png` });
  });

  it('a picture that cannot be signed: shown empty, the pull completes, the path is kept', async () => {
    const failure = { message: 'object not found' };
    createSignedUrl.mockResolvedValueOnce({ data: null, error: failure });
    await (await db.loadFromRemote(OWNER)).backfilled;
    expect(lsGet('user')).toMatchObject({ name: 'Remote', avatar: null, avatarPath: `${OWNER}/avatar-1.png` });
    expect(warn).toHaveBeenCalledWith('Avatar URL resolve failed:', failure);
  });

  it('another account signed in while the picture was signed: the pull stops, nothing written', async () => {
    mocks.getSession.mockReset();
    mocks.getSession.mockResolvedValueOnce(signedIn(OWNER)).mockResolvedValue(signedIn(OTHER));
    await expect(db.loadFromRemote(OWNER)).rejects.toBeInstanceOf(OwnerSessionChangedError);
    expect(createSignedUrl).not.toHaveBeenCalled();
    // Stopped right there, not taken for a picture that failed to sign.
    expect(warn).not.toHaveBeenCalled();
    expect(lsGet('user')).toEqual({ id: OWNER, name: 'Local' });
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Avatars
// ═══════════════════════════════════════════════════════════════════════════════

describe('db.uploadAvatar()', () => {
  let upload;
  let createSignedUrl;

  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    mocks.getSession.mockResolvedValue(signedIn(OWNER));
    upload = vi.fn(() => Promise.resolve({ data: {}, error: null }));
    createSignedUrl = vi.fn(() => Promise.resolve({ data: { signedUrl: 'https://signed/new' }, error: null }));
    mocks.storageFrom.mockImplementation(() => ({ upload, createSignedUrl }));
  });

  it('signed out: refused before anything is sent', async () => {
    mocks.getSession.mockResolvedValue(signedIn(null));
    await expect(db.uploadAvatar({ name: 'me.png' })).rejects.toThrow('Not authenticated');
    expect(upload).not.toHaveBeenCalled();
  });

  it.each([
    ['me.PNG', 'png'],
    ['a.p!n@g', 'png'],
    ['weird.!!!', 'jpg'],
    [undefined, 'jpg'],
  ])('a file named %s is stored as .%s in the owner’s folder', async (name, ext) => {
    const file = { name };
    const result = await db.uploadAvatar(file);
    const path = `${OWNER}/avatar-1700000000000.${ext}`;
    expect(upload).toHaveBeenCalledWith(path, file, { cacheControl: '3600', upsert: true });
    // The link lasts a week.
    expect(createSignedUrl).toHaveBeenCalledWith(path, 60 * 60 * 24 * 7);
    expect(result).toEqual({ path, url: 'https://signed/new' });
  });

  it('an upload the server refuses is reported, and nothing is signed', async () => {
    const refused = { message: 'too large' };
    upload.mockResolvedValueOnce({ data: null, error: refused });
    await expect(db.uploadAvatar({ name: 'me.png' })).rejects.toBe(refused);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('a picture that cannot be signed is reported', async () => {
    const failure = { message: 'sign failed' };
    createSignedUrl.mockResolvedValueOnce({ data: null, error: failure });
    await expect(db.uploadAvatar({ name: 'me.png' })).rejects.toBe(failure);
  });

  it('signed without an address: the path is kept, the address is empty', async () => {
    createSignedUrl.mockResolvedValueOnce({ data: {}, error: null });
    expect((await db.uploadAvatar({ name: 'me.png' })).url).toBeNull();
  });
});

describe('db.resolveAvatarUrl()', () => {
  let createSignedUrl;

  beforeEach(() => {
    mocks.getSession.mockResolvedValue(signedIn(OWNER));
    createSignedUrl = vi.fn(() => Promise.resolve({ data: { signedUrl: 'https://signed/a' }, error: null }));
    mocks.storageFrom.mockImplementation(() => ({ createSignedUrl }));
  });

  it.each([
    ['nothing', null, null],
    ['a web address', 'https://cdn/a.png', 'https://cdn/a.png'],
    ['an inline picture', 'data:image/png;base64,QUJD', 'data:image/png;base64,QUJD'],
    ['a local picture', 'blob:https://app/1', 'blob:https://app/1'],
  ])('%s is used as it is, without asking the server', async (_, value, expected) => {
    await expect(db.resolveAvatarUrl(value)).resolves.toBe(expected);
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('a stored path while signed out has no address', async () => {
    mocks.getSession.mockResolvedValue(signedIn(null));
    await expect(db.resolveAvatarUrl(`${OWNER}/a.png`)).resolves.toBeNull();
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('another account signed in than the picture’s owner: refused', async () => {
    mocks.getSession.mockResolvedValue(signedIn(OTHER));
    const refusal = db.resolveAvatarUrl(`${OWNER}/a.png`, OWNER);
    await expect(refusal).rejects.toBeInstanceOf(OwnerSessionChangedError);
    await expect(refusal).rejects.toMatchObject({ expectedOwnerId: OWNER, actualOwnerId: OTHER });
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('signs a stored path; a signing failure is reported; no address is null', async () => {
    await expect(db.resolveAvatarUrl(`${OWNER}/a.png`, OWNER)).resolves.toBe('https://signed/a');
    const failure = { message: 'gone' };
    createSignedUrl.mockResolvedValueOnce({ data: null, error: failure });
    await expect(db.resolveAvatarUrl(`${OWNER}/a.png`)).rejects.toBe(failure);
    createSignedUrl.mockResolvedValueOnce({ data: null, error: null });
    await expect(db.resolveAvatarUrl(`${OWNER}/a.png`)).resolves.toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// The guest's dev-tools backup
// ═══════════════════════════════════════════════════════════════════════════════

describe('db.readGuestDevBackup()', () => {
  const BACKUP = { id: OWNER, name: 'Guest before the simulation' };

  beforeEach(() => {
    lsSet('user', { id: OWNER, name: 'Simulated' });
    localStorage.setItem(FLAG_DEV_BACKUP, JSON.stringify(BACKUP));
  });

  it('a guest’s own backup (no account signed in) is returned', async () => {
    await expect(db.readGuestDevBackup()).resolves.toEqual(BACKUP);
  });

  it.each([
    ['an unreadable backup', () => localStorage.setItem(FLAG_DEV_BACKUP, '{oops')],
    ['no backup', () => localStorage.removeItem(FLAG_DEV_BACKUP)],
    ['another user’s backup', () => localStorage.setItem(FLAG_DEV_BACKUP, JSON.stringify({ id: OTHER }))],
    ['no local user', () => localStorage.removeItem('yoyo_user')],
    ['a session that cannot be read', () => mocks.getSession.mockRejectedValueOnce(new Error('offline'))],
    ['a stored session that could not be refreshed', () => mocks.getSession.mockResolvedValueOnce({ data: { session: null }, error: { message: 'expired' } })],
    ['an account signed in', () => mocks.getSession.mockResolvedValueOnce(signedIn(OWNER))],
    ['the user changing while the session was read', () => mocks.getSession.mockImplementationOnce(async () => {
      lsSet('user', { id: OTHER });
      return signedIn(null);
    })],
  ])('%s: none', async (_, arrange) => {
    arrange();
    await expect(db.readGuestDevBackup()).resolves.toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Smaller db paths
// ═══════════════════════════════════════════════════════════════════════════════

describe('db writes refused for another account or by the server', () => {
  it('upsertEnergy for another account than the one signed in: not sent', async () => {
    mocks.getSession.mockResolvedValue(signedIn(OTHER));
    await expect(db.upsertEnergy({ currentEnergy: 10, maxEnergy: 100 }, OWNER)).resolves.toBe(false);
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it('deleteSession: a delete the server refuses is reported', async () => {
    mocks.getSession.mockResolvedValue(signedIn(OWNER));
    const refused = { code: '42501', message: 'denied' };
    mocks.from.mockImplementation(() => chain({ writeError: refused }));
    await expect(db.deleteSession('s1', OWNER)).rejects.toBe(refused);
  });

  it('startTrial: a failed Pro refresh afterwards does not undo the started trial', async () => {
    mocks.getSession
      .mockResolvedValueOnce(signedIn(OWNER))
      .mockRejectedValueOnce(new Error('offline'));
    mocks.rpc.mockResolvedValueOnce({ data: '2026-12-01T00:00:00Z', error: null });
    lsSet('user', { id: OWNER });

    const result = await db.startTrial(OWNER);

    expect(result).toEqual({ ok: true, ownerChanged: false, trialStartedAt: '2026-12-01T00:00:00.000Z' });
    expect(lsGet('user').trialStartedAt).toBe('2026-12-01T00:00:00.000Z');
    expect(warn).toHaveBeenCalledWith('Pro refresh after start_trial failed:', expect.any(Error));
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// The manual sync's limits
// ═══════════════════════════════════════════════════════════════════════════════

describe('storage.syncFromRemote(): the hourly limit and the session', () => {
  const NOW = 1_800_000_000_000;
  const HOUR = 60 * 60 * 1000;
  let load;

  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW);
    load = vi.spyOn(db, 'loadFromRemote').mockResolvedValue({ backfilled: Promise.resolve([]) });
    mocks.getSession.mockResolvedValue(signedIn(OWNER));
  });

  it('three syncs within the hour: the fourth is refused, and not counted', async () => {
    const history = [NOW - 50 * 60 * 1000, NOW - 30 * 60 * 1000, NOW - 60 * 1000];
    localStorage.setItem('orbit_sync_history', JSON.stringify(history));

    await expect(storage.syncFromRemote()).rejects.toThrow('ratelimit');
    expect(load).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem('orbit_sync_history'))).toEqual(history);
  });

  it('syncs older than an hour no longer count, and are forgotten', async () => {
    localStorage.setItem('orbit_sync_history', JSON.stringify([NOW - 3 * HOUR, NOW - HOUR, NOW - 59 * 60 * 1000]));

    await expect(storage.syncFromRemote()).resolves.toBeUndefined();
    expect(load).toHaveBeenCalledWith(OWNER);
    expect(JSON.parse(localStorage.getItem('orbit_sync_history'))).toEqual([NOW - 59 * 60 * 1000, NOW]);
    expect(localStorage.getItem('orbit_sync_last')).toBe(String(NOW));
  });

  it('a sync that fails is not counted, and no cooldown starts', async () => {
    const history = [NOW - 30 * 60 * 1000, NOW - 60 * 1000];
    localStorage.setItem('orbit_sync_history', JSON.stringify(history));
    load.mockRejectedValueOnce(new Error('offline'));

    await expect(storage.syncFromRemote()).rejects.toThrow('offline');
    expect(load).toHaveBeenCalledWith(OWNER);
    expect(JSON.parse(localStorage.getItem('orbit_sync_history'))).toEqual(history);
    expect(localStorage.getItem('orbit_sync_last')).toBeNull();
  });

  it('signed out: refused, and no cooldown starts', async () => {
    mocks.getSession.mockResolvedValue(signedIn(null));

    await expect(storage.syncFromRemote()).rejects.toThrow('unauthenticated');
    expect(load).not.toHaveBeenCalled();
    expect(localStorage.getItem('orbit_sync_last')).toBeNull();
    expect(localStorage.getItem('orbit_sync_history')).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// Local-only settings and guest saves
// ═══════════════════════════════════════════════════════════════════════════════

describe('local-only values', () => {
  it.each([
    ['getTheme', 'dark-purple'],
    ['getRandomThemeEnabled', false],
    ['getRandomThemeDate', ''],
    ['getBgImage', null],
    ['getTrialBannerDismissDate', ''],
    ['getGoals', []],
    ['getLogs', []],
  ])('%s has a default', (getter, expected) => {
    expect(storage[getter]()).toEqual(expected);
  });

  it('round-trip what was saved', () => {
    storage.saveTheme('ocean');
    storage.saveRandomThemeEnabled('yes');
    storage.saveRandomThemeDate('2026-12-01');
    storage.saveTrialBannerDismissDate('2026-12-02');
    lsSet('goals', [{ id: 'g1' }]);
    lsSet('logs', [{ id: 'l1' }]);

    expect(storage.getTheme()).toBe('ocean');
    expect(storage.getRandomThemeEnabled()).toBe(true);
    expect(lsGet('randomThemeEnabled')).toBe(true);
    expect(storage.getRandomThemeDate()).toBe('2026-12-01');
    expect(storage.getTrialBannerDismissDate()).toBe('2026-12-02');
    expect(storage.getGoals()).toEqual([{ id: 'g1' }]);
    expect(storage.getLogs()).toEqual([{ id: 'l1' }]);
  });

  it('the background picture is stored as it is, and removed when cleared', () => {
    storage.saveBgImage('data:image/png;base64,QUJD');
    expect(localStorage.getItem('yoyo_bgImage')).toBe('data:image/png;base64,QUJD');
    expect(storage.getBgImage()).toBe('data:image/png;base64,QUJD');
    storage.saveBgImage(null);
    expect(localStorage.getItem('yoyo_bgImage')).toBeNull();
    expect(storage.getBgImage()).toBeNull();
  });
});

describe('no local user yet (before setup): saves stay on the device', () => {
  it('tasks: stored, nothing waits to upload, nothing sent', () => {
    expect(storage.saveTasks([{ id: 't1', name: '讀書' }])).toBe(true);
    expect(lsGet('tasks')).toEqual([{ id: 't1', name: '讀書' }]);
    expect(Object.keys(localStorage).filter(key => key.includes('SyncPending'))).toEqual([]);
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it('Energy: stored, not marked as saved here, nothing sent', () => {
    expect(storage.saveEnergy({ currentEnergy: 30, maxEnergy: 100, lastResetDate: '' })).toBe(true);
    expect(lsGet('energy').currentEnergy).toBe(30);
    expect(Object.keys(localStorage).filter(key => key.includes('energy') && key !== 'yoyo_energy')).toEqual([]);
    expect(mocks.getSession).not.toHaveBeenCalled();
  });
});

describe('a guest (a local user, never signed in): saves wait under the guest’s id and are never sent', () => {
  const GUEST = 'guest-uuid-1';

  it('tasks and Energy are kept for an upload that a signed-out session refuses', async () => {
    lsSet('user', { id: GUEST, name: 'Guest' });

    expect(storage.saveTasks([{ id: 't1', name: '讀書' }])).toBe(true);
    expect(storage.saveEnergy({ currentEnergy: 30, maxEnergy: 100, lastResetDate: '' })).toBe(true);
    await vi.waitFor(() => expect(mocks.getSession).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 0));

    // Recorded here (the status bar reads the session owner's, so a guest sees no count)…
    expect(lsGet(`taskSyncPending:${GUEST}`)).toEqual(expect.objectContaining({ ownerId: GUEST }));
    expect(lsGet(`energySyncPending:${GUEST}`)).toEqual(expect.objectContaining({ ownerId: GUEST }));
    expect(lsGet(`energySavedHere:${GUEST}`)).not.toBeNull();
    // …and nothing reaches the server.
    expect(mocks.from).not.toHaveBeenCalled();
  });
});
