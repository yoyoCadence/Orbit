import { state }                                         from '../state.js';
import { storage, db }                                    from '../storage.js';
import { getLevelInfo, getDisplayTitle, xpTable,
         getAllTemplates }                                 from '../leveling.js';
import { effectiveToday, escHtml }                        from '../utils.js';
import {
  calculateBreathingProfile, getBreathingTitle,
  loadBreathingFlowState, updateBreathingFlowState,
  showBreathingInfoModal,
} from '../titleBreathing.js';
import { calcHourDistribution, calcStreakMilestone,
         calcDailyStats }                                 from '../engine.js';
import { shareGrowthCard, supportsNativeShare }           from '../platform/share.js';
import { goToProCard }                                    from '../ui/proNav.js';
import { readShieldOffer }                                from '../proRollover.js';
import { hasStoredSession }                               from '../sessionPresence.js';
import { updateHeader }                                   from '../ui/header.js';
import { showToast }                                      from '../ui/feedback.js';

export function renderProfile(container) {
  const user   = state.user;
  if (!user) return;

  const info   = getLevelInfo(user.totalXP || 0);
  const energy = state.energy;

  // kny_dynamic: compute breathing title; otherwise use static getDisplayTitle
  let title = getDisplayTitle(info.level, user);
  let _breathingProfile    = null;
  let _breathingTitleResult = null;
  if ((user.titleTemplate || 'rpg') === 'kny_dynamic') {
    const _today = effectiveToday(user.newDayHour ?? 5);
    _breathingProfile = calculateBreathingProfile({
      sessions:   state.sessions,
      tasks:      state.tasks,
      level:      info.level,
      streakDays: user.streakDays || 0,
      today:      _today,
    });
    const _bState = loadBreathingFlowState();
    _breathingTitleResult = getBreathingTitle({
      level:        info.level,
      profile:      _breathingProfile,
      previousFlow: _bState.currentFlow || null,
    });
    if (_breathingTitleResult.displayTitle) title = _breathingTitleResult.displayTitle;
    if (_breathingTitleResult.flow) updateBreathingFlowState(_today, _breathingTitleResult.flow, _bState);
  }

  const joinedDate = _localDateOf(user.createdAt);
  // Calendar days, counting the joining day (a DST change does not shift it).
  const daysActive = Math.max(1, _dayNumber(new Date().toLocaleDateString('sv')) - _dayNumber(joinedDate) + 1);
  const activeDays = new Set(state.sessions.map(s => s.date)).size;
  const totalSessions = state.sessions.filter(s => s.result !== 'invalid').length;
  const todayStr  = effectiveToday(user.newDayHour ?? 5);
  const todayStats = calcDailyStats(state.sessions, todayStr);
  const todayXP   = todayStats.productiveXP;

  const avatarContent = user.avatar
    ? `<img src="${escHtml(user.avatar)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%;" alt="avatar">`
    : `<span style="font-size:40px">👤</span>`;

  // Energy bar
  const energyPct = Math.round((energy.currentEnergy / energy.maxEnergy) * 100);
  const energyCls = energyPct >= 60 ? 'energy-bar-high' : energyPct >= 30 ? 'energy-bar-mid' : 'energy-bar-low';

  // Streak label
  const streakDays  = user.streakDays || 0;
  const streakLabel = streakDays >= 30 ? '🔥🔥🔥' : streakDays >= 14 ? '🔥🔥' : streakDays >= 7 ? '🔥' : '';
  const shieldOffer = readShieldOffer(user.id);   // BUG-115: only this account's offer

  // XP table — initial 10 rows from current level
  const XP_BATCH = 10;
  const XP_MAX   = 100;
  const tableRows = xpTable(info.level, Math.min(XP_BATCH, XP_MAX - info.level + 1))
    .map(r => _xpTableRow(r, info, user)).join('');

  // Title template picker — built-in + user custom templates
  const isPro            = storage.isProUser();
  const currentTemplate  = user.titleTemplate || 'rpg';
  const customTemplates  = user.customTemplates || {};
  const allTemplates     = getAllTemplates(customTemplates);

  const templateBtns = Object.entries(allTemplates).map(([key, tmpl]) => {
    const isActive = currentTemplate === key;
    if (!isPro) {
      return `
        <div class="title-tmpl-item">
          <button class="title-tmpl-btn ${isActive ? 'active' : ''}" data-template="${escHtml(key)}" data-locked="true">
            ${escHtml(tmpl.icon)} ${escHtml(tmpl.name)}
            <span class="pro-badge--inline" style="margin-left:4px">✦ Pro</span>
          </button>
        </div>
      `;
    }
    return `
      <div class="title-tmpl-item">
        <button class="title-tmpl-btn ${isActive ? 'active' : ''}" data-template="${escHtml(key)}">
          ${escHtml(tmpl.icon)} ${escHtml(tmpl.name)}
        </button>
        <button class="title-tmpl-edit-btn" data-edit-template="${escHtml(key)}" title="編輯主題">✏️</button>
      </div>
    `;
  }).join('');

  container.innerHTML = `
    <!-- Avatar + Name -->
    <div class="profile-top">
      <div class="avatar-wrap" id="avatar-wrap">
        <div class="avatar-circle">${avatarContent}</div>
        <div class="avatar-edit-badge">✏️</div>
      </div>
      <input type="file" id="avatar-input" accept="image/*" style="display:none">
      <div class="profile-sync-status" id="avatar-sync-status" aria-live="polite"></div>

      <div class="profile-name" id="profile-name-display">
        ${escHtml(user.name)}<span class="edit-hint">✏️</span>
      </div>
      <div class="profile-joined">加入於 ${joinedDate}</div>
    </div>

    <!-- Level card -->
    <div class="card level-card">
      <div class="level-big">${info.level}</div>
      <div class="level-title-text">
        ${escHtml(title)}
        ${_breathingProfile ? `<button class="breathing-info-btn" id="level-card-breathing-btn" aria-label="呼吸流派說明">!</button>` : ''}
      </div>
      <div class="xp-bar-label">
        <span>升級進度</span>
        <span>${info.currentXP} / ${info.needed} XP</span>
      </div>
      <div class="xp-bar-track">
        <div class="xp-bar-fill" style="width:${info.percent}%"></div>
      </div>
    </div>

    <!-- Title customization -->
    <div class="card">
      <div class="card-title">🏷️ 等級稱號</div>
      <p style="font-size:12px;color:var(--text-muted);margin-bottom:12px">
        ${isPro
          ? '選擇主題後自動依等級更新。點 ✏️ 可編輯任意主題的每一等稱號，或新增全新主題。'
          : '可在下方輸入覆蓋稱號。升級 Pro 可一鍵套用預設主題或建立自訂主題。'}
      </p>

      <div class="title-tmpl-list">${templateBtns}</div>

      ${isPro ? `<button class="btn btn-outline btn-sm" id="add-template-btn" style="margin-top:10px;width:100%">＋ 新增自訂主題</button>` : ''}

      <div class="form-group" style="margin-top:14px">
        <label class="form-label">覆蓋稱號（選填，留空則使用主題稱號）</label>
        <div style="display:flex;gap:8px">
          <input class="form-input" id="custom-title-input"
                 placeholder="輸入覆蓋稱號…" maxlength="20"
                 value="${escHtml(user.customTitle || '')}">
          <button class="btn btn-outline btn-sm" id="custom-title-save">儲存</button>
          ${user.customTitle ? `<button class="btn btn-sm" style="background:rgba(239,68,68,0.15);color:var(--danger);border:1px solid rgba(239,68,68,0.3)" id="custom-title-clear">清除</button>` : ''}
        </div>
      </div>

      <div style="font-size:12px;color:var(--text-muted);margin-top:6px">
        目前稱號：<strong>${escHtml(title)}</strong>
      </div>
    </div>

    <!-- Streak + Energy -->
    <div class="card">
      <div class="card-title">⚡ 今日精力 & 連勝</div>
      <div class="energy-section">
        <div class="energy-top">
          <span>精力 ${energy.currentEnergy} / ${energy.maxEnergy}</span>
          <span>${energyPct}%</span>
        </div>
        <div class="xp-bar-track">
          <div class="xp-bar-fill ${energyCls}" style="width:${energyPct}%"></div>
        </div>
      </div>
      <div class="streak-section">
        <div class="streak-big">${streakDays} ${streakLabel}</div>
        <div class="streak-lbl">連勝天數</div>
        <div class="streak-hint">連勝 XP 加成：×${(1 + 0.02 * Math.floor(streakDays / 5)).toFixed(2).replace(/\.?0+$/, '')}</div>
        <div class="streak-shield-row ${shieldOffer ? 'shield-pill-pending' : ''}"
             ${shieldOffer ? 'data-action="reshowShieldBanner"' : ''}>
          <span class="stat-pill-shield ${storage.isProUser() ? '' : 'stat-pill-shield-locked'}">🛡 ${user.streakShieldCount ?? 0} 張保護卡</span>
          <button class="stat-pill-shield-info" data-action="showShieldInfo" aria-label="保護卡說明">?</button>
        </div>
        ${!isPro && !user.streakUnlockUsed && !hasStoredSession() ? `
        <div class="streak-unlock-row streak-unlock-guest">
          <div class="streak-unlock-label">
            <span>🔓 連勝解鎖 Pro</span>
            <span class="streak-unlock-count">需要登入帳號</span>
          </div>
          <div class="streak-unlock-hint">登入帳號後，達到 45 天連勝可免費獲得 30 天 Pro</div>
        </div>` : ''}
        ${!isPro && !user.streakUnlockUsed && hasStoredSession() ? `
        <div class="streak-unlock-row">
          <div class="streak-unlock-label">
            <span>🔓 連勝解鎖 Pro</span>
            <span class="streak-unlock-count">${Math.min(streakDays, 45)}/45 天</span>
          </div>
          <div class="streak-unlock-track">
            <div class="streak-unlock-fill" style="width:${Math.min(100, Math.round(streakDays / 45 * 100))}%"></div>
          </div>
          <div class="streak-unlock-hint">達到 45 天連勝，免費獲得 30 天 Pro</div>
        </div>` : ''}
      </div>
    </div>

    <!-- Stats grid -->
    <div class="stats-grid">
      <div class="stat-card">
        <div class="stat-value">${user.totalXP || 0}</div>
        <div class="stat-label">累計 XP</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${totalSessions}</div>
        <div class="stat-label">完成任務</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${activeDays}</div>
        <div class="stat-label">活躍天數</div>
      </div>
      <div class="stat-card">
        <div class="stat-value">${daysActive}</div>
        <div class="stat-label">使用天數</div>
      </div>
    </div>

    <!-- Share growth card -->
    <button class="btn btn-outline" id="share-growth-btn" style="width:100%;margin-bottom:4px">
      ${supportsNativeShare() ? '📤 分享成長卡' : '📋 複製成長卡'}
    </button>

    <!-- Habit Heatmap -->
    <div class="card">
      <span class="pro-badge--corner">✦ Pro 專屬</span>
      <div class="card-title">📊 習慣熱力圖</div>
      ${_heatmapHtml(state.sessions, isPro, user.newDayHour ?? 5)}
    </div>

    <!-- Advanced Dashboard (Pro) -->
    <div class="card">
      <span class="pro-badge--corner">✦ Pro 專屬</span>
      <div class="card-title">📈 進階數據儀表板</div>
      ${_dashboardHtml(state.sessions, isPro, user)}
    </div>

    <!-- XP Table -->
    <div class="card">
      <div class="card-title">升等所需 XP</div>
      <div id="xp-table-rows">${tableRows}</div>
      ${info.level + XP_BATCH <= XP_MAX ? `
        <button class="btn btn-outline btn-sm xp-more-btn"
                data-from="${info.level}" data-shown="${XP_BATCH}"
                style="width:100%;margin-top:8px">
          顯示更多
        </button>` : ''}
      <div class="xp-table-note">
        公式：Lv.1–20 每級需 (50 + 14×(n−1)) ÷ 2；Lv.21 起需 (330 + 10m + 3m^1.3) ÷ 2，m = n − 20，四捨五入。<br>
        S 任務完成約 90 XP、A 任務約 37–53 XP。
      </div>
    </div>
  `;

  // Breathing info button (level card)
  document.getElementById('level-card-breathing-btn')?.addEventListener('click', () => {
    showBreathingInfoModal({ profile: _breathingProfile, level: info.level, titleResult: _breathingTitleResult });
  });

  // Share growth card
  document.getElementById('share-growth-btn').addEventListener('click', async () => {
    const result = await shareGrowthCard({
      name:       user.name,
      level:      info.level,
      title,
      streakDays: user.streakDays || 0,
      totalXP:    user.totalXP   || 0,
      todayXP,
    });
    if (result.reason === 'clipboard') {
      showToast('📋 已複製成長卡');
    } else if (!result.shared && result.reason !== 'AbortError') {
      showToast('分享失敗，請重試');
    }
  });

  // Avatar upload
  document.getElementById('avatar-wrap').addEventListener('click', () => {
    document.getElementById('avatar-input').click();
  });
  document.getElementById('avatar-input').addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;
    // BUG-138: the upload outlives this page. Its result belongs to the
    // account the photo was picked for (BUG-139: from the pick, not from
    // when the file has been read), and is drawn only where Profile still is.
    const isSameAccount = _sameAccountAs(state.user);
    const redraw = () => {
      if (_profileShown(container)) renderProfile(container);
      updateHeader();
    };
    const reader = new FileReader();
    reader.onload = async ev => {
      if (!isSameAccount()) return;
      const previousAvatar = state.user.avatar;
      const previousAvatarPath = state.user.avatarPath || null;
      state.user.avatar = ev.target.result;
      state.user.avatarPath = null;
      if (storage.saveUserLocal(state.user, state.user?.id ?? null) === false && storedAccountIsAnother()) {
        // BUG-225: refused, another tab switched the stored account (the page
        // says so: app.js); nothing is uploaded either.
        state.user.avatar = previousAvatar;
        state.user.avatarPath = previousAvatarPath;
        return;
      }
      redraw();
      _setProfileSyncStatus('avatar-sync-status', '頭像上傳中...');
      try {
        const uploaded = await db.uploadAvatar(file);
        if (!isSameAccount()) return;
        state.user.avatar = uploaded.url || state.user.avatar;
        state.user.avatarPath = uploaded.path;
        const synced = await storage.saveUserAndSync(state.user, state.user?.id ?? null);
        if (!isSameAccount()) return;
        redraw();
        _setProfileSyncStatus('avatar-sync-status', synced ? '頭像已同步' : '頭像已儲存在此裝置，登入後可同步');
      } catch (err) {
        // Another account now: its avatar is not this one's to keep or undo.
        if (!isSameAccount()) return;
        if (err?.message === 'Not authenticated') {
          storage.saveUserLocal(state.user, state.user?.id ?? null);
          redraw();
          _setProfileSyncStatus('avatar-sync-status', '頭像已儲存在此裝置，登入後可同步');
          return;
        }
        console.error('Avatar upload failed:', err);
        state.user.avatar = previousAvatar;
        state.user.avatarPath = previousAvatarPath;
        storage.saveUserLocal(state.user, state.user?.id ?? null);
        redraw();
        _setProfileSyncStatus('avatar-sync-status', '頭像上傳失敗，請稍後再試', true);
      }
    };
    reader.readAsDataURL(file);
  });

  // Edit name
  document.getElementById('profile-name-display').addEventListener('click', () => {
    showNameModal(container);
  });

  // Template select buttons
  container.querySelectorAll('.title-tmpl-btn:not([data-locked])').forEach(btn => {
    btn.addEventListener('click', async () => {
      state.user.titleTemplate = btn.dataset.template;
      state.user.customTitle   = '';
      storage.saveUserLocal(state.user, state.user?.id ?? null);
      renderProfile(container);
      updateHeader();
      await _syncUserPreference();
    });
  });
  container.querySelectorAll('.title-tmpl-btn[data-locked]').forEach(btn => {
    btn.addEventListener('click', _goToProCard);
  });

  // Template edit buttons (✏️) — Pro only
  container.querySelectorAll('.title-tmpl-edit-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.editTemplate;
      showTemplateEditor(container, key);
    });
  });

  // Add new template — Pro only
  document.getElementById('add-template-btn')?.addEventListener('click', () => {
    showTemplateEditor(container, null);
  });

  // Custom title save
  document.getElementById('custom-title-save').addEventListener('click', () => {
    const val = document.getElementById('custom-title-input').value.trim();
    state.user.customTitle = val || '';
    storage.saveUserLocal(state.user, state.user?.id ?? null);
    renderProfile(container);
    updateHeader();
    _syncUserPreference();
  });

  // XP table — show more
  container.querySelector('.xp-more-btn')?.addEventListener('click', function () {
    const fromLevel = parseInt(this.dataset.from);
    const shown     = parseInt(this.dataset.shown);
    const XP_BATCH  = 10;
    const XP_MAX    = 100;
    const nextStart = fromLevel + shown;
    const nextCount = Math.min(XP_BATCH, XP_MAX - nextStart + 1);
    const newRows   = xpTable(nextStart, nextCount).map(r => _xpTableRow(r, info, user)).join('');
    document.getElementById('xp-table-rows').insertAdjacentHTML('beforeend', newRows);
    this.dataset.shown = shown + nextCount;
    if (nextStart + nextCount > XP_MAX) this.remove();
  });

  // Custom title clear
  document.getElementById('custom-title-clear')?.addEventListener('click', () => {
    state.user.customTitle = '';
    storage.saveUserLocal(state.user, state.user?.id ?? null);
    renderProfile(container);
    updateHeader();
    _syncUserPreference();
  });

  // Pro upsell buttons (heatmap footer / locked dashboard)
  container.querySelector('.hm-upgrade-btn')?.addEventListener('click', () => goToProCard());
  container.querySelector('.dash-upgrade-btn')?.addEventListener('click', () => goToProCard());

  // Scroll heatmap to rightmost (newest) on render
  const hmScroll = container.querySelector('.hm-scroll');
  if (hmScroll) hmScroll.scrollLeft = hmScroll.scrollWidth;
}

