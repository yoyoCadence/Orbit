// BUG-155: whose session supabase-js keeps on this device, read as the app
// starts (before the client has said anything about it).
//
// A module of its own (INFRA-105): app.js needs it at boot, and a SHELL module
// must not import a new export of another SHELL module (sessionPresence.js).

import { supabase } from './supabase.js';

/** @returns {string|null} the stored session's user id, or null (none, or unreadable) */
export function storedSessionOwnerId() {
  try {
    const raw = localStorage.getItem(supabase.auth.storageKey);
    if (!raw) return null;
    const stored = JSON.parse(raw);
    return stored?.user?.id ?? stored?.currentSession?.user?.id ?? null;
  } catch {
    return null;
  }
}
