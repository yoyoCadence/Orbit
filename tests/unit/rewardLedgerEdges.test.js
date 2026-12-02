/**
 * rewardLedgerEdges.test.js — Personal Space V2 reward ledger edge cases (TEST-032)
 *
 * personalSpaceV2Rewards.test.js covers the rules end to end through the
 * reconciler. Here, rewardLedger.js on its own: required fields, which copy
 * of a duplicated entry or tombstone wins, entries and tombstones without
 * ids, the fallbacks when a Session has no completion time or only its
 * original (database) fields, and what the summary ignores.
 */

import { describe, it, expect } from 'vitest';
import { RULESET_ID, REWARD_EPOCH } from '../../pwa/js/personalSpace/v2/config.js';
import { REWARD_TYPES, HIDDEN_STAT_KEYS } from '../../pwa/js/personalSpace/v2/rewardRules.js';
import {
  createRewardEntry, createSessionRewardEntry, createSessionRewardFingerprint,
  dedupeRewardEntries, createRewardTombstone, createSourceTombstone,
  dedupeRewardTombstones, listActiveRewards, summarizeRewardLedger,
} from '../../pwa/js/personalSpace/v2/rewardLedger.js';

const entry = (overrides = {}) => ({
  ...createRewardEntry({
    sourceId: 's1', rewardType: REWARD_TYPES.GOLD, rewardKey: 'daily', amount: 5,
    createdAt: '2026-07-18T01:00:00.000Z',
  }),
  ...overrides,
});

describe('createRewardEntry', () => {
  it('needs a source, a type and a key', () => {
    for (const missing of ['sourceId', 'rewardType', 'rewardKey']) {
      const spec = { sourceId: 's1', rewardType: 'gold', rewardKey: 'daily', [missing]: '' };
      expect(() => createRewardEntry(spec)).toThrow(TypeError);
    }
  });

  it('a non-number amount is 0; no creation time is the reward epoch; the ruleset goes into the metadata', () => {
    const made = createRewardEntry({ sourceId: 's1', rewardType: 'gold', rewardKey: 'daily', amount: 'x' });
    expect(made).toMatchObject({
      id: `reward:${RULESET_ID}:s1:gold:daily`,
      sourceType: 'session',
      sourceFingerprint: null,
      amount: 0,
      createdAt: REWARD_EPOCH,
      reversedAt: null,
      metadata: { rulesetId: RULESET_ID },
    });
  });
});

describe('createSessionRewardEntry', () => {
  const spec = { rewardType: REWARD_TYPES.GOLD, rewardKey: 'daily', amount: 5 };

  it('its time: the Session\'s, then the original\'s, then its date\'s midnight, then the epoch', () => {
    expect(createSessionRewardEntry({
      id: 'o', date: '2026-07-18', occurredAt: '2026-07-18T02:00:00.000Z', completedAt: '2026-07-18T03:00:00.000Z',
    }, spec).createdAt).toBe('2026-07-18T02:00:00.000Z');                 // occurredAt first
    expect(createSessionRewardEntry({ id: 'a', date: '2026-07-18', completedAt: '2026-07-18T03:00:00.000Z' }, spec).createdAt)
      .toBe('2026-07-18T03:00:00.000Z');
    expect(createSessionRewardEntry({ id: 'b', original: { date: '2026-07-18', completedAt: '2026-07-18T04:00:00.000Z' } }, spec))
      .toMatchObject({ createdAt: '2026-07-18T04:00:00.000Z', metadata: { sessionDate: '2026-07-18' } });
    expect(createSessionRewardEntry({ id: 'c', date: '2026-07-19' }, spec).createdAt).toBe('2026-07-19T00:00:00.000Z');
    expect(createSessionRewardEntry({ id: 'd' }, spec).createdAt).toBe(REWARD_EPOCH);
    expect(createSessionRewardEntry({ id: 'e' }, spec, { rewardEpoch: '2026-08-01T00:00:00.000Z' }).createdAt)
      .toBe('2026-08-01T00:00:00.000Z');
  });

  it('a hidden stat is keyed by its tier (ordinary by default) and keeps the stat key', () => {
    const stat = { rewardType: REWARD_TYPES.HIDDEN_STAT, rewardKey: 'depth', amount: 1 };
    const ordinary = createSessionRewardEntry({ id: 'a', date: '2026-07-18' }, stat);
    const main = createSessionRewardEntry({ id: 'a', date: '2026-07-18' }, { ...stat, metadata: { tier: 'main-quest' } });
    expect(ordinary).toMatchObject({ rewardKey: 'depth.ordinary', metadata: { statKey: 'depth' } });
    expect(main).toMatchObject({ rewardKey: 'depth.main-quest', metadata: { statKey: 'depth', tier: 'main-quest' } });
    expect(ordinary.id).not.toBe(main.id);
  });

  it('another ruleset gives another id', () => {
    const a = createSessionRewardEntry({ id: 'a' }, spec);
    const b = createSessionRewardEntry({ id: 'a' }, spec, { rulesetId: 'ps-v2-next' });
    expect(b.id).toBe('reward:ps-v2-next:a:gold:daily');
    expect(b.id).not.toBe(a.id);
  });
});

