import crypto from 'node:crypto';
import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { compileScopedStyles } from '../../scripts/build-workbench-plugin.mjs';
import { buildBootstrapForProfile, SYNTHETIC_PROFILES } from './fixtures.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const port = Number(process.env.E2E_PORT || 4179);

async function buildAssets() {
  const org = JSON.parse(await readFile(path.join(repoRoot, 'org/default/organization.json'), 'utf8'));
  const tokenMap = {
    accent: '--sw-accent',
    accentSoft: '--sw-accent-soft',
    surface: '--sw-surface',
    mutedSurface: '--sw-muted-surface',
    text: '--sw-text',
    mutedText: '--sw-muted-text',
    border: '--sw-border',
  };
  const tokenDecls = Object.entries(org.theme.tokens).map(([key, value]) => `${tokenMap[key]}:${value}`);

  const shellStylesPath = path.join(repoRoot, 'plugins/workbench-shell/src/client/styles.css');
  const shellRaw = await readFile(shellStylesPath, 'utf8');
  const kitControlsCss = await readFile(path.join(repoRoot, 'packages/workbench-kit/src/controls.css'), 'utf8');
  const kitContentCss = await readFile(path.join(repoRoot, 'packages/workbench-kit/src/content.css'), 'utf8');

  const compiledShellCss = await compileScopedStyles({
    raw: shellRaw,
    base: path.dirname(shellStylesPath),
    scope: '.sw-shell-root',
    sourceDirs: [
      path.join(repoRoot, 'plugins/workbench-shell/src/client'),
      path.join(repoRoot, 'packages/workbench-kit/src'),
      __dirname,
    ],
    tokenDecls,
  });

  const baseReset = 'html,body,#root{margin:0;padding:0;width:100%;min-height:100%;}\n';
  const cssBuffer = Buffer.from(baseReset + compiledShellCss + '\n' + kitControlsCss + '\n' + kitContentCss, 'utf8');
  const cssHash = crypto.createHash('sha256').update(cssBuffer).digest('hex').slice(0, 10);

  const esbuildResult = await build({
    entryPoints: [path.join(__dirname, 'app.tsx')],
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2022',
    minify: true,
    define: {
      'process.env.NODE_ENV': '"production"',
    },
    plugins: [
      {
        name: 'e2e-harness-aliases',
        setup(b) {
          b.onResolve({ filter: /^@workbench-shell\/style$/ }, () => ({
            path: '@workbench-shell/style',
            namespace: 'e2e-empty-css',
          }));
          b.onLoad({ filter: /.*/, namespace: 'e2e-empty-css' }, () => ({
            contents: 'export default "";',
            loader: 'js',
          }));
          b.onResolve({ filter: /^@nocobase\/client$/ }, () => ({
            path: path.join(__dirname, 'nocobase-mock.tsx'),
          }));
        },
      },
    ],
  });

  const jsBuffer = Buffer.from(esbuildResult.outputFiles[0].contents);
  const jsHash = crypto.createHash('sha256').update(jsBuffer).digest('hex').slice(0, 10);

  return {
    cssPath: `/wb-assets/workbench-shell.${cssHash}.css`,
    jsPath: `/wb-assets/workbench-e2e.${jsHash}.js`,
    cssBuffer,
    jsBuffer,
    cssHash,
    jsHash,
  };
}

const assets = await buildAssets();
const assetRequests = new Map();

function renderHtml(profileKey = 'admin') {
  const initialSession = buildBootstrapForProfile(profileKey);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>SoundWorkbench</title>
  <link rel="stylesheet" href="${assets.cssPath}" />
</head>
<body>
  <div id="root"></div>
  <script>
    window.__E2E_INITIAL_PROFILE__ = ${JSON.stringify(profileKey)};
    window.__E2E_INITIAL_SESSION__ = ${JSON.stringify(initialSession)};
  </script>
  <script type="module" src="${assets.jsPath}"></script>
</body>
</html>`;
}

let savedPrefs = { defaultHome: null, theme: 'light' };

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${port}`);
  const pathname = url.pathname;

  if (pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, cssPath: assets.cssPath, jsPath: assets.jsPath }));
    return;
  }

  if (pathname === '/api/e2e:asset-hits') {
    if (req.method === 'POST' && url.searchParams.get('reset') === '1') {
      assetRequests.clear();
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({
      cssPath: assets.cssPath,
      jsPath: assets.jsPath,
      hits: Object.fromEntries(assetRequests.entries()),
    }));
    return;
  }

  if (pathname === assets.cssPath || pathname === assets.jsPath) {
    const isCss = pathname === assets.cssPath;
    const etag = `"${isCss ? assets.cssHash : assets.jsHash}"`;
    const record = assetRequests.get(pathname) ?? { total: 0, status200: 0, status304: 0 };
    record.total += 1;
    if (req.headers['if-none-match'] === etag) {
      record.status304 += 1;
      assetRequests.set(pathname, record);
      res.writeHead(304, {
        ETag: etag,
        'Cache-Control': 'public, max-age=31536000, immutable',
      });
      res.end();
      return;
    }
    record.status200 += 1;
    assetRequests.set(pathname, record);
    res.writeHead(200, {
      'Content-Type': isCss ? 'text/css; charset=utf-8' : 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: etag,
    });
    res.end(isCss ? assets.cssBuffer : assets.jsBuffer);
    return;
  }

  if (pathname === '/api/workbenchShell:bootstrap') {
    const profile = url.searchParams.get('profile') === 'member' ? 'member' : 'admin';
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ data: buildBootstrapForProfile(profile, savedPrefs) }));
    return;
  }

  if (pathname === '/api/workbenchShell:preferences' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      try {
        savedPrefs = { ...savedPrefs, ...JSON.parse(body || '{}') };
      } catch {}
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ data: savedPrefs }));
    });
    return;
  }

  if (pathname === '/api/workbenchShell:search') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ data: [] }));
    return;
  }

  if (pathname === '/api/auth:signOut' && req.method === 'POST') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ data: { ok: true } }));
    return;
  }

  if (pathname === '/api/auth:signIn' && req.method === 'POST') {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      let parsed = {};
      try { parsed = JSON.parse(body || '{}'); } catch {}
      const profile = parsed.account === 'member' ? SYNTHETIC_PROFILES.member : SYNTHETIC_PROFILES.admin;
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ data: { token: profile.token, user: profile } }));
    });
    return;
  }

  // SPA HTML shell for all workbench routes
  const profileParam = url.searchParams.get('profile') === 'member' ? 'member' : 'admin';
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-cache',
  });
  res.end(renderHtml(profileParam));
});

server.listen(port, '127.0.0.1', () => {
  console.log(`[e2e-harness] Listening on http://127.0.0.1:${port} (js=${assets.jsPath}, css=${assets.cssPath})`);
});
