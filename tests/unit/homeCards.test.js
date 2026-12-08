// @vitest-environment jsdom
/**
 * homeCards.test.js — 首頁卡片的內容（TEST-047）
 * 環境：jsdom
 *
 * home.test.js 測首頁的區塊與點擊；這裡測卡片上顯示的內容：任務卡片與計劃
 * 卡片依任務類型顯示的 XP／回能／娛樂、價值與性質徽章、圖示、今天的次數；
 * 任務細節的統計（排除無效紀錄、平均時長、上次完成、標籤信心的顏色）、
 * 難度與阻力、成功標準與原因（跳脫）、關閉；統計列的精力顏色、有效日條件、
 * 保護卡。mock 與 home.test.js 相同。
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHome } from '../../pwa/js/pages/home.js';
import { calcDailyStats, previewBaseXP } from '../../pwa/js/engine.js';
import { storage } from '../../pwa/js/storage.js';
import { orbitWindowRuntimeDestroyer } from '../../pwa/js/personalSpace/v2/runtime/pixiSceneRuntime.js';

// ─── Module mocks ─────────────────────────────────────────────────────────────

const TODAY = '2026-04-11';

const mockState = vi.hoisted(() => ({
  user:      null,
  tasks:     [],
  sessions:  [],
  energy:    null,
  dailyPlan: [],
}));

vi.mock('../../pwa/js/supabase.js', () => ({
  supabase: {
    auth: {
      getSession:        vi.fn(() => Promise.resolve({ data: { session: null } })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
      single: vi.fn(() => Promise.resolve({ data: null, error: null })),
    })),
  },
}));

vi.mock('../../pwa/js/storage.js', () => ({
  storage: { isProUser: vi.fn(() => false), isTrialUser: vi.fn(() => false) },
  db: {},
}));

vi.mock('../../pwa/js/state.js', () => ({ state: mockState }));

vi.mock('../../pwa/js/utils.js', async (importOriginal) => ({
  ...(await importOriginal()),
  today:          () => '2026-04-11',
  effectiveToday: () => '2026-04-11',
  formatTime:     () => '10:00',
  sortSessionsNewestFirst: sessions => [...sessions].sort(
    (a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt)
  ),
}));

vi.mock('../../pwa/js/engine.js', async (importOriginal) => ({
  ...(await importOriginal()),
  calcDailyStats: vi.fn(),
  reorderTasks: vi.fn(tasks => tasks),
}));

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeTask(overrides = {}) {
  return {
    id:          'task-1',
    name:        '深度學習',
    category:    'instant',
    impactType:  'task',
    taskNature:  'growth',
    value:       'A',
    difficulty:  0.7,
    resistance:  1.2,
    emoji:       '🧠',
    iconImg:     null,
    ...overrides,
  };
}

/** A session completed at local noon of `date` (the same day in every time zone). */
function makeSession(id, taskId, date, overrides = {}) {
  const [y, m, d] = date.split('-').map(Number);
  return {
    id,
    taskId,
    taskName:        '紀錄',
    date,
    completedAt:     new Date(y, m - 1, d, 12).toISOString(),
    durationMinutes: 0,
    result:          'complete',
    finalXP:         0,
    impactType:      'task',
    value:           'A',
    ...overrides,
  };
}

let container;
let cleanup;

function render() {
  container = document.createElement('div');
  document.body.appendChild(container);
  cleanup = renderHome(container);
  return container;
}

const card     = id => container.querySelector(`.task-card[data-task-id="${id}"]`);
const planCard = id => container.querySelector(`.plan-card[data-task-id="${id}"]`);

function openDetail(task) {
  mockState.tasks = [task];
  render();
  card(task.id).querySelector('.task-icon-wrap').click();
  return document.body.querySelector('.task-detail-box').closest('.modal-overlay');
}

/** The detail grid as { label: value }. */
function detailCells(modal) {
  return Object.fromEntries([...modal.querySelectorAll('.task-detail-cell')].map(cell => [
    cell.querySelector('.task-detail-lbl').textContent,
    cell.querySelector('.task-detail-val'),
  ]));
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mockState.user      = { id: 'owner-cards', name: 'Tester', totalXP: 0, streakDays: 3 };
  mockState.tasks     = [];
  mockState.sessions  = [];
  mockState.energy    = { currentEnergy: 80, maxEnergy: 100, lastResetDate: TODAY };
  mockState.dailyPlan = [];
  vi.mocked(calcDailyStats).mockReturnValue({
    productiveXP: 0, hasASTask: false, entertainmentMinutes: 0, isEffectiveDay: false,
  });
  vi.mocked(storage.isProUser).mockReturnValue(false);

  window.completeInstant     = vi.fn();
  window.startFocus          = vi.fn();
  window.deleteSession       = vi.fn();
  window.addToDailyPlan      = vi.fn();
  window.removeFromDailyPlan = vi.fn();
  window.navigate            = vi.fn();
});

