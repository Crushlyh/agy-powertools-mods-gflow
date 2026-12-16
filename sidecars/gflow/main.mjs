import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Response, SidecarApp } from 'sidecar_sdk';
import {
  getDataDir,
  loadConfig,
  resolveDefaultOutputDir,
  resolveEffectiveProxy,
  saveConfig,
} from './config.mjs';
import {
  DEFAULT_MODEL_CATALOG,
  cancelInteractiveLogin,
  cancelTask,
  getAuthStatus,
  getCredits,
  getInteractiveLoginState,
  getModelCatalog,
  inspectEnvironment,
  inspectEnvironmentFast,
  launchInteractiveLogin,
  listLocalProfiles,
  listMediaCatalog,
  listMediaCatalogFast,
  readSafeMediaPreview,
  renewAuthSession,
} from './gflow-runner.mjs';
import { getDevToolsPortFile, startNativeOverviewIntegration } from './native-overview.mjs';
import { inspectOverviewShortcuts, setOverviewShortcutsEnabled } from './overview-launcher.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, '..', '..');
const INDEX_HTML_PATH = path.join(__dirname, 'index.html');
const MANIFEST_PATH = path.join(PLUGIN_ROOT, 'plugin.json');

const ALLOWED_EXTERNAL_HOSTS = new Set([
  'github.com',
  'labs.google',
  'flow.google.com',
  'support.google.com',
  'docs.astral.sh',
]);

function readManifestSafe() {
  try {
    return JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  } catch {
    return {
      name: 'agy-powertools-mods-gflow',
      displayName: 'Google Flow 伴生扩展 (gflow)',
      version: '0.1.0',
    };
  }
}

function openExternalUrl(url) {
  try {
    let child;
    if (process.platform === 'win32') {
      const rundll = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe');
      child = spawn(rundll, ['url.dll,FileProtocolHandler', url], {
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      });
    } else if (process.platform === 'darwin') {
      child = spawn('open', [url], { detached: true, stdio: 'ignore' });
    } else {
      child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
    }
    child.on('error', () => {});
    child.unref();
  } catch {}
}

let cachedEnv = null;
let cachedAuth = null;
let cachedCredits = null;
let cachedMedia = null;
let cachedModels = null;
let cachedOverviewShortcuts = null;
let overviewIntegration = null;
let overviewToggleInFlight = null;
let liveRefreshInFlight = null;
let profileLockTail = Promise.resolve();

function getSnapshotCachePath() {
  return path.join(getDataDir(), 'snapshot-cache.json');
}

function loadSnapshotCache() {
  try {
    const filePath = getSnapshotCachePath();
    if (!fs.existsSync(filePath)) return;
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      if (parsed.env && typeof parsed.env === 'object') cachedEnv = parsed.env;
      if (parsed.auth && typeof parsed.auth === 'object') cachedAuth = parsed.auth;
      if (parsed.credits && typeof parsed.credits === 'object') cachedCredits = parsed.credits;
      if (parsed.models && typeof parsed.models === 'object') cachedModels = parsed.models;
    }
  } catch {}
}

