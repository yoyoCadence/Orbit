// Day-cycle logic: effective-date helper, energy reset, yesterday streak
// processing, streak shield UI, weekly consistency bonus, daily report +
// morning modal, and the cross-day watcher. Moved verbatim from app.js.

import { state }   from './state.js';
import { storage, db } from './storage.js';
import { calcDailyStats, processStreakForDate } from './engine.js';
import { deriveCurrentEnergy, morningBaseEnergy, morningStateOf } from './energyFromSessions.js';
import { effectiveToday, escHtml } from './utils.js';
import { renderPage, currentHash } from './router.js';
import { showToast, showXPFloat } from './ui/feedback.js';
import { updateHeader } from './ui/header.js';
import { applyRandomThemeForToday } from './theme.js';
import {
  FLAG_SHIELD_DISMISSED, FLAG_SHIELD_SCROLL_TOP,
} from './flags.js';
import {
  PRO_STATUS_UNKNOWN_MESSAGE,
  applyProOnlyRolloverEffects,
  clearShieldOffer,
  getProRolloverStatus,
  readShieldOffer,
  recordPendingProRollover,
  resolvePendingProRollover,
} from './proRollover.js';

/** Effective date for session recording — respects user's newDayHour threshold. */
export function eToday() { return effectiveToday(state.user?.newDayHour ?? 5); }

// ─── Modal mounting ──────────────────────────────────────────────────────────

/**
 * Appends a day-cycle modal to <body>, dropping any leftover node that already
 * owns the same id first.
 *
 * BUG-105/BUG-106: the boot sequence can run twice in one launch, which stacked
 * two `#daily-report-modal` overlays. Because these modals used the *global*
 * `document.getElementById()` to bind their CTA, the listener landed on the
 * first (hidden, underneath) node and the visible top button had none at all —
 * pressing it did nothing, forever. Mounting through here guarantees the id is
 * unique, and callers bind through `modal.querySelector()` so the lookup is
 * scoped even if a duplicate ever slips through.
 */
function mountModal(modal) {
  if (modal.id) document.getElementById(modal.id)?.remove();
  // The day it asks about (BUG-203): the cross-day watcher leaves today's
  // alone, and replaces one left open from an earlier day.
  modal.dataset.day = eToday();
  document.body.appendChild(modal);
  return modal;
}

/** Removes day-cycle overlays left on <body> (used on sign-out). */
export function clearDayCycleModals() {
  document.querySelectorAll('body > .modal-overlay, body > .shield-confirm-overlay')
    .forEach(el => el.remove());
}

// ─── Energy reset ────────────────────────────────────────────────────────────

/**
 * Reset energy if we're on a new day. If morningState provided, set energy accordingly.
 *
 * BUG-262C: the answer goes into the energy with the day it answers
 * (`morningStateOn`), so the row carries today's reset and its answer in one
 * write. The morning modal's answer is the only caller; a new reset path must
 * set them too, or `morningStateOf` falls back to the profile's answer.
 *
 * @returns {boolean} whether it reset (and stored) the energy
 */
export function resetEnergyIfNewDay(morningState) {
  const todayStr = eToday();
  if (state.energy.lastResetDate === todayStr) return false;

  const ms = morningState || morningStateOf(state.energy, state.user) || 'normal';
  state.energy.currentEnergy = morningBaseEnergy(ms);
  state.energy.maxEnergy = 100;
  state.energy.lastResetDate = todayStr;
  if (morningState) {
    state.energy.morningState = morningState;
    state.energy.morningStateOn = todayStr;
  }
  // BUG-257: today's sessions so far count too (another device may have
  // done some before this one is asked).
  state.energy.currentEnergy = deriveCurrentEnergy(state.energy, storage.getSessions(), ms);
  storage.saveEnergy(state.energy, state.user?.id ?? null);
  return true;
}

/**
 * BUG-257 (#407 review): the morning answer is today's base even when the
 * reset above did nothing, because a pull brought another device's reset for
 * today while the modal was open. Without this the energy stayed on the base
 * the other device's (or an older) `morning_state` gave until the next session.
 *
 * BUG-262C: the answer goes into today's energy, which is stored whether its
 * number changed or not: the answer reaches the server (and the other
 * devices) only with the row.
 */
function answerOnTodaysEnergy(morningState) {
  state.energy.morningState = morningState;
  state.energy.morningStateOn = state.energy.lastResetDate;
  const derived = deriveCurrentEnergy(state.energy, storage.getSessions(), morningState);
  if (derived !== null) state.energy.currentEnergy = derived;
  storage.saveEnergy(state.energy, state.user?.id ?? null);
}

