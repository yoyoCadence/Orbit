// @vitest-environment jsdom
/**
 * focusTimerEdges.test.js — TEST-046: what focusTimer.test.js, focusTimerPro,
 * focusDeskMode and focusAmbient leave out: a countdown that ends while the
 * skip or early-end confirmation is open (BUG-160), the length chosen in the
 * skip dialog, cancelling a skip, keeping going after an early end, the calls
 * that do nothing without a session, a microphone request that fails after it
 * was cancelled, and the default emoji.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => ({ user: null, tasks: [] }));
const mockStorage = vi.hoisted(() => ({
  isProUser: vi.fn(() => false),
  saveUser: vi.fn(),
}));
const mockSubmit = vi.hoisted(() => vi.fn());
const ambient = vi.hoisted(() => ({ start: null, stop: null }));

vi.mock('../../pwa/js/state.js', () => ({ state: mockState }));
vi.mock('../../pwa/js/storage.js', () => ({ storage: mockStorage }));
vi.mock('../../pwa/js/sessionFlow.js', () => ({ submitFocusResult: mockSubmit }));
vi.mock('../../pwa/js/ui/feedback.js', () => ({ showToast: vi.fn() }));
vi.mock('../../pwa/js/platform/haptics.js', () => ({ haptic: vi.fn() }));
vi.mock('../../pwa/js/platform/ambientNoise.js', () => ({
  supportsAmbientNoise: () => true,
  startAmbientNoiseMonitor: (...args) => ambient.start(...args),
}));

await import('../../pwa/js/focusTimer.js');
const { haptic } = await import('../../pwa/js/platform/haptics.js');
const { showToast } = await import('../../pwa/js/ui/feedback.js');
const warnings = () => vi.mocked(haptic).mock.calls.filter(([kind]) => kind === 'warning').length;

// difficulty 0.4: at least 5 minutes; 0.8: at least 25 (engine.getMinEffectiveMinutes).
const task = (overrides = {}) => ({
  id: 't1', name: '寫報告', emoji: '📝', category: 'focus', impactType: 'task',
  taskNature: 'growth', value: 'A', difficulty: 0.4, resistance: 1.0, ...overrides,
});

// As in index.html.
const FIXTURE = `
  <div id="focus-duration-picker" class="modal-overlay hidden">
    <div class="modal-box">
      <div class="focus-dur-presets">
        <button class="focus-dur-btn" data-min="15">15 分</button>
        <button class="focus-dur-btn" data-min="25">25 分</button>
      </div>
      <div class="focus-dur-custom-row"><input id="focus-dur-custom" type="number"></div>
      <div class="focus-dur-actions">
        <button id="focus-dur-confirm">開始倒數</button>
        <button id="focus-dur-skip">自由計時</button>
      </div>
    </div>
  </div>
  <div id="focus-overlay" class="hidden">
    <div class="focus-box">
      <span id="focus-task-emoji"></span><span id="focus-task-name"></span>
      <div id="focus-timer-mode"></div><div id="focus-timer"></div>
      <div id="focus-min-effective"></div>
      <button id="focus-pause-btn"></button><button id="focus-end-btn"></button>
      <button class="focus-skip-btn"></button>
    </div>
  </div>
  <div id="focus-pip" class="hidden"><span id="focus-pip-emoji"></span><span id="focus-pip-timer"></span></div>
`;

const $ = id => document.getElementById(id);
const overlayShown = () => !$('focus-overlay').classList.contains('hidden');
const flush = () => vi.advanceTimersByTimeAsync(0);

/** A Pro countdown of `minutes` (one of the presets). */
function startCountdown(minutes) {
  mockStorage.isProUser.mockReturnValue(true);
  window.startFocus('t1');
  $('focus-duration-picker').querySelector(`.focus-dur-btn[data-min="${minutes}"]`).click();
  $('focus-dur-confirm').click();
}