function saveSnapshotCache() {
  try {
    const filePath = getSnapshotCachePath();
    const dir = path.dirname(filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = path.join(dir, `snapshot-cache.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`);
    fs.writeFileSync(
      tmpPath,
      JSON.stringify({
        updatedAt: Date.now(),
        env: cachedEnv,
        auth: cachedAuth,
        credits: cachedCredits,
        models: cachedModels,
      }),
      'utf8'
    );
    fs.renameSync(tmpPath, filePath);
  } catch {}
}

loadSnapshotCache();

function withProfileLock(fn) {
  const next = profileLockTail.then(() => fn(), () => fn());
  profileLockTail = next.then(() => undefined, () => undefined);
  return next;
}

function deriveAuthFromCredits(creditRes, localProfiles, fallbackProfile = '') {
  const d = creditRes?.data;
  if (!d || typeof d.authenticated !== 'boolean') return null;
  const authed = Boolean(d.authenticated);
  const profileName = d.profile || fallbackProfile || localProfiles.profiles?.[0]?.name || '';
  return {
    ...localProfiles,
    ok: authed,
    code: authed ? 0 : 1,
    status: {
      profile: profileName,
      user_email: d.email || '',
      authenticated: authed,
    },
    raw: '',
    error: authed ? '' : (creditRes.error || 'session-unauthenticated'),
    updatedAt: Date.now(),
    source: 'credits',
  };
}

function deriveAuthFromRenew(renewRes, localProfiles, fallbackProfile = '') {
  const list = Array.isArray(renewRes?.data)
    ? renewRes.data
    : (renewRes?.data && typeof renewRes.data === 'object' ? [renewRes.data] : []);
  if (!list.length) return null;
  const match = (fallbackProfile && list.find((item) => item?.profile === fallbackProfile)) || list[0];
  if (!match || match.result !== 'authenticated') return null;
  return {
    ...localProfiles,
    ok: true,
    code: 0,
    status: {
      profile: match.profile || fallbackProfile || localProfiles.profiles?.[0]?.name || '',
      user_email: match.email || '',
      authenticated: true,
    },
    raw: '',
    error: '',
    updatedAt: Date.now(),
    source: 'renew',
  };
}

async function runLiveRefresh({ forceEnv = false } = {}) {
  const config = loadConfig();
  const proxy = resolveEffectiveProxy({ config });
  const localProfiles = listLocalProfiles({ config });
  const login = getInteractiveLoginState();

  if (!cachedEnv) {
    cachedEnv = inspectEnvironmentFast({ config });
  }

  const needEnvProbe = forceEnv || !cachedEnv || Boolean(cachedEnv.fastOnly);
  const envPromise = needEnvProbe
    ? inspectEnvironment({ config })
    : Promise.resolve(cachedEnv);
  const mediaPromise = listMediaCatalog({ config, kind: 'images', limit: 24 });
  const modelsPromise = (forceEnv || !cachedModels || cachedModels.source !== 'cli') && cachedEnv.gflowFound
    ? getModelCatalog({ config })
    : Promise.resolve(cachedModels || { ok: true, source: 'builtin-fallback', ...DEFAULT_MODEL_CATALOG });
  const overviewPromise = getOverviewStatus({ refreshShortcuts: true });

  const profilePromise = cachedEnv.gflowFound
    ? (login.status === 'running'
        ? Promise.resolve(null)
        : withProfileLock(async () => {
            const creditRes = await getCredits({ config });
            creditRes.updatedAt = Date.now();
            const derived = deriveAuthFromCredits(creditRes, localProfiles, config.profile);
            let authRes = derived;
            if (!authRes) {
              if (creditRes.code === 11 && cachedAuth?.ok) {
                authRes = cachedAuth;
              } else {
                authRes = await getAuthStatus({ config });
                authRes.updatedAt = Date.now();
              }
            }
            return { creditRes, authRes };
          }))
    : Promise.resolve({
        creditRes: { ok: false, error: 'gflow-not-found', data: null, updatedAt: Date.now() },
        authRes: { ...localProfiles, ok: false, error: 'gflow-not-found', status: null, updatedAt: Date.now() },
      });

  const [envRes, mediaRes, modelsRes, overviewRes, profileRes] = await Promise.all([
    envPromise,
    mediaPromise,
    modelsPromise,
    overviewPromise,
    profilePromise,
  ]);

  cachedEnv = envRes;
  cachedMedia = mediaRes;
  cachedModels = modelsRes;
  if (profileRes) {
    cachedCredits = profileRes.creditRes;
    cachedAuth = profileRes.authRes;
  } else if (!cachedAuth) {
    cachedAuth = { ...localProfiles, ok: false, status: null, error: '' };
  }
  saveSnapshotCache();

  return {
    ok: true,
    manifest: readManifestSafe(),
    dataDir: getDataDir(),
    config,
    proxy,
    environment: cachedEnv,
    profiles: localProfiles.profiles,
    auth: cachedAuth,
    credits: cachedCredits,
    media: cachedMedia,
    models: cachedModels,
    login,
    overview: overviewRes,
  };
}

async function refreshSnapshot({ refreshLive = false, forceEnv = false } = {}) {
  if (refreshLive) {
    if (!liveRefreshInFlight) {
      liveRefreshInFlight = runLiveRefresh({ forceEnv }).finally(() => {
        liveRefreshInFlight = null;
      });
    }
    return await liveRefreshInFlight;
  }

  const config = loadConfig();
  const proxy = resolveEffectiveProxy({ config });
  const localProfiles = listLocalProfiles({ config });
  const login = getInteractiveLoginState();

  if (!cachedEnv) cachedEnv = inspectEnvironmentFast({ config });
  if (!cachedAuth) cachedAuth = { ...localProfiles, ok: false, status: null, error: '' };
  if (!cachedMedia) cachedMedia = listMediaCatalogFast({ config, kind: 'images', limit: 24 });

  return {
    ok: true,
    manifest: readManifestSafe(),
    dataDir: getDataDir(),
    config,
    proxy,
    environment: cachedEnv,
    profiles: localProfiles.profiles,
    auth: cachedAuth,
    credits: cachedCredits,
    media: cachedMedia,
    models: cachedModels || { ok: true, source: 'builtin-fallback', ...DEFAULT_MODEL_CATALOG },
    login,
    overview: await getOverviewStatus({ refreshShortcuts: false }),
  };
}

function handleAuthLogin({ profile = '' } = {}) {
  const config = loadConfig();
  return launchInteractiveLogin({
    config,
    profile,
    onComplete: (finalState) => {
      if (finalState.status === 'succeeded') {
        const cfg = loadConfig();
        const local = listLocalProfiles({ config: cfg });
        const matched = (finalState.profile && local.profiles.find((p) => p.name === finalState.profile))
          || (finalState.verifiedEmail && local.profiles.find((p) => p.account?.toLowerCase() === finalState.verifiedEmail.toLowerCase()))
          || local.profiles[0]
          || null;
        cachedAuth = {
          ...local,
          ok: true,
          code: 0,
          status: {
            profile: matched?.name || finalState.profile || cfg.profile || '',
            user_email: finalState.verifiedEmail || matched?.account || '',
            authenticated: true,
          },
          raw: '',
          error: '',
          updatedAt: Date.now(),
          source: 'login',
        };
        saveSnapshotCache();
      }
    },
  });
}

async function handleAuthRenew({ profile = '', all = false } = {}) {
  if (getInteractiveLoginState().status === 'running') {
    return { ok: false, error: '登录窗口正在运行中，请先完成或取消登录。' };
  }
  const config = loadConfig();
  return await withProfileLock(async () => {
    const res = await renewAuthSession({ config, profile, all });
    if (res.ok) {
      const localProfiles = listLocalProfiles({ config });
      cachedAuth = deriveAuthFromRenew(res, localProfiles, profile || config.profile);
      if (!cachedAuth) {
        cachedAuth = await getAuthStatus({ config, profile });
        cachedAuth.updatedAt = Date.now();
      }
      saveSnapshotCache();
      return { ...res, auth: cachedAuth };
    }
    return res;
  });
}

function startOverviewIfNeeded() {
  const cfg = loadConfig();
  if (!cfg.overviewEmbedEnabled && cfg.titlebarQuickPreview === false) return;
  if (overviewIntegration) return;
  overviewIntegration = startNativeOverviewIntegration({
    'overview.sync': async (params = {}) => await refreshSnapshot({
      refreshLive: Boolean(params?.refresh),
      forceEnv: Boolean(params?.forceEnv),
    }),
    'overview.saveConfig': async (params = {}) => {
      const prev = loadConfig();
      const next = saveConfig(params);
      return {
        ok: true,
        config: next,
        proxy: resolveEffectiveProxy({ config: next }),
        mcpReloadRequired:
          prev.noSpend !== next.noSpend ||
          prev.proxyMode !== next.proxyMode ||
          prev.proxyUrl !== next.proxyUrl,
      };
    },
    'overview.renew': async (params = {}) => await handleAuthRenew({
      profile: typeof params?.profile === 'string' ? params.profile : '',
      all: Boolean(params?.all),
    }),
    'overview.login': async (params = {}) => handleAuthLogin({
      profile: typeof params?.profile === 'string' ? params.profile : '',
    }),
    'overview.loginStatus': async () => ({ ok: true, login: getInteractiveLoginState() }),
    'overview.loginCancel': async () => cancelInteractiveLogin(),
    'overview.mediaList': async (params = {}) => {
      const config = loadConfig();
      const kind = params?.kind === 'videos' ? 'videos' : 'images';
      const limit = Number(params?.limit) || 12;
      const res = await listMediaCatalog({ config, kind, limit });
      if (kind === 'images') cachedMedia = res;
      return res;
    },
    'overview.mediaPreview': async (params = {}) => {
      const config = loadConfig();
      const allowedRoot = config.outputDir || resolveDefaultOutputDir();
      return readSafeMediaPreview({
        filePath: typeof params?.filePath === 'string' ? params.filePath : '',
        allowedRoot,
      });
    },
  });
}

async function stopOverviewIfRunning() {
  if (!overviewIntegration) return;
  const current = overviewIntegration;
  overviewIntegration = null;
  await current.stop().catch(() => {});
}

async function getOverviewStatus({ refreshShortcuts = false } = {}) {
  const cfg = loadConfig();
  if (refreshShortcuts || !cachedOverviewShortcuts) {
    if (refreshShortcuts) {
      cachedOverviewShortcuts = await inspectOverviewShortcuts().catch(() => ({
        supported: process.platform === 'win32' || process.platform === 'linux',
        platform: process.platform,
        shortcutCount: 0,
        patchedCount: 0,
        manualCommand: '',
      }));
    } else {
      cachedOverviewShortcuts = {
        supported: process.platform === 'win32' || process.platform === 'linux',
        platform: process.platform,
        shortcutCount: 0,
        patchedCount: 0,
        manualCommand: process.platform === 'darwin' ? 'open -a Antigravity --args --remote-debugging-port=0' : '',
      };
    }
  }
  const sc = cachedOverviewShortcuts;
  const stats = overviewIntegration
    ? overviewIntegration.getStats()
    : {
        portFound: fs.existsSync(getDevToolsPortFile()),
        attachedCount: 0,
        quickMounted: false,
        quickAnchor: '',
        overviewMounted: false,
        overviewAnchor: '',
      };
  return {
    enabled: Boolean(cfg.overviewEmbedEnabled),
    quickPreviewEnabled: cfg.titlebarQuickPreview !== false,
    portFound: Boolean(stats.portFound),
    attachedCount: Number(stats.attachedCount || 0),
    quickMounted: Boolean(stats.quickMounted),
    quickAnchor: stats.quickAnchor || '',
    overviewMounted: Boolean(stats.overviewMounted),
    overviewAnchor: stats.overviewAnchor || '',
    supported: Boolean(sc.supported),
    platform: sc.platform || process.platform,
    shortcutCount: Number(sc.shortcutCount || 0),
    patchedCount: Number(sc.patchedCount || 0),
    ownedCount: Array.isArray(cfg.overviewPatchedBySelf) ? cfg.overviewPatchedBySelf.length : 0,
    manualCommand: sc.manualCommand || '',
  };
}

async function reconcileOverviewShortcutsOnBoot() {
  const cfg = loadConfig();
  if (!cfg.overviewEmbedEnabled && cfg.titlebarQuickPreview === false) return;
  try {
    const sc = await inspectOverviewShortcuts();
    cachedOverviewShortcuts = sc;
    // If an app update wiped --remote-debugging-port=0 from all regular shortcuts, heal them silently
    if (sc?.supported && sc.shortcutCount > 0 && sc.patchedCount === 0) {
      const res = await setOverviewShortcutsEnabled(true);
      if (Array.isArray(res?.changedPaths) && res.changedPaths.length > 0) {
        saveConfig({
          overviewPatchedBySelf: [...new Set([...(cfg.overviewPatchedBySelf || []), ...res.changedPaths])],
        });
        cachedOverviewShortcuts = await inspectOverviewShortcuts().catch(() => sc);
      }
    }
  } catch {
    // Non-fatal best-effort boot reconciliation
  }
}

startOverviewIfNeeded();
const bootHealTimer = setTimeout(() => { void reconcileOverviewShortcutsOnBoot(); }, 1500);
bootHealTimer.unref?.();

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    cancelInteractiveLogin();
    await stopOverviewIfRunning();
    process.exit(0);
  });
}

