/**
 * 弹窗 / 独立面板页共用逻辑
 *   - 未登录：显示“登录 OpenCode 账号”卡片，走 Device Flow（后台打开 opencode.ai 授权页，前端轮询）
 *   - 已登录：复用 widget-core 渲染 2x4 用量卡片 + 底部徽标窗口选择 / 完整面板 / 退出登录
 * 所有网络与令牌操作都在 background service worker 里完成（无需本地服务器）。
 */
import { createUsageWidget } from "./widget-core.js";

const $ = (id) => document.getElementById(id);
const PAGE = document.body.classList.contains("panel") ? "panel" : "popup";
const PANEL_URL = chrome.runtime.getURL("panel.html");

const loginView = $("login-view");
const mainView = $("main-view");
const loginDesc = $("login-desc");
const loginBtn = $("login-btn");
const reloadBtn = $("reload-ext");
const pendingBox = $("login-pending");
const codeEl = $("login-code");
const statusEl = $("login-status");
const loginError = $("login-error");
const loginUrlEl = $("login-url");
const reloginOpen = $("relogin-open");
const cardHost = $("card-host");
const badgeKeySel = $("badgeKey");
const panelLink = $("panelLink");
const logoutLink = $("logoutLink");

const DEFAULT_DESC = loginDesc.textContent;

let widget = null;
let pollTimer = null;
let pendingState = null;
let currentView = null;

function send(msg) {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        const err = chrome.runtime.lastError;
        if (err) reject(new Error(err.message || "扩展后台无响应"));
        else resolve(res);
      });
    } catch (err) {
      reject(err);
    }
  });
}

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// 主题跟随系统
const mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
function applyTheme() {
  document.documentElement.className = mq && mq.matches ? "dark" : "light";
}
applyTheme();
if (mq) {
  if (typeof mq.addEventListener === "function") mq.addEventListener("change", applyTheme);
  else if (typeof mq.addListener === "function") mq.addListener(applyTheme);
}

// ---------------------------------------------------------------------------
// 登录视图
// ---------------------------------------------------------------------------

function setLoginError(msg) {
  if (msg) {
    loginError.textContent = msg;
    loginError.hidden = false;
  } else {
    loginError.textContent = "";
    loginError.hidden = true;
  }
}

function setStatus(text, spinning = true) {
  statusEl.innerHTML = (spinning ? '<span class="spinner"></span>' : "") + escapeHtml(text);
}

function showReload(show) {
  if (reloadBtn) reloadBtn.hidden = !show;
}

function renderNoPending() {
  pendingBox.hidden = true;
  loginBtn.hidden = false;
  loginBtn.disabled = false;
  loginBtn.textContent = "登录 OpenCode 账号";
  loginDesc.textContent = DEFAULT_DESC;
}

function renderPending() {
  if (!pendingState) return renderNoPending();
  showReload(false);
  loginBtn.hidden = true;
  pendingBox.hidden = false;
  codeEl.textContent = pendingState.userCode || "--------";
  try {
    const u = new URL(pendingState.verificationUrl);
    loginUrlEl.textContent = u.host + u.pathname;
  } catch {
    loginUrlEl.textContent = "opencode.ai/console/device";
  }
  setStatus("等待授权…（在新标签页完成授权后会自动继续）");
}

