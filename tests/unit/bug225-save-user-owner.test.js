// @vitest-environment jsdom
/**
 * BUG-225: a window still holding account A (or a guest) while another tab
 * switched the stored account to B must not put A's user over B's. Written,
 * the cache read as A's while it held B's sessions: A's next pull sent B's
 * unsent ones as A's, and they counted as A's waiting changes.
 * Real storage.js; the Supabase client is a spy signed in as B (auth is shared
 * between tabs), so a profile upsert that got through would be seen.
 */

import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const calls = vi.hoisted(() => []);
vi.mock('../../pwa/js/supabase.js', () => {
  const table = name => {
    const chain = {
      select: () => chain,
      insert: row => { calls.push({ table: name, op: 'insert', row }); return Promise.resolve({ error: null }); },
      upsert: row => { calls.push({ table: name, op: 'upsert', row }); return Promise.resolve({ error: null }); },
      update: row => { calls.push({ table: name, op: 'update', row }); return chain; },
      delete: () => chain,
      eq: () => chain,
      in: () => Promise.resolve({ error: null }),
      maybeSingle: () => Promise.resolve({ data: null, error: null }),
      single: () => Promise.resolve({ data: null, error: null }),
      then: resolve => resolve({ error: null }),
    };
    return chain;
  };
  return {
    supabase: {
      auth: { getSession: () => Promise.resolve({ data: { session: { user: { id: B } } } }) },
      from: table,
      rpc: (name, args) => { calls.push({ rpc: name, args }); return Promise.resolve({ data: null, error: null }); },
    },
  };
});

import { getPendingSyncSummary, storage } from '../../pwa/js/storage.js';

const read = key => JSON.parse(localStorage.getItem(`yoyo_${key}`));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const userA = () => ({ id: A, name: 'A', totalXP: 10, notificationsEnabled: true });
const userB = { id: B, name: 'B', totalXP: 20 };

beforeEach(() => {
  localStorage.clear();
  calls.length = 0;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  // Another tab signed in as B: B's user is stored, with a Session of B's the
  // server has not confirmed yet (marked in the cache).
  localStorage.setItem('yoyo_user', JSON.stringify(userB));
  localStorage.setItem('yoyo_sessions', JSON.stringify([
    { id: 'b-1', taskId: 't1', taskName: 'Deep Work', date: '2026-12-11', finalXP: 10, _syncPending: true },
  ]));
});

describe('a window still holding another account', () => {
  it('saveUser writes nothing, sends nothing, and the page is told', async () => {
    const told = vi.fn();
    window.addEventListener('orbit:stored-account-changed', told);
    expect(storage.saveUser(userA(), A)).toBe(false);
    await flush();
    window.removeEventListener('orbit:stored-account-changed', told);
    expect(read('user')).toEqual(userB);
    expect(localStorage.getItem(`yoyo_profileSyncPending:${encodeURIComponent(A)}`)).toBeNull();
    expect(calls).toEqual([]);
    expect(told).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('another window switched the stored account'));
  });

  it('B\'s unsent Session stays B\'s: not counted as A\'s waiting changes', async () => {
    storage.saveUser(userA(), A);
    await flush();
    expect(getPendingSyncSummary(A).sessions).toBe(0);
    expect(getPendingSyncSummary(B).sessions).toBe(1);
  });

  it('saveUserLocal and saveUserAndSync refuse too', async () => {
    expect(storage.saveUserLocal(userA(), A)).toBe(false);
    expect(await storage.saveUserAndSync(userA(), A)).toBe(false);
    expect(read('user')).toEqual(userB);
    expect(calls).toEqual([]);
  });

  it('a guest window does not write over a stored account, nor an account window over none', () => {
    expect(storage.saveUser({ name: 'guest' }, null)).toBe(false);
    expect(read('user')).toEqual(userB);
    localStorage.removeItem('yoyo_user');
    expect(storage.saveUserLocal(userA(), A)).toBe(false);
    expect(localStorage.getItem('yoyo_user')).toBeNull();
  });
});

describe('the stored account\'s own window', () => {
  it('saves as before', async () => {
    localStorage.setItem('yoyo_user', JSON.stringify(userA()));
    const changed = { ...userA(), notificationsEnabled: false };
    expect(storage.saveUser(changed, A)).toBe(true);
    expect(read('user')).toEqual(changed);
    expect(storage.saveUserLocal({ ...changed, name: 'A2' }, A)).toBe(true);
    expect(read('user').name).toBe('A2');
  });

  it('a guest with no stored account saves locally', () => {
    localStorage.removeItem('yoyo_user');
    expect(storage.saveUserLocal({ name: 'guest' }, null)).toBe(true);
    expect(read('user')).toEqual({ name: 'guest' });
  });

  it('a caller that names no owner keeps the old behaviour', () => {
    expect(storage.saveUserLocal(userA())).toBe(true);
    expect(read('user').id).toBe(A);
  });
});

describe('callers', () => {
  // Every page save of the user names the owner it holds; only setup (app.js),
  // which makes the stored user, does not (#264: a guest's setup may replace
  // another account's cache).
  it('name the owner on every saveUser / saveUserLocal / saveUserAndSync call but setup', () => {
    const files = ['dayCycle.js', 'focusTimer.js', 'sessionFlow.js', 'proRollover.js',
      'pages/settings.js', 'pages/profile.js', 'storage.js', 'app.js'];
    const bare = [];
    for (const file of files) {
      const source = readFileSync(`pwa/js/${file}`, 'utf8');
      for (const match of source.matchAll(/storage\.saveUser(?:Local|AndSync)?\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)) {
        if (!match[1].includes(',')) bare.push(`${file}: ${match[0]}`);
      }
    }
    expect(bare).toEqual([expect.stringMatching(/^app\.js: /)]);
  });
});