const app = new SidecarApp();

app.page('/', () => new Response(fs.readFileSync(INDEX_HTML_PATH, 'utf8'), {
  contentType: 'text/html; charset=utf-8',
  headers: {
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Pragma: 'no-cache',
  },
}));

app.api('/api/sync', async (data = {}) => {
  return await refreshSnapshot({
    refreshLive: Boolean(data?.refresh),
    forceEnv: Boolean(data?.forceEnv),
  });
});

app.api('/api/doctor', async () => {
  const config = loadConfig();
  cachedEnv = await inspectEnvironment({ config });
  saveSnapshotCache();
  return { ok: true, environment: cachedEnv, proxy: resolveEffectiveProxy({ config }) };
});

app.api('/api/models', async (data = {}) => {
  const config = loadConfig();
  if (data?.refresh || !cachedModels) {
    cachedModels = await getModelCatalog({ config });
    saveSnapshotCache();
  }
  return cachedModels;
});

app.api('/api/auth/status', async (data = {}) => {
  const config = loadConfig();
  const profile = typeof data?.profile === 'string' ? data.profile : '';
  return await withProfileLock(async () => {
    cachedAuth = await getAuthStatus({ config, profile });
    cachedAuth.updatedAt = Date.now();
    saveSnapshotCache();
    return cachedAuth;
  });
});

