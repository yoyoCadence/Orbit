// @vitest-environment jsdom
/**
 * BUG-260 (#408 review): two ways BUG-259's gate on morning_state still lost
 * this morning's answer.
 *  - Storage full: saveEnergy could not store today's reset but uploaded it;
 *    the gate read the stored energy (yesterday) and left the answer out, so
 *    the server had today's energy row on its old morning state.
 *  - Answered while this device's own pull ran: the pulled profile (read
 *    before the answer) was written over it, while BUG-218 kept today's
 *    energy, so the next profile save sent the old state back as today's.
 *
 * Real storage.js, a fresh copy per test (it remembers what it saved); the
 * Supabase client is faked. The clock is noon, 17 July (local); the user's
 * newDayHour is 0.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn());
const mockFrom = vi.hoisted(() => vi.fn());
const mockRpc = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, rpc: mockRpc, storage: { from: vi.fn() } },
}));

const OWNER = 'user-abc';
const TODAY = '2026-07-17';
const YESTERDAY = '2026-07-16';
const PREFIX = 'yoyo_';
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const energy = (lastResetDate, currentEnergy = 60) => ({ currentEnergy, maxEnergy: 100, lastResetDate });
const user = (extra = {}) => ({ id: OWNER, name: 'Alice', totalXP: 100, newDayHour: 0, ...extra });
// BUG-261: the morning modal's save says it is the answer.
const ANSWER = { morningAnswer: true };

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

/**
 * The server: a profile and an energy row. Reads are taken when sent; the
 * energy read's answer can be held (`holdEnergyAnswer`) so a pull waits on it.
 * Every upsert is recorded in `upserts` (table, row) and applied.
 */
function makeServer() {
  const server = {
    profile: { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: 100, morning_state: 'tired', created_at: '2026-01-01' },
    energy: { user_id: OWNER, current_energy: 60, max_energy: 100, last_reset_date: YESTERDAY },
    upserts: [], holdEnergyAnswer: null, energyQueried: false,
  };
  const table = name => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      delete: () => chain,
      order: () => Promise.resolve({ data: [], error: null }),
      single: () => {
        if (name === 'profiles') return Promise.resolve({ data: { ...server.profile }, error: null });
        if (name !== 'energy') return Promise.resolve({ data: null, error: null });
        server.energyQueried = true;
        const read = { ...server.energy };
        return (server.holdEnergyAnswer?.promise ?? Promise.resolve()).then(() => ({ data: read, error: null }));
      },
      upsert: row => {
        server.upserts.push({ table: name, row: { ...row } });
        if (name === 'profiles') server.profile = { ...server.profile, ...row };
        if (name === 'energy') server.energy = { ...server.energy, ...row };
        return Promise.resolve({ data: null, error: null });
      },
      then: (resolve, reject) => Promise.resolve({ data: null, error: null }).then(resolve, reject),
    };
    return chain;
  };
  mockFrom.mockImplementation(table);
  return server;
}

let storage;
let db;
let recordXpEvent;
let server;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 6, 17, 12, 0, 0));
  localStorage.clear();
  vi.clearAllMocks();
  vi.resetModules();
  ({ storage, db, recordXpEvent } = await import('../../pwa/js/storage.js'));
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
  mockRpc.mockResolvedValue({ data: [{ total_xp: 100, applied: 0, duplicates: 0, rejected: 0 }], error: null });
  lsSet(`sessionSyncCutover:v1.21:${OWNER}`, { ownerId: OWNER, completed: true });
  server = makeServer();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const profileRows = () => server.upserts.filter(u => u.table === 'profiles').map(u => u.row);
const energyRows = () => server.upserts.filter(u => u.table === 'energy').map(u => u.row);

