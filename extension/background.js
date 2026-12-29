/**
 * OpenCode 用量 —— 后台 service worker（MV3 module）
 *
 * 完全不需要本地服务器：
 *   - 登录：扩展内 OAuth Device Flow（opencode-api.js），令牌只保存在本机 chrome.storage.local
 *   - 数据：直接请求 https://opencode.ai/console/api/*（go/status 与 billing/status）
 *   - 徽标：每分钟（chrome.alarms）+ 弹窗请求时更新工具栏徽标/颜色/悬停提示
 */
import {
  AuthError,
  clearAuth,
  clearPendingLogin,
  fetchSummaryFromOpenCode,
  getAuth,
  getPendingLogin,
  pollDeviceLogin,
  startDeviceLogin,
} from './opencode-api.js';

const ALARM_REFRESH = 'ocUsageRefresh';
const ALARM_LOGIN = 'ocUsageLoginPoll';
const COLORS = { good: '#0e9f6e', warn: '#d97706', low: '#dc2626', off: '#6b7280', err: '#dc2626' };
const WINDOWS = [
  { key: 'fiveHour', label: '5 小时滚动', short: '5时' },
  { key: 'week', label: '本周', short: '周' },
  { key: 'month', label: '本月', short: '月' },
];
const AUTH_CODES = new Set(['SIGNED_OUT', 'NOT_SIGNED_IN', 'NO_WORKSPACE', 'LOGIN_FAILED']);
const CACHE_TTL_MS = 20000;
const PARTIAL_CACHE_TTL_MS = 4000;
const ERROR_CACHE_TTL_MS = 4000;
const FORCE_MIN_MS = 3000;

let inflightSummary = null;
let mem = { at: 0, summary: null };
let loginPollInflight = null;

// ---------------------------------------------------------------------------
// 聚合查询 + 内存缓存
// ---------------------------------------------------------------------------

function toErrorSummary(err) {
  const e =
    err instanceof AuthError
      ? err
      : new AuthError('INTERNAL_ERROR', (err && err.message) || '未知错误');
  return {
    ok: false,
    fetchedAt: new Date().toISOString(),
    warnings: [],
    error: { code: e.code, message: e.message, ...(e.detail ? { detail: String(e.detail).slice(0, 300) } : {}) },
  };
}

async function getSummary(opts = {}) {
  const force = !!opts.force;
  const now = Date.now();
  if (mem.summary) {
    const age = now - mem.at;
    const s = mem.summary;
    const partial = s.ok && Array.isArray(s.warnings) && s.warnings.length > 0;
    let ttl;
    if (!s.ok) ttl = ERROR_CACHE_TTL_MS;
    else if (partial) ttl = PARTIAL_CACHE_TTL_MS;
    else ttl = CACHE_TTL_MS;
    // 登录失效类错误不缓存太久，但短时间内重复请求直接复用
    if (age < ttl && (!force || age < FORCE_MIN_MS)) {
      return { ...s, cached: true };
    }
  }
  if (inflightSummary) return inflightSummary;
  inflightSummary = (async () => {
    let summary;
    try {
      summary = await fetchSummaryFromOpenCode();
    } catch (err) {
      summary = toErrorSummary(err);
    }
    const out = { ...summary, cached: false };
    mem = { at: Date.now(), summary: out };
    return out;
  })();
  try {
    return await inflightSummary;
  } finally {
    inflightSummary = null;
  }
}

// ---------------------------------------------------------------------------
// 徽标 / 悬停提示
// ---------------------------------------------------------------------------

function fmtPctText(p) {
  const v = Number(p);
  if (!Number.isFinite(v)) return '—';
  if (v <= 0) return '0';
  if (v < 1) return '<1';
  return String(Math.round(v));
}

function badgeTextFor(p) {
  const s = fmtPctText(p);
  return s === '—' ? '' : s + '%';
}

function colorFor(p) {
  const v = Number(p);
  if (!Number.isFinite(v)) return COLORS.err;
  if (v < 15) return COLORS.low;
  if (v < 30) return COLORS.warn;
  return COLORS.good;
}

function pickWindow(go, pref) {
  const meters = go && go.meters ? go.meters : {};
  if (pref === 'min') {
    let best = null;
    for (const w of WINDOWS) {
      const m = meters[w.key];
      if (m && (!best || Number(m.remainingPercent) < Number(best.meter.remainingPercent))) {
        best = { label: w.label, meter: m };
      }
    }
    return best;
  }
  const w = WINDOWS.find((x) => x.key === pref) || WINDOWS[0];
  return meters[w.key] ? { label: w.label, meter: meters[w.key] } : null;
}

