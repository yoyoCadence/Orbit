import { state }                      from '../state.js';
import { db, storage }                 from '../storage.js';
import { applyTheme, applyUiSkin, applyBgImage, removeBgImage, applyRandomThemeForToday } from '../theme.js';
import { APP_VERSION } from '../version.js';
import { uid, effectiveToday, escHtml } from '../utils.js';
import { exportSessionsCSV, showReportPicker } from '../export.js';
import { previewBaseXP }                       from '../engine.js';
import { goToProCard }                         from '../ui/proNav.js';
import { accountProofStats, clearDeviceProofs, deleteAllProofs } from '../platform/proofLocal.js';
import { FLAG_PRO_HIGHLIGHT, FLAG_DEV_BACKUP, FLAG_DEV_PANEL } from '../flags.js';
import { getProEntitlementSource } from '../platform/proEntitlement.js';
import { hasStoredSession } from '../sessionPresence.js';
import { refreshCanonicalStateAndReconcilePersonalSpaceV2 } from '../personalSpace/v2/controller.js';
import { removeAllPersonalSpaceV2States } from '../personalSpace/v2/store.js';
import {
  clearPlaceContext,
  getCoarsePosition,
  loadPlaceContext,
  savePlaceContext,
  supportsGeolocation,
} from '../platform/placeContext.js';
import { resetPlaceHintCache } from '../ui/placeHint.js';
import {
  DISPLAY_NAME_MESSAGES,
  clearLeaderboardCacheV2,
  displayNameProblem,
  isNameRuleViolation,
  savePublicSettings,
} from '../leaderboardPublic.js';

// ── Theme definitions ────────────────────────────────────────────────────────
export const THEMES = [
  { id: 'dark-purple', name: '暗夜紫', icon: '🌌', colors: ['#7c3aed', '#f59e0b', '#0d0d1a'] },
  { id: 'aurora-blue', name: '極光藍', icon: '🌊', colors: ['#0ea5e9', '#06d6a0', '#050d1a'] },
  { id: 'emerald',     name: '翡翠綠', icon: '🌿', colors: ['#16a34a', '#fbbf24', '#080f0a'] },
  { id: 'flame',       name: '赤　焰', icon: '🔥', colors: ['#ea580c', '#fde047', '#120a05'] },
  { id: 'neon-pink',   name: '霓虹粉', icon: '💜', colors: ['#db2777', '#a855f7', '#12040f'] },
  { id: 'light',       name: '純白光', icon: '☀️', colors: ['#7c3aed', '#d97706', '#f1f5f9'] },
];

export const THEMES_NEW = [
  { id: 'wabi',      name: '日系簡約', icon: '⛩️', colors: ['#9b2335', '#7a6a4a', '#f5f0e8'] },
  { id: 'material',  name: 'Material', icon: '💎', colors: ['#d0bcff', '#efb8c8', '#1c1b1f'] },
  { id: 'cyberpunk', name: '賽博龐克', icon: '⚡', colors: ['#00ff9f', '#ff2d78', '#050508'] },
];

THEMES_NEW.push(
  { id: 'liquid-galss', name: 'Liquid Galss', icon: 'LG', colors: ['#eaff35', '#8b5cf6', '#071522'] },
);

export const THEMES_CREATIVE = [
  { id: 'pixel',   name: '像　　素', icon: '👾', colors: ['#39ff14', '#ffff00', '#0a0a0a'] },
  { id: 'anime',   name: '動　　漫', icon: '🌸', colors: ['#ff6b9d', '#7ec8e3', '#fff5f8'] },
  { id: 'gothic',  name: '哥德蘿莉', icon: '🖤', colors: ['#c41e3a', '#d4af37', '#0d0009'] },
  { id: 'github',  name: 'GitHub',   icon: '🐙', colors: ['#1f6feb', '#2da44e', '#0d1117'] },
];

let _cachedEmail = null;

const EMOJI_LIST = [
  '🏃','🚶','🏋️','🧘','🚴','🏊','⚽','🏸','🎯','📚','💡','🎨','🎵','🎮',
  '🍎','🥗','🥤','💧','💊','🌙','😴','✍️','📝','💻','🤝','❤️','🧠','🌟',
  '⭐','🔥','💪','🦋','🌱','🏆','💎','🚀','🎓','📖','🖊️','⏰','🎸','🎹',
];

// Labels for select dropdowns
const NATURE_OPTIONS = [
  { v: 'growth',        l: '成長（growth）' },
  { v: 'maintenance',   l: '維持（maintenance）' },
  { v: 'obligation',    l: '必要（obligation）' },
  { v: 'recovery',      l: '恢復（recovery）' },
  { v: 'entertainment', l: '娛樂（entertainment）' },
];
const VALUE_OPTIONS = [
  { v: 'S', l: 'S — 明顯讓你變強' },
  { v: 'A', l: 'A — 有實質幫助' },
  { v: 'B', l: 'B — 維持運轉' },
  { v: 'D', l: 'D — 放鬆消遣' },
];
const DIFFICULTY_OPTIONS = [
  { v: '0.4', l: '低（5-15 分鐘，可立刻開始）' },
  { v: '0.7', l: '中（15-45 分鐘，需切換狀態）' },
  { v: '1.0', l: '高（45 分鐘以上，需持續專注）' },
];
const RESISTANCE_OPTIONS = [
  { v: '1.0', l: '低（本來就願意做）' },
  { v: '1.2', l: '中（需要提醒自己）' },
  { v: '1.4', l: '高（很想拖延或逃避）' },
];

// Pro feature highlights — shared by the Pro card grid and the ! info popovers
const PRO_FEAT_DETAILS = [
  { icon: '∞', label: '完整歷史紀錄',
    detail: '免費版僅保留 30 天紀錄。Pro 永久保留所有打卡與 XP 歷程，讓你看見真實的成長曲線。' },
  { icon: '🛡️', label: 'Streak Shield',
    detail: '每月獲得 2 張保護卡。偶爾忘記打卡？用盾牌抵擋中斷，連勝不歸零。' },
  { icon: '📈', label: 'Habit Heatmap',
    detail: '完整熱力圖顯示全年每日活躍度。免費版僅 90 天。一眼看出哪幾週你最拼。' },
  { icon: '📤', label: 'CSV 匯出',
    detail: '一鍵匯出所有打卡紀錄為 CSV，可匯入 Excel / Notion 做進一步分析，資料永遠是你的。' },
];

// ── Pro upgrade section ───────────────────────────────────────────────────────
function _proSectionHtml() {
  const isPro    = storage.isProUser();
  const isTrial  = storage.isTrialUser();
  const daysLeft = storage.getTrialDaysRemaining();
  const expiry   = storage.getProExpiry();

  // ── Active Pro (paid, not trial) ─────────────────────────────────────────
  if (storage.isPaidProUser()) {
    const expiryStr = expiry
      ? `有效期至 ${new Date(expiry).toLocaleDateString('zh-TW')}`
      : '終身方案';
    return `
      <div class="pro-active-banner">
        <span class="pro-active-icon">✦</span>
        <div>
          <div class="pro-active-title">你已是 Orbit Pro 用戶</div>
          <div class="pro-active-sub">${expiryStr}</div>
        </div>
      </div>
      <div class="pro-feat-grid">
        <div class="pro-feat-item" data-feat="0"><span class="pro-feat-item-icon">∞</span><span class="pro-feat-item-label">完整歷史紀錄</span><button class="pro-feat-info-btn" data-feat="0" aria-label="說明">!</button></div>
        <div class="pro-feat-item" data-feat="1"><span class="pro-feat-item-icon">🛡️</span><span class="pro-feat-item-label">Streak Shield</span><button class="pro-feat-info-btn" data-feat="1" aria-label="說明">!</button></div>
        <div class="pro-feat-item" data-feat="2"><span class="pro-feat-item-icon">📈</span><span class="pro-feat-item-label">Habit Heatmap</span><button class="pro-feat-info-btn" data-feat="2" aria-label="說明">!</button></div>
        <div class="pro-feat-item" data-feat="3"><span class="pro-feat-item-icon">📤</span><span class="pro-feat-item-label">CSV 匯出</span><button class="pro-feat-info-btn" data-feat="3" aria-label="說明">!</button></div>
      </div>
      <div class="pro-feat-teaser pro-feat-teaser--active">✦ 更多功能持續釋出中，感謝你成為早期支持者</div>`;
  }

  // ── Trial countdown bar ───────────────────────────────────────────────────
  // PRO-014C: the fill used to be `(15 - daysLeft) / 15`, which hardcoded the
  // trial length here. The server owns it (pro_trial_duration()), so the span
  // is computed from the real start and end instead; null means the start is
  // unknown and the bar is omitted rather than drawn from a guess.
  const trialProgress = storage.getTrialProgressPercent();
  const trialBarHtml = trialProgress === null ? '' : `
      <div class="pro-trial-bar-track">
        <div class="pro-trial-bar-fill" style="width:${trialProgress}%"></div>
      </div>`;
  const trialHtml = isTrial ? `
    <div class="pro-trial-status">
      <div class="pro-trial-top">
        <span class="pro-trial-label">免費試用中</span>
        <span class="pro-trial-days"><strong>${daysLeft}</strong> 天後到期</span>
      </div>${trialBarHtml}
    </div>
    <div class="pro-section-divider"></div>` : '';

  // ── Feature highlights (2×2 grid) ────────────────────────────────────────
  const featItemsHtml = PRO_FEAT_DETAILS.map((f, i) => `
    <div class="pro-feat-item" data-feat="${i}">
      <span class="pro-feat-item-icon">${f.icon}</span>
      <span class="pro-feat-item-label">${f.label}</span>
      <button class="pro-feat-info-btn" data-feat="${i}" aria-label="說明">!</button>
    </div>`).join('');
  const featGrid = `
    <div class="pro-feat-grid">${featItemsHtml}</div>
    <div class="pro-feat-teaser">✦ 還有 Pro 專屬隱藏福利，升級後自行發現</div>
    <div class="pro-section-divider"></div>`;

  // ── Anchor: always-visible yearly plan ───────────────────────────────────
  const anchorHtml = `
    <div class="pro-anchor-plan">
      <div class="pro-anchor-badge">最多人選擇</div>
      <div class="pro-anchor-row">
        <div class="pro-anchor-info">
          <div class="pro-anchor-label">年費方案</div>
          <div class="pro-anchor-price">NT$699<span class="pro-anchor-unit">/年</span></div>
          <div class="pro-anchor-desc">≈ NT$58/月 &nbsp;·&nbsp; 省 41%</div>
        </div>
        <button class="pro-anchor-btn" id="pro-subscribe-yearly">立即訂閱</button>
      </div>
      <button class="pro-view-all-btn" id="pro-view-all">查看全部方案 ↓</button>
    </div>
    <div class="pro-notice">升級後立即生效 · 試用期間資料全部保留</div>`;

  // ── Streak unlock progress (free, non-trial, not yet unlocked) ──────────────
  // PRO-014L2: the server grants it, so a guest (no account) cannot get it.
  const streakDays = state.user?.streakDays || 0;
  const streakUnlockGuestHtml = `
    <div class="streak-unlock-row streak-unlock-guest" style="margin-bottom:16px">
      <div class="streak-unlock-label">
        <span>🔓 連勝解鎖 Pro</span>
        <span class="streak-unlock-count">需要登入帳號</span>
      </div>
      <div class="streak-unlock-hint">登入帳號後，達成 45 天連勝可獲得 30 天免費 Pro。</div>
    </div>
    <div class="pro-section-divider"></div>`;
  const streakUnlockHtml = (isPro || state.user?.streakUnlockUsed) ? ''
    : !hasStoredSession() ? streakUnlockGuestHtml : `
    <div class="streak-unlock-row" style="margin-bottom:16px">
      <div class="streak-unlock-label">
        <span>🔓 連勝解鎖 Pro</span>
        <span class="streak-unlock-count">${Math.min(streakDays, 45)}/45 天</span>
      </div>
      <div class="streak-unlock-track">
        <div class="streak-unlock-fill" style="width:${Math.min(100, Math.round(streakDays / 45 * 100))}%"></div>
      </div>
      <div class="streak-unlock-hint">達成 45 天連勝，自動解鎖 30 天免費 Pro！</div>
    </div>
    <div class="pro-section-divider"></div>`;

  return `${trialHtml}${streakUnlockHtml}${featGrid}${anchorHtml}`;
}

