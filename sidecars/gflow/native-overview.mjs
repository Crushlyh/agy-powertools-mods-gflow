import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function getDevToolsPortFile() {
  if (process.env.ANTIGRAVITY_CDP_PORT_FILE) return process.env.ANTIGRAVITY_CDP_PORT_FILE;
  if (process.env.AGY_BROWSER_ACTIVE_PORT_FILE) return process.env.AGY_BROWSER_ACTIVE_PORT_FILE;
  const home = os.homedir();
  if (process.platform === 'win32') {
    return path.win32.join(process.env.APPDATA || path.win32.join(home, 'AppData', 'Roaming'), 'Antigravity', 'DevToolsActivePort');
  }
  if (process.platform === 'darwin') {
    return path.posix.join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort');
  }
  return path.posix.join(process.env.XDG_CONFIG_HOME || path.posix.join(home, '.config'), 'Antigravity', 'DevToolsActivePort');
}

const HUB_TITLE_RE = /(?:(?:^| - |\(\d+\) )Antigravity(?:\s*(?:\([^)]+\)|\[[^\]]+\]))?|(?:\s|^)(?:\((?:SSH|WSL):\s*[^)]+\)|\[(?:SSH|WSL):\s*[^\]]+\]))$/;
const HUB_PATH_RE = /^\/(?:c\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}|powertools|customizations|plugins|automations)(?:\/|$)/;
const AUTH_SCREEN_PATH_RE = /^\/(?:onboarding|login|signin|welcome)(?:\/|$)/;

export function isLoopbackHubUrl(url) {
  return !url.username && !url.password &&
    ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
    (url.protocol === 'https:' || (url.protocol === 'http:' && Number(url.port) > 0));
}

export function isLoopbackHubPage(target) {
  if (target?.type !== 'page') return false;
  try {
    return isLoopbackHubUrl(new URL(target.url));
  } catch {
    return false;
  }
}

export function isHubTarget(target) {
  if (!isLoopbackHubPage(target)) return false;
  try {
    const url = new URL(target.url);
    return HUB_TITLE_RE.test(target.title || '') ||
      HUB_PATH_RE.test(url.pathname) ||
      AUTH_SCREEN_PATH_RE.test(url.pathname);
  } catch {
    return false;
  }
}

function connectCdp(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const pending = new Map();
    let sequence = 0;
    const listeners = new Set();
    const timeout = setTimeout(() => {
      try { socket.close(); } catch {}
      reject(new Error('CDP connect timeout'));
    }, 4000);

    const close = () => {
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error('CDP closed'));
      }
      pending.clear();
    };

    socket.addEventListener('error', () => {
      clearTimeout(timeout);
      reject(new Error('CDP error'));
    });
    socket.addEventListener('close', close);
    socket.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        return;
      }
      const p = pending.get(message.id);
      if (p) {
        clearTimeout(p.timer);
        pending.delete(message.id);
        if (message.error) p.reject(new Error(message.error.message));
        else p.resolve(message.result);
      } else {
        for (const listener of listeners) listener(message);
      }
    });
    socket.addEventListener('open', () => {
      clearTimeout(timeout);
      resolve({
        socket,
        onEvent: (listener) => listeners.add(listener),
        send(method, params = {}) {
          if (socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('CDP not open'));
          return new Promise((res, rej) => {
            const id = ++sequence;
            const timer = setTimeout(() => {
              pending.delete(id);
              rej(new Error(`${method} timeout`));
            }, 8000);
            pending.set(id, { resolve: res, reject: rej, timer });
            socket.send(JSON.stringify({ id, method, params }));
          });
        },
      });
    });
  });
}