afterEach(() => {
  cleanup?.();
  cleanup = null;
  // The page's cleanup schedules the scene runtime's destruction in 0 ms; do it
  // now so no timer outlives the test (#359 review P3-4).
  orbitWindowRuntimeDestroyer.destroyNow();
  document.body.innerHTML = '';
});

// ─── Task cards ───────────────────────────────────────────────────────────────

describe('任務卡片', () => {
  it('有價值的任務顯示基礎 XP（專注任務加上「+」與「▶ 專注」）；恢復型顯示「回能」；娛樂型與 D 級顯示「娛樂」', () => {
    mockState.tasks = [
      makeTask({ id: 'instant-a' }),
      makeTask({ id: 'focus-s', category: 'focus', value: 'S', difficulty: 1, resistance: 1.4 }),
      makeTask({ id: 'rec', impactType: 'recovery', taskNature: 'recovery', value: 'B' }),
      makeTask({ id: 'ent', impactType: 'entertainment', taskNature: 'entertainment', value: 'D' }),
      makeTask({ id: 'maint-d', taskNature: 'maintenance', value: 'D' }),
    ];
    render();

    const label = id => card(id).querySelector('.task-xp-label').textContent;
    expect(label('instant-a')).toBe(`+${previewBaseXP('A', 0.7, 1.2)} XP`);
    expect(label('focus-s')).toBe(`+${previewBaseXP('S', 1, 1.4)}+ XP`);
    expect(previewBaseXP('S', 1, 1.4)).toBeGreaterThan(0);
    expect(label('rec')).toBe('回能');
    expect(label('ent')).toBe('娛樂');
    expect(label('maint-d')).toBe('娛樂');

    expect(card('focus-s').querySelector('.focus-btn-label').textContent).toBe('▶ 專注');
    expect(card('focus-s').classList.contains('task-card-focus')).toBe(true);
    expect(card('instant-a').querySelector('.focus-btn-label')).toBeNull();
    expect(card('instant-a').classList.contains('task-card-instant')).toBe(true);
  });

  it('在計劃中的任務顯示 📋，不顯示「▶ 專注」', () => {
    mockState.tasks = [makeTask({ id: 'focus-a', category: 'focus' })];
    mockState.dailyPlan = ['focus-a'];
    render();

    expect(card('focus-a').classList.contains('task-card-in-plan')).toBe(true);
    expect(card('focus-a').querySelector('.plan-indicator')).not.toBeNull();
    expect(card('focus-a').querySelector('.focus-btn-label')).toBeNull();
  });

  it('價值徽章：S／A／B 顯示等級，D 與不認得的價值不顯示；性質顯示中文', () => {
    mockState.tasks = [
      makeTask({ id: 's', value: 'S' }),
      makeTask({ id: 'a', value: 'A', taskNature: 'recovery' }),
      makeTask({ id: 'b', value: 'B', taskNature: 'obligation' }),
      makeTask({ id: 'e', value: 'B', taskNature: 'entertainment' }),
      makeTask({ id: 'd', value: 'D', taskNature: 'maintenance' }),
      makeTask({ id: 'x', value: 'X' }),
    ];
    render();

    const valueBadges = id => [...card(id).querySelectorAll('.task-badges .badge:not(.badge-nature)')]
      .map(badge => [badge.className, badge.textContent]);
    expect(valueBadges('s')).toEqual([['badge badge-s', 'S級']]);
    // #359 review P3-2: A as well.
    expect(valueBadges('a')).toEqual([['badge badge-a', 'A級']]);
    expect(valueBadges('b')).toEqual([['badge badge-b', 'B級']]);
    expect(valueBadges('d')).toEqual([]);
    expect(valueBadges('x')).toEqual([]);

    const nature = id => card(id).querySelector('.badge-nature').textContent;
    expect(nature('s')).toBe('成長');
    expect(nature('a')).toBe('恢復');
    expect(nature('b')).toBe('必要');
    expect(nature('e')).toBe('娛樂');
    expect(nature('d')).toBe('維持');
  });

  it('左邊的色條跟著影響類型，不認得的類型用主色', () => {
    mockState.tasks = [
      makeTask({ id: 'task' }),
      makeTask({ id: 'rec', impactType: 'recovery', taskNature: 'recovery' }),
      makeTask({ id: 'ent', impactType: 'entertainment', taskNature: 'entertainment', value: 'D' }),
      makeTask({ id: 'other', impactType: 'mystery' }),
    ];
    render();

    const accent = id => card(id).getAttribute('style');
    expect(accent('task')).toContain('--task-accent:var(--primary)');
    expect(accent('rec')).toContain('--task-accent:#10b981');
    expect(accent('ent')).toContain('--task-accent:#8b5cf6');
    expect(accent('other')).toContain('--task-accent:var(--primary)');
  });

  it('圖示：有圖片時顯示圖片（網址整段留在 src 裡），沒有 emoji 時用 🎯；自訂任務加上 task-icon-custom', () => {
    const iconImg = 'data:image/png;base64,AAAA" onerror="alert(1)';
    mockState.tasks = [
      makeTask({ id: 'img', iconImg, isDefault: false }),
      makeTask({ id: 'plain', emoji: '' }),
      makeTask({ id: 'builtin', isDefault: true }),
    ];
    render();

    const img = card('img').querySelector('img.task-icon-img');
    expect(img.getAttribute('src')).toBe(iconImg);
    expect(img.hasAttribute('onerror')).toBe(false);
    expect(card('img').querySelector('.task-emoji')).toBeNull();
    expect(card('img').querySelector('.task-icon-wrap').classList.contains('task-icon-custom')).toBe(true);

    expect(card('plain').querySelector('.task-emoji').textContent).toBe('🎯');
    expect(card('plain').querySelector('.task-icon-wrap').classList.contains('task-icon-custom')).toBe(false);
    expect(card('builtin').querySelector('.task-icon-wrap').classList.contains('task-icon-custom')).toBe(false);
  });

  it('名稱以文字顯示', () => {
    mockState.tasks = [makeTask({ id: 'name', name: '<b>讀書</b> & 寫字' })];
    render();

    expect(card('name').querySelector('.task-name').textContent).toBe('<b>讀書</b> & 寫字');
    expect(card('name').querySelector('.task-name b')).toBeNull();
  });

  it('只算今天的次數；沒有完成過時沒有次數', () => {
    mockState.tasks = [makeTask({ id: 'counted' }), makeTask({ id: 'never' })];
    mockState.sessions = [
      makeSession('s1', 'counted', TODAY),
      makeSession('s2', 'counted', TODAY),
      makeSession('s3', 'counted', '2026-04-10'),
    ];
    render();

    expect(card('counted').querySelector('.count-badge').textContent).toBe('2');
    expect(card('never').querySelector('.count-badge')).toBeNull();
  });

  it('不屬於任何區塊的性質（舊資料）不顯示卡片', () => {
    mockState.tasks = [makeTask({ id: 'legacy', taskNature: 'unknown' })];
    render();

    expect(card('legacy')).toBeNull();
    // There is a task, so no first-task hint either.
    expect(container.textContent).not.toContain('前往設定新增你的第一個任務');
  });
});

