/**
 * @vitest-environment jsdom
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearAchievementPhotoSelection,
  clearAllProofs,
  getAchievementPhotoSelection,
  getProof,
  proofStats,
  resolveAchievementPhoto,
  saveProof,
  setAchievementPhotoSelection,
} from '../../pwa/js/platform/proofStore.js';

const PROOF = 'data:image/jpeg;base64,QUJD';

describe('local achievement photo selection', () => {
  beforeEach(() => localStorage.clear());

  it('keeps the selected Session scoped to one local owner', () => {
    expect(setAchievementPhotoSelection('owner-a', 'session-1')).toBe(true);
    expect(getAchievementPhotoSelection('owner-a')).toBe('session-1');
    expect(getAchievementPhotoSelection('owner-b')).toBeNull();
    expect(clearAchievementPhotoSelection('owner-a')).toBe(true);
    expect(getAchievementPhotoSelection('owner-a')).toBeNull();
  });

  it('resolves only a supported proof belonging to a current Session', () => {
    saveProof('session-1', PROOF);
    setAchievementPhotoSelection('owner-a', 'session-1');

    expect(resolveAchievementPhoto('owner-a', [{
      id: 'session-1',
      taskName: '完成作品集',
      completedAt: '2026-07-31T10:00:00.000Z',
    }])).toEqual({
      status: 'selected',
      sessionId: 'session-1',
      src: PROOF,
      taskName: '完成作品集',
      completedAt: '2026-07-31T10:00:00.000Z',
    });
  });

  it('falls back without exposing a stale or unsupported local image', () => {
    saveProof('session-1', 'data:image/svg+xml;base64,PHN2Zz4=');
    setAchievementPhotoSelection('owner-a', 'session-1');

    expect(resolveAchievementPhoto('owner-a', [])).toMatchObject({
      status: 'unavailable',
      sessionId: 'session-1',
      src: null,
    });
    expect(resolveAchievementPhoto('owner-a', [{ id: 'session-1' }])).toMatchObject({
      status: 'unavailable',
      src: null,
    });
  });

  it('clears proofs and photo-wall selections without counting selection metadata', () => {
    saveProof('session-1', PROOF);
    setAchievementPhotoSelection('owner-a', 'session-1');
    expect(proofStats()).toMatchObject({ count: 1 });

    clearAllProofs();

    expect(getProof('session-1')).toBeNull();
    expect(getAchievementPhotoSelection('owner-a')).toBeNull();
    expect(proofStats()).toEqual({ count: 0, kb: 0 });
  });
});

// TEST-050: the paths the cases above do not reach.
describe('achievement photo selection: owners and Sessions that do not name one', () => {
  beforeEach(() => localStorage.clear());

  it.each([
    ['no owner', undefined],
    ['null', null],
    ['a number', 42],
    ['blank', '   '],
  ])('an owner that is %s has no selection, and nothing is written for it', (_label, ownerId) => {
    expect(getAchievementPhotoSelection(ownerId)).toBeNull();
    expect(setAchievementPhotoSelection(ownerId, 'session-1')).toBe(false);
    expect(clearAchievementPhotoSelection(ownerId)).toBe(false);
    expect(localStorage.length).toBe(0);
    expect(resolveAchievementPhoto(ownerId, [{ id: 'session-1' }])).toEqual({
      status: 'empty', sessionId: null, src: null, taskName: null, completedAt: null,
    });
  });

  it('an owner and a Session are trimmed; the owner is encoded in the key', () => {
    expect(setAchievementPhotoSelection(' a/b ', ' session-1 ')).toBe(true);
    expect(localStorage.getItem('orbit_achievement_photo_a%2Fb')).toBe('session-1');
    expect(getAchievementPhotoSelection('a/b')).toBe('session-1');
  });

  it.each([
    ['blank', '  '],
    ['a number', 7],
    ['missing', undefined],
  ])('a Session that is %s is not selected', (_label, sessionId) => {
    expect(setAchievementPhotoSelection('owner-a', sessionId)).toBe(false);
    expect(localStorage.length).toBe(0);
  });

  it('a stored selection is read trimmed, and a blank one is none', () => {
    localStorage.setItem('orbit_achievement_photo_owner-a', ' session-1 ');
    expect(getAchievementPhotoSelection('owner-a')).toBe('session-1');
    localStorage.setItem('orbit_achievement_photo_owner-a', '   ');
    expect(getAchievementPhotoSelection('owner-a')).toBeNull();
    expect(resolveAchievementPhoto('owner-a', [])).toMatchObject({ status: 'empty' });
  });
});

describe('resolving the selected photo against the Sessions', () => {
  beforeEach(() => {
    localStorage.clear();
    setAchievementPhotoSelection('owner-a', '42');
  });

  it('Sessions that are not a list, or entries without an id, find nothing', () => {
    for (const sessions of [null, undefined, {}, 'session', [null, {}, { id: '' }]]) {
      expect(resolveAchievementPhoto('owner-a', sessions)).toEqual({
        status: 'unavailable', sessionId: '42', src: null, taskName: null, completedAt: null,
      });
    }
  });

  it('a Session id given as a number matches the stored selection', () => {
    saveProof('42', PROOF);
    expect(resolveAchievementPhoto('owner-a', [{ id: 42, taskName: '跑步' }])).toMatchObject({
      status: 'selected', sessionId: '42', src: PROOF, taskName: '跑步', completedAt: null,
    });
  });

  it('a name or a time that is not text is left out, with or without the photo', () => {
    const session = { id: '42', taskName: 7, completedAt: 1_700_000_000_000 };
    expect(resolveAchievementPhoto('owner-a', [session])).toEqual({
      status: 'unavailable', sessionId: '42', src: null, taskName: null, completedAt: null,
    });
    saveProof('42', PROOF);
    expect(resolveAchievementPhoto('owner-a', [session])).toEqual({
      status: 'selected', sessionId: '42', src: PROOF, taskName: null, completedAt: null,
    });
  });

  it('without its photo, the Session still gives its name and time', () => {
    expect(resolveAchievementPhoto('owner-a', [{
      id: '42', taskName: '讀書', completedAt: '2026-12-01T09:00:00.000Z',
    }])).toEqual({
      status: 'unavailable',
      sessionId: '42',
      src: null,
      taskName: '讀書',
      completedAt: '2026-12-01T09:00:00.000Z',
    });
  });

  it.each([
    ['PNG', 'data:image/png;base64,QUJD', 'selected'],
    ['WebP', 'data:image/webp;base64,QUJD', 'selected'],
    ['upper-case type', 'DATA:IMAGE/JPEG;BASE64,QUJD', 'selected'],
    ['a GIF', 'data:image/gif;base64,QUJD', 'unavailable'],
    ['not base64', 'data:image/jpeg,<svg>', 'unavailable'],
    ['a web address', 'https://example.com/a.jpg', 'unavailable'],
    // Anchored at both ends, with base64 characters only (#368 review P3-2).
    ['followed by markup', 'data:image/png;base64,QUJD<svg>', 'unavailable'],
    ['inside a web address', 'https://x/#data:image/png;base64,QUJD', 'unavailable'],
    ['base64 with a space', 'data:image/png;base64,QU JD', 'unavailable'],
  ])('a stored photo that is %s: %s', (_label, src, status) => {
    saveProof('42', src);
    expect(resolveAchievementPhoto('owner-a', [{ id: '42' }]).status).toBe(status);
  });
});

describe('stored proof photos: count, size and clearing', () => {
  beforeEach(() => localStorage.clear());

  it('counts only proof photos, rounding the size to the nearest KB', () => {
    saveProof('a', 'x'.repeat(1536));
    saveProof('b', '');
    localStorage.setItem('orbit_proofsync_queue', 'y'.repeat(4096));
    localStorage.setItem('orbit_achievement_photo_owner-a', 'a');
    localStorage.setItem('other', 'z'.repeat(4096));
    // 1536 characters: 1.5 KB, rounded up; the empty one counts with no size.
    expect(proofStats()).toEqual({ count: 2, kb: 2 });
    saveProof('a', 'x'.repeat(1535));
    expect(proofStats()).toEqual({ count: 2, kb: 1 });
  });

  it('clearing keeps everything that is not a proof photo or a selection', () => {
    saveProof('a', PROOF);
    saveProof('b', PROOF);
    setAchievementPhotoSelection('owner-a', 'a');
    setAchievementPhotoSelection('owner-b', 'b');
    localStorage.setItem('orbit_proofsync_queue', '[]');
    localStorage.setItem('other', '1');

    clearAllProofs();

    expect(Object.keys(localStorage).sort()).toEqual(['orbit_proofsync_queue', 'other']);
  });
});