// BUG-122: a guest's createdAt is a local date (YYYY-MM-DD); a signed-in
// account's is profiles.created_at, a timestamp. Either way, its local date;
// today when it is missing or unreadable.
function _localDateOf(value) {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    // Only a real calendar date (not 2026-13-45).
    return new Date(`${value}T00:00:00`).toLocaleDateString('sv') === value ? value : new Date().toLocaleDateString('sv');
  }
  const date = value ? new Date(value) : new Date(NaN);
  return (Number.isNaN(date.getTime()) ? new Date() : date).toLocaleDateString('sv');
}

function _dayNumber(isoDate) {
  const [year, month, day] = isoDate.split('-').map(Number);
  return Date.UTC(year, month - 1, day) / 86400000;
}

function _heatmapHtml(sessions, isPro, newDayHour = 5) {
  const days = isPro ? 365 : 90;
  const todayStr = effectiveToday(newDayHour);
  const today = new Date(todayStr + 'T00:00:00');

  const xpByDate = {};
  for (const s of sessions) {
    if (s.isProductiveXP && s.finalXP > 0) {
      xpByDate[s.date] = (xpByDate[s.date] || 0) + s.finalXP;
    }
  }

  const start = new Date(today);
  start.setDate(start.getDate() - (days - 1));
  const startDow = start.getDay();

  const cells = [];
  for (let p = 0; p < startDow; p++) cells.push(null);
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(d.getDate() - i);
    const ds = d.toLocaleDateString('sv');
    const xp = xpByDate[ds] || 0;
    const level = xp === 0 ? 0 : xp < 50 ? 1 : xp < 100 ? 2 : xp < 200 ? 3 : 4;
    cells.push({ ds, xp, level, isToday: i === 0 });
  }

  const gridCells = cells.map(c => {
    if (!c) return `<div class="hm-cell hm-0 hm-pad"></div>`;
    return `<div class="hm-cell hm-${c.level}${c.isToday ? ' hm-today' : ''}" title="${c.ds}&#10;${c.xp} XP"></div>`;
  }).join('');

  const legend = [0, 1, 2, 3, 4].map(l => `<div class="hm-cell hm-${l}"></div>`).join('');

  const note = isPro
    ? `<span style="font-size:11px;color:var(--text-muted)">近 365 天</span>`
    : `<span style="font-size:11px;color:var(--text-muted)">近 90 天・<button class="hm-upgrade-btn">Pro 查看完整年度 →</button></span>`;

  return `
    <div class="hm-scroll"><div class="hm-grid">${gridCells}</div></div>
    <div class="hm-footer">
      <div class="hm-legend"><span class="hm-lbl">少</span>${legend}<span class="hm-lbl">多</span></div>
      ${note}
    </div>
  `;
}

