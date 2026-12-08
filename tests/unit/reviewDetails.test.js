// @vitest-environment jsdom
/**
 * reviewDetails.test.js — 週回顧頁的內容（TEST-048）
 * 環境：jsdom
 *
 * review.test.js 以今天的日期測區塊與切換；這裡把有效日固定在 2026-01-14
 * （週三），測週視圖的每日長條、價值分佈、時間分佈、最常完成、待校準的
 * 排序與門檻，月視圖跨年的切換、日曆的點、本月最常完成、免費版的鎖定。
 * 標籤可信度（calcValueConfidence，看 Date.now()）以每個任務指定的值 mock；
 * calcDailyStats 用真的。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const TODAY = '2026-01-14';

const mockState = vi.hoisted(() => ({ user: null, tasks: [], sessions: [] }));
const mockStorage = vi.hoisted(() => ({ isProUser: vi.fn(() => true) }));
const confidence = vi.hoisted(() => ({ byTask: {} }));
const proNav = vi.hoisted(() => ({ goToProCard: vi.fn() }));
const effectiveToday = vi.hoisted(() => vi.fn(() => '2026-01-14'));

vi.mock('../../pwa/js/state.js',   () => ({ state: mockState }));
vi.mock('../../pwa/js/storage.js', () => ({ storage: mockStorage, db: {} }));
vi.mock('../../pwa/js/ui/proNav.js', () => proNav);
vi.mock('../../pwa/js/utils.js', async (importOriginal) => ({
  ...(await importOriginal()),
  effectiveToday,
}));
vi.mock('../../pwa/js/engine.js', async (importOriginal) => ({
  ...(await importOriginal()),
  calcValueConfidence: task => confidence.byTask[task.id] ?? 100,
}));

const { renderReview } = await import('../../pwa/js/pages/review.js');

// ─── Helpers ──────────────────────────────────────────────────────────────────

let seq = 0;
function session(date, overrides = {}) {
  seq += 1;
  return {
    id: `s${seq}`,
    taskId: 'task',
    taskName: '任務',
    date,
    completedAt: `${date}T04:00:00.000Z`,
    result: 'complete',
    finalXP: 0,
    durationMinutes: 0,
    impactType: 'task',
    value: 'B',
    isProductiveXP: false,
    ...overrides,
  };
}

/** A productive session worth `xp`. */
const productive = (date, xp, overrides = {}) =>
  session(date, { finalXP: xp, isProductiveXP: true, ...overrides });

let container;

function render() {
  renderReview(container);
  return container;
}

function showMonth() {
  window._reviewSetMode('month');
  return container;
}

const monthLabel = () => container.querySelector('.month-nav-label').textContent;

/** Back to January 2026 and the week view (the module keeps both). */
function resetView() {
  window._reviewSetMode('month');
  for (let i = 0; i < 48; i++) {
    const [, year, month] = /(\d+)年(\d+)月/.exec(monthLabel());
    const shown = Number(year) * 12 + Number(month) - 1;
    const target = 2026 * 12;
    if (shown === target) break;
    if (shown < target) window._reviewNextMonth();
    else window._reviewPrevMonth();
  }
  window._reviewSetMode('week');
}

beforeEach(() => {
  seq = 0;
  mockState.user = { id: 'owner-review', name: 'Tester', streakDays: 6, newDayHour: 5 };
  mockState.tasks = [];
  mockState.sessions = [];
  confidence.byTask = {};
  mockStorage.isProUser.mockReturnValue(true);
  proNav.goToProCard.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  render();
  resetView();
});

afterEach(() => {
  container.remove();
});

// ─── Week view ────────────────────────────────────────────────────────────────

