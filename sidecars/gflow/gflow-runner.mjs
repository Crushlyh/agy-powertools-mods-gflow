import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_CONFIG,
  resolveDefaultGflowHome,
  resolveDefaultOutputDir,
  resolveEffectiveProxy,
} from './config.mjs';

const STRIP_ENV_RE = /^(?:ANTIGRAVITY_|AGY_|ELECTRON_)/i;
const STRIP_ENV_EXACT = new Set(['NODE_OPTIONS', 'NODE_USE_ENV_PROXY', 'NODE_TLS_REJECT_UNAUTHORIZED']);
const SAFE_TASK_ID_RE = /^[\w\-]{1,128}$/;
const MAX_CAPTURE_BYTES = 1024 * 1024;
const MAX_PREVIEW_BYTES = 8 * 1024 * 1024;
const PREVIEW_MIME_BY_EXT = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
});

export function buildScrubbedEnv(baseEnv = process.env, { config = DEFAULT_CONFIG, proxy = null, home = os.homedir(), platform = process.platform } = {}) {
  const env = {};
  for (const [key, value] of Object.entries(baseEnv || {})) {
    if (value === undefined || value === null) continue;
    const upper = key.toUpperCase();
    if (STRIP_ENV_EXACT.has(upper) || STRIP_ENV_RE.test(key)) continue;
    env[key] = String(value);
  }

  const effectiveProxy = proxy || resolveEffectiveProxy({ config, home, env: baseEnv, platform });
  if (effectiveProxy.url && !effectiveProxy.unsupportedReason) {
    // gflow-cli requires Chrome and direct HTTP client to share one single exit.
    env.GFLOW_CLI_BROWSER_PROXY = effectiveProxy.url;
    env.HTTPS_PROXY = effectiveProxy.url;
    env.HTTP_PROXY = effectiveProxy.url;
  } else if (config?.proxyMode === 'direct') {
    delete env.GFLOW_CLI_BROWSER_PROXY;
    delete env.HTTPS_PROXY;
    delete env.https_proxy;
    delete env.HTTP_PROXY;
    delete env.http_proxy;
    delete env.ALL_PROXY;
    delete env.all_proxy;
  }

  if (config?.maxCredits && Number.isInteger(config.maxCredits) && config.maxCredits > 0) {
    env.GFLOW_CLI_MAX_CREDITS = String(config.maxCredits);
  }
  if (config?.project) {
    env.GFLOW_CLI_PROJECT = config.project;
  }
  if (config?.browserVisibility && config.browserVisibility !== 'auto') {
    env.GFLOW_CLI_BROWSER_VISIBILITY = config.browserVisibility;
  } else if (!env.GFLOW_CLI_BROWSER_VISIBILITY) {
    env.GFLOW_CLI_BROWSER_VISIBILITY = 'auto';
  }
  if (config?.jitterRange) {
    env.GFLOW_CLI_JITTER_RANGE = config.jitterRange;
  }
  if (config?.outputDir) {
    env.GFLOW_CLI_OUTPUT_DIR = config.outputDir;
  }
  if (config?.gflowHome) {
    env.GFLOW_CLI_HOME = config.gflowHome;
  }
  env.GFLOW_CLI_EXIT_CODES = '2';
  if (!env.COLUMNS) env.COLUMNS = '240';
  if (!env.GFLOW_CLI_LEASE_WAIT_SECONDS) {
    env.GFLOW_CLI_LEASE_WAIT_SECONDS = '15';
  }

  void platform;
  return env;
}

function isExecutableCandidate(filePath, platform = process.platform) {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile()) return false;
    if (platform === 'win32') return true;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findCommandOnPath(names, { env = process.env, platform = process.platform, extraDirs = [] } = {}) {
  const pathRaw = env?.PATH || env?.Path || '';
  const pathSep = platform === 'win32' ? ';' : ':';
  const dirs = [
    ...pathRaw.split(pathSep).map((s) => s.trim()).filter(Boolean),
    ...extraDirs.filter(Boolean),
  ];
  const seen = new Set();
  for (const dir of dirs) {
    const key = platform === 'win32' ? dir.toLowerCase() : dir;
    if (seen.has(key)) continue;
    seen.add(key);
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (isExecutableCandidate(candidate, platform)) {
        return candidate;
      }
    }
  }
  return '';
}

