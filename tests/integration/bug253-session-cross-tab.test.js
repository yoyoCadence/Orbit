// @vitest-environment jsdom
/**
 * BUG-253: two pages (tabs) of one browser share the cache, the pending list
 * and the deletion log (localStorage), not their requests. A session one page
 * completed, its upload on its way, undone in another page: that page's
 * delete went first (no row: confirmed), the upload landed after it and put
 * the row back, and with the undo's log entry cleared the next pull brought
 * it back everywhere. BUG-251 made a delete wait for its own page's upload
 * only. A session's upload and its delete now take turns in every page
 * (Web Locks, by session id), each holding the lock from its first request to
 * its last answer.
 * Two copies of the real storage.js share jsdom's localStorage and a fake
 * Web Locks (jsdom has none); the Supabase client is faked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installLocks } from '../support/webLocks.js';
import { recordSessionDeletion } from '../../pwa/js/platform/sessionDeletionLog.js';

const mockGetSession = vi.hoisted(() => vi.fn());
const mockFrom = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: { auth: { getSession: mockGetSession }, from: mockFrom, rpc: vi.fn(), storage: { from: vi.fn() } },
}));

const PREFIX = 'yoyo_';
const OWNER = 'user-abc';
const TASK = '00000000-0000-4000-8000-000000000253';
const LOCK = id => `orbit-session:${id}`;
const lsSet = (key, val) => localStorage.setItem(PREFIX + key, JSON.stringify(val));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const makeSession = overrides => ({
  id: 's1', taskId: TASK, taskName: '讀書', taskEmoji: '📚', date: '2026-12-10', startedAt: '', completedAt: '',
  durationMinutes: 30, result: 'complete', baseXP: 20, finalXP: 20, energyCost: 5, energyGain: 0,
  impactType: 'task', taskNature: 'growth', value: 'A', resistance: 1.2, isProductiveXP: true, ...overrides,
});
// BUG-151: the first insert refused, its task gone from the server.
const TASK_LINK_MISSING = {
  code: '23503',
  message: 'insert or update on table "sessions" violates foreign key constraint "sessions_task_id_fkey"',
  details: `Key (task_id)=(${TASK}) is not present in table "tasks".`,
};

function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}

/**
 * The sessions table (and empty answers for a pull's other queries).
 * `sent`: its writes in the order they were sent; `holdInserts`: each insert
 * waits, its `land(error)` in `held`, in order (an error: refused, nothing
 * written); `refuseDeletes`: each delete is refused, nothing deleted.
 */
function makeServer() {
  const server = { rows: new Set(), sent: [], held: [], holdInserts: false, refuseDeletes: false };
  const sessions = () => {
    let op = 'select';
    const filters = {};
    const chain = {
      select: () => chain,
      eq: (key, value) => { filters[key] = value; return chain; },
      delete: () => { op = 'delete'; return chain; },
      order: () => Promise.resolve({ data: [...server.rows].map(id => ({ id, user_id: OWNER })), error: null }),
      insert: row => {
        server.sent.push(`insert ${row.id}${row.task_id ? '' : ' without its task'}`);
        const reply = deferred();
        const land = (error = null) => {
          if (!error) server.rows.add(row.id);
          reply.resolve({ data: null, error });
        };
        if (server.holdInserts) server.held.push(land);
        else land();
        return reply.promise;
      },
      then: (resolve, reject) => {
        if (op !== 'delete') return Promise.resolve({ data: null, error: null }).then(resolve, reject);
        server.sent.push(`delete ${filters.id}`);
        if (server.refuseDeletes) {
          return Promise.resolve({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } })
            .then(resolve, reject);
        }
        server.rows.delete(filters.id);
        return Promise.resolve({ data: null, error: null }).then(resolve, reject);
      },
    };
    return chain;
  };
  const table = data => {
    const chain = {
      select: () => chain,
      eq: () => chain,
      single: () => Promise.resolve({ data, error: null }),
      order: () => Promise.resolve({ data: [], error: null }),
      upsert: () => Promise.resolve({ data: null, error: null }),
    };
    return chain;
  };
  mockFrom.mockImplementation(name => {
    if (name === 'sessions') return sessions();
    if (name === 'profiles') return table({ user_id: OWNER, name: 'Alice', avatar_url: null, total_xp: 100, created_at: '2026-01-01' });
    return table(null);
  });
  return server;
}

/** A page of the app: its own copy of storage.js. */
async function openTab() {
  vi.resetModules();
  return import('../../pwa/js/storage.js');
}