/** Ends whatever is running, so the next test starts with no session. */
function drain() {
  // A dialog a test left open goes first: jsdom looks `#skip-yes` up in the
  // whole document, so an open one would hide the new dialog's button.
  ['skip-confirm', 'early-end-confirm'].forEach(id => $(id)?.remove());
  $('result-picker')?.querySelector('.result-btn')?.click();
  if (!$('focus-pip').classList.contains('hidden')) window.restoreFocus();
  if (overlayShown()) {
    window.skipFocus();
    $('skip-confirm')?.querySelector('#skip-yes')?.click();
  }
  ['skip-confirm', 'early-end-confirm', 'result-picker'].forEach(id => $(id)?.remove());
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = FIXTURE;
  mockState.user = { streakDays: 0, focusSoundEnabled: false, focusDefaultMinutes: null };
  mockState.tasks = [task()];
  mockStorage.isProUser.mockReturnValue(false);
  mockSubmit.mockClear();
  vi.mocked(haptic).mockClear();
  vi.mocked(showToast).mockClear();
  ambient.stop = vi.fn();
  ambient.start = vi.fn(async () => ({ stop: ambient.stop }));
});

afterEach(() => {
  drain();
  vi.useRealTimers();
});

// BUG-160: the countdown showed the result picker under a confirmation that
// stayed open (z-index 200). Answering both settled the session twice.
describe('a countdown that ends while a confirmation is open', () => {
  it('closes the skip confirmation and settles once, through the result picker', () => {
    startCountdown(15);
    vi.advanceTimersByTime(5 * 60_000);
    window.skipFocus();
    expect($('skip-confirm')).not.toBeNull();

    vi.advanceTimersByTime(10 * 60_000);
    expect($('skip-confirm')).toBeNull();
    expect(overlayShown()).toBe(false);
    $('result-picker').querySelector('.result-btn[data-result="complete"]').click();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(mockSubmit).toHaveBeenCalledWith('t1', 900, 'complete', 15, '');
  });

  it('closes the early-end confirmation and settles once, through the result picker', () => {
    mockState.tasks = [task({ difficulty: 0.8 })];   // at least 25 minutes
    startCountdown(15);
    vi.advanceTimersByTime(5 * 60_000);
    window.endFocus();
    expect($('early-end-confirm')).not.toBeNull();

    vi.advanceTimersByTime(10 * 60_000);
    expect($('early-end-confirm')).toBeNull();
    $('result-picker').querySelector('.result-btn[data-result="partial"]').click();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(mockSubmit).toHaveBeenCalledWith('t1', 900, 'partial', 15, '');
  });

  it('settles the session once when both dialogs are answered', () => {
    startCountdown(15);
    vi.advanceTimersByTime(5 * 60_000);
    window.skipFocus();
    const confirmSkip = $('skip-confirm').querySelector('#skip-yes');
    vi.advanceTimersByTime(10 * 60_000);

    $('result-picker').querySelector('.result-btn[data-result="complete"]').click();
    confirmSkip.click();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(mockSubmit).toHaveBeenCalledWith('t1', 900, 'complete', 15, '');
  });
});

// BUG-162: the dialogs do not hold the keyboard, so 略過 or 結束專注 behind one
// can be pressed again. A second dialog of the same kind stayed over the result
// picker (the countdown end closes one of each).
describe('pressing skip or end again while its confirmation is open', () => {
  const count = id => document.querySelectorAll(`[id="${id}"]`).length;

  it('opens one skip confirmation, and the countdown end leaves none', () => {
    startCountdown(15);
    vi.advanceTimersByTime(5 * 60_000);
    window.skipFocus();
    window.skipFocus();
    expect(count('skip-confirm')).toBe(1);

    vi.advanceTimersByTime(10 * 60_000);
    expect(count('skip-confirm')).toBe(0);
    expect($('result-picker')).not.toBeNull();
  });

  it('opens one early-end confirmation, and the countdown end leaves none', () => {
    mockState.tasks = [task({ difficulty: 0.8 })];   // at least 25 minutes
    startCountdown(15);
    vi.advanceTimersByTime(5 * 60_000);
    window.endFocus();
    window.endFocus();
    expect(count('early-end-confirm')).toBe(1);
    // #359 review P3-3: nor does the second press vibrate again.
    expect(warnings()).toBe(1);

    vi.advanceTimersByTime(10 * 60_000);
    expect(count('early-end-confirm')).toBe(0);
    expect($('result-picker')).not.toBeNull();
  });

  it('opens the other kind of confirmation (BUG-160 settles it once)', () => {
    mockState.tasks = [task({ difficulty: 0.8 })];
    window.startFocus('t1');
    vi.advanceTimersByTime(60_000);
    window.skipFocus();
    window.endFocus();
    expect(count('skip-confirm')).toBe(1);
    expect(count('early-end-confirm')).toBe(1);
  });
});

