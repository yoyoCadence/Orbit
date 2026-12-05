// BUG-155: the session supabase-js keeps on this device, read as the app
// starts (before the client has said anything about it).
//
// A module of its own (INFRA-105): app.js needs it at boot, and a SHELL module
// must not import a new export of another SHELL module (sessionPresence.js).

import { supabase } from './supabase.js';

/**
 * Whose session is stored, and its access token, as supabase-js 2 writes it
 * (the session, its user included, under the client's storage key; no
 * separate user storage is configured). The token tells that very session
 * from a newer one of the same account (a link, a refresh, another tab's
 * sign-in: each comes with a new token). Anything else, the 1.x format among
 * it, is not a session the client will announce: it removes such a value as
 * it starts.
 * @returns {{ ownerId: string|null, accessToken: string|null }} nulls when none, or unreadable
 */
export function storedSessionIdentity() {
  const none = { ownerId: null, accessToken: null };
  try {
    const raw = localStorage.getItem(supabase.auth.storageKey);
    if (!raw) return none;
    const stored = JSON.parse(raw);
    const id = stored?.user?.id;
    if (typeof id !== 'string' || !id) return none;
    const token = stored.access_token;
    return { ownerId: id, accessToken: typeof token === 'string' && token ? token : null };
  } catch {
    return none;
  }
}
