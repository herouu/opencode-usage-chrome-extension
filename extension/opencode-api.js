/**
 * OpenCode Console 直连模块（运行在扩展后台，不需要本地服务器）
 *
 * - 登录：OAuth Device Flow（与官方 CLI 相同的公开 device client `opencode-cli`），
 *   但令牌由本扩展单独持有、单独轮换，不会影响 OpenCode 桌面端/CLI 已保存的登录状态。
 * - 用量：携带 Bearer access token + x-org-id 直接请求 opencode.ai/console/api/*
 *   （依赖 manifest 的 host_permissions: https://opencode.ai/*，不受网页 CORS 限制）
 * - 令牌保存在 chrome.storage.local（ocAuth），刷新后写回；退出登录会清除。
 */

export const CONSOLE_BASE = 'https://opencode.ai/console';
const CLIENT_ID = 'opencode-cli';
const AUTH_KEY = 'ocAuth';
const PENDING_LOGIN_KEY = 'ocLoginPending';
const REQUEST_TIMEOUT_MS = 15000;
const REFRESH_LEAD_MS = 60 * 1000;

export class AuthError extends Error {
  constructor(code, message, detail) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.detail = detail;
  }
}

// ---------------------------------------------------------------------------
// 存储
// ---------------------------------------------------------------------------

export async function getAuth() {
  try {
    const st = await chrome.storage.local.get({ [AUTH_KEY]: null });
    return st[AUTH_KEY] || null;
  } catch {
    return null;
  }
}

export async function setAuth(auth) {
  await chrome.storage.local.set({ [AUTH_KEY]: auth });
}

export async function clearAuth() {
  try {
    await chrome.storage.local.remove(AUTH_KEY);
  } catch {
    /* ignore */
  }
}

export async function getPendingLogin() {
  try {
    const st = await chrome.storage.session.get({ [PENDING_LOGIN_KEY]: null });
    const p = st[PENDING_LOGIN_KEY];
    if (!p) return null;
    if (p.expiresAt && p.expiresAt < Date.now()) {
      await clearPendingLogin();
      return null;
    }
    return p;
  } catch {
    return null;
  }
}

export async function setPendingLogin(pending) {
  try {
    await chrome.storage.session.set({ [PENDING_LOGIN_KEY]: pending });
  } catch {
    /* ignore */
  }
}

export async function clearPendingLogin() {
  try {
    await chrome.storage.session.remove(PENDING_LOGIN_KEY);
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// HTTP 工具
// ---------------------------------------------------------------------------

async function fetchJson(url, opts = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    let text = '';
    try {
      text = await res.text();
    } catch {
      /* ignore */
    }
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      /* ignore */
    }
    return { status: res.status, ok: res.ok, json, text };
  } catch (err) {
    const reason =
      err && err.name === 'AbortError'
        ? '请求超时'
        : (err && err.cause && err.cause.code) || (err && err.message) || '网络错误';
    throw new AuthError('NETWORK_ERROR', `无法连接 opencode.ai（${reason}）`, err && err.message);
  } finally {
    clearTimeout(timer);
  }
}

function postJson(url, body) {
  return fetchJson(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  });
}

function consoleGet(path, auth) {
  return fetchJson(`${CONSOLE_BASE}${path}`, {
    headers: {
      authorization: `Bearer ${auth.access}`,
      'x-org-id': auth.orgId,
      accept: 'application/json',
    },
  });
}

function resolveConsoleUrl(u) {
  try {
    return new URL(u || '/console/device', 'https://opencode.ai').href;
  } catch {
    return 'https://opencode.ai/console/device';
  }
}

// ---------------------------------------------------------------------------
// Device Flow 登录
// ---------------------------------------------------------------------------