describe('週視圖：每日長條', () => {
  it('七天從 01-08 到今天，高度以最多的一天為 100%；有效日、部分、沒有的樣式與點', () => {
    mockState.sessions = [
      // 01-14: effective (XP ≥ 50, an A task, entertainment ≤ 120)
      productive(TODAY, 80, { value: 'A' }),
      // 01-12: partial (XP but no A/S task)
      productive('2026-01-12', 40),
      // 01-09 and 01-10: 31.25% and 37.5% of the best day (#364 review P3-2)
      productive('2026-01-09', 25),
      productive('2026-01-10', 30),
      // 01-07: outside the week
      productive('2026-01-07', 500, { value: 'S' }),
    ];
    render();

    const bars = [...container.querySelectorAll('.bar-col')];
    expect(bars).toHaveLength(7);
    const fills = bars.map(bar => bar.querySelector('.bar-fill'));
    expect(fills.map(fill => fill.getAttribute('style'))).toEqual([
      'height:0%', 'height:31%', 'height:38%', 'height:0%', 'height:50%', 'height:0%', 'height:100%',
    ]);
    expect(fills[6].classList.contains('bar-effective')).toBe(true);
    expect(fills[4].classList.contains('bar-partial')).toBe(true);
    expect(fills[0].classList.contains('bar-empty')).toBe(true);
    expect(bars.map(bar => bar.querySelector('.bar-val').textContent)).toEqual(['', '25', '30', '', '40', '', '80']);
    expect(bars.map(bar => bar.querySelector('.bar-dot').classList.contains('dot-on'))).toEqual([
      false, false, false, false, false, false, true,
    ]);
    // 2026-01-08 is a Thursday.
    expect(bars[0].querySelector('.bar-label').textContent)
      .toBe(new Date('2026-01-08T00:00:00').toLocaleDateString('zh-TW', { weekday: 'short' }));

    const stats = [...container.querySelectorAll('.review-summary .review-stat-val')].map(el => el.textContent);
    expect(stats).toEqual(['175', '1 / 7', '6']);
  });

  it('有效日以使用者的換日時間算，沒有設定時是 5 點', () => {
    effectiveToday.mockClear();
    mockState.user = { id: 'owner-review', name: 'Tester', newDayHour: 3 };
    render();
    expect(effectiveToday).toHaveBeenCalledWith(3);

    effectiveToday.mockClear();
    mockState.user = { id: 'owner-review', name: 'Tester' };
    render();
    expect(effectiveToday).toHaveBeenCalled();
    expect(effectiveToday.mock.calls.every(([hour]) => hour === 5)).toBe(true);
  });

  it('沒有連勝時顯示 0；沒有成長 XP 的一週，長條都是 0%', () => {
    mockState.user = { id: 'owner-review', name: 'Tester' };
    render();

    expect(container.querySelectorAll('.review-summary .review-stat-val')[2].textContent).toBe('0');
    // The highest day counts as at least 1 XP, so no division by zero (#364 review P3-2).
    expect([...container.querySelectorAll('.bar-fill')].map(fill => fill.getAttribute('style')))
      .toEqual(Array(7).fill('height:0%'));
  });
});

describe('週視圖：任務價值分佈', () => {
  const dist = () => [...container.querySelectorAll('.dist-row')].map(row => [
    row.querySelector('.dist-label').textContent,
    row.querySelector('.dist-pct').textContent,
    row.querySelector('.dist-bar-fill').getAttribute('style'),
  ]);

  it('只算本週有成長 XP 的紀錄；沒有價值的算 B', () => {
    mockState.sessions = [
      productive(TODAY, 100, { value: 'S' }),
      productive('2026-01-10', 60, { value: 'A' }),
      productive('2026-01-09', 40, { value: undefined }),
      session(TODAY, { finalXP: 999, value: 'S' }),               // no growth XP
      productive('2026-01-07', 999, { value: 'A' }),              // last week
    ];
    render();

    expect(dist()).toEqual([
      ['S級', '50%', 'width:50%'],
      ['A級', '30%', 'width:30%'],
      ['B級', '20%', 'width:20%'],
    ]);
  });

  it('百分比四捨五入（66.7% → 67%，33.3% → 33%）', () => {
    mockState.sessions = [
      productive(TODAY, 20, { value: 'S' }),
      productive('2026-01-10', 10, { value: 'A' }),
    ];
    render();

    expect(dist()).toEqual([
      ['S級', '67%', 'width:67%'],
      ['A級', '33%', 'width:33%'],
      ['B級', '0%', 'width:0%'],
    ]);
  });

  it('沒有成長 XP 時三列都是 0%（「本週尚無資料」不會出現）', () => {
    render();

    expect(dist().map(([label, pct]) => [label, pct])).toEqual([['S級', '0%'], ['A級', '0%'], ['B級', '0%']]);
    expect(container.textContent).not.toContain('本週尚無資料');
  });
});

describe('週視圖：時間分佈', () => {
  it('恢復與娛樂的分鐘數（沒有時長的算 0）、無效次數，只算本週', () => {
    mockState.sessions = [
      session(TODAY, { impactType: 'recovery', durationMinutes: 20 }),
      session('2026-01-09', { impactType: 'recovery', durationMinutes: undefined }),
      session('2026-01-08', { impactType: 'recovery', durationMinutes: 15 }),
      session('2026-01-07', { impactType: 'recovery', durationMinutes: 600 }),
      session(TODAY, { impactType: 'entertainment', durationMinutes: 45 }),
      session('2026-01-13', { impactType: 'entertainment', durationMinutes: undefined }),
      session(TODAY, { result: 'invalid' }),
      session('2026-01-11', { result: 'invalid' }),
      session('2026-01-07', { result: 'invalid' }),
    ];
    render();

    const values = [...container.querySelectorAll('.time-dist-item')].map(item => [
      item.querySelector('.time-dist-lbl').textContent,
      item.querySelector('.time-dist-val').textContent,
    ]);
    expect(values).toEqual([['恢復', '35m'], ['娛樂', '45m'], ['無效次數', '2']]);
  });
});

