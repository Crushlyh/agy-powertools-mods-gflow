import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_MODEL_CATALOG } from '../sidecars/gflow/gflow-runner.mjs';
import { buildInjectedScript } from '../sidecars/gflow/native-overview.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const INDEX_HTML_PATH = path.join(REPO_ROOT, 'sidecars', 'gflow', 'index.html');
const PORT = Number(process.env.PORT) || 4173;
const HOST = '127.0.0.1';

const state = {
  config: {
    noSpend: true,
    maxCredits: 40,
    profile: 'default',
    project: 'proj_demo_tokyo_reel',
    imageModel: 'nano3',
    videoModel: 'veo-lite',
    browserVisibility: 'auto',
    jitterRange: '10-30',
    outputDir: 'C:\\Users\\Demo\\Downloads\\gflow-cli',
    gflowHome: 'C:\\Users\\Demo\\AppData\\Local\\ffroliva\\gflow-cli',
    gflowBin: 'C:\\Users\\Demo\\.local\\bin\\gflow.exe',
    proxyMode: 'auto',
    proxyUrl: '',
    overviewEmbedEnabled: true,
    titlebarQuickPreview: true,
    overviewPatchedBySelf: [],
  },
  credits: 1250,
  creditsUpdatedAt: Date.now(),
  overviewEnabled: true,
  quickPreviewEnabled: true,
};

const SAMPLE_IMAGES = [
  {
    id: 'media-img-9f1a01',
    filename: 'tokyo-balloon-9x16.png',
    local_path: 'C:\\Users\\Demo\\Downloads\\gflow-cli\\images\\tokyo-balloon-9x16.png',
    title: 'Tokyo Sunrise Hot Air Balloon',
    svgBg: ['#0ea5e9', '#1e1b4b'],
    svgAccent: '#fbbf24',
  },
  {
    id: 'media-img-3c8b22',
    filename: 'aria-character-sheet.png',
    local_path: 'C:\\Users\\Demo\\Downloads\\gflow-cli\\images\\aria-character-sheet.png',
    title: 'Aria Character Reference Sheet',
    svgBg: ['#7c3aed', '#0f172a'],
    svgAccent: '#38bdf8',
  },
  {
    id: 'media-img-7a4d90',
    filename: 'neon-alley-keyframe.png',
    local_path: 'C:\\Users\\Demo\\Downloads\\gflow-cli\\images\\neon-alley-keyframe.png',
    title: 'Neon Alley Rain Keyframe',
    svgBg: ['#ec4899', '#111827'],
    svgAccent: '#22d3ee',
  },
];

const SAMPLE_VIDEOS = [
  {
    id: 'media-vid-11e04c',
    filename: 'shot01-pushin-8s.mp4',
    local_path: 'C:\\Users\\Demo\\Downloads\\gflow-cli\\videos\\shot01-pushin-8s.mp4',
  },
  {
    id: 'media-vid-88b21a',
    filename: 'shot02-alley-omni12.mp4',
    local_path: 'C:\\Users\\Demo\\Downloads\\gflow-cli\\videos\\shot02-alley-omni12.mp4',
  },
];