function _dashboardHtml(sessions, isPro, user) {
  if (!isPro) {
    return `
      <div style="text-align:center;padding:12px 0 4px">
        <div style="font-size:28px;margin-bottom:6px">📊</div>
        <div style="font-size:13px;color:var(--text-muted);margin-bottom:12px">
          任務效率、最佳作業時段、Streak 里程碑預測
        </div>
        <button class="btn btn-primary btn-sm dash-upgrade-btn">
          ✦ 升級 Pro 解鎖
        </button>
      </div>
    `;
  }

  // --- Task efficiency (last 30 days) ---
  // From the effective day, as session dates are (BUG-146).
  const last30 = new Set();
  const todayDate = new Date(effectiveToday(user.newDayHour ?? 5) + 'T00:00:00');
  for (let i = 0; i < 30; i++) {
    const d = new Date(todayDate); d.setDate(d.getDate() - i);
    last30.add(d.toLocaleDateString('sv'));
  }
  const recent     = sessions.filter(s => last30.has(s.date));
  const taskSess   = recent.filter(s => s.impactType === 'task' && s.value !== 'D');
  const doneCount  = taskSess.filter(s => s.result === 'complete' || s.result === 'instant').length;
  const totalCount = taskSess.length;
  const compRate   = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const xp30       = recent.filter(s => s.isProductiveXP).reduce((a, s) => a + s.finalXP, 0);
  const avgXP      = Math.round(xp30 / 30);

  // --- Effective days streak metrics ---
  const todayStr    = effectiveToday(user.newDayHour ?? 5);
  let effectiveDays30 = 0;
  for (let i = 0; i < 30; i++) {
    const d = new Date(todayStr + 'T00:00:00'); d.setDate(d.getDate() - i);
    if (calcDailyStats(sessions, d.toLocaleDateString('sv')).isEffectiveDay) effectiveDays30++;
  }

  // --- Hour distribution ---
  const { morning, afternoon, evening, night } = calcHourDistribution(sessions);
  const maxH = Math.max(morning, afternoon, evening, night, 1);
  const timeBars = [
    { label: '☀️ 早晨 6–12', xp: morning },
    { label: '🌤 下午 12–18', xp: afternoon },
    { label: '🌙 晚上 18–24', xp: evening },
    { label: '🌃 凌晨 0–6',  xp: night },
  ].map(({ label, xp }) => `
    <div class="time-bar-row">
      <span class="time-bar-lbl">${label}</span>
      <div class="time-bar-track"><div class="time-bar-fill" style="width:${Math.round((xp / maxH) * 100)}%"></div></div>
      <span class="time-bar-xp">${xp}</span>
    </div>
  `).join('');

  // --- Streak milestone ---
  const { next: milestone, daysNeeded, rate } = calcStreakMilestone(
    user.streakDays || 0, sessions, todayStr
  );
  const milestoneHtml = milestone
    ? `<div class="milestone-row">
         <span>🎯 下一里程碑：<strong>${milestone} 天</strong></span>
         <span class="milestone-eta">預計 <strong>${daysNeeded}</strong> 天後</span>
       </div>
       <div style="font-size:12px;color:var(--text-muted);margin-top:4px">
         近30天有效日率 ${Math.round(rate * 100)}%，距目標差 ${milestone - (user.streakDays || 0)} 天
       </div>`
    : `<div style="font-size:14px;color:var(--primary-lt);font-weight:600">🏆 已達成所有里程碑！</div>`;

  return `
    <div class="dashboard-section">
      <div class="dash-sub-title">📋 任務效率（近30天）</div>
      <div class="dashboard-grid">
        <div class="dash-metric">
          <div class="dash-metric-val">${compRate}%</div>
          <div class="dash-metric-lbl">完成率</div>
        </div>
        <div class="dash-metric">
          <div class="dash-metric-val">${avgXP}</div>
          <div class="dash-metric-lbl">日均 XP</div>
        </div>
        <div class="dash-metric">
          <div class="dash-metric-val">${doneCount}</div>
          <div class="dash-metric-lbl">完成次數</div>
        </div>
        <div class="dash-metric">
          <div class="dash-metric-val">${effectiveDays30}</div>
          <div class="dash-metric-lbl">有效天</div>
        </div>
      </div>
    </div>

    <div class="dashboard-section">
      <div class="dash-sub-title">⏰ 最佳作業時段</div>
      ${timeBars}
    </div>

    <div class="dashboard-section">
      <div class="dash-sub-title">🔥 Streak 里程碑預測</div>
      ${milestoneHtml}
    </div>
  `;
}

