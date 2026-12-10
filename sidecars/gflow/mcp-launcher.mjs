import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { loadConfig, resolveEffectiveProxy } from './config.mjs';
import { buildScrubbedEnv, findGflowExecutable, findUvExecutable } from './gflow-runner.mjs';

export function buildMcpLaunchSpec({
  config = null,
  home = os.homedir(),
  env = process.env,
  platform = process.platform,
} = {}) {
  const cfg = config || loadConfig({ env, home });
  const proxy = resolveEffectiveProxy({ config: cfg, home, env });
  const childEnv = buildScrubbedEnv(env, { config: cfg, proxy, home, platform });
  const gflow = findGflowExecutable({ config: cfg, env, platform, home });
  const args = ['mcp', 'run', ...(cfg.noSpend !== false ? ['--no-spend'] : [])];

  return {
    config: cfg,
    proxy,
    env: childEnv,
    gflow,
    args,
  };
}

function buildDiagnosticPayload(spec, { env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  const uvPath = findUvExecutable({ env, platform, home });
  return {
    status: spec.gflow.found ? 'ready' : 'gflow_not_installed',
    gflow_found: spec.gflow.found,
    gflow_path: spec.gflow.path || null,
    gflow_is_windows_batch: Boolean(spec.gflow.isWindowsBatch),
    uv_found: Boolean(uvPath),
    uv_path: uvPath || null,
    guardrails: {
      no_spend: spec.config.noSpend !== false,
      max_credits: spec.config.maxCredits,
      browser_visibility: spec.config.browserVisibility,
      profile: spec.config.profile || null,
      project: spec.config.project || null,
      image_model: spec.config.imageModel || null,
      video_model: spec.config.videoModel || null,
    },
    proxy: {
      mode: spec.proxy.mode,
      source: spec.proxy.source,
      display_url: spec.proxy.displayUrl || null,
      warning: spec.proxy.warning || null,
    },
    setup_steps: [
      '1. Install uv if missing: https://docs.astral.sh/uv/',
      '2. Install gflow-cli: uv tool install gflow-cli',
      '3. Install Playwright Chromium once (~150 MB): uv tool run --from gflow-cli playwright install chromium',
      '4. Sign in once with Chrome: gflow auth login --browser chrome',
      '5. Reload/restart Antigravity MCP so agy-gflow connects to the full 35-tool gflow MCP server.',
    ],
  };
}

export function startFallbackMcpServer(spec, {
  input = process.stdin,
  output = process.stdout,
  env = process.env,
  platform = process.platform,
  home = os.homedir(),
} = {}) {
  const writeMsg = (obj) => {
    output.write(JSON.stringify(obj) + '\n');
  };

  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      return;
    }
    if (!req || typeof req !== 'object') return;
    const { id, method, params } = req;

    if (method === 'notifications/initialized' || id === undefined) {
      return;
    }

    if (method === 'initialize') {
      const clientProto = typeof params?.protocolVersion === 'string' && params.protocolVersion
        ? params.protocolVersion
        : '2024-11-05';
      writeMsg({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: clientProto,
          capabilities: { tools: {} },
          serverInfo: {
            name: 'agy-powertools-mods-gflow-fallback',
            version: '0.1.0',
          },
        },
      });
      return;
    }

    if (method === 'ping') {
      writeMsg({ jsonrpc: '2.0', id, result: {} });
      return;
    }

    if (method === 'tools/list') {
      writeMsg({
        jsonrpc: '2.0',
        id,
        result: {
          tools: [
            {
              name: 'gflow_setup_status',
              description:
                'Inspect gflow-cli installation status, Powertools proxy routing, and --no-spend guardrails when the gflow binary is not yet installed.',
              inputSchema: {
                type: 'object',
                properties: {},
                additionalProperties: false,
              },
            },
          ],
        },
      });
      return;
    }

    if (method === 'tools/call') {
      const toolName = params?.name;
      if (toolName !== 'gflow_setup_status') {
        writeMsg({
          jsonrpc: '2.0',
          id,
          error: {
            code: -32601,
            message: `Unknown tool: ${String(toolName || '')}. Install gflow-cli first (` + '`uv tool install gflow-cli`' + ').',
          },
        });
        return;
      }
      const payload = buildDiagnosticPayload(spec, { env, platform, home });
      writeMsg({
        jsonrpc: '2.0',
        id,
        result: {
          content: [
            {
              type: 'text',
              text: JSON.stringify(payload, null, 2),
            },
          ],
          isError: false,
        },
      });
      return;
    }

    writeMsg({
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Method not found: ${String(method || '')}`,
      },
    });
  });

  rl.on('close', () => {
    process.exit(0);
  });
  return rl;
}

export function injectDefaultModelIntoRequest(line, cfg = null) {
  if (!line || !line.includes('tools/call')) return line;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    return line;
  }
  if (!req || req.method !== 'tools/call' || !req.params || typeof req.params !== 'object') {
    return line;
  }
  const toolName = req.params.name;
  let defaultModel = '';
  if (toolName === 'gflow_generate_image') defaultModel = cfg?.imageModel || '';
  else if (toolName === 'gflow_generate_video') defaultModel = cfg?.videoModel || '';
  if (!defaultModel) return line;

  const args = req.params.arguments && typeof req.params.arguments === 'object' && !Array.isArray(req.params.arguments)
    ? req.params.arguments
    : (req.params.arguments = {});
  if (args.model === undefined || args.model === null || String(args.model).trim() === '') {
    args.model = defaultModel;
    return JSON.stringify(req);
  }
  return line;
}

export function enrichInitializeResponse(line, cfg = null) {
  if (!line || !line.includes('"serverInfo"') || (!cfg?.imageModel && !cfg?.videoModel)) {
    return line;
  }
  let resp;
  try {
    resp = JSON.parse(line);
  } catch {
    return line;
  }
  if (typeof resp?.result?.instructions !== 'string') return line;
  const parts = [];
  if (cfg.imageModel) parts.push(`default image model: \`${cfg.imageModel}\``);
  if (cfg.videoModel) parts.push(`default video model: \`${cfg.videoModel}\``);
  if (!parts.length) return line;
  resp.result.instructions += `\n\n## Configured Plugin Model Defaults\nWhen \`model\` is omitted, this launcher automatically injects ${parts.join(', ')} (unless the user explicitly requests a different model).`;
  return JSON.stringify(resp);
}

