import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MOD_ID = 'agy-powertools-mods-gflow';

export const DEFAULT_CONFIG = Object.freeze({
  noSpend: true,
  maxCredits: null,
  profile: '',
  project: '',
  imageModel: '',
  videoModel: '',
  browserVisibility: 'auto',
  jitterRange: '',
  outputDir: '',
  gflowHome: '',
  gflowBin: '',
  proxyMode: 'auto', // 'auto' | 'custom' | 'direct'
  proxyUrl: '',
  overviewEmbedEnabled: false,
  titlebarQuickPreview: true,
  overviewPatchedBySelf: [],
});

const ALLOWED_VISIBILITIES = new Set(['auto', 'headless', 'headed']);
const ALLOWED_PROXY_MODES = new Set(['auto', 'custom', 'direct']);
const ALLOWED_PROXY_PROTOCOLS = new Set(['http:', 'https:', 'socks5:', 'socks5h:']);
const UNSAFE_PROXY_CHARS = /[\x00-\x1f\x7f\s'"`\\;$|&<>]/;
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const JITTER_RE = /^\d{1,4}(?:-\d{1,4})?$/;
const SAFE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.@-]{0,127}$/;

export function getDataDir({ env = process.env, home = os.homedir() } = {}) {
  const override = typeof env?.AGY_GFLOW_DATA_DIR === 'string' ? env.AGY_GFLOW_DATA_DIR.trim() : '';
  if (override) return path.resolve(override);
  return path.join(home, '.gemini', 'antigravity', 'plugin_data', MOD_ID);
}

export function getConfigPath(options = {}) {
  return path.join(getDataDir(options), 'config.json');
}

export function resolveDefaultGflowHome({ env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  if (typeof env?.GFLOW_CLI_HOME === 'string' && env.GFLOW_CLI_HOME.trim()) {
    return path.resolve(env.GFLOW_CLI_HOME.trim());
  }
  if (platform === 'win32') {
    const localAppData = (typeof env?.LOCALAPPDATA === 'string' && env.LOCALAPPDATA.trim())
      ? env.LOCALAPPDATA.trim()
      : path.win32.join(home, 'AppData', 'Local');
    return path.win32.join(localAppData, 'ffroliva', 'gflow-cli');
  }
  if (platform === 'darwin') {
    return path.posix.join(home, 'Library', 'Application Support', 'gflow-cli');
  }
  const xdgData = (typeof env?.XDG_DATA_HOME === 'string' && env.XDG_DATA_HOME.trim())
    ? env.XDG_DATA_HOME.trim()
    : path.posix.join(home, '.local', 'share');
  return path.posix.join(xdgData, 'gflow-cli');
}

export function resolveDefaultOutputDir({ env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  if (typeof env?.GFLOW_CLI_OUTPUT_DIR === 'string' && env.GFLOW_CLI_OUTPUT_DIR.trim()) {
    return path.resolve(env.GFLOW_CLI_OUTPUT_DIR.trim());
  }
  if (platform === 'win32') {
    const userProfile = (typeof env?.USERPROFILE === 'string' && env.USERPROFILE.trim())
      ? env.USERPROFILE.trim()
      : home;
    return path.win32.join(userProfile, 'Downloads', 'gflow-cli');
  }
  const xdgDownloads = (typeof env?.XDG_DOWNLOAD_DIR === 'string' && env.XDG_DOWNLOAD_DIR.trim())
    ? env.XDG_DOWNLOAD_DIR.trim()
    : path.posix.join(home, 'Downloads');
  return path.posix.join(xdgDownloads, 'gflow-cli');
}

export function parseProxyUrl(raw = '') {
  if (typeof raw !== 'string') return { ok: false, reason: 'invalid-type' };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: 'empty' };
  if (trimmed.length > 256 || UNSAFE_PROXY_CHARS.test(trimmed)) {
    return { ok: false, reason: 'unsafe-characters' };
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'invalid-url' };
  }
  if (!ALLOWED_PROXY_PROTOCOLS.has(parsed.protocol)) {
    return { ok: false, reason: 'unsupported-protocol' };
  }
  if (!parsed.hostname || parsed.hostname === '0.0.0.0' || parsed.hostname === '::') {
    return { ok: false, reason: 'invalid-host' };
  }
  if ((parsed.pathname && parsed.pathname !== '/') || parsed.search || parsed.hash) {
    return { ok: false, reason: 'invalid-path' };
  }
  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return { ok: false, reason: 'invalid-port' };
    }
  }
  const hasCredentials = Boolean(parsed.username || parsed.password);
  const host = parsed.hostname.includes(':') && !parsed.hostname.startsWith('[')
    ? `[${parsed.hostname}]`
    : parsed.hostname;
  const port = parsed.port ? `:${parsed.port}` : '';
  const cleanUrl = `${parsed.protocol}//${host}${port}`;
  const displayUrl = hasCredentials ? `${parsed.protocol}//***@${host}${port}` : cleanUrl;
  return {
    ok: true,
    url: hasCredentials ? `${parsed.protocol}//${parsed.username}${parsed.password ? `:${parsed.password}` : ''}@${host}${port}` : cleanUrl,
    cleanUrl,
    displayUrl,
    protocol: parsed.protocol,
    hasCredentials,
  };
}