// ─── Plan cards ───────────────────────────────────────────────────────────────

describe('計劃卡片', () => {
  it('有價值的任務顯示 XP（專注任務加上「· 專注」）；恢復型顯示「回能」；娛樂型與 D 級不顯示', () => {
    mockState.tasks = [
      makeTask({ id: 'instant-a' }),
      makeTask({ id: 'focus-a', category: 'focus' }),
      makeTask({ id: 'rec', impactType: 'recovery', taskNature: 'recovery', value: 'D' }),
      makeTask({ id: 'ent', impactType: 'entertainment', taskNature: 'entertainment', value: 'D' }),
      makeTask({ id: 'maint-d', taskNature: 'maintenance', value: 'D' }),
    ];
    mockState.dailyPlan = ['instant-a', 'focus-a', 'rec', 'ent', 'maint-d'];
    render();

    const xp = id => planCard(id).querySelector('.plan-task-xp')?.textContent ?? null;
    const base = previewBaseXP('A', 0.7, 1.2);
    expect(xp('instant-a')).toBe(`+${base} XP`);
    expect(xp('focus-a')).toBe(`+${base}+ XP · 專注`);
    expect(xp('rec')).toBe('回能');
    expect(xp('ent')).toBeNull();
    expect(xp('maint-d')).toBeNull();
  });

  it('依計劃的順序；找不到的任務（已刪除）略過', () => {
    mockState.tasks = [makeTask({ id: 'a', name: '甲' }), makeTask({ id: 'b', name: '乙' })];
    mockState.dailyPlan = ['b', 'deleted', 'a'];
    render();

    expect([...container.querySelectorAll('.plan-card')].map(el => el.dataset.taskId)).toEqual(['b', 'a']);
    expect(container.querySelector('.plan-empty')).toBeNull();
  });

  it('計劃裡的任務都已刪除時顯示空的提示', () => {
    mockState.tasks = [makeTask({ id: 'a' })];
    mockState.dailyPlan = ['deleted'];
    render();

    expect(container.querySelector('.plan-card')).toBeNull();
    expect(container.querySelector('.plan-empty')).not.toBeNull();
  });

  it('今天完成過：加上完成的樣式與次數；沒有時兩者都沒有', () => {
    mockState.tasks = [makeTask({ id: 'done' }), makeTask({ id: 'todo' })];
    mockState.dailyPlan = ['done', 'todo'];
    mockState.sessions = [makeSession('s1', 'done', TODAY), makeSession('s2', 'todo', '2026-04-10')];
    render();

    expect(planCard('done').classList.contains('plan-card-done')).toBe(true);
    expect(planCard('done').querySelector('.plan-count-badge').textContent).toBe('1');
    expect(planCard('todo').classList.contains('plan-card-done')).toBe(false);
    expect(planCard('todo').querySelector('.plan-count-badge')).toBeNull();
  });

  it('圖示：有圖片時顯示圖片，沒有 emoji 時用 🎯；名稱以文字顯示', () => {
    mockState.tasks = [
      makeTask({ id: 'img', iconImg: 'data:image/png;base64,BBBB' }),
      makeTask({ id: 'plain', emoji: undefined, name: '<i>散步</i>' }),
      makeTask({ id: 'blank', emoji: '' }),
    ];
    mockState.dailyPlan = ['img', 'plain', 'blank'];
    render();

    expect(planCard('img').querySelector('img.plan-icon-img').getAttribute('src')).toBe('data:image/png;base64,BBBB');
    expect(planCard('plain').querySelector('.plan-task-emoji').textContent.trim()).toBe('🎯');
    // #359 review P3-2: an empty emoji too, not only a missing one.
    expect(planCard('blank').querySelector('.plan-task-emoji').textContent.trim()).toBe('🎯');
    expect(planCard('plain').querySelector('.plan-task-name').textContent).toBe('<i>散步</i>');
  });
});

