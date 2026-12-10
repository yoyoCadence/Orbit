// A small stateful fake of Supabase for e2e tests that run the real vendored
// supabase-js (TEST-201, TEST-202): PostgREST over four in-memory tables
// (profiles, tasks, sessions, energy) and the GoTrue calls the app makes
// (password sign-in, refresh, sign-out, user).
//
// What it checks, like the real server:
//   - columns: taken from pwa/db/*.sql (CREATE TABLE, then each ADD / DROP /
//     RENAME COLUMN). A write with a column the database lacks gets PGRST204,
//     an on_conflict on one 42703.
//   - RLS, as pwa/db/002_rls_policies.sql writes it for these four tables
//     (auth.uid() = user_id for every operation): a signed-in user reads and
//     writes only rows whose user_id is theirs; a write of another user's row
//     is refused (42501) and recorded in `violations`. Without a signed-in
//     user (the anon key), reads see nothing and writes are refused; an
//     unknown token gets 401. RPCs need a signed-in user.
//     The app stamps each write with the owner it has just checked, so a leak
//     between accounts would usually arrive as the current account's row with
//     the wrong values, not as a violation: tests check the rows' values too.
//   - A statement is all or nothing: a refused row leaves the table as it was.
//   - Sign-out as GoTrue does it: /logout revokes the refresh token; the access
//     token stays valid until it expires (PostgREST checks only the JWT).
//   - Each sign-in and refresh returns a new access token, as GoTrue's JWTs
//     are (the app tells a stored session from a newer one by it, BUG-155).
//     Each fakeSupabase() call (one per page) keeps its own: a token one page's
//     fake issued is unknown to another page's (401), and two pages' fakes may
//     issue the same one. A test opening a second page uses sessionFor()'s
//     default token there, or a token it passes in `tokens`.
//   - Two devices of one account: the second (a page in its own browser
//     context) passes the first fake's `db`, so both write the same tables;
//     each keeps its own log, tokens and network switches.
//   - apply_xp_events (pwa/db/021_xp_events.sql, BUG-207S): the caller's own
//     account only (42501 otherwise), at most 200 events (22023), no profile
//     row → P0002; each key counts once per account; the total stops at 0.
//     Its ledger is `db.xp_events`, not readable over REST here. A server
//     without 021 (`missingRpcs: ['apply_xp_events']`) answers PGRST202.
//     Other RPCs answer [] to a signed-in user.
// What it does not: types, NOT NULL, CHECK, foreign keys, other tables,
// refresh-token rotation.

import { readFileSync, readdirSync } from 'node:fs';

const config = readFileSync(new URL('../../../pwa/js/config.js', import.meta.url), 'utf8');
export const SUPABASE_URL = /export const SUPABASE_URL\s*=\s*'([^']+)'/.exec(config)[1];
const ANON_KEY = /export const SUPABASE_ANON_KEY\s*=\s*'([^']+)'/.exec(config)[1];
/** Where supabase-js keeps the session in localStorage. */
export const SESSION_KEY = `sb-${new URL(SUPABASE_URL).hostname.split('.')[0]}-auth-token`;

const TABLES = ['profiles', 'tasks', 'sessions', 'energy'];
// apply_xp_events (021): what it takes.
const XP_EVENT_KEY = /^[a-z]{1,20}:[A-Za-z0-9_.:-]{1,100}$/;
const XP_EVENTS_PER_CALL = 200;
const XP_DELTA_MAX = 100000;
const PRIMARY_KEY = { profiles: 'user_id', tasks: 'id', sessions: 'id', energy: 'user_id' };
// Words that start a line of a CREATE TABLE body without naming a column
// (table constraints, and a column's clauses wrapped onto the next line).
const SQL_KEYWORDS = new Set([
  'constraint', 'primary', 'unique', 'check', 'foreign', 'exclude', 'references', 'default',
  'not', 'null', 'generated', 'collate', 'on', 'and', 'or',
]);
const NOT_A_COLUMN = '(?!(?:CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK|EXCLUDE|NOT|DEFAULT|GENERATED|EXPRESSION|IDENTITY)\\b)';

