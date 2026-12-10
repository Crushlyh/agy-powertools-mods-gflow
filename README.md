# Google Flow Companion Mod (`agy-powertools-mods-gflow`)

[![CI](https://github.com/Crushlyh/agy-powertools-mods-gflow/actions/workflows/ci.yml/badge.svg)](https://github.com/Crushlyh/agy-powertools-mods-gflow/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Crushlyh/agy-powertools-mods-gflow?display_name=tag)](https://github.com/Crushlyh/agy-powertools-mods-gflow/releases)
[![Node](https://img.shields.io/badge/node-%3E%3D22.13-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[中文说明](#中文说明) | [English](#english)

---

## 中文说明

将开源的 [`ffroliva/gflow-cli`](https://github.com/ffroliva/gflow-cli)（Google Flow / Veo 3.1 / Omni / Nano Banana 自动化工具）以**社区伴生扩展**形式无缝接入 Antigravity 2.0 与 Agy Powertools。

### 核心特性 (`v0.4.0`)

- **macOS 控制中心 · 灵动磨砂 Bento 界面**：
  - **主侧边栏面板**（窄侧栏 `320px–440px` 优先设计，自适应宽屏）：单行精简顶栏 + 4 列无折行分段导航（概览 / 模型 / 素材 / 设置）、Veo 积分进度卡片、2×2 控制中心圆形图标胶囊磁贴，以及本地素材图库灯箱预览与路径/UUID 一键复制。
  - **右上角标题栏快捷预览浮窗**（`368px`）：在 Antigravity 标题栏 Powertools 旁显示带实时状态指示点的 Google Flow 入口；点击展开一屏控台，支持一按切换 `--no-spend`、代理切换、静默续期、防裁切内联模型选择与最近 3 条素材快览。
  - **右侧「概览」窄栏小组件**：在 `[data-testid="overview-panel"]` 注入带 `data-agy-ext-root` 隔离标记的 2 行迷你桌面小组件，窄栏零文字挤压，展开即可快速续期或唤起控制中心。
- **默认生图 / 视频模型选择（MCP 热生效）**：
  - 在面板或快捷预览中切换默认生图模型（`nano2`、`nano3`、`nano-pro`、`nano2-lite`、`image4`）与视频模型（`veo-lite`、`omni-1.2-flash` 等），`mcp-launcher.mjs` 在每次 `tools/call` 时即时热读取 `config.json` 注入默认 `model`，无需重启 MCP。
- **无黑框登录 + 后台无头静默续期**：
  - 拉起真实 Chrome 登录时不弹出 Windows PowerShell 黑框，自动解析 Playwright 多行错误并给出清晰中文提示；已登录时自动隐藏登录按钮；刷新积分、查状态与 `auth renew` 全程无头执行，不反复弹浏览器窗口。
- **默认 `--no-spend` 防误扣保护**：
  - MCP 启动包装器默认以 `gflow mcp run --no-spend` 启动（`gflow-cli` 在 `--no-spend` 下会隐藏 MCP 的 `gflow_generate_image` 与视频生成工具）；支持 `GFLOW_CLI_MAX_CREDITS` 单次积分上限与面板一键解锁（注：终端直接调用 `gflow image t2i` 仍可 0 Veo 积分生图）。
- **Powertools 免 TUN 代理单出口联动**：
  - 自动探测 Powertools 代理、环境变量代理或 `.env`（兼容用户自有系统代理），保持 Chrome 与 HTTP 直连共走单一代理出口；自动过滤宿主 `NODE_TLS_REJECT_UNAUTHORIZED`，并拦截带 `user:pass@` 凭据的代理 URL。

### 前置依赖

本扩展本身**零外部 npm 依赖**，直接运行于 Node.js `>= 22.13`（或 Antigravity 内置 Node），实际调用 Google Flow 需本机安装 `gflow-cli`：

```powershell
# 1. 安装 gflow-cli（需先安装 uv: https://docs.astral.sh/uv/）
uv tool install gflow-cli

# 2. 一次性安装 Playwright Chromium（约 150 MB）
uv tool run --from gflow-cli playwright install chromium

# 3. 一次性登录 Google Flow（会打开真实 Chrome 窗口）
gflow auth login --browser chrome
```

### 安装与卸载

```powershell
# 克隆仓库
git clone https://github.com/Crushlyh/agy-powertools-mods-gflow.git
cd agy-powertools-mods-gflow

# 并排安装到 ~/.gemini/config/plugins/agy-powertools-mods-gflow/
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install.ps1

# 或跨平台运行
npm run install:plugin

# 卸载（先还原自管快捷方式再清理插件与私有数据；保留数据可加 --keep-data / -KeepData）
npm run uninstall:plugin
```

安装后在 Antigravity 中重启或前往 **Plugins / Customizations** 启用扩展即可使用。

### 常见排查（FAQ）

- **为什么启用 `--no-spend` 时 MCP 里看不到 `gflow_generate_image`？**
  - 这是上游 `gflow-cli` 的 `--no-spend` 安全策略行为：它会从 MCP 注册表同时移除生图与生视频工具以防止任何创作消耗。若需要对话中直接调用 MCP 出图或视频，可在面板关闭 `--no-spend`（建议同时填写「单次积分上限」），然后重载 `agy-gflow` MCP；或者保留保护，让 Agent 通过本地 CLI `gflow image t2i` 零积分出图。
- **标题栏快捷预览或右侧概览小组件没有显示？**
  - 请确认 Antigravity 启动快捷方式携带 `--remote-debugging-port=0`（在主面板「概览 → Antigravity 原生界面集成」中打开右侧小组件或快捷预览开关会自动仅对本插件管理的快捷方式写入）。
- **如何在不接入真实 Flow 的情况下预览界面？**
  - 运行 `npm run demo`，打开 `http://127.0.0.1:4173`（主面板）与 `http://127.0.0.1:4173/overview`（标题栏控制中心 + 窄栏概览小组件）。

### 隐私、路径与安全声明

| 类别 | 范围与行为 |
| --- | --- |
| 本体与系统文件 | **不修改** `app.asar`、Antigravity 安装目录或 `~/.gemini/config/plugins/agy-powertools/`。 |
| 本地读写路径 | 只读 `~/.gemini/antigravity/plugin_data/agy-powertools/settings.json`（仅读取免 TUN 代理开关与地址）；仅读写本插件私有目录 `~/.gemini/antigravity/plugin_data/agy-powertools-mods-gflow/`。不读取 Chrome `Cookies` 数据库或系统钥匙串。 |
| 进程与网络边界 | 扩展自身**零远程代码下载与隐式外连**（仅连接本机 `127.0.0.1` DevTools 端口）。所有生成与积分请求均以 `shell: false` 委托给你本机安装的 `gflow` 进程。 |
| 风险披露 | `gflow-cli` 驱动的是用户自有 Chrome 会话下的 Google Flow 非公开接口，存在 Veo 积分消耗与 Google ToS / WAF 限流风控，使用前请自行评估。 |

### 开发与发布

```bash
npm run check         # 语法检查全部 Sidecar 与脚本
npm test              # 运行合规、配置、MCP 与 UI 自动化测试
npm run demo          # 启动内存模拟预览服务 (http://127.0.0.1:4173)
npm run pack:release  # 生成带 SHA256 的 GitHub Release Zip 包到 dist/
```

---

## English

A zero-dependency community companion mod bridging [`ffroliva/gflow-cli`](https://github.com/ffroliva/gflow-cli) into Antigravity 2.0 alongside Agy Powertools.

### Highlights (`v0.4.0`)

- **macOS Control Center · Liquid Glass Bento UI**:
  - **Aux-pane-first Sidecar Panel** (`320px–920px`): Slim single-row top bar, non-wrapping 4-column segmented dock, Veo quota card, `2×2` circular-badge Control Center tiles, styled disclosures, custom macOS toggle switches, and lightbox media preview.
  - **Titlebar Quick Preview Popover (`368px`)**: Mounted beside Powertools via CDP with `-webkit-app-region: no-drag`, viewport-clamped `position: fixed` anchoring, inline accordion model pickers (no OS `<select>` clipping), 1-tap silent renewal, and a recent-media strip.
  - **Narrow-safe Right Overview Mini-Widget**: Two-row desktop widget inside `[data-testid="overview-panel"]` marked with `data-agy-ext-root`.
- **Hot-Reload Model Selection**: Switch default image (`nano2`, `nano3`, `nano-pro`, `nano2-lite`, `image4`) and video (`veo-lite`, `omni-1.2-flash`, etc.) models in the UI; `mcp-launcher.mjs` injects them dynamically into `tools/call` without restarting MCP.
- **Headless Status/Credits & Silent Renewal**: Zero Chrome popups on refresh/credits/`auth renew`, scrubbed `NODE_TLS_REJECT_UNAUTHORIZED`, automatic retry on transient Labs session errors, and readable Playwright failure diagnostics.
- **`--no-spend` & Single-Exit Proxy Coexistence**: Runs `gflow mcp run --no-spend` by default (unlockable in the UI with optional `maxCredits`), aligns `GFLOW_CLI_BROWSER_PROXY` and `HTTPS_PROXY`, and rejects `user:pass@` credentialed proxy URLs.

### Quick Start

```bash
git clone https://github.com/Crushlyh/agy-powertools-mods-gflow.git
cd agy-powertools-mods-gflow
npm run check && npm test
npm run install:plugin
```

Then restart Antigravity (or toggle the plugin in **Plugins / Customizations**) and install `gflow-cli` if not already present:

```bash
uv tool install gflow-cli
uv tool run --from gflow-cli playwright install chromium
gflow auth login --browser chrome
```
