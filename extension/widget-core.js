/**
 * OpenCode 用量卡片核心渲染模块（自包含，无外部依赖）
 *
 * 用法：
 *   import { createUsageWidget } from "./widget-core.js";
 *   const handle = createUsageWidget(hostEl, {
 *     size: "2x4",                                  // "1x1" | "2x1" | "1x2" | "2x2" | "2x4"
 *     fetcher: async (force) => summary,            // 必填：返回 { ok:true, go, balance, ... } 或 { ok:false, error }
 *     onOpen: () => openPanel(),                    // 可选：点击卡片内“↗ / 打开完整面板”
 *     onRefresh: (data, error) => syncBadge(),      // 可选：每次数据加载结束后回调
 *   });
 *
 * hostEl 内会挂载 Shadow DOM，卡片样式与宿主页面完全隔离；
 * 布局根据宿主的真实像素尺寸（ResizeObserver）自动在 tiny / narrow / strip / compact / wide 间切换。
 */

const DEFAULT_REFRESH_SEC = 30;

const FONT = '"Inter","Segoe UI",system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif';
const MONO = '"JetBrains Mono","Cascadia Code",Consolas,"SFMono-Regular",monospace';

const ICON_REFRESH =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
const ICON_OPEN =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M20 4l-8.5 8.5"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>';

