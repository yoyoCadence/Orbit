// BUG-155: whose session supabase-js keeps on this device, read as the app
// starts (before the client has said anything about it).
//
// A module of its own (INFRA-105): app.js needs it at boot, and a SHELL module
// must not import a new export of another SHELL module (sessionPresence.js).

import { supabase } from './supabase.js';

/**
 * The stored session's user id, as supabase-js 2 writes it (the session, its
 * user included, under the client's storage key; no separate user storage is
 * configured). Anything else, the 1.x format among it, is not a session the
 * client will announce: it removes such a value as it starts.
 * @returns {string|null} that id, or null (none, or unreadable)
 */
export function storedSessionOwnerId() {
  try {
    const raw = localStorage.getItem(supabase.auth.storageKey);
    if (!raw) return null;
    const id = JSON.parse(raw)?.user?.id;
    return typeof id === 'string' && id ? id : null;
  } catch {
    return null;
  }
}