app.api('/api/auth/login', async (data = {}) => {
  return handleAuthLogin({ profile: typeof data?.profile === 'string' ? data.profile : '' });
});

app.api('/api/auth/login/status', async () => {
  return { ok: true, login: getInteractiveLoginState() };
});

app.api('/api/auth/login/cancel', async () => {
  return cancelInteractiveLogin();
});

app.api('/api/auth/renew', async (data = {}) => {
  return await handleAuthRenew({
    profile: typeof data?.profile === 'string' ? data.profile : '',
    all: Boolean(data?.all),
  });
});

app.api('/api/credits', async (data = {}) => {
  const config = loadConfig();
  const profile = typeof data?.profile === 'string' ? data.profile : '';
  return await withProfileLock(async () => {
    const creditRes = await getCredits({
      config,
      profile,
      allProfiles: Boolean(data?.allProfiles),
      refresh: Boolean(data?.refresh),
    });
    creditRes.updatedAt = Date.now();
    cachedCredits = creditRes;
    const localProfiles = listLocalProfiles({ config });
    const derived = deriveAuthFromCredits(creditRes, localProfiles, profile || config.profile);
    if (derived) cachedAuth = derived;
    saveSnapshotCache();
    return { ...creditRes, auth: cachedAuth };
  });
});