describe('週視圖：最常完成任務', () => {
  it('依次數排序、最多 5 個、不算無效的；名稱以文字顯示', () => {
    const times = (name, count, date = TODAY) =>
      Array.from({ length: count }, () => session(date, { taskName: name }));
    mockState.sessions = [
      ...times('一次', 1),
      ...times('<b>六次</b>', 6),
      ...times('三次', 3),
      ...times('兩次', 2),
      ...times('五次', 5),
      ...times('四次', 4),
      ...times('上週', 9, '2026-01-07'),
      ...Array.from({ length: 7 }, () => session(TODAY, { taskName: '無效', result: 'invalid' })),
    ];
    render();

    const rows = [...container.querySelectorAll('.top-task-row')].map(row => [
      row.querySelector('.top-task-name').textContent,
      row.querySelector('.top-task-count').textContent,
    ]);
    expect(rows).toEqual([
      ['<b>六次</b>', '6 次'],
      ['五次', '5 次'],
      ['四次', '4 次'],
      ['三次', '3 次'],
      ['兩次', '2 次'],
    ]);
    expect(container.querySelector('.top-task-name b')).toBeNull();
  });
});

describe('週視圖：待校準任務', () => {
  const rows = () => [...container.querySelectorAll('.calibrate-row')].map(row => [
    row.querySelector('.calibrate-name').textContent,
    row.querySelector('.calibrate-sub').textContent,
    row.querySelector('.calibrate-badge').className,
    row.querySelector('.calibrate-badge').textContent,
  ]);

  it('只看 A／S 級、可信度低於 80，由低到高；60 以上「需留意」，以下「建議校準」', () => {
    mockState.tasks = [
      { id: 'a79', name: 'A79', value: 'A', emoji: '📘' },
      { id: 's59', name: 'S59', value: 'S', emoji: '📗' },
      { id: 'a60', name: 'A60', value: 'A', emoji: '📙' },
      { id: 'a80', name: 'A80', value: 'A', emoji: '📕' },
      { id: 'b10', name: 'B10', value: 'B', emoji: '📓' },
    ];
    confidence.byTask = { a79: 79, s59: 59, a60: 60, a80: 80, b10: 10 };
    render();

    expect(rows()).toEqual([
      ['S59', '可信度 59', 'calibrate-badge conf-low', '建議校準'],
      ['A60', '可信度 60', 'calibrate-badge conf-warn', '需留意'],
      ['A79', '可信度 79', 'calibrate-badge conf-warn', '需留意'],
    ]);
    expect(container.textContent).not.toContain('所有任務標籤可信');
  });

  it('沒有 emoji（或是空字串）時用 🎯；名稱以文字顯示', () => {
    mockState.tasks = [{ id: 'x', name: '<i>寫</i>', value: 'S' }, { id: 'y', name: '讀', value: 'A', emoji: '' }];
    confidence.byTask = { x: 0, y: 10 };
    render();

    expect([...container.querySelectorAll('.calibrate-emoji')].map(el => el.textContent)).toEqual(['🎯', '🎯']);
    expect(container.querySelector('.calibrate-name').textContent).toBe('<i>寫</i>');
    expect(container.querySelector('.calibrate-name i')).toBeNull();
  });
});

// ─── Month view ───────────────────────────────────────────────────────────────

describe('月視圖：切換月份', () => {
  it('1 月往前是前一年的 12 月，12 月往後回到 1 月', () => {
    showMonth();
    expect(monthLabel()).toBe('2026年1月');
    expect(container.querySelector('[data-action="reviewNextMonth"]').disabled).toBe(true);

    window._reviewPrevMonth();
    expect(monthLabel()).toBe('2025年12月');
    expect(container.querySelector('[data-action="reviewNextMonth"]').disabled).toBe(false);

    window._reviewNextMonth();
    expect(monthLabel()).toBe('2026年1月');
  });

  it('12 月有 31 天，1 日是週一（前面沒有空格）', () => {
    showMonth();
    window._reviewPrevMonth();

    expect(container.querySelectorAll('.cal-cell:not(.cal-cell-empty)')).toHaveLength(31);
    expect(container.querySelectorAll('.cal-cell-empty')).toHaveLength(0);
  });

  it('免費版可以往前到 3 個月前（鎖定），不能再往前；鎖定時按鈕前往 Pro 方案', () => {
    mockStorage.isProUser.mockReturnValue(false);
    showMonth();
    window._reviewPrevMonth();   // 2025-12
    window._reviewPrevMonth();   // 2025-11
    expect(container.querySelector('.history-lock-card')).toBeNull();
    window._reviewPrevMonth();   // 2025-10: 3 months ago
    expect(monthLabel()).toBe('2025年10月');
    expect(container.querySelector('.history-lock-card')).not.toBeNull();
    expect(container.querySelector('.cal-grid')).toBeNull();

    window._reviewPrevMonth();
    expect(monthLabel()).toBe('2025年10月');

    container.querySelector('.history-lock-btn').click();
    expect(proNav.goToProCard).toHaveBeenCalledTimes(1);
  });

  it('Pro 可以看到更早的月份', () => {
    showMonth();
    for (let i = 0; i < 4; i++) window._reviewPrevMonth();

    expect(monthLabel()).toBe('2025年9月');
    expect(container.querySelector('.history-lock-card')).toBeNull();
    expect(container.querySelector('.cal-grid')).not.toBeNull();
  });
});