export function findGflowExecutable({ config = DEFAULT_CONFIG, env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  const explicit = typeof config?.gflowBin === 'string' ? config.gflowBin.trim() : '';
  if (explicit) {
    const resolved = path.resolve(explicit);
    if (isExecutableCandidate(resolved, platform)) {
      return {
        found: true,
        path: resolved,
        source: 'config',
        isWindowsBatch: platform === 'win32' && /\.(?:cmd|bat)$/i.test(resolved),
      };
    }
  }

  const exeNames = platform === 'win32' ? ['gflow.exe', 'gflow.cmd', 'gflow'] : ['gflow'];
  const extraDirs = platform === 'win32'
    ? [
        path.win32.join(home, '.local', 'bin'),
        path.win32.join(env?.APPDATA || path.win32.join(home, 'AppData', 'Roaming'), 'uv', 'tools', 'gflow-cli', 'Scripts'),
      ]
    : [
        path.posix.join(home, '.local', 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
      ];

  const found = findCommandOnPath(exeNames, { env, platform, extraDirs });
  if (!found) {
    return { found: false, path: '', source: '', isWindowsBatch: false };
  }
  return {
    found: true,
    path: found,
    source: 'path',
    isWindowsBatch: platform === 'win32' && /\.(?:cmd|bat)$/i.test(found),
  };
}

export function findUvExecutable({ env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  const names = platform === 'win32' ? ['uv.exe', 'uv'] : ['uv'];
  const extraDirs = platform === 'win32'
    ? [path.win32.join(home, '.local', 'bin'), path.win32.join(home, '.cargo', 'bin')]
    : [path.posix.join(home, '.local', 'bin'), path.posix.join(home, '.cargo', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
  return findCommandOnPath(names, { env, platform, extraDirs });
}

export function parseJsonTail(rawText = '') {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {}
  const lines = trimmed.split(/\r?\n/).reverse();
  for (const line of lines) {
    const clean = line.trim();
    if (!clean || (!clean.startsWith('{') && !clean.startsWith('['))) continue;
    try {
      return JSON.parse(clean);
    } catch {}
  }
  return null;
}

export async function runGflowCommand(args, {
  config = DEFAULT_CONFIG,
  env = process.env,
  home = os.homedir(),
  platform = process.platform,
  timeoutMs = 25_000,
  spawnFn = spawn,
  execPath = '',
} = {}) {
  const binInfo = execPath
    ? { found: true, path: execPath, isWindowsBatch: platform === 'win32' && /\.(?:cmd|bat)$/i.test(execPath) }
    : findGflowExecutable({ config, env, platform, home });

  if (!binInfo.found) {
    return {
      ok: false,
      code: -1,
      stdout: '',
      stderr: '',
      json: null,
      timedOut: false,
      error: 'gflow-not-found',
    };
  }
  if (binInfo.isWindowsBatch) {
    return {
      ok: false,
      code: -1,
      stdout: '',
      stderr: '',
      json: null,
      timedOut: false,
      error: 'windows-batch-unsupported-with-shell-false',
    };
  }

  const childEnv = buildScrubbedEnv(env, { config, home, platform });
  return await new Promise((resolveRun) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveRun(payload);
    };

    let child;
    try {
      child = spawnFn(binInfo.path, args, {
        env: childEnv,
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      finish({
        ok: false,
        code: -1,
        stdout: '',
        stderr: '',
        json: null,
        timedOut: false,
        error: err?.message || String(err),
      });
      return;
    }

    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch {}
    }, Math.max(500, Number(timeoutMs) || 25_000));
    if (typeof timer.unref === 'function') timer.unref();

    child.stdout?.setEncoding('utf8').on('data', (chunk) => {
      if (Buffer.byteLength(stdout, 'utf8') < MAX_CAPTURE_BYTES) {
        stdout += chunk;
      }
    });
    child.stderr?.setEncoding('utf8').on('data', (chunk) => {
      if (Buffer.byteLength(stderr, 'utf8') < MAX_CAPTURE_BYTES) {
        stderr += chunk;
      }
    });
    child.once('error', (err) => {
      finish({
        ok: false,
        code: -1,
        stdout,
        stderr,
        json: null,
        timedOut,
        error: err?.message || String(err),
      });
    });
    child.once('close', (code) => {
      const json = parseJsonTail(stdout);
      finish({
        ok: code === 0 && !timedOut,
        code: typeof code === 'number' ? code : -1,
        stdout: stdout.trim(),
        stderr: stderr.trim(),
        json,
        timedOut,
        error: timedOut ? 'timeout' : '',
      });
    });
  });
}

export async function inspectEnvironment({ config = DEFAULT_CONFIG, env = process.env, home = os.homedir(), platform = process.platform } = {}) {
  const gflow = findGflowExecutable({ config, env, platform, home });
  const uvPath = findUvExecutable({ env, platform, home });

  let gflowVersion = '';
  let doctor = null;
  let capabilities = null;

  if (gflow.found && !gflow.isWindowsBatch) {
    const verRes = await runGflowCommand(['--version'], { config, env, home, platform, timeoutMs: 8000, execPath: gflow.path });
    gflowVersion = verRes.stdout.split(/\r?\n/)[0]?.trim() || '';

    const [docRes, capRes] = await Promise.all([
      runGflowCommand(['doctor', '--json'], { config, env, home, platform, timeoutMs: 15_000, execPath: gflow.path }),
      runGflowCommand(['capabilities', '--json'], { config, env, home, platform, timeoutMs: 8000, execPath: gflow.path }),
    ]);
    doctor = docRes.json || (docRes.stdout ? { raw: docRes.stdout, code: docRes.code } : null);
    capabilities = capRes.json || null;
  }

  let uvVersion = '';
  if (uvPath) {
    uvVersion = await new Promise((resolveUv) => {
      execFile(uvPath, ['--version'], { env: buildScrubbedEnv(env, { config, home, platform }), windowsHide: true, timeout: 4000 }, (err, out) => {
        resolveUv(err ? '' : String(out || '').trim());
      });
    });
  }

  return {
    gflowFound: gflow.found,
    gflowPath: gflow.path,
    gflowSource: gflow.source,
    gflowVersion,
    uvFound: Boolean(uvPath),
    uvPath,
    uvVersion,
    gflowHome: config?.gflowHome || resolveDefaultGflowHome({ env, platform, home }),
    outputDir: config?.outputDir || resolveDefaultOutputDir({ env, platform, home }),
    doctor,
    capabilities,
    installCommands: [
      'uv tool install gflow-cli',
      'uv tool run --from gflow-cli playwright install chromium',
      'gflow auth login --browser chrome',
    ],
    fastOnly: false,
  };
}

export function inspectEnvironmentFast({ config = DEFAULT_CONFIG, env = process.env, home = os.homedir(), platform = process.platform } = {}) {
  const gflow = findGflowExecutable({ config, env, platform, home });
  const uvPath = findUvExecutable({ env, platform, home });
  return {
    gflowFound: gflow.found,
    gflowPath: gflow.path,
    gflowSource: gflow.source,
    gflowVersion: '',
    uvFound: Boolean(uvPath),
    uvPath,
    uvVersion: '',
    gflowHome: config?.gflowHome || resolveDefaultGflowHome({ env, platform, home }),
    outputDir: config?.outputDir || resolveDefaultOutputDir({ env, platform, home }),
    doctor: null,
    capabilities: null,
    installCommands: [
      'uv tool install gflow-cli',
      'uv tool run --from gflow-cli playwright install chromium',
      'gflow auth login --browser chrome',
    ],
    fastOnly: true,
  };
}

export const DEFAULT_MODEL_CATALOG = Object.freeze({
  image: {
    models: [
      { name: 'NARWHAL', label: 'Nano Banana 2.1 (labs last showed Nano Banana 2)', aliases: ['nano2', 'nano21', 'nano2.1', 'nano-2.1'], ref_cap: 10, default: true },
      { name: 'BELUGA_THINKING_MED', label: 'Nano Banana 3', aliases: ['nano3', 'nano-3'], ref_cap: 14, default: false },
      { name: 'GEM_PIX_2', label: 'Nano Banana Pro', aliases: ['nano-pro'], ref_cap: 10, default: false },
      { name: 'HARBOR_SEAL', label: 'Nano Banana 2 Lite', aliases: ['nano2-lite'], ref_cap: 3, default: false },
      { name: 'IMAGEN_3_5', label: 'Imagen 4 (not in Flow\'s menu)', aliases: ['image4', 'imagen4'], ref_cap: 3, default: false },
    ],
    aspects: [{ ratio: '9:16' }, { ratio: '16:9' }, { ratio: '1:1' }, { ratio: '4:3' }, { ratio: '3:4' }],
  },
  video: {
    models: [
      { name: 'omni_1_2_flash', aliases: ['omni-1.2-flash', 'omni-1.2'], ref_cap: 7, max_duration: 15, durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], retires_on: null },
      { name: 'veo_3_1_lite', aliases: ['veo-lite'], ref_cap: 3, max_duration: 8, durations: [4, 6, 8], retires_on: null },
      { name: 'veo_3_1_lite_lower_priority', aliases: ['veo-lite-lp'], ref_cap: 3, max_duration: 8, durations: [4, 6, 8], retires_on: null },
      { name: 'omni_flash', aliases: ['omni-flash'], ref_cap: 7, max_duration: 10, durations: [4, 6, 8, 10], retires_on: '2026-12-07' },
      { name: 'veo_3_1_fast', aliases: ['veo-fast'], ref_cap: 3, max_duration: 8, durations: [4, 6, 8], retires_on: '2026-12-07' },
      { name: 'veo_3_1_quality', aliases: ['veo-quality'], ref_cap: 0, max_duration: 8, durations: [4, 6, 8], retires_on: '2026-12-07' },
    ],
    aspects: [{ ratio: '9:16' }, { ratio: '16:9' }],
  },
});

export async function getModelCatalog({ config = DEFAULT_CONFIG, env = process.env, home = os.homedir(), platform = process.platform } = {}) {
  const res = await runGflowCommand(['models', '--json'], { config, env, home, platform, timeoutMs: 8000 });
  if (res.ok && res.json?.image?.models && res.json?.video?.models) {
    return {
      ok: true,
      source: 'cli',
      updatedAt: Date.now(),
      ...res.json,
    };
  }
  return {
    ok: true,
    source: 'builtin-fallback',
    updatedAt: Date.now(),
    ...DEFAULT_MODEL_CATALOG,
  };
}

export function listLocalProfiles({ config = DEFAULT_CONFIG, env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  const gflowHome = config?.gflowHome || resolveDefaultGflowHome({ env, platform, home });
  const profiles = [];
  if (!fs.existsSync(gflowHome)) return { gflowHome, profiles };
  try {
    for (const entry of fs.readdirSync(gflowHome, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('profile_')) continue;
      const name = entry.name.slice('profile_'.length);
      const dirPath = path.join(gflowHome, entry.name);
      let account = '';
      let strategy = '';
      let hasMismatch = false;
      try {
        const acctPath = path.join(dirPath, '.gflow_account');
        if (fs.existsSync(acctPath)) account = fs.readFileSync(acctPath, 'utf8').trim();
      } catch {}
      try {
        const stratPath = path.join(dirPath, '.gflow_browser_strategy');
        if (fs.existsSync(stratPath)) strategy = fs.readFileSync(stratPath, 'utf8').trim();
      } catch {}
      try {
        hasMismatch = fs.existsSync(path.join(dirPath, '.gflow_account_mismatch'));
      } catch {}
      profiles.push({ name, account, strategy, hasMismatch });
    }
  } catch {}
  profiles.sort((a, b) => a.name.localeCompare(b.name));
  return { gflowHome, profiles };
}

function parseAuthStatusText(rawText = '', fallbackProfile = '') {
  const clean = stripAnsi(rawText);
  if (!clean.trim()) return null;
  const emailMatch = clean.match(/Flow session verified as\s+([^\s]+?)(?:\.(?:\s|$)|\s|$)/i);
  const existsMatch = clean.match(/^\s*exists:\s*(true|false)/im);
  const cookiesMatch = clean.match(/^\s*cookies_present:\s*(true|false)/im);
  const engineMatch = clean.match(/^\s*browser_engine:\s*(\S+)/im);
  const profileMatch = clean.match(/profile_([a-zA-Z0-9_.@-]+)/i);
  return {
    profile: fallbackProfile || (profileMatch ? profileMatch[1] : ''),
    user_email: emailMatch ? emailMatch[1] : '',
    exists: existsMatch ? existsMatch[1].toLowerCase() === 'true' : undefined,
    cookies_present: cookiesMatch ? cookiesMatch[1].toLowerCase() === 'true' : undefined,
    browser_engine: engineMatch ? engineMatch[1] : '',
  };
}

export async function getAuthStatus({ config = DEFAULT_CONFIG, env = process.env, home = os.homedir(), platform = process.platform, profile = '' } = {}) {
  const local = listLocalProfiles({ config, env, platform, home });
  const targetProfile = profile || config?.profile || '';
  const args = ['auth', 'status'];
  if (targetProfile) args.push('--profile', targetProfile);
  const headlessConfig = { ...config, browserVisibility: 'headless' };
  const res = await runGflowCommand(args, { config: headlessConfig, env, home, platform, timeoutMs: 45_000 });
  const parsedStatus = parseAuthStatusText(res.stdout, targetProfile || local.profiles?.[0]?.name || '');
  return {
    ...local,
    ok: res.ok,
    code: res.code,
    status: res.json || parsedStatus,
    raw: res.stdout,
    error: res.error || (res.ok ? '' : extractLastLine(res.stderr, res.stdout)),
  };
}

export async function getCredits({ config = DEFAULT_CONFIG, env = process.env, home = os.homedir(), platform = process.platform, profile = '', allProfiles = false, refresh = false } = {}) {
  const args = ['credits', allProfiles ? 'list' : 'user', '--json'];
  const targetProfile = profile || config?.profile || '';
  if (!allProfiles && targetProfile) args.push('--profile', targetProfile);
  if (refresh) args.push('--refresh');
  const headlessConfig = { ...config, browserVisibility: 'headless' };
  const res = await runGflowCommand(args, { config: headlessConfig, env, home, platform, timeoutMs: 45_000 });
  return {
    ok: res.ok,
    code: res.code,
    data: res.json || null,
    raw: res.stdout,
    error: res.error || (res.ok ? '' : extractLastLine(res.stderr, res.stdout)),
  };
}

function scanOutputDirFallback(outputDir, kind, limit = 24) {
  if (!outputDir || !fs.existsSync(outputDir)) return [];
  const exts = kind === 'videos' ? new Set(['.mp4', '.mov', '.webm', '.gif']) : new Set(['.png', '.jpg', '.jpeg', '.webp']);
  const results = [];
  const walk = (dir, depth) => {
    if (depth > 3 || results.length >= 200) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile() && exts.has(path.extname(entry.name).toLowerCase())) {
        try {
          const st = fs.statSync(full);
          results.push({
            id: '',
            filename: entry.name,
            local_path: full,
            size_bytes: st.size,
            updated_at: st.mtime.toISOString(),
            mtimeMs: st.mtimeMs,
          });
        } catch {}
      }
    }
  };
  walk(outputDir, 0);
  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results.slice(0, limit).map(({ mtimeMs, ...rest }) => rest);
}

export function listMediaCatalogFast({ config = DEFAULT_CONFIG, env = process.env, home = os.homedir(), platform = process.platform, kind = 'images', limit = 24 } = {}) {
  const safeKind = kind === 'videos' ? 'videos' : 'images';
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 24)));
  const outputDir = config?.outputDir || resolveDefaultOutputDir({ env, platform, home });
  return {
    ok: true,
    source: 'filesystem-fast',
    kind: safeKind,
    outputDir,
    items: scanOutputDirFallback(outputDir, safeKind, safeLimit),
  };
}