describe('BUG-260: storage full when the morning is answered', () => {
  it('the answer goes up with today\'s energy row although the energy could not be stored', async () => {
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(YESTERDAY));
    const setItem = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === `${PREFIX}energy`) {
        const err = new Error('quota'); err.name = 'QuotaExceededError'; throw err;
      }
      return setItem.call(this, key, value);
    });

    // As showMorningModal: the user, then the reset, before the upload builds its row.
    storage.saveUser({ ...storage.getUser(), morningState: 'normal' }, OWNER, ANSWER);
    expect(storage.saveEnergy(energy(TODAY, 90), OWNER)).toBe(false);
    await flush();
    await flush();

    expect(lsGet('energy').lastResetDate).toBe(YESTERDAY);
    expect(energyRows().at(-1)).toMatchObject({ last_reset_date: TODAY, current_energy: 90 });
    expect(profileRows()).toHaveLength(1);
    expect(profileRows()[0].morning_state).toBe('normal');
    expect(server.profile.morning_state).toBe('normal');
  });

  it('a reset this page saved yesterday does not count today', async () => {
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(YESTERDAY));
    vi.setSystemTime(new Date(2026, 6, 16, 12, 0, 0));
    storage.saveEnergy(energy(YESTERDAY, 90), OWNER);
    await flush();

    vi.setSystemTime(new Date(2026, 6, 17, 12, 0, 0));
    await db.upsertProfile(storage.getUser(), OWNER);
    expect(profileRows().at(-1)).not.toHaveProperty('morning_state');
    expect(server.profile.morning_state).toBe('tired');
  });
});

describe('BUG-260: the morning answered while this device\'s pull runs', () => {
  /** Starts a pull and waits until it has read the tables; `done()` lets the energy answer through. */
  async function pullAnswerHeld() {
    server.holdEnergyAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.energyQueried).toBe(true));
    return async () => {
      server.holdEnergyAnswer.resolve();
      await pull;
    };
  }

  it('the answer stays, and the next profile save sends it, not the state pulled before it', async () => {
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(YESTERDAY));
    server.profile.morning_state = 'good';
    const done = await pullAnswerHeld();

    storage.saveUser({ ...storage.getUser(), morningState: 'tired' }, OWNER, ANSWER);
    storage.saveEnergy(energy(TODAY, 75), OWNER);
    await flush();
    await flush();
    expect(server.profile.morning_state).toBe('tired');
    await done();

    expect(lsGet('energy')).toMatchObject({ lastResetDate: TODAY, currentEnergy: 75 });
    expect(storage.getUser().morningState).toBe('tired');
    storage.saveUser({ ...storage.getUser(), name: 'Alice B' });
    await flush();
    await flush();
    expect(profileRows().at(-1)).toMatchObject({ name: 'Alice B', morning_state: 'tired' });
    expect(server.profile.morning_state).toBe('tired');
  });

  it('an answer given in another tab while the pull runs stays too', async () => {
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(YESTERDAY));
    server.profile.morning_state = 'good';
    const done = await pullAnswerHeld();

    // Another tab of this device: its own copy of storage.js, the same storage.
    vi.resetModules();
    const { storage: otherTab } = await import('../../pwa/js/storage.js');
    otherTab.saveUser({ ...otherTab.getUser(), morningState: 'tired' }, OWNER, ANSWER);
    otherTab.saveEnergy(energy(TODAY, 75), OWNER);
    await done();

    expect(storage.getUser().morningState).toBe('tired');
  });

  it('another tab\'s pull writing the state it read is no answer: this pull writes its own (#409 review)', async () => {
    // The server holds another device's later answer (tired); another tab of
    // this device pulled before it and writes the older one it read (normal)
    // while this pull runs. A cache that changed is not an answer given here.
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(TODAY, 80));
    const done = await pullAnswerHeld();

    lsSet('user', { ...lsGet('user'), morningState: 'normal' });
    await done();

    expect(storage.getUser().morningState).toBe('tired');
  });

  it('an answer the cache could not store: the pull keeps the answer, not the cached user\'s older state (#409 review)', async () => {
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(YESTERDAY));
    // The pull reads normal (another device's earlier answer). BUG-261 (#409
    // review): not tired, the answer; read as tired, the test passed with no
    // answer kept at all.
    server.profile.morning_state = 'normal';
    const done = await pullAnswerHeld();

    const setItem = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === `${PREFIX}user`) {
        const err = new Error('quota'); err.name = 'QuotaExceededError'; throw err;
      }
      return setItem.call(this, key, value);
    });
    expect(storage.saveUser({ ...storage.getUser(), morningState: 'tired' }, OWNER, ANSWER)).toBe(false);
    expect(lsGet('user').morningState).toBe('good');
    full.mockRestore();   // space freed before the pull writes
    await done();

    expect(storage.getUser().morningState).toBe('tired');
  });

  it('with nothing storable, the later of another tab\'s answer and this page\'s is kept', async () => {
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(YESTERDAY));
    server.profile.morning_state = 'good';   // BUG-261: not the answer expected
    const done = await pullAnswerHeld();

    vi.resetModules();
    const { storage: otherTab } = await import('../../pwa/js/storage.js');
    otherTab.saveUser({ ...otherTab.getUser(), morningState: 'normal' }, OWNER, ANSWER);
    // A moment later, this page answers again with storage full: neither the
    // user nor its record is stored; this page holds the record in memory.
    vi.setSystemTime(new Date(2026, 6, 17, 12, 0, 5));
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      const err = new Error('quota'); err.name = 'QuotaExceededError'; throw err;
    });
    expect(storage.saveUser({ ...storage.getUser(), morningState: 'tired' }, OWNER, ANSWER)).toBe(false);
    full.mockRestore();
    await done();

    expect(storage.getUser().morningState).toBe('tired');
  });

  it('energy used while the pull runs, with no answer, still takes the state pulled', async () => {
    // Another device's answer (tired) is the later one; this device spent
    // energy during the pull (BUG-218 keeps it) but answered nothing.
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(TODAY, 80));
    const done = await pullAnswerHeld();

    storage.saveEnergy(energy(TODAY, 70), OWNER);
    await done();

    expect(lsGet('energy')).toMatchObject({ lastResetDate: TODAY, currentEnergy: 70 });
    expect(storage.getUser().morningState).toBe('tired');
  });
});

