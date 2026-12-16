import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInstall } from '../scripts/install.mjs';
import { buildInjectedScript, isHubTarget, isLoopbackHubPage } from '../sidecars/gflow/native-overview.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const POWERTOOLS_MODS_LIB = path.join(
  os.homedir(),
  '.gemini',
  'config',
  'plugins',
  'agy-powertools',
  'lib',
  'companion-mods.mjs'
);

test('plugin.json meets Agy Powertools companion constraints', () => {
  const manifestPath = path.join(REPO_ROOT, 'plugin.json');
  const st = fs.lstatSync(manifestPath);
  assert.equal(st.isSymbolicLink(), false);
  assert.equal(st.isFile(), true);
  assert.ok(st.size <= 32 * 1024, 'plugin.json must be <= 32 KiB');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.match(manifest.name, /^agy-powertools-mods-[a-z0-9][a-z0-9-]{0,47}$/);
  assert.equal(manifest.name, 'agy-powertools-mods-gflow');
  assert.ok(manifest.displayName && manifest.version && manifest.description);
  assert.equal(manifest.author, 'Crushlyh');
});

test('sidecar.json sets NODE_USE_ENV_PROXY=0 and valid web UI config', () => {
  const scPath = path.join(REPO_ROOT, 'sidecars', 'gflow', 'sidecar.json');
  const sc = JSON.parse(fs.readFileSync(scPath, 'utf8'));
  assert.equal(sc.command, 'node');
  assert.deepEqual(sc.args, ['main.mjs']);
  assert.equal(sc.env?.NODE_USE_ENV_PROXY, '0');
  assert.equal(sc.has_web_ui, true);
  assert.ok(Array.isArray(sc.ui_config?.views) && sc.ui_config.views.length === 1);
});

test('registry-entry.json passes schema and Powertools validateRegistryEntry', async () => {
  const entryPath = path.join(REPO_ROOT, 'registry-entry.json');
  const entry = JSON.parse(fs.readFileSync(entryPath, 'utf8'));
  assert.match(entry.id, /^agy-powertools-mods-[a-z0-9][a-z0-9-]{0,47}$/);
  assert.equal(entry.author, 'Crushlyh');
  assert.equal(entry.repoUrl, 'https://github.com/Crushlyh/agy-powertools-mods-gflow');
  assert.equal(entry.releasesUrl, 'https://github.com/Crushlyh/agy-powertools-mods-gflow/releases');
  assert.equal(entry.legacyCompatible, false);
  assert.ok(entry.summary['zh-CN'] && entry.summary.en);
  assert.ok(entry.summary['zh-CN'].length <= 320 && entry.summary.en.length <= 320);
  assert.ok(entry.riskNote['zh-CN'] && entry.riskNote.en);
  assert.ok(entry.riskNote['zh-CN'].length <= 360 && entry.riskNote.en.length <= 360);

  if (fs.existsSync(POWERTOOLS_MODS_LIB)) {
    const mod = await import(pathToFileURL(POWERTOOLS_MODS_LIB).href);
    const validated = mod.validateRegistryEntry(entry);
    assert.ok(validated, 'Powertools validateRegistryEntry should accept registry-entry.json');
    assert.equal(validated.id, 'agy-powertools-mods-gflow');
  }
});