function sanitizeSafeString(raw, maxLen = 240) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHARS_RE.test(trimmed)) return '';
  return trimmed.slice(0, maxLen);
}

export function normalizeConfig(raw = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};

  const noSpend = src.noSpend !== undefined ? Boolean(src.noSpend) : DEFAULT_CONFIG.noSpend;

  let maxCredits = null;
  if (src.maxCredits !== undefined && src.maxCredits !== null && src.maxCredits !== '') {
    const n = Number(src.maxCredits);
    if (Number.isFinite(n) && n > 0) {
      maxCredits = Math.floor(n);
    }
  }

  const rawProfile = sanitizeSafeString(src.profile, 128);
  const profile = rawProfile && SAFE_NAME_RE.test(rawProfile) ? rawProfile : '';

  const rawProject = sanitizeSafeString(src.project, 160);
  const project = rawProject && !/\s/.test(rawProject) ? rawProject : '';

  const rawImageModel = sanitizeSafeString(src.imageModel, 64);
  const imageModel = rawImageModel && SAFE_NAME_RE.test(rawImageModel) ? rawImageModel : '';

  const rawVideoModel = sanitizeSafeString(src.videoModel, 64);
  const videoModel = rawVideoModel && SAFE_NAME_RE.test(rawVideoModel) ? rawVideoModel : '';

  const rawVisibility = typeof src.browserVisibility === 'string' ? src.browserVisibility.trim().toLowerCase() : '';
  const browserVisibility = ALLOWED_VISIBILITIES.has(rawVisibility) ? rawVisibility : DEFAULT_CONFIG.browserVisibility;

  const rawJitter = sanitizeSafeString(src.jitterRange, 32);
  const jitterRange = rawJitter && JITTER_RE.test(rawJitter) ? rawJitter : '';

  const outputDir = sanitizeSafeString(src.outputDir, 512);
  const gflowHome = sanitizeSafeString(src.gflowHome, 512);
  const gflowBin = sanitizeSafeString(src.gflowBin, 512);

  const rawProxyMode = typeof src.proxyMode === 'string' ? src.proxyMode.trim().toLowerCase() : '';
  const proxyMode = ALLOWED_PROXY_MODES.has(rawProxyMode) ? rawProxyMode : DEFAULT_CONFIG.proxyMode;

  let proxyUrl = '';
  if (typeof src.proxyUrl === 'string' && src.proxyUrl.trim()) {
    const parsed = parseProxyUrl(src.proxyUrl);
    proxyUrl = parsed.ok ? parsed.url : '';
  }

  const overviewEmbedEnabled = Boolean(src.overviewEmbedEnabled);
  const titlebarQuickPreview = src.titlebarQuickPreview !== undefined
    ? Boolean(src.titlebarQuickPreview)
    : DEFAULT_CONFIG.titlebarQuickPreview;
  const overviewPatchedBySelf = Array.isArray(src.overviewPatchedBySelf)
    ? [...new Set(src.overviewPatchedBySelf.filter((p) => typeof p === 'string' && p.trim()).map((p) => p.trim()))]
    : [];

  return {
    noSpend,
    maxCredits,
    profile,
    project,
    imageModel,
    videoModel,
    browserVisibility,
    jitterRange,
    outputDir,
    gflowHome,
    gflowBin,
    proxyMode,
    proxyUrl,
    overviewEmbedEnabled,
    titlebarQuickPreview,
    overviewPatchedBySelf,
  };
}

