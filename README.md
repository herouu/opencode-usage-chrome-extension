# OpenCode 用量 · Chrome 工具栏扩展

在 Chrome 工具栏图标上**常驻显示 OpenCode Go 剩余额度百分比**，鼠标悬停查看三窗口摘要，点击弹出完整用量面板：
**5 小时滚动 / 本周 / 本月** 的剩余百分比、剩余金额与上限、重置倒计时，以及 **Zen 余额**。

- **零本地服务器**：纯 Manifest V3 扩展，不需要 Node 服务、不需要本地端口、没有自启动脚本
- **直接连接 opencode.ai**：扩展内完成 OpenCode 账号授权（OAuth Device Flow），令牌只保存在本机浏览器，后台直接调用 Console API
- **不改 iTab、不动新标签页**：新标签页保持原生 iTab（搜索框自动聚焦、图标、壁纸、账号、云同步全部照旧）
- **徽标可选窗口**：5 小时滚动（默认）/ 本周 / 本月 / 最低剩余窗口
- **颜色预警**：剩余 ≥30% 绿、15–29% 橙、<15% 红；未登录无徽标；请求失败显示红色 `!`
- **自动刷新**：后台 `chrome.alarms` 每分钟更新徽标与悬停提示，弹窗打开或点 ↻ 时立即同步
- **亮 / 暗主题**自适应（跟随系统 `prefers-color-scheme`）
- **独立面板页**：`panel.html` 居中大卡片，弹窗里点「完整面板 ↗」打开

## 截图

| 弹窗 · 亮色 | 弹窗 · 暗色 |
| --- | --- |
| ![弹窗 亮色](docs/screenshots/ext-popup-light.png) | ![弹窗 暗色](docs/screenshots/ext-popup-dark.png) |

| 登录卡片（未登录时） | 完整面板页 `panel.html` |
| --- | --- |
| ![登录卡片](docs/screenshots/ext-login.png) | ![完整面板](docs/screenshots/ext-panel-light.png) |

> 截图为隔离测试环境中的真实渲染结果（测试时 5 小时剩余约 15%，故徽标为橙色）。

---

## 安装

运行时**不需要 Node.js、不需要构建**，克隆后直接加载 `extension` 目录即可。

```powershell
git clone https://github.com/herouu/opencode-usage-chrome-extension.git
```

1. Chrome 地址栏打开 `chrome://extensions/`
2. 打开右上角 **开发者模式**
3. 点 **加载已解压的扩展程序**，选择仓库里的 `extension` 目录
4. 出现 **「OpenCode 用量」**。建议点击工具栏的拼图图标（扩展程序），把 **OpenCode 用量** 旁的图钉点亮，固定到工具栏
5. 点击工具栏的 **OpenCode 用量** 图标 → 点 **登录 OpenCode 账号** → 自动在新标签页打开 `opencode.ai/console/device` 并显示一个 `XXXX-XXXX` 设备码 → 在页面上确认授权
6. 授权完成后徽标出现剩余百分比（如 `15%`），点击图标即可看到用量面板

> - 如果更新了 `extension/` 目录里的文件：Chrome 不会自动重载未打包扩展，请到 `chrome://extensions/` 点本扩展卡片上的刷新图标 ↻。
>   新版弹窗检测到旧后台时会显示 **「重新加载扩展」** 按钮，点一下即可自愈。
> - 如果授权页没自动打开：点弹窗里的「重新打开授权页」，或手动访问 <https://opencode.ai/console/device>。
> - 弹窗被关闭也没关系：重新点图标会继续显示等待授权并自动轮询（后台还有每 30 秒一次的兜底轮询）。
> - Chrome 启动时若提示“请停用以开发者模式运行的扩展程序”：点关闭/× 即可，**不要点停用**（这是加载未上架扩展的正常提示）。

---

## 使用说明

| 位置 | 内容 / 操作 |
| --- | --- |
| 工具栏徽标 | 所选窗口的剩余百分比（如 `15%`），白色文字；≥30% 绿 `#0e9f6e`、15–29% 橙 `#d97706`、<15% 红 `#dc2626`；未登录无徽标；未订阅 Go 显示 Zen 可用余额；出错显示红色 `!` |
| 悬停提示（title） | `OpenCode <窗口>剩余 xx% · 5时 余 xx% / 周 余 xx% / 月 余 xx% · Zen 余额 $x.xx —— 点击查看详情`；未登录时提示点击登录 |
| 点击图标弹窗 | 2x4 宽卡片：三窗口（名称、进度条、剩余百分比、剩余/上限金额、重置倒计时）+ Zen 余额 + 订阅续期日；右上角 ↻ 刷新、↗ 打开完整面板 |
| 底部「工具栏徽标」 | 下拉切换徽标显示的窗口：5 小时滚动 / 本周 / 本月 / 最低剩余窗口（立即生效并持久化） |
| 底部「完整面板 ↗」 | 在新标签页打开 `panel.html`（居中大卡片，每 30 秒自动刷新） |
| 底部「退出登录」 | 清除扩展保存的 `ocAuth` 与缓存、清空徽标、回到登录卡片 |
| 登录过期 | 后台自动用 refresh token 刷新；若被撤销/失效（`invalid_grant`），自动清空凭据并回到登录卡片 |
| 自动刷新 | 后台 `chrome.alarms` 每 1 分钟刷新徽标与悬停提示；弹窗加载、点 ↻ 时也会立即同步 |