test('sidecar files obey security rules (no innerHTML/eval/shell:true/app.asar; has data-agy-ext-root)', () => {
  const sidecarDir = path.join(REPO_ROOT, 'sidecars', 'gflow');
  const files = fs.readdirSync(sidecarDir).map((f) => path.join(sidecarDir, f));
  const forbiddenPatterns = [
    /\.innerHTML\b/,
    /\.outerHTML\b/,
    /insertAdjacentHTML\b/,
    /document\.write\b/,
    /\beval\s*\(/,
    /\bnew\s+Function\b/,
    /app\.asar/i,
    /shell\s*:\s*true/,
  ];

  for (const file of files) {
    if (!fs.statSync(file).isFile()) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const pat of forbiddenPatterns) {
      assert.equal(pat.test(text), false, `${path.basename(file)} matched forbidden pattern ${pat}`);
    }
    if (path.basename(file) !== 'main.mjs') {
      assert.equal(/from\s+['"]sidecar_sdk['"]/.test(text), false, `${path.basename(file)} must not import sidecar_sdk`);
    }
  }

  const overviewCode = fs.readFileSync(path.join(sidecarDir, 'native-overview.mjs'), 'utf8');
  assert.match(overviewCode, /data-agy-ext-root/);
});

test('sidecar index.html and native-overview injected script meet v0.4.0 UI & positioning invariants', () => {
  const htmlPath = path.join(REPO_ROOT, 'sidecars', 'gflow', 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.equal(/<select\b/i.test(html), false, 'index.html must not use native <select>');
  assert.equal(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(html), false, 'index.html must not contain emoji icons');

  const ids = new Set();
  for (const m of html.matchAll(/\bid="([^"]+)"/g)) {
    assert.equal(ids.has(m[1]), false, `Duplicate HTML id: ${m[1]}`);
    ids.add(m[1]);
  }
  const modMatch = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert.ok(modMatch, 'index.html must contain module script');
  const modCode = modMatch[1];
  for (const ref of modCode.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)) {
    assert.equal(ids.has(ref[1]), true, `Missing HTML id referenced by script: ${ref[1]}`);
  }
  const tmpScript = path.join(os.tmpdir(), `agy-gflow-inline-${process.pid}.mjs`);
  fs.writeFileSync(tmpScript, modCode, 'utf8');
  try {
    const check = spawnSync(process.execPath, ['--check', tmpScript], { encoding: 'utf8', windowsHide: true });
    assert.equal(check.status, 0, `Inline module syntax error: ${check.stderr}`);
  } finally {
    fs.rmSync(tmpScript, { force: true });
  }

  const injected = buildInjectedScript('https://127.0.0.1:443');
  new vm.Script(injected, { filename: 'injected-overview.js' });
  assert.equal(injected.includes('0.7.1'), true, 'injected script version should be 0.7.1');
  assert.equal(injected.includes('agy-titlebar-quick-trigger'), true);
  assert.equal(injected.includes('overview-panel-host'), false, 'overview widget must not mount onto outer conversation layout host');
  assert.equal(injected.includes('popstate') && injected.includes('hashchange'), true);
  assert.equal(injected.includes('overview.reportMount'), true);
  assert.equal(injected.includes('no-drag'), true, 'titlebar trigger must disable Electron window dragging');
  assert.equal(injected.includes('position-area'), false, 'injected script must not use position-area');
  assert.equal(injected.includes('inset: auto !important'), false, 'injected CSS must not override left/top with inset: auto !important');
  assert.equal(injected.includes("setProperty('left'") && injected.includes("setProperty('top'"), true);
});

test('isHubTarget and isLoopbackHubPage accept Antigravity v2.40+ HTTP loopback Hub targets and reject unsafe targets', () => {
  assert.equal(isLoopbackHubPage({ type: 'page', url: 'http://127.0.0.1:52518/new-route' }), true);
  assert.equal(isLoopbackHubPage({ type: 'page', url: 'http://127.0.0.1/new-route' }), false);
  assert.equal(isLoopbackHubPage({ type: 'iframe', url: 'http://127.0.0.1:52518/c/abc' }), false);

  assert.equal(isHubTarget({ type: 'page', url: 'http://127.0.0.1:52518/c/abc', title: '' }), true);
  assert.equal(isHubTarget({ type: 'page', url: 'http://localhost:52518/plugins', title: '' }), true);
  assert.equal(isHubTarget({ type: 'page', url: 'http://127.0.0.1:52518/', title: 'Antigravity' }), true);
  assert.equal(isHubTarget({ type: 'page', url: 'https://127.0.0.1:443/c/abc', title: '' }), true);

  assert.equal(isHubTarget({ type: 'page', url: 'http://127.0.0.1/c/abc', title: '' }), false);
  assert.equal(isHubTarget({ type: 'page', url: 'https://example.com/c/abc', title: 'Antigravity' }), false);
  assert.equal(isHubTarget({ type: 'page', url: 'http://user:pass@127.0.0.1:52518/c/abc', title: '' }), false);
  assert.equal(isHubTarget({ type: 'iframe', url: 'http://127.0.0.1:52518/c/abc', title: 'Antigravity' }), false);
});

test('temp installation passes Powertools scanInstalledCompanionMods with zero skipped entries', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-gflow-install-'));
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'plugin.json'), 'utf8'));
    const res = runInstall(['--plugins-dir', tmpRoot]);
    assert.equal(res.ok, true);
    const installedDir = path.join(tmpRoot, 'agy-powertools-mods-gflow');
    assert.equal(fs.existsSync(path.join(installedDir, 'plugin.json')), true);
    assert.equal(fs.existsSync(path.join(installedDir, 'sidecars', 'gflow', 'main.mjs')), true);
    assert.equal(fs.existsSync(path.join(installedDir, 'skills', 'gflow-cli', 'SKILL.md')), true);

    if (fs.existsSync(POWERTOOLS_MODS_LIB)) {
      const mod = await import(pathToFileURL(POWERTOOLS_MODS_LIB).href);
      const scan = mod.scanInstalledCompanionMods({ pluginsDir: tmpRoot });
      assert.equal(scan.skipped.length, 0, `Unexpected skipped entries: ${JSON.stringify(scan.skipped)}`);
      assert.equal(scan.installed.length, 1);
      assert.equal(scan.installed[0].id, 'agy-powertools-mods-gflow');
      assert.equal(scan.installed[0].version, manifest.version);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