// BUG-163 (#359 review P3-1): a confirmation open when the session ended
// another way stayed open. BUG-162 then opened none for the next session, and
// the old one settled that session with the first one's minimum or length.
describe('a confirmation left open when the session ends another way', () => {
  const count = id => document.querySelectorAll(`[id="${id}"]`).length;

  it('ending once the minimum is reached closes the early-end confirmation; the next session gets its own', () => {
    mockState.tasks = [task({ difficulty: 0.8 }), task({ id: 't2', name: '讀書', difficulty: 0.4 })];
    window.startFocus('t1');
    vi.advanceTimersByTime(2 * 60_000);
    window.endFocus();
    expect(count('early-end-confirm')).toBe(1);

    vi.advanceTimersByTime(23 * 60_000);
    window.endFocus();   // from the keyboard, behind the dialog
    expect(count('early-end-confirm')).toBe(0);
    $('result-picker').querySelector('.result-btn[data-result="complete"]').click();
    expect(mockSubmit).toHaveBeenLastCalledWith('t1', 1500, 'complete', 25, '');

    window.startFocus('t2');
    vi.advanceTimersByTime(60_000);
    window.endFocus();
    expect(count('early-end-confirm')).toBe(1);
    expect($('early-end-confirm').textContent).toContain('5');
    expect($('early-end-confirm').textContent).not.toContain('25');
    expect(warnings()).toBe(2);
    $('early-end-confirm').querySelector('#early-end-confirm-btn').click();
    expect(mockSubmit).toHaveBeenLastCalledWith('t2', 60, 'invalid', 1, '');
    expect(mockSubmit).toHaveBeenCalledTimes(2);
  });

  it('ending once the minimum is reached closes the skip confirmation; the next skip offers its own length', () => {
    window.startFocus('t1');
    vi.advanceTimersByTime(6 * 60_000);
    window.skipFocus();
    window.endFocus();
    expect(count('skip-confirm')).toBe(0);
    $('result-picker').querySelector('.result-btn[data-result="partial"]').click();
    expect(mockSubmit).toHaveBeenLastCalledWith('t1', 360, 'partial', 6, '');

    mockState.tasks = [task({ difficulty: 0.8 })];
    window.startFocus('t1');
    window.skipFocus();
    expect(count('skip-confirm')).toBe(1);
    expect($('skip-confirm').querySelector('.skip-dur-btn.active').dataset.min).toBe('30');
  });

  it('answering one of two open confirmations closes the other', () => {
    mockState.tasks = [task({ difficulty: 0.8 })];
    window.startFocus('t1');
    vi.advanceTimersByTime(60_000);
    window.skipFocus();
    window.endFocus();
    $('skip-confirm').querySelector('#skip-yes').click();
    expect(count('early-end-confirm')).toBe(0);
    expect(mockSubmit).toHaveBeenCalledTimes(1);

    window.startFocus('t1');
    vi.advanceTimersByTime(60_000);
    window.endFocus();
    window.skipFocus();
    $('early-end-confirm').querySelector('#early-end-confirm-btn').click();
    expect(count('skip-confirm')).toBe(0);
    expect(mockSubmit).toHaveBeenCalledTimes(2);
    expect(mockSubmit).toHaveBeenLastCalledWith('t1', 60, 'invalid', 1, '');
  });
});

