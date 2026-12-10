#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const RELEASE_ENTRIES = [
  'LICENSE',
  'README.md',
  'CHANGELOG.md',
  'plugin.json',
  'mcp_config.json',
  'registry-entry.json',
  'assets',
  'sidecars',
  'skills',
  'scripts',
];

function copyClean(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.isSymbolicLink()) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) copyClean(srcPath, destPath);
    else if (entry.isFile()) fs.copyFileSync(srcPath, destPath);
  }
}

function createZip(stageDir, archiveName, distDir) {
  const zipPath = path.join(distDir, archiveName);
  if (fs.existsSync(zipPath)) fs.rmSync(zipPath, { force: true });

  if (process.platform === 'win32') {
    const psCmd = `Compress-Archive -Path '${stageDir.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`;
    const res = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], {
      windowsHide: true,
      encoding: 'utf8',
    });
    if (res.status !== 0) {
      throw new Error(`Compress-Archive failed: ${res.stderr || res.stdout || res.status}`);
    }
    return zipPath;
  }

  const res = spawnSync('zip', ['-qr', zipPath, '.'], {
    cwd: stageDir,
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    throw new Error(`zip failed: ${res.stderr || res.stdout || res.status}`);
  }
  return zipPath;
}

export function packRelease() {
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin.json'), 'utf8'));
  const version = manifest.version || '0.0.0';
  const slug = `${manifest.name}-v${version}`;
  const distDir = path.join(REPO_ROOT, 'dist');
  const stageDir = path.join(distDir, slug);

  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  for (const rel of RELEASE_ENTRIES) {
    const src = path.join(REPO_ROOT, rel);
    if (!fs.existsSync(src)) continue;
    const dest = path.join(stageDir, rel);
    if (fs.lstatSync(src).isDirectory()) copyClean(src, dest);
    else fs.copyFileSync(src, dest);
  }

  const archiveName = `${slug}.zip`;
  const zipPath = createZip(stageDir, archiveName, distDir);
  const hash = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex');
  const shaPath = `${zipPath}.sha256`;
  fs.writeFileSync(shaPath, `${hash}  ${archiveName}\n`, 'utf8');

  console.log(`[pack] Created ${zipPath}`);
  console.log(`[pack] SHA256: ${hash}`);
  return { zipPath, shaPath, hash, version };
}

const isEntrypoint = Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  try {
    packRelease();
  } catch (err) {
    console.error(`[pack] ERROR: ${err?.message || err}`);
    process.exit(1);
  }
}
