# Security & Privacy Policy

## 安全边界设计

- **隔离存储**：配置与缓存仅保存在用户私有目录 `~/.gemini/antigravity/plugin_data/agy-powertools-mods-gflow/`，绝不提交到仓库，也不修改 Antigravity 本体 (`app.asar`) 或 Powertools 目录。
- **凭据最小化**：本扩展不读取 Chrome `Cookies` 数据库或系统钥匙串；`readSafeMediaPreview` 强制校验输出目录边界（拒绝符号链接逃逸，限制文件大小与扩展名白名单）。
- **子进程隔离**：所有 `gflow` 调用使用 `shell: false` 并通过 `buildScrubbedEnv()` 剥离 `ANTIGRAVITY_*`、`AGY_*`、`ELECTRON_*`、`NODE_OPTIONS` 与 `NODE_TLS_REJECT_UNAUTHORIZED`。
- **代理凭据校验**：遵循 `gflow-cli` 规范，拒绝包含 `user:pass@` 凭据的代理 URL，且绝不在 UI/日志中明文打印凭据。

## 报告安全问题

如发现安全漏洞，请勿在公开 Issue 中直接披露敏感信息，请通过 GitHub Security Advisories 或联系维护者 [@Crushlyh](https://github.com/Crushlyh) 私下报告。