// ── Feature info popover ─────────────────────────────────────────────────────
function _showFeatPopover(anchor, feat) {
  document.getElementById('pro-feat-popover')?.remove();

  const pop = document.createElement('div');
  pop.id = 'pro-feat-popover';
  pop.className = 'pro-feat-popover';
  pop.innerHTML = `
    <div class="pro-feat-pop-title">${feat.icon} ${feat.label}</div>
    <div class="pro-feat-pop-body">${feat.detail}</div>
  `;
  document.body.appendChild(pop);

  // Position below the anchor button
  const rect = anchor.getBoundingClientRect();
  const popW = 240;
  let left = rect.left + rect.width / 2 - popW / 2;
  left = Math.max(12, Math.min(left, window.innerWidth - popW - 12));
  pop.style.top  = `${rect.bottom + window.scrollY + 8}px`;
  pop.style.left = `${left}px`;

  const dismiss = () => {
    pop.classList.add('pro-feat-popover-out');
    setTimeout(() => pop.remove(), 180);
    document.removeEventListener('click', dismiss);
  };
  setTimeout(() => document.addEventListener('click', dismiss), 0);
}

// ── Pro bottom sheet ─────────────────────────────────────────────────────────
function _showProSheet() {
  if (document.getElementById('pro-sheet-overlay')) return;

  const overlay = document.createElement('div');
  overlay.id = 'pro-sheet-overlay';
  overlay.className = 'pro-sheet-overlay';

  overlay.innerHTML = `
    <div class="pro-sheet" id="pro-sheet">
      <div class="pro-sheet-handle"></div>
      <div class="pro-sheet-title">選擇 Orbit Pro 方案</div>
      <div class="pro-sheet-sub">升級後立即生效，隨時可取消</div>

      <div class="pro-sheet-plan pro-sheet-featured" data-plan="yearly">
        <div class="pro-sheet-plan-badge">省 41%</div>
        <div class="pro-sheet-plan-info">
          <div class="pro-sheet-plan-label">年費方案</div>
          <div class="pro-sheet-plan-price">NT$699<span class="pro-sheet-plan-unit">/年</span></div>
          <div class="pro-sheet-plan-desc">≈ NT$58/月</div>
        </div>
        <button class="pro-sheet-plan-btn pro-sheet-btn-primary" data-plan="yearly">選擇</button>
      </div>

      <div class="pro-sheet-plan" data-plan="monthly">
        <div class="pro-sheet-plan-info">
          <div class="pro-sheet-plan-label">月費方案</div>
          <div class="pro-sheet-plan-price">NT$99<span class="pro-sheet-plan-unit">/月</span></div>
          <div class="pro-sheet-plan-desc">隨時取消</div>
        </div>
        <button class="pro-sheet-plan-btn pro-sheet-btn-secondary" data-plan="monthly">選擇</button>
      </div>

      <div class="pro-sheet-plan" data-plan="lifetime">
        <div class="pro-sheet-plan-info">
          <div class="pro-sheet-plan-label">終身方案</div>
          <div class="pro-sheet-plan-price">NT$1,999<span class="pro-sheet-plan-unit"> 一次</span></div>
          <div class="pro-sheet-plan-desc">永久使用，不再續費</div>
        </div>
        <button class="pro-sheet-plan-btn pro-sheet-btn-secondary" data-plan="lifetime">選擇</button>
      </div>

      <div class="pro-sheet-notice">金流整合即將上線，敬請期待</div>
    </div>
  `;

  document.body.appendChild(overlay);

  const close = () => {
    overlay.classList.add('pro-sheet-overlay-out');
    document.getElementById('pro-sheet')?.classList.add('pro-sheet-out');
    setTimeout(() => overlay.remove(), 280);
  };

  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  overlay.querySelectorAll('.pro-sheet-plan-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      window.showToast('金流整合即將上線，敬請期待！');
      close();
    });
  });
}

// ── Dev tools ─────────────────────────────────────────────────────────────────

function _isDevMode() {
  const host = window.location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1';
  const isNgrok = host.endsWith('.ngrok-free.dev') || host.endsWith('.ngrok-free.app') || host.endsWith('.ngrok.app') || host.endsWith('.ngrok.io');
  return isLocal || isNgrok || localStorage.getItem(FLAG_DEV_PANEL) === '1';
}

// PS-250A: the same key as ASSET_GALLERY_FLAG in personalSpace/v2/ui/assetGallery.js.
// Not imported: this module is on the boot path, and a module missing from an
// older cache would stop the whole app from starting (INFRA-105).
const DEV_ASSET_GALLERY_KEY = 'orbit_dev_asset_gallery';

function _devAssetGalleryEnabled() {
  try {
    return localStorage.getItem(DEV_ASSET_GALLERY_KEY) === '1';
  } catch {
    return false;
  }
}

function _devSetAssetGallery(enabled) {
  try {
    if (enabled) localStorage.setItem(DEV_ASSET_GALLERY_KEY, '1');
    else localStorage.removeItem(DEV_ASSET_GALLERY_KEY);
  } catch {
    // Blocked storage: the gallery stays off.
  }
}

export const DEV_RESET_CONFIRM = [
  '清除這台裝置上殘留的模擬資料，並從雲端重新載入：',
  '・模擬期間獲得的 XP 與連勝變動會被捨棄，已記錄的 Session 會保留。',
  '・個人空間會依雲端資料重新建立，開場 Gold 可能因此偏低；尚未播放的世界變化會遺失。',
  '・清除後若離線，需要等連線後重新登入。',
  '確定清除？',
].join('\n');

export const DEV_RESET_CONFIRM_GUEST = [
  '遊客資料只存在這台裝置，清除殘留時會把模擬前的備份寫回：',
  '・模擬期間獲得的 XP 與連勝變動會被捨棄，已記錄的 Session 會保留。',
  '・個人空間會依本機資料重新建立，開場 Gold 可能因此偏低；尚未播放的世界變化會遺失。',
  '確定清除？',
].join('\n');

/**
 * PRO-014Q S0: restoring the backup into the user used to leave the simulated
 * values in pending profiles, which the next launch pushed to `profiles`.
 * Discard everything the simulation could have touched and reload instead.
 * A guest has nothing on the server to reload, so its own backup is put back
 * as the local user (B1); every other case deletes the local user.
 *
 * Q6: the simulations are gone, so this only clears what an older version
 * left behind. A backup that still exists keeps failing closed (no profile
 * upload, no entitlement refresh) until this runs.
 */
let _devResetInFlight = false;

