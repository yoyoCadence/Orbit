// @vitest-environment jsdom
/**
 * BUG-262C: the morning answer rides the energy row (`morning_state`,
 * `morning_state_on`, migration 023). Here the pull and what waits to upload:
 * - an answer given while a pull runs stays, with the energy (BUG-218's mark,
 *   not BUG-260's record of the answer);
 * - another device's answer, pulled with its reset, is the one read here;
 * - an answer stored offline goes up with the pending energy the next pull sends;
 * - before 023 the pull's push is sent again without the two columns, and the
 *   pull goes on.
 * Real storage.js; the Supabase client is faked, its energy table refusing
 * the columns it lacks as PostgREST does (PGRST204), as verified on PostgREST
 * 12.2.8 and 13.0.0 with the app's supabase-js (BUG-262C PR).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetSession = vi.hoisted(() => vi.fn(() => Promise.resolve({ data: { session: null } })));
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, storage: { from: vi.fn() } },
}));

// Loaded again for each test: whether the server lacks the columns is
// remembered for the app open (module state), as BUG-128's is.
let storage;
let db;

const PREFIX = 'yoyo_';
const OWNER = 'user-262c';
const DAY = '2026-12-23';
const YESTERDAY = '2026-12-22';
const ENERGY_PENDING = `energySyncPending:${OWNER}`;
const lsGet = key => { try { return JSON.parse(localStorage.getItem(PREFIX + key)); } catch { return null; } };
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const PROFILE_DB = { user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: 0, created_at: '2026-01-01' };
const ANSWER_COLUMNS = ['morning_state', 'morning_state_on'];

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

/** `hasAnswerColumns` false: the server before 023. `holdAnswer`: the energy read waits for it. */
function makeServer({ hasAnswerColumns = true } = {}) {
  const server = {
    energy: { user_id: OWNER, current_energy: 90, max_energy: 100, last_reset_date: DAY },
    hasAnswerColumns, holdAnswer: null, queried: false, energyWrites: [], online: true,
  };
  if (hasAnswerColumns) Object.assign(server.energy, { morning_state: null, morning_state_on: null });
  const energyTable = () => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      single: () => {
        server.queried = true;
        const read = { ...server.energy };
        return (server.holdAnswer ? server.holdAnswer.promise : Promise.resolve()).then(() => ({ data: read, error: null }));
      },
      upsert: (row, opts) => {
        server.energyWrites.push({ row, opts });
        if (!server.online) return Promise.resolve({ data: null, error: new Error('offline') });
        const missing = server.hasAnswerColumns ? null : ANSWER_COLUMNS.find(column => column in row);
        if (missing) {
          return Promise.resolve({
            data: null,
            error: { code: 'PGRST204', message: `Could not find the '${missing}' column of 'energy' in the schema cache` },
          });
        }
        server.energy = { ...server.energy, ...row };
        return Promise.resolve({ data: null, error: null });
      },
    };
    return chain;
  };
  const other = data => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      in: () => chain,
      single: () => Promise.resolve({ data, error: null }),
      order: () => Promise.resolve({ data: [], error: null }),
      upsert: () => Promise.resolve({ data: null, error: null }),
    };
    return chain;
  };
  mockFrom.mockImplementation(name => {
    if (name === 'energy') return energyTable();
    if (name === 'profiles') return other(PROFILE_DB);
    return other(null);
  });
  return server;
}

const answered = (morningState, current) => ({
  currentEnergy: current, maxEnergy: 100, lastResetDate: DAY, morningState, morningStateOn: DAY,
});