export function buildInjectedScript(origin) {
  const version = '0.7.0';
  return `(() => {
  if (location.origin !== ${JSON.stringify(origin)} || window !== window.top) return;
  if (globalThis.__ptmodGflowOverview?.version === ${JSON.stringify(version)} && globalThis.__ptmodGflowOverview?.active) return;
  globalThis.__ptmodGflowOverview?.dispose?.();

  const EXT_ID = 'agy-powertools-mods-gflow';
  const QUICK_EXT_ID = 'agy-powertools-mods-gflow-quick';
  const STYLE_ID = 'ptmod-gflow-overview-style';
  const POPOVER_ID = 'ptmod-gflow-qp-popover';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  let seq = 0;
  const pending = new Map();

  globalThis.__ptmodGflowReceive = (id, reply) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    clearTimeout(p.timer);
    if (reply && reply.__bridgeError) p.reject(new Error(reply.__bridgeError));
    else p.resolve(reply);
  };

  function callHost(method, params = {}) {
    return new Promise((resolve, reject) => {
      if (typeof globalThis.__ptmodGflowInvoke !== 'function') {
        reject(new Error('Host bridge unavailable'));
        return;
      }
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('Bridge request timeout'));
      }, 70000);
      pending.set(id, { resolve, reject, timer });
      try {
        globalThis.__ptmodGflowInvoke(JSON.stringify({ id, method, params }));
      } catch (err) {
        pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = [
      ':root { --gf-blue: #0a84ff; --gf-green: #30d158; --gf-orange: #ff9f0a; --gf-red: #ff453a; --gf-indigo: #5e5ce6; --gf-purple: #bf5af2; }',
      '[data-agy-ext-root="' + EXT_ID + '"] { padding: 8px; border-block-start: 1px solid color-mix(in srgb, var(--border) 72%, transparent); font-size: 12px; color: var(--foreground); }',
      '[data-agy-ext-root="' + QUICK_EXT_ID + '"] { display: inline-flex; align-items: center; position: relative; -webkit-app-region: no-drag; app-region: no-drag; }',

      /* Overview Mini macOS Desktop Widget (>=200px narrow-safe) */
      '.ptmod-gflow-widget { border-radius: 14px; border: 1px solid color-mix(in srgb, var(--border) 86%, transparent); background: linear-gradient(155deg, color-mix(in srgb, var(--primary, #0a84ff) 7%, var(--card)) 0%, color-mix(in srgb, var(--card) 90%, transparent) 62%); backdrop-filter: blur(22px) saturate(175%); -webkit-backdrop-filter: blur(22px) saturate(175%); box-shadow: 0 2px 6px rgba(0, 0, 0, 0.12), inset 0 1px 0 color-mix(in srgb, #ffffff 14%, transparent); padding: 10px 11px; display: flex; flex-direction: column; gap: 9px; overflow: hidden; }',
      '.ptmod-gflow-w-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; min-inline-size: 0; }',
      '.ptmod-gflow-w-brand { display: flex; align-items: center; gap: 7px; min-inline-size: 0; flex: 1 1 auto; }',
      '.ptmod-gflow-squircle { inline-size: 22px; block-size: 22px; border-radius: 6px; display: grid; place-items: center; background: color-mix(in srgb, var(--gf-blue) 18%, var(--card)); border: 1px solid color-mix(in srgb, var(--gf-blue) 32%, transparent); color: var(--gf-blue); flex-shrink: 0; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.2); }',
      '.ptmod-gflow-title { font-weight: 600; font-size: 12px; letter-spacing: -0.015em; color: var(--foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.ptmod-gflow-dot-glow { inline-size: 6px; block-size: 6px; border-radius: 50%; flex-shrink: 0; }',
      '.ptmod-gflow-dot-glow[data-tone="ok"] { background: var(--gf-green); box-shadow: 0 0 0 2px color-mix(in srgb, var(--gf-green) 24%, transparent); }',
      '.ptmod-gflow-dot-glow[data-tone="warn"] { background: var(--gf-orange); box-shadow: 0 0 0 2px color-mix(in srgb, var(--gf-orange) 24%, transparent); }',
      '.ptmod-gflow-dot-glow[data-tone="err"] { background: var(--gf-red); box-shadow: 0 0 0 2px color-mix(in srgb, var(--gf-red) 24%, transparent); }',
      '.ptmod-gflow-w-tools { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }',
      '.ptmod-gflow-cbtn { inline-size: 24px; block-size: 24px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--border) 82%, transparent); background: color-mix(in srgb, var(--foreground) 5%, transparent); color: var(--muted-foreground); display: inline-grid; place-items: center; padding: 0; cursor: pointer; transition: background-color 140ms ease, color 140ms ease, transform 120ms ease; }',
      '.ptmod-gflow-cbtn:hover:not(:disabled) { background: color-mix(in srgb, var(--foreground) 11%, transparent); color: var(--foreground); }',
      '.ptmod-gflow-cbtn:active:not(:disabled) { transform: scale(0.94); }',
      '.ptmod-gflow-cbtn:disabled { opacity: 0.45; cursor: default; }',
      '.ptmod-gflow-w-bento { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 10px; }',
      '.ptmod-gflow-w-quota { display: flex; flex-direction: column; gap: 1px; min-inline-size: 0; }',
      '.ptmod-gflow-w-num { font-size: 21px; font-weight: 700; letter-spacing: -0.03em; line-height: 1.05; font-variant-numeric: tabular-nums; color: var(--foreground); }',
      '.ptmod-gflow-w-cap { font-size: 10px; color: var(--muted-foreground); white-space: nowrap; }',
      '.ptmod-gflow-w-tags { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; min-inline-size: 0; }',
      '.ptmod-gflow-mpill { max-inline-size: 100%; display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; border-radius: 999px; font-size: 10px; font-weight: 500; border: 1px solid color-mix(in srgb, var(--border) 82%, transparent); background: color-mix(in srgb, var(--foreground) 5%, transparent); color: var(--foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }',
      '.ptmod-gflow-mpill.ok { color: var(--gf-green); border-color: color-mix(in srgb, var(--gf-green) 32%, transparent); background: color-mix(in srgb, var(--gf-green) 11%, transparent); }',
      '.ptmod-gflow-mpill.warn { color: var(--gf-orange); border-color: color-mix(in srgb, var(--gf-orange) 34%, transparent); background: color-mix(in srgb, var(--gf-orange) 11%, transparent); }',
      '.ptmod-gflow-mpill.err { color: var(--gf-red); border-color: color-mix(in srgb, var(--gf-red) 34%, transparent); background: color-mix(in srgb, var(--gf-red) 11%, transparent); }',
      '.ptmod-gflow-w-drawer { border-block-start: 1px solid color-mix(in srgb, var(--border) 70%, transparent); padding-block-start: 8px; display: flex; flex-direction: column; gap: 6px; }',
      '.ptmod-gflow-w-row2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; }',

      /* Shared Tactile Buttons */
      '.ptmod-gflow-btn { min-block-size: 26px; padding: 3px 10px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--border) 86%, transparent); background: color-mix(in srgb, var(--foreground) 6%, var(--card)); color: var(--foreground); font: inherit; font-size: 11px; font-weight: 500; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; box-shadow: inset 0 1px 0 color-mix(in srgb, #ffffff 10%, transparent); transition: background-color 140ms ease, transform 120ms ease; }',
      '.ptmod-gflow-btn:hover:not(:disabled) { background: color-mix(in srgb, var(--foreground) 12%, var(--card)); }',
      '.ptmod-gflow-btn:active:not(:disabled) { transform: scale(0.98); }',
      '.ptmod-gflow-btn:focus-visible { outline: 2px solid var(--gf-blue); outline-offset: 2px; }',
      '.ptmod-gflow-btn:disabled { opacity: 0.45; cursor: default; }',
      '.ptmod-gflow-btn-primary { background: var(--gf-blue); color: #ffffff; border-color: transparent; font-weight: 600; box-shadow: 0 1px 3px rgba(10, 132, 255, 0.3), inset 0 1px 0 rgba(255, 255, 255, 0.25); }',
      '.ptmod-gflow-btn-primary:hover:not(:disabled) { filter: brightness(1.07); background: var(--gf-blue); }',
      '.ptmod-gflow-btn-warn { border-color: color-mix(in srgb, var(--gf-orange) 42%, transparent); background: color-mix(in srgb, var(--gf-orange) 15%, transparent); color: var(--foreground); }',

      /* Titlebar Trigger */
      '.ptmod-gflow-qp-trigger { position: relative; inline-size: 28px; block-size: 28px; padding: 0; border: 0; border-radius: 8px; background: transparent; color: var(--foreground); display: inline-flex; align-items: center; justify-content: center; cursor: pointer; -webkit-app-region: no-drag; app-region: no-drag; transition: background-color 140ms ease; }',
      '.ptmod-gflow-qp-trigger:hover { background: color-mix(in srgb, var(--foreground) 9%, transparent); }',
      '.ptmod-gflow-qp-trigger[aria-expanded="true"] { background: color-mix(in srgb, var(--gf-blue) 16%, transparent); color: var(--gf-blue); }',
      '.ptmod-gflow-qp-trigger:focus-visible { outline: 2px solid var(--gf-blue); outline-offset: 2px; }',
      '.ptmod-gflow-qp-dot { position: absolute; inset-block-start: 4px; inset-inline-end: 4px; inline-size: 6px; block-size: 6px; border-radius: 50%; pointer-events: none; box-shadow: 0 0 0 1.5px var(--background, #111317); }',
      '.ptmod-gflow-qp-dot[data-tone="ok"] { background: var(--gf-green); }',
      '.ptmod-gflow-qp-dot[data-tone="warn"] { background: var(--gf-orange); }',
      '.ptmod-gflow-qp-dot[data-tone="err"] { background: var(--gf-red); }',

      /* 368px macOS Control Center Frosted Popover (ALWAYS fixed + JS clamped, zero CSS anchor clipping) */
      '[popover].ptmod-gflow-qp-pop { position: fixed; inset: auto; margin: 0; z-index: 2147483640; display: none; padding: 0; border: 1px solid color-mix(in srgb, var(--border) 92%, transparent); border-radius: 20px; background: radial-gradient(120% 80% at 8% -10%, color-mix(in srgb, var(--gf-blue) 14%, transparent), transparent 60%), color-mix(in srgb, var(--card) 84%, transparent); backdrop-filter: blur(28px) saturate(190%); -webkit-backdrop-filter: blur(28px) saturate(190%); color: var(--foreground); box-shadow: 0 4px 12px rgba(0, 0, 0, 0.16), 0 26px 56px -12px rgba(0, 0, 0, 0.44), inset 0 1px 0 color-mix(in srgb, #ffffff 18%, transparent); inline-size: min(368px, calc(100vw - 20px)); max-inline-size: calc(100vw - 20px); max-block-size: min(580px, calc(100vh - 64px)); overflow: hidden; font-size: 12.5px; }',
      '[popover].ptmod-gflow-qp-pop::backdrop { background: transparent; }',
      '[popover].ptmod-gflow-qp-pop:is(:popover-open, .\\:popover-open) { display: flex; flex-direction: column; }',
      '.ptmod-gflow-qp-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 11px 13px; border-block-end: 1px solid color-mix(in srgb, var(--border) 72%, transparent); background: color-mix(in srgb, var(--foreground) 2.5%, transparent); flex: none; }',
      '.ptmod-gflow-qp-brand { display: flex; align-items: center; gap: 8px; min-inline-size: 0; font-weight: 600; font-size: 13px; letter-spacing: -0.015em; }',
      '.ptmod-gflow-qp-scroll { flex: 1 1 auto; min-block-size: 0; overflow-y: auto; overflow-x: hidden; padding: 12px; display: flex; flex-direction: column; gap: 10px; }',

      /* Hero Bento inside Control Center */
      '.ptmod-gflow-cc-hero { border-radius: 15px; border: 1px solid color-mix(in srgb, var(--border) 82%, transparent); background: linear-gradient(145deg, color-mix(in srgb, var(--gf-blue) 12%, var(--card)) 0%, color-mix(in srgb, var(--card) 92%, transparent) 68%); padding: 12px 13px; display: flex; align-items: center; justify-content: space-between; gap: 10px; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.12); }',
      '.ptmod-gflow-cc-num { font-size: 26px; font-weight: 700; letter-spacing: -0.03em; line-height: 1.05; font-variant-numeric: tabular-nums; color: var(--foreground); }',
      '.ptmod-gflow-cc-sub { font-size: 10.5px; color: var(--muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.ptmod-gflow-cc-acct { display: flex; flex-direction: column; align-items: flex-end; gap: 5px; min-inline-size: 0; max-inline-size: 56%; }',

      /* 2x2 macOS Control Center Circular Badge Bento Grid */
      '.ptmod-gflow-cc-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }',
      '.ptmod-gflow-cc-tile { border-radius: 14px; border: 1px solid color-mix(in srgb, var(--border) 82%, transparent); background: color-mix(in srgb, var(--foreground) 4.5%, var(--card)); padding: 10px 11px; display: flex; align-items: center; gap: 9px; text-align: start; font: inherit; color: var(--foreground); cursor: pointer; min-inline-size: 0; box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.09); transition: background-color 140ms ease, border-color 140ms ease, transform 120ms ease; }',
      '.ptmod-gflow-cc-tile:hover:not(:disabled) { background: color-mix(in srgb, var(--foreground) 8%, var(--card)); border-color: color-mix(in srgb, var(--foreground) 18%, var(--border)); }',
      '.ptmod-gflow-cc-tile:active:not(:disabled) { transform: scale(0.98); }',
      '.ptmod-gflow-cc-tile:disabled { opacity: 0.48; cursor: default; }',
      '.ptmod-gflow-cc-tile.active-blue { background: color-mix(in srgb, var(--gf-blue) 14%, var(--card)); border-color: color-mix(in srgb, var(--gf-blue) 36%, transparent); }',
      '.ptmod-gflow-cc-tile.active-green { background: color-mix(in srgb, var(--gf-green) 12%, var(--card)); border-color: color-mix(in srgb, var(--gf-green) 34%, transparent); }',
      '.ptmod-gflow-cc-tile.active-amber { background: color-mix(in srgb, var(--gf-orange) 13%, var(--card)); border-color: color-mix(in srgb, var(--gf-orange) 36%, transparent); }',
      '.ptmod-gflow-badge { inline-size: 30px; block-size: 30px; border-radius: 50%; display: grid; place-items: center; flex-shrink: 0; color: #ffffff; box-shadow: 0 2px 6px rgba(0, 0, 0, 0.2), inset 0 1px 0 rgba(255, 255, 255, 0.28); }',
      '.ptmod-gflow-badge.blue { background: var(--gf-blue); }',
      '.ptmod-gflow-badge.green { background: var(--gf-green); }',
      '.ptmod-gflow-badge.amber { background: var(--gf-orange); }',
      '.ptmod-gflow-badge.indigo { background: var(--gf-indigo); }',
      '.ptmod-gflow-badge.purple { background: var(--gf-purple); }',
      '.ptmod-gflow-badge.muted { background: color-mix(in srgb, var(--foreground) 16%, transparent); color: var(--foreground); box-shadow: none; }',
      '.ptmod-gflow-cc-meta { display: flex; flex-direction: column; gap: 1px; min-inline-size: 0; flex: 1 1 auto; }',
      '.ptmod-gflow-cc-k { font-size: 11.5px; font-weight: 600; color: var(--foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
      '.ptmod-gflow-cc-v { font-size: 10.5px; color: var(--muted-foreground); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }',

      /* Inline Spend Confirmation Banner */
      '.ptmod-gflow-cc-confirm { border-radius: 12px; border: 1px solid color-mix(in srgb, var(--gf-orange) 42%, transparent); background: color-mix(in srgb, var(--gf-orange) 13%, var(--card)); padding: 9px 11px; display: flex; align-items: center; justify-content: space-between; gap: 8px; }',

      /* Anti-Clip Inline Model Accordion Pickers */
      '.ptmod-gflow-cc-group { border-radius: 15px; border: 1px solid color-mix(in srgb, var(--border) 82%, transparent); background: color-mix(in srgb, var(--foreground) 3%, var(--card)); overflow: hidden; }',
      '.ptmod-gflow-cc-trigger { inline-size: 100%; border: 0; background: transparent; color: var(--foreground); font: inherit; padding: 9px 12px; display: flex; align-items: center; justify-content: space-between; gap: 8px; cursor: pointer; text-align: start; transition: background-color 140ms ease; }',
      '.ptmod-gflow-cc-trigger:hover { background: color-mix(in srgb, var(--foreground) 5%, transparent); }',
      '.ptmod-gflow-cc-trigger + .ptmod-gflow-cc-trigger, .ptmod-gflow-cc-drawer + .ptmod-gflow-cc-trigger { border-block-start: 1px solid color-mix(in srgb, var(--border) 70%, transparent); }',
      '.ptmod-gflow-cc-drawer { border-block-start: 1px solid color-mix(in srgb, var(--border) 70%, transparent); background: color-mix(in srgb, var(--foreground) 3%, transparent); max-block-size: 210px; overflow-y: auto; }',
      '.ptmod-gflow-qp-row { inline-size: 100%; border: 0; background: transparent; color: var(--foreground); font: inherit; text-align: start; padding: 8px 12px; display: flex; align-items: center; justify-content: space-between; gap: 8px; cursor: pointer; }',
      '.ptmod-gflow-qp-row:hover { background: color-mix(in srgb, var(--foreground) 6%, transparent); }',
      '.ptmod-gflow-qp-row[aria-pressed="true"] { background: color-mix(in srgb, var(--gf-blue) 12%, transparent); }',
      '.ptmod-gflow-qp-row + .ptmod-gflow-qp-row { border-block-start: 1px solid color-mix(in srgb, var(--border) 62%, transparent); }',
      '.ptmod-gflow-qp-check { inline-size: 16px; block-size: 16px; border-radius: 50%; border: 1.5px solid color-mix(in srgb, var(--border) 95%, transparent); display: grid; place-items: center; color: transparent; flex-shrink: 0; }',
      '.ptmod-gflow-qp-row[aria-pressed="true"] .ptmod-gflow-qp-check { background: var(--gf-blue); border-color: var(--gf-blue); color: #ffffff; }',
      '.ptmod-gflow-chevron { transition: transform 160ms ease; color: var(--muted-foreground); flex-shrink: 0; }',
      '.ptmod-gflow-chevron.open { transform: rotate(90deg); }',

      /* Media Strip & Sub-view */
      '.ptmod-gflow-strip3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; }',
      '.ptmod-gflow-mmini { border: 1px solid color-mix(in srgb, var(--border) 82%, transparent); border-radius: 10px; padding: 5px; background: color-mix(in srgb, var(--foreground) 3%, var(--card)); display: flex; flex-direction: column; gap: 4px; cursor: pointer; font: inherit; color: var(--foreground); text-align: start; min-inline-size: 0; }',
      '.ptmod-gflow-mmini:hover { border-color: color-mix(in srgb, var(--gf-blue) 45%, transparent); }',
      '.ptmod-gflow-qp-media { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }',
      '.ptmod-gflow-qp-mcard { border: 1px solid color-mix(in srgb, var(--border) 82%, transparent); border-radius: 12px; padding: 8px; background: color-mix(in srgb, var(--foreground) 3%, var(--card)); display: flex; flex-direction: column; gap: 6px; min-inline-size: 0; }',
      '.ptmod-gflow-qp-thumb { aspect-ratio: 16 / 10; border-radius: 7px; background: color-mix(in srgb, var(--foreground) 6%, transparent); overflow: hidden; display: grid; place-items: center; color: var(--muted-foreground); font-size: 10.5px; }',
      '.ptmod-gflow-qp-thumb img { inline-size: 100%; block-size: 100%; object-fit: cover; display: block; }',
      '.ptmod-gflow-qp-mname { font-size: 11px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.ptmod-gflow-qp-tabs { display: inline-flex; align-items: center; gap: 2px; padding: 2px; border-radius: 999px; border: 1px solid color-mix(in srgb, var(--border) 80%, transparent); background: color-mix(in srgb, var(--foreground) 6%, transparent); }',
      '.ptmod-gflow-qp-tab { border: 0; background: transparent; color: var(--muted-foreground); font: inherit; font-size: 11.5px; font-weight: 500; line-height: 1; padding: 5px 11px; border-radius: 999px; cursor: pointer; white-space: nowrap; }',
      '.ptmod-gflow-qp-tab[aria-pressed="true"] { background: var(--card); color: var(--foreground); font-weight: 600; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.16); }',
      '.ptmod-gflow-qp-notice { font-size: 11px; color: var(--muted-foreground); line-height: 1.4; padding-inline: 2px; }',
      '.ptmod-gflow-qp-box { border: 1px solid color-mix(in srgb, var(--border) 82%, transparent); border-radius: 13px; padding: 10px 12px; background: color-mix(in srgb, var(--foreground) 3%, var(--card)); display: flex; flex-direction: column; gap: 7px; }',

      '@keyframes ptmod-gflow-spin { to { transform: rotate(360deg); } }',
      '.ptmod-gflow-spin { animation: ptmod-gflow-spin 0.9s linear infinite; }',
      '@media (prefers-reduced-motion: reduce) { .ptmod-gflow-btn, .ptmod-gflow-cbtn, .ptmod-gflow-cc-tile, .ptmod-gflow-chevron, .ptmod-gflow-spin { transition: none !important; animation: none !important; transform: none !important; } }',
    ].join('\\n');
    (document.head || document.documentElement).appendChild(style);
  }

  let mountEl = null;
  let quickMountEl = null;
  let triggerBtnEl = null;
  let popoverEl = null;
  let popoverResizeObserver = null;
  let overviewExpanded = false;
  let busy = false;
  let quickOpen = false;
  let quickView = 'home';
  let openPicker = ''; // '', 'image', 'video'
  let quickNotice = '';
  let confirmSpend = false;
  let mediaKind = 'images';
  let mediaItems = null;
  const previewUrls = new Map();
  let previewExpandedPath = '';
  let snapshot = null;
  let lastSyncAt = 0;
  let loginPollId = 0;

  function makeEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function makeSvg(kind, size = 15, extraClass = '') {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    if (extraClass) svg.setAttribute('class', extraClass);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.85');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    const add = (tag, attrs) => {
      const s = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) s.setAttribute(k, v);
      svg.appendChild(s);
    };
    if (kind === 'brand') {
      add('rect', { x: '3', y: '4', width: '18', height: '14', rx: '3.5' });
      add('polygon', { points: '10,8.5 15.5,11 10,13.5', fill: 'currentColor', stroke: 'none' });
      add('line', { x1: '7', y1: '21', x2: '17', y2: '21' });
    } else if (kind === 'refresh') {
      add('path', { d: 'M21 12a9 9 0 1 1-2.64-6.36' });
      add('polyline', { points: '21 3 21 9 15 9' });
    } else if (kind === 'close') {
      add('line', { x1: '18', y1: '6', x2: '6', y2: '18' });
      add('line', { x1: '6', y1: '6', x2: '18', y2: '18' });
    } else if (kind === 'check') {
      add('polyline', { points: '6 12.5 10.2 16.5 18 8.5' });
    } else if (kind === 'chevron') {
      add('polyline', { points: '9 6 15 12 9 18' });
    } else if (kind === 'back') {
      add('polyline', { points: '15 6 9 12 15 18' });
    } else if (kind === 'shield') {
      add('path', { d: 'M12 3l7 3v5c0 4.8-3 8.8-7 10-4-1.2-7-5.2-7-10V6l7-3z' });
      add('polyline', { points: '9.5 12 11.3 13.8 14.8 10.3' });
    } else if (kind === 'flame') {
      add('path', { d: 'M12 2.5c2.8 3.2 5.5 6.2 5.5 10a5.5 5.5 0 1 1-11 0c0-2.1 1-4.1 2.4-5.7.3 1.7 1.3 2.7 2.5 2.7 0-2.5.4-4.7.6-7z' });
    } else if (kind === 'globe') {
      add('circle', { cx: '12', cy: '12', r: '9' });
      add('line', { x1: '3', y1: '12', x2: '21', y2: '12' });
      add('path', { d: 'M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z' });
    } else if (kind === 'sparkles') {
      add('path', { d: 'M12 3l1.7 4.8L18.5 9.5l-4.8 1.7L12 16l-1.7-4.8L5.5 9.5l4.8-1.7L12 3z' });
      add('path', { d: 'M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z' });
    } else if (kind === 'photo') {
      add('rect', { x: '3', y: '5', width: '18', height: '14', rx: '3' });
      add('circle', { cx: '8.5', cy: '10', r: '1.5' });
      add('path', { d: 'M21 16l-5-4.5-4.5 4-3-2.5L3 17' });
    } else if (kind === 'video') {
      add('rect', { x: '3', y: '6', width: '13', height: '12', rx: '2.5' });
      add('polygon', { points: '16,10 21,7.5 21,16.5 16,14', fill: 'currentColor', stroke: 'none' });
    } else if (kind === 'sliders') {
      add('line', { x1: '4', y1: '7', x2: '20', y2: '7' });
      add('circle', { cx: '9', cy: '7', r: '2' });
      add('line', { x1: '4', y1: '17', x2: '20', y2: '17' });
      add('circle', { cx: '15', cy: '17', r: '2' });
    }
    return svg;
  }

  function fmtTime(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return '';
    const d = new Date(n);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
  }

  function todayIso() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function primaryAlias(m) {
    return (Array.isArray(m?.aliases) && m.aliases[0]) ? m.aliases[0] : (m?.name || '');
  }

  function resolveTone() {
    const env = snapshot?.environment || {};
    const auth = snapshot?.auth || {};
    if (!env.gflowFound) return 'warn';
    if (auth.ok) return 'ok';
    if (auth.error) return 'err';
    return 'warn';
  }

  function positionPopover() {
    if (!popoverEl || !quickOpen) return;
    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const vh = window.innerHeight || document.documentElement.clientHeight || 800;
    const w = Math.min(368, Math.max(240, vw - 20));
    let left = vw - w - 12;
    let top = 46;

    if (triggerBtnEl && triggerBtnEl.isConnected) {
      const rect = triggerBtnEl.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        left = rect.right - w;
        top = rect.bottom + 8;
      }
    }

    left = Math.max(10, Math.min(vw - w - 10, left));
    top = Math.max(10, Math.min(vh - 200, top));
    const maxH = Math.max(240, Math.min(580, vh - top - 14));

    popoverEl.style.setProperty('position', 'fixed', 'important');
    popoverEl.style.setProperty('margin', '0', 'important');
    popoverEl.style.setProperty('width', Math.round(w) + 'px', 'important');
    popoverEl.style.setProperty('left', Math.round(left) + 'px', 'important');
    popoverEl.style.setProperty('top', Math.round(top) + 'px', 'important');
    popoverEl.style.setProperty('right', 'auto', 'important');
    popoverEl.style.setProperty('bottom', 'auto', 'important');
    popoverEl.style.setProperty('max-height', Math.round(maxH) + 'px', 'important');
  }

  function setPopoverOpen(next) {
    if (!popoverEl) return;
    const hasNative = Object.hasOwn(HTMLElement.prototype, 'popover');
    if (hasNative) {
      try {
        const isOpen = popoverEl.matches(':popover-open');
        if (next && !isOpen) {
          popoverEl.showPopover();
          positionPopover();
        } else if (!next && isOpen) {
          popoverEl.hidePopover();
        }
        return;
      } catch {}
    }
    quickOpen = Boolean(next);
    popoverEl.classList.toggle(':popover-open', quickOpen);
    if (triggerBtnEl) triggerBtnEl.setAttribute('aria-expanded', String(quickOpen));
    if (quickOpen) {
      renderPopover();
      positionPopover();
      requestAnimationFrame(positionPopover);
    }
  }

  function renderOverviewCard() {
    if (!mountEl) return;
    const env = snapshot?.environment || {};
    const cfg = snapshot?.config || {};
    const auth = snapshot?.auth || {};
    const credits = snapshot?.credits || {};
    const proxy = snapshot?.proxy || {};
    const tone = resolveTone();

    const widget = makeEl('div', 'ptmod-gflow-widget');

    const head = makeEl('div', 'ptmod-gflow-w-head');
    const brand = makeEl('div', 'ptmod-gflow-w-brand');
    const sq = makeEl('span', 'ptmod-gflow-squircle');
    sq.appendChild(makeSvg('brand', 13));
    brand.appendChild(sq);
    brand.appendChild(makeEl('span', 'ptmod-gflow-title', 'Google Flow'));
    const dot = makeEl('span', 'ptmod-gflow-dot-glow');
    dot.setAttribute('data-tone', tone);
    dot.title = !env.gflowFound ? '未安装 gflow' : (auth.ok ? '已登录 Google Flow' : '需登录 Google Flow');
    brand.appendChild(dot);

    const tools = makeEl('div', 'ptmod-gflow-w-tools');
    const refBtn = makeEl('button', 'ptmod-gflow-cbtn');
    refBtn.type = 'button';
    refBtn.disabled = busy;
    refBtn.title = '后台无头刷新';
    refBtn.setAttribute('aria-label', '刷新 Google Flow');
    refBtn.appendChild(makeSvg('refresh', 12, busy ? 'ptmod-gflow-spin' : ''));
    refBtn.addEventListener('click', () => { void refresh(true); });
    tools.appendChild(refBtn);

    const expBtn = makeEl('button', 'ptmod-gflow-cbtn');
    expBtn.type = 'button';
    expBtn.title = overviewExpanded ? '收起快捷操作' : '展开快捷操作';
    expBtn.setAttribute('aria-expanded', String(overviewExpanded));
    expBtn.appendChild(makeSvg('chevron', 12, 'ptmod-gflow-chevron' + (overviewExpanded ? ' open' : '')));
    expBtn.addEventListener('click', () => {
      overviewExpanded = !overviewExpanded;
      renderOverviewCard();
    });
    tools.appendChild(expBtn);

    head.appendChild(brand);
    head.appendChild(tools);
    widget.appendChild(head);

    const bento = makeEl('div', 'ptmod-gflow-w-bento');
    const quota = makeEl('div', 'ptmod-gflow-w-quota');
    const creditVal = credits?.data?.credits ?? credits?.data?.total_credits;
    quota.appendChild(makeEl('div', 'ptmod-gflow-w-num', creditVal !== undefined && creditVal !== null ? String(creditVal) : '-'));
    quota.appendChild(makeEl('span', 'ptmod-gflow-w-cap', busy ? '无头同步中' : 'Veo 积分'));

    const tags = makeEl('div', 'ptmod-gflow-w-tags');
    const noSpend = cfg.noSpend !== false;
    const spendPill = makeEl('span', 'ptmod-gflow-mpill ' + (noSpend ? 'ok' : 'warn'), noSpend ? '只读保护' : '允许扣费');
    spendPill.title = noSpend ? '--no-spend 已开启' : '允许消耗 Veo 积分';
    const modelLabel = cfg.imageModel || 'nano2';
    const modelPill = makeEl('span', 'ptmod-gflow-mpill', modelLabel + (proxy.url ? ' · 代理' : ' · 直连'));
    modelPill.title = '默认生图: ' + modelLabel + ' | 出口: ' + (proxy.displayUrl || 'direct');
    tags.appendChild(spendPill);
    tags.appendChild(modelPill);

    bento.appendChild(quota);
    bento.appendChild(tags);
    widget.appendChild(bento);

    if (overviewExpanded) {
      const drawer = makeEl('div', 'ptmod-gflow-w-drawer');
      const row2 = makeEl('div', 'ptmod-gflow-w-row2');
      const renewBtn = makeEl('button', 'ptmod-gflow-btn', '静默续期');
      renewBtn.type = 'button';
      renewBtn.disabled = !env.gflowFound || busy || snapshot?.login?.status === 'running';
      renewBtn.addEventListener('click', () => { void doRenew(); });

      const guardBtn = makeEl('button', 'ptmod-gflow-btn ' + (noSpend ? '' : 'ptmod-gflow-btn-warn'), noSpend ? '保护已开' : '恢复保护');
      guardBtn.type = 'button';
      guardBtn.disabled = busy;
      guardBtn.addEventListener('click', () => {
        if (noSpend) {
          setPopoverOpen(true);
          confirmSpend = true;
          renderPopover();
        } else {
          void doToggleNoSpend(true);
        }
      });

      row2.appendChild(renewBtn);
      row2.appendChild(guardBtn);
      drawer.appendChild(row2);

      const openCcBtn = makeEl('button', 'ptmod-gflow-btn ptmod-gflow-btn-primary', '打开控制中心');
      openCcBtn.type = 'button';
      openCcBtn.addEventListener('click', () => {
        quickView = 'home';
        setPopoverOpen(true);
      });
      drawer.appendChild(openCcBtn);
      widget.appendChild(drawer);
    }

    mountEl.replaceChildren(widget);
  }

  function renderTriggerBadge() {
    if (!triggerBtnEl) return;
    const dot = triggerBtnEl.querySelector('.ptmod-gflow-qp-dot');
    if (dot) dot.setAttribute('data-tone', resolveTone());
  }

  function stopLoginPoll() {
    if (loginPollId) {
      clearInterval(loginPollId);
      loginPollId = 0;
    }
  }

  function startLoginPoll() {
    if (loginPollId) return;
    loginPollId = setInterval(async () => {
      try {
        const res = await callHost('overview.loginStatus', {});
        if (!res?.ok || !res.login) return;
        if (snapshot) snapshot.login = res.login;
        quickNotice = res.login.message || '';
        if (res.login.status !== 'running') {
          stopLoginPoll();
          if (res.login.status === 'succeeded') {
            await refresh(false);
            void refresh(true);
          }
        }
        renderAll();
      } catch {}
    }, 1500);
  }

  async function doRenew() {
    if (busy) return;
    busy = true;
    quickNotice = '正在后台静默续期...';
    renderAll();
    try {
      const res = await callHost('overview.renew', { profile: snapshot?.config?.profile || '' });
      if (res?.ok) {
        quickNotice = '会话已静默续期';
        await refresh(true);
      } else {
        quickNotice = '静默续期失败：' + (res?.error || res?.code || 'unknown');
      }
    } catch (err) {
      quickNotice = '续期出错：' + (err?.message || err);
    } finally {
      busy = false;
      renderAll();
    }
  }

  async function doLogin() {
    try {
      const res = await callHost('overview.login', { profile: snapshot?.config?.profile || '' });
      if (res?.ok) {
        if (snapshot) snapshot.login = res.login || null;
        quickNotice = res.alreadyRunning ? 'Chrome 登录窗口已在运行中' : '已打开 Chrome，登录完成后将自动关闭';
        startLoginPoll();
      } else {
        quickNotice = '启动失败：' + (res?.error || 'unknown');
      }
    } catch (err) {
      quickNotice = '启动失败：' + (err?.message || err);
    }
    renderAll();
  }

  async function doCancelLogin() {
    try {
      const res = await callHost('overview.loginCancel', {});
      stopLoginPoll();
      if (snapshot && res?.login) snapshot.login = res.login;
      quickNotice = '已取消本次登录';
    } catch {}
    renderAll();
  }

  async function saveQuickConfig(patch, okNotice) {
    if (busy) return;
    busy = true;
    confirmSpend = false;
    try {
      const res = await callHost('overview.saveConfig', patch);
      if (res?.ok && snapshot) {
        snapshot.config = res.config;
        snapshot.proxy = res.proxy;
        quickNotice = okNotice + (res.mcpReloadRequired ? '（需重载 MCP）' : '');
      }
    } catch (err) {
      quickNotice = '保存失败：' + (err?.message || err);
    } finally {
      busy = false;
      renderAll();
    }
  }

  async function doToggleNoSpend(nextNoSpend) {
    await saveQuickConfig(
      { noSpend: Boolean(nextNoSpend) },
      nextNoSpend ? '已开启 --no-spend 保护' : '已允许 Veo 扣费'
    );
  }

  function makeQuickModelRow({ title, meta, selected, onSelect }) {
    const row = makeEl('button', 'ptmod-gflow-qp-row');
    row.type = 'button';
    row.disabled = busy;
    row.setAttribute('aria-pressed', String(selected));
    row.addEventListener('click', onSelect);

    const left = makeEl('div', '');
    left.style.display = 'flex';
    left.style.flexDirection = 'column';
    left.style.gap = '1px';
    left.style.minInlineSize = '0';
    const t = makeEl('span', 'ptmod-gflow-title', title);
    const s = makeEl('span', 'ptmod-gflow-cc-v', meta);
    left.appendChild(t);
    left.appendChild(s);
    row.appendChild(left);

    const chk = makeEl('span', 'ptmod-gflow-qp-check');
    chk.appendChild(makeSvg('check', 10));
    row.appendChild(chk);
    return row;
  }

  async function loadQuickMedia(kind) {
    mediaKind = kind === 'videos' ? 'videos' : 'images';
    try {
      const res = await callHost('overview.mediaList', { kind: mediaKind, limit: 12 });
      if (Array.isArray(res?.items)) {
        mediaItems = res.items;
        renderPopover();
      }
    } catch {}
  }

  async function loadMediaPreview(filePath) {
    if (!filePath) return;
    if (previewUrls.has(filePath)) {
      previewExpandedPath = previewExpandedPath === filePath ? '' : filePath;
      renderPopover();
      return;
    }
    try {
      const res = await callHost('overview.mediaPreview', { filePath });
      if (res?.ok && res.dataUrl) {
        previewUrls.set(filePath, res.dataUrl);
        previewExpandedPath = filePath;
        renderPopover();
      } else {
        quickNotice = '无法预览：' + (res?.reason || 'error');
        renderPopover();
      }
    } catch {}
  }

  function renderPopoverHome(body) {
    const env = snapshot?.environment || {};
    const cfg = snapshot?.config || {};
    const auth = snapshot?.auth || {};
    const credits = snapshot?.credits || {};
    const proxy = snapshot?.proxy || {};
    const login = snapshot?.login || {};
    const models = snapshot?.models || {};
    const isLoggingIn = login.status === 'running';
    const noSpend = cfg.noSpend !== false;

    // 1. Hero Quota & Account Bento
    const hero = makeEl('div', 'ptmod-gflow-cc-hero');
    const qCol = makeEl('div', '');
    qCol.style.display = 'flex';
    qCol.style.flexDirection = 'column';
    qCol.style.gap = '2px';
    qCol.style.minInlineSize = '0';
    qCol.appendChild(makeEl('span', 'ptmod-gflow-cc-sub', 'Veo 积分余额'));
    const creditVal = credits?.data?.credits ?? credits?.data?.total_credits;
    qCol.appendChild(makeEl('div', 'ptmod-gflow-cc-num', creditVal !== undefined && creditVal !== null ? String(creditVal) : '-'));
    const qMeta = credits?.ok
      ? ('更新于 ' + (fmtTime(credits.updatedAt) || '刚刚') + (busy ? ' · 同步中' : ''))
      : (busy ? '后台无头同步中...' : (credits?.error || '点击右上角刷新'));
    qCol.appendChild(makeEl('span', 'ptmod-gflow-cc-sub', qMeta));

    const aCol = makeEl('div', 'ptmod-gflow-cc-acct');
    const activeProfile = cfg.profile || auth?.status?.profile || (snapshot?.profiles || [])[0]?.name || 'default';
    const activeEmail = auth?.status?.user_email || (snapshot?.profiles || []).find((p) => p.name === activeProfile)?.account || '';
    const emailEl = makeEl('span', 'ptmod-gflow-cc-sub', activeEmail || ('Profile: ' + activeProfile));
    emailEl.style.maxInlineSize = '100%';
    emailEl.title = activeEmail ? (activeProfile + ' (' + activeEmail + ')') : activeProfile;
    aCol.appendChild(emailEl);

    if (isLoggingIn) {
      const cBtn = makeEl('button', 'ptmod-gflow-btn ptmod-gflow-btn-warn', '取消登录');
      cBtn.type = 'button';
      cBtn.addEventListener('click', () => { void doCancelLogin(); });
      aCol.appendChild(cBtn);
    } else if (!auth.ok) {
      const lBtn = makeEl('button', 'ptmod-gflow-btn ptmod-gflow-btn-primary', '登录 Flow');
      lBtn.type = 'button';
      lBtn.disabled = !env.gflowFound || busy;
      lBtn.addEventListener('click', () => { void doLogin(); });
      aCol.appendChild(lBtn);
    } else {
      aCol.appendChild(makeEl('span', 'ptmod-gflow-mpill ok', '会话有效'));
    }

    hero.appendChild(qCol);
    hero.appendChild(aCol);
    body.appendChild(hero);

    // 2. 2x2 macOS Control Center Circular Badge Bento Grid
    const grid = makeEl('div', 'ptmod-gflow-cc-grid');

    const tGuard = makeEl('button', 'ptmod-gflow-cc-tile ' + (noSpend ? 'active-green' : 'active-amber'));
    tGuard.type = 'button';
    tGuard.disabled = busy;
    const bGuard = makeEl('span', 'ptmod-gflow-badge ' + (noSpend ? 'green' : 'amber'));
    bGuard.appendChild(makeSvg(noSpend ? 'shield' : 'flame', 15));
    const mGuard = makeEl('div', 'ptmod-gflow-cc-meta');
    mGuard.appendChild(makeEl('span', 'ptmod-gflow-cc-k', noSpend ? '只读保护' : '允许扣费'));
    mGuard.appendChild(makeEl('span', 'ptmod-gflow-cc-v', noSpend ? '--no-spend 开启' : (cfg.maxCredits ? ('上限 ' + cfg.maxCredits) : '可调用 Veo')));
    tGuard.appendChild(bGuard);
    tGuard.appendChild(mGuard);
    tGuard.addEventListener('click', () => {
      if (noSpend) {
        confirmSpend = !confirmSpend;
        renderPopover();
      } else {
        void doToggleNoSpend(true);
      }
    });
    grid.appendChild(tGuard);

    const tProxy = makeEl('button', 'ptmod-gflow-cc-tile ' + (proxy.url ? 'active-blue' : ''));
    tProxy.type = 'button';
    tProxy.disabled = busy;
    tProxy.title = '点击在 auto 与 direct 间快速切换';
    const bProxy = makeEl('span', 'ptmod-gflow-badge ' + (proxy.url ? 'blue' : 'muted'));
    bProxy.appendChild(makeSvg('globe', 15));
    const mProxy = makeEl('div', 'ptmod-gflow-cc-meta');
    mProxy.appendChild(makeEl('span', 'ptmod-gflow-cc-k', proxy.url ? '代理出口' : '直连网络'));
    mProxy.appendChild(makeEl('span', 'ptmod-gflow-cc-v', proxy.url ? (proxy.displayUrl || proxy.source) : 'direct'));
    tProxy.appendChild(bProxy);
    tProxy.appendChild(mProxy);
    tProxy.addEventListener('click', () => {
      const nextMode = (cfg.proxyMode === 'direct') ? 'auto' : 'direct';
      void saveQuickConfig({ proxyMode: nextMode }, '代理已切为 ' + nextMode);
    });
    grid.appendChild(tProxy);

    const tRenew = makeEl('button', 'ptmod-gflow-cc-tile');
    tRenew.type = 'button';
    tRenew.disabled = !env.gflowFound || busy || isLoggingIn;
    const bRenew = makeEl('span', 'ptmod-gflow-badge indigo');
    bRenew.appendChild(makeSvg('sparkles', 15));
    const mRenew = makeEl('div', 'ptmod-gflow-cc-meta');
    mRenew.appendChild(makeEl('span', 'ptmod-gflow-cc-k', '静默续期'));
    mRenew.appendChild(makeEl('span', 'ptmod-gflow-cc-v', '无头刷新会话'));
    tRenew.appendChild(bRenew);
    tRenew.appendChild(mRenew);
    tRenew.addEventListener('click', () => { void doRenew(); });
    grid.appendChild(tRenew);

    const mediaList = Array.isArray(mediaItems)
      ? mediaItems
      : (Array.isArray(snapshot?.media?.items) ? snapshot.media.items : []);
    const tMedia = makeEl('button', 'ptmod-gflow-cc-tile');
    tMedia.type = 'button';
    const bMedia = makeEl('span', 'ptmod-gflow-badge purple');
    bMedia.appendChild(makeSvg('photo', 15));
    const mMedia = makeEl('div', 'ptmod-gflow-cc-meta');
    mMedia.appendChild(makeEl('span', 'ptmod-gflow-cc-k', '本地素材'));
    mMedia.appendChild(makeEl('span', 'ptmod-gflow-cc-v', mediaList.length + ' 项产物'));
    tMedia.appendChild(bMedia);
    tMedia.appendChild(mMedia);
    tMedia.addEventListener('click', () => {
      quickView = 'media';
      if (mediaItems === null) void loadQuickMedia('images');
      renderPopover();
    });
    grid.appendChild(tMedia);

    body.appendChild(grid);

    if (confirmSpend && noSpend) {
      const bar = makeEl('div', 'ptmod-gflow-cc-confirm');
      bar.appendChild(makeEl('span', 'ptmod-gflow-cc-k', '关闭只读保护？'));
      const acts = makeEl('div', 'ptmod-gflow-w-tools');
      const noB = makeEl('button', 'ptmod-gflow-btn', '取消');
      noB.type = 'button';
      noB.addEventListener('click', () => { confirmSpend = false; renderPopover(); });
      const yesB = makeEl('button', 'ptmod-gflow-btn ptmod-gflow-btn-warn', '确认允许');
      yesB.type = 'button';
      yesB.addEventListener('click', () => { void doToggleNoSpend(false); });
      acts.appendChild(noB);
      acts.appendChild(yesB);
      bar.appendChild(acts);
      body.appendChild(bar);
    }

    // 3. Anti-Clip Inline Model Accordion Pickers
    const imgList = Array.isArray(models?.image?.models) ? models.image.models : [];
    const vidList = Array.isArray(models?.video?.models) ? models.video.models : [];
    const selImg = cfg.imageModel || '';
    const selVid = cfg.videoModel || '';

    const modelGroup = makeEl('div', 'ptmod-gflow-cc-group');

    const imgTrig = makeEl('button', 'ptmod-gflow-cc-trigger');
    imgTrig.type = 'button';
    imgTrig.setAttribute('aria-expanded', String(openPicker === 'image'));
    const imgL = makeEl('div', 'ptmod-gflow-w-brand');
    const imgIco = makeEl('span', 'ptmod-gflow-badge indigo');
    imgIco.style.inlineSize = '24px';
    imgIco.style.blockSize = '24px';
    imgIco.appendChild(makeSvg('photo', 12));
    imgL.appendChild(imgIco);
    imgL.appendChild(makeEl('span', 'ptmod-gflow-cc-k', '默认生图模型'));
    const imgR = makeEl('div', 'ptmod-gflow-w-tools');
    imgR.appendChild(makeEl('span', 'ptmod-gflow-mpill', selImg || 'nano2 (默认)'));
    imgR.appendChild(makeSvg('chevron', 14, 'ptmod-gflow-chevron' + (openPicker === 'image' ? ' open' : '')));
    imgTrig.appendChild(imgL);
    imgTrig.appendChild(imgR);
    imgTrig.addEventListener('click', () => {
      openPicker = openPicker === 'image' ? '' : 'image';
      renderPopover();
    });
    modelGroup.appendChild(imgTrig);

    if (openPicker === 'image') {
      const drawer = makeEl('div', 'ptmod-gflow-cc-drawer');
      drawer.appendChild(makeQuickModelRow({
        title: '跟随 gflow 默认',
        meta: 'Nano Banana 2.1 (nano2)',
        selected: selImg === '',
        onSelect: () => { openPicker = ''; void saveQuickConfig({ imageModel: '' }, '已切为 gflow 默认生图'); },
      }));
      for (const m of imgList) {
        const val = primaryAlias(m);
        const lbl = String(m.label || m.name || val).replace(/\\s*\\(labs last showed[^)]*\\)/i, '');
        drawer.appendChild(makeQuickModelRow({
          title: lbl,
          meta: val + ' · 参考图 <= ' + (m.ref_cap ?? '?') + ' 张',
          selected: selImg === val || selImg === m.name,
          onSelect: () => { openPicker = ''; void saveQuickConfig({ imageModel: val }, '生图模型已切为 ' + val); },
        }));
      }
      modelGroup.appendChild(drawer);
    }

    const vidTrig = makeEl('button', 'ptmod-gflow-cc-trigger');
    vidTrig.type = 'button';
    vidTrig.setAttribute('aria-expanded', String(openPicker === 'video'));
    const vidL = makeEl('div', 'ptmod-gflow-w-brand');
    const vidIco = makeEl('span', 'ptmod-gflow-badge purple');
    vidIco.style.inlineSize = '24px';
    vidIco.style.blockSize = '24px';
    vidIco.appendChild(makeSvg('video', 12));
    vidL.appendChild(vidIco);
    vidL.appendChild(makeEl('span', 'ptmod-gflow-cc-k', '默认视频模型'));
    const vidR = makeEl('div', 'ptmod-gflow-w-tools');
    vidR.appendChild(makeEl('span', 'ptmod-gflow-mpill', selVid || 'Flow 默认'));
    vidR.appendChild(makeSvg('chevron', 14, 'ptmod-gflow-chevron' + (openPicker === 'video' ? ' open' : '')));
    vidTrig.appendChild(vidL);
    vidTrig.appendChild(vidR);
    vidTrig.addEventListener('click', () => {
      openPicker = openPicker === 'video' ? '' : 'video';
      renderPopover();
    });
    modelGroup.appendChild(vidTrig);

    if (openPicker === 'video') {
      const drawer = makeEl('div', 'ptmod-gflow-cc-drawer');
      drawer.appendChild(makeQuickModelRow({
        title: '跟随 Flow 默认',
        meta: 'i2v 默认 veo-lite',
        selected: selVid === '',
        onSelect: () => { openPicker = ''; void saveQuickConfig({ videoModel: '' }, '已切为 Flow 默认视频'); },
      }));
      const today = todayIso();
      for (const m of vidList) {
        const val = primaryAlias(m);
        const retired = Boolean(m.retires_on && m.retires_on <= today);
        if (retired) continue;
        const durs = Array.isArray(m.durations) && m.durations.length
          ? (m.durations.length > 4 ? m.durations[0] + '-' + m.durations[m.durations.length - 1] + 's' : m.durations.join('/') + 's')
          : '<=' + (m.max_duration ?? '?') + 's';
        drawer.appendChild(makeQuickModelRow({
          title: val,
          meta: durs + ' · 参考图 <= ' + (m.ref_cap ?? '?') + ' 张',
          selected: selVid === val || selVid === m.name,
          onSelect: () => { openPicker = ''; void saveQuickConfig({ videoModel: val }, '视频模型已切为 ' + val); },
        }));
      }
      modelGroup.appendChild(drawer);
    }

    body.appendChild(modelGroup);

    // 4. Compact Recent 3 Media Strip
    if (mediaList.length > 0) {
      const strip = makeEl('div', 'ptmod-gflow-strip3');
      for (const item of mediaList.slice(0, 3)) {
        const fp = item.local_path || item.path || '';
        const name = item.filename || (fp ? fp.split(/[\\\\/]/).pop() : '') || item.id || 'media';
        const card = makeEl('button', 'ptmod-gflow-mmini');
        card.type = 'button';
        card.title = name;
        const thumb = makeEl('div', 'ptmod-gflow-qp-thumb');
        if (fp && previewUrls.has(fp)) {
          const img = document.createElement('img');
          img.src = previewUrls.get(fp);
          img.alt = name;
          thumb.appendChild(img);
        } else {
          thumb.appendChild(makeSvg('photo', 14));
        }
        card.appendChild(thumb);
        card.appendChild(makeEl('span', 'ptmod-gflow-qp-mname', name));
        card.addEventListener('click', () => {
          quickView = 'media';
          renderPopover();
          if (fp) void loadMediaPreview(fp);
        });
        strip.appendChild(card);
      }
      body.appendChild(strip);
    }

    const noteText = quickNotice || (isLoggingIn ? login.message : '');
    if (noteText) {
      body.appendChild(makeEl('div', 'ptmod-gflow-qp-notice', noteText));
    }
  }

  function renderPopoverMedia(body) {
    const items = Array.isArray(mediaItems)
      ? mediaItems
      : (mediaKind === 'images' && Array.isArray(snapshot?.media?.items) ? snapshot.media.items : []);

    const bar = makeEl('div', 'ptmod-gflow-w-head');
    const seg = makeEl('div', 'ptmod-gflow-qp-tabs');
    const imgBtn = makeEl('button', 'ptmod-gflow-qp-tab', '图片');
    imgBtn.type = 'button';
    imgBtn.setAttribute('aria-pressed', String(mediaKind === 'images'));
    imgBtn.addEventListener('click', () => { void loadQuickMedia('images'); });
    const vidBtn = makeEl('button', 'ptmod-gflow-qp-tab', '视频');
    vidBtn.type = 'button';
    vidBtn.setAttribute('aria-pressed', String(mediaKind === 'videos'));
    vidBtn.addEventListener('click', () => { void loadQuickMedia('videos'); });
    seg.appendChild(imgBtn);
    seg.appendChild(vidBtn);
    bar.appendChild(seg);
    bar.appendChild(makeEl('span', 'ptmod-gflow-qp-notice', '共 ' + items.length + ' 项'));
    body.appendChild(bar);

    if (previewExpandedPath && previewUrls.has(previewExpandedPath)) {
      const pBox = makeEl('div', 'ptmod-gflow-qp-box');
      const pImg = document.createElement('img');
      pImg.src = previewUrls.get(previewExpandedPath);
      pImg.alt = 'Preview';
      pImg.style.maxHeight = '190px';
      pImg.style.width = '100%';
      pImg.style.objectFit = 'contain';
      pImg.style.borderRadius = '8px';
      pBox.appendChild(pImg);
      const pRow = makeEl('div', 'ptmod-gflow-w-head');
      const pName = makeEl('span', 'ptmod-gflow-qp-mname', previewExpandedPath.split(/[\\\\/]/).pop() || previewExpandedPath);
      pName.title = previewExpandedPath;
      pRow.appendChild(pName);
      const closePrev = makeEl('button', 'ptmod-gflow-btn', '收起');
      closePrev.type = 'button';
      closePrev.addEventListener('click', () => { previewExpandedPath = ''; renderPopover(); });
      pRow.appendChild(closePrev);
      pBox.appendChild(pRow);
      body.appendChild(pBox);
    }

    if (!items.length) {
      body.appendChild(makeEl('div', 'ptmod-gflow-qp-box', '当前输出目录暂无此类本地素材。'));
      return;
    }

    const grid = makeEl('div', 'ptmod-gflow-qp-media');
    for (const item of items.slice(0, 12)) {
      const fp = item.local_path || item.path || '';
      const name = item.filename || (fp ? fp.split(/[\\\\/]/).pop() : '') || item.id || 'media';
      const card = makeEl('div', 'ptmod-gflow-qp-mcard');
      const thumb = makeEl('div', 'ptmod-gflow-qp-thumb');
      if (fp && previewUrls.has(fp)) {
        const img = document.createElement('img');
        img.src = previewUrls.get(fp);
        img.alt = name;
        thumb.appendChild(img);
      } else {
        thumb.textContent = mediaKind === 'videos' ? '视频资产' : '点击预览';
      }
      card.appendChild(thumb);
      const nameEl = makeEl('div', 'ptmod-gflow-qp-mname', name);
      nameEl.title = name;
      card.appendChild(nameEl);

      const acts = makeEl('div', 'ptmod-gflow-w-tools');
      if (mediaKind === 'images' && fp) {
        const pBtn = makeEl('button', 'ptmod-gflow-btn', previewUrls.has(fp) ? '看图' : '预览');
        pBtn.type = 'button';
        pBtn.addEventListener('click', () => { void loadMediaPreview(fp); });
        acts.appendChild(pBtn);
      }
      if (fp) {
        const cBtn = makeEl('button', 'ptmod-gflow-btn', '复制');
        cBtn.type = 'button';
        cBtn.addEventListener('click', () => {
          navigator.clipboard?.writeText(fp);
          quickNotice = '已复制路径：' + name;
          renderPopover();
        });
        acts.appendChild(cBtn);
      }
      card.appendChild(acts);
      grid.appendChild(card);
    }
    body.appendChild(grid);
  }

  function renderPopover() {
    if (!popoverEl || !quickOpen) return;
    const env = snapshot?.environment || {};
    const auth = snapshot?.auth || {};
    const head = makeEl('div', 'ptmod-gflow-qp-head');
    const brand = makeEl('div', 'ptmod-gflow-qp-brand');

    if (quickView === 'media') {
      const backBtn = makeEl('button', 'ptmod-gflow-cbtn');
      backBtn.type = 'button';
      backBtn.title = '返回控制中心';
      backBtn.appendChild(makeSvg('back', 14));
      backBtn.addEventListener('click', () => { quickView = 'home'; renderPopover(); });
      brand.appendChild(backBtn);
      brand.appendChild(makeEl('span', '', '本地素材'));
    } else {
      const sq = makeEl('span', 'ptmod-gflow-squircle');
      sq.appendChild(makeSvg('brand', 13));
      brand.appendChild(sq);
      brand.appendChild(makeEl('span', '', 'Google Flow'));
      const toneClass = !env.gflowFound ? 'warn' : (auth.ok ? 'ok' : 'err');
      const toneLabel = !env.gflowFound ? '未安装' : (auth.ok ? '已登录' : '需登录');
      brand.appendChild(makeEl('span', 'ptmod-gflow-mpill ' + toneClass, toneLabel));
    }
    head.appendChild(brand);

    const actions = makeEl('div', 'ptmod-gflow-w-tools');
    const refBtn = makeEl('button', 'ptmod-gflow-cbtn');
    refBtn.type = 'button';
    refBtn.disabled = busy;
    refBtn.title = '后台无头刷新（不弹窗口）';
    refBtn.setAttribute('aria-label', '刷新 Google Flow 状态');
    refBtn.appendChild(makeSvg('refresh', 13, busy ? 'ptmod-gflow-spin' : ''));
    refBtn.addEventListener('click', () => { void refresh(true); });
    actions.appendChild(refBtn);

    const closeBtn = makeEl('button', 'ptmod-gflow-cbtn');
    closeBtn.type = 'button';
    closeBtn.title = '关闭';
    closeBtn.setAttribute('aria-label', '关闭快捷预览');
    closeBtn.appendChild(makeSvg('close', 13));
    closeBtn.addEventListener('click', () => { setPopoverOpen(false); });
    actions.appendChild(closeBtn);
    head.appendChild(actions);

    const body = makeEl('div', 'ptmod-gflow-qp-scroll');
    if (quickView === 'media') renderPopoverMedia(body);
    else renderPopoverHome(body);

    popoverEl.replaceChildren(head, body);
    positionPopover();
  }

  function renderAll() {
    renderOverviewCard();
    renderTriggerBadge();
    renderPopover();
  }

  async function refresh(withLiveProbe = false) {
    if (busy) return;
    busy = true;
    renderAll();
    try {
      const res = await callHost('overview.sync', { refresh: Boolean(withLiveProbe) });
      if (res && typeof res === 'object') {
        snapshot = res;
        if (withLiveProbe) lastSyncAt = Date.now();
        if (res.login?.status === 'running') startLoginPoll();
      }
    } catch {
      // Keep previous snapshot when host bridge is transiently busy
    } finally {
      busy = false;
      ensureMounted();
      renderAll();
    }
  }

  function onPopoverBeforeToggle(e) {
    if (e.newState === 'open') {
      quickOpen = true;
      renderPopover();
      positionPopover();
    }
  }

  function onPopoverToggle(e) {
    quickOpen = e.newState === 'open';
    if (triggerBtnEl) triggerBtnEl.setAttribute('aria-expanded', String(quickOpen));
    if (quickOpen) {
      renderPopover();
      positionPopover();
      requestAnimationFrame(positionPopover);
      if (!snapshot || Date.now() - lastSyncAt > 60000) {
        void refresh(true);
      }
    }
  }

  function onDocPointerDown(e) {
    if (!quickOpen || Object.hasOwn(HTMLElement.prototype, 'popover')) return;
    if (popoverEl?.contains(e.target) || triggerBtnEl?.contains(e.target)) return;
    setPopoverOpen(false);
  }

  function onDocKeyDown(e) {
    if (e.key === 'Escape' && quickOpen && !Object.hasOwn(HTMLElement.prototype, 'popover')) {
      setPopoverOpen(false);
    }
  }

  let quickAnchorName = '';
  let overviewAnchorName = '';
  let lastMountSig = '';
  let mountRafId = 0;

  function findTitlebarAnchor() {
    const ptQuick = document.querySelector('[data-testid="agy-titlebar-quick-trigger"]');
    if (ptQuick) {
      let cur = ptQuick;
      while (cur && cur.parentElement && cur.parentElement.childElementCount < 2) {
        cur = cur.parentElement;
      }
      const p = cur?.parentElement;
      if (p) {
        let directChild = ptQuick;
        while (directChild && directChild.parentElement !== p) directChild = directChild.parentElement;
        if (directChild && directChild.parentElement === p) {
          return { parent: p, insertBeforeEl: directChild, anchorName: 'powertools-quick' };
        }
      }
    }

    const candidates = [
      ['titlebar-more-actions', '[data-testid="titlebar-more-actions"]'],
      ['toggle-overview-panel', '[data-testid="toggle-overview-panel"]'],
      ['toggle-aux-sidebar', '[data-testid="toggle-aux-sidebar"]'],
    ];
    for (const [name, sel] of candidates) {
      const node = document.querySelector(sel);
      if (node?.parentElement) {
        return { parent: node.parentElement, insertBeforeEl: node, anchorName: name };
      }
    }

    // Generic resilient fallback: top-bar right-side action cluster with >=2 buttons
    const vw = window.innerWidth || document.documentElement.clientWidth || 1280;
    const headers = document.querySelectorAll('header, [role="banner"], [data-testid*="titlebar"]');
    for (const hdr of headers) {
      const btns = hdr.querySelectorAll('button');
      for (const btn of btns) {
        if (btn.closest('[data-agy-ext-root]')) continue;
        const rect = btn.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0 || rect.top < 0 || rect.top >= 56 || rect.right < vw * 0.55) continue;
        const p = btn.parentElement;
        if (!p || p.querySelectorAll('button').length < 2) continue;
        return { parent: p, insertBeforeEl: btn, anchorName: 'titlebar-fallback' };
      }
    }
    return null;
  }

  function findOverviewContainer() {
    const candidates = [
      ['overview-panel', '[data-testid="overview-panel"]'],
      ['overview-panel-host', '[data-testid="overview-panel-host"]'],
      ['overview-panel-host-overlay', '[data-testid="overview-panel-host-overlay"]'],
    ];
    for (const [name, sel] of candidates) {
      const node = document.querySelector(sel);
      if (!node) continue;
      const container = name === 'overview-panel' ? (node.parentElement || node) : node;
      if (container) return { container, anchorName: name };
    }
    return null;
  }

  function reportMountState() {
    const payload = {
      quickMounted: Boolean(quickMountEl?.isConnected),
      quickAnchor: quickMountEl?.isConnected ? quickAnchorName : '',
      overviewMounted: Boolean(mountEl?.isConnected),
      overviewAnchor: mountEl?.isConnected ? overviewAnchorName : '',
    };
    const sig = JSON.stringify(payload);
    if (sig === lastMountSig) return;
    lastMountSig = sig;
    callHost('overview.reportMount', payload).catch(() => {});
  }

  function ensureQuickMounted() {
    const enabled = snapshot?.config?.titlebarQuickPreview !== false;
    if (!enabled) {
      quickAnchorName = '';
      if (quickOpen) setPopoverOpen(false);
      if (quickMountEl) { quickMountEl.remove(); quickMountEl = null; triggerBtnEl = null; }
      if (popoverResizeObserver) { popoverResizeObserver.disconnect(); popoverResizeObserver = null; }
      if (popoverEl) { popoverEl.remove(); popoverEl = null; }
      return;
    }

    const found = findTitlebarAnchor();
    if (!found) {
      quickAnchorName = '';
      return;
    }
    const { parent, insertBeforeEl, anchorName } = found;
    quickAnchorName = anchorName;

    if (!quickMountEl || !quickMountEl.isConnected || quickMountEl.parentElement !== parent) {
      if (quickMountEl) quickMountEl.remove();
      quickMountEl = document.createElement('span');
      quickMountEl.setAttribute('data-agy-ext-root', QUICK_EXT_ID);

      triggerBtnEl = document.createElement('button');
      triggerBtnEl.type = 'button';
      triggerBtnEl.className = 'ptmod-gflow-qp-trigger';
      triggerBtnEl.setAttribute('data-testid', 'ptmod-gflow-quick-trigger');
      triggerBtnEl.setAttribute('aria-label', 'Google Flow 快捷预览');
      triggerBtnEl.setAttribute('aria-expanded', String(quickOpen));
      triggerBtnEl.title = 'Google Flow 快捷预览';
      triggerBtnEl.setAttribute('popovertarget', POPOVER_ID);
      triggerBtnEl.appendChild(makeSvg('brand', 16));

      const dot = document.createElement('span');
      dot.className = 'ptmod-gflow-qp-dot';
      dot.setAttribute('data-tone', resolveTone());
      dot.setAttribute('aria-hidden', 'true');
      triggerBtnEl.appendChild(dot);

      if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
        triggerBtnEl.addEventListener('click', (ev) => {
          ev.stopPropagation();
          setPopoverOpen(!quickOpen);
        });
      }

      quickMountEl.appendChild(triggerBtnEl);
      parent.insertBefore(quickMountEl, insertBeforeEl);
    }

    if (!popoverEl || !popoverEl.isConnected) {
      if (popoverResizeObserver) { popoverResizeObserver.disconnect(); popoverResizeObserver = null; }
      if (popoverEl) popoverEl.remove();
      popoverEl = document.createElement('div');
      popoverEl.id = POPOVER_ID;
      popoverEl.className = 'ptmod-gflow-qp-pop';
      popoverEl.setAttribute('popover', 'auto');
      popoverEl.setAttribute('role', 'dialog');
      popoverEl.setAttribute('aria-label', 'Google Flow 控制中心');
      popoverEl.setAttribute('data-testid', 'ptmod-gflow-quick-popover');
      popoverEl.addEventListener('beforetoggle', onPopoverBeforeToggle);
      popoverEl.addEventListener('toggle', onPopoverToggle);
      document.body.appendChild(popoverEl);
      if (typeof ResizeObserver === 'function') {
        popoverResizeObserver = new ResizeObserver(() => {
          if (quickOpen) positionPopover();
        });
        popoverResizeObserver.observe(popoverEl);
      }
    }
  }

  function ensureMounted() {
    ensureStyles();
    ensureQuickMounted();

    const overviewEnabled = Boolean(snapshot?.config?.overviewEmbedEnabled);
    if (!overviewEnabled) {
      overviewAnchorName = '';
      if (mountEl) {
        mountEl.remove();
        mountEl = null;
      }
      reportMountState();
      return;
    }

    const foundOv = findOverviewContainer();
    if (!foundOv) {
      overviewAnchorName = '';
      reportMountState();
      return;
    }
    const { container, anchorName } = foundOv;
    overviewAnchorName = anchorName;

    if (!mountEl || !mountEl.isConnected || mountEl.parentElement !== container) {
      if (mountEl) mountEl.remove();
      mountEl = document.createElement('div');
      mountEl.setAttribute('data-agy-ext-root', EXT_ID);
      mountEl.className = 'ptmod-gflow-overview-root block w-full shrink-0';
      container.appendChild(mountEl);
      renderOverviewCard();
    }
    reportMountState();
  }

  function scheduleEnsureMounted() {
    if (mountRafId) return;
    mountRafId = requestAnimationFrame(() => {
      mountRafId = 0;
      ensureMounted();
    });
  }

  const observer = new MutationObserver(() => scheduleEnsureMounted());
  observer.observe(document.body, { childList: true, subtree: true });
  document.addEventListener('pointerdown', onDocPointerDown);
  document.addEventListener('keydown', onDocKeyDown);
  document.addEventListener('visibilitychange', scheduleEnsureMounted);
  window.addEventListener('popstate', scheduleEnsureMounted);
  window.addEventListener('hashchange', scheduleEnsureMounted);
  window.addEventListener('resize', positionPopover);
  ensureMounted();
  void refresh(false);

  const mountWatchTimer = setInterval(() => {
    ensureMounted();
  }, 3000);

  const timer = setInterval(() => {
    ensureMounted();
    void refresh(false);
  }, 60000);

  globalThis.__ptmodGflowOverview = {
    version: ${JSON.stringify(version)},
    active: true,
    refresh: () => void refresh(true),
    dispose() {
      this.active = false;
      observer.disconnect();
      if (mountRafId) { cancelAnimationFrame(mountRafId); mountRafId = 0; }
      clearInterval(mountWatchTimer);
      clearInterval(timer);
      stopLoginPoll();
      document.removeEventListener('pointerdown', onDocPointerDown);
      document.removeEventListener('keydown', onDocKeyDown);
      document.removeEventListener('visibilitychange', scheduleEnsureMounted);
      window.removeEventListener('popstate', scheduleEnsureMounted);
      window.removeEventListener('hashchange', scheduleEnsureMounted);
      window.removeEventListener('resize', positionPopover);
      if (popoverResizeObserver) { popoverResizeObserver.disconnect(); popoverResizeObserver = null; }
      for (const p of pending.values()) clearTimeout(p.timer);
      pending.clear();
      if (mountEl) { mountEl.remove(); mountEl = null; }
      if (quickMountEl) { quickMountEl.remove(); quickMountEl = null; }
      if (popoverEl) { popoverEl.remove(); popoverEl = null; }
      const styleNode = document.getElementById(STYLE_ID);
      if (styleNode) styleNode.remove();
    },
  };
})();`;
}