function _goToProCard() {
  goToProCard();
}

// ─── TIER_LEVELS: the 11 threshold levels in all built-in templates ───────────
const TIER_LEVELS = [100, 75, 50, 40, 30, 25, 20, 15, 10, 5, 1];

/**
 * Open a modal to create or edit a title template.
 * @param {HTMLElement} container  — profile container (for re-render on save)
 * @param {string|null} editKey    — existing template key to edit, or null to create new
 */
function showTemplateEditor(container, editKey) {
  const existing = document.getElementById('template-editor-modal');
  if (existing) existing.remove();

  const customTemplates = state.user.customTemplates || {};
  const allTemplates    = getAllTemplates(customTemplates);

  // Pre-fill from existing template (built-in or custom)
  const src = editKey ? allTemplates[editKey] : null;
  const isNew = !editKey;

  const tierInputs = TIER_LEVELS.map((lvl, i) => {
    const defaultTitle = src
      ? (src.tiers.find(([min]) => min === lvl) || src.tiers[i] || [])[1] || ''
      : '';
    return `
      <div class="tier-editor-row">
        <span class="tier-editor-lv">Lv.${lvl}+</span>
        <input class="form-input tier-title-input" data-tier="${lvl}"
               placeholder="稱號…" maxlength="20" value="${escHtml(defaultTitle)}">
      </div>
    `;
  }).join('');

  const modal = document.createElement('div');
  modal.id = 'template-editor-modal';
  modal.className = 'modal-overlay';
  modal.innerHTML = `
    <div class="modal-box" style="max-height:85vh;overflow-y:auto">
      <div class="modal-header">
        <span class="modal-title">${isNew ? '新增自訂主題' : '編輯主題'}</span>
        <button class="modal-close" id="tmpl-modal-close">✕</button>
      </div>

      <div class="form-group">
        <label class="form-label">主題名稱</label>
        <input class="form-input" id="tmpl-name" maxlength="20"
               placeholder="例：我的主題" value="${escHtml(src?.name || '')}">
      </div>
      <div class="form-group">
        <label class="form-label">主題圖示（Emoji）</label>
        <input class="form-input" id="tmpl-icon" maxlength="4"
               placeholder="🌟" value="${escHtml(src?.icon || '')}">
      </div>

      <div style="margin:14px 0 8px;font-size:13px;font-weight:600;color:var(--text-muted)">
        各等級稱號（由高到低）
      </div>
      ${tierInputs}

      <div style="display:flex;gap:8px;margin-top:18px;flex-wrap:wrap">
        <button class="btn btn-primary" id="tmpl-save-btn" style="flex:1">儲存主題</button>
        ${!isNew && customTemplates[editKey] ? `
          <button class="btn btn-sm" style="background:rgba(239,68,68,0.15);color:var(--danger);border:1px solid rgba(239,68,68,0.3)" id="tmpl-delete-btn">刪除</button>
        ` : ''}
      </div>
      ${!isNew && !customTemplates[editKey] ? `
        <p style="font-size:11px;color:var(--text-muted);margin-top:8px">
          修改內建主題會建立同名的自訂版本。
        </p>
      ` : ''}
    </div>
  `;
  document.body.appendChild(modal);

  modal.querySelector('#tmpl-modal-close').addEventListener('click', () => modal.remove());
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });

  modal.querySelector('#tmpl-save-btn').addEventListener('click', () => {
    const name = modal.querySelector('#tmpl-name').value.trim();
    const icon = modal.querySelector('#tmpl-icon').value.trim() || '🏷️';
    if (!name) { alert('請輸入主題名稱'); return; }

    const tiers = TIER_LEVELS.map(lvl => {
      const val = modal.querySelector(`[data-tier="${lvl}"]`).value.trim();
      return [lvl, val || `Lv.${lvl}`];
    });

    const key = isNew
      ? 'custom_' + Date.now()
      : editKey;

    if (!state.user.customTemplates) state.user.customTemplates = {};
    state.user.customTemplates[key] = { name, icon, tiers };

    // Auto-select newly created template
    if (isNew) state.user.titleTemplate = key;

    storage.saveUserLocal(state.user, state.user?.id ?? null);
    _syncUserPreference();
    modal.remove();
    // BUG-139: the window outlives a page change; Profile is drawn only
    // while it is the page shown.
    if (_profileShown(container)) renderProfile(container);
    updateHeader();
  });

  modal.querySelector('#tmpl-delete-btn')?.addEventListener('click', () => {
    if (!confirm(`確定刪除主題「${src?.name}」？`)) return;
    delete state.user.customTemplates[editKey];
    // Fall back to rpg if deleted template was selected
    if (state.user.titleTemplate === editKey) state.user.titleTemplate = 'rpg';
    storage.saveUserLocal(state.user, state.user?.id ?? null);
    _syncUserPreference();
    modal.remove();
    // BUG-139: the window outlives a page change; Profile is drawn only
    // while it is the page shown.
    if (_profileShown(container)) renderProfile(container);
    updateHeader();
  });
}