async function _devReset() {
  // The old page stays clickable until the reload commits. A second click
  // there no longer finds the backup and would run the signed-in cleanup,
  // deleting the guest profile that was just restored.
  if (_devResetInFlight || !localStorage.getItem(FLAG_DEV_BACKUP)) return;
  _devResetInFlight = true;
  try {
    const guestBackup = await db.readGuestDevBackup();
    if (!localStorage.getItem(FLAG_DEV_BACKUP)) return;
    if (!confirm(guestBackup ? DEV_RESET_CONFIRM_GUEST : DEV_RESET_CONFIRM)) return;
    storage.discardDevSimulation({ restoreUser: guestBackup });
    removeAllPersonalSpaceV2States();
    location.reload();
  } finally {
    _devResetInFlight = false;
  }
}

// HW-112C2b: the proof photo buttons of the account card. Signed in, the
// photos are backed up: "clear this device" keeps the cloud copies, and
// "delete all" removes those too. A guest's photos exist only here.
function _proofAccountSignedIn() {
  return Boolean(state.user?.id) && hasStoredSession();
}

function _proofButtonsHtml() {
  const signedIn = _proofAccountSignedIn();
  const { count, kb } = accountProofStats(state.sessions);
  const label = signedIn ? '🗑 清除這台裝置的佐證照片' : '🗑 刪除佐證照片';
  // Signed in, there may be downloaded copies even with no photo taken here:
  // the button stays available.
  const detail = count > 0
    ? `（${count} 張，約 ${kb} KB${signedIn ? '，與下載的副本' : ''}）`
    : signedIn ? '（下載的副本）' : '（這台裝置沒有）';
  const clear = count > 0 || signedIn
    ? `<button class="btn btn-outline btn-sm" id="proof-clear-btn" style="margin-bottom:10px;width:100%;color:var(--text-muted)">${label}${detail}</button>`
    : `<button class="btn btn-outline btn-sm" id="proof-clear-btn" style="margin-bottom:10px;width:100%;opacity:0.4" disabled>${label}${detail}</button>`;
  const deleteAll = signedIn
    ? '<button class="btn-text-danger" id="proof-delete-all-btn" style="display:block;margin-bottom:10px">刪除所有佐證照片（包括雲端）</button>'
    : '';
  return clear + deleteAll;
}

function _devPanelHtml() {
  if (!_isDevMode()) return '';

  const hasBackup = !!localStorage.getItem(FLAG_DEV_BACKUP);
  const proLabel  = storage.isPaidProUser() ? '付費 Pro' : storage.isTrialUser() ? '試用' : '免費';

  // PRO-014Q Q6: level and Pro simulations wrote fake values into the real
  // user and leaked through every path that saves it. Test with the fixed
  // test accounts instead (docs/pro-test-accounts.md); this panel only reads.
  return `
    <div class="card" style="border:1.5px solid rgba(245,158,11,0.35);background:rgba(245,158,11,0.04)">
      <div class="card-title" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span style="color:#f59e0b">🛠 開發者工具</span>
        <span style="font-size:11px;color:var(--text-muted);font-weight:400">localhost · 不影響雲端紀錄</span>
        ${hasBackup ? '<span style="font-size:11px;color:#ef4444;font-weight:600">● 有殘留的模擬資料</span>' : ''}
      </div>

      ${hasBackup ? `
      <div style="background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.2);border-radius:8px;padding:8px 12px;font-size:12px;color:#ef4444;margin-bottom:14px">
        ⚠️ 這台裝置留有舊版開發者面板的模擬資料，Supabase profile 同步與 Pro 授權更新已暫停。請按下方按鈕清除。
      </div>` : ''}

      <div style="display:flex;flex-direction:column;gap:16px">

        <div style="font-size:12px;color:var(--text-muted)">
          會員狀態：${proLabel} · ${getProEntitlementSource()} source。要測試不同等級或 Pro 狀態，請登入測試帳號（docs/pro-test-accounts.md）。
        </div>

        <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-muted)">
          <input type="checkbox" id="dev-asset-gallery" ${_devAssetGalleryEnabled() ? 'checked' : ''}>
          在「空間」顯示全部 3D 資產
        </label>

        ${hasBackup ? `
        <button class="btn-text-danger" id="dev-reset" style="text-align:left">🧹 清除殘留的模擬資料並重新載入</button>` : ''}

      </div>
    </div>`;
}

// ── HW-107: location context (opt-in, device-local) ─────────────────────────

const PLACE_NAMES = { home: '家', work: '公司' };

function _placeContextHtml() {
  if (!supportsGeolocation()) {
    return `
    <div class="card">
      <div class="card-title">📍 位置情境（實驗）</div>
      <p style="font-size:12px;color:var(--text-muted)">這台裝置不支援定位。</p>
    </div>`;
  }
  const ctx = loadPlaceContext(state.user?.id);
  const placeRow = label => `
      <div class="mode-row" style="margin-top:10px">
        <div class="mode-info">
          <div class="mode-name">${PLACE_NAMES[label]}</div>
          <div class="mode-desc">${ctx.places[label] ? '已設定' : '未設定'}</div>
        </div>
        <button class="btn btn-outline btn-sm" data-place-set="${label}" ${ctx.enabled ? '' : 'disabled'}>設為目前位置</button>
      </div>`;
  return `
    <div class="card" id="place-context-card">
      <div class="card-title">📍 位置情境（實驗）</div>
      <p style="font-size:12px;color:var(--text-muted);margin-bottom:12px">
        依你在家、在公司或在外面，於首頁提示適合的任務。只在這台裝置保存你指定的粗略位置（約 100 公尺），不會上傳或同步。
      </p>
      <div class="mode-row">
        <div class="mode-info">
          <div class="mode-name">啟用位置情境</div>
          <div class="mode-desc">開啟後才會在首頁讀取一次粗略位置</div>
        </div>
        <label class="toggle-switch">
          <input type="checkbox" id="place-context-toggle" ${ctx.enabled ? 'checked' : ''}>
          <span class="toggle-slider"></span>
        </label>
      </div>
      ${placeRow('home')}
      ${placeRow('work')}
      <button class="btn-text-danger" id="place-context-clear" style="margin-top:12px;text-align:left">清除位置資料</button>
    </div>`;
}

// ── Leaderboard opt-in and public name (PRO-014E2) ───────────────────────────
//
// The leaderboard shows a name the user picks for it (profiles.display_name,
// migration 018), never the account name. Joining asks for that name first;
// leaving keeps it for next time. Both writes wait for the server (see
// leaderboardPublic.js) and change local state only once it has answered.
// The card's own state outlives _renderView() but not leaving the page
// (renderSettings resets it), and belongs to one account.
let _lbOwnerId = null;
let _lbEditor = null;   // null | 'enable' | 'rename'
let _lbDraft = '';
let _lbError = '';
let _lbBusy = false;

function _resetLeaderboardCardFor(ownerId) {
  if (_lbOwnerId === ownerId) return;
  _lbOwnerId = ownerId;
  _lbEditor = null;
  _lbDraft = '';
  _lbError = '';
}

function _leaderboardCardHtml() {
  // A guest has no profile on the server; the leaderboard needs an account.
  if (!state.user?.id || !hasStoredSession()) {
    return `
    <div class="card" id="leaderboard-card">
      <div class="card-title">🏆 排行榜</div>
      <div class="mode-desc" id="lb-settings-guest">登入帳號後才能加入排行榜。遊客的資料只存在這台裝置，不會公開。</div>
    </div>`;
  }
  _resetLeaderboardCardFor(state.user.id);
  const isPublic = state.user.isPublic === true;
  const name = typeof state.user.displayName === 'string' && state.user.displayName
    ? state.user.displayName
    : null;
  const disabled = _lbBusy ? 'disabled' : '';
  const desc = isPublic && name
    ? `排行榜上的名稱：<b id="lb-current-name" style="overflow-wrap:anywhere">${escHtml(name)}</b>`
    : isPublic
      ? '已開啟，但還沒有公開名稱，所以不會出現在排行榜'
      : '目前不公開，不會出現在排行榜';
  const nameButton = name
    ? `<button class="btn btn-outline btn-sm" id="lb-name-edit" ${disabled}>修改名稱</button>`
    : isPublic
      ? `<button class="btn btn-outline btn-sm" id="lb-name-edit" ${disabled}>設定名稱</button>`
      : '';
  const editor = _lbEditor ? `
      <div class="form-group" id="lb-name-editor" style="margin-top:12px">
        <label class="form-label" for="lb-name-input">公開名稱</label>
        <input class="form-input" id="lb-name-input" autocomplete="off" enterkeyhint="done"
               aria-describedby="lb-name-error" aria-invalid="${_lbError ? 'true' : 'false'}"
               value="${escHtml(_lbDraft)}" ${disabled}>
        <div style="font-size:11px;color:var(--text-muted);margin-top:6px">
          其他使用者會在排行榜看到這個名稱（最多 20 個字），不必使用真名；帳號名稱不會公開。
        </div>
        <div class="lb-settings-error" id="lb-name-error" role="alert"
             style="font-size:12px;color:var(--danger);margin-top:6px">${escHtml(_lbError)}</div>
        <div style="display:flex;gap:8px;margin-top:10px">
          <button class="btn btn-outline btn-sm" id="lb-name-cancel" ${disabled}>取消</button>
          <button class="btn btn-primary btn-sm" id="lb-name-save" ${disabled}>${_lbEditor === 'enable' ? '儲存並加入排行榜' : '儲存名稱'}</button>
        </div>
      </div>` : '';
  const toggleError = !_lbEditor && _lbError ? `
      <div class="lb-settings-error" id="lb-settings-error" role="alert"
           style="font-size:12px;color:var(--danger);margin-top:8px">${escHtml(_lbError)}</div>` : '';
  return `
    <div class="card" id="leaderboard-card">
      <div class="card-title">🏆 排行榜</div>
      <div class="mode-row">
        <div class="mode-info">
          <div class="mode-name">顯示於排行榜</div>
          <div class="mode-desc" id="lb-settings-desc">${desc}</div>
        </div>
        <label class="toggle-switch">
          <input type="checkbox" id="public-toggle" ${isPublic ? 'checked' : ''} ${disabled}>
          <span class="toggle-slider"></span>
        </label>
      </div>
      ${!_lbEditor && nameButton ? `<div style="margin-top:8px">${nameButton}</div>` : ''}
      ${toggleError}
      ${editor}
    </div>`;
}