async function setBadge(text, color, title) {
  const tasks = [
    chrome.action.setBadgeText({ text: text || '' }),
    chrome.action.setBadgeBackgroundColor({ color }),
    chrome.action.setTitle({ title: title || 'OpenCode 用量' }),
  ];
  try {
    if (chrome.action.setBadgeTextColor) tasks.push(chrome.action.setBadgeTextColor({ color: '#ffffff' }));
  } catch {
    /* ignore */
  }
  await Promise.allSettled(tasks);
}

async function applySummary(summary, badgeKey) {
  let text = '';
  let color = COLORS.off;
  let title = 'OpenCode 用量';

  if (summary && summary.ok) {
    const go = summary.go;
    const hasGo = !!(go && go.active && go.meters);
    const bal = summary.balance
      ? Number(summary.balance.available != null ? summary.balance.available : summary.balance.amount)
      : NaN;
    const balText = Number.isFinite(bal) ? `Zen 余额 $${bal.toFixed(2)}` : '';
    const parts = [];
    if (hasGo) {
      for (const w of WINDOWS) {
        const m = go.meters[w.key];
        if (m) parts.push(`${w.short} 余 ${fmtPctText(m.remainingPercent)}%`);
      }
    }
    if (hasGo) {
      const picked = pickWindow(go, badgeKey);
      if (picked) {
        text = badgeTextFor(picked.meter.remainingPercent);
        color = colorFor(picked.meter.remainingPercent);
        title =
          `OpenCode ${picked.label}剩余 ${fmtPctText(picked.meter.remainingPercent)}%` +
          (parts.length ? ` · ${parts.join(' / ')}` : '') +
          (balText ? ` · ${balText}` : '') +
          ' —— 点击查看详情';
      }
    } else {
      text = Number.isFinite(bal) && bal > 0 ? `$${bal >= 10 ? Math.round(bal) : bal.toFixed(1)}` : '';
      color = COLORS.off;
      title = 'OpenCode：当前工作区没有 Go 订阅' + (balText ? ` · ${balText}` : '') + ' —— 点击查看详情';
    }
  } else {
    const code = summary && summary.error && summary.error.code;
    const msg = (summary && summary.error && summary.error.message) || '读取 OpenCode 用量失败';
    if (AUTH_CODES.has(code)) {
      text = '';
      color = COLORS.off;
      title = `OpenCode 用量：${msg} —— 点击登录 OpenCode 账号`;
    } else {
      text = '!';
      color = COLORS.err;
      title = `OpenCode 用量读取失败：${msg} —— 点击查看详情`;
    }
  }

  await setBadge(text, color, title);
  return { text, color, title };
}

async function getBadgeKey() {
  try {
    const st = await chrome.storage.local.get({ badgeKey: 'fiveHour' });
    return st.badgeKey || 'fiveHour';
  } catch {
    return 'fiveHour';
  }
}

async function refreshBadge(opts = {}) {
  const summary = await getSummary({ force: !!opts.force });
  const badgeKey = await getBadgeKey();
  try {
    await chrome.storage.local.set({ lastSummary: summary, lastSummaryAt: Date.now() });
  } catch {
    /* ignore */
  }
  let badge = null;
  try {
    badge = await applySummary(summary, badgeKey);
  } catch (err) {
    console.warn('[ocUsage] applySummary failed', err);
  }
  return { summary, badge };
}

// ---------------------------------------------------------------------------
// 登录流程（Device Flow）与定时器
// ---------------------------------------------------------------------------

async function ensureAlarm(name, periodInMinutes) {
  try {
    const existing = await chrome.alarms.get(name);
    if (!existing) await chrome.alarms.create(name, { periodInMinutes });
  } catch {
    /* ignore */
  }
}

async function clearAlarm(name) {
  try {
    await chrome.alarms.clear(name);
  } catch {
    /* ignore */
  }
}

async function handleLoginStart() {
  // 若已有未过期的 pending 登录，直接复用（重复点击“登录”不会产生多个设备码）
  let pending = await getPendingLogin();
  if (!pending) {
    const info = await startDeviceLogin();
    pending = {
      userCode: info.userCode,
      verificationUrl: info.verificationUrl,
      expiresAt: info.expiresAt,
      intervalMs: info.intervalMs,
    };
  }
  await ensureAlarm(ALARM_LOGIN, 0.5);
  try {
    if (pending.verificationUrl) await chrome.tabs.create({ url: pending.verificationUrl });
  } catch {
    /* ignore */
  }
  return {
    ok: true,
    userCode: pending.userCode,
    verificationUrl: pending.verificationUrl,
    expiresAt: pending.expiresAt,
    intervalMs: pending.intervalMs || 5000,
  };
}