function showNameModal(container) {
  const existing = document.getElementById('name-modal');
  if (existing) existing.remove();

  const modal = document.createElement('div');
  modal.id = 'name-modal';
  modal.className = 'modal-overlay';
  modal.innerHTML = `
    <div class="modal-box">
      <div class="modal-header">
        <span class="modal-title">修改名稱</span>
        <button class="modal-close" id="name-modal-close">✕</button>
      </div>
      <div class="form-group">
        <label class="form-label">你的名稱</label>
        <input class="form-input" id="name-input" value="${escHtml(state.user.name)}" maxlength="20">
      </div>
      <div class="profile-sync-status" id="name-save-status" aria-live="polite"></div>
      <button class="btn btn-primary" id="name-save-btn">儲存</button>
    </div>
  `;
  document.body.appendChild(modal);

  const input = modal.querySelector('#name-input');
  input.focus(); input.select();
  modal.querySelector('#name-modal-close').addEventListener('click', () => modal.remove());
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });
  modal.querySelector('#name-save-btn').addEventListener('click', async () => {
    const name = input.value.trim();
    if (!name) return;
    // BUG-138: as for the avatar, the sync outlives the page it started on.
    const isSameAccount = _sameAccountAs(state.user);
    const redraw = () => {
      if (_profileShown(container)) renderProfile(container);
      updateHeader();
    };
    const previousName = state.user.name;
    const btn = modal.querySelector('#name-save-btn');
    const status = modal.querySelector('#name-save-status');
    btn.disabled = true;
    btn.textContent = '儲存中...';
    status.textContent = '本機已儲存，同步中…';
    state.user.name = name;
    if (storage.saveUserLocal(state.user, state.user?.id ?? null) === false && storedAccountIsAnother()) {
      // BUG-225: refused, another tab switched the stored account (the page
      // says so: app.js); nothing was saved or will be sent.
      state.user.name = previousName;
      btn.disabled = false;
      btn.textContent = '儲存';
      status.textContent = '沒有儲存：另一個分頁已切換帳號，請重新整理這個頁面';
      status.classList.add('error');
      return;
    }
    redraw();
    try {
      const synced = await storage.saveUserAndSync(state.user, state.user?.id ?? null);
      if (!isSameAccount()) { modal.remove(); return; }
      status.classList.remove('error');
      if (synced) {
        status.textContent = '✓ 同步完成';
        setTimeout(() => { if (document.body.contains(modal)) modal.remove(); }, 800);
      } else {
        status.textContent = '已儲存在此裝置，登入後可同步';
        btn.disabled = false;
        btn.textContent = '儲存';
      }
      redraw();
    } catch (err) {
      // Another account now: its name is not this one's to undo.
      if (!isSameAccount()) { modal.remove(); return; }
      console.error('Name sync failed:', err);
      state.user.name = previousName;
      storage.saveUserLocal(state.user, state.user?.id ?? null);
      btn.disabled = false;
      btn.textContent = '儲存';
      status.textContent = '同步失敗，請稍後再試';
      status.classList.add('error');
      redraw();
    }
  });
}