function buildSvgDataUrl(item) {
  const [c1, c2] = item.svgBg;
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200">',
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs>`,
    '<rect width="320" height="200" fill="url(#g)"/>',
    `<circle cx="240" cy="64" r="36" fill="${item.svgAccent}" opacity="0.85"/>`,
    '<path d="M0 150 Q90 105 180 140 T320 125 L320 200 L0 200 Z" fill="#020617" opacity="0.65"/>',
    `<text x="18" y="176" fill="#f8fafc" font-family="sans-serif" font-size="14" font-weight="600">${item.title}</text>`,
    '</svg>',
  ].join('');
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

function computeDemoProxy() {
  if (state.config.proxyMode === 'direct') {
    return {
      mode: 'direct',
      source: 'direct',
      url: '',
      displayUrl: '',
      unsupportedReason: '',
      warning: '',
      powertoolsDetected: true,
      powertoolsDisplayUrl: 'http://127.0.0.1:7897',
    };
  }
  if (state.config.proxyMode === 'custom') {
    const raw = (state.config.proxyUrl || '').trim();
    if (!raw) {
      return {
        mode: 'custom',
        source: 'direct',
        url: '',
        displayUrl: '',
        unsupportedReason: 'custom-empty',
        warning: 'Custom proxy URL is empty; demo falling back to direct.',
        powertoolsDetected: true,
        powertoolsDisplayUrl: 'http://127.0.0.1:7897',
      };
    }
    if (raw.includes('@')) {
      return {
        mode: 'custom',
        source: 'direct',
        url: '',
        displayUrl: raw,
        unsupportedReason: 'proxy-has-credentials',
        warning: 'gflow-cli rejects proxies with user:pass@ credentials; proxy injection skipped.',
        powertoolsDetected: true,
        powertoolsDisplayUrl: 'http://127.0.0.1:7897',
      };
    }
    return {
      mode: 'custom',
      source: 'custom',
      url: raw,
      displayUrl: raw,
      unsupportedReason: '',
      warning: '',
      powertoolsDetected: true,
      powertoolsDisplayUrl: 'http://127.0.0.1:7897',
    };
  }
  return {
    mode: 'auto',
    source: 'powertools',
    url: 'http://127.0.0.1:7897',
    displayUrl: 'http://127.0.0.1:7897',
    unsupportedReason: '',
    warning: '',
    powertoolsDetected: true,
    powertoolsDisplayUrl: 'http://127.0.0.1:7897',
  };
}

function buildSnapshot(kind = 'images') {
  const items = kind === 'videos' ? SAMPLE_VIDEOS : SAMPLE_IMAGES;
  return {
    ok: true,
    demo: true,
    manifest: {
      name: 'agy-powertools-mods-gflow',
      displayName: 'Google Flow 伴生扩展 (gflow) [Demo]',
      version: '0.4.0',
    },
    dataDir: 'in-memory-demo',
    config: {
      ...state.config,
      overviewEmbedEnabled: state.overviewEnabled,
      titlebarQuickPreview: state.quickPreviewEnabled,
    },
    proxy: computeDemoProxy(),
    environment: {
      gflowFound: true,
      gflowPath: state.config.gflowBin,
      gflowSource: 'demo',
      gflowVersion: '0.116.0 (demo)',
      uvFound: true,
      uvVersion: 'uv 0.13.13',
      gflowHome: state.config.gflowHome,
      outputDir: state.config.outputDir,
      installCommands: [
        'uv tool install gflow-cli',
        'uv tool run --from gflow-cli playwright install chromium',
        'gflow auth login --browser chrome',
      ],
    },
    profiles: [
      { name: 'default', account: 'creator@gmail.com', strategy: 'chrome', hasMismatch: false },
      { name: 'studio', account: 'studio@gmail.com', strategy: 'chrome', hasMismatch: false },
    ],
    auth: {
      ok: true,
      code: 0,
      status: { status: 'authenticated', profile: state.config.profile || 'default', user_email: 'creator@gmail.com' },
      error: '',
    },
    credits: {
      ok: true,
      code: 0,
      updatedAt: state.creditsUpdatedAt,
      data: { credits: state.credits, profile: state.config.profile || 'default' },
      error: '',
    },
    media: {
      ok: true,
      source: 'demo-catalog',
      kind,
      outputDir: state.config.outputDir,
      items,
    },
    models: {
      ok: true,
      source: 'demo',
      ...DEFAULT_MODEL_CATALOG,
    },
    login: { status: 'idle', message: '' },
    overview: {
      enabled: state.overviewEnabled,
      quickPreviewEnabled: state.quickPreviewEnabled,
      portFound: true,
      attachedCount: state.overviewEnabled || state.quickPreviewEnabled ? 1 : 0,
      supported: true,
      platform: process.platform,
      shortcutCount: 1,
      patchedCount: state.overviewEnabled ? 1 : 0,
      ownedCount: state.overviewEnabled ? 1 : 0,
      manualCommand: '',
    },
  };
}

function buildOverviewDemoHtml(origin) {
  const injected = buildInjectedScript(origin);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="color-scheme" content="light dark" />
  <title>Antigravity 原生集成预览 (Demo) · Google Flow</title>
  <style>
    :root {
      --background: #0f1117;
      --card: #161b22;
      --sidebar: #11151d;
      --border: rgba(255, 255, 255, 0.12);
      --foreground: #e5e7eb;
      --secondary: rgba(255, 255, 255, 0.08);
      --muted-foreground: #9ca3af;
      --primary: #0a84ff;
      --success: #30d158;
      --warning: #ff9f0a;
      --error: #ff453a;
    }
    @media (prefers-color-scheme: light) {
      :root {
        --background: #f2f2f7;
        --card: #ffffff;
        --sidebar: #f7f7fb;
        --border: rgba(15, 23, 42, 0.1);
        --foreground: #1d1d1f;
        --secondary: rgba(15, 23, 42, 0.05);
        --muted-foreground: #5c6270;
        --primary: #0071e3;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
      background: var(--background);
      color: var(--foreground);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 18px;
      padding-bottom: 40px;
    }
    .mock-titlebar {
      width: 100%;
      height: 40px;
      padding: 0 14px;
      background: var(--sidebar);
      border-bottom: 1px solid var(--border);
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
    }
    .mock-titlebar-right {
      display: inline-flex;
      align-items: center;
      gap: 6px;
    }
    .mock-tb-btn {
      padding: 4px 8px;
      border-radius: 6px;
      border: 1px solid var(--border);
      background: transparent;
      color: var(--muted-foreground);
      font-size: 11px;
    }
    .mock-overview-shell {
      width: 268px;
      border-radius: 14px;
      border: 1px solid var(--border);
      background: var(--sidebar);
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }
    .mock-overview-head {
      padding: 10px 12px;
      font-size: 12.5px;
      font-weight: 600;
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
    }
    .mock-overview-body {
      padding: 10px;
      font-size: 12px;
      color: var(--muted-foreground);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .mock-step {
      padding: 8px 10px;
      border-radius: 9px;
      border: 1px solid var(--border);
      background: var(--card);
      color: var(--foreground);
    }
  </style>
</head>
<body>
  <header class="mock-titlebar">
    <span>Antigravity Workspace (Mock) · <a href="/" style="color:var(--primary);text-decoration:none;">← 返回主侧边栏面板</a></span>
    <div class="mock-titlebar-right">
      <button type="button" class="mock-tb-btn" data-testid="titlebar-more-actions">···</button>
    </div>
  </header>

  <p style="margin:0;font-size:12px;color:var(--muted-foreground);">点击右上角 Flow 图标查看「控制中心快捷浮窗」，下方为 268px 窄栏右侧概览小组件效果：</p>

  <div class="mock-overview-shell">
    <div class="mock-overview-head">
      <span>概览 (Overview Mock)</span>
      <span style="color:var(--muted-foreground);font-weight:400;font-size:11px;">268px</span>
    </div>
    <div class="mock-overview-body" data-testid="overview-panel">
      <div class="mock-step">✓ 原生任务进度（模拟区域）</div>
      <div class="mock-step">✓ 子智能体状态（模拟区域）</div>
    </div>
  </div>

  <script>
    const ROUTE_MAP = {
      'overview.sync': '/api/sync',
      'overview.saveConfig': '/api/config/save',
      'overview.renew': '/api/auth/renew',
      'overview.login': '/api/auth/login',
      'overview.loginStatus': '/api/auth/login/status',
      'overview.loginCancel': '/api/auth/login/cancel',
      'overview.mediaList': '/api/media/list',
      'overview.mediaPreview': '/api/media/preview',
    };
    globalThis.__ptmodGflowInvoke = async (rawPayload) => {
      const req = JSON.parse(rawPayload);
      const endpoint = ROUTE_MAP[req.method];
      if (!endpoint) {
        globalThis.__ptmodGflowReceive?.(req.id, { __bridgeError: 'Unknown method: ' + req.method });
        return;
      }
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(req.params || {}),
        });
        const data = await res.json();
        globalThis.__ptmodGflowReceive?.(req.id, data);
      } catch (err) {
        globalThis.__ptmodGflowReceive?.(req.id, { __bridgeError: err?.message || String(err) });
      }
    };
  </script>
  <script>${injected}</script>
</body>
</html>`;
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); }
    });
  });
}