// ─── Streak end-of-day processing ────────────────────────────────────────────

/**
 * Check yesterday's stats and update streak (called once per day on launch).
 *
 * PRO-014P: the streak never depends on Pro and is always evaluated. The Pro
 * effects (monthly refill, shield offer) follow the status: while it is
 * unknown — under the `server` source a cached boot often runs on a stale
 * snapshot — they are recorded and applied after the next refresh instead of
 * being lost. SUB-16 is no longer part of the rollover: the server grants it
 * (PRO-014L2, streakUnlock.js).
 */
export function processYesterdayStreak() {
  if (!state.user) return;
  resolvePendingProRollover();
  const todayStr = eToday();
  if (state.user.lastStreakDate === todayStr) return;   // already processed today

  const ownerId = state.user.id;
  const proStatus = getProRolloverStatus(ownerId);
  let resetFromStreak = null;

  const d = new Date();
  if (d.getHours() < (state.user.newDayHour ?? 5)) d.setDate(d.getDate() - 1);
  const yesterday = new Date(d);
  yesterday.setDate(yesterday.getDate() - 1);
  const yStr = yesterday.toLocaleDateString('sv');

  if (state.user.lastStreakDate === yStr) {
    // We had activity yesterday; check if it was effective
    const stats = calcDailyStats(state.sessions, yStr);
    state.user.streakDays = processStreakForDate(state.user.streakDays || 0, stats.isEffectiveDay);
  } else if (state.user.lastStreakDate && state.user.lastStreakDate < yStr) {
    // Missed a day(s) — streak resets to 0; Pro users may get a shield offer
    resetFromStreak = state.user.streakDays || 0;
    state.user.streakDays = 0;
  }

  if (proStatus === 'unknown') {
    recordPendingProRollover(ownerId, resetFromStreak);
  } else {
    applyProOnlyRolloverEffects(state.user, proStatus, { prevStreak: resetFromStreak, todayStr });
  }

  // SUB-16 (45-day streak → 30 days of Pro) is no longer granted here: the
  // server grants it (PRO-014L, streakUnlock.js), after the remote load.

  state.user.lastStreakDate = todayStr;
  storage.saveUser(state.user, state.user?.id ?? null);
}

// ─── Streak Shield ────────────────────────────────────────────────────────────

window.useStreakShield = function () {
  if (!state.user) return;
  const offer = readShieldOffer(state.user.id);   // BUG-115: never another account's
  if (!offer) return;
  if (!storage.isProUser()) {
    // PRO-014P: a stale snapshot is not a "no"; say so instead of doing nothing.
    if (getProRolloverStatus(state.user.id) === 'unknown') showToast(PRO_STATUS_UNKNOWN_MESSAGE);
    return;
  }
  const { prevStreak } = offer;
  state.user.streakDays = prevStreak;
  state.user.streakShieldCount = Math.max(0, (state.user.streakShieldCount || 0) - 1);
  clearShieldOffer();
  sessionStorage.removeItem(FLAG_SHIELD_DISMISSED);
  storage.saveUser(state.user, state.user?.id ?? null);
  db.upsertProfile(state.user);
  renderPage(currentHash());
  showToast(`🛡 保護卡使用成功！連勝紀錄維持 ${prevStreak} 天 🔥`);
};