describe('月視圖：日曆與統計', () => {
  it('有效日、部分、沒有記錄、未來的點；成長 XP 只顯示在過去有 XP 的日子', () => {
    mockState.sessions = [
      productive('2026-01-05', 70, { value: 'S' }),   // effective
      productive('2026-01-06', 30),                   // partial
      productive('2026-01-08', 1),                    // partial, at the smallest XP
      productive(TODAY, 40),                          // today: past enough to show (#364 review P3-2)
      productive('2026-01-20', 90, { value: 'A' }),   // future
    ];
    showMonth();

    const cell = day => [...container.querySelectorAll('.cal-cell:not(.cal-cell-empty)')]
      .find(el => el.querySelector('.cal-day-num').textContent === String(day));
    const dot = day => [...cell(day).querySelector('.cal-dot').classList].find(cls => cls !== 'cal-dot');
    expect(dot(5)).toBe('cal-dot-effective');
    expect(dot(6)).toBe('cal-dot-partial');
    expect(dot(7)).toBe('cal-dot-empty');
    expect(dot(8)).toBe('cal-dot-partial');
    expect(dot(20)).toBe('cal-dot-future');
    expect(cell(5).querySelector('.cal-xp').textContent).toBe('70');
    expect(cell(6).querySelector('.cal-xp').textContent).toBe('30');
    expect(cell(20).querySelector('.cal-xp').textContent).toBe('');
    expect(cell(14).classList.contains('cal-cell-today')).toBe(true);
    expect(dot(14)).toBe('cal-dot-partial');
    expect(cell(14).querySelector('.cal-xp').textContent).toBe('40');
    expect(cell(14).querySelector('.cal-day-num').classList.contains('cal-today-num')).toBe(true);
    expect(container.querySelectorAll('.cal-today-num')).toHaveLength(1);
    // 2026-01-01 is a Thursday: three empty cells (Mon–Wed).
    expect(container.querySelectorAll('.cal-cell-empty')).toHaveLength(3);
  });

  it('本月成長 XP 只算本月；最長連勝跨過月底不算', () => {
    mockState.sessions = [
      productive('2025-12-31', 80, { value: 'A' }),
      productive('2026-01-01', 60, { value: 'A' }),
      productive('2026-01-02', 50, { value: 'S' }),
      productive('2026-01-05', 30),                   // XP but not effective (#364 review P3-2)
      productive('2026-02-01', 999, { value: 'A' }),
    ];
    showMonth();

    const stats = [...container.querySelectorAll('.review-summary .review-stat-val')].map(el => el.textContent);
    expect(stats).toEqual(['140', '2', '2']);
  });

  it('本月最常完成：依次數排序、最多 5 個、不算無效與其他月份', () => {
    const times = (name, count, date = '2026-01-03') =>
      Array.from({ length: count }, () => session(date, { taskName: name }));
    mockState.sessions = [
      ...times('一', 1), ...times('二', 2), ...times('三', 3), ...times('四', 4), ...times('五', 5), ...times('六', 6),
      ...times('上個月', 10, '2025-12-30'),
      ...Array.from({ length: 8 }, () => session('2026-01-04', { taskName: '無效', result: 'invalid' })),
    ];
    showMonth();

    const rows = [...container.querySelectorAll('.top-task-row')].map(row => row.querySelector('.top-task-name').textContent);
    expect(rows).toEqual(['六', '五', '四', '三', '二']);
  });

  it('沒有紀錄時顯示「本月尚無完成任務」', () => {
    mockState.sessions = [session('2026-01-03', { result: 'invalid' })];
    showMonth();

    expect(container.querySelector('.top-task-row')).toBeNull();
    expect(container.textContent).toContain('本月尚無完成任務');
  });
});
