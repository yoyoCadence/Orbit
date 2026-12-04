/**
 * @vitest-environment jsdom
 *
 * exportContent.test.js — what the CSV export and the growth report contain (TEST-033)
 *
 * exportWeeks.test.js covers the week labels and the file names' local dates,
 * exportPdf.test.js the CDN libraries and the picker's months. Here: the CSV's
 * rows (order, labels, fallbacks) and its escaping of commas, quotes and line
 * breaks; nothing to export; the report's numbers, Top 5, chart and detail
 * table, its escaping of names and titles, a long report over several pages;
 * and the picker (custom month, closing, failure).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockState = vi.hoisted(() => ({
  user: { name: 'Tester', totalXP: 120, streakDays: 2, titleTemplate: 'rpg' },
}));
vi.mock('../../pwa/js/state.js', () => ({ state: mockState }));
const fixture = vi.hoisted(() => ({ sessions: [] }));
vi.mock('../../pwa/js/storage.js', () => ({ storage: { getSessions: () => fixture.sessions } }));

const { exportSessionsCSV, showReportPicker } = await import('../../pwa/js/export.js');
const { getLevelInfo } = await import('../../pwa/js/leveling.js');

const flush = () => new Promise(resolve => { setTimeout(resolve, 0); });
const session = (date, overrides = {}) => ({
  id: `s-${date}-${Math.random().toString(36).slice(2)}`, date, taskName: '讀書', finalXP: 10,
  result: 'complete', value: 'A', ...overrides,
});

const realCreateObjectURL = window.URL.createObjectURL;
const realRevokeObjectURL = window.URL.revokeObjectURL;

let savedUser;
beforeEach(() => {
  document.body.innerHTML = '';
  window.showToast = vi.fn();
  savedUser = mockState.user;
  fixture.sessions = [];
});
afterEach(() => {
  mockState.user = savedUser;
  vi.restoreAllMocks();
  window.URL.createObjectURL = realCreateObjectURL;
  window.URL.revokeObjectURL = realRevokeObjectURL;
  delete window.html2canvas;
  delete window.jspdf;
});

// ─── CSV ────────────────────────────────────────────────────────────────────

describe('exportSessionsCSV', () => {
  /** Runs the export and returns the file's text (and what happened around it). */
  async function exportText() {
    let blob = null;
    window.URL.createObjectURL = vi.fn(b => { blob = b; return 'blob:csv'; });
    window.URL.revokeObjectURL = vi.fn();
    const click = vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    exportSessionsCSV();
    if (!blob) return { text: null, bom: false, click };
    // Blob.text() drops a BOM, so look at the bytes.
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const bom = bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF;
    return { text: new window.TextDecoder().decode(bytes.subarray(bom ? 3 : 0)), bom, click };
  }

  it('nothing to export: says so and downloads nothing', async () => {
    const { text, click } = await exportText();
    expect(window.showToast).toHaveBeenCalledWith('目前沒有打卡紀錄可匯出');
    expect(text).toBeNull();
    expect(click).not.toHaveBeenCalled();
  });

  it('a header row, then the Sessions by date (Excel-readable UTF-8), with labels for type, result and nature', async () => {
    fixture.sessions = [
      session('2026-07-18', { taskName: '寫作', result: 'partial', durationMinutes: 25, baseXP: 20, finalXP: 12, taskNature: 'growth', value: 'S' }),
      session('2026-07-17', { taskName: '喝水', result: 'instant', durationMinutes: 0, baseXP: 5, finalXP: 5, taskNature: 'maintenance', value: 'B' }),
    ];
    const { text, bom, click } = await exportText();
    expect(bom).toBe(true);
    expect(text.split('\n')).toEqual([
      '日期,任務名稱,類型,結果,時長（分鐘）,基礎XP,最終XP,性質,價值',
      '2026-07-17,喝水,即時,即時完成,0,5,5,維持,B',
      '2026-07-18,寫作,專注,部分完成,25,20,12,成長,S',
    ]);
    expect(click).toHaveBeenCalledTimes(1);
    expect(window.URL.revokeObjectURL).toHaveBeenCalledWith('blob:csv');
    expect(document.querySelector('a[download]')).toBeNull();          // taken out again
  });

  it('every result and nature label', async () => {
    const results = { complete: '完成', partial: '部分完成', skip: '略過', instant: '即時完成' };
    const natures = { growth: '成長', maintenance: '維持', obligation: '必要', recovery: '恢復', entertainment: '娛樂' };
    fixture.sessions = [
      ...Object.keys(results).map((result, i) => session(`2026-07-1${i}`, { result, taskNature: 'growth' })),
      ...Object.keys(natures).map((taskNature, i) => session(`2026-07-2${i}`, { result: 'complete', taskNature })),
    ];
    const { text } = await exportText();
    const rows = text.split('\n').slice(1).map(row => row.split(','));
    expect(rows.slice(0, 4).map(row => row[3])).toEqual(Object.values(results));
    expect(rows.slice(4).map(row => row[7])).toEqual(Object.values(natures));
  });

  it('unknown results and natures are written as they are; missing fields are empty (and sort first)', async () => {
    fixture.sessions = [
      session('2026-07-18', { result: 'invalid', taskNature: 'custom' }),
      { id: 'bare' },
    ];
    const { text } = await exportText();
    const [, first, second] = text.split('\n');
    expect(first).toBe(',,專注,,,,,,');
    expect(second).toBe('2026-07-18,讀書,專注,invalid,,,10,custom,A');
  });

  it('quotes a cell with a comma, a quote or a line break, doubling its quotes', async () => {
    fixture.sessions = [
      session('2026-07-17', { taskName: '讀書, 筆記' }),
      session('2026-07-18', { taskName: '他說 "好"' }),
      session('2026-07-19', { taskName: '第一行\n第二行' }),
    ];
    const { text } = await exportText();
    const body = text;
    expect(body).toContain('2026-07-17,"讀書, 筆記",');
    expect(body).toContain('2026-07-18,"他說 ""好""",');
    expect(body).toContain('2026-07-19,"第一行\n第二行",');
  });
});