window.dismissStreakShield = function () {
  // Show custom confirm —放棄後 pending 仍保留，讓使用者可從 🛡 pill 重新使用
  const overlay = document.createElement('div');
  overlay.className = 'shield-confirm-overlay';
  overlay.innerHTML = `
    <div class="shield-confirm-box">
      <div class="shield-confirm-title">確定放棄保護卡？</div>
      <div class="shield-confirm-sub">放棄後仍可點連勝區的 🛡 重新使用</div>
      <div class="shield-confirm-btns">
        <button class="shield-confirm-cancel">取消</button>
        <button class="shield-confirm-ok" id="shield-confirm-ok-btn">確定放棄</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);
  overlay.querySelector('.shield-confirm-cancel').onclick = () => overlay.remove();
  overlay.querySelector('#shield-confirm-ok-btn').onclick = () => {
    overlay.remove();
    sessionStorage.setItem(FLAG_SHIELD_DISMISSED, '1');
    renderPage(currentHash());
  };
};

window.reshowShieldBanner = function () {
  sessionStorage.removeItem(FLAG_SHIELD_DISMISSED);
  sessionStorage.setItem(FLAG_SHIELD_SCROLL_TOP, '1');
  window.navigate('home');
};

window.showShieldInfo = function (anchor) {
  document.querySelectorAll('.shield-info-popover').forEach(el => el.remove());
  const pop = document.createElement('div');
  pop.className = 'shield-info-popover';
  pop.innerHTML = `
    <div class="shield-info-title">🛡 連勝保護卡</div>
    <div class="shield-info-body">連勝中斷時可消耗 1 張，<br>恢復中斷前的天數。</div>
    <div class="shield-info-body">每月自動重置為 2 張。</div>
    <div class="shield-info-pro">✦ Pro 專屬功能</div>
  `;
  const rect = anchor.getBoundingClientRect();
  pop.style.cssText = `position:fixed;top:${rect.bottom + 6}px;left:${Math.max(8, rect.left - 100)}px;z-index:9999`;
  document.body.appendChild(pop);
  setTimeout(() => document.addEventListener('click', function h() {
    pop.remove(); document.removeEventListener('click', h);
  }), 10);
};

// ─── Streak unlock celebration modal (SUB-16) ─────────────────────────────────

export function showStreakUnlockModal() {
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.id = 'streak-unlock-modal';
  modal.innerHTML = `
    <div class="modal-box" style="text-align:center">
      <div class="su-icon">🏆</div>
      <div class="su-title">45天連勝達成！</div>
      <div class="su-body">你的堅持獲得了回報！<br>解鎖 <strong>30天免費 Pro</strong>！</div>
      <div class="su-perks">
        <div class="su-perk">🛡 每月 2 張 Streak Shield</div>
        <div class="su-perk">📊 完整 Habit Heatmap</div>
        <div class="su-perk">📈 進階數據儀表板</div>
        <div class="su-perk" style="opacity:0.6">✦ 還有 Pro 專屬隱藏福利，升級後自行發現</div>
      </div>
      <button class="btn btn-primary su-btn" id="su-close-btn">🎉 太棒了！</button>
    </div>
  `;
  mountModal(modal);
  modal.querySelector('#su-close-btn').addEventListener('click', () => {
    modal.remove();
    renderPage(currentHash());
  });
}

// ─── Daily morning report ────────────────────────────────────────────────────

function _getYesterdayStr() {
  const d = new Date();
  if (d.getHours() < (state.user?.newDayHour ?? 5)) d.setDate(d.getDate() - 1);
  const y = new Date(d);
  y.setDate(y.getDate() - 1);
  return y.toLocaleDateString('sv');
}

function _reportSuggestions(stats, ySessions) {
  const tips = [];
  if (ySessions.length === 0) {
    tips.push({ icon: '🌟', text: '昨天是休息日，今天精力充沛，好好發揮！' });
    return tips;
  }
  if (!stats.hasASTask) tips.push({ icon: '🎯', text: '今天安排一個 A 或 S 級的重要任務' });
  if (stats.entertainmentMinutes > 120) {
    const hrs = (stats.entertainmentMinutes / 60).toFixed(1);
    tips.push({ icon: '⚖️', text: `昨天娛樂時間 ${hrs}hr，今天保持平衡` });
  }
  if (stats.productiveXP > 0 && stats.productiveXP < 50) {
    tips.push({ icon: '📈', text: `再 ${50 - stats.productiveXP} XP 就達有效日，今天衝一波！` });
  }
  if (stats.isEffectiveDay && (state.user.streakDays || 0) > 0) {
    tips.push({ icon: '🔥', text: `${state.user.streakDays} 天連勝中！繼續保持節奏` });
  }
  if (!stats.isEffectiveDay && (state.user.streakDays || 0) === 0) {
    tips.push({ icon: '💪', text: '今天重新出發，完成一個有效日！' });
  }
  if (!tips.length) tips.push({ icon: '🌱', text: '保持穩定節奏，每天進步一點點' });
  return tips.slice(0, 3);
}

export function showDailyReport(onDone) {
  const yStr     = _getYesterdayStr();
  const ySess    = state.sessions.filter(s => s.date === yStr);
  const stats    = calcDailyStats(state.sessions, yStr);
  const totalXP  = ySess.reduce((sum, s) => sum + (s.finalXP || 0), 0);
  const valid    = ySess.filter(s => s.result !== 'invalid');

  // Value breakdown chips
  const vc = { S: 0, A: 0, B: 0, C: 0 };
  valid.forEach(s => { if (vc[s.value] !== undefined) vc[s.value]++; });
  const valueHtml = Object.entries(vc)
    .filter(([, n]) => n > 0)
    .map(([v, n]) => `<span class="rpt-chip rpt-chip-${v.toLowerCase()}">${v}×${n}</span>`)
    .join('');

  // Top 3 tasks by XP
  const taskMap = {};
  valid.forEach(s => {
    const k = s.taskId || s.taskName || '?';
    if (!taskMap[k]) taskMap[k] = { name: s.taskName || '未知任務', emoji: s.taskEmoji || '📌', xp: 0 };
    taskMap[k].xp += s.finalXP || 0;
  });
  const topTasks = Object.values(taskMap).sort((a, b) => b.xp - a.xp).slice(0, 3);
  const tasksHtml = topTasks.length
    ? topTasks.map(t => `
        <div class="rpt-task-row">
          <span>${escHtml(t.emoji)}</span>
          <span class="rpt-task-name">${escHtml(t.name)}</span>
          <span class="rpt-task-xp">+${t.xp} XP</span>
        </div>`).join('')
    : '<p class="rpt-empty">昨天沒有完成的任務</p>';

  const tips = _reportSuggestions(stats, ySess);
  const tipsHtml = tips.map(t =>
    `<div class="rpt-tip"><span>${t.icon}</span><span>${t.text}</span></div>`
  ).join('');

  const badge = stats.isEffectiveDay
    ? '<span class="rpt-badge rpt-badge-ok">✅ 有效日</span>'
    : ySess.length === 0
    ? '<span class="rpt-badge rpt-badge-rest">😴 休息日</span>'
    : '<span class="rpt-badge rpt-badge-partial">⬆️ 成長中</span>';

  // BUG-121: local midnight; a bare 'YYYY-MM-DD' is UTC, the day before west of UTC.
  const dateDisplay = new Date(`${yStr}T00:00:00`).toLocaleDateString('zh-TW',
    { month: 'long', day: 'numeric', weekday: 'short' });

  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.id = 'daily-report-modal';
  modal.innerHTML = `
    <div class="modal-box modal-box-tall rpt-box">
      <div class="rpt-header">
        <div class="rpt-date">${dateDisplay}・昨日總結</div>
        ${badge}
      </div>

      <div class="rpt-stats-row">
        <div class="rpt-stat">
          <div class="rpt-stat-val">${totalXP}</div>
          <div class="rpt-stat-lbl">XP 獲得</div>
        </div>
        <div class="rpt-stat">
          <div class="rpt-stat-val">${valid.length}</div>
          <div class="rpt-stat-lbl">完成任務</div>
        </div>
        <div class="rpt-stat">
          <div class="rpt-stat-val">${state.user?.streakDays || 0}🔥</div>
          <div class="rpt-stat-lbl">連勝天數</div>
        </div>
      </div>

      ${valueHtml ? `<div class="rpt-value-row">${valueHtml}</div>` : ''}

      <div class="rpt-section">
        <div class="rpt-section-title">📌 主要任務</div>
        ${tasksHtml}
      </div>

      <div class="rpt-section">
        <div class="rpt-section-title">💡 今日建議</div>
        ${tipsHtml}
      </div>

      <div class="rpt-section rpt-ai-section">
        <div class="rpt-section-title">🤖 AI 分析 <span class="rpt-ai-badge">即將推出</span></div>
        <p class="rpt-ai-text">AI 將根據你的習慣模式，提供個人化學習建議。</p>
      </div>

      <button class="btn-primary rpt-cta" id="rpt-next-btn">☀️ 開始新的一天</button>
    </div>
  `;
  mountModal(modal);
  modal.querySelector('#rpt-next-btn').addEventListener('click', () => {
    // Close first: nothing after this point may be able to strand the user on
    // a modal that has no other way out.
    modal.remove();
    try {
      onDone();
    } catch (err) {
      console.error('Daily report follow-up failed:', err);
    }
  });
}

// ─── Morning state modal ─────────────────────────────────────────────────────

export function showMorningModal() {
  const modal = document.createElement('div');
  modal.className = 'modal-overlay';
  modal.id = 'morning-modal';
  modal.innerHTML = `
    <div class="modal-box">
      <div class="modal-header"><span class="modal-title">☀️ 今天的狀態？</span></div>
      <p style="font-size:13px;color:var(--text-muted);margin-bottom:16px;text-align:center">
        這會決定今日初始精力值
      </p>
      <div class="morning-options">
        <button class="morning-btn" data-state="good">
          <span>😊</span><strong>充沛</strong><small>精力 100</small>
        </button>
        <button class="morning-btn" data-state="normal">
          <span>😐</span><strong>普通</strong><small>精力 90</small>
        </button>
        <button class="morning-btn" data-state="tired">
          <span>😴</span><strong>疲憊</strong><small>精力 75</small>
        </button>
      </div>
    </div>
  `;
  mountModal(modal);
  modal.querySelectorAll('.morning-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const ms = btn.dataset.state;

      // BUG-105: close before doing anything that can fail. This modal has no
      // close button, no backdrop dismiss and no timeout, and the "already
      // asked today" flag (energy.lastResetDate) only advances further down —
      // so a throw here used to leave the user stuck across app restarts too.
      modal.remove();

      // Signed out while the modal was still on screen (it lives on <body>, so
      // hiding #main-app never removed it). Nothing left to record.
      if (!state.user) return;

      let savedUser;
      try {
        state.user.morningState = ms;
        // BUG-261: marked as the answer, so a pull running now keeps it.
        savedUser = storage.saveUser(state.user, state.user?.id ?? null, { morningAnswer: true });
        if (!resetEnergyIfNewDay(ms)) answerOnTodaysEnergy(ms);
      } catch (err) {
        console.error('Morning state could not be applied:', err);
        // BUG-259 (#407 review): no setting changes it; asked again on the next
        // launch while today's reset is not stored (energy.lastResetDate).
        showToast('今日狀態儲存失敗；重新開啟 app 時若再詢問，請再選一次');
        return;
      }
      // BUG-225: refused (another tab switched the stored account) is said
      // by the page's own toast, not as storage full.
      if (savedUser === false && (storage.getUser()?.id ?? null) === (state.user?.id ?? null)) {
        showToast('今日狀態已套用，但無法存到這台裝置（空間不足）');
      }
      // resetEnergyIfNewDay just changed the energy value; without this the
      // header kept showing yesterday's number until some later action
      // happened to refresh it. BUG-260 (#408 review): drawing it failing is
      // not the answer failing to be saved, which the toast above said.
      try {
        updateHeader();
        renderPage(currentHash());
      } catch (err) {
        console.error('Morning state applied; the page could not be redrawn:', err);
      }
    });
  });
}

// ─── Weekly consistency bonus (called once/week) ──────────────────────────────

export function checkWeeklyBonus() {
  if (!state.user) return;
  const todayStr = eToday();
  const d = new Date(todayStr + 'T00:00:00');
  // Only check on Monday (day 1)
  if (d.getDay() !== 1) return;
  if (state.user.lastWeeklyBonusDate === todayStr) return;

  // Count effective days in the last 7 days
  let effectiveDays = 0;
  for (let i = 1; i <= 7; i++) {
    const dd = new Date(d); dd.setDate(dd.getDate() - i);
    const ds = dd.toLocaleDateString('sv');
    const stats = calcDailyStats(state.sessions, ds);
    if (stats.isEffectiveDay) effectiveDays++;
  }

  if (effectiveDays >= 5) {
    state.user.totalXP = (state.user.totalXP || 0) + 60;
    state.user.lastWeeklyBonusDate = todayStr;
    // BUG-207C: one per week, whichever device gives it (the server counts the key once).
    storage.recordXpEvent(state.user.id ?? null, `weekly:${todayStr}`, 60);
    storage.saveUser(state.user, state.user?.id ?? null);
    updateHeader();
    showXPFloat('+60 XP 週一致性獎勵！');
  }
}

// ─── Cross-day watcher ────────────────────────────────────────────────────────

let _dayWatcherStarted = false;

export function startDayWatcher() {
  if (_dayWatcherStarted) return;
  _dayWatcherStarted = true;

  let _lastDate = eToday();
  setInterval(() => {
    const current = eToday();
    if (current !== _lastDate) {
      // BUG-203: a failed account load leaves the login screen up with the
      // guest's data still in memory (BUG-141); the report would cover it and
      // its guest button. The new day waits for the first tick after the app
      // is shown again.
      if (state.user && document.getElementById('main-app')?.classList.contains('hidden')) return;
      _lastDate = current;
      if (!state.user) return;
      // New day: reload the plan instead of writing an empty one. getDailyPlan()
      // already returns [] for an earlier day, and an item the user added in
      // the minute before this tick is today's (HW-113) and must survive.
      state.dailyPlan = storage.getDailyPlan();
      // Apply random theme for new day (if feature enabled)
      applyRandomThemeForToday();
      // Show morning modal if energy not yet reset today, unless today is
      // already being asked (the guest path asks again after a failed load,
      // BUG-201; or the report was just closed for the morning modal). One
      // left open from an earlier day is replaced, as before.
      const askingToday = [...document.querySelectorAll('#daily-report-modal, #morning-modal')]
        .some(modal => modal.dataset.day === current);
      if (state.energy.lastResetDate !== current && !askingToday) {
        showDailyReport(() => showMorningModal());
      }
    }
  }, 60_000); // check every minute
}
