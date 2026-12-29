// End-to-end verification of the toolbar extension WITHOUT any local server.
// Prerequisite: a Chromium/Edge started with --remote-debugging-port=<port> --enable-unsafe-extension-debugging
// and a fresh profile; the script loads ./extension via Extensions.loadUnpacked.
// Usage: node test/extension-peek.mjs <cdpPort> <outDir>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Cdp, listTargets, waitFor } from './cdp.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIR = path.resolve(__dirname, '..', 'extension');
const EXT_ID = 'lfnaoeffoejldkaclaocbmcfcfjhdbep';
const BASE = `chrome-extension://${EXT_ID}`;

const port = Number(process.argv[2] || 9340);
const outDir = process.argv[3] || path.join(process.env.TEMP || '.', 'oc-itab-shots');
fs.mkdirSync(outDir, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const pass = [];
const fail = [];
function check(name, cond, extra) {
  if (cond) pass.push(name);
  else fail.push(name + (extra ? ` :: ${extra}` : ''));
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra && !cond ? ' :: ' + extra : ''}`);
}

// 1) 加载扩展
const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
const browser = new Cdp(version.webSocketDebuggerUrl);
await browser.ready;
const loaded = await browser.send('Extensions.loadUnpacked', { path: EXT_DIR });
check('Extensions.loadUnpacked returns pinned ID', loaded && loaded.id === EXT_ID, JSON.stringify(loaded));

const initialTargets = await listTargets(port);
const pageT = initialTargets.find((t) => t.type === 'page');
const page = new Cdp(pageT.webSocketDebuggerUrl);
await page.ready;
await page.send('Runtime.enable');
await page.send('Page.enable');

async function setViewport(w, h) {
  await page.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false });
}
async function shot(name) {
  const res = await page.send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(outDir, name);
  fs.writeFileSync(file, Buffer.from(res.data, 'base64'));
  return file;
}
async function goto(url) {
  await page.send('Page.navigate', { url });
  await sleep(700);
}

// 2) 未登录视图
await setViewport(360, 300);
await goto(`${BASE}/popup.html`);
await waitFor(() => page.evaluate(`!!document.getElementById('login-btn') && !document.getElementById('login-view').hidden`), { label: 'login view visible' });

const login1 = await page.evaluate(`(() => ({
  title: document.title,
  runtimeId: chrome.runtime.id,
  view: document.getElementById('login-view').hidden ? 'main' : 'login',
  desc: document.getElementById('login-desc').textContent,
  btnVisible: !document.getElementById('login-btn').hidden,
  pendingHidden: document.getElementById('login-pending').hidden,
  error: document.getElementById('login-error').hidden ? '' : document.getElementById('login-error').textContent,
  size: { w: document.documentElement.scrollWidth, h: document.body.scrollHeight },
}))()`);
check('popup runtime ID pinned', login1.runtimeId === EXT_ID, login1.runtimeId);
check('not signed in -> login view shown', login1.view === 'login' && login1.btnVisible && login1.pendingHidden, JSON.stringify(login1));
check('login error empty', !login1.error, login1.error);
await setViewport(360, Math.max(200, login1.size.h));
await sleep(200);
console.log('shot:', await shot('ext-login.png'));

// 3) 点击登录 -> Device Flow（打开授权页 + 显示设备码 + 等待授权）
await page.evaluate(`document.getElementById('login-btn').click(); true`);
const pending = await waitFor(
  async () => {
    const s = await page.evaluate(`(() => {
      const box = document.getElementById('login-pending');
      const code = document.getElementById('login-code').textContent.trim();
      return { pendingHidden: box.hidden, code, status: document.getElementById('login-status').textContent.trim(), error: document.getElementById('login-error').hidden ? '' : document.getElementById('login-error').textContent };
    })()`);
    return s && !s.pendingHidden ? s : null;
  },
  { timeout: 20000, interval: 400, label: 'login pending shown' },
).catch((e) => ({ error: e.message }));
const pendingOk = pending && /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(pending.code || '');
check('device login -> pending UI with user code format', !!pendingOk, JSON.stringify(pending && { pendingHidden: pending.pendingHidden, codeLen: (pending.code || '').length, status: pending.status, error: pending.error }));
check('no login error after loginStart', pending && !pending.error, pending && pending.error);

const targetsAfterLogin = await listTargets(port);
const authTab = targetsAfterLogin.find((t) => t.type === 'page' && /opencode\.ai/.test(t.url));
check('auth tab opened on opencode.ai', !!authTab, targetsAfterLogin.map((t) => t.url).join(' | '));
if (authTab) console.log('auth tab url (host/path):', (() => { try { const u = new URL(authTab.url); return u.host + u.pathname; } catch { return '?'; } })());

const alarmState = await page.evaluate(`(async () => ({ alarms: (await chrome.alarms.getAll()).map((a) => ({ name: a.name, period: a.periodInMinutes })), hasPending: !!(await chrome.storage.session.get('ocLoginPending')).ocLoginPending }))()`);
check('login poll alarm + pending login stored', alarmState.alarms.some((a) => a.name === 'ocUsageLoginPoll') && alarmState.hasPending, JSON.stringify(alarmState));

const sizePending = await page.evaluate(`({ w: document.documentElement.scrollWidth, h: document.body.scrollHeight })`);
await setViewport(360, Math.max(220, sizePending.h));
await sleep(200);
console.log('shot:', await shot('ext-login-pending.png'));

// 清理：关闭授权标签页、取消测试用 pending（不真正完成用户授权步骤）
if (authTab) await browser.send('Target.closeTarget', { targetId: authTab.id }).catch(() => {});
await page.evaluate(`(async () => { await chrome.storage.session.remove('ocLoginPending'); await chrome.alarms.clear('ocUsageLoginPoll'); return true; })()`);

// 4) 已登录路径：注入一份本机已有 OpenCode 凭据到测试浏览器 storage（仅测试用，不打印、不落盘）
let injected = false;
try {
  const raw = execFileSync('opencode', ['auth', 'export'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  const list = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1));
  const creds = list.filter((c) => c && c.integrationID === 'opencode' && c.value && c.value.access);
  const cred = creds.find((c) => c.active === true) || creds[0];
  if (cred) {
    const v = cred.value;
    const meta = v.metadata || {};
    const auth = { access: v.access, refresh: v.refresh || '', expires: Number(v.expires) || 0, orgId: meta.orgID || '', orgName: meta.orgName || '', obtainedAt: Date.now() };
    await page.evaluate(`(async () => { await chrome.storage.local.set({ ocAuth: ${JSON.stringify(auth)} }); return true; })()`);
    injected = true;
  }
} catch (err) {
  console.log('skip signed-in test (cannot read local opencode credential):', err.message);
}

if (injected) {
  const badgeRes = await page.evaluate(`new Promise((resolve) => chrome.runtime.sendMessage({ type: 'refreshBadge', force: true }, resolve))`);
  const summary = badgeRes && badgeRes.summary;
  check('background fetched OpenCode summary directly (no local server)', !!(summary && summary.ok && summary.go && summary.go.active), JSON.stringify((summary && summary.error) || (badgeRes && badgeRes.error)));
  if (summary && summary.ok) {
    console.log('summary:', JSON.stringify({ fetchedAt: summary.fetchedAt, fiveHour: summary.go.meters.fiveHour && summary.go.meters.fiveHour.remainingPercent, week: summary.go.meters.week && summary.go.meters.week.remainingPercent, month: summary.go.meters.month && summary.go.meters.month.remainingPercent, balance: summary.balance && summary.balance.available }));
  }

  // 重新打开 popup，应直接进入已登录主视图
  await setViewport(360, 210);
  await goto(`${BASE}/popup.html`);
  const mainState = await waitFor(
    async () => {
      const s = await page.evaluate(`(() => {
        const host = document.getElementById('card-host');
        const root = host && host.shadowRoot && host.shadowRoot.querySelector('.ocw');
        const sel = document.getElementById('badgeKey');
        return {
          view: document.getElementById('main-view').hidden ? 'login' : 'main',
          oc: root ? { mode: root.getAttribute('data-mode'), state: root.getAttribute('data-state'), text: root.textContent.replace(/\\s+/g, ' ').trim().slice(0, 260) } : null,
          select: sel ? { value: sel.value, options: [...sel.options].map((o) => o.value) } : null,
          size: { w: document.documentElement.scrollWidth, h: document.body.scrollHeight },
        };
      })()`);
      return s && s.view === 'main' && s.oc && s.oc.state === 'ok' ? s : null;
    },
    { timeout: 25000, interval: 500, label: 'signed-in popup ok' },
  );
  check('signed-in popup shows widget ok (no server)', mainState.oc.state === 'ok' && mainState.view === 'main', JSON.stringify(mainState.oc));
  await setViewport(360, Math.max(200, mainState.size.h));
  await sleep(250);
  console.log('shot:', await shot('ext-popup-light.png'));

  const badgeInfo = () =>
    page.evaluate(`(async () => {
      const [text, title, bg, alarms, stored] = await Promise.all([
        chrome.action.getBadgeText({}), chrome.action.getTitle({}), chrome.action.getBadgeBackgroundColor({}),
        chrome.alarms.getAll(), chrome.storage.local.get(null),
      ]);
      return { text, title, bg, alarms: alarms.map((a) => ({ name: a.name, period: a.periodInMinutes })), keys: Object.keys(stored).sort(), badgeKey: stored.badgeKey, lastSummaryOk: stored.lastSummary && stored.lastSummary.ok, hasAuth: !!stored.ocAuth };
    })()`);
  await sleep(600);
  const b1 = await badgeInfo();
  console.log('BADGE default:', JSON.stringify({ text: b1.text, title: b1.title, bg: b1.bg, alarms: b1.alarms, keys: b1.keys }));
  check('badge text is remaining % of 5h window', b1.text === Math.round(summary.go.meters.fiveHour.remainingPercent) + '%', b1.text);
  check('badge title includes all windows + Zen', /5时 余 .*周 余 .*月 余 .*Zen 余额/.test(b1.title), b1.title);
  check('refresh alarm period 1 min', b1.alarms.some((a) => a.name === 'ocUsageRefresh' && a.period === 1), JSON.stringify(b1.alarms));
  check('summary cached in storage.local & auth present', b1.lastSummaryOk === true && b1.hasAuth === true, JSON.stringify({ lastSummaryOk: b1.lastSummaryOk, hasAuth: b1.hasAuth }));

  // 切换徽标显示窗口 -> 本周
  await page.evaluate(`(() => { const s = document.getElementById('badgeKey'); s.value = 'week'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(1500);
  const b2 = await badgeInfo();
  check('badge switches to week window', b2.text === Math.round(summary.go.meters.week.remainingPercent) + '%' && b2.badgeKey === 'week', JSON.stringify({ text: b2.text, badgeKey: b2.badgeKey }));
  // 还原为 fiveHour
  await page.evaluate(`(() => { const s = document.getElementById('badgeKey'); s.value = 'fiveHour'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await sleep(1200);

  // 暗色主题
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await sleep(700);
  const darkInfo = await page.evaluate(`({ html: document.documentElement.className, ocState: (() => { const h = document.getElementById('card-host'); const r = h && h.shadowRoot && h.shadowRoot.querySelector('.ocw'); return r && r.getAttribute('data-state'); })() })`);
  check('dark theme applied', darkInfo.html === 'dark' && darkInfo.ocState === 'ok', JSON.stringify(darkInfo));
  console.log('shot:', await shot('ext-popup-dark.png'));

  // 独立面板页（panel.html）
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await setViewport(820, 460);
  await goto(`${BASE}/panel.html`);
  const panelState = await waitFor(
    async () => {
      const s = await page.evaluate(`(() => { const host = document.getElementById('card-host'); const root = host && host.shadowRoot && host.shadowRoot.querySelector('.ocw'); return root && root.getAttribute('data-state') === 'ok' ? { state: 'ok', mode: root.getAttribute('data-mode'), text: root.textContent.replace(/\\s+/g, ' ').trim().slice(0, 120), panelLinkHidden: getComputedStyle(document.getElementById('panelLink')).display === 'none' } : null; })()`);
      return s;
    },
    { timeout: 15000, interval: 400, label: 'panel ok' },
  );
  check('panel.html works', panelState.state === 'ok' && panelState.mode === 'wide', JSON.stringify(panelState));
  await sleep(300);
  console.log('shot:', await shot('ext-panel-light.png'));

  // 退出登录 -> 回到登录视图 & 清空凭据/徽标
  await page.evaluate(`document.getElementById('logoutLink').click(); true`);
  const afterLogout = await waitFor(
    async () => {
      const s = await page.evaluate(`(async () => ({ view: document.getElementById('login-view').hidden ? 'main' : 'login', btnVisible: !document.getElementById('login-btn').hidden, hasAuth: !!(await chrome.storage.local.get('ocAuth')).ocAuth, badge: await chrome.action.getBadgeText({}) }))()`);
      return s && s.view === 'login' && s.btnVisible ? s : null;
    },
    { timeout: 10000, interval: 400, label: 'logout -> login view' },
  );
  check('logout clears auth, badge and returns to login view', afterLogout.hasAuth === false && afterLogout.badge === '', JSON.stringify(afterLogout));
}

console.log(`\nRESULT: ${pass.length} passed, ${fail.length} failed`);
if (fail.length) console.log('FAILED:\n' + fail.join('\n'));
if (page.exceptions.length) console.log('PAGE EXCEPTIONS:', JSON.stringify(page.exceptions.slice(-6)));
page.close();
browser.close();
process.exit(fail.length ? 1 : 0);