function _openLeaderboardEditor(container, mode) {
  // Opening the editor that is already open (a second tap on the toggle)
  // keeps what was typed.
  if (_lbEditor !== mode) {
    _lbDraft = mode === 'rename' ? (state.user?.displayName ?? '') : '';
    _lbError = '';
  }
  _lbEditor = mode;
  _renderView(container);
  container.querySelector('#lb-name-input')?.focus();
}

function _bindLeaderboardCard(container) {
  container.querySelector('#public-toggle')?.addEventListener('change', event => {
    const turnOn = event.target.checked;
    if (!state.user?.id || _lbBusy) {
      event.target.checked = !turnOn;
      return;
    }
    if (!turnOn) {
      _lbEditor = null;
      _savePublicSettings(container, { isPublic: false });
    } else if (state.user.displayName) {
      _lbEditor = null;
      _savePublicSettings(container, { isPublic: true });
    } else {
      // No public name yet: ask for one first; joining happens on save.
      event.target.checked = false;
      _openLeaderboardEditor(container, 'enable');
    }
  });
  container.querySelector('#lb-name-edit')?.addEventListener('click', () => {
    _openLeaderboardEditor(container, state.user?.isPublic && !state.user?.displayName ? 'enable' : 'rename');
  });
  const input = container.querySelector('#lb-name-input');
  input?.addEventListener('input', () => {
    _lbDraft = input.value;
    // Drop an old message once the name it was about has changed.
    if (_lbError) _showLeaderboardNameError(container, '');
  });
  input?.addEventListener('keydown', event => {
    // Safari reports the Enter that ends an IME composition with
    // isComposing false but keyCode 229; that Enter picks a candidate.
    if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      _saveLeaderboardName(container);
    }
  });
  container.querySelector('#lb-name-cancel')?.addEventListener('click', () => {
    _lbEditor = null;
    _lbDraft = '';
    _lbError = '';
    _renderView(container);
  });
  container.querySelector('#lb-name-save')?.addEventListener('click', () => _saveLeaderboardName(container));
}

function _showLeaderboardNameError(container, message) {
  _lbError = message;
  const el = container.querySelector('#lb-name-error');
  if (el) el.textContent = message;
  container.querySelector('#lb-name-input')?.setAttribute('aria-invalid', message ? 'true' : 'false');
}

function _saveLeaderboardName(container) {
  if (_lbBusy || !_lbEditor) return;
  // Phone keyboards add a space after a suggested word; spaces at either end
  // are never part of a valid name, so drop them instead of refusing.
  const name = _lbDraft.replace(/^ +| +$/g, '');
  const problem = displayNameProblem(name);
  if (problem) {
    _showLeaderboardNameError(container, DISPLAY_NAME_MESSAGES[problem]);
    return;
  }
  _savePublicSettings(container, _lbEditor === 'enable'
    ? { displayName: name, isPublic: true }
    : { displayName: name });
}

async function _savePublicSettings(container, changes) {
  const ownerId = state.user?.id;
  if (!ownerId || _lbBusy) return;
  _lbBusy = true;
  _lbError = '';
  // Disable in place: a full re-render now would flip the toggle back to the
  // stored value while the request is still out.
  container.querySelectorAll('#leaderboard-card input, #leaderboard-card button')
    .forEach(el => { el.disabled = true; });
  try {
    const saved = await savePublicSettings(ownerId, changes);
    // Signed out or switched accounts while the request was out: the answer
    // belongs to the previous account and must not touch the current one.
    if (state.user?.id !== ownerId) return;
    state.user.isPublic = saved.isPublic;
    state.user.displayName = saved.displayName;
    // Local copy only: these two fields are not part of the profile push.
    storage.saveUserLocal(state.user, ownerId);
    // A choice about joining supersedes an opt-out kept from an older version;
    // a rename is not such a choice and leaves it to be sent.
    // Optional call: a stale cached storage.js may lack it (INFRA-105).
    if ('isPublic' in changes) storage.clearLeaderboardOptOutPending?.(ownerId);
    clearLeaderboardCacheV2();
    _lbEditor = null;
    _lbDraft = '';
  } catch (err) {
    console.warn('Leaderboard settings save failed:', err);
    if (state.user?.id !== ownerId) return;
    _lbError = isNameRuleViolation(err) ? DISPLAY_NAME_MESSAGES.server : DISPLAY_NAME_MESSAGES.network;
  } finally {
    _lbBusy = false;
    if (container.isConnected && container.querySelector('#leaderboard-card')) _renderView(container);
  }
}

// Bumped by every place action. A position that resolves after the user cleared
// the data or switched the mode off belongs to a cancelled request and must not
// be written back.
let _placeRequestSeq = 0;

function _bindPlaceContext(container) {
  const ownerId = state.user?.id;
  container.querySelector('#place-context-toggle')?.addEventListener('change', event => {
    _placeRequestSeq += 1;
    savePlaceContext(ownerId, { enabled: event.target.checked });
    resetPlaceHintCache();
    _renderView(container);
  });
  container.querySelectorAll('[data-place-set]').forEach(button => {
    button.addEventListener('click', async () => {
      const label = button.dataset.placeSet;
      button.disabled = true;
      const request = ++_placeRequestSeq;
      try {
        const position = await getCoarsePosition({ maximumAgeMs: 0 });
        if (request !== _placeRequestSeq) return;
        savePlaceContext(ownerId, { places: { [label]: position } });
        resetPlaceHintCache();
        window.showToast(`已把目前位置設為「${PLACE_NAMES[label]}」`);
      } catch {
        if (request !== _placeRequestSeq) return;
        window.showToast('無法取得位置，請確認已允許定位');
      }
      // The router reuses the page container; only repaint if settings is still shown.
      if (container.isConnected && container.querySelector('#place-context-card')) _renderView(container);
    });
  });
  container.querySelector('#place-context-clear')?.addEventListener('click', () => {
    _placeRequestSeq += 1;
    clearPlaceContext(ownerId);
    resetPlaceHintCache();
    window.showToast('位置資料已清除');
    _renderView(container);
  });
}

// ── Main render ──────────────────────────────────────────────────────────────
export function renderSettings(container) {
  // Entering the page starts the leaderboard card fresh; re-renders within the
  // page (_renderView) keep an open name editor and its draft.
  _lbOwnerId = null;
  _renderView(container);
}

// Already on the settings page — no navigation, scroll as soon as possible.
function _goToProCard() {
  goToProCard({ navigate: false, delayMs: 50 });
}

function _themeCardHtml(t, currentTheme, locked = false) {
  if (locked) {
    return `
    <div class="theme-card theme-card--locked" data-theme-id="${t.id}" data-locked="true">
      <div class="theme-preview">
        <div class="tp-bg" style="background:${t.colors[2]}">
          <div class="tp-surface">
            <div class="tp-primary" style="background:${t.colors[0]}"></div>
            <div class="tp-accent"  style="background:${t.colors[1]}"></div>
          </div>
        </div>
        <div class="theme-lock-overlay"><span class="pro-badge--inline">✦ Pro</span></div>
      </div>
      <div class="theme-name">${t.icon} ${t.name}</div>
    </div>
  `;
  }
  return `
    <div class="theme-card ${t.id === currentTheme ? 'active' : ''}" data-theme-id="${t.id}">
      <div class="theme-preview">
        <div class="tp-bg" style="background:${t.colors[2]}">
          <div class="tp-surface">
            <div class="tp-primary" style="background:${t.colors[0]}"></div>
            <div class="tp-accent"  style="background:${t.colors[1]}"></div>
          </div>
        </div>
      </div>
      <div class="theme-name">${t.icon} ${t.name}</div>
      ${t.id === currentTheme ? '<div class="theme-check">✓</div>' : ''}
    </div>
  `;
}

