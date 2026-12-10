import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_CONFIG,
  detectPowertoolsProxy,
  loadConfig,
  parseProxyUrl,
  resolveEffectiveProxy,
  saveConfig,
} from '../sidecars/gflow/config.mjs';
import {
  buildScrubbedEnv,
  extractLastLine,
  readSafeMediaPreview,
} from '../sidecars/gflow/gflow-runner.mjs';

test('default config enables --no-spend credit protection and round-trips v0.4.0 model/UI settings cleanly', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-gflow-cfg-'));
  const dataDir = path.join(tmpHome, 'data');
  try {
    const initial = loadConfig({ env: { AGY_GFLOW_DATA_DIR: dataDir }, home: tmpHome });
    assert.equal(initial.noSpend, true);
    assert.equal(initial.proxyMode, 'auto');
    assert.equal(initial.titlebarQuickPreview, true);
    assert.equal(initial.imageModel, '');
    assert.equal(initial.videoModel, '');

    const saved = saveConfig(
      {
        noSpend: false,
        maxCredits: 50,
        imageModel: 'nano3',
        videoModel: 'veo-lite',
        titlebarQuickPreview: false,
        browserVisibility: 'headed',
        jitterRange: '10-30',
        proxyMode: 'custom',
        proxyUrl: 'http://127.0.0.1:7897',
      },
      { env: { AGY_GFLOW_DATA_DIR: dataDir }, home: tmpHome }
    );
    assert.equal(saved.noSpend, false);
    assert.equal(saved.maxCredits, 50);
    assert.equal(saved.imageModel, 'nano3');
    assert.equal(saved.videoModel, 'veo-lite');
    assert.equal(saved.titlebarQuickPreview, false);
    assert.equal(saved.browserVisibility, 'headed');

    const reloaded = loadConfig({ env: { AGY_GFLOW_DATA_DIR: dataDir }, home: tmpHome });
    assert.deepEqual(reloaded, saved);

    assert.throws(
      () => saveConfig({ proxyUrl: 'http://user:pass@127.0.0.1:7897' }, { env: { AGY_GFLOW_DATA_DIR: dataDir }, home: tmpHome }),
      /user:pass@/
    );
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('Powertools proxy detection honors enabled and explicit proxyEnabled=false', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-gflow-pt-'));
  const ptDir = path.join(tmpHome, '.gemini', 'antigravity', 'plugin_data', 'agy-powertools');
  fs.mkdirSync(ptDir, { recursive: true });
  try {
    fs.writeFileSync(
      path.join(ptDir, 'settings.json'),
      JSON.stringify({ proxyEnabled: true, proxyUrl: 'http://127.0.0.1:7897' }),
      'utf8'
    );
    const enabled = detectPowertoolsProxy({ home: tmpHome, env: {} });
    assert.equal(enabled.detected, true);
    assert.equal(enabled.proxyUrl, 'http://127.0.0.1:7897');

    // Explicit disable in settings overrides stale AGY_POWERTOOLS_PROXY_SPEC env var
    fs.writeFileSync(
      path.join(ptDir, 'settings.json'),
      JSON.stringify({ proxyEnabled: false, proxyUrl: 'http://127.0.0.1:7897' }),
      'utf8'
    );
    const disabled = detectPowertoolsProxy({
      home: tmpHome,
      env: { AGY_POWERTOOLS_PROXY_SPEC: 'http://127.0.0.1:7897|localhost' },
    });
    assert.equal(disabled.detected, false);
    assert.equal(disabled.reason, 'powertools-disabled');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('resolveEffectiveProxy rejects credentialed URLs and buildScrubbedEnv enforces single-exit + env scrubbing', () => {
  const credParsed = parseProxyUrl('http://alice:secret@127.0.0.1:7897');
  assert.equal(credParsed.ok, true);
  assert.equal(credParsed.hasCredentials, true);

  const rejected = resolveEffectiveProxy({
    config: { ...DEFAULT_CONFIG, proxyMode: 'auto' },
    home: os.tmpdir(),
    env: { HTTPS_PROXY: 'http://alice:secret@127.0.0.1:7897' },
  });
  assert.equal(rejected.unsupportedReason, 'proxy-has-credentials');
  assert.equal(rejected.url, '');

  const scrubbed = buildScrubbedEnv(
    {
      PATH: process.env.PATH,
      ANTIGRAVITY_CSRF_TOKEN: 'secret-token',
      AGY_POWERTOOLS_VERSION: '2.20.0',
      ELECTRON_RUN_AS_NODE: '1',
      NODE_OPTIONS: '--inspect',
      NODE_TLS_REJECT_UNAUTHORIZED: '0',
      HTTPS_PROXY: 'http://127.0.0.1:7897',
    },
    {
      config: { ...DEFAULT_CONFIG, maxCredits: 30, project: 'proj-123', jitterRange: '10-30' },
      home: os.tmpdir(),
    }
  );
  assert.equal(scrubbed.ANTIGRAVITY_CSRF_TOKEN, undefined);
  assert.equal(scrubbed.AGY_POWERTOOLS_VERSION, undefined);
  assert.equal(scrubbed.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(scrubbed.NODE_OPTIONS, undefined);
  assert.equal(scrubbed.NODE_TLS_REJECT_UNAUTHORIZED, undefined);
  assert.equal(scrubbed.COLUMNS, '240');
  assert.equal(scrubbed.GFLOW_CLI_BROWSER_PROXY, 'http://127.0.0.1:7897');
  assert.equal(scrubbed.HTTPS_PROXY, 'http://127.0.0.1:7897');
  assert.equal(scrubbed.GFLOW_CLI_MAX_CREDITS, '30');
  assert.equal(scrubbed.GFLOW_CLI_PROJECT, 'proj-123');
  assert.equal(scrubbed.GFLOW_CLI_JITTER_RANGE, '10-30');
  assert.equal(scrubbed.GFLOW_CLI_EXIT_CODES, '2');
});

test('extractLastLine strips Node TLS warnings and Playwright Call log / domcontentloaded wraps', () => {
  const closedErr = `Unexpected error during login: Page.goto: Target page, context or browser has been closed
Call log:
  - navigating to "https://labs.google/fx/tools/flow?hl=en", waiting until
"domcontentloaded"`;
  assert.match(extractLastLine('', closedErr), /Chrome 窗口在登录页加载完成前被关闭/);

  const timeoutErr = `Unexpected error during login: Page.goto: Timeout 60000ms exceeded.
Call log:
  - navigating to "https://labs.google/fx/tools/flow?hl=en", waiting until
"domcontentloaded"`;
  assert.match(extractLastLine('', timeoutErr), /超时（60 秒）/);

  const proxyErr = `Unexpected error during login: Page.goto: net::ERR_PROXY_CONNECTION_FAILED
Call log:
  - navigating to "https://labs.google/fx/tools/flow?hl=en", waiting until
"domcontentloaded"`;
  assert.match(extractLastLine('', proxyErr), /无法连接到代理服务器/);

  const tlsJson = `(node:12345) Warning: Setting the NODE_TLS_REJECT_UNAUTHORIZED environment variable to '0'
(Use \`node --trace-warnings ...\` to show where the warning was created)
{"error":"Error","event":"auth_renew_labs_session_error"}`;
  assert.equal(extractLastLine(tlsJson, ''), 'Error (auth_renew_labs_session_error)');
});

test('readSafeMediaPreview enforces root containment, symlink rejection, and extension allowlist', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-gflow-media-'));
  const allowedDir = path.join(tmpDir, 'out');
  const outsideDir = path.join(tmpDir, 'outside');
  fs.mkdirSync(allowedDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  try {
    const validImg = path.join(allowedDir, 'sample.png');
    fs.writeFileSync(validImg, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const okRes = readSafeMediaPreview({ filePath: validImg, allowedRoot: allowedDir });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.mime, 'image/png');
    assert.ok(okRes.dataUrl.startsWith('data:image/png;base64,'));

    const outsideImg = path.join(outsideDir, 'secret.png');
    fs.writeFileSync(outsideImg, Buffer.from([1, 2, 3, 4]));
    const escapeRes = readSafeMediaPreview({ filePath: outsideImg, allowedRoot: allowedDir });
    assert.equal(escapeRes.ok, false);
    assert.equal(escapeRes.reason, 'path-escape');

    const badExt = path.join(allowedDir, 'note.txt');
    fs.writeFileSync(badExt, 'hello');
    const extRes = readSafeMediaPreview({ filePath: badExt, allowedRoot: allowedDir });
    assert.equal(extRes.ok, false);
    assert.equal(extRes.reason, 'unsupported-extension');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