// ─── Task detail ──────────────────────────────────────────────────────────────

describe('任務細節', () => {
  it('完成次數與平均時長不算無效的紀錄與其他任務的；上次完成是最新的一筆', () => {
    mockState.sessions = [
      makeSession('s1', 'detail', '2026-04-05', { durationMinutes: 20 }),
      makeSession('s2', 'detail', '2026-04-09', { durationMinutes: 25 }),
      makeSession('s3', 'detail', '2026-04-10', { durationMinutes: 90, result: 'invalid' }),
      makeSession('s4', 'other',  TODAY,        { durationMinutes: 60 }),
      makeSession('s5', 'detail', '2026-04-07', { durationMinutes: undefined }),
    ];
    const modal = openDetail(makeTask({ id: 'detail' }));
    const cells = detailCells(modal);

    expect(cells['完成次數'].textContent).toBe('3');
    // (20 + 25 + 0) / 3 = 15
    expect(cells['平均時長'].textContent).toBe('15 分');
    const newest = new Date(2026, 3, 9, 12).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' });
    expect(cells['上次完成'].textContent).toBe(newest);
  });

  it('平均時長四捨五入', () => {
    mockState.sessions = [
      makeSession('s1', 'detail', '2026-04-05', { durationMinutes: 20 }),
      makeSession('s2', 'detail', '2026-04-06', { durationMinutes: 25 }),
    ];
    let cells = detailCells(openDetail(makeTask({ id: 'detail' })));
    expect(cells['平均時長'].textContent).toBe('23 分');   // 22.5

    // #359 review P3-2: and down (20.33), so rounding up is not enough.
    cleanup();
    document.body.innerHTML = '';
    mockState.sessions.push(makeSession('s3', 'detail', '2026-04-07', { durationMinutes: 16 }));
    cells = detailCells(openDetail(makeTask({ id: 'detail' })));
    expect(cells['平均時長'].textContent).toBe('20 分');
  });

  it('沒有完成過：0 次，平均時長與上次完成顯示「—」', () => {
    mockState.sessions = [makeSession('s1', 'detail', TODAY, { result: 'invalid', durationMinutes: 30 })];
    const cells = detailCells(openDetail(makeTask({ id: 'detail' })));

    expect(cells['完成次數'].textContent).toBe('0');
    expect(cells['平均時長'].textContent).toBe('—');
    expect(cells['上次完成'].textContent).toBe('—');
  });

  it.each([
    [undefined, '100%', '#10b981'],
    [80,        '80%',  '#10b981'],
    [79,        '79%',  '#f59e0b'],
    [60,        '60%',  '#f59e0b'],
    [59,        '59%',  '#ef4444'],
    [0,         '0%',   '#ef4444'],
  ])('標籤信心 %s → %s，顏色 %s', (valueConfidence, text, color) => {
    const cells = detailCells(openDetail(makeTask({ id: 'detail', valueConfidence })));

    expect(cells['標籤信心'].textContent).toBe(text);
    expect(cells['標籤信心'].getAttribute('style')).toBe(`color:${color}`);
  });

  it.each([
    [0.4, '1.4', '低', '高'],
    [0.7, 1.2,   '中', '中'],   // makeTask's own values (#359 review P3-2)
    [1,   1,     '高', '低'],
    ['1.0', '1.0', '高', '低'],
    [0.5, 1.3,   '—', '—'],
    [undefined, undefined, '—', '—'],
  ])('難度 %s、阻力 %s → %s、%s', (difficulty, resistance, diffLabel, resLabel) => {
    const cells = detailCells(openDetail(makeTask({ id: 'detail', difficulty, resistance })));

    expect(cells['難度'].textContent).toBe(diffLabel);
    expect(cells['阻力'].textContent).toBe(resLabel);
  });

  it('徽章：價值等級、性質、專注；D 級沒有等級', () => {
    let modal = openDetail(makeTask({ id: 'focus-s', value: 'S', category: 'focus', taskNature: 'growth' }));
    let badges = [...modal.querySelectorAll('.task-detail-hero .badge')].map(badge => badge.textContent);
    expect(badges).toEqual(['S級', '成長', '專注']);

    cleanup();
    document.body.innerHTML = '';
    modal = openDetail(makeTask({ id: 'rest', value: 'D', taskNature: 'maintenance' }));
    badges = [...modal.querySelectorAll('.task-detail-hero .badge')].map(badge => badge.textContent);
    expect(badges).toEqual(['維持']);
  });

  it('成功標準與任務原因以文字顯示；沒有時沒有這兩段', () => {
    let modal = openDetail(makeTask({
      id: 'detail',
      name: '<b>寫</b>',
      successCriteria: '<img src=x onerror=alert(1)>完成一章',
      reason: '<script>x</script>為了考試',
    }));
    const sections = [...modal.querySelectorAll('.task-detail-section')].map(section => [
      section.querySelector('.task-detail-lbl').textContent,
      section.querySelector('.task-detail-text').textContent,
    ]);
    expect(sections).toEqual([
      ['成功標準', '<img src=x onerror=alert(1)>完成一章'],
      ['任務原因', '<script>x</script>為了考試'],
    ]);
    expect(modal.querySelector('img, script, b')).toBeNull();
    expect(modal.querySelector('.task-detail-name').textContent).toBe('<b>寫</b>');

    cleanup();
    document.body.innerHTML = '';
    modal = openDetail(makeTask({ id: 'plain' }));
    expect(modal.querySelector('.task-detail-section')).toBeNull();
  });

  it('圖示：有圖片時顯示圖片，否則 emoji，沒有 emoji 時用 🎯', () => {
    let modal = openDetail(makeTask({ id: 'img', iconImg: 'data:image/png;base64,CCCC' }));
    expect(modal.querySelector('.task-detail-hero img').getAttribute('src')).toBe('data:image/png;base64,CCCC');

    cleanup();
    document.body.innerHTML = '';
    modal = openDetail(makeTask({ id: 'plain', emoji: '' }));
    expect(modal.querySelector('.task-detail-hero img')).toBeNull();
    expect(modal.querySelector('.task-detail-hero > span').textContent).toBe('🎯');
  });

  it('按 ✕ 或外面關閉，點在框裡不關閉', () => {
    let modal = openDetail(makeTask({ id: 'detail' }));
    modal.querySelector('.task-detail-box').click();
    expect(modal.isConnected).toBe(true);
    modal.querySelector('.modal-close-btn').click();
    expect(modal.isConnected).toBe(false);

    card('detail').querySelector('.task-icon-wrap').click();
    modal = document.body.querySelector('.task-detail-box').closest('.modal-overlay');
    modal.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    expect(modal.isConnected).toBe(false);
  });

  it('點圖示不會把任務加入計劃', () => {
    openDetail(makeTask({ id: 'detail' }));

    expect(window.addToDailyPlan).not.toHaveBeenCalled();
  });
});