export async function startDeviceLogin() {
  const r = await postJson(`${CONSOLE_BASE}/auth/device/code`, {
    client_id: CLIENT_ID,
    supports_org_scope: true,
  });
  const j = (r.json || {});
  if (!r.ok || !j.device_code) {
    throw new AuthError('LOGIN_START_FAILED', `无法开始 OpenCode 登录（HTTP ${r.status}）`, r.text);
  }
  const pending = {
    deviceCode: j.device_code,
    userCode: j.user_code || '',
    verificationUrl: resolveConsoleUrl(j.verification_uri_complete || j.verification_uri),
    intervalMs: Math.max(2, Number(j.interval) || 5) * 1000,
    expiresAt: Date.now() + (Number(j.expires_in) || 600) * 1000,
    createdAt: Date.now(),
  };
  await setPendingLogin(pending);
  return {
    userCode: pending.userCode,
    verificationUrl: pending.verificationUrl,
    expiresAt: pending.expiresAt,
    intervalMs: pending.intervalMs,
  };
}

/** 用 device token 换取工作区信息并保存为已登录状态 */
export async function finalizeToken(token) {
  if (!token || !token.access_token) {
    throw new AuthError('LOGIN_FAILED', 'OpenCode 登录响应缺少访问令牌');
  }
  let orgId = token.org_id ? String(token.org_id) : '';
  let orgName = '';
  try {
    const r = await fetchJson(`${CONSOLE_BASE}/api/orgs`, {
      headers: { authorization: `Bearer ${token.access_token}`, accept: 'application/json' },
    });
    if (r.ok && Array.isArray(r.json)) {
      const pickId = (o) => String(o.id || o.orgID || o.workspaceID || '');
      const orgs = r.json.filter((o) => o && pickId(o));
      const pick = (orgId && orgs.find((o) => pickId(o) === orgId)) || orgs[0];
      if (pick) {
        orgId = pickId(pick);
        orgName = String(pick.name || '');
      }
    }
  } catch {
    /* 保留 token.org_id */
  }
  if (!orgId) {
    throw new AuthError('NO_WORKSPACE', '登录成功但未找到 OpenCode 工作区信息，请稍后重试');
  }
  const auth = {
    access: token.access_token,
    refresh: token.refresh_token || '',
    expires: Date.now() + (Number(token.expires_in) || 30 * 86400) * 1000,
    orgId,
    orgName: orgName || orgId,
    obtainedAt: Date.now(),
  };
  await setAuth(auth);
  await clearPendingLogin();
  return auth;
}

/** 轮询一次 device token 状态（由弹窗或 chrome.alarms 驱动） */
export async function pollDeviceLogin() {
  const pending = await getPendingLogin();
  if (!pending) return { status: 'none' };
  const r = await postJson(`${CONSOLE_BASE}/auth/device/token`, {
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    device_code: pending.deviceCode,
    client_id: CLIENT_ID,
  });
  const j = r.json || {};
  if (r.ok && j.access_token) {
    const auth = await finalizeToken(j);
    return { status: 'done', auth };
  }
  const err = String(j.error || '');
  if (err === 'authorization_pending') return { status: 'pending' };
  if (err === 'slow_down') return { status: 'pending', slowDown: true };
  if (err === 'expired_token') {
    await clearPendingLogin();
    return { status: 'expired', message: '授权码已过期，请重新点击“登录 OpenCode”' };
  }
  if (err === 'access_denied') {
    await clearPendingLogin();
    return { status: 'denied', message: '已拒绝授权' };
  }
  if (r.status >= 500) {
    return { status: 'pending', message: 'OpenCode 授权服务暂时不可用，稍后会自动重试' };
  }
  return { status: 'error', message: `登录失败（HTTP ${r.status}）${err ? '：' + err : ''}` };
}

/**
 * 用 refresh_token 刷新访问令牌。
 * 注意：刷新令牌是一次性轮换的；本扩展只刷新自己持有的这一份，不会动 OpenCode 桌面端/CLI 保存的凭据。
 */