/** The four tables' columns, as pwa/db/*.sql leaves them (files in order). */
function schemaColumns() {
  const dir = new URL('../../../pwa/db/', import.meta.url);
  const columns = Object.fromEntries(TABLES.map(table => [table, new Set()]));
  const files = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
  for (const name of files) {
    const sql = readFileSync(new URL(name, dir), 'utf8').replace(/--.*$/gm, '');
    for (const [, table, body] of sql.matchAll(/CREATE TABLE (?:IF NOT EXISTS )?(?:public\.)?(\w+)\s*\(([\s\S]*?)\n\);/gi)) {
      if (!columns[table]) continue;
      // A column definition starts a line: "name type ...".
      for (const [, column] of body.matchAll(/^[ \t]+(\w+)[ \t]+[A-Za-z]/gm)) {
        if (!SQL_KEYWORDS.has(column.toLowerCase())) columns[table].add(column);
      }
    }
    for (const [, table, body] of sql.matchAll(/ALTER TABLE (?:IF EXISTS )?(?:ONLY )?(?:public\.)?(\w+)([^;]*);/gi)) {
      if (!columns[table]) continue;
      const add = new RegExp(`ADD (?:COLUMN )?(?:IF NOT EXISTS )?${NOT_A_COLUMN}(\\w+)`, 'gi');
      const drop = new RegExp(`DROP (?:COLUMN )?(?:IF EXISTS )?${NOT_A_COLUMN}(\\w+)`, 'gi');
      for (const [, column] of body.matchAll(add)) columns[table].add(column);
      for (const [, column] of body.matchAll(drop)) columns[table].delete(column);
      for (const [, from, to] of body.matchAll(/RENAME COLUMN (\w+) TO (\w+)/gi)) {
        columns[table].delete(from);
        columns[table].add(to);
      }
    }
  }
  return columns;
}
export const SCHEMA = schemaColumns();

/** A profiles row with the app's defaults. */
export function profileRow(userId, name, extra = {}) {
  return {
    user_id: userId, name, total_xp: 0, streak_days: 0, last_streak_date: null,
    last_weekly_bonus_date: null, morning_state: 'normal', mode: 'normal', is_public: false,
    display_name: null, title_template: 'rpg', custom_title: null, new_day_hour: 0,
    is_pro: false, pro_expires_at: null, avatar_url: null, created_at: '2026-01-01T00:00:00Z',
    ...extra,
  };
}

/** A tasks row: an instant maintenance task. */
export function taskRow(userId, id, name, extra = {}) {
  return {
    id, user_id: userId, name, category: 'instant', impact_type: 'task', task_nature: 'maintenance',
    value: 'B', difficulty: 0.4, resistance: 1, emoji: '💧', daily_xp_cap: 100, cooldown_minutes: 0,
    min_effective_minutes: 0, is_default: false, reason: null, created_at: '2026-01-01T00:00:00Z',
    ...extra,
  };
}

export function energyRow(userId, lastResetDate, extra = {}) {
  return { user_id: userId, current_energy: 90, max_energy: 100, last_reset_date: lastResetDate, ...extra };
}

/** A session as supabase-js stores it under SESSION_KEY (or the server returns it). */
export function sessionFor(user, accessToken = `access-${user.id}`) {
  return {
    access_token: accessToken, refresh_token: `refresh-${user.id}`, token_type: 'bearer',
    expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: {
      id: user.id, aud: 'authenticated', role: 'authenticated', email: user.email,
      app_metadata: { provider: 'email' }, user_metadata: {}, created_at: '2026-01-01T00:00:00Z',
    },
  };
}