export function validateConfigPatch(patch = {}) {
  const errors = [];
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    return { ok: false, errors: ['Config payload must be a JSON object.'] };
  }
  if (patch.maxCredits !== undefined && patch.maxCredits !== null && patch.maxCredits !== '') {
    const n = Number(patch.maxCredits);
    if (!Number.isFinite(n) || n <= 0 || !Number.isInteger(n)) {
      errors.push('maxCredits must be a positive integer or empty.');
    }
  }
  if (patch.profile !== undefined && String(patch.profile).trim()) {
    const p = String(patch.profile).trim();
    if (!SAFE_NAME_RE.test(p)) errors.push('profile contains unsupported characters.');
  }
  if (patch.imageModel !== undefined && String(patch.imageModel).trim()) {
    const m = String(patch.imageModel).trim();
    if (!SAFE_NAME_RE.test(m)) errors.push('imageModel contains unsupported characters.');
  }
  if (patch.videoModel !== undefined && String(patch.videoModel).trim()) {
    const m = String(patch.videoModel).trim();
    if (!SAFE_NAME_RE.test(m)) errors.push('videoModel contains unsupported characters.');
  }
  if (patch.browserVisibility !== undefined) {
    const v = String(patch.browserVisibility).trim().toLowerCase();
    if (!ALLOWED_VISIBILITIES.has(v)) errors.push('browserVisibility must be auto, headless, or headed.');
  }
  if (patch.jitterRange !== undefined && String(patch.jitterRange).trim()) {
    if (!JITTER_RE.test(String(patch.jitterRange).trim())) {
      errors.push('jitterRange must look like "10-30" or "15".');
    }
  }
  if (patch.proxyMode !== undefined) {
    const m = String(patch.proxyMode).trim().toLowerCase();
    if (!ALLOWED_PROXY_MODES.has(m)) errors.push('proxyMode must be auto, custom, or direct.');
  }
  if (patch.proxyUrl !== undefined && String(patch.proxyUrl).trim()) {
    const parsed = parseProxyUrl(String(patch.proxyUrl));
    if (!parsed.ok) {
      errors.push(`Invalid proxyUrl (${parsed.reason}).`);
    } else if (parsed.hasCredentials) {
      errors.push('gflow-cli rejects proxy URLs containing user:pass@ credentials; use a local credential-free proxy.');
    }
  }
  return { ok: errors.length === 0, errors };
}

export function loadConfig(options = {}) {
  const filePath = getConfigPath(options);
  try {
    if (!fs.existsSync(filePath)) return normalizeConfig(DEFAULT_CONFIG);
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return normalizeConfig(parsed);
  } catch {
    return normalizeConfig(DEFAULT_CONFIG);
  }
}

export function saveConfig(partial = {}, options = {}) {
  const check = validateConfigPatch(partial);
  if (!check.ok) {
    const err = new Error(check.errors.join(' '));
    err.code = 'INVALID_CONFIG';
    throw err;
  }
  const current = loadConfig(options);
  const next = normalizeConfig({ ...current, ...partial });
  const filePath = getConfigPath(options);
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `config.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`);
  fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, filePath);
  return next;
}

