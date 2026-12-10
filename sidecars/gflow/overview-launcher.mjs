import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const DEBUG_FLAG = '--remote-debugging-port=0';
const HAS_DEBUG_RE = /(?:^|\s)--remote-debugging-port(?:=\S+|\s+\d+|\b)/;
const STRIP_DEBUG_RE = /(?:^|\s+)--remote-debugging-port=0(?=\s|$)/g;

export function injectDebugArg(args = '') {
  const trimmed = String(args || '').trim();
  if (HAS_DEBUG_RE.test(trimmed)) return trimmed;
  return trimmed ? `${trimmed} ${DEBUG_FLAG}` : DEBUG_FLAG;
}

export function removeDebugArg(args = '') {
  return String(args || '')
    .replace(STRIP_DEBUG_RE, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function patchDesktopEntry(content) {
  let changed = false;
  const lines = String(content || '')
    .split(/\r?\n/)
    .map((line) => {
      if (!/^Exec\s*=/.test(line) || HAS_DEBUG_RE.test(line)) return line;
      const eq = line.indexOf('=');
      const prefix = line.slice(0, eq + 1);
      const cmd = line.slice(eq + 1).trim();
      if (!/antigravity/i.test(cmd)) return line;
      const match = cmd.match(/^("[^"]+"|\S+)([\s\S]*)$/);
      if (!match) return line;
      changed = true;
      const rest = match[2].trim();
      return `${prefix}${match[1]} ${DEBUG_FLAG}${rest ? ` ${rest}` : ''}`;
    });
  return { content: lines.join('\n'), changed };
}

export function unpatchDesktopEntry(content) {
  let changed = false;
  const lines = String(content || '')
    .split(/\r?\n/)
    .map((line) => {
      if (!/^Exec\s*=/.test(line) || !line.includes(DEBUG_FLAG)) return line;
      const next = line
        .replace(STRIP_DEBUG_RE, ' ')
        .replace(/^(Exec\s*=\s*)/, '$1')
        .replace(/\s{2,}/g, ' ')
        .trimEnd();
      if (next !== line) changed = true;
      return next;
    });
  return { content: lines.join('\n'), changed };
}

function containsFoldedBytes(buf, lowerAsciiToken, stride = 1) {
  const len = lowerAsciiToken.length;
  if (!len || buf.length < len * stride) return false;
  const maxStart = buf.length - len * stride;
  for (let i = 0; i <= maxStart; i++) {
    let ok = true;
    for (let j = 0; j < len; j++) {
      const idx = i + j * stride;
      if (stride === 2 && buf[idx + 1] !== 0) {
        ok = false;
        break;
      }
      let byte = buf[idx];
      if (byte >= 65 && byte <= 90) byte += 32;
      if (byte !== lowerAsciiToken.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function readShortcutHead(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const chunk = Buffer.allocUnsafe(128 * 1024);
      const n = fs.readSync(fd, chunk, 0, chunk.length, 0);
      return chunk.subarray(0, n);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

function hasToken(buf, token) {
  if (!buf) return false;
  return containsFoldedBytes(buf, token, 1) || containsFoldedBytes(buf, token, 2);
}

function isCandidateWindowsShortcut(filePath) {
  const name = path.basename(filePath);
  if (/powertools/i.test(name)) return false;
  const buf = readShortcutHead(filePath);
  if (!buf) return /antigravity/i.test(name);
  if (hasToken(buf, 'agy-powertools-direct-launcher') || hasToken(buf, 'launch-windows.mjs')) {
    return false;
  }
  return /antigravity/i.test(name) || hasToken(buf, 'antigravity.exe');
}

function collectLnkFilesInDir(dir, out) {
  if (!dir || !fs.existsSync(dir)) return;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isFile() && /\.lnk$/i.test(entry.name)) {
        out.add(full);
      } else if (entry.isDirectory() && /^antigravity$/i.test(entry.name)) {
        try {
          for (const sub of fs.readdirSync(full, { withFileTypes: true })) {
            if (sub.isFile() && /\.lnk$/i.test(sub.name)) {
              out.add(path.join(full, sub.name));
            }
          }
        } catch {}
      }
    }
  } catch {}
}

async function runPowerShellJson(script, envVars = {}) {
  const { stdout } = await execFileAsync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      env: { ...process.env, ...envVars },
      windowsHide: true,
      timeout: 20_000,
    }
  );
  const text = String(stdout || '').trim();
  if (!text) return null;
  return JSON.parse(text);
}

async function listWindowsShortcutCandidates() {
  const home = os.homedir();
  const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
  const dirs = new Set([
    path.join(home, 'Desktop'),
    path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(appData, 'Microsoft', 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar'),
  ]);
  if (process.env.OneDrive) dirs.add(path.join(process.env.OneDrive, 'Desktop'));
  if (process.env.OneDriveCommercial) dirs.add(path.join(process.env.OneDriveCommercial, 'Desktop'));

  const found = new Set();
  for (const d of dirs) collectLnkFilesInDir(d, found);
  return [...found].filter(isCandidateWindowsShortcut);
}

function normalizePathKey(filePath) {
  const resolved = path.resolve(String(filePath || ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function inspectOrMutateWindowsShortcuts(mode = 'inspect', { onlyPaths = null } = {}) {
  const candidates = await listWindowsShortcutCandidates();
  if (candidates.length === 0) {
    return { shortcutCount: 0, patchedCount: 0, changedCount: 0, changedPaths: [], files: [] };
  }

  const allowedSet = Array.isArray(onlyPaths) ? new Set(onlyPaths.map(normalizePathKey)) : null;
  const effectiveMode = mode === 'disable' && allowedSet && allowedSet.size === 0 ? 'inspect' : mode;
  const allowedList = allowedSet ? [...allowedSet] : [];

  const psScript = `
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$paths = ConvertFrom-Json $env:GFLOW_LNK_PATHS
$mode = $env:GFLOW_LNK_MODE
$useAllow = $env:GFLOW_LNK_USE_ALLOW -eq '1'
$allowArr = if ($useAllow) { @(ConvertFrom-Json $env:GFLOW_LNK_ALLOW) } else { @() }
$flag = '${DEBUG_FLAG}'
$shell = New-Object -ComObject WScript.Shell
$results = @()
foreach ($p in @($paths)) {
  if (-not $p -or -not (Test-Path -LiteralPath $p)) { continue }
  try {
    $sc = $shell.CreateShortcut($p)
    $target = [string]$sc.TargetPath
    if ($target -notmatch '(?i)\\\\antigravity\\.exe$') { continue }
    $args = [string]$sc.Arguments
    $hasAny = $args -match '(^|\\s)--remote-debugging-port(=\\S+|\\s+\\d+|\\b)'
    $hasZero = $args -match '(^|\\s)--remote-debugging-port=0(\\s|$)'
    $changed = $false
    $normPath = [System.IO.Path]::GetFullPath($p).ToLowerInvariant()
    $canDisable = (-not $useAllow) -or ($allowArr -contains $normPath)
    if ($mode -eq 'enable' -and -not $hasAny) {
      $trimmed = $args.Trim()
      $sc.Arguments = if ($trimmed) { "$trimmed $flag" } else { $flag }
      $sc.Save()
      $changed = $true
      $hasAny = $true
    } elseif ($mode -eq 'disable' -and $hasZero -and $canDisable) {
      $next = [Regex]::Replace($args, '(^|\\s+)--remote-debugging-port=0(?=\\s|$)', ' ')
      $next = [Regex]::Replace($next, '\\s{2,}', ' ').Trim()
      $sc.Arguments = $next
      $sc.Save()
      $changed = $true
      $hasAny = $next -match '(^|\\s)--remote-debugging-port(=\\S+|\\s+\\d+|\\b)'
    }
    $results += [PSCustomObject]@{
      path = $p
      hasDebug = [bool]$hasAny
      changed = [bool]$changed
    }
  } catch {}
}
ConvertTo-Json -InputObject @($results) -Compress
`;

  const items =
    (await runPowerShellJson(psScript, {
      GFLOW_LNK_PATHS: JSON.stringify(candidates),
      GFLOW_LNK_MODE: effectiveMode,
      GFLOW_LNK_USE_ALLOW: allowedSet ? '1' : '0',
      GFLOW_LNK_ALLOW: JSON.stringify(allowedList),
    })) || [];
  const list = Array.isArray(items) ? items : [items];
  const files = list.filter((it) => it && typeof it.path === 'string');
  const changedPaths = files.filter((it) => it.changed).map((it) => it.path);
  return {
    shortcutCount: files.length,
    patchedCount: files.filter((it) => it.hasDebug).length,
    changedCount: changedPaths.length,
    changedPaths,
    files,
  };
}

function listLinuxDesktopFiles() {
  const home = os.homedir();
  const dirs = [
    path.join(home, '.local', 'share', 'applications'),
    path.join(home, 'Desktop'),
  ];
  const out = [];
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (!entry.isFile() || !entry.name.endsWith('.desktop')) continue;
        if (/powertools/i.test(entry.name)) continue;
        const full = path.join(dir, entry.name);
        try {
          const text = fs.readFileSync(full, 'utf8');
          if (/antigravity/i.test(entry.name) || /^Exec\s*=.*antigravity/im.test(text)) {
            out.push({ path: full, text });
          }
        } catch {}
      }
    } catch {}
  }
  return out;
}

function inspectOrMutateLinuxDesktopEntries(mode = 'inspect', { onlyPaths = null } = {}) {
  const entries = listLinuxDesktopFiles();
  const allowedSet = Array.isArray(onlyPaths) ? new Set(onlyPaths.map(normalizePathKey)) : null;
  const files = [];
  const changedPaths = [];

  for (const item of entries) {
    let text = item.text;
    let changed = false;
    const canDisable = !allowedSet || allowedSet.has(normalizePathKey(item.path));
    if (mode === 'enable') {
      const res = patchDesktopEntry(text);
      if (res.changed) {
        fs.writeFileSync(item.path, res.content, 'utf8');
        text = res.content;
        changed = true;
      }
    } else if (mode === 'disable' && canDisable) {
      const res = unpatchDesktopEntry(text);
      if (res.changed) {
        fs.writeFileSync(item.path, res.content, 'utf8');
        text = res.content;
        changed = true;
      }
    }
    const hasDebug = /^Exec\s*=.*--remote-debugging-port/m.test(text);
    files.push({ path: item.path, hasDebug, changed });
    if (changed) changedPaths.push(item.path);
  }

  return {
    shortcutCount: files.length,
    patchedCount: files.filter((it) => it.hasDebug).length,
    changedCount: changedPaths.length,
    changedPaths,
    files,
  };
}

export async function inspectOverviewShortcuts() {
  if (process.platform === 'win32') {
    const res = await inspectOrMutateWindowsShortcuts('inspect');
    return { supported: true, platform: 'win32', ...res, manualCommand: '' };
  }
  if (process.platform === 'linux') {
    const res = inspectOrMutateLinuxDesktopEntries('inspect');
    return { supported: true, platform: 'linux', ...res, manualCommand: '' };
  }
  return {
    supported: false,
    platform: process.platform,
    shortcutCount: 0,
    patchedCount: 0,
    changedCount: 0,
    changedPaths: [],
    files: [],
    manualCommand: 'open -a Antigravity --args --remote-debugging-port=0',
  };
}

export async function setOverviewShortcutsEnabled(enabled, { onlyPaths = null } = {}) {
  const mode = enabled ? 'enable' : 'disable';
  if (process.platform === 'win32') {
    const res = await inspectOrMutateWindowsShortcuts(mode, { onlyPaths });
    return { ok: true, supported: true, platform: 'win32', ...res, manualCommand: '' };
  }
  if (process.platform === 'linux') {
    const res = inspectOrMutateLinuxDesktopEntries(mode, { onlyPaths });
    return { ok: true, supported: true, platform: 'linux', ...res, manualCommand: '' };
  }
  return {
    ok: false,
    supported: false,
    platform: process.platform,
    shortcutCount: 0,
    patchedCount: 0,
    changedCount: 0,
    changedPaths: [],
    files: [],
    manualCommand: 'open -a Antigravity --args --remote-debugging-port=0',
  };
}