---

## 工作原理

```text
Chrome 扩展（MV3，固定 ID: lfnaoeffoejldkaclaocbmcfcfjhdbep）
├─ background service worker（background.js，type: module）
│   ├─ 登录（opencode-api.js）：POST https://opencode.ai/console/auth/device/code
│   │        轮询 /auth/device/token → 得到本扩展专属的 access + refresh token
│   │        令牌保存在 chrome.storage.local（ocAuth）
│   ├─ 刷新：access token 快过期或接口返回 401 时，用 refresh token（一次性轮换）刷新并写回
│   ├─ 用量：GET https://opencode.ai/console/api/go/status        （Bearer + x-org-id）→ Go 三窗口
│   │        GET https://opencode.ai/console/api/billing/status   → Zen 余额
│   │        manifest host_permissions: https://opencode.ai/* 允许后台直接跨域请求
│   └─ 徽标：chrome.alarms 每 1 分钟 + 弹窗请求时刷新 → chrome.action 徽标 / 颜色 / 悬停提示
├─ popup.html + app.js（点击工具栏图标）
│   ├─ 未登录：登录卡片（打开授权页 + 显示设备码 + 自动轮询）
│   └─ 已登录：2x4 用量卡片 + 徽标窗口选择 + 完整面板链接 + 退出登录
└─ panel.html（完整面板页，与弹窗共用 app.js / widget-core.js）
```

**关于登录凭据**：使用的 Device Flow client id `opencode-cli` 是官方 CLI 与多个第三方客户端共用的公开设备流客户端。
扩展换取的是**独立的一份** access/refresh token（只存在本机 `chrome.storage.local`），刷新也只轮换自己这份，
不读取 OpenCode 桌面端/CLI 的凭据文件，也不调用 `opencode` 命令，退出登录只清除扩展自己的令牌。

**历史**：项目最初尝试过（1）直接修改商店版 iTab 扩展文件注入卡片——被 Chrome 完整性校验判为损坏并禁用 iTab；
（2）自建 iframe 套壳新标签页内嵌 iTab——iframe 限制导致搜索框不能自动聚焦、地址栏改变、体验不好。
两种方案均已废弃，现在只保留工具栏扩展，对 iTab 与浏览器其它部分零侵入。

---

## 目录结构

```text
opencode-usage-chrome-extension/
├─ extension/                    Chrome 扩展（chrome://extensions → 加载已解压的扩展程序时选择此目录）
│  ├─ manifest.json              MV3；固定 key → 扩展 ID lfnaoeffoejldkaclaocbmcfcfjhdbep；
│  │                             permissions: alarms, storage；host_permissions: https://opencode.ai/*；
│  │                             background.service_worker = background.js (type: module)；action.default_popup = popup.html
│  ├─ opencode-api.js            OpenCode Console 直连：Device Flow 登录/轮询/刷新 + 用量/余额请求与整理
│  ├─ background.js              后台：缓存、徽标/悬停提示、定时器、登录轮询、message 路由
│  ├─ popup.html                 点击工具栏图标的弹窗（登录视图 + 用量卡片 + 底部栏）
│  ├─ panel.html                 完整面板页（与弹窗相同结构，居中大卡片）
│  ├─ app.js                     弹窗与面板共用逻辑（登录/等待授权/已登录切换、卡片挂载、徽标窗口选择、退出）
│  ├─ ui.css                     弹窗/面板样式（亮/暗主题变量）
│  ├─ widget-core.js             用量卡片核心渲染（Shadow DOM 隔离、无依赖；支持自定义 fetcher / onRefresh）
│  └─ icons/                     16 / 32 / 48 / 128 图标
├─ docs/screenshots/             README 截图
├─ test/
│  ├─ cdp.mjs                    极简 CDP 客户端（开发依赖 ws）
│  └─ extension-peek.mjs         无本地服务器端到端验证脚本
├─ package.json                  仅用于开发测试（devDependency: ws）
├─ LICENSE                       MIT
└─ README.md
```

---

## 数据与隐私

### 接口（OpenCode Console，未公开文档，可能变化）

| 用途 | 请求 |
| --- | --- |
| 获取设备码 | `POST https://opencode.ai/console/auth/device/code` `{client_id:"opencode-cli", supports_org_scope:true}` |
| 轮询授权 | `POST https://opencode.ai/console/auth/device/token` `{grant_type:"urn:ietf:params:oauth:grant-type:device_code", device_code, client_id}` |
| 刷新令牌 | `POST https://opencode.ai/console/auth/device/token` `{grant_type:"refresh_token", refresh_token, client_id}` |
| 工作区列表 | `GET https://opencode.ai/console/api/orgs`（Bearer） |
| Go 配额 | `GET https://opencode.ai/console/api/go/status`（Bearer + `x-org-id`） |
| Zen 余额 | `GET https://opencode.ai/console/api/billing/status`（Bearer + `x-org-id`） |

