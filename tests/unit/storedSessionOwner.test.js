// @vitest-environment jsdom
// BUG-155: storedSessionIdentity() reads the session supabase-js keeps here,
// before the client has started: its owner and its access token. Only the
// format supabase-js 2 writes counts.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const KEY = 'sb-test-auth-token';
vi.mock('../../pwa/js/supabase.js', () => ({ supabase: { auth: { storageKey: 'sb-test-auth-token' } } }));

const { storedSessionIdentity } = await import('../../pwa/js/storedSessionOwner.js');

const NONE = { ownerId: null, accessToken: null };

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('storedSessionIdentity', () => {
  it('nothing stored: nulls', () => {
    expect(storedSessionIdentity()).toEqual(NONE);
  });

  it('the session supabase-js 2 stores: its user\'s id and its access token', () => {
    localStorage.setItem(KEY, JSON.stringify({
      access_token: 'token-a', refresh_token: 'r', expires_at: 1, user: { id: 'owner-a' },
    }));
    expect(storedSessionIdentity()).toEqual({ ownerId: 'owner-a', accessToken: 'token-a' });
  });

  it('a user without a usable token: the owner, no token', () => {
    localStorage.setItem(KEY, JSON.stringify({ access_token: '', user: { id: 'owner-a' } }));
    expect(storedSessionIdentity()).toEqual({ ownerId: 'owner-a', accessToken: null });
  });

  it('reads the client\'s own key, not another project\'s', () => {
    localStorage.setItem('sb-other-auth-token', JSON.stringify({ access_token: 't', user: { id: 'owner-b' } }));
    expect(storedSessionIdentity()).toEqual(NONE);
  });

  it('the 1.x format (the client removes it, never announces it): nulls', () => {
    localStorage.setItem(KEY, JSON.stringify({
      currentSession: { access_token: 't', user: { id: 'owner-a' } }, expiresAt: 1,
    }));
    expect(storedSessionIdentity()).toEqual(NONE);
  });

  it.each([
    ['not JSON', '{'],
    ['JSON null', 'null'],
    ['no user', JSON.stringify({ access_token: 'a' })],
    ['an empty id', JSON.stringify({ access_token: 'a', user: { id: '' } })],
    ['an id that is not a string', JSON.stringify({ access_token: 'a', user: { id: 42 } })],
  ])('%s: nulls', (_, raw) => {
    localStorage.setItem(KEY, raw);
    expect(storedSessionIdentity()).toEqual(NONE);
  });

  it('storage that cannot be read: nulls, not a throw', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    expect(storedSessionIdentity()).toEqual(NONE);
  });
});