export async function refreshAuth(auth) {
  if (!auth || !auth.refresh) {
    await clearAuth();
    throw new AuthError('SIGNED_OUT', 'OpenCode 登录已过期，请重新登录 OpenCode 账号');
  }
  const r = await postJson(`${CONSOLE_BASE}/auth/device/token`, {
    grant_type: 'refresh_token',
    refresh_token: auth.refresh,
    client_id: CLIENT_ID,
  });
  const j = r.json || {};
  if (r.ok && j.access_token) {
    const next = {
      ...auth,
      access: j.access_token,
      refresh: j.refresh_token || auth.refresh,
      expires: Date.now() + (Number(j.expires_in) || 30 * 86400) * 1000,
      obtainedAt: Date.now(),
    };
    if (j.org_id) next.orgId = String(j.org_id);
    await setAuth(next);
    return next;
  }
  if (r.status === 400 && j.error === 'invalid_grant') {
    await clearAuth();
    throw new AuthError('SIGNED_OUT', 'OpenCode 登录已过期或被撤销，请重新登录 OpenCode 账号');
  }
  throw new AuthError('REFRESH_FAILED', `刷新 OpenCode 登录状态失败（HTTP ${r.status}）`, r.text);
}

// ---------------------------------------------------------------------------
// 数据整理（与旧本地服务保持相同 JSON 结构）
// ---------------------------------------------------------------------------

/** OpenCode Console 金额单位是 micro-cents：1 美元 = 100,000,000 */
function usd(microCents) {
  const n = Number(microCents);
  return Number.isFinite(n) ? n / 1e8 : 0;
}

function round(n, digits = 2) {
  const p = 10 ** digits;
  return Math.round((n + Number.EPSILON) * p) / p;
}

function normalizeMeter(m) {
  if (!m || typeof m !== 'object') return null;
  const limit = Math.max(0, usd(m.limitMicroCents));
  const used = Math.max(0, usd(m.usedMicroCents));
  const usedPct = limit > 0 ? Math.min(100, Math.max(0, (used / limit) * 100)) : 0;
  const remaining = Math.max(0, limit - used);
  const remainingPct = limit > 0 ? Math.max(0, 100 - usedPct) : 0;
  return {
    used: round(used, 4),
    limit: round(limit, 4),
    remaining: round(remaining, 4),
    overage: round(Math.max(0, used - limit), 4),
    usedPercent: round(usedPct, 2),
    remainingPercent: round(remainingPct, 2),
    startsAt: m.startsAt || null,
    resetsAt: m.resetsAt || null,
  };
}

function normalizeGo(data) {
  if (!data || typeof data !== 'object') return null;
  const access = data.access && typeof data.access === 'object' ? data.access : null;
  const meters = access && access.meters && typeof access.meters === 'object' ? access.meters : null;
  if (!access || !meters) {
    return { active: false, reason: 'no_go_subscription', product: data.product || null, termEndsAt: data.termEndsAt || null };
  }
  return {
    active: true,
    product: data.product || 'go',
    renewalProduct: data.renewalProduct || data.product || 'go',
    cancelAtPeriodEnd: !!data.cancelAtPeriodEnd,
    resumability: data.resumability || null,
    useBalance: !!data.useBalance,
    currency: String(data.renewalCurrency || 'usd').toUpperCase(),
    termEndsAt: data.termEndsAt || access.endsAt || null,
    periodEndsAt: access.endsAt || null,
    periodStartsAt: access.startsAt || null,
    meters: {
      fiveHour: normalizeMeter(meters.fiveHour),
      week: normalizeMeter(meters.week),
      month: normalizeMeter(meters.month),
    },
  };
}

function normalizeBalance(data) {
  if (!data || typeof data !== 'object') return null;
  const creditLimit = data.creditLimitMicroCents == null ? null : usd(data.creditLimitMicroCents);
  return {
    currency: 'USD',
    amount: round(usd(data.balanceMicroCents), 4),
    available: round(usd(data.availableMicroCents), 4),
    creditLimit: creditLimit == null ? null : round(creditLimit, 4),
    billingMode: data.billingMode || null,
    mode: data.mode || null,
    canPurchaseCredits: data.canPurchaseCredits !== false,
  };
}