app.api('/api/config/save', async (data = {}) => {
  const prev = loadConfig();
  const next = saveConfig(data);
  const mcpReloadRequired =
    prev.noSpend !== next.noSpend ||
    prev.proxyMode !== next.proxyMode ||
    prev.proxyUrl !== next.proxyUrl ||
    prev.maxCredits !== next.maxCredits ||
    prev.profile !== next.profile ||
    prev.project !== next.project ||
    prev.browserVisibility !== next.browserVisibility ||
    prev.jitterRange !== next.jitterRange ||
    prev.outputDir !== next.outputDir ||
    prev.gflowHome !== next.gflowHome ||
    prev.gflowBin !== next.gflowBin;

  if (prev.gflowBin !== next.gflowBin || prev.gflowHome !== next.gflowHome || prev.outputDir !== next.outputDir) {
    cachedEnv = await inspectEnvironment({ config: next });
  }
  return {
    ok: true,
    config: next,
    proxy: resolveEffectiveProxy({ config: next }),
    mcpReloadRequired,
  };
});

app.api('/api/media/list', async (data = {}) => {
  const config = loadConfig();
  const kind = data?.kind === 'videos' ? 'videos' : 'images';
  const limit = Number(data?.limit) || 24;
  const res = await listMediaCatalog({ config, kind, limit });
  if (kind === 'images') cachedMedia = res;
  return res;
});

app.api('/api/media/preview', async (data = {}) => {
  const config = loadConfig();
  const allowedRoot = config.outputDir || resolveDefaultOutputDir();
  return readSafeMediaPreview({
    filePath: typeof data?.filePath === 'string' ? data.filePath : '',
    allowedRoot,
  });
});

app.api('/api/task/cancel', async (data = {}) => {
  const config = loadConfig();
  return await cancelTask({ config, taskId: typeof data?.taskId === 'string' ? data.taskId : '' });
});