// ─── Stats bar ────────────────────────────────────────────────────────────────

describe('統計列', () => {
  const energyPill = () => container.querySelector('.stat-pill.energy-high, .stat-pill.energy-mid, .stat-pill.energy-low');

  it.each([
    [100, 100, 'energy-high'],
    [60,  100, 'energy-high'],
    [59,  100, 'energy-mid'],
    [30,  100, 'energy-mid'],
    [29,  100, 'energy-low'],
    [0,   100, 'energy-low'],
    [119, 200, 'energy-high'],  // 59.5% rounds to 60%
    [297, 500, 'energy-mid'],   // 59.4% rounds to 59% (#359 review P3-2)
    [58,  200, 'energy-low'],   // 29%
  ])('精力 %s／%s → %s', (currentEnergy, maxEnergy, expected) => {
    mockState.energy = { currentEnergy, maxEnergy, lastResetDate: TODAY };
    render();

    expect(container.querySelectorAll('.stats-bar .energy-high, .stats-bar .energy-mid, .stats-bar .energy-low')).toHaveLength(1);
    expect(energyPill().classList.contains(expected)).toBe(true);
    expect(energyPill().querySelector('.stat-pill-val').textContent).toBe(String(currentEnergy));
  });

  it.each([
    [{ productiveXP: 50, hasASTask: true,  entertainmentMinutes: 120 }, '今日有效 🔥'],
    [{ productiveXP: 49, hasASTask: true,  entertainmentMinutes: 0   }, '未達有效日 (+A/S任務 +娛樂合理)'],
    [{ productiveXP: 80, hasASTask: false, entertainmentMinutes: 121 }, '未達有效日 (+成長XP)'],
    [{ productiveXP: 0,  hasASTask: false, entertainmentMinutes: 200 }, '未達有效日 ()'],
  ])('有效日 %o → %s', (stats, text) => {
    vi.mocked(calcDailyStats).mockReturnValue({ ...stats, isEffectiveDay: false });
    render();

    expect(container.querySelector('.effective-row').textContent.trim()).toBe(text);
    expect(container.querySelector('.effective-row .streak-ok') !== null).toBe(text === '今日有效 🔥');
  });

  it('成長 XP、連勝、娛樂分鐘數；沒有連勝時是 0', () => {
    vi.mocked(calcDailyStats).mockReturnValue({
      productiveXP: 42, hasASTask: false, entertainmentMinutes: 35, isEffectiveDay: false,
    });
    mockState.user = { id: 'owner-cards', name: 'Tester', totalXP: 0 };
    render();

    const values = [...container.querySelectorAll('.stats-bar .stat-pill')].map(pill => [
      pill.querySelector('.stat-pill-lbl').textContent,
      pill.querySelector('.stat-pill-val').textContent,
    ]);
    expect(values).toEqual([['成長XP', '42'], ['連勝', '0'], ['精力', '80'], ['娛樂', '35m']]);
  });

  it('保護卡：顯示張數（沒有時 0）；不是 Pro 時加上鎖住的樣式', () => {
    mockState.user = { id: 'owner-cards', name: 'Tester', streakDays: 4, streakShieldCount: 2 };
    render();
    const shield = () => container.querySelector('.stat-pill-shield');
    expect(shield().textContent).toBe('🛡2');
    expect(shield().classList.contains('stat-pill-shield-locked')).toBe(true);

    cleanup();
    document.body.innerHTML = '';
    vi.mocked(storage.isProUser).mockReturnValue(true);
    mockState.user = { id: 'owner-cards', name: 'Tester', streakDays: 4 };
    render();
    expect(shield().textContent).toBe('🛡0');
    expect(shield().classList.contains('stat-pill-shield-locked')).toBe(false);
  });
});