function _renderView(container) {
  const currentTheme          = storage.getTheme();
  const currentUiSkin         = storage.getUiSkin();
  const randomThemeEnabled    = storage.getRandomThemeEnabled();
  const hasBg = !!storage.getBgImage();

  const isPro             = storage.isProUser();
  const FREE_IDS          = new Set(['dark-purple', 'aurora-blue', 'emerald', 'flame', 'neon-pink']);
  const themeGrid         = THEMES.map(t => _themeCardHtml(t, currentTheme, !isPro && !FREE_IDS.has(t.id))).join('');
  const themeGridNew      = THEMES_NEW.map(t => _themeCardHtml(t, currentTheme, !isPro)).join('');
  const themeGridCreative = THEMES_CREATIVE.map(t => _themeCardHtml(t, currentTheme, !isPro)).join('');

  const TASKS_PREVIEW = 4;
  const isAdvanced = state.user?.mode === 'advanced';
  const _taskItemHtml = t => {
    const vcls    = t.value === 'S' ? 'badge-s' : t.value === 'A' ? 'badge-a' : t.value === 'B' ? 'badge-b' : 'badge-d';
    const canEdit = isAdvanced || !t.isDefault;
    return `
      <div class="log-item">
        ${t.iconImg
          ? `<img src="${escHtml(t.iconImg)}" class="log-icon-img">`
          : `<span class="log-emoji">${escHtml(t.emoji || '🎯')}</span>`}
        <div class="log-info">
          <div class="log-name">${escHtml(t.name)}${t.isDefault ? ' <span class="badge-default">預設</span>' : ''}</div>
          <div class="log-time">
            <span class="badge ${vcls}">${t.value}</span>
            ${t.category === 'focus' ? '<span class="badge badge-nature">專注</span>' : '<span class="badge badge-nature">即時</span>'}
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-shrink:0">
          ${canEdit
            ? `<button class="btn btn-outline btn-sm" data-edit="${t.id}">編輯</button>
               <button class="btn-danger-sm" data-del="${t.id}">刪除</button>`
            : `<span style="font-size:12px;color:var(--text-muted);padding:0 4px">🔒</span>`}
        </div>
      </div>
    `;
  };
  const tasksHtml = state.tasks.length
    ? (() => {
        const visible = state.tasks.slice(0, TASKS_PREVIEW).map(_taskItemHtml).join('');
        const hidden  = state.tasks.slice(TASKS_PREVIEW).map(_taskItemHtml).join('');
        const expandBtn = hidden
          ? `<div id="tasks-expand-row" style="text-align:center;margin-top:6px">
               <button class="btn btn-outline btn-sm" id="tasks-expand-btn">展開全部（共 ${state.tasks.length} 項）</button>
             </div>`
          : '';
        return `${visible}${hidden ? `<div id="tasks-extra" class="hidden">${hidden}</div>` : ''}${expandBtn}`;
      })()
    : `<div class="empty-state"><div class="empty-icon">🎯</div><p>還沒有任何任務</p></div>`;

  container.innerHTML = `
    <div class="section-title">⚙️ 設定</div>

    <!-- UI skin -->
    <div class="card">
      <div class="card-title">UI Skin</div>
      <div class="mode-row">
        <div class="mode-info">
          <div class="mode-name">Modern UI</div>
          <div class="mode-desc">切換為新的系統化視覺語言</div>
        </div>
        <label class="toggle-switch">
          <input type="checkbox" id="ui-skin-toggle" ${currentUiSkin === 'modern' ? 'checked' : ''}>
          <span class="toggle-slider"></span>
        </label>
      </div>
    </div>

    <!-- Theme -->
    <div class="card">
      <div class="card-title">🎨 App 主題</div>
      <div class="mode-row" style="margin-bottom:14px">
        <div class="mode-info">
          <div class="mode-name">每日隨機主題</div>
          <div class="mode-desc">每天自動套用一個隨機主題</div>
        </div>
        ${isPro
          ? `<label class="toggle-switch">
               <input type="checkbox" id="random-theme-toggle" ${randomThemeEnabled ? 'checked' : ''}>
               <span class="toggle-slider"></span>
             </label>`
          : `<button class="theme-toggle-lock" id="random-theme-lock" aria-label="升級 Pro 解鎖">🔒</button>`
        }
      </div>
      <div class="theme-section-label">經典主題</div>
      <div class="theme-grid">${themeGrid}</div>
      <div class="theme-section-label" style="margin-top:16px">新風格</div>
      <div class="theme-grid">${themeGridNew}</div>
      <div class="theme-section-label" style="margin-top:16px">創意主題</div>
      <div class="theme-grid">${themeGridCreative}</div>
    </div>

    <!-- Background -->
    <div class="card">
      <div class="card-title">🖼️ 背景圖片</div>
      <div class="bg-preview-row">
        <div class="bg-thumb" id="bg-thumb">
          ${hasBg
            ? `<img src="${escHtml(storage.getBgImage())}" style="width:100%;height:100%;object-fit:cover;border-radius:8px;">`
            : '<span style="font-size:28px">🏔️</span>'}
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;flex:1">
          <button class="btn btn-outline btn-sm" id="bg-upload-btn">上傳圖片</button>
          ${hasBg ? `<button class="btn btn-sm" style="background:rgba(239,68,68,0.15);color:var(--danger);border:1px solid rgba(239,68,68,0.3)" id="bg-clear-btn">移除背景</button>` : ''}
        </div>
      </div>
      <input type="file" id="bg-input" accept="image/*" style="display:none">
      <div style="font-size:11px;color:var(--text-muted);margin-top:10px">啟用背景圖後，介面自動套用玻璃模糊效果</div>
    </div>

    <!-- Mode -->
    <div class="card">
      <div class="card-title">🔧 操作模式</div>
      <div class="mode-row">
        <div class="mode-info">
          <div class="mode-name">${state.user?.mode === 'advanced' ? '進階模式' : '普通模式'}</div>
          <div class="mode-desc">${state.user?.mode === 'advanced'
            ? '所有任務可自由編輯，包括預設任務的評級與難度'
            : '預設任務鎖定，只能新增自訂任務'}</div>
        </div>
        <label class="toggle-switch">
          <input type="checkbox" id="mode-toggle" ${state.user?.mode === 'advanced' ? 'checked' : ''}>
          <span class="toggle-slider"></span>
        </label>
      </div>
      <div class="mode-warning ${state.user?.mode === 'advanced' ? '' : 'hidden'}" id="mode-warning">
        ⚠️ 進階模式下修改預設任務評級會影響積分公平性，自行負責。
      </div>
    </div>

    <!-- Focus Timer Pro settings -->
    ${(storage.isProUser()) ? `
    <div class="card">
      <span class="pro-badge--corner">✦ Pro 專屬</span>
      <div class="card-title">⏱ 專注計時 Pro 設定</div>
      <div class="mode-row" style="margin-bottom:12px">
        <div class="mode-info">
          <div class="mode-name">完成音效</div>
          <div class="mode-desc">倒數結束或達到有效時間時播放提示音</div>
        </div>
        <label class="toggle-switch">
          <input type="checkbox" id="focus-sound-toggle" ${state.user?.focusSoundEnabled !== false ? 'checked' : ''}>
          <span class="toggle-slider"></span>
        </label>
      </div>
      <div class="mode-row">
        <div class="mode-info">
          <div class="mode-name">預設時長</div>
          <div class="mode-desc">開始專注時的預設倒數分鐘數</div>
        </div>
        <select class="form-input" id="focus-default-min-select" style="width:90px;flex-shrink:0">
          <option value="">不設定</option>
          ${[15, 25, 45, 90].map(m =>
            `<option value="${m}" ${(state.user?.focusDefaultMinutes ?? '') == m ? 'selected' : ''}>${m} 分</option>`
          ).join('')}
        </select>
      </div>
    </div>` : ''}

    <!-- New day start time -->
    <div class="card">
      <div class="card-title">🌅 新的一天開始時間</div>
      <p style="font-size:12px;color:var(--text-muted);margin-bottom:12px">
        凌晨到此時間前開啟 App，仍算前一天（適合夜貓子）。
      </p>
      <div class="mode-row">
        <div class="mode-info">
          <div class="mode-name">起始時間</div>
          <div class="mode-desc">達此時間後才視為新的一天（預設 05:00）</div>
        </div>
        <select class="form-input" id="new-day-hour-select" style="width:90px;flex-shrink:0">
          ${[0,1,2,3,4,5,6,7,8].map(h =>
            `<option value="${h}" ${(state.user?.newDayHour ?? 5) === h ? 'selected' : ''}>${String(h).padStart(2,'0')}:00</option>`
          ).join('')}
        </select>
      </div>
    </div>

    ${_placeContextHtml()}

    <!-- Tasks -->
    <div class="card">
      <div class="card-title">🎯 任務管理</div>
      <div id="tasks-list">${tasksHtml}</div>
      <button class="btn btn-primary" style="margin-top:12px" id="add-task-btn">+ 新增任務</button>
    </div>

    <!-- Data export (always visible; locked for free users → redirects to Pro card) -->
    <div class="card">
      <span class="pro-badge--corner">✦ Pro 專屬</span>
      <div class="card-title">📤 資料匯出</div>
      <p style="font-size:12px;color:var(--text-muted);margin-bottom:14px">
        ${isPro
          ? '匯出打卡紀錄為 CSV，或產生帶有圖表的 PDF 成長報告。'
          : '升級 Pro，一鍵匯出打卡紀錄 CSV，或產生帶有統計圖表的 PDF 成長報告。'}
      </p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-outline" id="export-csv-btn">${isPro ? '📊 匯出 CSV' : '🔒 匯出 CSV'}</button>
        <button class="btn btn-primary" id="export-pdf-btn">${isPro ? '📄 產生 PDF 報告' : '🔒 產生 PDF 報告'}</button>
      </div>
      ${!isPro ? `<p style="font-size:11px;color:var(--text-muted);margin-top:10px;">點擊了解 Orbit Pro ↓</p>` : ''}
    </div>

    <!-- Leaderboard opt-in (PRO-014E2) -->
    ${_leaderboardCardHtml()}

    <!-- Pro subscription -->
    <div class="card pro-card" id="pro-card">
      <div class="pro-card-header">
        <span class="pro-card-icon">✦</span>
        <div>
          <div class="pro-card-title">Orbit Pro</div>
          <div class="pro-card-sub">解鎖進階功能，支持獨立開發</div>
        </div>
      </div>
      ${_proSectionHtml()}
    </div>

    <!-- Dev tools (localhost only) -->
    ${_devPanelHtml()}

    <!-- Account -->
    <div class="card">
      <div class="card-title">👤 帳號</div>
      <div class="account-row">
        <div class="account-info">
          <div class="account-name">${escHtml(state.user?.name || '使用者')}</div>
          <div class="account-sub" id="account-email">${_cachedEmail ?? '載入中…'}</div>
        </div>
        <button class="btn btn-outline btn-sm" id="signout-btn">登出</button>
      </div>
      <div class="account-divider"></div>
      ${storage.currentManualSync?.()
        ? '<button class="btn btn-outline btn-sm btn-syncing" id="sync-btn" style="margin-bottom:10px;width:100%" disabled>同步中…</button>'
        : '<button class="btn btn-outline btn-sm" id="sync-btn" style="margin-bottom:10px;width:100%">↻ 從雲端同步資料</button>'}
      <div style="font-size:11px;color:var(--text-muted);margin-bottom:10px">版本 ${APP_VERSION}</div>
      <button class="btn btn-outline btn-sm" id="tour-btn" style="margin-bottom:10px;width:100%">重啟新手教學</button>
      ${_proofButtonsHtml()}
      <button class="btn-text-danger" id="reset-btn">清除本機快取資料（重新登入後可從雲端還原）</button>
    </div>
  `;

  _setupListeners(container);
}