// BUG-164 (#364 review P2): a session that ended while paused left `paused`
// set and the button reading ▶ 繼續. The next session's first press "resumed":
// it moved the start forward by the old pause, so the timer went negative, and
// added a second interval that pausing could no longer stop.
describe('a session that ended while paused', () => {
  const count = id => document.querySelectorAll(`[id="${id}"]`).length;
  const pauseLabel = () => $('focus-pause-btn').textContent;

  it('leaves the next session unpaused: the first press pauses, the second resumes, and it records its own time', () => {
    window.startFocus('t1');
    vi.advanceTimersByTime(6 * 60_000);
    window.togglePauseFocus();
    expect(pauseLabel()).toBe('▶ 繼續');
    window.endFocus();
    $('result-picker').querySelector('.result-btn[data-result="complete"]').click();
    expect(mockSubmit).toHaveBeenLastCalledWith('t1', 360, 'complete', 6, '');

    vi.advanceTimersByTime(60 * 60_000);
    window.startFocus('t1');
    expect(pauseLabel()).toBe('⏸ 暫停');
    vi.advanceTimersByTime(2 * 60_000);
    expect($('focus-timer').textContent).toBe('02:00');

    window.togglePauseFocus();
    expect(pauseLabel()).toBe('▶ 繼續');
    vi.advanceTimersByTime(10_000);
    expect($('focus-timer').textContent).toBe('02:00');

    window.togglePauseFocus();
    expect(pauseLabel()).toBe('⏸ 暫停');
    vi.advanceTimersByTime(5_000);
    expect($('focus-timer').textContent).toBe('02:05');

    // Paused again, it stays paused: no second interval keeps counting.
    window.togglePauseFocus();
    vi.advanceTimersByTime(30_000);
    expect($('focus-timer').textContent).toBe('02:05');

    window.endFocus();
    $('early-end-confirm').querySelector('#early-end-confirm-btn').click();
    expect(mockSubmit).toHaveBeenLastCalledWith('t1', 125, 'invalid', 2, '');
    expect(mockSubmit).toHaveBeenCalledTimes(2);
  });

  it('a countdown after one ends once, with one result picker, and records its own length', () => {
    startCountdown(15);
    vi.advanceTimersByTime(5 * 60_000);
    window.togglePauseFocus();
    window.skipFocus();
    $('skip-confirm').querySelector('#skip-yes').click();
    expect(mockSubmit).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60 * 60_000);
    startCountdown(15);
    vi.advanceTimersByTime(2 * 60_000);
    window.togglePauseFocus();   // pauses
    vi.advanceTimersByTime(10_000);
    window.togglePauseFocus();   // resumes
    vi.advanceTimersByTime(13 * 60_000);
    expect(count('result-picker')).toBe(1);
    vi.advanceTimersByTime(5_000);
    expect(count('result-picker')).toBe(1);

    $('result-picker').querySelector('.result-btn[data-result="complete"]').click();
    expect(mockSubmit).toHaveBeenLastCalledWith('t1', 900, 'complete', 15, '');
    vi.advanceTimersByTime(5_000);
    expect(count('result-picker')).toBe(0);
    expect(mockSubmit).toHaveBeenCalledTimes(2);
  });
});