function sendJson(res, statusCode, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
  if (req.method === 'GET' && url.pathname === '/') {
    const html = fs.readFileSync(INDEX_HTML_PATH, 'utf8').replace(
      '<main id="main-content" class="ap-shell" tabindex="-1">',
      '<main id="main-content" class="ap-shell" tabindex="-1"><div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;font-size:0.75rem;color:var(--fg-muted);padding:8px 12px;border-radius:12px;border:1px solid var(--border-hairline);background:var(--bg-glass);"><span>交互式本地 Demo（内存模拟数据）</span><a href="/overview" style="color:var(--accent);font-weight:600;text-decoration:none;">查看标题栏浮窗 + 窄栏概览小组件效果 →</a></div>'
    );
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
    return;
  }

  if (req.method === 'GET' && url.pathname === '/overview') {
    const origin = `http://${HOST}:${PORT}`;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(buildOverviewDemoHtml(origin));
    return;
  }

  if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
    const body = await readJsonBody(req);
    switch (url.pathname) {
      case '/api/sync':
        state.creditsUpdatedAt = Date.now();
        return sendJson(res, 200, buildSnapshot('images'));
      case '/api/doctor': {
        const snap = buildSnapshot('images');
        return sendJson(res, 200, { ok: true, environment: snap.environment, proxy: snap.proxy });
      }
      case '/api/models':
        return sendJson(res, 200, buildSnapshot('images').models);
      case '/api/auth/status': {
        const snap = buildSnapshot('images');
        return sendJson(res, 200, { ...snap.auth, profiles: snap.profiles });
      }
      case '/api/auth/renew':
        return sendJson(res, 200, { ok: true, code: 0, demo: true });
      case '/api/auth/login':
        return sendJson(res, 200, { ok: true, demo: true, login: { status: 'idle', message: 'Demo mode' } });
      case '/api/auth/login/status':
        return sendJson(res, 200, { ok: true, login: { status: 'idle', message: '' } });
      case '/api/auth/login/cancel':
        return sendJson(res, 200, { ok: true, login: { status: 'cancelled', message: '' } });
      case '/api/credits':
        state.creditsUpdatedAt = Date.now();
        return sendJson(res, 200, { ok: true, code: 0, updatedAt: state.creditsUpdatedAt, data: { credits: state.credits } });
      case '/api/config/save': {
        const prev = { ...state.config };
        state.config = {
          ...state.config,
          ...body,
          noSpend: body.noSpend !== undefined ? Boolean(body.noSpend) : state.config.noSpend,
          maxCredits: body.maxCredits === undefined
            ? state.config.maxCredits
            : (body.maxCredits === null || body.maxCredits === '' ? null : Number(body.maxCredits)),
        };
        const mcpReloadRequired =
          prev.noSpend !== state.config.noSpend ||
          prev.proxyMode !== state.config.proxyMode ||
          prev.proxyUrl !== state.config.proxyUrl ||
          prev.maxCredits !== state.config.maxCredits;
        return sendJson(res, 200, {
          ok: true,
          config: state.config,
          proxy: computeDemoProxy(),
          mcpReloadRequired,
        });
      }
      case '/api/media/list': {
        const kind = body?.kind === 'videos' ? 'videos' : 'images';
        const snap = buildSnapshot(kind);
        return sendJson(res, 200, snap.media);
      }
      case '/api/media/preview': {
        const match = SAMPLE_IMAGES.find((img) => img.local_path === body?.filePath);
        if (!match) return sendJson(res, 200, { ok: false, reason: 'missing' });
        return sendJson(res, 200, { ok: true, mime: 'image/svg+xml', dataUrl: buildSvgDataUrl(match) });
      }
      case '/api/overview-embed/status':
        return sendJson(res, 200, { ok: true, ...buildSnapshot('images').overview });
      case '/api/overview-embed/toggle':
        state.overviewEnabled = Boolean(body?.enabled);
        state.config.overviewEmbedEnabled = state.overviewEnabled;
        return sendJson(res, 200, { ok: true, ...buildSnapshot('images').overview });
      case '/api/quick-preview/toggle':
        state.quickPreviewEnabled = Boolean(body?.enabled);
        state.config.titlebarQuickPreview = state.quickPreviewEnabled;
        return sendJson(res, 200, { ok: true, ...buildSnapshot('images').overview });
      case '/api/open-url':
        return sendJson(res, 200, { ok: true, demo: true });
      default:
        return sendJson(res, 404, { ok: false, error: 'Unknown API route' });
    }
  }

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

server.listen(PORT, HOST, () => {
  console.log(`[gflow-demo] Interactive demo listening on http://${HOST}:${PORT}`);
});