// ─── PDF report ─────────────────────────────────────────────────────────────

describe('the growth report', () => {
  let captured;
  let pdf;
  let canvasHeight;
  let canvasWidth;

  beforeEach(() => {
    captured = null;
    canvasHeight = 100;
    canvasWidth = 100;
    pdf = { addImage: vi.fn(), addPage: vi.fn(), save: vi.fn() };
    window.html2canvas = vi.fn(element => {
      captured = element.cloneNode(true);
      return Promise.resolve({ width: canvasWidth, height: canvasHeight, toDataURL: () => 'data:image/jpeg;base64,' });
    });
    window.jspdf = {
      jsPDF: function jsPDF() {
        return { internal: { pageSize: { getWidth: () => 210, getHeight: () => 297 } }, ...pdf };
      },
    };
  });

  /** Picks a range in the picker and generates the report (loading the libraries the first time). */
  async function generate(range) {
    showReportPicker();
    const modal = document.getElementById('report-picker-modal');
    if (range === 'this month') {
      // the default choice
    } else if (range.custom) {
      const select = modal.querySelector('#rp-month-sel');
      select.value = range.custom;
      select.dispatchEvent(new Event('change'));
    } else {
      modal.querySelector(`input[name="rp-range"][value="${range}"]`).checked = true;
    }
    modal.querySelector('#rp-generate').click();
    for (let i = 0; i < 4; i += 1) {
      await flush();
      for (const script of document.head.querySelectorAll('script[src]')) {
        if (!script.dataset.loaded) { script.dataset.loaded = '1'; script.dispatchEvent(new Event('load')); }
      }
    }
    await flush();
    return modal;
  }

  const stat = label => [...captured.querySelectorAll('div')]
    .find(div => div.textContent.trim() === label)?.previousElementSibling?.textContent;

  it('the numbers: total XP, Sessions, active days (with XP) and the streak', async () => {
    fixture.sessions = [
      session('2026-07-17', { finalXP: 1200 }),
      session('2026-07-17', { finalXP: 30 }),
      session('2026-07-18', { finalXP: 0 }),                 // not an active day
      session('2026-07-19'),
    ];
    mockState.user = { ...savedUser, streakDays: 4 };
    await generate('all');
    expect(stat('總 XP')).toBe((1240).toLocaleString());
    expect(stat('打卡次數')).toBe('4 次');
    expect(stat('活躍天數')).toBe('2 天');
    expect(stat('當前連勝')).toBe('4 天');
  });

  it('escapes the name and the title; a user without a name is 使用者', async () => {
    fixture.sessions = [session('2026-07-17')];
    mockState.user = { ...savedUser, name: '<img src=x onerror=alert(1)>', customTitle: '"大師" & <b>' };
    await generate('all');
    expect(captured.querySelector('img')).toBeNull();
    expect(captured.querySelector('b')).toBeNull();
    expect(captured.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(captured.textContent).toContain('"大師" & <b>');
    expect(captured.textContent).toContain(`Lv.${getLevelInfo(savedUser.totalXP).level}`);
    expect(captured.textContent).toContain('全部時間');

    // An & is escaped too: written as is, "&lt;" would show as "<".
    document.body.innerHTML = '';
    mockState.user = { ...savedUser, name: 'A &lt; B' };
    await generate('all');
    expect(captured.textContent).toContain('A &lt; B');

    document.body.innerHTML = '';
    mockState.user = { ...savedUser, name: '', streakDays: undefined };
    await generate('all');
    expect(captured.textContent).toContain('使用者');
    expect(stat('當前連勝')).toBe('0 天');
  });

  it('Top 5: the five most frequent tasks, most first, names escaped; Sessions without a name are not counted', async () => {
    const times = { A: 5, B: 4, C: 3, D: 2, E: 1, F: 1 };
    fixture.sessions = Object.entries(times).flatMap(([name, n]) =>
      Array.from({ length: n }, () => session('2026-07-17', { taskName: name === 'A' ? '<A>' : name })));
    fixture.sessions.push(session('2026-07-17', { taskName: '' }), session('2026-07-17', { taskName: '' }),
      session('2026-07-17', { taskName: '' }), session('2026-07-17', { taskName: '' }),
      session('2026-07-17', { taskName: '' }), session('2026-07-17', { taskName: '' }));
    await generate('all');
    const rows = [...captured.querySelectorAll('span')]
      .map(span => span.textContent.trim())
      .filter(text => /^\d\. /.test(text));
    expect(rows).toEqual(['1. <A>', '2. B', '3. C', '4. D', '5. E']);
    const counts = [...captured.querySelectorAll('span')]
      .map(span => span.textContent.trim())
      .filter(text => / 次$/.test(text));
    expect(counts).toEqual(['5 次', '4 次', '3 次', '2 次', '1 次']);
  });

  it('Top 5 with no named Sessions says there is nothing yet', async () => {
    fixture.sessions = [session('2026-07-17', { taskName: '' })];
    await generate('all');
    expect(captured.textContent).toContain('暫無資料');
  });

  it('the detail table: by date, the result in words, +XP (0 without), and task names escaped', async () => {
    fixture.sessions = [
      session('2026-07-18', { taskName: '<img src=x onerror=alert(1)>', result: 'partial', finalXP: 12 }),
      session('2026-07-17', { taskName: 'B', result: 'skip', finalXP: undefined }),
    ];
    await generate('all');
    const table = captured.querySelector('table');
    expect(table.querySelector('tbody img')).toBeNull();
    const rows = [...table.querySelectorAll('tbody tr')].map(row => [...row.cells].map(cell => cell.textContent.trim()));
    expect(rows).toEqual([
      ['2026-07-17', 'B', '略過', '+0'],
      ['2026-07-18', '<img src=x onerror=alert(1)>', '部分完成', '+12'],
    ]);
  });

  it('the detail table up to 150 Sessions; above that, a note pointing to the CSV', async () => {
    fixture.sessions = Array.from({ length: 150 }, (_, i) => session(`2026-07-${String((i % 28) + 1).padStart(2, '0')}`));
    await generate('all');
    expect([...captured.querySelectorAll('tr')].filter(row => row.querySelector('td'))).toHaveLength(150);

    document.body.innerHTML = '';
    fixture.sessions.push(session('2026-07-01'));
    await generate('all');
    expect(captured.querySelector('table')).toBeNull();
    expect(captured.textContent).toContain('共 151 筆紀錄');
    expect(captured.textContent).toContain('匯出 CSV');
  });

  it('the weekly chart shows at most the last 12 weeks, and says so when there are many Sessions', async () => {
    // 20 weeks, one Session on each Monday from 2026-03-02, plus extra Sessions to pass 84.
    const mondays = Array.from({ length: 20 }, (_, i) => new Date(2026, 2, 2 + i * 7).toLocaleDateString('sv'));
    fixture.sessions = [
      ...mondays.map(date => session(date)),
      ...Array.from({ length: 70 }, () => session(mondays[19])),
    ].reverse();                                              // the chart sorts the weeks itself
    await generate('all');
    const labels = [...captured.querySelectorAll('div')]
      .filter(div => div.getAttribute('style')?.includes('font-size:9px'))
      .map(div => div.textContent);
    expect(labels).toHaveLength(12);
    expect(labels[0]).toBe('4/27');                          // the 9th of the 20 Mondays
    expect(labels[11]).toBe('7/13');                         // the last
    expect(captured.textContent).toContain('每週 XP 趨勢（近 12 週）');
  });

  it('the 「近 12 週」 note: from 85 Sessions, not at 84', async () => {
    fixture.sessions = Array.from({ length: 84 }, () => session('2026-07-17'));
    await generate('all');
    expect(captured.textContent).not.toContain('近 12 週');

    document.body.innerHTML = '';
    fixture.sessions.push(session('2026-07-17'));
    await generate('all');
    expect(captured.textContent).toContain('近 12 週');
  });

  it('Sessions without a date are left out of the chart', async () => {
    fixture.sessions = [session(undefined, { finalXP: 40 })];
    await generate('all');
    expect(captured.textContent).toContain('此期間無打卡紀錄');
  });

  it('each week\'s bar is its XP against the best week\'s (80 px), rounded, at least 3 px', async () => {
    const bars = () => [...captured.querySelectorAll('div')]
      .filter(div => div.getAttribute('style')?.includes('opacity:0.85'))
      .map(div => div.style.height);
    fixture.sessions = [
      session('2026-03-02', { finalXP: 25 }), session('2026-03-04', { finalXP: 5 }),  // one week: 30, the best
      session('2026-03-09', { finalXP: 13 }),                  // 13 / 30 × 80 = 34.7 → 35
      session('2026-03-16', { finalXP: 1 }),                   // 2.7 → 3
      session('2026-03-23', { finalXP: undefined }),           // no XP: still 3 px
      session('2026-03-30', { finalXP: 2 }),                   // 5.3 → 5 (rounded, not up)
    ];
    await generate('all');
    expect(bars()).toEqual(['80px', '35px', '3px', '3px', '5px']);

    // Only weeks without XP: none divides by zero.
    document.body.innerHTML = '';
    fixture.sessions = [session('2026-03-02', { finalXP: 0 })];
    await generate('all');
    expect(bars()).toEqual(['3px']);
  });

  it('a long report goes on as many A4 pages as it needs; a month\'s file is named by the month', async () => {
    fixture.sessions = [session('2026-07-17')];
    canvasHeight = 300;                                      // 210 mm wide: 630 mm tall, three pages
    await generate({ custom: '2026-07' });
    expect(pdf.addImage).toHaveBeenCalledTimes(3);
    expect(pdf.addPage).toHaveBeenCalledTimes(2);
    expect(pdf.addImage.mock.calls.map(call => call[3])).toEqual([0, -297, -594]);
    expect(pdf.save).toHaveBeenCalledWith('orbit-report-2026-07.pdf');
    expect(document.getElementById('report-picker-modal')).toBeNull();
    expect(document.body.children).toHaveLength(0);          // the off-screen copy is gone
  });

  it('a report exactly two pages long gets two pages, not a blank third', async () => {
    fixture.sessions = [session('2026-07-17')];
    canvasWidth = 210;
    canvasHeight = 594;                                      // 210 mm wide: exactly 2 × 297 mm
    await generate('all');
    expect(pdf.addImage).toHaveBeenCalledTimes(2);
    expect(pdf.addPage).toHaveBeenCalledTimes(1);
  });

  it('a month without Sessions: says so, makes no PDF, and closes', async () => {
    fixture.sessions = [session('2001-07-17')];             // only long ago: this month is empty
    const modal = await generate('this month');
    const [year, month] = modal.querySelector('input[name="rp-range"]').value.split('-');
    expect(window.showToast).toHaveBeenCalledWith(`${year} 年 ${Number(month)} 月 沒有打卡紀錄`);
    expect(window.html2canvas).not.toHaveBeenCalled();
    expect(document.getElementById('report-picker-modal')).toBeNull();
  });

  it('a failure: says so, keeps the picker open with the button back, and removes the off-screen copy', async () => {
    fixture.sessions = [session('2026-07-17')];
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
    window.html2canvas = vi.fn(() => Promise.reject(new Error('canvas')));
    const modal = await generate('all');
    expect(window.showToast).toHaveBeenCalledWith('PDF 產生失敗，請確認網路連線後再試');
    expect(modal.isConnected).toBe(true);
    const button = modal.querySelector('#rp-generate');
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe('產生 PDF');
    expect(document.body.children).toHaveLength(1);          // only the picker
    expect(quiet).toHaveBeenCalled();
  });
});

describe('the report picker', () => {
  it('offers 上個月 only when last month has Sessions', () => {
    showReportPicker();
    const thisMonth = document.querySelector('input[name="rp-range"]').value;
    const [y, m] = thisMonth.split('-').map(Number);
    const last = new Date(y, m - 2, 1);
    const lastMonth = `${last.getFullYear()}-${String(last.getMonth() + 1).padStart(2, '0')}`;
    expect(document.querySelector(`input[name="rp-range"][value="${lastMonth}"]`)).toBeNull();

    document.body.innerHTML = '';
    fixture.sessions = [session(`${lastMonth}-15`)];
    showReportPicker();
    expect(document.querySelector(`input[name="rp-range"][value="${lastMonth}"]`)).not.toBeNull();
    expect(document.body.textContent).toContain('上個月');
  });

  it('opens once; closes with ✕ or a tap outside', () => {
    showReportPicker();
    showReportPicker();
    expect(document.querySelectorAll('#report-picker-modal')).toHaveLength(1);
    document.getElementById('rp-close').click();
    expect(document.getElementById('report-picker-modal')).toBeNull();

    showReportPicker();
    const modal = document.getElementById('report-picker-modal');
    modal.querySelector('.modal-box').click();
    expect(modal.isConnected).toBe(true);                     // a tap inside stays open
    modal.click();
    expect(modal.isConnected).toBe(false);
  });

  it('choosing a month in the list selects "選擇月份"; with no Sessions the list offers this month', () => {
    fixture.sessions = [session('2026-05-02'), session('2026-07-17'), session('2026-07-18'), { id: 'no-date' }];
    showReportPicker();
    const select = document.getElementById('rp-month-sel');
    expect([...select.options].map(option => option.value)).toEqual(['2026-07', '2026-05']);
    expect(document.body.textContent).toContain('全部時間（共 4 筆紀錄）');
    select.dispatchEvent(new Event('change'));
    expect(document.querySelector('input[name="rp-range"]:checked').value).toBe('custom');

    document.body.innerHTML = '';
    fixture.sessions = [];
    showReportPicker();
    const thisMonth = document.querySelector('input[name="rp-range"]').value;
    expect([...document.getElementById('rp-month-sel').options].map(option => option.value)).toEqual([thisMonth]);
  });
});