let locks;
let server;
let tabA;
let tabB;

beforeEach(async () => {
  localStorage.clear();
  vi.clearAllMocks();
  mockGetSession.mockResolvedValue({ data: { session: { user: { id: OWNER } } } });
  locks = installLocks();
  server = makeServer();
  lsSet('user', { id: OWNER, name: 'Alice', totalXP: 100 });
  lsSet('tasks', []);
  lsSet('sessions', []);
  lsSet(`sessionSyncCutover:v1.21:${OWNER}`, { ownerId: OWNER, completed: true });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  tabA = await openTab();
  tabB = await openTab();
});

afterEach(() => {
  server.held.splice(0).forEach(land => land());
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete window.navigator.locks;
});

/** Tab A completes `s1` (saveSessions), its upload held on its way. */
async function completedInTabA() {
  server.holdInserts = true;
  tabA.storage.saveSessions([makeSession()], OWNER);
  await flush();
  expect(server.sent).toEqual(['insert s1']);
}

describe('BUG-253: a session another page is uploading, undone here', () => {
  it('its delete waits for that upload, then goes: the row does not come back', async () => {
    await completedInTabA();
    const deleting = tabB.db.deleteSession('s1', OWNER);
    await flush();
    await flush();
    const sentBeforeItLanded = [...server.sent];
    const waiting = locks.waiting(LOCK('s1'));
    server.held[0]();                                       // it lands
    expect(await deleting).toBe(true);
    await flush();
    expect(server.rows.has('s1')).toBe(false);
    expect(server.sent).toEqual(['insert s1', 'delete s1']);
    expect(sentBeforeItLanded).toEqual(['insert s1']);     // not before the upload landed
    expect(waiting).toBe(1);
  });

  it('an upload whose answer is an error: the delete goes after it all the same', async () => {
    await completedInTabA();
    const deleting = tabB.db.deleteSession('s1', OWNER);
    await flush();
    server.held[0](new Error('TypeError: Failed to fetch'));
    expect(await deleting).toBe(true);
    expect(server.sent).toEqual(['insert s1', 'delete s1']);
  });

  it('its second try (BUG-151: its task gone here and on the server) is waited for too', async () => {
    await completedInTabA();
    const deleting = tabB.db.deleteSession('s1', OWNER);
    await flush();
    server.held[0](TASK_LINK_MISSING);
    await vi.waitFor(() => expect(server.held).toHaveLength(2));
    await flush();
    const sentBeforeItLanded = [...server.sent];
    server.held[1]();
    expect(await deleting).toBe(true);
    await flush();
    expect(server.rows.has('s1')).toBe(false);
    expect(server.sent).toEqual(['insert s1', 'insert s1 without its task', 'delete s1']);
    expect(sentBeforeItLanded).toEqual(['insert s1', 'insert s1 without its task']);
  });

  it('a pull here sending the undo\'s delete waits for it too', async () => {
    await completedInTabA();
    recordSessionDeletion(OWNER, 's1', '2026-12-10T01:00:00.000Z', { targetTotalXP: 80, targetEnergyCurrent: 95 });
    const pull = tabB.db.loadFromRemote(OWNER);
    // The pull is at its delete: waiting for the lock, or sent.
    await vi.waitFor(() => expect(locks.waiting(LOCK('s1')) + server.sent.length).toBe(2));
    const sentBeforeItLanded = [...server.sent];
    server.held[0]();
    await pull;
    await flush();
    expect(server.rows.has('s1')).toBe(false);
    expect(server.sent).toEqual(['insert s1', 'delete s1']);
    expect(sentBeforeItLanded).toEqual(['insert s1']);
  });

  it('another session\'s delete does not wait for it (a lock per session)', async () => {
    await completedInTabA();
    expect(await tabB.db.deleteSession('s2', OWNER)).toBe(true);
    expect(server.sent).toEqual(['insert s1', 'delete s2']);
  });

  it('waiting more than 10 s (an upload that does not end), the delete goes without the lock', async () => {
    await completedInTabA();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const deleting = tabB.db.deleteSession('s1', OWNER);
    await vi.advanceTimersByTimeAsync(9999);
    const sentWithin10s = [...server.sent];
    await vi.advanceTimersByTimeAsync(1);
    expect(await deleting).toBe(true);
    expect(server.sent).toEqual(['insert s1', 'delete s1']);
    expect(sentWithin10s).toEqual(['insert s1']);
    expect(locks.waiting(LOCK('s1'))).toBe(0);              // its request withdrawn
  });

  it.each([
    ['no Web Locks', () => { delete window.navigator.locks; }],
    ['a lock that cannot be requested', () => {
      window.navigator.locks.request = () => Promise.reject(new window.DOMException('No locks here', 'SecurityError'));
    }],
  ])('%s: each goes at once, as before', async (_, withoutLocks) => {
    withoutLocks();
    await completedInTabA();
    expect(await tabB.db.deleteSession('s1', OWNER)).toBe(true);
    expect(server.sent).toEqual(['insert s1', 'delete s1']);
    server.held[0]();
    await flush();
    expect(server.rows.has('s1')).toBe(true);               // BUG-253 as it was
  });
});