// ── Listeners ────────────────────────────────────────────────────────────────
function _setupListeners(container) {
  // UI skin toggle
  container.querySelector('#ui-skin-toggle')?.addEventListener('change', e => {
    applyUiSkin(e.target.checked ? 'modern' : 'classic');
    _renderView(container);
  });

  // Task list expand
  container.querySelector('#tasks-expand-btn')?.addEventListener('click', () => {
    container.querySelector('#tasks-extra')?.classList.remove('hidden');
    container.querySelector('#tasks-expand-row')?.remove();
  });

  // Random theme toggle
  container.querySelector('#random-theme-toggle')?.addEventListener('change', e => {
    const enabled = e.target.checked;
    storage.saveRandomThemeEnabled(enabled);
    if (enabled) {
      // Clear the saved date so applyRandomThemeForToday() picks a fresh theme now
      storage.saveRandomThemeDate('');
      applyRandomThemeForToday();
    }
    _renderView(container);
  });

  // Theme
  container.querySelectorAll('.theme-card:not([data-locked])').forEach(card => {
    card.addEventListener('click', () => {
      applyTheme(card.dataset.themeId);
      _renderView(container);
    });
  });
  container.querySelectorAll('.theme-card[data-locked]').forEach(card => {
    card.addEventListener('click', _goToProCard);
  });
  container.querySelector('#random-theme-lock')?.addEventListener('click', _goToProCard);

  // Background
  container.querySelector('#bg-upload-btn')?.addEventListener('click', () => {
    container.querySelector('#bg-input')?.click();
  });
  container.querySelector('#bg-input')?.addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    // BUG-126: the same file can be chosen again after a failure.
    e.target.value = '';
    let compressed;
    try {
      compressed = await _compressImage(file, 900, 0.72);
    } catch {
      window.showToast('圖片處理失敗，請換一張照片');
      return;
    }
    try {
      applyBgImage(compressed);
    } catch {
      window.showToast('這台裝置的空間不足，背景圖片沒有存下來');
      return;
    }
    _renderView(container);
  });
  const bgClear = container.querySelector('#bg-clear-btn');
  if (bgClear) {
    bgClear.addEventListener('click', () => {
      removeBgImage();
      _renderView(container);
    });
  }

  // Mode toggle
  container.querySelector('#mode-toggle')?.addEventListener('change', e => {
    if (!state.user) return;
    const newMode = e.target.checked ? 'advanced' : 'normal';
    if (newMode === 'advanced') {
      if (!confirm('切換到進階模式後可自由編輯所有任務，包括預設任務的評級。確定切換？')) {
        e.target.checked = false;
        return;
      }
    }
    state.user.mode = newMode;
    storage.saveUser(state.user, state.user?.id ?? null);
    _renderView(container);
  });

  // Focus sound toggle (Pro)
  container.querySelector('#focus-sound-toggle')?.addEventListener('change', e => {
    if (!state.user) return;
    state.user.focusSoundEnabled = e.target.checked;
    storage.saveUser(state.user, state.user?.id ?? null);
  });

  // Focus default minutes (Pro)
  container.querySelector('#focus-default-min-select')?.addEventListener('change', e => {
    if (!state.user) return;
    state.user.focusDefaultMinutes = e.target.value ? Number(e.target.value) : null;
    storage.saveUser(state.user, state.user?.id ?? null);
  });

  // New day hour
  container.querySelector('#new-day-hour-select')?.addEventListener('change', e => {
    if (!state.user) return;
    state.user.newDayHour = Number(e.target.value);
    storage.saveUser(state.user, state.user?.id ?? null);
  });

  // Task CRUD
  container.querySelector('#add-task-btn')?.addEventListener('click', () => {
    _showTaskModal(container, null);
  });
  container.querySelector('#tasks-list')?.addEventListener('click', e => {
    const editId = e.target.dataset.edit;
    const delId  = e.target.dataset.del;
    if (editId) {
      const task = state.tasks.find(t => t.id === editId);
      if (task) _showTaskModal(container, task);
    }
    if (delId) {
      if (!confirm('確定刪除此任務？')) return;
      state.tasks = state.tasks.filter(t => t.id !== delId);
      storage.saveTasks(state.tasks, state.user?.id ?? null);
      _renderView(container);
    }
  });

  // Leaderboard opt-in (PRO-014E2)
  _bindLeaderboardCard(container);

  // Show account email async (cached so re-renders don't flash "載入中…")
  if (!_cachedEmail) {
    import('../auth.js').then(({ getSession }) => {
      getSession().then(session => {
        _cachedEmail = session?.user?.email || '（遊客）';
        const el = container.querySelector('#account-email');
        if (el) el.textContent = _cachedEmail;
      });
    });
  }

  // Restart tour
  container.querySelector('#tour-btn')?.addEventListener('click', () => {
    window.startTour();
  });

  // Feature info buttons → popover
  container.querySelectorAll('.pro-feat-info-btn').forEach(btn => {
    btn.addEventListener('click', e => {
      e.stopPropagation();
      const idx = Number(btn.dataset.feat);
      const feat = PRO_FEAT_DETAILS[idx];
      if (!feat) return;
      _showFeatPopover(btn, feat);
    });
  });

  // Pro anchor + sheet
  container.querySelector('#pro-subscribe-yearly')?.addEventListener('click', () => {
    window.showToast('金流整合即將上線，敬請期待！');
  });
  container.querySelector('#pro-view-all')?.addEventListener('click', () => {
    _showProSheet();
  });

  // Expose so other pages (goals, review) can scroll to Pro section after navigating here
  window._scrollToProCard = () => {
    const card = document.getElementById('pro-card');
    if (!card) return;
    const content = document.getElementById('content');
    content?.scrollTo({ top: card.offsetTop - 16, behavior: 'smooth' });
    if (sessionStorage.getItem(FLAG_PRO_HIGHLIGHT) === '1') {
      sessionStorage.removeItem(FLAG_PRO_HIGHLIGHT);
      const flash = () => {
        card.classList.add('pro-card-highlight');
        setTimeout(() => card.classList.remove('pro-card-highlight'), 2000);
      };
      // Start flash after scroll settles; scrollend fires on completion, fallback after 600ms
      const fallback = setTimeout(flash, 600);
      content?.addEventListener('scrollend', () => { clearTimeout(fallback); flash(); }, { once: true });
    }
  };

  // Dev tools (localhost only)
  container.querySelector('#dev-reset')?.addEventListener('click', _devReset);
  container.querySelector('#dev-asset-gallery')?.addEventListener('change', event => {
    _devSetAssetGallery(event.target.checked);
  });

  // HW-107 location context
  _bindPlaceContext(container);

  // CSV export — Pro: run; free: redirect to Pro card
  container.querySelector('#export-csv-btn')?.addEventListener('click', () => {
    if (!storage.isProUser()) { _goToProCard(); return; }
    exportSessionsCSV();
  });

  // PDF report — Pro: run; free: redirect to Pro card
  container.querySelector('#export-pdf-btn')?.addEventListener('click', () => {
    if (!storage.isProUser()) { _goToProCard(); return; }
    showReportPicker();
  });

  // BUG-133: Settings drawn again while a sync runs (left and back, or a task
  // saved): the button stays disabled and comes back when that sync ends.
  const inFlightSync = storage.currentManualSync?.();
  if (inFlightSync) {
    inFlightSync.then(() => {}, () => {}).then(() => {
      if (container.isConnected && container.querySelector('#sync-btn')?.disabled) _renderView(container);
    });
  }

  // Cloud sync
  container.querySelector('#sync-btn')?.addEventListener('click', async () => {
    const btn = container.querySelector('#sync-btn');
    if (!btn || btn.disabled) return;

    if (!state.user) {
      window.showToast('請先登入才能同步資料');
      return;
    }

    btn.disabled = true;
    btn.textContent = '同步中…';
    btn.classList.add('btn-syncing');
    try {
      await storage.syncFromRemote();
      refreshCanonicalStateAndReconcilePersonalSpaceV2({
        centralState: state,
        storageApi: storage,
        authoritative: true,
      });
      window.showToast('資料已更新');
      // BUG-129: the router reuses the page container; only repaint if
      // Settings is still the page shown.
      if (container.isConnected && container.querySelector('#sync-btn')) _renderView(container);
    } catch (err) {
      if (err.message.startsWith('cooldown:')) {
        const s = err.message.split(':')[1];
        window.showToast(`請等待 ${s} 秒後再試`);
      } else if (err.message === 'ratelimit') {
        window.showToast('1 小時內最多同步 3 次，請稍後再試');
      } else if (err.message === 'unauthenticated') {
        window.showToast('請先登入才能同步資料');
      } else {
        window.showToast('同步失敗，請確認網路連線');
      }
      btn.disabled = false;
      btn.textContent = '↻ 從雲端同步資料';
      btn.classList.remove('btn-syncing');
    }
  });

  // Sign out
  container.querySelector('#signout-btn')?.addEventListener('click', () => {
    window.signOut();
  });

  // HW-112C2b (§9.4 A): clear this account's photos on this device (the cloud
  // keeps them; photos still waiting to upload stay), or delete them all.
  container.querySelector('#proof-clear-btn')?.addEventListener('click', () => {
    const signedIn = _proofAccountSignedIn();
    const { count, kb } = accountProofStats(state.sessions);
    if (count === 0 && !signedIn) return;
    const message = signedIn
      ? `清除這台裝置上的佐證照片（拍的 ${count} 張，約 ${kb} KB，與下載的副本）？\n雲端的備份會保留，捲到那筆紀錄時會再顯示；還沒確定上傳的照片不會被清除。`
      : `刪除這台裝置上的 ${count} 張佐證照片（約 ${kb} KB）？\n訪客的照片沒有雲端備份，刪除後無法復原。`;
    if (!confirm(message)) return;
    const { cleared, kept } = clearDeviceProofs(state.user?.id, state.sessions, { signedIn });
    _renderView(container);
    window.showToast(kept > 0
      ? `已清除 ${cleared} 張；${kept} 張還沒確定上傳的先保留`
      : signedIn ? `已清除這台裝置的佐證照片（${cleared} 張與下載的副本）` : `已清除 ${cleared} 張佐證照片`);
  });

  container.querySelector('#proof-delete-all-btn')?.addEventListener('click', async event => {
    if (!_proofAccountSignedIn()) return;
    if (!confirm('刪除所有佐證照片？\n這台裝置與雲端的佐證照片都會刪除。其他裝置更新到新版後，會在下次同步時清掉已同步過的照片；那些裝置上還沒上傳的照片之後仍會上傳。')) return;
    if (!confirm('再確認一次：刪除後無法復原。確定要刪除所有佐證照片？')) return;
    event.currentTarget.disabled = true;
    const result = await deleteAllProofs(state.user?.id, state.sessions);
    // The router reuses the page container; only repaint if settings is still shown.
    if (container.isConnected && container.querySelector('#proof-delete-all-btn')) _renderView(container);
    window.showToast(result.ok
      ? `已刪除所有佐證照片（雲端 ${result.cloud} 張）`
      : '雲端的佐證照片還沒全部刪除：連上網路後再按一次');
  });

  // Clear local cache
  container.querySelector('#reset-btn')?.addEventListener('click', () => {
    if (!confirm('清除本機快取？重新登入後資料會從雲端自動還原。')) return;
    storage.clearAll();
    location.reload();
  });
}

