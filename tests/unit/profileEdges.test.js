// @vitest-environment jsdom
/**
 * profileEdges.test.js — TEST-052: the Profile paths profile.test.js and
 * profileActions.test.js never took.
 *
 * - the dynamic breathing title (`kny_dynamic`): computed for the effective
 *   day, shown on the level card with its info button, its flow advanced
 *   once; the other templates never compute it;
 * - the title template editor: a second open replaces the first, closing on
 *   the overlay, a user without custom templates yet, a preference sync that
 *   fails;
 * - the name window opened twice; an avatar picker closed without a file.
 *
 * titleBreathing.js is mocked (headerTitle.test.js does the same for the
 * header); the rest is the real page.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({ user: null, sessions: [], tasks: [], energy: null }));
const mockStorage = vi.hoisted(() => ({
  saveUser: vi.fn(),
  saveUserLocal: vi.fn(),
  saveUserAndSync: vi.fn(() => Promise.resolve(true)),
  isProUser: vi.fn(() => true),
  isPaidProUser: vi.fn(() => true),
  isTrialUser: vi.fn(() => false),
}));
const mockDb = vi.hoisted(() => ({ uploadAvatar: vi.fn() }));
const breathing = vi.hoisted(() => ({
  calculateBreathingProfile: vi.fn(),
  getBreathingTitle: vi.fn(),
  loadBreathingFlowState: vi.fn(),
  updateBreathingFlowState: vi.fn(),
  showBreathingInfoModal: vi.fn(),
}));
const header = vi.hoisted(() => ({ updateHeader: vi.fn() }));
const share = vi.hoisted(() => ({
  shareGrowthCard: vi.fn(() => Promise.resolve({ shared: true })),
  supportsNativeShare: vi.fn(() => false),
}));

vi.mock('../../pwa/js/supabase.js', () => ({ supabase: {} }));
vi.mock('../../pwa/js/state.js', () => ({ state: mockState }));
vi.mock('../../pwa/js/storage.js', () => ({ storage: mockStorage, db: mockDb }));
vi.mock('../../pwa/js/sessionPresence.js', () => ({ hasStoredSession: () => true }));
vi.mock('../../pwa/js/ui/header.js', () => header);
vi.mock('../../pwa/js/titleBreathing.js', () => breathing);
vi.mock('../../pwa/js/platform/share.js', () => share);

import { renderProfile } from '../../pwa/js/pages/profile.js';
import { getDisplayTitle, getLevelInfo } from '../../pwa/js/leveling.js';

const PROFILE = { flows: { water: { pct: 60 }, flame: { pct: 40 } }, dominant: 'water' };

function user(fields = {}) {
  return {
    id: 'owner-1', name: 'Tester', totalXP: 500, streakDays: 5, newDayHour: 5,
    titleTemplate: 'rpg', customTitle: '', customTemplates: {}, createdAt: '2026-01-01', avatar: null,
    ...fields,
  };
}

function show() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  renderProfile(container);
  return container;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // 03:00 local: before the default new-day hour (5), still the 16th.
  vi.setSystemTime(new Date(2026, 6, 17, 3, 0, 0));
  vi.clearAllMocks();
  mockState.user = user();
  mockState.sessions = [{ id: 's1', date: '2026-07-16', result: 'complete', finalXP: 20, isProductiveXP: true }];
  mockState.tasks = [{ id: 't1', name: '讀書' }];
  mockState.energy = { currentEnergy: 80, maxEnergy: 100 };
  mockStorage.isProUser.mockReturnValue(true);
  mockStorage.isPaidProUser.mockReturnValue(true);
  mockStorage.isTrialUser.mockReturnValue(false);
  mockStorage.saveUserAndSync.mockResolvedValue(true);
  breathing.calculateBreathingProfile.mockReturnValue(PROFILE);
  breathing.getBreathingTitle.mockReturnValue({ displayTitle: '水之呼吸・壹之型', flow: 'water' });
  breathing.loadBreathingFlowState.mockReturnValue({ currentFlow: 'flame', lastDate: '2026-07-15' });
  window.navigate = vi.fn();
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete window.navigate;
});

describe('the dynamic breathing title (kny_dynamic)', () => {
  it('is computed for the effective day and shown on the level card, with its flow advanced', () => {
    // No new-day hour stored: the day starts at 05:00, so 03:00 is still the 16th.
    mockState.user = user({ titleTemplate: 'kny_dynamic', streakDays: 12, newDayHour: undefined });
    const level = getLevelInfo(500).level;

    const c = show();

    expect(breathing.calculateBreathingProfile).toHaveBeenCalledWith({
      sessions: mockState.sessions, tasks: mockState.tasks, level, streakDays: 12, today: '2026-07-16',
    });
    expect(breathing.getBreathingTitle).toHaveBeenCalledWith({ level, profile: PROFILE, previousFlow: 'flame' });
    expect(breathing.updateBreathingFlowState).toHaveBeenCalledWith(
      '2026-07-16', 'water', { currentFlow: 'flame', lastDate: '2026-07-15' },
    );
    expect(c.querySelector('.level-card').textContent).toContain('水之呼吸・壹之型');
    expect(c.querySelector('#level-card-breathing-btn')).not.toBeNull();
  });

  it('the info button opens the explanation for this profile', () => {
    mockState.user = user({ titleTemplate: 'kny_dynamic' });
    const titleResult = { displayTitle: '水之呼吸・壹之型', flow: 'water' };
    breathing.getBreathingTitle.mockReturnValue(titleResult);

    show().querySelector('#level-card-breathing-btn').click();

    expect(breathing.showBreathingInfoModal).toHaveBeenCalledWith({
      profile: PROFILE, level: getLevelInfo(500).level, titleResult,
    });
  });

  it('no breathing title yet: the level title stays, no flow is recorded, the button still explains', () => {
    mockState.user = user({ titleTemplate: 'kny_dynamic', streakDays: undefined, newDayHour: 0 });
    breathing.getBreathingTitle.mockReturnValue({ displayTitle: null, flow: null });
    breathing.loadBreathingFlowState.mockReturnValue({});

    const c = show();

    // newDayHour 0: the day is the calendar day; no streak counts as 0; no flow yet.
    expect(breathing.calculateBreathingProfile.mock.calls[0][0]).toMatchObject({ today: '2026-07-17', streakDays: 0 });
    expect(breathing.getBreathingTitle.mock.calls[0][0].previousFlow).toBeNull();
    expect(breathing.updateBreathingFlowState).not.toHaveBeenCalled();
    // The template's static title for the level, never the missing title itself.
    const card = c.querySelector('.level-card').textContent;
    expect(card).toContain(getDisplayTitle(getLevelInfo(500).level, mockState.user));
    expect(card).not.toContain('null');
    expect(c.querySelector('#level-card-breathing-btn')).not.toBeNull();
  });

  it('still training (a title, no flow): the title is shown, no flow is recorded', () => {
    mockState.user = user({ titleTemplate: 'kny_dynamic' });
    breathing.getBreathingTitle.mockReturnValue({ displayTitle: '全集中修練中', flow: null });

    const c = show();

    expect(c.querySelector('.level-card').textContent).toContain('全集中修練中');
    expect(breathing.updateBreathingFlowState).not.toHaveBeenCalled();
  });

  it.each(['rpg', 'kny', undefined])('template %s never computes it, and has no info button', template => {
    mockState.user = user({ titleTemplate: template });
    const c = show();
    expect(breathing.calculateBreathingProfile).not.toHaveBeenCalled();
    expect(breathing.updateBreathingFlowState).not.toHaveBeenCalled();
    expect(c.querySelector('#level-card-breathing-btn')).toBeNull();
  });
});

describe('the growth card', () => {
  it('counts today’s XP for the effective day (no new-day hour stored: the day starts at 05:00)', async () => {
    // 03:00 on the 17th: the 16th's 20 XP is still today's.
    mockState.user = user({ newDayHour: undefined, streakDays: undefined, totalXP: undefined });

    show().querySelector('#share-growth-btn').click();
    await vi.waitFor(() => expect(share.shareGrowthCard).toHaveBeenCalled());

    expect(share.shareGrowthCard).toHaveBeenCalledWith(expect.objectContaining({
      name: 'Tester', todayXP: 20, streakDays: 0, totalXP: 0,
    }));
  });
});

describe('the title template editor', () => {
  const editor = () => document.querySelectorAll('#template-editor-modal');

  it('opened again replaces the first window', () => {
    const c = show();
    c.querySelector('[data-edit-template="kny"]').click();
    c.querySelector('#add-template-btn').click();
    expect(editor()).toHaveLength(1);
    expect(editor()[0].querySelector('.modal-title').textContent).toBe('新增自訂主題');
  });

  it('closes on the overlay, not on its content', () => {
    show().querySelector('#add-template-btn').click();
    editor()[0].querySelector('.modal-box').click();
    expect(editor()).toHaveLength(1);
    editor()[0].click();
    expect(editor()).toHaveLength(0);
  });

  it('a user with no custom templates yet: the new one is kept and selected', () => {
    vi.setSystemTime(new Date(2026, 6, 17, 9, 0, 0));
    mockState.user = user({ customTemplates: undefined });
    show().querySelector('#add-template-btn').click();
    const modal = editor()[0];
    modal.querySelector('#tmpl-name').value = '我的主題';

    modal.querySelector('#tmpl-save-btn').click();

    const key = `custom_${Date.now()}`;
    expect(mockState.user.customTemplates[key]).toMatchObject({ name: '我的主題', icon: '🏷️' });
    expect(mockState.user.titleTemplate).toBe(key);
    expect(mockStorage.saveUserLocal).toHaveBeenCalledWith(mockState.user, mockState.user.id);
  });

  it('a preference sync that fails is logged; the local save stays', async () => {
    vi.useRealTimers();
    const failure = new Error('offline');
    mockStorage.saveUserAndSync.mockRejectedValueOnce(failure);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    show().querySelector('#add-template-btn').click();
    editor()[0].querySelector('#tmpl-name').value = '我的主題';

    editor()[0].querySelector('#tmpl-save-btn').click();
    await vi.waitFor(() => expect(error).toHaveBeenCalledWith('Profile preference sync failed:', failure));

    expect(mockStorage.saveUserLocal).toHaveBeenCalled();
    expect(Object.values(mockState.user.customTemplates).map(t => t.name)).toEqual(['我的主題']);
  });
});

describe('the name window and the avatar picker', () => {
  it('opened again replaces the first window', () => {
    const c = show();
    c.querySelector('#profile-name-display').click();
    c.querySelector('#profile-name-display').click();
    expect(document.querySelectorAll('#name-modal')).toHaveLength(1);
  });

  it('closes on the overlay, not on its content', () => {
    show().querySelector('#profile-name-display').click();
    const modal = document.getElementById('name-modal');
    modal.querySelector('.modal-box').click();
    expect(document.getElementById('name-modal')).not.toBeNull();
    modal.click();
    expect(document.getElementById('name-modal')).toBeNull();
  });

  it('a picker closed without a file uploads nothing', () => {
    const input = show().querySelector('#avatar-input');
    Object.defineProperty(input, 'files', { value: [], configurable: true });
    input.dispatchEvent(new Event('change'));
    expect(mockDb.uploadAvatar).not.toHaveBeenCalled();
    expect(mockStorage.saveUserLocal).not.toHaveBeenCalled();
  });
});
