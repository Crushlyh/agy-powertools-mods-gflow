# Changelog

All notable changes to `agy-powertools-mods-gflow` are documented in this file.

## [0.4.3] - 2026-12-16

### Fixed
- **Overview Widget Layout Fix (`native-overview.mjs` `0.7.1`)**: Removed `[data-testid="overview-panel-host"]` fallback and `parentElement` wrapping so the mini-widget mounts strictly inside `[data-testid="overview-panel"]` only while the panel is visibly open (`>= 140x80px`), and unmounts cleanly when closed so it never overlays the conversation view.

## [0.4.2] - 2026-12-16

### Added
- **Upgrade-Immunity Hardening (`native-overview.mjs` `0.7.0`, `main.mjs`)**:
  - Multi-tier resilient anchor discovery: follows Powertools (`agy-titlebar-quick-trigger`) first, degrades across standard titlebar/overview `data-testid` anchors (`titlebar-more-actions`, `toggle-overview-panel`, `toggle-aux-sidebar`, `overview-panel-host`), and falls back to top-right action clusters.
  - Added DOM-signature fallback probing (`isLoopbackHubPage`) when Antigravity changes Hub routes/titles, plus automatic CDP client reset when `DevToolsActivePort` changes.
  - Added coalesced `requestAnimationFrame` + SPA route (`popstate` / `hashchange` / `visibilitychange`) + 3s health-check re-mount, and live mount telemetry (`ov-attached-text`) in the sidecar panel.
  - Added non-blocking boot shortcut reconciliation (`reconcileOverviewShortcutsOnBoot`) to automatically restore `--remote-debugging-port=0` on self-managed shortcuts if wiped by an Antigravity updater.

## [0.4.1] - 2026-12-16

### Fixed
- **Antigravity v2.40+ / v2.41.1 Compatibility (`native-overview.mjs` `0.6.3`)**: Added `isLoopbackHubUrl()` and updated `isHubTarget()` to accept Antigravity `v2.40+` dynamic-port `http://127.0.0.1:<port>` Hub targets (in addition to legacy `https://`), `/plugins` routes, and onboarding/login screens, restoring the titlebar quick preview button and right-side overview mini-widget.

## [0.4.0] - 2026-12-10

### Added
- **macOS Control Center · Liquid Glass Bento Redesign**: Rebuilt all three UI surfaces (`sidecars/gflow/index.html`, titlebar quick preview popover, and right-side overview mini-widget) with aux-pane-first responsive layout (`320px–920px`), `2×2` circular-badge Control Center tiles, custom macOS toggle switches, and zero native `<select>` dropdowns.
- **Anti-Clip Titlebar Control Center (`native-overview.mjs` `0.6.2`)**: Replaced CSS `position-area` anchor positioning with explicit `-webkit-app-region: no-drag`, viewport-clamped `position: fixed` placement via JS `setProperty(..., 'important')`, `ResizeObserver`, and an inline model accordion picker.
- **Hot-Reload Default Model Selection**: Added default image and video model pickers synced to `config.json` and hot-injected on MCP `tools/call` in `mcp-launcher.mjs`.
- **Smart Login State**: Automatically hides login buttons in both the main panel and titlebar popover when `auth.ok` is true.
- **GitHub Repository & CI Tooling**: Added root `package.json`, `.gitignore`, `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `scripts/pack-release.mjs`, and GitHub Actions CI + Release workflows.

### Fixed
- Scrubbed `NODE_TLS_REJECT_UNAUTHORIZED` from spawned `gflow` subprocesses and added 1-second transient retry + clean error formatting in `renewAuthSession()`.
- Fixed `"domcontentloaded"` truncated login error messages by setting `COLUMNS=240`, stripping Playwright `Call log:` fragments, and mapping common browser/proxy errors to clear Chinese diagnostics.
- Fixed `0.6.0` popover falling back to top-left `(0, 0)` caused by `inset: auto !important`.

## [0.3.0] - 2026-12-10

### Added
- Initial titlebar quick preview popover (`titlebarQuickPreview`), snapshot disk cache (`snapshot-cache.json`), zero-subprocess fast paths (`inspectEnvironmentFast`, `listMediaCatalogFast`), `withProfileLock` serialization, headless `getCredits`/`getAuthStatus` enforcement, and `Cache-Control: no-store` on `/`.

## [0.2.0] - 2026-12-09

### Added
- Fixed `mcp_config.json` `initialize: EOF` by calling `runMcpLauncher()` after dynamic import.
- Eliminated PowerShell/console windows during `gflow auth login`, added managed login tracking + cancellation, silent `auth renew`, and preserved user `.env` / system proxy when Powertools proxy is disabled.

## [0.1.0] - 2026-12-09

### Added
- Initial Antigravity 2.0 companion mod for `ffroliva/gflow-cli` with `--no-spend` guardrail, Powertools proxy coexistence, native sidecar UI, optional overview card, and adapted skills.