describe('createSessionRewardFingerprint', () => {
  it('reads the original\'s fields, camelCase or as stored (snake_case), when the Session has none', () => {
    const view = {
      id: 's1', date: '2026-07-18', occurredAt: '2026-07-18T03:00:00.000Z', result: 'complete',
      durationMinutes: 25, impactType: 'task', taskNature: 'growth', value: 'A', resistance: 1,
    };
    const stored = {
      original: {
        id: 's1', date: '2026-07-18', completed_at: '2026-07-18T03:00:00.000Z', result: 'complete',
        duration_minutes: 25, impact_type: 'task', task_nature: 'growth', value: 'A', resistance: 1,
      },
    };
    const camel = {
      original: {
        id: 's1', date: '2026-07-18', completedAt: '2026-07-18T03:00:00.000Z', result: 'complete',
        durationMinutes: 25, impactType: 'task', taskNature: 'growth', value: 'A', resistance: 1,
      },
    };
    expect(createSessionRewardFingerprint(stored)).toBe(createSessionRewardFingerprint(view));
    expect(createSessionRewardFingerprint(camel)).toBe(createSessionRewardFingerprint(view));
    expect(createSessionRewardFingerprint({ ...view, durationMinutes: 26 })).not.toBe(createSessionRewardFingerprint(view));
    expect(createSessionRewardFingerprint()).toMatch(/^session-fnv1a:[0-9a-z]+$/);
  });
});

describe('duplicates', () => {
  it('skips entries without an id, and anything that is not a list', () => {
    expect(dedupeRewardEntries([null, {}, { id: '' }, entry()])).toHaveLength(1);
    expect(dedupeRewardEntries({ id: 'x' })).toEqual([]);
    expect(dedupeRewardEntries(5)).toEqual([]);
  });

  it('of two copies of an entry, the reversed one wins, whichever comes first', () => {
    const live = entry();
    const reversed = entry({ reversedAt: '2026-07-19T00:00:00.000Z' });
    expect(dedupeRewardEntries([live, reversed])[0].reversedAt).toBe('2026-07-19T00:00:00.000Z');
    expect(dedupeRewardEntries([reversed, live])[0].reversedAt).toBe('2026-07-19T00:00:00.000Z');
    expect(listActiveRewards([live, reversed])).toEqual([]);
  });

  it('otherwise the earlier one wins, whichever comes first', () => {
    const early = entry({ amount: 1, createdAt: '2026-07-18T01:00:00.000Z' });
    const late = entry({ amount: 2, createdAt: '2026-07-18T02:00:00.000Z' });
    expect(dedupeRewardEntries([late, early])[0].amount).toBe(1);
    expect(dedupeRewardEntries([early, late])[0].amount).toBe(1);
  });

  it('of two copies of a tombstone, the earlier one wins; tombstones without an id or a source are skipped', () => {
    const tomb = createRewardTombstone(entry(), { reversedAt: '2026-07-20T00:00:00.000Z' });
    const earlier = { ...tomb, reversedAt: '2026-07-19T00:00:00.000Z' };
    expect(dedupeRewardTombstones([tomb, earlier])).toEqual([earlier]);
    expect(dedupeRewardTombstones([earlier, tomb])).toEqual([earlier]);
    expect(dedupeRewardTombstones([{ id: 'x' }, { sourceId: 's1' }, null])).toEqual([]);
    expect(dedupeRewardTombstones({ id: 'x', sourceId: 's1' })).toEqual([]);
  });
});