describe('BUG-261 (#409 review): what counts as an answer, and an older reset pulled', () => {
  async function pullAnswerHeld() {
    server.holdEnergyAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.energyQueried).toBe(true));
    return async () => {
      server.holdEnergyAnswer.resolve();
      await pull;
    };
  }
  const settle = async () => { for (let i = 0; i < 6; i += 1) await flush(); };

  it('an answer the same as the state this cache held from yesterday is still an answer', async () => {
    // Yesterday this device answered tired; another device ended the day on good.
    lsSet('user', user({ morningState: 'tired' }));
    lsSet('energy', energy(YESTERDAY));
    server.profile.morning_state = 'good';
    const done = await pullAnswerHeld();

    storage.saveUser({ ...storage.getUser(), morningState: 'tired' }, OWNER, ANSWER);
    storage.saveEnergy(energy(TODAY, 75), OWNER);
    await settle();
    await done();

    expect(storage.getUser().morningState).toBe('tired');
    storage.saveUser({ ...storage.getUser(), name: 'Alice B' }, OWNER);
    await settle();
    expect(profileRows().at(-1)).toMatchObject({ name: 'Alice B', morning_state: 'tired' });
    expect(server.profile.morning_state).toBe('tired');
  });

  it('a save that changes the state but is not an answer (a tab holding yesterday\'s user) is not kept', async () => {
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(YESTERDAY));
    server.profile.morning_state = 'good';
    storage.saveUser({ ...storage.getUser(), morningState: 'tired' }, OWNER, ANSWER);
    storage.saveEnergy(energy(TODAY, 75), OWNER);
    await settle();
    expect(server.profile.morning_state).toBe('tired');
    const yesterdaysUser = { ...storage.getUser(), morningState: 'good' };
    const done = await pullAnswerHeld();

    // The other tab, its memory from yesterday, completes a task: energy, then user.
    vi.resetModules();
    const { storage: staleTab } = await import('../../pwa/js/storage.js');
    staleTab.saveEnergy(energy(YESTERDAY, 50), OWNER);
    staleTab.saveUser({ ...yesterdaysUser, totalXP: 105 }, OWNER);
    await settle();
    expect(server.profile.morning_state).toBe('tired');
    await done();

    expect(storage.getUser().morningState).toBe('tired');
    storage.saveUser({ ...storage.getUser(), name: 'Alice B' }, OWNER);
    await settle();
    expect(server.profile.morning_state).toBe('tired');
  });

  it('a save during the pull that leaves the state as it is takes the state pulled', async () => {
    // Another device's answer (tired) is the later one; this device completes a task.
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(TODAY, 80));
    const done = await pullAnswerHeld();

    storage.saveUser({ ...storage.getUser(), totalXP: 110 }, OWNER);
    await settle();
    await done();

    expect(storage.getUser().morningState).toBe('tired');
  });

  it('an answer from before the pull began does not count: the next pull takes another device\'s later answer', async () => {
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(YESTERDAY));
    storage.saveUser({ ...storage.getUser(), morningState: 'tired' }, OWNER, ANSWER);
    storage.saveEnergy(energy(TODAY, 75), OWNER);
    await settle();
    await db.loadFromRemote(OWNER);
    expect(storage.getUser().morningState).toBe('tired');

    // Another device answers normal, later.
    server.profile.morning_state = 'normal';
    server.energy = { ...server.energy, last_reset_date: TODAY, current_energy: 90 };
    await db.loadFromRemote(OWNER);

    expect(storage.getUser().morningState).toBe('normal');
  });

  it('a pull that brings an older reset (an older client wrote yesterday\'s rows back) leaves the state out again', async () => {
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(YESTERDAY));
    storage.saveUser({ ...storage.getUser(), morningState: 'tired' }, OWNER, ANSWER);
    storage.saveEnergy(energy(TODAY, 75), OWNER);
    await settle();
    expect(server.profile.morning_state).toBe('tired');

    // An older client (before 1.42.93) writes yesterday's whole rows back (BUG-258).
    server.profile = { ...server.profile, morning_state: 'good' };
    server.energy = { ...server.energy, last_reset_date: YESTERDAY, current_energy: 50 };
    await db.loadFromRemote(OWNER);
    expect(lsGet('energy').lastResetDate).toBe(YESTERDAY);
    expect(storage.getUser().morningState).toBe('good');

    // Another device answers normal; this page saves its profile before its next pull.
    server.profile = { ...server.profile, morning_state: 'normal' };
    server.energy = { ...server.energy, last_reset_date: TODAY, current_energy: 90 };
    storage.saveUser({ ...storage.getUser(), totalXP: 110 }, OWNER);
    await settle();

    expect(profileRows().at(-1)).not.toHaveProperty('morning_state');
    expect(server.profile.morning_state).toBe('normal');
  });

  it('a pull whose writes all fail (storage full) leaves yesterday\'s cached state out (#410 review)', async () => {
    // This page saved today's reset with storage full (only in memory); the
    // cache still holds yesterday's user and energy. Another device's answer
    // and reset are on the server.
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(YESTERDAY));
    server.profile.morning_state = 'tired';
    server.energy = { ...server.energy, last_reset_date: TODAY, current_energy: 75 };
    const setItem = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === `${PREFIX}user` || key === `${PREFIX}energy`) {
        const err = new Error('quota'); err.name = 'QuotaExceededError'; throw err;
      }
      return setItem.call(this, key, value);
    });
    expect(storage.saveEnergy(energy(TODAY, 75), OWNER)).toBe(false);
    await settle();

    await db.loadFromRemote(OWNER);
    expect(lsGet('energy').lastResetDate).toBe(YESTERDAY);
    expect(lsGet('user').morningState).toBe('good');
    // The next profile save sends the cached (yesterday's) user.
    storage.saveUser({ ...storage.getUser(), totalXP: 110 }, OWNER);
    await settle();
    full.mockRestore();

    expect(profileRows().at(-1)).not.toHaveProperty('morning_state');
    expect(server.profile.morning_state).toBe('tired');
  });

  it('a pull that keeps the energy saved while it ran keeps this page\'s reset date too (#410 review)', async () => {
    // The user and the energy cannot be stored (the tokens can): today's reset
    // is this page's only, and BUG-218 keeps the cached energy (yesterday's)
    // because it was saved while the pull ran. Forgetting the date there too
    // left the answer's profile row, built after the pull wrote, without it.
    lsSet('user', user({ morningState: 'good' }));
    lsSet('energy', energy(YESTERDAY));
    server.profile.morning_state = 'good';
    const done = await pullAnswerHeld();
    const setItem = Storage.prototype.setItem;
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
      if (key === `${PREFIX}user` || key === `${PREFIX}energy`) {
        const err = new Error('quota'); err.name = 'QuotaExceededError'; throw err;
      }
      return setItem.call(this, key, value);
    });
    // An XP event waits when the morning is answered: the answer's profile
    // upload sends it first and builds its row once apply_xp_events answers.
    recordXpEvent(OWNER, 'task:bug262', 5);
    const xpAnswered = deferred();
    mockRpc.mockImplementation((name, args) => (name === 'apply_xp_events'
      ? xpAnswered.promise.then(() => ({ data: [{ total_xp: 105, applied: args?.events?.length ?? 0, duplicates: 0, rejected: 0 }], error: null }))
      : Promise.resolve({ data: null, error: null })));
    storage.saveUser({ ...storage.getUser(), morningState: 'tired' }, OWNER, ANSWER);
    storage.saveEnergy(energy(TODAY, 75), OWNER);
    await settle();
    expect(energyRows().at(-1)).toMatchObject({ last_reset_date: TODAY });
    expect(profileRows()).toHaveLength(0);   // waiting on the XP call

    await done();
    expect(lsGet('energy').lastResetDate).toBe(YESTERDAY);
    xpAnswered.resolve();
    await settle();
    full.mockRestore();

    expect(profileRows().at(-1)).toMatchObject({ morning_state: 'tired' });
    expect(server.profile.morning_state).toBe('tired');
  });

  describe('BUG-263 (#410 review P3-1): this page\'s own answer of today', () => {
    const unstorable = failing => {
      const setItem = Storage.prototype.setItem;
      return vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
        if (failing(key)) { const err = new Error('quota'); err.name = 'QuotaExceededError'; throw err; }
        return setItem.call(this, key, value);
      });
    };
    /** apply_xp_events answers once the returned promise's `resolve` is called. */
    function holdXpCall() {
      const xpAnswered = deferred();
      mockRpc.mockImplementation((name, args) => (name === 'apply_xp_events'
        ? xpAnswered.promise.then(() => ({ data: [{ total_xp: 105, applied: args?.events?.length ?? 0, duplicates: 0, rejected: 0 }], error: null }))
        : Promise.resolve({ data: null, error: null })));
      return xpAnswered;
    }

    it('nothing storable: an answer given during the pull, its profile row built after the pull wrote, keeps morning_state', async () => {
      // BUG-218 sees no energy saved (its token cannot be stored either), so
      // the pull writes the energy (not stored) and forgets this page's reset
      // date (BUG-261); main before BUG-263 then left the answer out.
      lsSet('user', user({ morningState: 'good' }));
      lsSet('energy', energy(YESTERDAY));
      server.profile.morning_state = 'good';
      const done = await pullAnswerHeld();
      const full = unstorable(() => true);
      recordXpEvent(OWNER, 'task:bug263', 5);
      const xpAnswered = holdXpCall();
      storage.saveUser({ ...storage.getUser(), morningState: 'tired' }, OWNER, ANSWER);
      storage.saveEnergy(energy(TODAY, 75), OWNER);
      await settle();
      expect(energyRows().at(-1)).toMatchObject({ last_reset_date: TODAY });
      expect(profileRows()).toHaveLength(0);   // waiting on the XP call

      await done();
      xpAnswered.resolve();
      await settle();
      full.mockRestore();

      expect(profileRows().at(-1)).toMatchObject({ morning_state: 'tired' });
      expect(server.profile.morning_state).toBe('tired');
    });

    it('this page\'s answer from yesterday, the same state, does not pass for today', async () => {
      vi.setSystemTime(new Date(2026, 6, 16, 12, 0, 0));
      lsSet('user', user({ morningState: 'good' }));
      lsSet('energy', energy('2026-07-15'));
      storage.saveUser({ ...storage.getUser(), morningState: 'tired' }, OWNER, ANSWER);
      storage.saveEnergy(energy(YESTERDAY, 75), OWNER);
      await settle();
      expect(server.profile.morning_state).toBe('tired');

      // Today: another device answered normal; this page, not asked yet, saves its profile.
      vi.setSystemTime(new Date(2026, 6, 17, 12, 0, 0));
      server.profile = { ...server.profile, morning_state: 'normal' };
      storage.saveUser({ ...storage.getUser(), totalXP: 110 }, OWNER);
      await settle();

      expect(profileRows().at(-1)).not.toHaveProperty('morning_state');
      expect(server.profile.morning_state).toBe('normal');
    });

    it('the answer\'s day is the effective day: one given before newDayHour does not pass later that calendar day (#412 review)', async () => {
      vi.setSystemTime(new Date(2026, 6, 17, 6, 0, 0));   // effective 2026-07-16 with newDayHour 8
      lsSet('user', user({ morningState: 'good', newDayHour: 8 }));
      lsSet('energy', energy('2026-07-15'));
      storage.saveUser({ ...storage.getUser(), morningState: 'tired' }, OWNER, ANSWER);
      storage.saveEnergy(energy(YESTERDAY, 75), OWNER);
      await settle();
      expect(server.profile.morning_state).toBe('tired');

      vi.setSystemTime(new Date(2026, 6, 17, 9, 0, 0));   // effective 2026-07-17: not asked yet
      server.profile = { ...server.profile, morning_state: 'normal' };   // another device's answer today
      storage.saveUser({ ...storage.getUser(), totalXP: 110 }, OWNER);
      await settle();

      expect(profileRows().at(-1)).not.toHaveProperty('morning_state');
      expect(server.profile.morning_state).toBe('normal');
    });

    it('a state this page pulled after its answer, not the answer, does not pass once the pull forgot the reset date', async () => {
      // This page answered tired today; its own pull then brought another
      // device's later answer (normal) with an older reset (stored), and
      // forgot this page's reset date (BUG-261).
      lsSet('user', user({ morningState: 'good' }));
      lsSet('energy', energy(YESTERDAY));
      storage.saveUser({ ...storage.getUser(), morningState: 'tired' }, OWNER, ANSWER);
      storage.saveEnergy(energy(TODAY, 75), OWNER);
      await settle();
      server.profile = { ...server.profile, morning_state: 'normal' };
      server.energy = { ...server.energy, last_reset_date: YESTERDAY, current_energy: 50 };
      await db.loadFromRemote(OWNER);
      expect(storage.getUser().morningState).toBe('normal');

      // Its profile goes up again with the pulled state.
      server.profile = { ...server.profile, morning_state: 'good' };
      storage.saveUser({ ...storage.getUser(), totalXP: 110 }, OWNER);
      await settle();

      expect(profileRows().at(-1)).not.toHaveProperty('morning_state');
      expect(server.profile.morning_state).toBe('good');
    });
  });
});