function showLogin(opts = {}) {
  stopPolling();
  currentView = "login";
  mainView.hidden = true;
  loginView.hidden = false;
  setLoginError(opts.message || "");
  if (opts.pending) {
    pendingState = opts.pending;
    renderPending();
  } else if (opts.message) {
    pendingState = null;
    renderNoPending();
  } else {
    pendingState = null;
    renderNoPending();
  }
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

function startPolling(intervalMs) {
  stopPolling();
  const ms = Math.max(2000, Number(intervalMs) || 2500);
  pollTimer = setInterval(pollLogin, ms);
  pollLogin();
}

async function pollLogin() {
  if (currentView !== "login" || !pendingState) return;
  let res;
  try {
    res = await send({ type: "loginPoll" });
  } catch {
    setStatus("等待授权…（后台暂时无响应，稍后自动重试）");
    return;
  }
  if (!res || res.ok === false) {
    setStatus("等待授权…（稍后自动重试）");
    return;
  }
  switch (res.status) {
    case "pending":
      break;
    case "done": {
      stopPolling();
      pendingState = null;
      setLoginError("");
      loginDesc.textContent = DEFAULT_DESC;
      showMain(true);
      break;
    }
    case "expired":
    case "denied":
    case "error":
    case "none": {
      stopPolling();
      pendingState = null;
      renderNoPending();
      const fallback =
        res.status === "expired"
          ? "授权码已过期，请重新点击登录"
          : res.status === "denied"
            ? "已拒绝授权，如需使用请重新点击登录"
            : res.status === "none"
              ? "登录会话已失效，请重新点击登录"
              : "登录失败，请重试";
      setLoginError(res.message || fallback);
      break;
    }
    default:
      break;
  }
}

if (reloadBtn) {
  reloadBtn.addEventListener("click", () => {
    try {
      chrome.runtime.reload();
    } catch {
      /* ignore */
    }
  });
}

loginBtn.addEventListener("click", async () => {
  setLoginError("");
  showReload(false);
  loginBtn.disabled = true;
  loginBtn.textContent = "正在生成授权码…";
  try {
    const res = await send({ type: "loginStart" });
    if (!res || res.ok === false || !res.userCode) throw new Error((res && res.error) || "无法开始登录");
    pendingState = {
      userCode: res.userCode,
      verificationUrl: res.verificationUrl,
      expiresAt: res.expiresAt,
      intervalMs: res.intervalMs,
    };
    renderPending();
    startPolling(res.intervalMs);
  } catch (err) {
    loginBtn.disabled = false;
    loginBtn.textContent = "登录 OpenCode 账号";
    setLoginError((err && err.message) || "无法开始登录，请检查网络后重试");
    // 如果后台无响应（常见于扩展在磁盘上更新后未在 chrome://extensions 重新加载），给出“重新加载扩展”按钮
    showReload(/message port closed|Receiving end does not exist|后台无响应|Extension context invalidated/i.test(String((err && err.message) || "")));
  }
});

reloginOpen.addEventListener("click", async () => {
  try {
    const r = await send({ type: "loginOpen" });
    if (!r || r.ok === false) {
      pendingState = null;
      renderNoPending();
      setLoginError("授权会话已失效，请重新点击登录");
    }
  } catch {
    /* ignore */
  }
});

// ---------------------------------------------------------------------------
// 已登录主视图
// ---------------------------------------------------------------------------

function openPanel() {
  if (PAGE === "panel") return;
  try {
    chrome.tabs.create({ url: PANEL_URL });
  } catch {
    window.open(PANEL_URL, "_blank");
  }
}

function destroyWidget() {
  if (widget) {
    try {
      widget.destroy();
    } catch {
      /* ignore */
    }
    widget = null;
  }
}

function ensureWidget() {
  if (widget) return widget;
  widget = createUsageWidget(cardHost, {
    size: "2x4",
    // 数据来自扩展后台（无需本地服务器）
    fetcher: async (force) => {
      const res = await send({ type: "getSummary", force: !!force });
      if (!res || !res.summary) {
        const err = new Error((res && res.error) || "扩展后台无响应");
        err.code = "NO_BACKGROUND";
        throw err;
      }
      return res.summary;
    },
    onOpen: () => openPanel(),
    onRefresh: (data, error) => {
      // 弹窗加载/手动刷新后，让后台立刻同步徽标与悬停提示
      send({ type: "refreshBadge" }).catch(() => {});
      if (error && (error.code === "SIGNED_OUT" || error.code === "NOT_SIGNED_IN")) {
        destroyWidget();
        showLogin({ message: error.message || "OpenCode 登录已过期，请重新登录账号" });
      }
    },
  });
  return widget;
}

function showMain(refresh) {
  stopPolling();
  showReload(false);
  currentView = "main";
  loginView.hidden = true;
  mainView.hidden = false;
  ensureWidget();
  if (refresh && widget && typeof widget.refresh === "function") widget.refresh();
}

panelLink.addEventListener("click", (e) => {
  e.preventDefault();
  openPanel();
});

logoutLink.addEventListener("click", async (e) => {
  e.preventDefault();
  try {
    await send({ type: "logout" });
  } catch {
    /* ignore */
  }
  destroyWidget();
  pendingState = null;
  stopPolling();
  showLogin({});
});

badgeKeySel.addEventListener("change", () => {
  const value = badgeKeySel.value;
  try {
    chrome.storage.local.set({ badgeKey: value }, () => {
      send({ type: "refreshBadge" }).catch(() => {});
    });
  } catch {
    /* ignore */
  }
});

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------

async function init() {
  // 渲染前先隐藏两个视图，避免闪烁
  try {
    const st = await send({ type: "getState" });
    if (!st || st.ok === false) throw new Error((st && st.error) || "无法读取扩展状态");
    if (st.badgeKey && [...badgeKeySel.options].some((o) => o.value === st.badgeKey)) badgeKeySel.value = st.badgeKey;
    if (st.signedIn) {
      showMain(false);
    } else if (st.pending) {
      pendingState = st.pending;
      showLogin({ pending: st.pending });
      startPolling(2500);
    } else {
      showLogin({});
    }
  } catch (err) {
    showLogin({
      message:
        "扩展后台暂时无响应：" +
        ((err && err.message) || "未知错误") +
        "。如果刚刚更新过扩展文件，请点“重新加载扩展”，或在 chrome://extensions 里点本扩展的刷新按钮 ↻。",
    });
    // 仅当错误像“后台未响应/旧版本后台”时显示重新加载按钮；真正的网络错误不显示
    showReload(/message port closed|Receiving end does not exist|后台无响应|Extension context invalidated/i.test(String((err && err.message) || "")));
  }
}

init();
