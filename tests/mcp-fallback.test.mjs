import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildMcpLaunchSpec,
  enrichInitializeResponse,
  injectDefaultModelIntoRequest,
} from '../sidecars/gflow/mcp-launcher.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const LAUNCHER_PATH = path.join(REPO_ROOT, 'sidecars', 'gflow', 'mcp-launcher.mjs');

test('mcp-launcher fallback stdio server handles initialize, tools/list, and gflow_setup_status when gflow is absent', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-gflow-mcp-'));
  const dataDir = path.join(tmpDir, 'data');
  try {
    const child = spawn(process.execPath, [LAUNCHER_PATH], {
      env: {
        PATH: '',
        SystemRoot: process.env.SystemRoot || 'C:\\Windows',
        AGY_GFLOW_DATA_DIR: dataDir,
        HOME: tmpDir,
        USERPROFILE: tmpDir,
        APPDATA: path.join(tmpDir, 'AppData', 'Roaming'),
      },
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const lines = [];
    let buf = '';
    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('MCP fallback timed out')), 8000);
      child.stdout.setEncoding('utf8').on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line) lines.push(JSON.parse(line));
          if (lines.length >= 3) {
            clearTimeout(timer);
            resolve();
          }
        }
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });

    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'gflow_setup_status', arguments: {} } }) + '\n');

    await done;
    child.stdin.end();

    assert.equal(lines[0].id, 1);
    assert.equal(lines[0].result.protocolVersion, '2025-03-26');
    assert.equal(lines[1].id, 2);
    assert.equal(lines[1].result.tools[0].name, 'gflow_setup_status');
    assert.equal(lines[2].id, 3);
    const payload = JSON.parse(lines[2].result.content[0].text);
    assert.equal(payload.status, 'gflow_not_installed');
    assert.equal(payload.guardrails.no_spend, true);
    assert.ok(payload.setup_steps.some((s) => s.includes('uv tool install gflow-cli')));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('buildMcpLaunchSpec injects --no-spend by default, removes it when unlocked, and aligns proxy/scrubbed env', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-gflow-spec-'));
  const fakeExe = path.join(tmpDir, process.platform === 'win32' ? 'gflow.exe' : 'gflow');
  fs.writeFileSync(fakeExe, 'stub', 'utf8');
  if (process.platform !== 'win32') fs.chmodSync(fakeExe, 0o755);

  try {
    const safeSpec = buildMcpLaunchSpec({
      config: { noSpend: true, maxCredits: 25, browserVisibility: 'auto', proxyMode: 'custom', proxyUrl: 'http://127.0.0.1:7897', gflowBin: fakeExe },
      home: tmpDir,
      env: { ANTIGRAVITY_CSRF_TOKEN: 'leaked', NODE_OPTIONS: '--require=bad' },
    });
    assert.equal(safeSpec.gflow.found, true);
    assert.deepEqual(safeSpec.args, ['mcp', 'run', '--no-spend']);
    assert.equal(safeSpec.env.ANTIGRAVITY_CSRF_TOKEN, undefined);
    assert.equal(safeSpec.env.NODE_OPTIONS, undefined);
    assert.equal(safeSpec.env.GFLOW_CLI_BROWSER_PROXY, 'http://127.0.0.1:7897');
    assert.equal(safeSpec.env.HTTPS_PROXY, 'http://127.0.0.1:7897');
    assert.equal(safeSpec.env.GFLOW_CLI_MAX_CREDITS, '25');

    const spendSpec = buildMcpLaunchSpec({
      config: { noSpend: false, browserVisibility: 'headed', proxyMode: 'direct', gflowBin: fakeExe },
      home: tmpDir,
      env: { HTTPS_PROXY: 'http://127.0.0.1:7897' },
    });
    assert.deepEqual(spendSpec.args, ['mcp', 'run']);
    assert.equal(spendSpec.env.HTTPS_PROXY, undefined);
    assert.equal(spendSpec.env.GFLOW_CLI_BROWSER_PROXY, undefined);
    assert.equal(spendSpec.env.GFLOW_CLI_BROWSER_VISIBILITY, 'headed');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('injectDefaultModelIntoRequest and enrichInitializeResponse hot-apply configured models', () => {
  const cfg = { imageModel: 'nano3', videoModel: 'veo-lite' };

  const imgReq = JSON.stringify({
    jsonrpc: '2.0',
    id: 10,
    method: 'tools/call',
    params: { name: 'gflow_generate_image', arguments: { prompt: 'cute cat' } },
  });
  const imgInjected = JSON.parse(injectDefaultModelIntoRequest(imgReq, cfg));
  assert.equal(imgInjected.params.arguments.model, 'nano3');

  const explicitReq = JSON.stringify({
    jsonrpc: '2.0',
    id: 11,
    method: 'tools/call',
    params: { name: 'gflow_generate_video', arguments: { prompt: 'car', model: 'omni-1.2-flash' } },
  });
  const explicitOut = JSON.parse(injectDefaultModelIntoRequest(explicitReq, cfg));
  assert.equal(explicitOut.params.arguments.model, 'omni-1.2-flash');

  const vidReq = JSON.stringify({
    jsonrpc: '2.0',
    id: 12,
    method: 'tools/call',
    params: { name: 'gflow_generate_video', arguments: { prompt: 'ocean' } },
  });
  const vidInjected = JSON.parse(injectDefaultModelIntoRequest(vidReq, cfg));
  assert.equal(vidInjected.params.arguments.model, 'veo-lite');

  const initResp = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    result: { serverInfo: { name: 'gflow' }, instructions: 'Base instructions.' },
  });
  const enriched = JSON.parse(enrichInitializeResponse(initResp, cfg));
  assert.match(enriched.result.instructions, /`nano3`/);
  assert.match(enriched.result.instructions, /`veo-lite`/);
});
