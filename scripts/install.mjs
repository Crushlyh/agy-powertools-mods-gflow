#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MOD_ID = 'agy-powertools-mods-gflow';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const RUNTIME_ENTRIES = [
  'LICENSE',
  'README.md',
  'plugin.json',
  'mcp_config.json',
  'assets',
  'sidecars',
  'skills',
];

function parseArgs(argv) {
  let pluginsDir = path.join(os.homedir(), '.gemini', 'config', 'plugins');
  let uninstall = false;
  let dryRun = false;
  let keepData = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--uninstall') uninstall = true;
    else if (arg === '--dry-run') dryRun = true;
    else if (arg === '--keep-data') keepData = true;
    else if (arg === '--plugins-dir') {
      const next = argv[i + 1];
      if (!next) throw new Error('--plugins-dir requires a path');
      pluginsDir = path.resolve(next);
      i += 1;
    } else if (arg.startsWith('--plugins-dir=')) {
      pluginsDir = path.resolve(arg.slice('--plugins-dir='.length));
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return { pluginsDir, uninstall, dryRun, keepData };
}

function copyDirClean(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.isSymbolicLink()) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirClean(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function revertSelfOwnedShortcuts(dataDir) {
  const cfgPath = path.join(dataDir, 'config.json');
  if (!fs.existsSync(cfgPath)) return;
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (!cfg?.overviewEmbedEnabled || !Array.isArray(cfg.overviewPatchedBySelf) || cfg.overviewPatchedBySelf.length === 0) {
      return;
    }
    if (process.platform === 'win32') {
      const psScript = `
$paths = ConvertFrom-Json $env:GFLOW_LNK_ALLOW
$shell = New-Object -ComObject WScript.Shell
foreach ($p in @($paths)) {
  if (-not $p -or -not (Test-Path -LiteralPath $p)) { continue }
  try {
    $sc = $shell.CreateShortcut($p)
    $args = [string]$sc.Arguments
    if ($args -match '(^|\\s)--remote-debugging-port=0(\\s|$)') {
      $next = [Regex]::Replace($args, '(^|\\s+)--remote-debugging-port=0(?=\\s|$)', ' ')
      $sc.Arguments = [Regex]::Replace($next, '\\s{2,}', ' ').Trim()
      $sc.Save()
    }
  } catch {}
}`;
      spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
        env: { ...process.env, GFLOW_LNK_ALLOW: JSON.stringify(cfg.overviewPatchedBySelf) },
        windowsHide: true,
        timeout: 15_000,
      });
    }
  } catch {}
}

export function runInstall(argv = process.argv.slice(2)) {
  const opts = parseArgs(argv);
  const targetDir = path.join(opts.pluginsDir, MOD_ID);
  const dataDir = path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', MOD_ID);

  if (path.basename(targetDir) === 'agy-powertools') {
    throw new Error('Refusing to touch agy-powertools core directory.');
  }

  if (opts.uninstall) {
    console.log(`[install] Uninstall plugin dir: ${targetDir}`);
    if (!opts.keepData) console.log(`[install] Remove data dir: ${dataDir}`);
    if (opts.dryRun) {
      console.log('[install] Dry run enabled; no files removed.');
      return { ok: true, dryRun: true, targetDir };
    }
    revertSelfOwnedShortcuts(dataDir);
    if (fs.existsSync(targetDir)) {
      fs.rmSync(targetDir, { recursive: true, force: true });
      console.log(`[install] Removed ${targetDir}`);
    }
    if (!opts.keepData && fs.existsSync(dataDir)) {
      fs.rmSync(dataDir, { recursive: true, force: true });
      console.log(`[install] Removed ${dataDir}`);
    }
    console.log('[install] Uninstall complete. Restart Antigravity to unload MCP/Sidecar.');
    return { ok: true, dryRun: false, targetDir };
  }

  const manifestPath = path.join(REPO_ROOT, 'plugin.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.name !== MOD_ID) {
    throw new Error(`Unexpected plugin.json name: ${manifest.name}`);
  }

  console.log(`[install] Source: ${REPO_ROOT}`);
  console.log(`[install] Target: ${targetDir}`);
  if (opts.dryRun) {
    console.log('[install] Dry run enabled; no files written.');
    return { ok: true, dryRun: true, targetDir, version: manifest.version };
  }

  fs.mkdirSync(opts.pluginsDir, { recursive: true });
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });

  for (const rel of RUNTIME_ENTRIES) {
    const src = path.join(REPO_ROOT, rel);
    const dest = path.join(targetDir, rel);
    const st = fs.lstatSync(src);
    if (st.isDirectory()) copyDirClean(src, dest);
    else if (st.isFile()) fs.copyFileSync(src, dest);
  }

  console.log(`[install] Installed ${MOD_ID} v${manifest.version} side-by-side in ${targetDir}`);
  console.log('[install] Next: Restart Antigravity (do not force-kill running sessions) and enable the plugin under Extensions / Powertools.');
  return { ok: true, dryRun: false, targetDir, version: manifest.version };
}

const isEntrypoint = Boolean(process.argv[1]) &&
  import.meta.url === `file:///${path.resolve(process.argv[1]).replace(/\\/g, '/')}`;

if (isEntrypoint || (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try {
    runInstall();
  } catch (err) {
    console.error(`[install] ERROR: ${err?.message || err}`);
    process.exit(1);
  }
}