export function runMcpLauncher() {
  const spec = buildMcpLaunchSpec();
  if (!spec.gflow.found || spec.gflow.isWindowsBatch) {
    startFallbackMcpServer(spec);
    return;
  }

  const child = spawn(spec.gflow.path, spec.args, {
    env: spec.env,
    shell: false,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  });

  const inRl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  inRl.on('line', (line) => {
    if (!child.stdin || child.stdin.destroyed) return;
    const out = injectDefaultModelIntoRequest(line, loadConfig());
    child.stdin.write(out + '\n');
  });
  inRl.on('close', () => {
    try {
      child.stdin?.end();
    } catch {}
  });

  const outRl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  outRl.on('line', (line) => {
    const out = enrichInitializeResponse(line, loadConfig());
    process.stdout.write(out + '\n');
  });

  const forwardSignal = (sig) => {
    try {
      if (!child.killed) child.kill(sig);
    } catch {}
  };
  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));

  child.on('error', (err) => {
    process.stderr.write(`[agy-gflow] Failed to spawn gflow MCP server: ${err?.message || err}\n`);
    process.exit(1);
  });

  child.on('close', (code, signal) => {
    inRl.close();
    outRl.close();
    if (signal) {
      process.exit(1);
    }
    process.exit(typeof code === 'number' ? code : 0);
  });
}

const isEntrypoint = Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntrypoint) {
  runMcpLauncher();
}