// BUG-165 (#365 review P3-1): the Pro duration picker's buttons started a
// session without asking whether one was running. A picker left open when
// Pro ended (the next start skips it) restarted the running session as its
// own task: the running one's time was lost and two intervals ran.
describe('a duration picker left open when another session starts', () => {
  const picker = () => $('focus-duration-picker');

  it.each([
    ['開始倒數', 'focus-dur-confirm'],
    ['自由計時', 'focus-dur-skip'],
  ])('%s on it does not restart the running session', (_label, buttonId) => {
    mockState.tasks = [task(), task({ id: 't2', name: '讀書', emoji: '📗' })];
    mockStorage.isProUser.mockReturnValue(true);
    window.startFocus('t1');
    expect(picker().classList.contains('hidden')).toBe(false);
    picker().querySelector('.focus-dur-btn[data-min="25"]').click();

    // Pro ends while it is open; the next start goes straight to the timer.
    mockStorage.isProUser.mockReturnValue(false);
    window.startFocus('t2');
    expect($('focus-task-name').textContent).toBe('讀書');
    expect(picker().classList.contains('hidden')).toBe(true);
    // Both starts were ordinary: nothing was running (#366 review P3-1).
    expect(showToast).not.toHaveBeenCalled();

    vi.advanceTimersByTime(3 * 60_000);
    $(buttonId).click();
    expect(showToast).toHaveBeenCalledWith('⚡ 已有任務進行中，請先完成或略過');
    expect($('focus-task-name').textContent).toBe('讀書');
    expect(mockState.user.focusDefaultMinutes).toBeNull();
    vi.advanceTimersByTime(1_000);
    expect($('focus-timer').textContent).toBe('03:01');

    // One interval: paused, it stays paused.
    window.togglePauseFocus();
    vi.advanceTimersByTime(30_000);
    expect($('focus-timer').textContent).toBe('03:01');
    window.togglePauseFocus();

    window.endFocus();
    $('early-end-confirm').querySelector('#early-end-confirm-btn').click();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(mockSubmit).toHaveBeenCalledWith('t2', 181, 'invalid', 3, '');
  });
});

// #358 review P3-2: the countdown keeps ticking unless the confirmation stops
// it; its end would chime and ask for a result again (the BUG-160 guard only
// keeps it from being recorded).
describe('a countdown settled from a confirmation', () => {
  it('stops when the skip is confirmed', () => {
    startCountdown(15);
    vi.advanceTimersByTime(5 * 60_000);
    window.skipFocus();
    $('skip-confirm').querySelector('#skip-yes').click();
    expect(mockSubmit).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(15 * 60_000);
    expect($('result-picker')).toBeNull();
    expect(overlayShown()).toBe(false);
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });

  it('stops when the early end is confirmed', () => {
    mockState.tasks = [task({ difficulty: 0.8 })];
    startCountdown(15);
    vi.advanceTimersByTime(5 * 60_000);
    window.endFocus();
    $('early-end-confirm').querySelector('#early-end-confirm-btn').click();
    expect(mockSubmit).toHaveBeenCalledWith('t1', 300, 'invalid', 5, '');

    vi.advanceTimersByTime(15 * 60_000);
    expect($('result-picker')).toBeNull();
    expect(mockSubmit).toHaveBeenCalledTimes(1);
  });
});

describe('skipping', () => {
  it('records the length chosen in the skip dialog', () => {
    window.startFocus('t1');
    vi.advanceTimersByTime(10_000);
    window.skipFocus();
    const modal = $('skip-confirm');
    modal.querySelector('.skip-dur-btn[data-min="45"]').click();
    expect([...modal.querySelectorAll('.skip-dur-btn.active')].map(btn => btn.dataset.min)).toEqual(['45']);

    modal.querySelector('#skip-yes').click();
    expect($('skip-confirm')).toBeNull();
    expect(mockSubmit).toHaveBeenCalledWith('t1', 10, 'complete', 45, '');
  });

  it('offers 30 minutes first when the task needs at least 25', () => {
    mockState.tasks = [task({ difficulty: 0.8 })];
    window.startFocus('t1');
    window.skipFocus();
    expect($('skip-confirm').querySelector('.skip-dur-btn.active').dataset.min).toBe('30');
  });

  it('offers 15 minutes first when the task needs exactly 15 (#358 review)', () => {
    mockState.tasks = [task({ difficulty: 0.7 })];
    window.startFocus('t1');
    expect($('focus-min-effective').textContent).toContain('15');
    window.skipFocus();
    expect($('skip-confirm').querySelector('.skip-dur-btn.active').dataset.min).toBe('15');
  });

  it('keeps the session running when the skip is cancelled', () => {
    window.startFocus('t1');
    vi.advanceTimersByTime(10_000);
    window.skipFocus();
    $('skip-confirm').querySelector('#skip-no').click();
    expect($('skip-confirm')).toBeNull();
    expect(overlayShown()).toBe(true);

    vi.advanceTimersByTime(5_000);
    expect($('focus-timer').textContent).toBe('00:15');
    expect(mockSubmit).not.toHaveBeenCalled();
  });
});