const CSS = `
:host { display:block; width:100%; height:100%; }
.ocw, .ocw * { box-sizing:border-box; }
.ocw {
  --bg1:#ffffff; --bg2:#eef2f7; --fg:#111827; --sub:#5b6472; --faint:#98a1ae;
  --line:rgba(17,24,39,.08); --track:rgba(17,24,39,.09); --btn:rgba(17,24,39,.055); --btn-h:rgba(17,24,39,.11);
  --brand:#ff7a45; --brand-ink:#c2410c; --brand-soft:rgba(255,122,69,.14); --brand-line:rgba(255,122,69,.28);
  --good:#0ea472; --warn:#d97706; --low:#dc2626;
  --tone:var(--good);
  position:relative; width:100%; height:100%; overflow:hidden; container-type:size;
  font-family:${FONT}; color:var(--fg); line-height:1.25; letter-spacing:0;
  background:linear-gradient(155deg, var(--bg1) 0%, var(--bg2) 100%);
  -webkit-user-select:none; user-select:none; cursor:default; isolation:isolate;
  -webkit-font-smoothing:antialiased;
}
.ocw::before {
  content:""; position:absolute; left:-15%; right:-15%; top:-42%; height:78%; z-index:-1; pointer-events:none;
  background:radial-gradient(closest-side, rgba(255,122,69,.22), rgba(255,122,69,0) 72%);
}
:host-context(html.dark) .ocw {
  --bg1:#24272e; --bg2:#101114; --fg:#f3f4f6; --sub:#a5adba; --faint:#77808d;
  --line:rgba(255,255,255,.085); --track:rgba(255,255,255,.10); --btn:rgba(255,255,255,.065); --btn-h:rgba(255,255,255,.14);
  --brand:#ff8a5b; --brand-ink:#ffb392; --brand-soft:rgba(255,122,69,.16); --brand-line:rgba(255,122,69,.32);
  --good:#34d399; --warn:#fbbf24; --low:#f87171;
}
:host-context(html.dark) .ocw::before {
  background:radial-gradient(closest-side, rgba(255,122,69,.20), rgba(255,122,69,0) 72%);
}
.ocw [data-tone="good"] { --tone:var(--good); }
.ocw [data-tone="warn"] { --tone:var(--warn); }
.ocw [data-tone="low"]  { --tone:var(--low); }

.ocw-in { position:relative; width:100%; height:100%; display:flex; flex-direction:column; min-width:0; min-height:0; overflow:hidden; }

/* 通用元素 */
.ocw-head { display:flex; align-items:center; gap:.45em; min-width:0; flex:none; }
.ocw-dot { width:.56em; height:.56em; border-radius:50%; background:var(--brand); box-shadow:0 0 0 .2em var(--brand-soft); flex:none; }
.ocw[data-stale="1"] .ocw-dot { background:var(--warn); box-shadow:0 0 0 .2em rgba(251,191,36,.18); }
.ocw-name { font-weight:700; letter-spacing:.005em; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.ocw-badge { flex:none; font-size:.68em; font-weight:700; letter-spacing:.07em; color:var(--brand-ink); background:var(--brand-soft); border:1px solid var(--brand-line); padding:.08em .5em .1em; border-radius:99px; line-height:1.2; }
.ocw-spacer { flex:1 1 auto; min-width:0; }
.ocw-updated { flex:none; color:var(--faint); font-size:.82em; white-space:nowrap; font-variant-numeric:tabular-nums; }
.ocw-btn {
  appearance:none; -webkit-appearance:none; flex:none; border:0; margin:0; padding:0; font:inherit;
  width:1.75em; height:1.75em; border-radius:.55em; background:var(--btn); color:var(--sub);
  display:grid; place-items:center; cursor:pointer; transition:background .15s, color .15s, transform .1s;
}
.ocw-btn:hover { background:var(--btn-h); color:var(--fg); }
.ocw-btn:active { transform:scale(.94); }
.ocw-btn svg { width:1.02em; height:1.02em; display:block; }
.ocw-btn.spin svg { animation:ocw-spin .8s linear infinite; }
@keyframes ocw-spin { to { transform:rotate(360deg); } }

.ocw-bar { position:relative; height:.36em; min-height:3px; border-radius:99px; background:var(--track); overflow:hidden; }
.ocw-bar > i { position:absolute; left:0; top:0; bottom:0; border-radius:99px; background:linear-gradient(90deg, color-mix(in srgb, var(--tone) 72%, #fff 0%), var(--tone)); transition:width .45s cubic-bezier(.2,.8,.2,1); min-width:0; }
.ocw-bar.sm { height:.3em; min-height:3px; }
.ocw-bar.xs { height:.26em; min-height:2px; }
.ocw-hero-pct, .ocw-row-pct, .ocw-tiny-pct, .ocw-narrow-hero-pct, .ocw-wrow-pct, .ocw-pill b, .ocw-bal-v, .ocw-tiny-label, .ocw-nrow b { font-variant-numeric:tabular-nums; }

/* ---------- compact (2x2) ---------- */
.ocw[data-mode="compact"] .ocw-in { padding:clamp(8px, 6.6cqw, 16px); gap:.42em; font-size:clamp(10px, 7.25cqw, 15.5px); }
.ocw[data-mode="compact"] .ocw-hero { display:flex; flex-direction:column; gap:.34em; min-width:0; }
.ocw[data-mode="compact"] .ocw-hero-top { display:flex; align-items:flex-end; justify-content:space-between; gap:.4em; min-width:0; }
.ocw[data-mode="compact"] .ocw-hero-label { font-size:.86em; color:var(--sub); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; padding-bottom:.22em; }
.ocw[data-mode="compact"] .ocw-hero-pct { font-family:${MONO}; font-size:1.95em; font-weight:700; line-height:.95; letter-spacing:-.04em; color:var(--tone); flex:none; }
.ocw[data-mode="compact"] .ocw-hero-pct small { font-size:.5em; font-weight:700; margin-left:.06em; letter-spacing:0; }
.ocw[data-mode="compact"] .ocw-hero-sub { display:flex; align-items:center; gap:.34em; font-size:.84em; color:var(--sub); white-space:nowrap; overflow:hidden; min-width:0; }
.ocw[data-mode="compact"] .ocw-amt { font-family:${MONO}; font-size:.96em; color:var(--sub); overflow:hidden; text-overflow:ellipsis; }
.ocw[data-mode="compact"] .ocw-amt b { color:var(--fg); font-weight:700; }
.ocw[data-mode="compact"] .ocw-reset { display:none; }
.ocw[data-mode="compact"] .ocw-rows { display:flex; flex-direction:column; gap:.28em; min-width:0; }
.ocw[data-mode="compact"] .ocw-row { display:flex; align-items:center; gap:.5em; min-width:0; }
.ocw[data-mode="compact"] .ocw-row-name { flex:none; width:2.5em; font-size:.9em; color:var(--sub); white-space:nowrap; }
.ocw[data-mode="compact"] .ocw-row .ocw-bar { flex:1 1 auto; min-width:1.2em; }
.ocw[data-mode="compact"] .ocw-row-pct { flex:none; width:2.7em; text-align:right; font-family:${MONO}; font-size:.9em; font-weight:700; color:var(--tone); }
.ocw[data-mode="compact"] .ocw-bal { margin-top:auto; display:flex; align-items:baseline; justify-content:space-between; gap:.5em; padding-top:.36em; border-top:1px dashed var(--line); font-size:.9em; color:var(--sub); white-space:nowrap; }
.ocw[data-mode="compact"] .ocw-bal b { font-family:${MONO}; font-size:1em; font-weight:700; color:var(--fg); }
.ocw[data-mode="compact"] .ocw-open, .ocw[data-mode="compact"] .ocw-head-sub { display:none; }
.ocw[data-mode="compact"] .ocw-btn { width:1.62em; height:1.62em; }

/* ---------- wide (2x4) ---------- */
.ocw[data-mode="wide"] .ocw-in { padding:clamp(10px, 3.1cqw, 18px) clamp(11px, 3.5cqw, 20px); gap:.5em; font-size:clamp(11px, 3.05cqw, 16px); }
.ocw[data-mode="wide"] .ocw-head { gap:.5em; }
.ocw[data-mode="wide"] .ocw-head-sub { font-size:.8em; color:var(--faint); margin-left:.25em; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.ocw[data-mode="wide"] .ocw-wrows { display:flex; flex-direction:column; gap:.34em; flex:1 1 auto; justify-content:center; min-height:0; }
.ocw[data-mode="wide"] .ocw-wrow { display:grid; grid-template-columns:4.9em minmax(2.2em, 1fr) 2.55em 7.2em 8.4em; align-items:center; gap:.5em; min-width:0; }
.ocw[data-mode="wide"] .ocw-wrow-name { font-size:.92em; color:var(--sub); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.ocw[data-mode="wide"] .ocw-wrow .ocw-bar { height:.42em; }
.ocw[data-mode="wide"] .ocw-wrow-pct { text-align:right; font-family:${MONO}; font-weight:700; font-size:1.1em; color:var(--tone); white-space:nowrap; }
.ocw[data-mode="wide"] .ocw-wrow-pct small { font-size:.62em; margin-left:.08em; }
.ocw[data-mode="wide"] .ocw-wrow-amt { font-family:${MONO}; font-size:.8em; color:var(--sub); text-align:right; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.ocw[data-mode="wide"] .ocw-wrow-amt b { color:var(--fg); font-weight:700; }
.ocw[data-mode="wide"] .ocw-wrow-reset { font-size:.78em; color:var(--faint); text-align:right; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.ocw[data-mode="wide"] .ocw-wfoot { display:flex; align-items:center; justify-content:space-between; gap:.6em; padding-top:.42em; border-top:1px dashed var(--line); font-size:.82em; color:var(--sub); white-space:nowrap; overflow:hidden; }
.ocw[data-mode="wide"] .ocw-wbal b { font-family:${MONO}; font-size:1.02em; color:var(--fg); margin-left:.35em; }
.ocw[data-mode="wide"] .ocw-wbal i { font-style:normal; color:var(--faint); margin-left:.45em; }
.ocw[data-mode="wide"] .ocw-wfoot-note { color:var(--faint); font-size:.94em; overflow:hidden; text-overflow:ellipsis; }

/* ---------- strip (2x1，矮而宽) ---------- */
.ocw[data-mode="strip"] .ocw-in { padding:clamp(6px, 4.4cqw, 12px) clamp(8px, 5.4cqw, 16px); gap:.3em; font-size:clamp(9px, 6.6cqw, 14px); justify-content:center; }
.ocw[data-mode="strip"] .ocw-head { gap:.4em; }
.ocw[data-mode="strip"] .ocw-strip-items { display:flex; align-items:center; gap:.42em; min-width:0; overflow:hidden; }
.ocw[data-mode="strip"] .ocw-pill { display:inline-flex; align-items:baseline; gap:.3em; flex:none; padding:.16em .46em .18em; border-radius:.6em; background:var(--btn); border:1px solid var(--line); white-space:nowrap; }
.ocw[data-mode="strip"] .ocw-pill em { font-style:normal; font-size:.82em; color:var(--sub); }
.ocw[data-mode="strip"] .ocw-pill b { font-family:${MONO}; font-size:.98em; font-weight:700; color:var(--tone); }
.ocw[data-mode="strip"] .ocw-pill.zen b { color:var(--fg); }
.ocw[data-mode="strip"] .ocw-strip-more { display:none; }
.ocw[data-mode="strip"] .ocw-strip-amt { display:none; font-family:${MONO}; font-size:.8em; color:var(--faint); }
.ocw[data-mode="strip"] .ocw-btn { width:1.55em; height:1.55em; }

/* ---------- narrow (1x2，高而窄) ---------- */
.ocw[data-mode="narrow"] .ocw-in { padding:clamp(5px, 7.6cqw, 10px) clamp(5px, 6.4cqw, 9px); gap:.5em; font-size:clamp(8px, 15.6cqw, 14px); align-items:stretch; }
.ocw[data-mode="narrow"] .ocw-head { gap:.28em; }
.ocw[data-mode="narrow"] .ocw-name { font-size:.84em; font-weight:700; }
.ocw[data-mode="narrow"] .ocw-badge { display:none; }
.ocw[data-mode="narrow"] .ocw-btn { display:none; } /* 1x2 太窄：依靠 30 秒自动刷新 */
.ocw[data-mode="narrow"] .ocw-narrow-hero { display:flex; flex-direction:column; gap:.22em; min-width:0; }
.ocw[data-mode="narrow"] .ocw-narrow-hero-label { font-size:.8em; color:var(--sub); white-space:nowrap; }
.ocw[data-mode="narrow"] .ocw-narrow-hero-pct { font-family:${MONO}; font-size:2em; font-weight:700; line-height:1; letter-spacing:-.05em; color:var(--tone); white-space:nowrap; }
.ocw[data-mode="narrow"] .ocw-narrow-hero-pct small { font-size:.46em; margin-left:.05em; letter-spacing:0; }
.ocw[data-mode="narrow"] .ocw-narrow-list { display:flex; flex-direction:column; gap:.26em; min-width:0; padding-top:.4em; border-top:1px dashed var(--line); }
.ocw[data-mode="narrow"] .ocw-nrow { display:flex; align-items:baseline; justify-content:space-between; gap:.2em; font-size:.86em; color:var(--sub); line-height:1.2; }
.ocw[data-mode="narrow"] .ocw-nrow b { font-family:${MONO}; font-size:.96em; color:var(--tone); }
.ocw[data-mode="narrow"] .ocw-narrow-bal { margin-top:auto; padding-top:.4em; border-top:1px dashed var(--line); display:flex; flex-direction:column; gap:.05em; font-size:.8em; color:var(--sub); }
.ocw[data-mode="narrow"] .ocw-narrow-bal b { font-family:${MONO}; font-size:1.1em; color:var(--fg); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }

/* ---------- tiny (1x1) ---------- */
.ocw[data-mode="tiny"] .ocw-in { padding:clamp(6px, 8.6cqw, 10px); font-size:clamp(8px, 16.4cqw, 15px); gap:.2em; }
.ocw[data-mode="tiny"] .ocw-head { gap:.3em; }
.ocw[data-mode="tiny"] .ocw-name { font-size:.84em; }
.ocw[data-mode="tiny"] .ocw-badge, .ocw[data-mode="tiny"] .ocw-btn, .ocw[data-mode="tiny"] .ocw-updated { display:none; }
.ocw[data-mode="tiny"] .ocw-tiny-body { flex:1 1 auto; display:flex; flex-direction:column; justify-content:center; align-items:flex-start; min-height:0; min-width:0; }
.ocw[data-mode="tiny"] .ocw-tiny-pct { font-family:${MONO}; font-size:2.15em; font-weight:700; line-height:.95; letter-spacing:-.06em; color:var(--tone); white-space:nowrap; }
.ocw[data-mode="tiny"] .ocw-tiny-pct small { font-size:.48em; margin-left:.04em; letter-spacing:0; }
.ocw[data-mode="tiny"] .ocw-tiny-label { margin-top:.18em; font-size:.76em; color:var(--sub); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:100%; }

/* ---------- 加载 / 错误 / 无订阅 ---------- */
.ocw-state { flex:1 1 auto; display:flex; flex-direction:column; justify-content:center; align-items:flex-start; gap:.36em; min-height:0; min-width:0; overflow:hidden; }
.ocw-state-title { font-size:1em; font-weight:700; color:var(--fg); }
.ocw-state-msg { font-size:.86em; color:var(--sub); line-height:1.35; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.ocw-state-hint { font-size:.78em; color:var(--faint); line-height:1.3; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.ocw-retry { appearance:none; border:1px solid var(--brand-line); background:var(--brand-soft); color:var(--brand-ink); font:inherit; font-size:.82em; font-weight:650; padding:.22em .7em; border-radius:.6em; cursor:pointer; align-self:flex-start; white-space:nowrap; }
.ocw-retry:hover { filter:brightness(1.06); }
.ocw[data-mode="tiny"] .ocw-state, .ocw[data-mode="narrow"] .ocw-state, .ocw[data-mode="strip"] .ocw-state { align-items:flex-start; gap:.2em; }
.ocw[data-mode="tiny"] .ocw-state-title { font-size:1.05em; }
.ocw[data-mode="tiny"] .ocw-state-msg, .ocw[data-mode="tiny"] .ocw-state-hint, .ocw[data-mode="tiny"] .ocw-retry { display:none; }
.ocw[data-mode="narrow"] .ocw-state-msg, .ocw[data-mode="narrow"] .ocw-state-hint { -webkit-line-clamp:4; }
.ocw[data-mode="narrow"] .ocw-retry { font-size:.78em; padding:.18em .5em; }
.ocw[data-mode="strip"] .ocw-state { flex-direction:row; align-items:center; gap:.5em; }
.ocw[data-mode="strip"] .ocw-state-msg { -webkit-line-clamp:1; }
.ocw[data-mode="strip"] .ocw-state-hint, .ocw[data-mode="strip"] .ocw-retry { display:none; }
.ocw-loading-text { font-size:.8em; color:var(--sub); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.ocw-skel { height:.7em; border-radius:.4em; background:var(--track); position:relative; overflow:hidden; }
.ocw-skel::after { content:""; position:absolute; inset:0; transform:translateX(-100%); background:linear-gradient(90deg, transparent, rgba(255,255,255,.28), transparent); animation:ocw-shimmer 1.3s infinite; }
@keyframes ocw-shimmer { to { transform:translateX(100%); } }
.ocw[data-mode="compact"] .ocw-skel.w1, .ocw[data-mode="wide"] .ocw-skel.w1 { width:44%; height:1.6em; margin-top:.2em; }
.ocw[data-mode="compact"] .ocw-skel.w2, .ocw[data-mode="wide"] .ocw-skel.w2 { width:78%; }
.ocw[data-mode="compact"] .ocw-skel.w3, .ocw[data-mode="wide"] .ocw-skel.w3 { width:58%; }
.ocw[data-mode="strip"] .ocw-skel { width:100%; height:1em; }
.ocw[data-mode="tiny"] .ocw-skel, .ocw[data-mode="narrow"] .ocw-skel { width:100%; height:1.4em; }
`;

