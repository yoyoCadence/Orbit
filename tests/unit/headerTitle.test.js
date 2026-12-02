// @vitest-environment jsdom
/**
 * headerTitle.test.js — the header's title, level, XP and Energy bars (TEST-032)
 * 環境：jsdom
 *
 * headerAvatar.test.js covers the avatar. Here: the dynamic breathing title
 * (`kny_dynamic`: computed from the effective day, shown with an info button
 * that opens its explanation), the plain title (button hidden), the name and
 * Energy fallbacks, the Energy bar's three colours, and pages whose header
 * lacks some of these elements. titleBreathing.js is mocked: its own rules
 * are tested in titleBreathing.test.js.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const breathing = vi.hoisted(() => ({
  calculateBreathingProfile: vi.fn(),
  getBreathingTitle: vi.fn(),
  loadBreathingFlowState: vi.fn(),
  saveBreathingFlowState: vi.fn(),
  showBreathingInfoModal: vi.fn(),
}));
vi.mock('../../pwa/js/titleBreathing.js', () => breathing);

import { state } from '../../pwa/js/state.js';
import { getDisplayTitle, getLevelInfo } from '../../pwa/js/leveling.js';
import { updateHeader } from '../../pwa/js/ui/header.js';

const PROFILE = { dominant: 'water' };
const $ = id => document.getElementById(id);

function header({ withOptional = true } = {}) {
  document.body.innerHTML = `
    <span id="hdr-level"></span>
    <div id="hdr-xp-fill"></div><span id="hdr-xp-text"></span>
    ${withOptional ? `
      <div id="hdr-avatar"></div><span id="hdr-user-name"></span>
      <span id="hdr-title"></span><button id="hdr-breathing-info-btn"></button>
      <div id="hdr-energy-fill"></div><span id="hdr-energy-text"></span>` : ''}`;
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  breathing.calculateBreathingProfile.mockReturnValue(PROFILE);
  breathing.getBreathingTitle.mockReturnValue({ displayTitle: '水之呼吸・壹之型' });
  breathing.loadBreathingFlowState.mockReturnValue({ currentFlow: 'water' });
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 6, 17, 2, 0));        // 02:00 local
  header();
  state.user = { id: 'u1', name: 'Tester', totalXP: 0, streakDays: 7, titleTemplate: 'rpg' };
  state.sessions = [{ id: 's1' }];
  state.tasks = [{ id: 't1' }];
  state.energy = { currentEnergy: 80, maxEnergy: 100 };
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the dynamic breathing title (kny_dynamic)', () => {
  it('is computed from the effective day, the level and the streak, and keeps the previous flow', () => {
    state.user = { ...state.user, titleTemplate: 'kny_dynamic', totalXP: 500 };
    const level = getLevelInfo(500).level;
    updateHeader();
    expect(breathing.calculateBreathingProfile).toHaveBeenCalledWith({
      sessions: state.sessions,
      tasks: state.tasks,
      level,
      streakDays: 7,
      today: '2026-07-16',                                // before 05:00: still yesterday
    });
    expect(breathing.getBreathingTitle).toHaveBeenCalledWith({ level, profile: PROFILE, previousFlow: 'water' });
    expect($('hdr-title').textContent).toBe('水之呼吸・壹之型');
  });

  it('uses the user\'s own new-day hour', () => {
    state.user = { ...state.user, titleTemplate: 'kny_dynamic', newDayHour: 0 };
    updateHeader();
    expect(breathing.calculateBreathingProfile.mock.calls[0][0].today).toBe('2026-07-17');
  });

  it('without a streak or a previous flow: 0 and null', () => {
    state.user = { ...state.user, titleTemplate: 'kny_dynamic', streakDays: undefined };
    breathing.loadBreathingFlowState.mockReturnValue({});
    updateHeader();
    expect(breathing.calculateBreathingProfile.mock.calls[0][0].streakDays).toBe(0);
    expect(breathing.getBreathingTitle.mock.calls[0][0].previousFlow).toBeNull();
  });

  it('falls back to the level title when there is no breathing title yet', () => {
    state.user = { ...state.user, titleTemplate: 'kny_dynamic' };
    breathing.getBreathingTitle.mockReturnValue({ displayTitle: '' });
    updateHeader();
    expect($('hdr-title').textContent).toBe(getDisplayTitle(1, state.user));
  });

  it('shows the info button, which opens the explanation for this title', () => {
    state.user = { ...state.user, titleTemplate: 'kny_dynamic' };
    const titleResult = { displayTitle: '水之呼吸・壹之型' };
    breathing.getBreathingTitle.mockReturnValue(titleResult);
    updateHeader();
    const button = $('hdr-breathing-info-btn');
    expect(button.style.display).toBe('inline-flex');
    expect(breathing.showBreathingInfoModal).not.toHaveBeenCalled();
    button.click();
    expect(breathing.showBreathingInfoModal).toHaveBeenCalledWith({ profile: PROFILE, level: 1, titleResult });
  });

  it('only reads the flow state (renderProfile saves it)', () => {
    // A save on every render would leave storage looking the same after the
    // first one, so watch the writes themselves (#324 review).
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    state.user = { ...state.user, titleTemplate: 'kny_dynamic' };
    updateHeader();
    updateHeader();
    expect(breathing.loadBreathingFlowState).toHaveBeenCalled();
    expect(breathing.saveBreathingFlowState).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });
});

describe('a plain title', () => {
  it('shows the template\'s title and hides the info button (after a dynamic one)', () => {
    state.user = { ...state.user, titleTemplate: 'kny_dynamic' };
    updateHeader();
    state.user = { ...state.user, titleTemplate: 'business' };
    updateHeader();
    expect($('hdr-title').textContent).toBe(getDisplayTitle(1, state.user));
    expect($('hdr-breathing-info-btn').style.display).toBe('none');
    expect(breathing.calculateBreathingProfile).toHaveBeenCalledTimes(1);
  });

  it('no template means rpg', () => {
    state.user = { ...state.user, titleTemplate: undefined };
    updateHeader();
    expect($('hdr-title').textContent).toBe(getDisplayTitle(1, { ...state.user, titleTemplate: 'rpg' }));
    expect(breathing.calculateBreathingProfile).not.toHaveBeenCalled();
  });
});

describe('level, XP, name and Energy', () => {
  it('shows the level and the XP towards the next one', () => {
    state.user = { ...state.user, totalXP: 500 };
    const info = getLevelInfo(500);
    updateHeader();
    expect($('hdr-level').textContent).toBe(`Lv.${info.level}`);
    expect($('hdr-xp-fill').style.width).toBe(`${info.percent}%`);
    expect($('hdr-xp-text').textContent).toBe(`${info.currentXP} / ${info.needed} XP`);
  });

  it('without a name: 使用者, and ? as the avatar', () => {
    state.user = { ...state.user, name: '' };
    updateHeader();
    expect($('hdr-user-name').textContent).toBe('使用者');
    expect($('hdr-avatar').textContent).toBe('?');
  });

  it('colours the Energy bar: high from 60%, middle from 30%, low below', () => {
    const cases = [[60, 'energy-high'], [59, 'energy-mid'], [30, 'energy-mid'], [29, 'energy-low']];
    for (const [current, colour] of cases) {
      state.energy = { currentEnergy: current, maxEnergy: 100 };
      updateHeader();
      expect($('hdr-energy-fill').className).toBe(`energy-bar-fill ${colour}`);
      expect($('hdr-energy-fill').style.width).toBe(`${current}%`);
      expect($('hdr-energy-text').textContent).toBe(String(current));
    }
  });

  it('shows the Energy itself, not its percentage', () => {
    state.energy = { currentEnergy: 90, maxEnergy: 150 };
    updateHeader();
    expect($('hdr-energy-text').textContent).toBe('90');
    expect($('hdr-energy-fill').style.width).toBe('60%');
  });

  it('counts the Energy against 100 when there is no maximum', () => {
    state.energy = { currentEnergy: 45, maxEnergy: 0 };
    updateHeader();
    expect($('hdr-energy-fill').style.width).toBe('45%');
    expect($('hdr-energy-fill').className).toBe('energy-bar-fill energy-mid');
  });

  it('does nothing without a user', () => {
    state.user = null;
    updateHeader();
    expect($('hdr-level').textContent).toBe('');
  });

  it('a header without the avatar, name, title or Energy elements still shows the level and XP', () => {
    header({ withOptional: false });
    state.user = { ...state.user, titleTemplate: 'kny_dynamic' };
    expect(() => updateHeader()).not.toThrow();
    expect($('hdr-level').textContent).toBe('Lv.1');
    expect($('hdr-xp-text').textContent).toMatch(/ XP$/);
  });
});
