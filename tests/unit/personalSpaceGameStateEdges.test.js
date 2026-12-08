/**
 * personalSpaceGameStateEdges.test.js — TEST-045: what `gameState.js` makes of
 * a saved Personal Space state that is not what it wrote (an older version, a
 * hand edit, a damaged store). `personalSpaceState.test.js` covers the
 * well-formed state.
 *
 * @vitest-environment jsdom
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  createDefaultPersonalSpaceState,
  loadPersonalSpaceState,
  recordMemorySceneVisit,
  savePersonalSpaceState,
} from '../../pwa/js/personalSpace/gameState.js';

const KEY = 'orbit_platform_bridge_v1:personal-space-state';

const saved = () => JSON.parse(localStorage.getItem(KEY));

beforeEach(() => {
  localStorage.clear();
});

describe('owned items', () => {
  it('keeps ids, trimmed, and drops entries without a usable id', () => {
    const { ownedItems } = savePersonalSpaceState({
      ownedItems: [
        'lamp',
        { id: '  desk  ', note: 'kept' },
        { id: '   ' },
        { id: 7 },
        { name: 'no id' },
        null,
        42,
      ],
    });
    expect(ownedItems).toEqual([{ id: 'lamp' }, { id: 'desk', note: 'kept' }]);
    expect(saved().ownedItems).toEqual(ownedItems);
  });
});

describe('placed items', () => {
  it('takes the id from layoutItemId when there is no id, and drops an item without either or without a scene', () => {
    const { placedItems } = savePersonalSpaceState({
      placedItems: [
        { layoutItemId: ' shelf-1 ', sceneId: ' rough-room ' },
        { id: '  ', layoutItemId: '  ', sceneId: 'rough-room' },
        { id: 'lamp-1', sceneId: '   ' },
        { id: 'lamp-2' },
        null,
        'lamp-3',
      ],
    });
    expect(placedItems).toEqual([{ id: 'shelf-1', sceneId: 'rough-room', layoutItemId: 'shelf-1' }]);
  });

  it('keeps a boolean hidden, the string fields that have text, and a shadow with something in it', () => {
    const [shown, hidden] = savePersonalSpaceState({
      placedItems: [
        { id: 'a', sceneId: 's', hidden: 'yes', kind: '  ', label: 7, shadow: { x: '10%', scale: Number.NaN } },
        { id: 'b', sceneId: 's', hidden: false, placement: null, shadow: { anchor: ' ' } },
      ],
    }).placedItems;
    expect(shown).toEqual({ id: 'a', sceneId: 's', shadow: { x: '10%' } });
    expect(hidden).toEqual({ id: 'b', sceneId: 's', hidden: false });
  });

  it('clamps the local position to the surface and keeps only finite numbers', () => {
    const [item] = savePersonalSpaceState({
      placedItems: [{
        id: 'a',
        sceneId: 's',
        placement: { localX: -0.5, localY: 1.5, z: 3, scale: Number.POSITIVE_INFINITY, rotation: '15' },
      }],
    }).placedItems;
    expect(item.placement).toEqual({ localX: 0, localY: 1, z: 3 });
  });
});

describe('idle window layouts', () => {
  it.each([
    ['an array', [{ placements: { lamp: { x: '10%' } } }]],
    ['a string', 'layout'],
    ['null', null],
  ])('reads layouts that are %s as none', (_label, idleWindowLayouts) => {
    expect(savePersonalSpaceState({ idleWindowLayouts }).idleWindowLayouts).toEqual({});
  });

  it('drops blank layout names and entries that are not objects, and trims the rest', () => {
    const { idleWindowLayouts } = savePersonalSpaceState({
      idleWindowLayouts: {
        '': { placements: {} },
        '   ': { placements: {} },
        broken: null,
        list: [],
        ' desk ': {
          cameraProfileId: '  wide  ',
          placements: {
            ' lamp ': { x: ' 40% ' },
            '  ': { x: '10%' },
            empty: { x: '   ' },
            gone: null,
          },
        },
        bare: { placements: [{ x: '10%' }], cameraProfileId: '  ' },
      },
    });
    expect(idleWindowLayouts).toEqual({
      desk: { placements: { lamp: { x: '40%' } }, cameraProfileId: 'wide' },
      bare: { placements: {}, cameraProfileId: undefined },
    });
  });
});

describe('the memory scenes', () => {
  it('trims the memory scene in view, and drops one that is blank or not a string', () => {
    expect(savePersonalSpaceState({ memoryViewSceneId: ' office-corner ' }).memoryViewSceneId).toBe('office-corner');
    expect(savePersonalSpaceState({ memoryViewSceneId: '   ' }).memoryViewSceneId).toBeNull();
    expect(savePersonalSpaceState({ memoryViewSceneId: 3 }).memoryViewSceneId).toBeNull();
  });

  it('keeps a visited scene whose first visit is not a string, without the time, so the next visit records one', () => {
    savePersonalSpaceState({
      memorySceneLog: { ' office-corner ': { firstVisitedAt: 1764000000000 }, rooftop: null },
    });
    expect(loadPersonalSpaceState().memorySceneLog).toEqual({
      'office-corner': { firstVisitedAt: null },
      rooftop: { firstVisitedAt: null },
    });

    const visited = recordMemorySceneVisit('office-corner');
    expect(typeof visited.memorySceneLog['office-corner'].firstVisitedAt).toBe('string');
  });
});

describe('the whole state', () => {
  it.each([
    ['not JSON', '{not json'],
    ['a number', '42'],
    ['a string', '"room"'],
    ['null', 'null'],
  ])('loads the default state when what is saved is %s', (_label, raw) => {
    localStorage.setItem(KEY, raw);
    expect(loadPersonalSpaceState()).toEqual(createDefaultPersonalSpaceState());
  });

  it('keeps the default hidden stats under ones that are not an object', () => {
    expect(savePersonalSpaceState({ hiddenStats: 'strong' }).hiddenStats).toEqual({
      discipline: 0, depth: 0, vitality: 0, order: 0, courage: 0, craft: 0,
    });
  });
});
