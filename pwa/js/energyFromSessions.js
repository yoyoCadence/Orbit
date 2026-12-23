// BUG-257: energy is worked out from what syncs row by row, the morning's base
// (`morningState`) and the sessions, not taken from the `energy` row, which
// every device upserts whole with its own number: the later upload dropped the
// other device's costs and gains. Devices holding the same sessions show the
// same energy, whoever uploaded last. See docs/bug-257-energy-from-sessions.md.

import { effectiveToday } from './utils.js';

/** The morning reset's energy for the state chosen in the morning modal. */
export const ENERGY_BY_MORNING_STATE = Object.freeze({ good: 100, normal: 90, tired: 75 });

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const isDate = value => typeof value === 'string' && DATE.test(value);

/** As `resetEnergyIfNewDay` has always set it: none is 'normal', an unknown one 90. */
export function morningBaseEnergy(morningState) {
  const state = morningState || 'normal';
  return Object.hasOwn(ENERGY_BY_MORNING_STATE, state) ? ENERGY_BY_MORNING_STATE[state] : 90;
}

// A day that exists (023's `morning_state_on` is a `date`): '2026-02-30'
// matches the pattern, and the server refuses the whole energy row for it.
const isCalendarDate = value => {
  if (!isDate(value)) return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === value;
};

/**
 * BUG-262C: the morning answer this energy carries for its own reset: the
 * state (`morningState`) and the day it answers (`morningStateOn`), when that
 * day is the energy's `lastResetDate` and both are values the server takes
 * (one of the three states, 023's CHECK; a day that exists). Otherwise null.
 *
 * The one rule for both sides: the base read here (`morningStateOf`) and what
 * the energy row carries up. Without it the row goes without them and the
 * server keeps its own (BUG-262 proposal §4.2): never NULL, which would clear
 * another device's answer; nor an earlier day's answer, pulled from a row an
 * older client reset today, over the answer another device gave for today
 * (#425 review). This device does not read that one either.
 *
 * @returns {{ morningState: string, morningStateOn: string }|null}
 */
export function morningAnswerOf(energy) {
  const morningState = energy?.morningState;
  const morningStateOn = energy?.morningStateOn;
  if (typeof morningState !== 'string' || !Object.hasOwn(ENERGY_BY_MORNING_STATE, morningState)) return null;
  if (!isCalendarDate(morningStateOn) || morningStateOn !== energy.lastResetDate) return null;
  return { morningState, morningStateOn };
}

/**
 * BUG-262C: today's base (the morning answer) for this energy. The energy
 * row's answer for its own reset (`morningAnswerOf`): both came in one write,
 * so they agree whichever device uploaded last. Otherwise the profile's
 * (`user.morningState`), as before: a row from before this version, one an
 * older client reset (it leaves the answer of an earlier day), or a server
 * without 023. See docs/bug-262-morning-answer-with-reset.md §4.3.
 */
export function morningStateOf(energy, user) {
  return morningAnswerOf(energy)?.morningState ?? user?.morningState;
}

// Completion order, the same on every device: a session read back from the
// server spells its time differently (`+00:00`, not `Z`), so by the instant,
// then by id.
function completedAtMs(session) {
  const ms = Date.parse(session?.completedAt ?? '');
  return Number.isFinite(ms) ? ms : -Infinity;
}

function inCompletionOrder(a, b) {
  const at = completedAtMs(a);
  const bt = completedAtMs(b);
  if (at !== bt) return at < bt ? -1 : 1;
  const aid = String(a?.id ?? '');
  const bid = String(b?.id ?? '');
  return aid < bid ? -1 : aid > bid ? 1 : 0;
}

/**
 * The energy after the sessions since the last morning reset: its base, then
 * each one's cost and gain in completion order, each step held between 0 and
 * `maxEnergy` (as `commitSession` applies them).
 *
 * Dated on or after `lastResetDate`, not only on it: before today's reset, a
 * session today goes on spending yesterday's energy, as it always has.
 *
 * @param {{ maxEnergy?: number, lastResetDate?: string }} energy
 * @param {object[]} sessions the stored list (another tab's are only there)
 * @param {string} [morningState]
 * @returns {number|null} null with no reset date yet (a new account before its
 *   first morning modal): the caller keeps its own arithmetic.
 */
export function deriveCurrentEnergy(energy, sessions, morningState) {
  const since = energy?.lastResetDate;
  if (!isDate(since)) return null;
  const max = Number.isFinite(energy.maxEnergy) ? Math.max(0, energy.maxEnergy) : 100;
  const held = value => Math.min(max, Math.max(0, value));
  let current = held(morningBaseEnergy(morningState));
  const counted = (Array.isArray(sessions) ? sessions : [])
    .filter(session => isDate(session?.date) && session.date >= since)
    .sort(inCompletionOrder);
  for (const session of counted) {
    if (session.energyCost > 0) current = held(current - session.energyCost);
    if (session.energyGain > 0) current = held(current + session.energyGain);
  }
  return current;
}

/**
 * After the central state is read again from storage (loading, every sync):
 * its energy as worked out from its sessions. Stored (and so uploaded, for the
 * clients that still read the row) only when it differs.
 *
 * Only once the energy holds today's reset (#407 review): a device not asked
 * today yet keeps the number it shows, as before, until the morning modal is
 * answered. Settling it would upload an earlier day's `last_reset_date` over
 * the row another device already reset today, which then asks again.
 *
 * @param {{ today?: string }} [options] today's date (YYYY-MM-DD); by default
 *   the user's effective today (`newDayHour`)
 * @returns {boolean} whether the energy changed
 */
export function settleEnergyFromSessions(centralState, storageApi, { today } = {}) {
  const user = centralState?.user;
  if (!user || !centralState.energy) return false;
  if (centralState.energy.lastResetDate !== (today ?? effectiveToday(user.newDayHour ?? 5))) return false;
  const derived = deriveCurrentEnergy(centralState.energy, centralState.sessions,
    morningStateOf(centralState.energy, user));   // BUG-262C
  if (derived === null || derived === centralState.energy.currentEnergy) return false;
  centralState.energy = { ...centralState.energy, currentEnergy: derived };
  storageApi.saveEnergy?.(centralState.energy, user.id ?? null);
  return true;
}