describe('tombstones', () => {
  it('a reward\'s tombstone: its own reversal time, then its creation, then the epoch; source_deleted by default', () => {
    const made = entry();
    expect(createRewardTombstone(made)).toMatchObject({
      id: made.id, rewardId: made.id, sourceId: 's1', rulesetId: RULESET_ID,
      reversedAt: made.createdAt, reason: 'source_deleted',
    });
    expect(createRewardTombstone({ ...made, reversedAt: '2026-07-21T00:00:00.000Z' }).reversedAt)
      .toBe('2026-07-21T00:00:00.000Z');
    expect(createRewardTombstone({ ...made, createdAt: null }).reversedAt).toBe(REWARD_EPOCH);
    expect(createRewardTombstone(made, { reason: 'ruleset_changed', rulesetId: 'r2' }))
      .toMatchObject({ reason: 'ruleset_changed', rulesetId: 'r2' });
    // Without an option: the entry's own ruleset.
    expect(createRewardTombstone({ ...made, metadata: { rulesetId: 'r-old' } }).rulesetId).toBe('r-old');
  });

  it('a source tombstone blocks every reward of that source, and escapes the ids it builds on', () => {
    const tomb = createSourceTombstone('a/b c');
    expect(tomb).toMatchObject({
      id: `reward-tombstone:${RULESET_ID}:session:a%2Fb%20c`,
      rewardId: null, sourceId: 'a/b c', reversedAt: REWARD_EPOCH, reason: 'source_deleted',
    });
    const fromSource = entry({ id: 'other', sourceId: 'a/b c' });
    expect(listActiveRewards([entry(), fromSource], [tomb])).toEqual([entry()]);
  });
});

describe('summarizeRewardLedger', () => {
  it('ignores unknown hidden stats, unlocks without a positive amount and unknown types; reads the stat from the key', () => {
    const summary = summarizeRewardLedger([
      entry({ id: 'g', amount: 5 }),
      entry({ id: 'h1', rewardType: REWARD_TYPES.HIDDEN_STAT, rewardKey: 'depth', metadata: {}, amount: 2 }),
      entry({ id: 'h2', rewardType: REWARD_TYPES.HIDDEN_STAT, rewardKey: 'luck', metadata: {}, amount: 9 }),
      entry({ id: 'w0', rewardType: REWARD_TYPES.WORLD_UNLOCK, rewardKey: 'lamp', amount: 0 }),
      entry({ id: 'w1', rewardType: REWARD_TYPES.WORLD_UNLOCK, rewardKey: 'plant', amount: 1 }),
      entry({ id: 'u', rewardType: 'mystery', amount: 99 }),
      entry({ id: 'n', amount: 'x' }),
      entry({ id: 'r', amount: 50, reversedAt: '2026-07-19T00:00:00.000Z' }),   // reversed: left out
    ]);
    expect(summary.gold).toBe(5);
    expect(summary.hiddenStats).toEqual({ ...Object.fromEntries(HIDDEN_STAT_KEYS.map(k => [k, 0])), depth: 2 });
    expect(summary.hiddenStats).not.toHaveProperty('luck');
    expect(summary.worldUnlocks).toEqual(['plant']);
    expect(summary.rewardCount).toBe(7);
  });
});