// BUG-255 (#387 review P3-1): what the turns rest on, which no test above
// held: an upload asks for the lock before anything is awaited (asked later,
// an undo in between went first), and a delete checks the account once it
// holds the lock (checked before the wait, one sent after a sign-out or an
// account switch deleted nothing and was taken as confirmed: the log entry
// cleared, the session came back to the account it was undone in).
describe('BUG-255: what the turns rest on', () => {
  it('an upload asks for the lock as saveSessions runs, before anything is awaited', () => {
    server.holdInserts = true;
    tabA.storage.saveSessions([makeSession()], OWNER);
    expect(locks.held(LOCK('s1'))).toEqual(['exclusive']);
  });

  it.each([
    ['signed out', { data: { session: null } }],
    ['another account signed in', { data: { session: { user: { id: 'user-other' } } } }],
  ])('%s while a delete waits for another page\'s upload: the account is checked once it holds the lock, nothing sent', async (_, now) => {
    await completedInTabA();
    const deleting = tabB.db.deleteSession('s1', OWNER);
    await flush();
    await flush();
    mockGetSession.mockResolvedValue(now);
    server.held[0]();
    expect(await deleting).toBe(false);
    expect(server.sent).toEqual(['insert s1']);
  });
});

// BUG-255 (#387 review P3-3): the pull sent the deletes of sessions this page
// is not uploading before it wrote anything; one another page's upload held
// waited for the lock, up to 10 s, and the pull with it. None waited for now.
describe('BUG-255: a pull whose delete waits for another page\'s upload', () => {
  it('writes at once; the delete goes once that upload answers, and the sync result is read after it', async () => {
    await completedInTabA();
    recordSessionDeletion(OWNER, 's1', '2026-12-10T01:00:00.000Z', { targetTotalXP: 80, targetEnergyCurrent: 95 });
    lsSet('user', { id: OWNER, name: 'Alice', totalXP: 50 });
    let pulled = false;
    const pull = tabB.db.loadFromRemote(OWNER).then(result => { pulled = true; return result; });
    await vi.waitFor(() => expect(pulled).toBe(true));      // not after the 10 s wait
    const { backfilled } = await pull;
    let readable = false;
    backfilled.then(() => { readable = true; });
    await flush();
    const whileItUploads = {
      total: tabB.storage.getUser().totalXP,
      sent: [...server.sent],
      deletions: tabB.storage.getPendingSyncSummary(OWNER).deletions,
      readable,
    };
    server.held[0]();
    await backfilled;
    expect(server.rows.has('s1')).toBe(false);
    expect(server.sent).toEqual(['insert s1', 'delete s1']);
    expect(tabB.storage.getPendingSyncSummary(OWNER).deletions).toBe(0);
    // The server's total written; the delete still waiting for the upload,
    // the sync result not read before it answers.
    expect(whileItUploads).toEqual({ total: 100, sent: ['insert s1'], deletions: 1, readable: false });
  });

  it('a delete the server refuses: the pull ends all the same, its sync result counts it, the next pull sends it again', async () => {
    server.rows.add('s1');
    recordSessionDeletion(OWNER, 's1', '2026-12-10T01:00:00.000Z', { targetTotalXP: 80, targetEnergyCurrent: 95 });
    server.refuseDeletes = true;
    const first = await tabB.db.loadFromRemote(OWNER);
    await first.backfilled;                                  // does not reject
    expect(server.sent).toEqual(['delete s1']);
    expect(tabB.storage.getPendingSyncSummary(OWNER).deletions).toBe(1);
    server.refuseDeletes = false;
    await (await tabB.db.loadFromRemote(OWNER)).backfilled;
    expect(server.sent).toEqual(['delete s1', 'delete s1']);
    expect(server.rows.has('s1')).toBe(false);
    expect(tabB.storage.getPendingSyncSummary(OWNER).deletions).toBe(0);
  });
});
