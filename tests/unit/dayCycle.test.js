// @vitest-environment jsdom
/**
 * dayCycle.test.js — 跨日啟動 modal 的卡死防護（BUG-105 / BUG-106）
 * 環境：jsdom
 *
 * 背景：使用者回報「跨日後第一次開 App 卡在『☀️ 今天的狀態？』，怎麼點都沒
 * 反應，重開也一樣」。這兩個 modal 沒有關閉鈕、沒有點背景關閉、沒有逾時，而
 * 「今天已詢問」的旗標（energy.lastResetDate）又只在 click handler 跑完後才
 * 寫入 —— 因此 handler 中途拋錯就等於永久卡死，且重開會重演。
 *
 * 這裡鎖住三件事：
 *   1. 不論寫入成功、寫入失敗或已登出，點下去 modal 一定會關掉
 *   2. 同一個 modal 不會疊層，且 CTA 綁在自己的 modal 上（不是全域第一個）
 *   3. 登出時殘留在 <body> 的 overlay 會被清掉，靜態 shell 節點不受影響
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

// ─── Module mocks ─────────────────────────────────────────────────────────────

const storageMock = vi.hoisted(() => ({
  saveUser:   vi.fn(() => true),
  saveEnergy: vi.fn(() => true),
  isProUser:  vi.fn(() => false),
  // BUG-257: the stored sessions the morning reset counts (none here).
  getSessions: vi.fn(() => []),
  // BUG-260: the handler asks who the stored account is when a save is refused.
  // Missing, the call threw and the old single catch showed its toast, so the
  // "merely rejected" test below counted the wrong toast.
  getUser: vi.fn(() => ({ id: 'u1' })),
}));
const toastMock = vi.hoisted(() => vi.fn());
const renderPageMock = vi.hoisted(() => vi.fn());

vi.mock('../../pwa/js/storage.js', () => ({
  storage: storageMock,
  db: { upsertProfile: vi.fn(() => Promise.resolve(true)) },
}));

vi.mock('../../pwa/js/ui/feedback.js', () => ({
  showToast: toastMock,
  showXPFloat: vi.fn(),
}));

vi.mock('../../pwa/js/router.js', () => ({
  renderPage: renderPageMock,
  currentHash: () => 'home',
}));

const updateHeaderMock = vi.hoisted(() => vi.fn());
vi.mock('../../pwa/js/ui/header.js', () => ({ updateHeader: updateHeaderMock }));
vi.mock('../../pwa/js/theme.js', () => ({ applyRandomThemeForToday: vi.fn() }));
vi.mock('../../pwa/js/engine.js', () => ({
  calcDailyStats: () => ({
    isEffectiveDay: false, hasASTask: false, entertainmentMinutes: 0, productiveXP: 0,
  }),
  processStreakForDate: (days) => days,
}));

const { state } = await import('../../pwa/js/state.js');
const {
  showMorningModal, showDailyReport, clearDayCycleModals,
} = await import('../../pwa/js/dayCycle.js');

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const YESTERDAY = (() => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toLocaleDateString('sv');
})();
// newDayHour 0 (seedSignedInUser): the effective day is the calendar day.
const TODAY = new Date().toLocaleDateString('sv');

function seedSignedInUser() {
  state.user = {
    id: 'u1', name: 'Tester',
    // newDayHour:0 → effectiveToday(0) always equals today(). With 5, the
    // energy reset is not yet due before 05:00 local, so these tests failed
    // purely by what time CI happened to run (UTC 02:xx). Same reason and
    // same fix as GUEST_USER in tests/e2e/support/seed.js.
    newDayHour: 0,
    morningState: 'normal', streakDays: 3, totalXP: 0,
  };
  state.sessions = [];
  state.energy = { currentEnergy: 90, maxEnergy: 100, lastResetDate: YESTERDAY };
}

beforeEach(() => {
  document.body.innerHTML = '';
  vi.clearAllMocks();
  storageMock.saveUser.mockReturnValue(true);
  storageMock.saveEnergy.mockReturnValue(true);
  // clearAllMocks keeps a mockReturnValue: one test's sessions must not leak.
  storageMock.getSessions.mockReturnValue([]);
  storageMock.getUser.mockReturnValue({ id: 'u1' });
  renderPageMock.mockImplementation(() => {});
  updateHeaderMock.mockImplementation(() => {});
  seedSignedInUser();
});

// ─── showMorningModal ─────────────────────────────────────────────────────────

describe('showMorningModal', () => {
  const clickState = (s) =>
    document.querySelector(`#morning-modal .morning-btn[data-state="${s}"]`).click();

  it('applies the picked state and closes on a healthy write', () => {
    showMorningModal();
    clickState('good');

    expect(document.querySelectorAll('#morning-modal')).toHaveLength(0);
    expect(state.user.morningState).toBe('good');
    expect(state.energy.currentEnergy).toBe(100);
    expect(renderPageMock).toHaveBeenCalled();
    expect(toastMock).not.toHaveBeenCalled();
    // The header renders energy; without this refresh it kept the old value.
    expect(updateHeaderMock).toHaveBeenCalled();
  });

  it('BUG-257: counts today\'s sessions already done (another device\'s, before this one was asked)', () => {
    storageMock.getSessions.mockReturnValue([
      { id: 'other-device', date: TODAY, completedAt: `${TODAY}T01:00:00.000Z`, energyCost: 15 },
      { id: 'yesterday', date: YESTERDAY, completedAt: `${YESTERDAY}T09:00:00.000Z`, energyCost: 40 },
    ]);
    showMorningModal();
    clickState('tired');

    expect(state.energy).toEqual({
      currentEnergy: 60, maxEnergy: 100, lastResetDate: TODAY,
      // BUG-262C: the answer, with the day it answers, rides the energy row.
      morningState: 'tired', morningStateOn: TODAY,
    });
    expect(storageMock.saveEnergy).toHaveBeenCalledTimes(1);
    expect(storageMock.saveEnergy).toHaveBeenCalledWith(state.energy, 'u1');
  });

  it('BUG-257 (#407 review): answered after a pull already brought another device\'s reset for today, the answer is still the base', () => {
    // The modal opened on a cached boot (yesterday's reset here). Meanwhile the
    // pull brought the row another device reset today, with an older
    // morning_state (good): 100 − 15 = 85 was shown. The reset is not due any
    // more, yet this answer, tired, is today's base: 75 − 15 = 60.
    state.user.morningState = 'good';
    state.energy = { currentEnergy: 85, maxEnergy: 100, lastResetDate: TODAY };
    storageMock.getSessions.mockReturnValue([
      { id: 'other-device', date: TODAY, completedAt: `${TODAY}T01:00:00.000Z`, energyCost: 15 },
    ]);
    showMorningModal();
    clickState('tired');

    expect(state.user.morningState).toBe('tired');
    expect(state.energy).toEqual({
      currentEnergy: 60, maxEnergy: 100, lastResetDate: TODAY, morningState: 'tired', morningStateOn: TODAY,
    });
    expect(storageMock.saveEnergy).toHaveBeenCalledTimes(1);
    expect(storageMock.saveEnergy).toHaveBeenCalledWith(state.energy, 'u1');
    expect(updateHeaderMock).toHaveBeenCalled();
  });

  it('BUG-262C: an answer that leaves today\'s number as it is still stores the energy, which carries the answer', () => {
    // Before BUG-262C nothing was stored here (BUG-257): the answer went up
    // with the profile only. Now it reaches the server with the energy row.
    state.user.morningState = 'good';
    state.energy = { currentEnergy: 85, maxEnergy: 100, lastResetDate: TODAY };
    storageMock.getSessions.mockReturnValue([
      { id: 'other-device', date: TODAY, completedAt: `${TODAY}T01:00:00.000Z`, energyCost: 15 },
    ]);
    showMorningModal();
    clickState('good');

    expect(state.energy).toEqual({
      currentEnergy: 85, maxEnergy: 100, lastResetDate: TODAY, morningState: 'good', morningStateOn: TODAY,
    });
    expect(storageMock.saveEnergy).toHaveBeenCalledTimes(1);
    expect(storageMock.saveEnergy).toHaveBeenCalledWith(state.energy, 'u1');
    // A new day here: the reset stores it, once, with the answer.
    storageMock.saveEnergy.mockClear();
    state.energy = { currentEnergy: 40, maxEnergy: 100, lastResetDate: YESTERDAY, morningState: 'tired', morningStateOn: YESTERDAY };
    showMorningModal();
    clickState('good');
    expect(state.energy).toEqual({
      currentEnergy: 85, maxEnergy: 100, lastResetDate: TODAY, morningState: 'good', morningStateOn: TODAY,
    });
    expect(storageMock.saveEnergy).toHaveBeenCalledTimes(1);
  });

  it('BUG-262C: answered over a row another device reset and answered today, this answer replaces both on the row', () => {
    state.user.morningState = 'normal';
    state.energy = { currentEnergy: 100, maxEnergy: 100, lastResetDate: TODAY, morningState: 'good', morningStateOn: TODAY };
    showMorningModal();
    clickState('tired');

    expect(state.energy).toEqual({
      currentEnergy: 75, maxEnergy: 100, lastResetDate: TODAY, morningState: 'tired', morningStateOn: TODAY,
    });
    expect(storageMock.saveEnergy).toHaveBeenCalledTimes(1);
  });

  it('saves the answer marked as the answer (BUG-261)', () => {
    showMorningModal();
    clickState('tired');

    expect(storageMock.saveUser).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u1', morningState: 'tired' }), 'u1', { morningAnswer: true });
  });

  it('closes and warns instead of freezing when localStorage is full', () => {
    // BUG-105 regression: set() used to throw QuotaExceededError straight out
    // of the handler, skipping modal.remove() and stranding the user.
    storageMock.saveUser.mockImplementation(() => {
      const err = new Error('quota'); err.name = 'QuotaExceededError'; throw err;
    });

    showMorningModal();
    clickState('tired');

    expect(document.querySelectorAll('#morning-modal')).toHaveLength(0);
    expect(toastMock).toHaveBeenCalledTimes(1);
    // BUG-259 (#407 review): no setting changes the morning state; the toast
    // pointed to one. Not stored, it is asked again on the next launch.
    expect(toastMock).toHaveBeenCalledWith('今日狀態儲存失敗；重新開啟 app 時若再詢問，請再選一次');
    expect(state.energy.lastResetDate).toBe(YESTERDAY);
  });

  it('closes and tells the user when the write is merely rejected', () => {
    storageMock.saveUser.mockReturnValue(false);

    showMorningModal();
    clickState('normal');

    expect(document.querySelectorAll('#morning-modal')).toHaveLength(0);
    // Energy still advances in memory so the app stays usable this session.
    expect(state.energy.lastResetDate).not.toBe(YESTERDAY);
    expect(toastMock).toHaveBeenCalledTimes(1);
    expect(toastMock).toHaveBeenCalledWith('今日狀態已套用，但無法存到這台裝置（空間不足）');
  });

  it('leaves a refusal for another stored account to that page\'s own toast', () => {
    // BUG-225: another tab switched the stored account; not storage full.
    storageMock.saveUser.mockReturnValue(false);
    storageMock.getUser.mockReturnValue({ id: 'u2' });

    showMorningModal();
    clickState('normal');

    expect(document.querySelectorAll('#morning-modal')).toHaveLength(0);
    expect(toastMock).not.toHaveBeenCalled();
  });

  it('does not say the answer failed to save when only drawing the page fails', () => {
    // BUG-260 (#408 review): the answer and today's energy were saved; one
    // catch for both told the user to answer again for a render error.
    renderPageMock.mockImplementation(() => { throw new Error('render'); });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    showMorningModal();
    clickState('tired');

    expect(document.querySelectorAll('#morning-modal')).toHaveLength(0);
    expect(storageMock.saveUser).toHaveBeenCalledTimes(1);
    expect(storageMock.saveEnergy).toHaveBeenCalledTimes(1);
    expect(state.energy.lastResetDate).toBe(TODAY);
    expect(toastMock).not.toHaveBeenCalled();
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('closes without throwing when the session ended while it was open', () => {
    // handleSignOut() nulls state.user; the modal lives on <body> so it can
    // outlive #main-app being hidden.
    showMorningModal();
    state.user = null;

    expect(() => clickState('good')).not.toThrow();
    expect(document.querySelectorAll('#morning-modal')).toHaveLength(0);
    expect(storageMock.saveUser).not.toHaveBeenCalled();
  });

  it('never stacks two overlays for the same id', () => {
    showMorningModal();
    showMorningModal();

    expect(document.querySelectorAll('#morning-modal')).toHaveLength(1);
    clickState('good');
    expect(document.querySelectorAll('#morning-modal')).toHaveLength(0);
  });
});

// ─── showDailyReport ──────────────────────────────────────────────────────────

describe('showDailyReport', () => {
  it('runs the follow-up when its own CTA is pressed', () => {
    const onDone = vi.fn();
    showDailyReport(onDone);

    document.querySelector('#daily-report-modal #rpt-next-btn').click();

    expect(onDone).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll('#daily-report-modal')).toHaveLength(0);
  });

  it('keeps the visible CTA live when the boot sequence runs twice', () => {
    // BUG-106 regression: a duplicated boot appended a second report modal,
    // and the global document.getElementById('rpt-next-btn') bound the click
    // to the *first* (hidden) node — the visible button had no listener.
    const first = vi.fn();
    const second = vi.fn();
    showDailyReport(first);
    showDailyReport(second);

    expect(document.querySelectorAll('#daily-report-modal')).toHaveLength(1);

    document.querySelector('#daily-report-modal #rpt-next-btn').click();

    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it('still closes when the follow-up throws', () => {
    showDailyReport(() => { throw new Error('boom'); });

    expect(() => document.querySelector('#rpt-next-btn').click()).not.toThrow();
    expect(document.querySelectorAll('#daily-report-modal')).toHaveLength(0);
  });

  it('renders with no signed-in user instead of throwing', () => {
    state.user = null;
    expect(() => showDailyReport(vi.fn())).not.toThrow();
    expect(document.querySelectorAll('#daily-report-modal')).toHaveLength(1);
  });

  it('shows task names and emoji as text, not markup', () => {
    // Task names are free text; the rest of the app already escapes them.
    state.sessions = [{
      date: YESTERDAY, taskId: 't1', taskName: '<img src=x onerror="window.__xss=1">讀書',
      taskEmoji: '<b>!</b>', finalXP: 30, result: 'valid', value: 'A',
    }];
    showDailyReport(vi.fn());

    const row = document.querySelector('#daily-report-modal .rpt-task-row');
    expect(row.querySelector('img, b')).toBeNull();
    expect(row.querySelector('.rpt-task-name').textContent).toBe('<img src=x onerror="window.__xss=1">讀書');
    expect(row.textContent).toContain('<b>!</b>');
    expect(row.textContent).toContain('+30 XP');
  });
});

// ─── clearDayCycleModals ──────────────────────────────────────────────────────

describe('clearDayCycleModals', () => {
  it('removes body-level overlays but leaves the static app shell alone', () => {
    // #focus-duration-picker is a static .modal-overlay inside #app — removing
    // it would break the focus timer, so the selector is body-scoped.
    document.body.innerHTML =
      '<div id="app"><div id="focus-duration-picker" class="modal-overlay hidden"></div></div>';
    showMorningModal();
    showDailyReport(vi.fn());

    clearDayCycleModals();

    expect(document.querySelectorAll('#morning-modal')).toHaveLength(0);
    expect(document.querySelectorAll('#daily-report-modal')).toHaveLength(0);
    expect(document.getElementById('focus-duration-picker')).not.toBeNull();
  });
});