export function startNativeOverviewIntegration(handlers) {
  const portFile = getDevToolsPortFile();
  const clients = new Map();
  const verifiedFallbackIds = new Set();
  let lastPort = 0;
  let mountState = { quickMounted: false, quickAnchor: '', overviewMounted: false, overviewAnchor: '' };
  let polling = false;
  let stopped = false;

  async function probeDomSignature(target) {
    let client;
    try {
      client = await connectCdp(target.webSocketDebuggerUrl);
      await client.send('Runtime.enable');
      const evalRes = await client.send('Runtime.evaluate', {
        expression: `Boolean(document.querySelector('[data-testid="overview-panel"],[data-testid="overview-panel-host"],[data-testid="titlebar-more-actions"],[data-testid="agy-titlebar-quick-trigger"],[data-testid="toggle-overview-panel"],[data-testid="toggle-aux-sidebar"]'))`,
        returnByValue: true,
      });
      return Boolean(evalRes?.result?.value);
    } catch {
      return false;
    } finally {
      try { client?.socket?.close(); } catch {}
    }
  }

  async function attach(target) {
    const origin = new URL(target.url).origin;
    const client = await connectCdp(target.webSocketDebuggerUrl);
    const contexts = new Set();
    const tree = await client.send('Page.getFrameTree');
    const mainFrame = tree.frameTree?.frame?.id;

    clients.set(target.id, client);
    client.socket.addEventListener('close', () => {
      if (clients.get(target.id) === client) clients.delete(target.id);
    });

    client.onEvent(async (event) => {
      if (event.method === 'Runtime.executionContextCreated') {
        const ctx = event.params.context;
        if (ctx.origin === origin && ctx.auxData?.isDefault && ctx.auxData.frameId === mainFrame) {
          contexts.add(ctx.id);
        }
        return;
      }
      if (event.method === 'Runtime.executionContextDestroyed') {
        contexts.delete(event.params.executionContextId);
        return;
      }
      if (event.method === 'Runtime.bindingCalled' && event.params.name === '__ptmodGflowInvoke') {
        let req;
        try { req = JSON.parse(event.params.payload); } catch { return; }
        let reply;
        try {
          if (req.method === 'overview.reportMount') {
            const p = req.params || {};
            mountState = {
              quickMounted: Boolean(p.quickMounted),
              quickAnchor: typeof p.quickAnchor === 'string' ? p.quickAnchor : '',
              overviewMounted: Boolean(p.overviewMounted),
              overviewAnchor: typeof p.overviewAnchor === 'string' ? p.overviewAnchor : '',
            };
            reply = { ok: true };
          } else {
            const fn = handlers?.[req.method];
            reply = typeof fn === 'function'
              ? await fn(req.params || {})
              : { __bridgeError: `Unknown method: ${req.method}` };
          }
        } catch (err) {
          reply = { __bridgeError: err?.message || String(err) };
        }
        const expr = `globalThis.__ptmodGflowReceive?.(${JSON.stringify(req.id)}, ${JSON.stringify(reply ?? null)})`;
        for (const ctxId of [...contexts]) {
          client.send('Runtime.evaluate', { expression: expr, contextId: ctxId }).catch(() => {});
        }
      }
    });

    await client.send('Runtime.enable');
    await client.send('Page.enable');
    await client.send('Runtime.addBinding', { name: '__ptmodGflowInvoke' });
    const script = buildInjectedScript(origin);
    await client.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
    await client.send('Runtime.evaluate', { expression: script });
  }

  async function poll() {
    if (stopped || polling) return;
    polling = true;
    try {
      if (!fs.existsSync(portFile)) {
        lastPort = 0;
        mountState = { quickMounted: false, quickAnchor: '', overviewMounted: false, overviewAnchor: '' };
        return;
      }
      const port = Number(fs.readFileSync(portFile, 'utf8').split(/\r?\n/)[0]);
      if (!Number.isInteger(port) || port < 1 || port > 65535) return;

      if (lastPort && port !== lastPort) {
        for (const [id, client] of clients) {
          clients.delete(id);
          try { client.socket.close(); } catch {}
        }
        verifiedFallbackIds.clear();
        mountState = { quickMounted: false, quickAnchor: '', overviewMounted: false, overviewAnchor: '' };
      }
      lastPort = port;

      const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1500) });
      if (!res.ok) return;
      const list = await res.json();
      if (!Array.isArray(list)) return;

      let matchedTargets = list.filter((t) => isHubTarget(t) || verifiedFallbackIds.has(t.id));

      // Fallback discovery when Antigravity changes Hub URL routes/titles
      if (matchedTargets.length === 0) {
        for (const candidate of list) {
          if (!isLoopbackHubPage(candidate)) continue;
          if (await probeDomSignature(candidate)) {
            verifiedFallbackIds.add(candidate.id);
            matchedTargets.push(candidate);
          }
        }
      }

      const activeIds = new Set();
      for (const target of matchedTargets) {
        activeIds.add(target.id);
        if (!clients.has(target.id)) {
          await attach(target).catch(() => {});
        }
      }
      for (const [id, client] of clients) {
        if (!activeIds.has(id)) {
          clients.delete(id);
          verifiedFallbackIds.delete(id);
          try { client.socket.close(); } catch {}
        }
      }
      if (clients.size === 0) {
        mountState = { quickMounted: false, quickAnchor: '', overviewMounted: false, overviewAnchor: '' };
      }
    } catch {
      // Transient CDP unavailability is expected during window restarts
    } finally {
      polling = false;
    }
  }

  const timer = setInterval(() => { void poll(); }, 2500);
  timer.unref?.();
  void poll();

  return {
    getStats() {
      return {
        portFound: fs.existsSync(portFile),
        port: lastPort || 0,
        attachedCount: clients.size,
        ...mountState,
      };
    },
    async stop() {
      stopped = true;
      clearInterval(timer);
      const tasks = [];
      for (const [id, client] of clients) {
        clients.delete(id);
        tasks.push(
          client.send('Runtime.evaluate', { expression: 'globalThis.__ptmodGflowOverview?.dispose?.()' })
            .catch(() => {})
            .finally(() => {
              try { client.socket.close(); } catch {}
            })
        );
      }
      await Promise.allSettled(tasks);
    },
  };
}
