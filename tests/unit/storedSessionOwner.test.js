// @vitest-environment jsdom
// BUG-155: storedSessionOwnerId() reads whose session supabase-js keeps here,
// before the client has started. Only the format supabase-js 2 writes counts.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const KEY = 'sb-test-auth-token';
vi.mock('../../pwa/js/supabase.js', () => ({ supabase: { auth: { storageKey: 'sb-test-auth-token' } } }));

const { storedSessionOwnerId } = await import('../../pwa/js/storedSessionOwner.js');

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('storedSessionOwnerId', () => {
  it('nothing stored: null', () => {
    expect(storedSessionOwnerId()).toBeNull();
  });

  it('the session supabase-js 2 stores: its user\'s id', () => {
    localStorage.setItem(KEY, JSON.stringify({
      access_token: 'a', refresh_token: 'r', expires_at: 1, user: { id: 'owner-a' },
    }));
    expect(storedSessionOwnerId()).toBe('owner-a');
  });

  it('reads the client\'s own key, not another project\'s', () => {
    localStorage.setItem('sb-other-auth-token', JSON.stringify({ user: { id: 'owner-b' } }));
    expect(storedSessionOwnerId()).toBeNull();
  });

  it('the 1.x format (the client removes it, never announces it): null', () => {
    localStorage.setItem(KEY, JSON.stringify({ currentSession: { user: { id: 'owner-a' } }, expiresAt: 1 }));
    expect(storedSessionOwnerId()).toBeNull();
  });

  it.each([
    ['not JSON', '{'],
    ['JSON null', 'null'],
    ['no user', JSON.stringify({ access_token: 'a' })],
    ['an empty id', JSON.stringify({ user: { id: '' } })],
    ['an id that is not a string', JSON.stringify({ user: { id: 42 } })],
  ])('%s: null', (_, raw) => {
    localStorage.setItem(KEY, raw);
    expect(storedSessionOwnerId()).toBeNull();
  });

  it('storage that cannot be read: null, not a throw', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    expect(storedSessionOwnerId()).toBeNull();
  });
});