// BUG-225: the stored user is another account's (or a guest's) than the one
// this page holds: storage refuses this page's saves of it.
function storedAccountIsAnother() {
  return (storage.getUser()?.id ?? null) !== (state.user?.id ?? null);
}

// BUG-138: true while the stored user is still the account `user` was (a
// sync may replace the object; sign-out or another account changes the id).
function _sameAccountAs(user) {
  const ownerId = user?.id ?? null;
  return () => Boolean(state.user) && (state.user.id ?? null) === ownerId;
}

// The router reuses the page container: Profile is drawn only while shown.
function _profileShown(container) {
  return container.isConnected && Boolean(container.querySelector('#avatar-wrap'));
}

async function _syncUserPreference() {
  try { await storage.saveUserAndSync(state.user, state.user?.id ?? null); } catch (err) {
    console.error('Profile preference sync failed:', err);
  }
}

function _setProfileSyncStatus(id, text, isError = false) {
  requestAnimationFrame(() => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('error', isError);
  });
}

function _xpTableRow(r, info, user) {
  const rowTitle = getDisplayTitle(r.from, user);
  return `
    <div class="xp-table-row ${r.from === info.level ? 'current-level' : ''}">
      <span class="xp-table-lv">Lv.${r.from}</span>
      <span class="xp-table-title">${escHtml(rowTitle)}</span>
      <span class="xp-table-xp">${r.from === info.level ? `${info.currentXP} / ` : ''}${r.xp} XP</span>
    </div>
  `;
}