### 数据与缓存

- 金额单位：Console API 为 micro-cents，`1 USD = 100,000,000`，扩展换算为 USD 显示（2–4 位小数）。
- 百分比由 `usedMicroCents / limitMicroCents` 计算，剩余 = `100 - used%`，与官网控制台可能差 1 个百分点（四舍五入）。
- 缓存（后台内存）：完整成功 20 秒；部分成功（一个接口临时失败）4 秒；失败 4 秒；强制刷新最短间隔 3 秒；并发请求合并。
- `chrome.storage.local` 键：`ocAuth`（本扩展的 OpenCode 令牌与工作区）、`badgeKey`（徽标显示窗口）、`lastSummary` / `lastSummaryAt`（最近一次结果）。
- 除 `https://opencode.ai` 外不发起任何网络请求；没有遥测、没有第三方服务。
- 如需在服务端撤销该设备会话，可在 OpenCode 账号安全设置中操作；扩展内点「退出登录」只会清除本机保存的令牌。

---

## 常见问题

- **弹窗提示「扩展后台暂时无响应……The message port closed before a response was received.」**
  Chrome 仍在运行磁盘文件更新之前加载的旧后台脚本。打开 `chrome://extensions/` 点本扩展卡片上的刷新图标 **↻**，
  或直接点弹窗里的 **「重新加载扩展」** 按钮。
- **徽标一直空白**：还没登录或登录已失效。点开弹窗按提示登录 OpenCode 账号；登录成功后徽标会在几秒内出现。
- **徽标显示红色 `!`**：后台请求 opencode.ai 失败（网络问题或接口临时异常）。悬停图标看具体原因；打开弹窗点卡片右上角 ↻ 重试。
- **提示登录已过期 / 需要重新登录**：refresh token 失效或被撤销。在弹窗点「登录 OpenCode 账号」重新授权即可。
- **新标签页不是 iTab**：本扩展不会改动或替换新标签页；如果新标签页异常，请在 `chrome://extensions/` 确认 iTab 已启用。

---

## 开发与验证

运行时不需要 Node.js；只有跑自动化测试需要 Node 20+ 和开发依赖 `ws`。

```powershell
npm install

# 启动隔离的无头 Chromium（示例用 Edge，与 Chrome 同内核；品牌版 Chrome 禁止命令行 --load-extension）
#   msedge.exe --headless=new --remote-debugging-port=9340 --enable-unsafe-extension-debugging `
#              --user-data-dir=<临时目录> --no-first-run --no-default-browser-check edge://newtab/
node test/extension-peek.mjs 9340 .\test\shots
```

`test/extension-peek.mjs` 的检查项（**不启动任何本地服务器**）：

1. 通过 CDP `Extensions.loadUnpacked` 加载 `extension/`，扩展 ID 固定为 `lfnaoeffoejldkaclaocbmcfcfjhdbep`
2. 未登录时弹窗显示登录卡片（按钮、说明、无报错）
3. 点击登录：调用真实 Device Flow 接口 → 打开 `opencode.ai/console/device` 授权标签页 → 弹窗显示 `XXXX-XXXX` 设备码与“等待授权…”；
   `ocUsageLoginPoll` 定时器与 `storage.session.ocLoginPending` 就绪
4. 已登录路径（测试脚本会临时把本机已有的 OpenCode 凭据写入**隔离测试浏览器**的 `storage.local`，不打印、不落盘）：
   - 后台 service worker 直接请求 opencode.ai 两个 Console 接口成功
   - 弹窗显示用量卡片 `ok`（三窗口进度条、金额、倒计时、Zen 余额）
   - 徽标文本 = 5 小时剩余百分比（四舍五入取整），悬停提示含三窗口摘要与余额，背景色按阈值变化
   - `chrome.alarms`：`ocUsageRefresh` 每 1 分钟；`storage.local` 含 `lastSummary` 与 `ocAuth`
   - 切换「工具栏徽标」为“本周”→ 徽标变为本周剩余百分比并持久化
   - 暗色主题正常；`panel.html` 正常；点「退出登录」→ 清除 `ocAuth`、清空徽标、回到登录卡片
5. 当前版本实测：**18 项全部通过**

> 自动化测试使用无头 Edge 作为隔离的 Chromium 容器（隐藏进程，不影响系统浏览器），交付物是标准 Manifest V3 扩展，运行在 Chrome 中。

---

## 已知限制

- OpenCode Console 的这些接口与 Device Flow 客户端 ID 未写入公开文档，OpenCode 官方后续可能调整（届时需要更新 `extension/opencode-api.js`）。
- 需要联网访问 `opencode.ai`；登录时需要在浏览器里完成一次授权确认（之后自动刷新，通常数周无需再登录，除非在账号里撤销会话）。
- 徽标每 1 分钟更新一次；打开弹窗或点卡片里的 ↻ 可立即刷新。
- 以“加载已解压的扩展程序”方式安装（未上架 Chrome 应用商店），需要保留开发者模式。

## License

[MIT](LICENSE)