// ── Task modal ───────────────────────────────────────────────────────────────
function _showTaskModal(container, task) {
  const isEdit = !!task;

  let selectedEmoji   = task?.emoji   || '🎯';
  let selectedIconImg = task?.iconImg || null;

  const modal = document.createElement('div');
  modal.className = 'modal-overlay';

  const currentNature = task?.taskNature || 'growth';
  const currentValue  = task?.value      || 'B';
  const currentDiff   = String(task?.difficulty ?? 0.7);
  const currentRes    = String(task?.resistance  ?? 1.0);
  const currentCat    = task?.category   || 'focus';

  // Value options — filter based on nature rules
  // entertainment → only D; maintenance/obligation/recovery → up to A; growth → S allowed
  const valueOpts = VALUE_OPTIONS.map(o => {
    let disabled = false;
    if (currentNature === 'entertainment' && o.v !== 'D') disabled = true;
    if (['maintenance','obligation','recovery'].includes(currentNature) && o.v === 'S') disabled = true;
    return `<option value="${o.v}" ${currentValue === o.v ? 'selected' : ''} ${disabled ? 'disabled' : ''}>${escHtml(o.l)}</option>`;
  }).join('');

  modal.innerHTML = `
    <div class="modal-box modal-box-tall">
      <div class="modal-header">
        <span class="modal-title">${isEdit ? '編輯任務' : '新增任務'}</span>
        <button class="modal-close" id="tm-close">✕</button>
      </div>

      <!-- Icon -->
      <div class="form-group">
        <label class="form-label">圖示</label>
        <div class="icon-row">
          <div class="icon-preview" id="tm-icon-preview">
            ${selectedIconImg
              ? `<img src="${escHtml(selectedIconImg)}" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`
              : escHtml(selectedEmoji)}
          </div>
          <div style="flex:1;display:flex;flex-direction:column;gap:8px">
            <button class="btn btn-outline btn-sm" id="tm-icon-upload-btn">📷 上傳圖示</button>
            <button class="btn btn-outline btn-sm" id="tm-icon-clear-btn" ${!selectedIconImg ? 'style="display:none"' : ''}>使用 Emoji</button>
          </div>
          <input type="file" id="tm-icon-input" accept="image/*" style="display:none">
        </div>
      </div>
      <div class="form-group" id="tm-emoji-section" ${selectedIconImg ? 'style="display:none"' : ''}>
        <label class="form-label">或選擇 Emoji <span id="tm-emoji-preview">${escHtml(selectedEmoji)}</span></label>
        <div class="emoji-picker">
          ${EMOJI_LIST.map(e => `<button class="emoji-option ${e === selectedEmoji ? 'selected' : ''}" data-emoji="${e}">${e}</button>`).join('')}
        </div>
      </div>

      <!-- Name -->
      <div class="form-group">
        <label class="form-label">任務名稱</label>
        <input class="form-input" id="tm-name" placeholder="例：深度閱讀 30 分鐘" maxlength="30" value="${escHtml(task?.name || '')}">
      </div>

      <!-- Category -->
      <div class="form-group">
        <label class="form-label">類型</label>
        <select class="form-input" id="tm-category">
          <option value="instant" ${currentCat === 'instant' ? 'selected' : ''}>即時（Instant）— 點擊即完成</option>
          <option value="focus"   ${currentCat === 'focus'   ? 'selected' : ''}>專注（Focus）— 計時後結算</option>
        </select>
      </div>

      <!-- Nature -->
      <div class="form-group">
        <label class="form-label">性質</label>
        <select class="form-input" id="tm-nature">
          ${NATURE_OPTIONS.map(o =>
            `<option value="${o.v}" ${currentNature === o.v ? 'selected' : ''}>${escHtml(o.l)}</option>`
          ).join('')}
        </select>
      </div>

      <!-- Value -->
      <div class="form-group">
        <label class="form-label">
          價值
          <button type="button" class="info-btn" data-tip="value">ⓘ</button>
        </label>
        <select class="form-input" id="tm-value">${valueOpts}</select>
        <div id="tm-value-tip" class="field-tip hidden">
          <b>S</b>：連做 30-90 天，會明顯提升能力、收入、作品或健康<br>
          <b>A</b>：有實質幫助，但不是最核心槓桿<br>
          <b>B</b>：不做會亂，但做了不會明顯變強<br>
          <b>D</b>：主要是放鬆、消遣、娛樂
        </div>
      </div>

      <!-- Difficulty -->
      <div class="form-group">
        <label class="form-label">
          難度
          <button type="button" class="info-btn" data-tip="difficulty">ⓘ</button>
        </label>
        <select class="form-input" id="tm-difficulty">
          ${DIFFICULTY_OPTIONS.map(o =>
            `<option value="${o.v}" ${currentDiff === o.v ? 'selected' : ''}>${escHtml(o.l)}</option>`
          ).join('')}
        </select>
        <div id="tm-difficulty-tip" class="field-tip hidden">
          <b>低</b>：5-15 分鐘，可立刻開始<br>
          <b>中</b>：15-45 分鐘，需要切換狀態<br>
          <b>高</b>：45 分鐘以上，需持續專注或高心智負荷
        </div>
      </div>

      <!-- Resistance -->
      <div class="form-group">
        <label class="form-label">
          抗拒感
          <button type="button" class="info-btn" data-tip="resistance">ⓘ</button>
        </label>
        <select class="form-input" id="tm-resistance">
          ${RESISTANCE_OPTIONS.map(o =>
            `<option value="${o.v}" ${currentRes === o.v ? 'selected' : ''}>${escHtml(o.l)}</option>`
          ).join('')}
        </select>
        <div id="tm-resistance-tip" class="field-tip hidden">
          <b>低</b>：本來就願意做<br>
          <b>中</b>：需要提醒自己<br>
          <b>高</b>：很想拖延或逃避
        </div>
      </div>

      <!-- S-class fields -->
      <div id="tm-s-fields" style="${currentValue !== 'S' ? 'display:none' : ''}">
        <div class="form-group">
          <label class="form-label">為什麼是 S 級？（必填）</label>
          <textarea class="form-input" id="tm-reason" rows="2" placeholder="連做 30 天後會明顯帶來哪些改變？">${escHtml(task?.reason || '')}</textarea>
        </div>
        <div class="form-group">
          <label class="form-label">成功標準（必填）</label>
          <input class="form-input" id="tm-success-criteria" placeholder="例：完成一份可交付的輸出成果" value="${escHtml(task?.successCriteria || '')}">
        </div>
      </div>

      <!-- XP preview -->
      <div id="tm-xp-preview" class="xp-preview-box"></div>

      <button class="btn btn-primary" id="tm-save">${isEdit ? '儲存變更' : '新增任務'}</button>
    </div>
  `;
  document.body.appendChild(modal);

  const previewEl   = modal.querySelector('#tm-icon-preview');
  const emojiSec    = modal.querySelector('#tm-emoji-section');
  const clearImgBtn = modal.querySelector('#tm-icon-clear-btn');
  const xpPreview   = modal.querySelector('#tm-xp-preview');

  // ── Icon upload ────────────────────────────────────────────────────────────
  modal.querySelector('#tm-icon-upload-btn').addEventListener('click', () => {
    modal.querySelector('#tm-icon-input').click();
  });
  modal.querySelector('#tm-icon-input').addEventListener('change', async e => {
    const file = e.target.files[0];
    if (!file) return;
    // BUG-126: the same file can be chosen again after a failure.
    e.target.value = '';
    try {
      selectedIconImg = await _compressImage(file, 200, 0.82);
    } catch {
      window.showToast('圖片處理失敗，請換一張照片');
      return;
    }
    previewEl.innerHTML = `<img src="${selectedIconImg}" style="width:100%;height:100%;object-fit:cover;border-radius:50%">`;
    emojiSec.style.display = 'none';
    clearImgBtn.style.display = '';
  });
  clearImgBtn.addEventListener('click', () => {
    selectedIconImg = null;
    previewEl.textContent = selectedEmoji;
    emojiSec.style.display = '';
    clearImgBtn.style.display = 'none';
  });

  // ── Emoji picker ───────────────────────────────────────────────────────────
  modal.querySelectorAll('.emoji-option').forEach(btn => {
    btn.addEventListener('click', () => {
      modal.querySelectorAll('.emoji-option').forEach(b => b.classList.remove('selected'));
      btn.classList.add('selected');
      selectedEmoji = btn.dataset.emoji;
      modal.querySelector('#tm-emoji-preview').textContent = selectedEmoji;
      if (!selectedIconImg) previewEl.textContent = selectedEmoji;
    });
  });

  // ── Info toggles ───────────────────────────────────────────────────────────
  modal.querySelectorAll('.info-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tip = modal.querySelector(`#tm-${btn.dataset.tip}-tip`);
      if (tip) tip.classList.toggle('hidden');
    });
  });

  // ── Nature / Value cross-validation ────────────────────────────────────────
  const natureEl = modal.querySelector('#tm-nature');
  const valueEl  = modal.querySelector('#tm-value');
  const sFields  = modal.querySelector('#tm-s-fields');

  function updateValueOptions() {
    const nature = natureEl.value;
    Array.from(valueEl.options).forEach(opt => {
      if (nature === 'entertainment' && opt.value !== 'D') opt.disabled = true;
      else if (['maintenance','obligation','recovery'].includes(nature) && opt.value === 'S') opt.disabled = true;
      else opt.disabled = false;
    });
    if (valueEl.options[valueEl.selectedIndex]?.disabled) {
      valueEl.value = nature === 'entertainment' ? 'D' : 'B';
    }
    sFields.style.display = valueEl.value === 'S' ? '' : 'none';
    updateXPPreview();
  }

  natureEl.addEventListener('change', updateValueOptions);
  valueEl.addEventListener('change', () => {
    sFields.style.display = valueEl.value === 'S' ? '' : 'none';
    updateXPPreview();
  });
  modal.querySelector('#tm-difficulty').addEventListener('change', updateXPPreview);
  modal.querySelector('#tm-resistance').addEventListener('change', updateXPPreview);

  function updateXPPreview() {
    const v  = valueEl.value;
    const d  = parseFloat(modal.querySelector('#tm-difficulty').value);
    const r  = parseFloat(modal.querySelector('#tm-resistance').value);
    // BUG-132: only 'task' impact earns XP (engine.calcBaseXP); recovery and
    // entertainment natures never do, whatever the value.
    const nature = natureEl.value;
    const earnsXP = nature !== 'recovery' && nature !== 'entertainment';
    const baseXP = earnsXP ? previewBaseXP(v, d, r) : 0;
    xpPreview.innerHTML = baseXP > 0
      ? `<span>預估 XP：<strong>+${baseXP}</strong>（完成）/ <strong>+${Math.round(baseXP * 0.6)}</strong>（部分完成）</span>`
      : `<span style="color:var(--text-muted)">${nature === 'recovery' ? '此任務不提供 XP，完成後回能' : '此任務不提供 XP'}</span>`;
  }
  updateXPPreview();

  // ── Close ─────────────────────────────────────────────────────────────────
  modal.querySelector('#tm-close').addEventListener('click', () => modal.remove());
  modal.addEventListener('click', e => { if (e.target === modal) modal.remove(); });
  setTimeout(() => modal.querySelector('#tm-name').focus(), 80);

  // ── Save ──────────────────────────────────────────────────────────────────
  modal.querySelector('#tm-save').addEventListener('click', () => {
    const newDayHour = state.user?.newDayHour ?? 5;
    const name     = modal.querySelector('#tm-name').value.trim();
    const category = modal.querySelector('#tm-category').value;
    const nature   = modal.querySelector('#tm-nature').value;
    const value    = modal.querySelector('#tm-value').value;
    const diff     = parseFloat(modal.querySelector('#tm-difficulty').value);
    const resist   = parseFloat(modal.querySelector('#tm-resistance').value);

    if (!name) { modal.querySelector('#tm-name').focus(); return; }

    // A confirmation
    if (!isEdit && value === 'A') {
      if (!confirm('確認設為 A 級？\n「有實質幫助，長期能看到明顯改變」才算 A 級。')) return;
    }

    // S validation
    if (value === 'S') {
      if (nature !== 'growth') {
        alert('S 級任務的性質必須是「成長」。');
        return;
      }
      const reason   = modal.querySelector('#tm-reason').value.trim();
      const criteria = modal.querySelector('#tm-success-criteria').value.trim();
      if (!reason || !criteria) {
        alert('S 級任務必須填寫「原因」與「成功標準」。');
        return;
      }
    }

    // S daily limit: a new S task, or (BUG-127) a task changed into S, counts
    // as one added today. The day is the one Sessions and the plan use.
    const todayStr = effectiveToday(newDayHour);
    const becomesS = value === 'S' && task?.value !== 'S';
    if (becomesS) {
      // Tasks the user made S today: added today (built-in tasks are dated the
      // day they are seeded, which is not adding them) or changed into S today.
      const todayS = state.tasks.filter(t =>
        t.value === 'S' &&
        (t.sSince === todayStr || (!t.isDefault && _dayOf(t.createdAt, newDayHour) === todayStr)),
      ).length;
      if (todayS >= 2) { alert('今日已新增 2 個 S 級任務（每日上限）。'); return; }
    }

    // BUG-127: the day an existing task was changed into S. Synced since 020
    // (BUG-128), so the limit holds on the user's other devices too.
    const sSince = value !== 'S' ? null : isEdit && becomesS ? todayStr : task?.sSince;

    const impactType =
      nature === 'recovery'      ? 'recovery' :
      nature === 'entertainment' ? 'entertainment' : 'task';

    const minMap   = { 0.4: 0, 0.7: 15, 1.0: 25 };
    const capMap   = { S: 300, A: 200, B: 100, D: 0 };

    const saved = {
      id:                  isEdit ? task.id : uid(),
      name,
      category,
      impactType,
      taskNature:          nature,
      value,
      difficulty:          diff,
      resistance:          resist,
      emoji:               selectedEmoji,
      iconImg:             selectedIconImg,
      minEffectiveMinutes: category === 'focus' ? (minMap[diff] ?? 15) : 0,
      cooldownMinutes:     task?.cooldownMinutes ?? 0,
      // BUG-131: a task's own cap is kept while its value stays; a new value
      // takes that value's cap (D's 0 would otherwise stay after D → B). A B
      // task already left at 0 that way gets B's cap back.
      dailyXpCap:          task?.value === value && !(value === 'B' && task.dailyXpCap === 0)
        ? (task.dailyXpCap ?? capMap[value] ?? 100)
        : (capMap[value] ?? 100),
      requiresReasonIfS:   value === 'S',
      reason:              modal.querySelector('#tm-reason')?.value.trim() || task?.reason || '',
      successCriteria:     modal.querySelector('#tm-success-criteria')?.value.trim() || task?.successCriteria || '',
      hasDeliverable:      task?.hasDeliverable ?? false,
      // A built-in task stays built-in when edited (it was dropped, so an edit
      // made it count toward the S-task limit and synced is_default = false).
      isDefault:           task?.isDefault ?? false,
      valueConfidence:     task?.valueConfidence ?? 100,
      createdAt:           task?.createdAt ?? todayStr,
      ...(sSince ? { sSince } : {}),
    };

    if (isEdit) {
      const idx = state.tasks.findIndex(t => t.id === task.id);
      if (idx !== -1) state.tasks[idx] = saved;
    } else {
      state.tasks.push(saved);
    }

    storage.saveTasks(state.tasks, state.user?.id ?? null);
    modal.remove();
    _renderView(container);
  });
}

// BUG-125/127: the day a task was added, counted like Sessions (a day starts
// at newDayHour). Tasks added here keep that day as YYYY-MM-DD; tasks pulled
// from the cloud carry tasks.created_at, a timestamptz.
function _dayOf(value, newDayHour) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  if (date.getHours() < newDayHour) date.setDate(date.getDate() - 1);
  return date.toLocaleDateString('sv');
}

// ── Image compression ────────────────────────────────────────────────────────
function _compressImage(file, maxPx, quality) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    // BUG-126: a file that cannot be read or decoded fails instead of never settling.
    reader.onerror = () => reject(reader.error || new Error('read'));
    reader.onload = e => {
      const img = new Image();
      img.onerror = () => reject(new Error('decode'));
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          const min = Math.min(img.width, img.height);
          const size = Math.min(min, maxPx);
          canvas.width = size; canvas.height = size;
          const ctx = canvas.getContext('2d');
          const sx = (img.width  - min) / 2;
          const sy = (img.height - min) / 2;
          ctx.drawImage(img, sx, sy, min, min, 0, 0, size, size);
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch (err) {
          reject(err);
        }
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}