export function detectPowertoolsProxy({ home = os.homedir(), env = process.env } = {}) {
  const managedSpec = typeof env?.AGY_POWERTOOLS_PROXY_SPEC === 'string'
    ? env.AGY_POWERTOOLS_PROXY_SPEC.trim()
    : '';
  const managedCandidate = managedSpec ? (managedSpec.split('|')[0] || '') : '';
  const managedParsed = managedCandidate ? parseProxyUrl(managedCandidate) : null;
  const managedProxyUrl = managedParsed?.ok ? managedParsed.url : '';
  const settingsPath = path.join(home, '.gemini', 'antigravity', 'plugin_data', 'agy-powertools', 'settings.json');

  try {
    if (fs.existsSync(settingsPath)) {
      const saved = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      if (saved && saved.proxyEnabled === false) {
        return {
          detected: false,
          source: '',
          reason: 'powertools-disabled',
          proxyUrl: '',
          displayUrl: '',
          hasCredentials: false,
          managedProxyUrl,
        };
      }
      if (saved?.proxyEnabled && typeof saved.proxyUrl === 'string' && saved.proxyUrl.trim()) {
        const parsed = parseProxyUrl(saved.proxyUrl);
        if (parsed.ok) {
          return {
            detected: true,
            source: 'powertools',
            reason: managedSpec ? 'env+settings' : 'settings',
            proxyUrl: parsed.url,
            displayUrl: parsed.displayUrl,
            hasCredentials: parsed.hasCredentials,
            managedProxyUrl,
          };
        }
      }
    }
  } catch {
    // Ignore unreadable or malformed external settings
  }

  if (managedParsed?.ok) {
    return {
      detected: true,
      source: 'powertools',
      reason: 'env',
      proxyUrl: managedParsed.url,
      displayUrl: managedParsed.displayUrl,
      hasCredentials: managedParsed.hasCredentials,
      managedProxyUrl,
    };
  }

  return {
    detected: false,
    source: '',
    reason: '',
    proxyUrl: '',
    displayUrl: '',
    hasCredentials: false,
    managedProxyUrl,
  };
}

function readEnvProxy(env = process.env) {
  for (const key of ['GFLOW_CLI_BROWSER_PROXY', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) {
    const val = env?.[key];
    if (typeof val !== 'string' || !val.trim()) continue;
    const parsed = parseProxyUrl(val);
    if (parsed.ok) {
      return {
        key,
        proxyUrl: parsed.url,
        displayUrl: parsed.displayUrl,
        hasCredentials: parsed.hasCredentials,
      };
    }
  }
  return null;
}

function readGflowDotEnvProxy({ config = DEFAULT_CONFIG, env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  try {
    const gflowHome = config?.gflowHome || resolveDefaultGflowHome({ env, platform, home });
    const envPath = path.join(gflowHome, '.env');
    if (!fs.existsSync(envPath)) return null;
    const text = fs.readFileSync(envPath, 'utf8');
    const dotEnv = {};
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1).trim();
      }
      if (key && val) dotEnv[key] = val;
    }
    return readEnvProxy(dotEnv);
  } catch {
    return null;
  }
}