/**
 * 直接请求 OpenCode Console 获取聚合用量。
 * 返回 { ok:true, fetchedAt, source, go, balance, warnings }；失败抛 AuthError。
 */
export async function fetchSummaryFromOpenCode() {
  let auth = await getAuth();
  if (!auth || (!auth.access && !auth.refresh)) {
    throw new AuthError('NOT_SIGNED_IN', '尚未登录 OpenCode 账号');
  }
  const now = Date.now();
  if ((!auth.access || !auth.expires || auth.expires < now + REFRESH_LEAD_MS) && auth.refresh) {
    auth = await refreshAuth(auth);
  }
  if (!auth.orgId) {
    throw new AuthError('NO_WORKSPACE', 'OpenCode 登录缺少工作区信息，请退出后重新登录');
  }

  const doRequests = async (a) => {
    const [goRes, billRes] = await Promise.allSettled([consoleGet('/api/go/status', a), consoleGet('/api/billing/status', a)]);
    return { goRes, billRes };
  };
  const is401 = (r) => r.status === 'fulfilled' && r.value && r.value.status === 401;

  let { goRes, billRes } = await doRequests(auth);
  if (is401(goRes) || is401(billRes)) {
    if (!auth.refresh) {
      await clearAuth();
      throw new AuthError('SIGNED_OUT', 'OpenCode 登录状态无效或已过期，请重新登录 OpenCode 账号');
    }
    auth = await refreshAuth(auth);
    ({ goRes, billRes } = await doRequests(auth));
    if (is401(goRes) || is401(billRes)) {
      await clearAuth();
      throw new AuthError('SIGNED_OUT', 'OpenCode 登录状态无效或已过期，请重新登录 OpenCode 账号');
    }
  }

  const failures = [];
  const warnings = [];
  let go = null;
  let balance = null;

  if (goRes.status === 'fulfilled') {
    const r = goRes.value;
    if (r.ok && r.json && typeof r.json === 'object') {
      go = normalizeGo(r.json);
    } else if (r.status === 403 || r.status === 404) {
      go = { active: false, reason: 'no_go_subscription', product: null, termEndsAt: null };
      warnings.push({ code: 'NO_GO_SUBSCRIPTION', message: '当前工作区没有 OpenCode Go 订阅，仅显示 Zen 余额' });
    } else {
      const err = new AuthError('GO_UNAVAILABLE', `读取 Go 用量失败（HTTP ${r.status}）`, r.text);
      failures.push(err);
      warnings.push({ code: err.code, message: err.message });
    }
  } else {
    const err = goRes.reason;
    failures.push(err);
    warnings.push({ code: err.code || 'GO_UNAVAILABLE', message: err.message || '读取 Go 用量失败' });
  }

  if (billRes.status === 'fulfilled') {
    const r = billRes.value;
    if (r.ok && r.json && typeof r.json === 'object') {
      balance = normalizeBalance(r.json);
    } else if (r.status === 403 || r.status === 404) {
      balance = null;
    } else {
      const err = new AuthError('BALANCE_UNAVAILABLE', `读取 Zen 余额失败（HTTP ${r.status}）`, r.text);
      failures.push(err);
      warnings.push({ code: err.code, message: err.message });
    }
  } else {
    const err = billRes.reason;
    failures.push(err);
    warnings.push({ code: err.code || 'BALANCE_UNAVAILABLE', message: err.message || '读取 Zen 余额失败' });
  }

  if (go == null && balance == null) {
    const first = failures[0];
    throw first instanceof AuthError ? first : new AuthError('UPSTREAM_ERROR', (first && first.message) || '读取 OpenCode 用量失败');
  }

  return {
    ok: true,
    fetchedAt: new Date().toISOString(),
    source: 'opencode-console-api',
    go,
    balance,
    warnings,
  };
}