/**
 * Routes the Supabase host to the fake.
 *
 * @param {import('@playwright/test').Page} page
 * @param {object} [options]
 * @param {object} [options.rows] initial rows per table
 * @param {{id: string, email: string, password: string}[]} [options.accounts] who can sign in
 * @param {Record<string, string>} [options.tokens] access tokens already valid (token → user id)
 * @param {Record<string, string[]>} [options.missingColumns] columns this server does not have yet
 *   (a migration not applied in production), e.g. { tasks: ['s_since'] }
 * @param {string[]} [options.missingRpcs] RPCs this server does not have yet, e.g. ['apply_xp_events']
 * @param {object} [options.db] another fake's `db`: this page (a second device, in
 *   its own browser context) reads and writes the same tables; `rows` is not used
 */
export async function fakeSupabase(page, {
  rows = {}, accounts = [], tokens = {}, missingColumns = {}, missingRpcs = [], db: sharedDb = null,
} = {}) {
  const schema = Object.fromEntries(Object.entries(SCHEMA).map(([table, columns]) => [
    table, new Set([...columns].filter(column => !(missingColumns[table] ?? []).includes(column))),
  ]));
  const db = sharedDb ?? Object.fromEntries([...TABLES, 'xp_events'].map(table => [table, (rows[table] ?? []).map(row => ({ ...row }))]));
  const log = [];          // requests the server received
  const attempts = [];     // requests sent while offline (they fail)
  const violations = [];   // writes RLS refused
  // holdRpc: a promise RPCs wait for (the Pro check that follows each pull);
  // not apply_xp_events, which a pull sends before it reads (BUG-207C).
  // holdSessionReads: a promise a read of `sessions` waits for once it has
  // read the rows (a pull's query has run, its answer has not arrived).
  // holdSessionInserts: a promise an insert into `sessions` waits for before
  // it lands (an upload on its way: BUG-253).
  const net = {
    offline: false, fail: false, failSessionWrites: false, sessionWriteDelayMs: 0,
    holdRpc: null, holdSessionReads: null, holdSessionInserts: null,
  };
  const validTokens = new Map(Object.entries(tokens));
  const revokedRefresh = new Set();
  // The token sessionFor() gives by default, for a session a test stores itself.
  for (const account of accounts) validTokens.set(`access-${account.id}`, account.id);
  // What GoTrue returns signs in anew: like GoTrue's JWTs, each access token is
  // new, so two sign-ins (or refreshes) of one account never share one. The app
  // tells the session stored before a launch from a newer one by its token
  // (BUG-155): a repeated token would make a new sign-in look like that one.
  let issued = 0;
  const issue = account => {
    const session = sessionFor(account, `access-${account.id}-${++issued}`);
    validTokens.set(session.access_token, account.id);
    return session;
  };

  const json = (route, status, body) => route.fulfill({
    status, contentType: 'application/json', body: body === undefined ? '' : JSON.stringify(body),
  });
  const error = (route, status, code, message) => json(route, status, { code, message: `e2e: ${message}` });
  /** The signed-in user's id; null for the anon key (or none); undefined for an unknown token. */
  const userOf = request => {
    const token = /^Bearer (.+)$/.exec(request.headers().authorization ?? '')?.[1];
    if (!token || token === ANON_KEY) return null;
    return validTokens.get(token);
  };

  const matches = (row, params) => {
    for (const [key, raw] of params) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(key)) continue;
      const [op, ...rest] = raw.split('.');
      const value = rest.join('.');
      if (op === 'eq' && String(row[key]) !== value) return false;
      if (op === 'in' && !value.replace(/^\(|\)$/g, '').split(',').map(v => v.replace(/"/g, '')).includes(String(row[key]))) return false;
      if (op === 'is' && value === 'null' && row[key] !== null && row[key] !== undefined) return false;
    }
    return true;
  };

  async function auth(route, request, url) {
    const path = url.pathname.replace(/^\/auth\/v1/, '');
    if (path === '/token' && url.searchParams.get('grant_type') === 'password') {
      const { email, password } = request.postDataJSON();
      const account = accounts.find(a => a.email === email);
      if (!account || account.password !== password) {
        return json(route, 400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      }
      revokedRefresh.delete(`refresh-${account.id}`);
      return json(route, 200, issue(account));
    }
    if (path === '/token' && url.searchParams.get('grant_type') === 'refresh_token') {
      const { refresh_token: refresh } = request.postDataJSON();
      const account = accounts.find(a => `refresh-${a.id}` === refresh);
      if (!account || revokedRefresh.has(refresh)) {
        return json(route, 400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' });
      }
      return json(route, 200, issue(account));
    }
    if (path === '/logout') {
      // GoTrue revokes the session's refresh token; the access token (a JWT)
      // stays valid until it expires.
      const uid = userOf(request);
      if (uid) revokedRefresh.add(`refresh-${uid}`);
      return json(route, 204);
    }
    if (path === '/user') {
      const uid = userOf(request);
      const account = accounts.find(a => a.id === uid);
      if (!account) return json(route, 401, { code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' });
      return json(route, 200, sessionFor(account).user);
    }
    return json(route, 404, { code: 404, msg: 'e2e: auth path not faked' });
  }

  /** apply_xp_events(expected_owner, events), as 021 writes it. */
  function applyXpEvents(route, uid, { expected_owner: owner, events } = {}) {
    if (owner !== uid) return error(route, 403, '42501', 'events are for another account');
    if (!Array.isArray(events)) return error(route, 400, '22023', 'events must be a JSON array');
    if (events.length > XP_EVENTS_PER_CALL) return error(route, 400, '22023', 'at most 200 events per call');
    const profile = db.profiles.find(row => row.user_id === uid);
    if (!profile) return error(route, 404, 'P0002', 'profile not found');
    const result = { applied: 0, duplicates: 0, rejected: 0 };
    let sum = 0;
    for (const event of events) {
      const ok = event && typeof event === 'object' && typeof event.key === 'string'
        && XP_EVENT_KEY.test(event.key) && Number.isInteger(event.delta) && Math.abs(event.delta) <= XP_DELTA_MAX;
      if (!ok) {
        result.rejected += 1;
      } else if (db.xp_events.some(row => row.user_id === uid && row.event_key === event.key)) {
        result.duplicates += 1;
      } else {
        db.xp_events.push({ user_id: uid, event_key: event.key, delta: event.delta });
        result.applied += 1;
        sum += event.delta;
      }
    }
    if (sum) profile.total_xp = Math.max(0, (profile.total_xp ?? 0) + sum);
    return json(route, 200, [{ total_xp: profile.total_xp ?? 0, ...result }]);
  }

  await page.route(`${SUPABASE_URL}/**`, async route => {
    const request = route.request();
    const url = new URL(request.url());
    const line = `${request.method()} ${url.pathname}${url.search}`;
    if (net.offline) {
      attempts.push(line);
      return route.abort('internetdisconnected');
    }
    log.push(line);
    if (url.pathname.startsWith('/auth/v1/')) return auth(route, request, url);
    // PostgREST retries only 503 and 520.
    if (net.fail && url.pathname.startsWith('/rest/')) return error(route, 500, 'XX000', 'server down');
    if (url.pathname === '/rest/v1/sessions' && request.method() !== 'GET') {
      if (net.failSessionWrites) return error(route, 500, 'XX000', 'sessions down');
      // A slow upload: it lands after the rest of a reconnect sync.
      if (net.sessionWriteDelayMs) await new Promise(resolve => setTimeout(resolve, net.sessionWriteDelayMs));
      if (net.holdSessionInserts && request.method() === 'POST') await net.holdSessionInserts;
    }
    const uid = userOf(request);
    if (uid === undefined) return error(route, 401, 'PGRST301', 'JWT could not be decoded');
    if (url.pathname.startsWith('/rest/v1/rpc/')) {
      const fn = url.pathname.slice('/rest/v1/rpc/'.length);
      if (missingRpcs.includes(fn)) {
        return error(route, 404, 'PGRST202', `Could not find the function public.${fn} in the schema cache`);
      }
      if (net.holdRpc && fn !== 'apply_xp_events') await net.holdRpc;
      if (!uid) return error(route, 401, '42501', 'permission denied for function');
      if (fn === 'apply_xp_events') return applyXpEvents(route, uid, request.postDataJSON());
      return json(route, 200, []);
    }

    const rest = /^\/rest\/v1\/([a-z_]+)$/.exec(url.pathname);
    if (!rest || !TABLES.includes(rest[1])) return error(route, 404, 'PGRST205', 'not faked');
    const name = rest[1];
    const table = db[name];
    const visible = row => uid !== null && row.user_id === uid;     // RLS: own rows only
    const params = [...url.searchParams.entries()];
    const single = (request.headers().accept || '').includes('vnd.pgrst.object');
    const prefer = request.headers().prefer || '';
    const reply = (rowsOut, status = 200) => {
      if (single) {
        if (rowsOut.length !== 1) return error(route, 406, 'PGRST116', 'not one row');
        return route.fulfill({ status, contentType: 'application/vnd.pgrst.object+json', body: JSON.stringify(rowsOut[0]) });
      }
      const body = prefer.includes('return=representation') || request.method() === 'GET' ? JSON.stringify(rowsOut) : '';
      return route.fulfill({ status: body ? status : 204, contentType: 'application/json', body });
    };
    const unknownColumn = rowsIn => rowsIn.flatMap(row => Object.keys(row)).find(column => !schema[name].has(column));
    const refuse = rowsIn => {
      violations.push({ line, uid, rows: rowsIn });
      return error(route, uid ? 403 : 401, '42501', `new row violates row-level security policy for table "${name}"`);
    };

    switch (request.method()) {
      case 'GET':
      case 'HEAD': {
        const rowsOut = table.filter(row => visible(row) && matches(row, params)).map(row => ({ ...row }));
        if (name === 'sessions' && net.holdSessionReads) await net.holdSessionReads;
        return reply(rowsOut);
      }
      case 'POST': {
        const body = request.postDataJSON();
        const rowsIn = Array.isArray(body) ? body : [body];
        const missing = unknownColumn(rowsIn);
        if (missing) return error(route, 400, 'PGRST204', `Could not find the '${missing}' column of '${name}' in the schema cache`);
        if (rowsIn.some(row => !visible(row))) return refuse(rowsIn);
        const conflict = url.searchParams.get('on_conflict') ?? PRIMARY_KEY[name];
        if (!schema[name].has(conflict)) return error(route, 400, '42703', `no '${conflict}' column in '${name}'`);
        const upsert = prefer.includes('resolution=merge-duplicates');
        // All or nothing, as one statement: check every row before writing any.
        const plan = rowsIn.map(row => ({ row, index: table.findIndex(existing => existing[conflict] === row[conflict]) }));
        if (!upsert && plan.some(({ index }) => index >= 0)) return error(route, 409, '23505', 'duplicate key');
        if (plan.some(({ index }) => index >= 0 && !visible(table[index]))) return refuse(rowsIn);   // another user's row
        const written = plan.map(({ row, index }) => {
          if (index >= 0) {
            table[index] = { ...table[index], ...row };
            return table[index];
          }
          table.push({ ...row });
          return table[table.length - 1];
        });
        return reply(written, 201);
      }
      case 'PATCH': {
        const patch = request.postDataJSON();
        const missing = unknownColumn([patch]);
        if (missing) return error(route, 400, 'PGRST204', `Could not find the '${missing}' column of '${name}' in the schema cache`);
        if ('user_id' in patch && patch.user_id !== uid) return refuse([patch]);
        const rowsOut = table.filter(row => visible(row) && matches(row, params));
        rowsOut.forEach(row => Object.assign(row, patch));
        return reply(rowsOut);
      }
      case 'DELETE': {
        const rowsOut = table.filter(row => visible(row) && matches(row, params));
        rowsOut.forEach(row => table.splice(table.indexOf(row), 1));
        return reply(rowsOut);
      }
      default:
        return route.fulfill({ status: 405, body: '' });
    }
  });
  return { db, log, attempts, violations, net };
}