let server;
beforeEach(async () => {
  vi.resetModules();
  ({ storage, db } = await import('../../pwa/js/storage.js'));
  localStorage.clear();
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
  lsSet('user', { id: OWNER, name: 'Alice' });
  lsSet(`sessionSyncCutover:v1.21:${OWNER}`, { ownerId: OWNER, completed: true });
  lsSet('energy', { currentEnergy: 90, maxEnergy: 100, lastResetDate: DAY });
  server = makeServer();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('BUG-262C: the pull and the answer on the energy row', () => {
  it('answered while the pull waits for its answer: the answer stays here, and the server has it', async () => {
    server.holdAnswer = deferred();
    const pull = db.loadFromRemote(OWNER);
    await vi.waitFor(() => expect(server.queried).toBe(true));      // read before the answer
    storage.saveEnergy(answered('tired', 75), OWNER);
    await flush();
    expect(server.energy).toMatchObject({ current_energy: 75, morning_state: 'tired', morning_state_on: DAY });
    server.holdAnswer.resolve();
    await pull;

    expect(lsGet('energy')).toEqual(answered('tired', 75));
  });

  it('another device answered today: its answer comes with its reset', async () => {
    server.energy = { ...server.energy, current_energy: 100, morning_state: 'good', morning_state_on: DAY };
    await db.loadFromRemote(OWNER);

    expect(lsGet('energy')).toEqual(answered('good', 100));
  });

  it('answered offline: the energy waiting to upload carries the answer, and the next pull sends it first', async () => {
    server.online = false;
    storage.saveEnergy(answered('tired', 75), OWNER);
    await flush();
    expect(lsGet(ENERGY_PENDING)?.value).toEqual(answered('tired', 75));
    server.online = true;
    server.energyWrites = [];
    await db.loadFromRemote(OWNER);

    expect(server.energyWrites[0].row).toMatchObject({ morning_state: 'tired', morning_state_on: DAY });
    expect(server.energy).toMatchObject({ current_energy: 75, morning_state: 'tired', morning_state_on: DAY });
    expect(lsGet('energy')).toEqual(answered('tired', 75));
    expect(lsGet(ENERGY_PENDING)).toBeNull();
  });
});

describe('BUG-262C: an earlier day\'s answer on the row (#425 review)', () => {
  it('pulled from a row an older client reset today, it is not sent back over another device\'s answer for today', async () => {
    // An older client (no answer columns) reset today: the row keeps yesterday's answer.
    server.energy = { ...server.energy, last_reset_date: DAY, morning_state: 'tired', morning_state_on: YESTERDAY };
    await db.loadFromRemote(OWNER);
    const cached = lsGet('energy');
    expect(cached).toMatchObject({ lastResetDate: DAY, morningState: 'tired', morningStateOn: YESTERDAY });
    // Another device on this version answers today.
    server.energy = { ...server.energy, current_energy: 100, morning_state: 'good', morning_state_on: DAY };
    // This device completes a session: its energy goes up whole.
    server.energyWrites = [];
    storage.saveEnergy({ ...cached, currentEnergy: 80 }, OWNER);
    await flush();

    expect(server.energyWrites).toHaveLength(1);
    expect(server.energyWrites[0].row).not.toHaveProperty('morning_state');
    expect(server.energyWrites[0].row).not.toHaveProperty('morning_state_on');
    expect(server.energy).toMatchObject({ current_energy: 80, morning_state: 'good', morning_state_on: DAY });
  });
});

describe('BUG-262C: storage full (#410 review probe P1)', () => {
  it('nothing can be stored here: the energy row still goes up whole, the answer on it', async () => {
    // Before BUG-262C the answer went only with the profile, whose gate looks
    // for today's reset in the cache (or this page's memory of it); here the
    // row needs neither.
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      const err = new Error('quota'); err.name = 'QuotaExceededError'; throw err;
    });
    expect(storage.saveEnergy(answered('tired', 75), OWNER)).toBe(false);
    await flush();
    full.mockRestore();

    expect(server.energyWrites).toHaveLength(1);
    expect(server.energy).toMatchObject({ current_energy: 75, last_reset_date: DAY, morning_state: 'tired', morning_state_on: DAY });
  });
});

describe('BUG-262C: before 023 is applied (no answer columns on the server)', () => {
  beforeEach(() => { server = makeServer({ hasAnswerColumns: false }); });

  it('an answer waiting to upload: sent again without the columns, and the pull goes on', async () => {
    server.online = false;
    storage.saveEnergy(answered('tired', 75), OWNER);
    await flush();
    server.online = true;
    server.energyWrites = [];
    await db.loadFromRemote(OWNER);

    expect(server.energyWrites.map(({ row }) => ANSWER_COLUMNS.filter(c => c in row))).toEqual([ANSWER_COLUMNS, []]);
    expect(server.energy).toEqual({ user_id: OWNER, current_energy: 75, max_energy: 100, last_reset_date: DAY });
    expect(lsGet(ENERGY_PENDING)).toBeNull();
    // Read back without them: no answer on the row, so the profile's is the base (morningStateOf).
    expect(lsGet('energy')).toEqual({
      currentEnergy: 75, maxEnergy: 100, lastResetDate: DAY, morningState: null, morningStateOn: null,
    });
  });

  it('later saves in this app open leave the columns out from the start', async () => {
    storage.saveEnergy(answered('tired', 75), OWNER);
    await flush();
    storage.saveEnergy(answered('tired', 65), OWNER);
    await flush();

    expect(server.energyWrites.map(({ row }) => ANSWER_COLUMNS.filter(c => c in row))).toEqual([ANSWER_COLUMNS, [], []]);
    expect(server.energy.current_energy).toBe(65);
    expect(lsGet(ENERGY_PENDING)).toBeNull();
  });
});