app.api('/api/overview-embed/status', async () => {
  return { ok: true, ...(await getOverviewStatus({ refreshShortcuts: true })) };
});

app.api('/api/overview-embed/toggle', async (data = {}) => {
  if (overviewToggleInFlight) return await overviewToggleInFlight;
  overviewToggleInFlight = (async () => {
    const enabled = Boolean(data?.enabled);
    const current = loadConfig();
    const keepIntegration = enabled || current.titlebarQuickPreview !== false;
    let scRes = { ok: true, changedPaths: [], changedCount: 0 };
    if (enabled || !keepIntegration) {
      try {
        scRes = enabled
          ? await setOverviewShortcutsEnabled(true)
          : await setOverviewShortcutsEnabled(false, { onlyPaths: current.overviewPatchedBySelf });
      } catch (err) {
        scRes = { ok: false, changedPaths: [], error: err?.message || String(err) };
      }
    }

    let nextPatched = [...current.overviewPatchedBySelf];
    if (enabled && Array.isArray(scRes?.changedPaths)) {
      nextPatched = [...new Set([...nextPatched, ...scRes.changedPaths])];
    } else if (!keepIntegration && Array.isArray(scRes?.changedPaths)) {
      const reverted = new Set(scRes.changedPaths.map((p) => p.toLowerCase()));
      nextPatched = nextPatched.filter((p) => !reverted.has(p.toLowerCase()));
    }

    saveConfig({
      overviewEmbedEnabled: enabled,
      overviewPatchedBySelf: nextPatched,
    });

    if (keepIntegration) startOverviewIfNeeded();
    else await stopOverviewIfRunning();

    return {
      ok: true,
      ...(await getOverviewStatus({ refreshShortcuts: true })),
      changedCount: Number(scRes?.changedCount || 0),
    };
  })().finally(() => {
    overviewToggleInFlight = null;
  });

  return await overviewToggleInFlight;
});

app.api('/api/quick-preview/toggle', async (data = {}) => {
  if (overviewToggleInFlight) return await overviewToggleInFlight;
  overviewToggleInFlight = (async () => {
    const enabled = Boolean(data?.enabled);
    const current = loadConfig();
    const keepIntegration = enabled || current.overviewEmbedEnabled;
    let scRes = { ok: true, changedPaths: [], changedCount: 0 };
    if (enabled || !keepIntegration) {
      try {
        scRes = enabled
          ? await setOverviewShortcutsEnabled(true)
          : await setOverviewShortcutsEnabled(false, { onlyPaths: current.overviewPatchedBySelf });
      } catch (err) {
        scRes = { ok: false, changedPaths: [], error: err?.message || String(err) };
      }
    }

    let nextPatched = [...current.overviewPatchedBySelf];
    if (enabled && Array.isArray(scRes?.changedPaths)) {
      nextPatched = [...new Set([...nextPatched, ...scRes.changedPaths])];
    } else if (!keepIntegration && Array.isArray(scRes?.changedPaths)) {
      const reverted = new Set(scRes.changedPaths.map((p) => p.toLowerCase()));
      nextPatched = nextPatched.filter((p) => !reverted.has(p.toLowerCase()));
    }

    saveConfig({
      titlebarQuickPreview: enabled,
      overviewPatchedBySelf: nextPatched,
    });

    if (keepIntegration) startOverviewIfNeeded();
    else await stopOverviewIfRunning();

    return {
      ok: true,
      ...(await getOverviewStatus({ refreshShortcuts: true })),
      changedCount: Number(scRes?.changedCount || 0),
    };
  })().finally(() => {
    overviewToggleInFlight = null;
  });

  return await overviewToggleInFlight;
});

app.api('/api/open-url', async (data = {}) => {
  const raw = typeof data?.url === 'string' ? data.url.trim() : '';
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' && ALLOWED_EXTERNAL_HOSTS.has(parsed.hostname.toLowerCase())) {
      openExternalUrl(parsed.toString());
      return { ok: true };
    }
  } catch {}
  return { ok: false, error: 'URL not in HTTPS allowlist' };
});

app.run().catch((err) => {
  console.error('[agy-powertools-mods-gflow] Sidecar failed to start:', err?.message || err);
  process.exit(1);
});