describe('ending early', () => {
  it('keeps going from the early-end dialog, and ends with the result picker once the minimum is reached', () => {
    window.startFocus('t1');
    vi.advanceTimersByTime(2 * 60_000);
    window.endFocus();
    $('early-end-confirm').querySelector('#early-keep-going').click();
    expect($('early-end-confirm')).toBeNull();
    expect(overlayShown()).toBe(true);
    expect(mockSubmit).not.toHaveBeenCalled();

    vi.advanceTimersByTime(3 * 60_000);
    window.endFocus();
    expect($('early-end-confirm')).toBeNull();
    $('result-picker').querySelector('.result-btn[data-result="complete"]').click();
    expect(mockSubmit).toHaveBeenCalledWith('t1', 300, 'complete', 5, '');
  });
});

describe('without a session', () => {
  it('does nothing on end, skip, pause, minimise, desk mode or the microphone', async () => {
    window.endFocus();
    window.skipFocus();
    window.togglePauseFocus();
    window.minimizeFocus();
    await window.toggleFocusDeskMode();
    await window.toggleFocusAmbient();

    expect($('early-end-confirm')).toBeNull();
    expect($('result-picker')).toBeNull();
    expect($('skip-confirm')).toBeNull();
    expect($('focus-pause-btn').textContent).toBe('');
    expect($('focus-pip').classList.contains('hidden')).toBe(true);
    expect(ambient.start).not.toHaveBeenCalled();
    expect(mockSubmit).not.toHaveBeenCalled();
  });

  it('asks for no motion permission and adds no sensor listener on desk mode', async () => {
    const requestPermission = vi.fn(async () => 'granted');
    window.DeviceOrientationEvent = Object.assign(function DeviceOrientationEvent() {}, { requestPermission });
    const added = vi.spyOn(window, 'addEventListener');
    try {
      await window.toggleFocusDeskMode();
      expect(requestPermission).not.toHaveBeenCalled();
      expect(added.mock.calls.filter(([type]) => type === 'deviceorientation')).toEqual([]);
    } finally {
      added.mockRestore();
      delete window.DeviceOrientationEvent;
    }
  });
});

describe('the microphone', () => {
  it('shows no error for a request that was cancelled before it failed', async () => {
    let fail;
    ambient.start = vi.fn(() => new Promise((_resolve, reject) => { fail = reject; }));
    window.startFocus('t1');
    $('focus-ambient-btn').click();
    expect($('focus-ambient-status').textContent).toBe('等待麥克風權限…');

    $('focus-ambient-btn').click();   // cancel while the prompt is open
    fail(new Error('NotAllowedError'));
    await flush();
    expect($('focus-ambient-status').textContent).toBe('');
    expect($('focus-ambient-btn').getAttribute('aria-pressed')).toBe('false');
  });

  it('stays on when the page becomes visible again', async () => {
    window.startFocus('t1');
    $('focus-ambient-btn').click();
    await flush();
    document.dispatchEvent(new Event('visibilitychange'));   // jsdom: document.hidden is false
    expect(ambient.stop).not.toHaveBeenCalled();
    expect($('focus-ambient-btn').getAttribute('aria-pressed')).toBe('true');
  });
});

describe('a task without an emoji', () => {
  it('shows 🎯 in the focus view and when minimised', () => {
    mockState.tasks = [task({ emoji: undefined })];
    window.startFocus('t1');
    expect($('focus-task-emoji').textContent).toBe('🎯');

    window.minimizeFocus();
    expect($('focus-pip-emoji').textContent).toBe('🎯');
    expect($('focus-pip').classList.contains('hidden')).toBe(false);
  });
});