// ---------------------------------------------------------------------------
// 格式化工具
// ---------------------------------------------------------------------------

function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function fmtMoney(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return "—";
  const sign = v < 0 ? "-" : "";
  const abs = Math.abs(v);
  if (abs >= 1000) {
    return sign + "$" + abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return sign + "$" + abs.toFixed(2);
}

function fmtPct(p) {
  const v = Number(p);
  if (!Number.isFinite(v)) return "—";
  if (v > 0 && v < 1) return "<1";
  if (v > 99 && v < 100) return ">99";
  return String(Math.round(v));
}

function toneOf(remainingPct) {
  const v = Number(remainingPct);
  if (!Number.isFinite(v)) return "good";
  if (v < 15) return "low";
  if (v < 30) return "warn";
  return "good";
}

function fmtCountdown(iso, compact) {
  if (!iso) return compact ? "—" : "重置时间未知";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return compact ? "—" : "重置时间未知";
  const ms = t - Date.now();
  if (ms <= 0) return "即将重置";
  const m = Math.floor(ms / 60000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const mm = m % 60;
  if (compact) {
    if (d > 0) return d + "天后重置";
    if (h > 0) return h + "小时后重置";
    return Math.max(1, mm) + "分钟后重置";
  }
  if (d > 0) return d + " 天 " + h + " 小时后重置";
  if (h > 0) return h + " 小时 " + mm + " 分后重置";
  return Math.max(1, mm) + " 分钟后重置";
}

function fmtClock(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const p = (x) => String(x).padStart(2, "0");
  return p(d.getHours()) + ":" + p(d.getMinutes());
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const p = (x) => String(x).padStart(2, "0");
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

// ---------------------------------------------------------------------------
// 视图片段
// ---------------------------------------------------------------------------

function headHtml(inst, opts) {
  const o = opts || {};
  const spin = inst.loading ? " spin" : "";
  const refreshBtn =
    '<button class="ocw-btn ocw-refresh' + spin + '" type="button" data-act="refresh" title="刷新用量" aria-label="刷新用量">' + ICON_REFRESH + "</button>";
  const openBtn = o.open
    ? '<button class="ocw-btn ocw-open" type="button" data-act="open" title="打开完整用量面板" aria-label="打开完整用量面板">' + ICON_OPEN + "</button>"
    : "";
  const updated = o.updated ? '<span class="ocw-updated">' + esc(fmtClock(inst.data && inst.data.fetchedAt)) + " 更新</span>" : "";
  const sub = o.sub ? '<span class="ocw-head-sub">' + esc(o.sub) + "</span>" : "";
  const badge = o.badge === false ? "" : '<span class="ocw-badge">GO</span>';
  const name = o.compactName ? "" : '<span class="ocw-name">OpenCode</span>';
  return (
    '<div class="ocw-head"><span class="ocw-dot"></span>' +
    name +
    badge +
    sub +
    '<span class="ocw-spacer"></span>' +
    updated +
    refreshBtn +
    openBtn +
    "</div>"
  );
}

function loadingHtml(mode, inst) {
  if (mode === "tiny") {
    return '<div class="ocw-in"><div class="ocw-tiny-body"><div class="ocw-skel"></div><div class="ocw-tiny-label">加载中…</div></div></div>';
  }
  if (mode === "strip") {
    return '<div class="ocw-in">' + headHtml(inst) + '<div class="ocw-state"><div class="ocw-skel"></div></div></div>';
  }
  if (mode === "narrow") {
    return '<div class="ocw-in">' + headHtml(inst, { compactName: false }) + '<div class="ocw-state"><div class="ocw-skel"></div><div class="ocw-loading-text">加载中…</div></div></div>';
  }
  const wide = mode === "wide";
  return (
    '<div class="ocw-in">' +
    headHtml(inst, { open: wide, updated: wide }) +
    '<div class="ocw-state"><div class="ocw-skel w1"></div><div class="ocw-skel w2"></div>' +
    (wide ? '<div class="ocw-skel w3"></div>' : "") +
    "</div></div>"
  );
}

function errorInfo(inst) {
  if (inst.error) {
    return { title: "读取用量失败", msg: inst.error.message || "未知错误", hint: inst.error.code ? "错误码：" + inst.error.code : "" };
  }
  return { title: "暂无数据", msg: "尚未获取到 OpenCode 用量", hint: "" };
}

function stateHtml(mode, inst, info, opts) {
  const o = opts || {};
  const retry = o.retry === false ? "" : '<button class="ocw-retry" type="button" data-act="refresh">重试</button>';
  if (mode === "tiny") {
    return (
      '<div class="ocw-in">' +
      '<div class="ocw-head"><span class="ocw-dot"></span><span class="ocw-spacer"></span></div>' +
      '<div class="ocw-tiny-body"><div class="ocw-tiny-pct" style="color:var(--tone)">!</div><div class="ocw-tiny-label">' + esc(o.short || "离线") + "</div></div></div>"
    );
  }
  if (mode === "strip") {
    return (
      '<div class="ocw-in">' +
      headHtml(inst) +
      '<div class="ocw-state"><div class="ocw-state-title">' + esc(info.title) + '</div><div class="ocw-state-msg">' + esc(info.msg) + "</div></div></div>"
    );
  }
  if (mode === "narrow") {
    return (
      '<div class="ocw-in">' +
      headHtml(inst) +
      '<div class="ocw-state"><div class="ocw-state-title">' + esc(info.title) + '</div><div class="ocw-state-msg">' + esc(info.msg) + "</div>" + retry + "</div></div>"
    );
  }
  const wide = mode === "wide";
  return (
    '<div class="ocw-in">' +
    headHtml(inst, { open: wide, updated: false }) +
    '<div class="ocw-state"><div class="ocw-state-title">' + esc(info.title) + "</div>" +
    '<div class="ocw-state-msg">' + esc(info.msg) + "</div>" +
    (info.hint ? '<div class="ocw-state-hint">' + esc(info.hint) + "</div>" : "") +
    retry +
    "</div></div>"
  );
}

function meterParts(m) {
  const remaining = Number.isFinite(Number(m.remainingPercent)) ? Number(m.remainingPercent) : 0;
  return {
    rem: Math.max(0, Math.min(100, remaining)),
    tone: toneOf(remaining),
    pct: fmtPct(remaining),
    usedPct: fmtPct(m.usedPercent),
    used: fmtMoney(m.used),
    limit: fmtMoney(m.limit),
    remainingMoney: fmtMoney(m.remaining),
    reset: fmtCountdown(m.resetsAt, false),
    resetShort: fmtCountdown(m.resetsAt, true),
    resetIso: m.resetsAt || "",
  };
}

function nogoHtml(mode, inst, data) {
  const balance = data.balance;
  const balTxt = balance ? fmtMoney(balance.available != null ? balance.available : balance.amount) : "—";
  if (mode === "tiny") {
    return (
      '<div class="ocw-in"><div class="ocw-head"><span class="ocw-dot"></span><span class="ocw-spacer"></span></div>' +
      '<div class="ocw-tiny-body"><div class="ocw-tiny-pct" style="font-size:1.35em;letter-spacing:-.02em">' + esc(balTxt) + '</div><div class="ocw-tiny-label">Zen 余额</div></div></div>'
    );
  }
  if (mode === "strip") {
    return (
      '<div class="ocw-in">' + headHtml(inst) +
      '<div class="ocw-strip-items"><span class="ocw-pill zen"><em>Zen 余额</em><b>' + esc(balTxt) + "</b></span>" +
      '<span class="ocw-strip-more" style="font-size:.82em;color:var(--sub)">未订阅 Go</span></div></div>'
    );
  }
  if (mode === "narrow") {
    return (
      '<div class="ocw-in">' + headHtml(inst) +
      '<div class="ocw-state"><div class="ocw-state-title">无 Go 订阅</div><div class="ocw-state-msg">Zen 余额 ' + esc(balTxt) + "</div></div></div>"
    );
  }
  const wide = mode === "wide";
  return (
    '<div class="ocw-in">' + headHtml(inst, { open: wide, updated: wide }) +
    '<div class="ocw-state"><div class="ocw-state-title">当前工作区没有 OpenCode Go 订阅</div>' +
    '<div class="ocw-state-msg">Zen 余额 ' + esc(balTxt) + "（可用 " + esc(balance ? fmtMoney(balance.available) : "—") + "）</div>" +
    '<div class="ocw-state-hint">订阅 OpenCode Go 后，这里会显示 5 小时 / 每周 / 每月配额。</div></div></div>'
  );
}

function mainHtml(mode, inst, data) {
  const go = data.go;
  const balance = data.balance;
  const meters = go.meters || {};
  const five = meters.fiveHour ? meterParts(meters.fiveHour) : null;
  const wk = meters.week ? meterParts(meters.week) : null;
  const mo = meters.month ? meterParts(meters.month) : null;
  const balAvail = balance ? fmtMoney(balance.available != null ? balance.available : balance.amount) : "—";
  const balRaw = balance ? fmtMoney(balance.amount) : "—";
  const goPlan = "月度订阅" + (go.termEndsAt ? " · " + fmtDate(go.termEndsAt) + (go.cancelAtPeriodEnd ? " 到期" : " 续期") : "");
  const fivePct = five ? five.pct : "—";
  const fiveTone = five ? five.tone : "good";

  if (mode === "tiny") {
    if (!five) {
      return (
        '<div class="ocw-in"><div class="ocw-head"><span class="ocw-dot"></span><span class="ocw-spacer"></span></div>' +
        '<div class="ocw-tiny-body"><div class="ocw-tiny-pct" style="font-size:1.35em;letter-spacing:-.02em">' + esc(balAvail) + '</div><div class="ocw-tiny-label">Zen 余额</div></div></div>'
      );
    }
    return (
      '<div class="ocw-in"><div class="ocw-head"><span class="ocw-dot"></span><span class="ocw-spacer"></span></div>' +
      '<div class="ocw-tiny-body" data-tone="' + fiveTone + '"><div class="ocw-tiny-pct">' + esc(fivePct) + "<small>%</small></div>" +
      '<div class="ocw-tiny-label">5时剩余</div></div></div>'
    );
  }

  if (mode === "strip") {
    const pill = (label, p) =>
      p ? '<span class="ocw-pill" data-tone="' + p.tone + '"><em>' + label + '</em><b>' + esc(p.pct) + "%</b></span>" : "";
    return (
      '<div class="ocw-in">' +
      headHtml(inst) +
      '<div class="ocw-strip-items">' +
      (five ? '<span class="ocw-pill" data-tone="' + five.tone + '"><em>5时</em><b>' + esc(five.pct) + "%</b></span>" : "") +
      pill("周", wk) +
      pill("月", mo) +
      (inst.width >= 230 ? '<span class="ocw-pill zen"><em>余额</em><b>' + esc(balAvail) + "</b></span>" : "") +
      "</div></div>"
    );
  }

  if (mode === "narrow") {
    const row = (label, p) =>
      p
        ? '<div class="ocw-nrow" data-tone="' + p.tone + '"><span>' + label + "</span><b>" + esc(p.pct) + "%</b></div>" +
          '<div class="ocw-bar xs" data-tone="' + p.tone + '"><i style="width:' + p.rem + '%"></i></div>'
        : "";
    return (
      '<div class="ocw-in">' +
      headHtml(inst) +
      (five
        ? '<div class="ocw-narrow-hero" data-tone="' + five.tone + '"><span class="ocw-narrow-hero-label">5时剩余</span>' +
          '<span class="ocw-narrow-hero-pct">' + esc(five.pct) + "<small>%</small></span>" +
          '<div class="ocw-bar sm"><i style="width:' + five.rem + '%"></i></div></div>'
        : "") +
      '<div class="ocw-narrow-list">' + row("周", wk) + row("月", mo) + "</div>" +
      '<div class="ocw-narrow-bal"><span>Zen 余额</span><b>' + esc(balAvail) + "</b></div>" +
      "</div>"
    );
  }

  if (mode === "wide") {
    const wrow = (label, p) => {
      if (!p) return "";
      return (
        '<div class="ocw-wrow" data-tone="' + p.tone + '">' +
        '<span class="ocw-wrow-name">' + label + "</span>" +
        '<div class="ocw-bar"><i style="width:' + p.rem + '%"></i></div>' +
        '<span class="ocw-wrow-pct">' + esc(p.pct) + "<small>%</small></span>" +
        '<span class="ocw-wrow-amt"><b>' + esc(p.remainingMoney) + "</b> / " + esc(p.limit) + "</span>" +
        '<span class="ocw-wrow-reset" data-cd="' + esc(p.resetIso) + '">' + esc(p.reset) + "</span>" +
        "</div>"
      );
    };
    const footNote = (go.cancelAtPeriodEnd ? "到期后不再续期" : goPlan) + (balance && balance.available > 0 ? " · 可用 " + balAvail : "");
    return (
      '<div class="ocw-in">' +
      headHtml(inst, { open: true, updated: true }) +
      '<div class="ocw-wrows">' + wrow("5 小时滚动", five) + wrow("本周", wk) + wrow("本月", mo) + "</div>" +
      '<div class="ocw-wfoot"><span class="ocw-wbal"><span>Zen 余额</span><b>' + esc(balAvail) + "</b>" +
      (balance && balance.available !== balance.amount ? "<i>账面 " + esc(balRaw) + "</i>" : "") +
      '</span><span class="ocw-wfoot-note">' + esc(footNote) + "</span></div>" +
      "</div>"
    );
  }

  // compact (2x2 默认尺寸)
  const crow = (label, p) =>
    p
      ? '<div class="ocw-row" data-tone="' + p.tone + '"><span class="ocw-row-name">' + label + "</span>" +
        '<div class="ocw-bar sm"><i style="width:' + p.rem + '%"></i></div>' +
        '<span class="ocw-row-pct">' + esc(p.pct) + "%</span></div>"
      : "";
  return (
    '<div class="ocw-in">' +
    headHtml(inst) +
    (five
      ? '<div class="ocw-hero" data-tone="' + five.tone + '">' +
        '<div class="ocw-hero-top"><span class="ocw-hero-label">5 小时滚动 · 剩余</span>' +
        '<span class="ocw-hero-pct">' + esc(five.pct) + "<small>%</small></span></div>" +
        '<div class="ocw-bar"><i style="width:' + five.rem + '%"></i></div>' +
        '<div class="ocw-hero-sub"><span class="ocw-amt">剩余 <b>' + esc(five.remainingMoney) + "</b> / " + esc(five.limit) + "</span></div>" +
        "</div>"
      : "") +
    '<div class="ocw-rows">' + crow("本周", wk) + crow("本月", mo) + "</div>" +
    '<div class="ocw-bal"><span>Zen 余额</span><b>' + esc(balAvail) + "</b></div>" +
    "</div>"
  );
}

// ---------------------------------------------------------------------------
// 小组件实例
// ---------------------------------------------------------------------------

function modeForSize(w, h, size) {
  if (!w || !h) {
    // 尺寸命名按网格行列跨度：2x1 = 窄高，1x2 = 宽矮，2x4 = 宽卡片（仅用于尚未测量到真实像素时的兜底）
    switch (size) {
      case "1x1":
        return "tiny";
      case "2x1":
        return "narrow";
      case "1x2":
        return "strip";
      case "2x4":
        return "wide";
      default:
        return "compact";
    }
  }
  // 用真实像素尺寸判断布局，兼容用户自定义图标大小
  if (w < 110 && h < 112) return "tiny";
  if (w < 110) return h >= 112 ? "narrow" : "tiny";
  if (h < 106) return "strip";
  if (w >= 250) return "wide";
  return "compact";
}

export function createUsageWidget(host, opts = {}) {
  const cfg = opts && typeof opts === "object" ? opts : {};
  let refreshSec = Number(cfg.refreshSec);
  if (!Number.isFinite(refreshSec) || refreshSec < 10) refreshSec = DEFAULT_REFRESH_SEC;
  refreshSec = Math.min(600, refreshSec);
  const onOpen = typeof cfg.onOpen === "function" ? cfg.onOpen : null;
  const onRefresh = typeof cfg.onRefresh === "function" ? cfg.onRefresh : null;
  // 数据获取函数 (force:boolean) => Promise<summary>；由宿主提供（例如向扩展后台发消息）
  const fetcher = typeof cfg.fetcher === "function" ? cfg.fetcher : null;

  const shadow = host.attachShadow ? host.attachShadow({ mode: "open" }) : null;
  if (!shadow) return { setSize() {}, destroy() {}, refresh() {} };

  const style = document.createElement("style");
  style.textContent = CSS;
  const root = document.createElement("div");
  root.className = "ocw";
  root.setAttribute("data-size", String(opts.size || "2x2"));
  root.setAttribute("data-mode", modeForSize(0, 0, opts.size || "2x2"));
  root.setAttribute("data-state", "loading");
  root.setAttribute("data-stale", "0");
  root.innerHTML = '<div class="ocw-in"></div>';
  shadow.appendChild(style);
  shadow.appendChild(root);

  const inst = {
    mode: root.getAttribute("data-mode"),
    width: 0,
    height: 0,
    data: null, // 上一次成功获取的 summary（ok === true）
    error: null, // 最近一次失败原因（若之后成功则为 null）
    loading: false,
    destroyed: false,
    refreshTimer: 0,
    tickTimer: 0,
    inflight: null,
    lastAttemptAt: 0,
  };

  // --- 卡片内部点击不向外层宿主冒泡（弹窗/面板中可选行为） ---
  const stopClick = (e) => {
    e.stopPropagation();
  };
  const stopMiddle = (e) => {
    if (e.button === 1) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  host.addEventListener("click", stopClick);
  host.addEventListener("mouseup", stopMiddle);
  host.addEventListener("auxclick", stopMiddle);

  // --- 事件委托 ---
  const onClick = (e) => {
    const path = typeof e.composedPath === "function" ? e.composedPath() : [];
    let el = null;
    for (const n of path) {
      if (n && n.nodeType === 1 && n.hasAttribute && n.hasAttribute("data-act")) {
        el = n;
        break;
      }
      if (n === root) break;
    }
    if (el) {
      const act = el.getAttribute("data-act");
      if (act === "refresh") {
        e.preventDefault();
        e.stopPropagation();
        load(true);
        return;
      }
      if (act === "open") {
        e.preventDefault();
        e.stopPropagation();
        try {
          if (onOpen) onOpen();
        } catch {
          /* ignore */
        }
        return;
      }
    }
    // 出错且没有任何数据时，点击卡片任意位置都重试
    if (inst.error && !inst.data) {
      e.preventDefault();
      load(true);
    }
  };
  root.addEventListener("click", onClick);

  function applyMode() {
    const w = host.clientWidth || 0;
    const h = host.clientHeight || 0;
    const prevWidth = inst.width;
    const prevMode = inst.mode;
    inst.width = w;
    inst.height = h;
    const mode = modeForSize(w, h, opts.size || "2x2");
    inst.mode = mode;
    // strip 布局在宽度跨过 230px 时会多显示一个“余额”胶囊，也需要重绘
    const stripChanged = mode === "strip" && prevMode === "strip" && (w >= 230) !== (prevWidth >= 230);
    if (mode !== prevMode || stripChanged) {
      root.setAttribute("data-mode", mode);
      return true;
    }
    return false;
  }

  function buildHtml() {
    const mode = inst.mode;
    const data = inst.data;
    if (!data) {
      if (inst.error) return stateHtml(mode, inst, errorInfo(inst));
      return loadingHtml(mode, inst);
    }
    if (!data.go || !data.go.active) return nogoHtml(mode, inst, data);
    return mainHtml(mode, inst, data);
  }

  function paint() {
    if (inst.destroyed) return;
    const mode = inst.mode;
    root.setAttribute("data-mode", mode);
    root.setAttribute("data-state", inst.error ? (inst.data ? "stale" : "error") : inst.data ? "ok" : "loading");
    root.setAttribute("data-stale", inst.error && inst.data ? "1" : "0");
    root.innerHTML = buildHtml();
    // 倒计时文本单独刷新，避免整卡闪烁
    tickCountdowns();
  }

  function tickCountdowns() {
    const data = inst.data;
    if (!data || !data.go || !data.go.active || !data.go.meters) return;
    const els = root.querySelectorAll("[data-cd]");
    for (const el of els) {
      const iso = el.getAttribute("data-cd");
      el.textContent = fmtCountdown(iso, el.hasAttribute("data-cd-short"));
    }
  }

  async function load(force) {
    if (inst.destroyed) return;
    const now = Date.now();
    if (!force && inst.inflight) return inst.inflight;
    if (!force && now - inst.lastAttemptAt < 1500) return; // 去抖
    if (force && inst.inflight && now - inst.lastAttemptAt < 800) return inst.inflight;
    inst.lastAttemptAt = now;
    inst.loading = true;
    // 已有数据时只把刷新按钮转起来，不重绘主体
    if (inst.data) {
      const btn = root.querySelector(".ocw-refresh");
      if (btn) btn.classList.add("spin");
    } else {
      paint();
    }

    const run = (async () => {
      try {
        if (!fetcher) {
          const err = new Error("未配置数据源（fetcher）");
          err.code = "NO_FETCHER";
          throw err;
        }
        const json = await fetcher(force);
        if (inst.destroyed) return;
        if (json && json.ok) {
          inst.data = json;
          inst.error = null;
        } else {
          inst.error = (json && json.error) || { code: "UNKNOWN", message: "读取用量失败" };
        }
      } catch (err) {
        if (inst.destroyed) return;
        if (err && err.code) {
          // 宿主自定义错误（例如后台返回的 SIGNED_OUT / NETWORK_ERROR / NO_BACKGROUND）
          inst.error = { code: err.code, message: err.message || "读取用量失败" };
        } else {
          inst.error = { code: "FETCH_FAILED", message: (err && err.message) || "读取用量失败" };
        }
      } finally {
        if (!inst.destroyed) {
          inst.loading = false;
          inst.inflight = null;
          // 通知宿主（例如工具栏弹窗）：数据刚刚刷新过，可同步更新徽标
          if (onRefresh) {
            try {
              onRefresh(inst.data, inst.error);
            } catch {
              /* ignore */
            }
          }
          paint();
        }
      }
    })();
    inst.inflight = run;
    return run;
  }

  function onVisibility() {
    if (!document.hidden && !inst.destroyed) load(false);
  }
  document.addEventListener("visibilitychange", onVisibility);

  // 监听真实尺寸变化（用户调整图标大小、切换布局时）
  let ro = null;
  if (typeof ResizeObserver === "function") {
    ro = new ResizeObserver(() => {
      if (inst.destroyed) return;
      const changed = applyMode();
      if (changed) paint();
    });
    ro.observe(host);
  }

  // 初次同步尺寸 + 加载
  applyMode();
  paint();
  load(false);

  inst.refreshTimer = setInterval(() => {
    if (!document.hidden) load(false);
  }, refreshSec * 1000);
  inst.tickTimer = setInterval(() => {
    if (!document.hidden) tickCountdowns();
  }, 15000);

  return {
    setSize(size) {
      root.setAttribute("data-size", String(size || "2x2"));
      if (applyMode()) paint();
    },
    refresh() {
      return load(true);
    },
    destroy() {
      inst.destroyed = true;
      clearInterval(inst.refreshTimer);
      clearInterval(inst.tickTimer);
      document.removeEventListener("visibilitychange", onVisibility);
      if (ro) ro.disconnect();
      host.removeEventListener("click", stopClick);
      host.removeEventListener("mouseup", stopMiddle);
      host.removeEventListener("auxclick", stopMiddle);
      root.removeEventListener("click", onClick);
      try {
        if (inst.inflight) inst.inflight = null;
      } catch {
        /* ignore */
      }
    },
  };
}
