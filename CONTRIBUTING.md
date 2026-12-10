# Contributing to `agy-powertools-mods-gflow`

感谢关注与贡献！本项目严格遵循 **Antigravity Companion Mod 边界规范**，提交 PR 前请确认以下检查项：

## 本地开发流程

1. 需要 Node.js `>= 22.13.0`（项目自身零第三方 npm 依赖）。
2. 修改代码后运行校验：
   ```bash
   npm run check
   npm test
   ```
3. 如需调试 UI（无需连接真实 Google Flow 账号），启动本地模拟预览服务：
   ```bash
   npm run demo
   ```
   然后访问 `http://127.0.0.1:4173` 与 `http://127.0.0.1:4173/overview`。
4. 将本地仓库同步安装到 Antigravity 插件目录验证实机效果：
   ```bash
   npm run install:plugin
   ```

## 硬性安全与合规要求

`tests/companion-compliance.test.mjs` 会强制拦截以下违规项：
- **禁止**使用 `.innerHTML`、`.outerHTML`、`insertAdjacentHTML`、`document.write`、`eval`、`new Function`。
- **禁止**在 `child_process` 中使用 `shell: true`。
- **禁止**触碰 `app.asar`、Antigravity 核心安装目录或 `~/.gemini/config/plugins/agy-powertools/`。
- **禁止**在除 `sidecars/gflow/main.mjs` 之外的文件导入 `sidecar_sdk`。
- 注入到 Antigravity 主界面的 DOM 节点必须带有 `data-agy-ext-root` 隔离属性。