async function handleLoginOpen() {
  const pending = await getPendingLogin();
  if (!pending) return { ok: false, error: 'NO_PENDING' };
  try {
    if (pending.verificationUrl) await chrome.tabs.create({ url: pending.verificationUrl });
  } catch {
    /* ignore */
  }
  return { ok: true, userCode: pending.userCode, verificationUrl: pending.verificationUrl, expiresAt: pending.expiresAt };
}

async function pollLoginOnce() {
  if (loginPollInflight) return loginPollInflight;
  loginPollInflight = (async () => {
    let res;
    try {
      res = await pollDeviceLogin();
    } catch (err) {
      // 网络错误/超时：保持 pending，稍后自动重试
      res = { status: 'pending', message: (err && err.message) || '网络异常，稍后自动重试' };
    }
    if (res.status === 'done') {
      await clearAlarm(ALARM_LOGIN);
      mem = { at: 0, summary: null }; // 登录成功后丢弃旧的错误缓存，立即拉取用量
      refreshBadge({ force: true });
    } else if (res.status === 'expired' || res.status === 'denied' || res.status === 'none' || res.status === 'error') {
      if (res.status === 'error') await clearPendingLogin();
      await clearAlarm(ALARM_LOGIN);
    }
    return res;
  })();
  try {
    return await loginPollInflight;
  } finally {
    loginPollInflight = null;
  }
}

async function handleLogout() {
  await clearAuth();
  await clearPendingLogin();
  await clearAlarm(ALARM_LOGIN);
  try {
    await chrome.storage.local.remove(['lastSummary', 'lastSummaryAt']);
  } catch {
    /* ignore */
  }
  mem = { at: 0, summary: null };
  await applySummary(
    { ok: false, error: { code: 'NOT_SIGNED_IN', message: '尚未登录 OpenCode 账号' } },
    await getBadgeKey(),
  );
  return { ok: true };
}

async function handleGetState() {
  const auth = await getAuth();
  const pending = await getPendingLogin();
  const st = await chrome.storage.local.get({ lastSummary: null, lastSummaryAt: 0, badgeKey: 'fiveHour' });
  return {
    ok: true,
    signedIn: !!(auth && (auth.access || auth.refresh)),
    orgName: auth && auth.orgName ? auth.orgName : '',
    pending: pending
      ? { userCode: pending.userCode, verificationUrl: pending.verificationUrl, expiresAt: pending.expiresAt }
      : null,
    hasCachedSummary: !!(st.lastSummary && st.lastSummary.ok),
    badgeKey: st.badgeKey || 'fiveHour',
  };
}

async function handleGetSummary(msg) {
  const summary = await getSummary({ force: !!(msg && msg.force) });
  return { ok: true, summary };
}

// ---------------------------------------------------------------------------
// 事件监听
// ---------------------------------------------------------------------------

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm(ALARM_REFRESH, 1);
  refreshBadge({ force: true });
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm(ALARM_REFRESH, 1);
  refreshBadge();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (!alarm) return;
  if (alarm.name === ALARM_REFRESH) refreshBadge();
  else if (alarm.name === ALARM_LOGIN) pollLoginOnce();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;
  const respond = (promise) => {
    Promise.resolve(promise)
      .then((r) => sendResponse(r))
      .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));
    return true;
  };
  switch (msg.type) {
    case 'getState':
      return respond(handleGetState());
    case 'getSummary':
      return respond(handleGetSummary(msg));
    case 'loginStart':
      return respond(handleLoginStart());
    case 'loginOpen':
      return respond(handleLoginOpen());
    case 'loginPoll':
      return respond(pollLoginOnce().then((r) => ({ ok: true, ...r })));
    case 'logout':
      return respond(handleLogout());
    case 'refreshBadge':
      return respond(refreshBadge({ force: !!msg.force }).then((r) => ({ ok: true, ...r })));
    default:
      return false;
  }
});

// service worker 每次唤醒时兜底：确保刷新定时器存在、登录轮询仍有效，并刷新一次徽标
(async () => {
  await ensureAlarm(ALARM_REFRESH, 1);
  if (await getPendingLogin()) await ensureAlarm(ALARM_LOGIN, 0.5);
  refreshBadge();
})();