export async function listMediaCatalog({ config = DEFAULT_CONFIG, env = process.env, home = os.homedir(), platform = process.platform, kind = 'images', limit = 24 } = {}) {
  const safeKind = kind === 'videos' ? 'videos' : 'images';
  const safeLimit = Math.max(1, Math.min(100, Math.floor(Number(limit) || 24)));
  const outputDir = config?.outputDir || resolveDefaultOutputDir({ env, platform, home });

  const res = await runGflowCommand(['data', 'list', safeKind, '--json'], {
    config,
    env,
    home,
    platform,
    timeoutMs: 12_000,
  });

  if (res.ok && res.json) {
    const rows = Array.isArray(res.json)
      ? res.json
      : (Array.isArray(res.json.items) ? res.json.items : (Array.isArray(res.json.generations) ? res.json.generations : []));
    return {
      ok: true,
      source: 'catalog',
      kind: safeKind,
      outputDir,
      items: rows.slice(0, safeLimit),
    };
  }

  return {
    ok: true,
    source: 'filesystem-fallback',
    kind: safeKind,
    outputDir,
    items: scanOutputDirFallback(outputDir, safeKind, safeLimit),
    catalogError: res.error || res.stderr || '',
  };
}

const ANSI_ESCAPE_RE = /\x1b\[[0-9;]*[a-zA-Z]/g;
const MAX_LOGIN_LOG_BYTES = 16 * 1024;
let activeLogin = null;
let loginSeq = 0;
let lastLoginState = {
  id: 0,
  status: 'idle',
  profile: '',
  pid: 0,
  args: [],
  startedAt: 0,
  finishedAt: 0,
  exitCode: null,
  stage: '',
  message: '',
  error: '',
  verifiedEmail: '',
};

function stripAnsi(text = '') {
  return String(text || '').replace(ANSI_ESCAPE_RE, '');
}

function formatPlaywrightDiagnostic(text = '') {
  if (/Target page, context or browser has been closed/i.test(text)) {
    return 'Chrome 窗口在登录页加载完成前被关闭（若页面卡住请检查代理后重试）';
  }
  if (/Timeout \d+ms exceeded/i.test(text)) {
    return '打开 Google Flow 登录页超时（60 秒），请检查代理出口能否正常访问 labs.google';
  }
  if (/ERR_PROXY_CONNECTION_FAILED|ERR_TUNNEL_CONNECTION_FAILED/i.test(text)) {
    return '无法连接到代理服务器，请确认代理软件已启动且地址有效';
  }
  if (/ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_CONNECTION_TIMED_OUT|ERR_TIMED_OUT|ERR_NAME_NOT_RESOLVED|ERR_ABORTED/i.test(text)) {
    return '访问 Google Flow 网络连接异常，请检查代理连通性后重试';
  }
  if (/ProfileLockedError|profile.*in use|another browser/i.test(text)) {
    return '当前账号 Profile 正被占用，请等待几秒待后台任务结束后重试';
  }
  return '';
}

export function extractLastLine(stderr = '', stdout = '') {
  const combined = [stripAnsi(stderr), stripAnsi(stdout)].filter(Boolean).join('\n');
  const rawLines = combined
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^\(node:\d+\)\s*Warning:/i.test(line) && !/^\(Use `node --trace-warnings/i.test(line));
  if (!rawLines.length) return '';

  // Strip Playwright "Call log:" section and wrapped continuation fragments like "domcontentloaded"
  const cleanedLines = [];
  let inCallLog = false;
  for (const line of rawLines) {
    if (/^Call log:/i.test(line)) {
      inCallLog = true;
      continue;
    }
    if (inCallLog) {
      if (
        line.startsWith('-') ||
        /^waiting until\b/i.test(line) ||
        /^["']?(?:domcontentloaded|load|networkidle|commit)["']?$/i.test(line)
      ) {
        continue;
      }
      inCallLog = false;
    }
    cleanedLines.push(line);
  }

  const lines = cleanedLines.length ? cleanedLines : rawLines;
  const joinedText = lines.join(' ');
  const diagnostic = formatPlaywrightDiagnostic(joinedText);
  if (diagnostic) return diagnostic;

  const errorHeaderIdx = lines.findIndex((line) => /(?:Unexpected error during login|Page\.goto):/i.test(line));
  if (errorHeaderIdx >= 0) {
    return lines.slice(errorHeaderIdx).join(' ').slice(0, 240);
  }

  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (line.startsWith('{') && line.endsWith('}')) {
      try {
        const obj = JSON.parse(line);
        if (obj?.error) return `${obj.error}${obj.event ? ` (${obj.event})` : ''}`.slice(0, 240);
      } catch {}
    } else {
      return line.slice(0, 240);
    }
  }
  return lines[lines.length - 1].slice(0, 240);
}

function snapshotLoginState(st) {
  return {
    id: st.id,
    status: st.status,
    profile: st.profile,
    pid: st.pid,
    args: Array.isArray(st.args) ? [...st.args] : [],
    startedAt: st.startedAt,
    finishedAt: st.finishedAt,
    exitCode: st.exitCode,
    stage: st.stage,
    message: st.message,
    error: st.error,
    verifiedEmail: st.verifiedEmail || '',
  };
}

function updateLoginStageFromOutput(state, rawText) {
  const clean = stripAnsi(rawText);
  const verifiedMatch = clean.match(/flow session verified(?:\s*\(([^)]+)\))?/i);
  if (verifiedMatch) {
    state.stage = 'verified';
    if (verifiedMatch[1]) state.verifiedEmail = verifiedMatch[1].trim();
    state.message = 'Flow 会话校验通过';
  } else if (/signed in|closing chrome|browser closed|verifying flow session/i.test(clean)) {
    state.stage = 'verifying';
    state.message = '检测到登录完成，正在校验本地会话...';
  } else if (/launching.*chrome|browser sign-in/i.test(clean)) {
    state.stage = 'waiting_browser';
    state.message = '已打开 Chrome，请在浏览器中完成 Google Flow 登录（完成后将自动关闭）';
  }
}

export function getInteractiveLoginState() {
  return snapshotLoginState(activeLogin ? activeLogin.state : lastLoginState);
}

export function cancelInteractiveLogin() {
  if (!activeLogin || activeLogin.state.status !== 'running') {
    return { ok: true, cancelled: false, login: getInteractiveLoginState() };
  }
  activeLogin.cancelling = true;
  activeLogin.state.stage = 'cancelling';
  activeLogin.state.message = '正在取消登录...';
  if (activeLogin.platform === 'win32' && activeLogin.child.pid) {
    execFile('taskkill', ['/PID', String(activeLogin.child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  } else {
    try {
      activeLogin.child.kill('SIGTERM');
    } catch {}
  }
  try {
    activeLogin.child.kill();
  } catch {}
  return { ok: true, cancelled: true, login: getInteractiveLoginState() };
}

export function launchInteractiveLogin({
  config = DEFAULT_CONFIG,
  env = process.env,
  home = os.homedir(),
  platform = process.platform,
  profile = '',
  spawnFn = spawn,
  onComplete = null,
} = {}) {
  if (activeLogin && activeLogin.state.status === 'running') {
    return {
      ok: true,
      alreadyRunning: true,
      pid: activeLogin.state.pid,
      args: [...activeLogin.state.args],
      login: snapshotLoginState(activeLogin.state),
    };
  }
  const gflow = findGflowExecutable({ config, env, platform, home });
  if (!gflow.found) {
    return { ok: false, error: 'gflow-not-found' };
  }
  if (gflow.isWindowsBatch) {
    return { ok: false, error: 'windows-batch-unsupported-with-shell-false' };
  }
  const args = ['auth', 'login', '--browser', 'chrome'];
  const targetProfile = profile || config?.profile || '';
  if (targetProfile) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,127}$/.test(targetProfile)) {
      return { ok: false, error: 'invalid-profile-name' };
    }
    args.push('--profile', targetProfile);
  }
  try {
    const child = spawnFn(gflow.path, args, {
      env: buildScrubbedEnv(env, { config, home, platform }),
      shell: false,
      detached: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const state = {
      id: ++loginSeq,
      status: 'running',
      profile: targetProfile,
      pid: child.pid || 0,
      args: [...args],
      startedAt: Date.now(),
      finishedAt: 0,
      exitCode: null,
      stage: 'launching',
      message: '正在后台启动 Chrome（无控制台弹窗）...',
      error: '',
      verifiedEmail: '',
    };
    const entry = { child, state, cancelling: false, platform };
    activeLogin = entry;
    lastLoginState = snapshotLoginState(state);

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finalize = (code, signal, errMsg = '') => {
      if (settled) return;
      settled = true;
      if (activeLogin === entry) activeLogin = null;
      state.finishedAt = Date.now();
      state.exitCode = typeof code === 'number' ? code : -1;
      if (entry.cancelling) {
        state.status = 'cancelled';
        state.stage = 'cancelled';
        state.message = '已取消本次登录';
        state.error = '';
      } else if (code === 0) {
        state.status = 'succeeded';
        state.stage = 'verified';
        state.message = 'Google Flow 登录成功，正在同步状态与积分';
        state.error = '';
      } else {
        state.status = 'failed';
        state.stage = 'failed';
        state.error = errMsg || extractLastLine(stderr, stdout) || (signal ? `terminated:${signal}` : `exit-${state.exitCode}`);
        state.message = `登录未完成：${state.error}`;
      }
      lastLoginState = snapshotLoginState(state);
      if (typeof onComplete === 'function') {
        Promise.resolve(onComplete(lastLoginState)).catch(() => {});
      }
    };

    child.stdout?.setEncoding('utf8').on('data', (chunk) => {
      if (Buffer.byteLength(stdout, 'utf8') < MAX_LOGIN_LOG_BYTES) {
        stdout += chunk;
      }
      if (state.status === 'running' && !entry.cancelling) {
        updateLoginStageFromOutput(state, chunk);
      }
    });
    child.stderr?.setEncoding('utf8').on('data', (chunk) => {
      if (Buffer.byteLength(stderr, 'utf8') < MAX_LOGIN_LOG_BYTES) {
        stderr += chunk;
      }
      if (state.status === 'running' && !entry.cancelling) {
        updateLoginStageFromOutput(state, chunk);
      }
    });
    child.once('error', (err) => {
      finalize(-1, null, err?.message || String(err));
    });
    child.once('close', (code, signal) => {
      finalize(code, signal);
    });

    return {
      ok: true,
      alreadyRunning: false,
      pid: state.pid,
      args: [...args],
      login: snapshotLoginState(state),
    };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}

function extractRenewError(res) {
  if (res.error) return res.error;
  const entries = Array.isArray(res.json)
    ? res.json
    : (res.json && typeof res.json === 'object' ? [res.json] : []);
  const failed = entries.find((item) => item && item.result !== 'authenticated');
  if (failed) {
    return String(failed.hint || failed.error || failed.result).slice(0, 240);
  }
  return extractLastLine(res.stderr, res.stdout) || `exit-${res.code}`;
}

export async function renewAuthSession({
  config = DEFAULT_CONFIG,
  env = process.env,
  home = os.homedir(),
  platform = process.platform,
  profile = '',
  all = false,
} = {}) {
  const local = listLocalProfiles({ config, env, platform, home });
  const targetProfile = profile || config?.profile || '';
  if (!all && targetProfile && !/^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,127}$/.test(targetProfile)) {
    return {
      ...local,
      ok: false,
      code: -1,
      data: null,
      raw: '',
      error: 'invalid-profile-name',
    };
  }
  const args = ['auth', 'renew', '--json'];
  if (all) args.push('--all');
  else if (targetProfile) args.push('--profile', targetProfile);
  const headlessConfig = { ...config, browserVisibility: 'headless' };
  let res = await runGflowCommand(args, { config: headlessConfig, env, home, platform, timeoutMs: 60_000 });
  if (!res.ok && !res.timedOut && /auth_renew_labs_session_error|net::ERR_|ECONNRESET|ETIMEDOUT/i.test(res.stderr || '')) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    res = await runGflowCommand(args, { config: headlessConfig, env, home, platform, timeoutMs: 60_000 });
  }
  return {
    ...local,
    ok: res.ok,
    code: res.code,
    data: res.json || null,
    raw: res.stdout,
    error: res.ok ? '' : extractRenewError(res),
  };
}

export async function cancelTask({ taskId, config = DEFAULT_CONFIG, env = process.env, home = os.homedir(), platform = process.platform } = {}) {
  const cleanId = typeof taskId === 'string' ? taskId.trim() : '';
  if (!SAFE_TASK_ID_RE.test(cleanId)) {
    return { ok: false, error: 'invalid-task-id' };
  }
  return await runGflowCommand(['cancel', cleanId, '--json'], { config, env, home, platform, timeoutMs: 10_000 });
}

function isInsideRoot(realRoot, realTarget, platform = process.platform) {
  const r = platform === 'win32' ? realRoot.toLowerCase() : realRoot;
  const t = platform === 'win32' ? realTarget.toLowerCase() : realTarget;
  if (r === t) return false;
  const rel = path.relative(r, t);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function readSafeMediaPreview({ filePath, allowedRoot, platform = process.platform } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim() || typeof allowedRoot !== 'string' || !allowedRoot.trim()) {
    return { ok: false, reason: 'invalid-arguments' };
  }
  let realRoot;
  let realTarget;
  try {
    realRoot = fs.realpathSync(allowedRoot);
    const lst = fs.lstatSync(filePath);
    if (lst.isSymbolicLink()) return { ok: false, reason: 'symlink-rejected' };
    if (!lst.isFile()) return { ok: false, reason: 'not-a-file' };
    if (lst.size > MAX_PREVIEW_BYTES) return { ok: false, reason: 'file-too-large' };
    realTarget = fs.realpathSync(filePath);
  } catch (err) {
    return { ok: false, reason: err?.code === 'ENOENT' ? 'missing' : 'stat-failed' };
  }

  if (!isInsideRoot(realRoot, realTarget, platform)) {
    return { ok: false, reason: 'path-escape' };
  }

  const ext = path.extname(realTarget).toLowerCase();
  const mime = PREVIEW_MIME_BY_EXT[ext];
  if (!mime) {
    return { ok: false, reason: 'unsupported-extension' };
  }

  try {
    const buf = fs.readFileSync(realTarget);
    if (buf.length > MAX_PREVIEW_BYTES) return { ok: false, reason: 'file-too-large' };
    return {
      ok: true,
      mime,
      bytes: buf.length,
      dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    };
  } catch {
    return { ok: false, reason: 'read-failed' };
  }
}