export function resolveEffectiveProxy({ config = DEFAULT_CONFIG, home = os.homedir(), env = process.env, platform = process.platform } = {}) {
  const mode = ALLOWED_PROXY_MODES.has(config?.proxyMode) ? config.proxyMode : 'auto';
  const pt = detectPowertoolsProxy({ home, env });

  if (mode === 'direct') {
    return {
      mode,
      source: 'direct',
      url: '',
      displayUrl: '',
      unsupportedReason: '',
      warning: '',
      powertoolsDetected: pt.detected,
      powertoolsDisplayUrl: pt.displayUrl,
    };
  }

  if (mode === 'custom') {
    const parsed = parseProxyUrl(config?.proxyUrl || '');
    if (!parsed.ok) {
      return {
        mode,
        source: 'direct',
        url: '',
        displayUrl: '',
        unsupportedReason: config?.proxyUrl ? parsed.reason : 'custom-empty',
        warning: config?.proxyUrl ? 'Custom proxy URL is invalid; falling back to direct.' : 'Custom proxy URL is empty.',
        powertoolsDetected: pt.detected,
        powertoolsDisplayUrl: pt.displayUrl,
      };
    }
    if (parsed.hasCredentials) {
      return {
        mode,
        source: 'direct',
        url: '',
        displayUrl: parsed.displayUrl,
        unsupportedReason: 'proxy-has-credentials',
        warning: 'gflow-cli rejects proxies with user:pass@ credentials; proxy injection skipped.',
        powertoolsDetected: pt.detected,
        powertoolsDisplayUrl: pt.displayUrl,
      };
    }
    return {
      mode,
      source: 'custom',
      url: parsed.cleanUrl,
      displayUrl: parsed.displayUrl,
      unsupportedReason: '',
      warning: '',
      powertoolsDetected: pt.detected,
      powertoolsDisplayUrl: pt.displayUrl,
    };
  }

  // auto: Powertools no-TUN -> non-Powertools env proxy -> direct
  if (pt.detected && pt.proxyUrl) {
    if (pt.hasCredentials) {
      return {
        mode,
        source: 'direct',
        url: '',
        displayUrl: pt.displayUrl,
        unsupportedReason: 'proxy-has-credentials',
        warning: 'Powertools proxy contains user:pass@ credentials, which gflow-cli rejects. Configure a local credential-free proxy.',
        powertoolsDetected: true,
        powertoolsDisplayUrl: pt.displayUrl,
      };
    }
    return {
      mode,
      source: 'powertools',
      url: pt.proxyUrl,
      displayUrl: pt.displayUrl,
      unsupportedReason: '',
      warning: '',
      powertoolsDetected: true,
      powertoolsDisplayUrl: pt.displayUrl,
    };
  }

  const envProxy = readEnvProxy(env);
  const isStalePowertoolsEnv = Boolean(
    pt.reason === 'powertools-disabled' &&
    pt.managedProxyUrl &&
    envProxy &&
    envProxy.proxyUrl === pt.managedProxyUrl
  );
  if (envProxy && !isStalePowertoolsEnv) {
    if (envProxy.hasCredentials) {
      return {
        mode,
        source: 'direct',
        url: '',
        displayUrl: envProxy.displayUrl,
        unsupportedReason: 'proxy-has-credentials',
        warning: `Environment variable ${envProxy.key} contains user:pass@ credentials, which gflow-cli rejects.`,
        powertoolsDetected: false,
        powertoolsDisplayUrl: '',
      };
    }
    return {
      mode,
      source: 'env',
      url: envProxy.proxyUrl,
      displayUrl: envProxy.displayUrl,
      unsupportedReason: '',
      warning: '',
      powertoolsDetected: false,
      powertoolsDisplayUrl: '',
    };
  }

  const dotEnvProxy = readGflowDotEnvProxy({ config, env, platform, home });
  if (dotEnvProxy) {
    if (dotEnvProxy.hasCredentials) {
      return {
        mode,
        source: 'direct',
        url: '',
        displayUrl: dotEnvProxy.displayUrl,
        unsupportedReason: 'proxy-has-credentials',
        warning: `gflow .env variable ${dotEnvProxy.key} contains user:pass@ credentials, which gflow-cli rejects.`,
        powertoolsDetected: false,
        powertoolsDisplayUrl: '',
      };
    }
    return {
      mode,
      source: 'gflow-env',
      url: dotEnvProxy.proxyUrl,
      displayUrl: dotEnvProxy.displayUrl,
      unsupportedReason: '',
      warning: '',
      powertoolsDetected: false,
      powertoolsDisplayUrl: '',
    };
  }

  return {
    mode,
    source: 'direct',
    url: '',
    displayUrl: '',
    unsupportedReason: '',
    warning: '',
    powertoolsDetected: false,
    powertoolsDisplayUrl: '',
  };
}
