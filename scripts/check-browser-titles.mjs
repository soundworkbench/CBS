// node scripts/check-browser-titles.mjs <output directory> [directory of runtime tarballs]
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = resolve(process.argv[2]);
mkdirSync(output, { recursive: true });
const files = new Map();
for (const name of ['react', 'react-dom']) {
  files.set('/' + name, readFileSync(join(root, 'node_modules', name, 'umd', name + '.production.min.js')));
}
const plugins = ['auth-oidc', 'workbench-shell', 'ontology-core'];
for (const name of plugins) {
  const dir = process.argv[3] ?? join(root, 'plugins', name, 'dist-tar');
  const archives = existsSync(dir) ? readdirSync(dir).filter(file => file.endsWith('.tgz')) : [];
  const matches = archives.filter(file => file.includes('-plugin-' + name + '-'));
  const local = process.argv[3] === undefined && archives.length === 0;
  if (!local) assert.equal(matches.length, 1, 'Expected one archive per plugin');
  const member = path => local
    ? readFileSync(path === 'organization.json' ? join(root, 'org/default', path) : join(root, 'plugins', name, 'dist', path))
    : execFileSync('tar', ['-xOzf', join(dir, matches[0]), 'package/dist/' + path]);
  files.set('/' + name, member('client/index.js'));
  if (name === 'auth-oidc') {
    const { brandName, locale } = JSON.parse(member('organization.json'));
    files.set('/config', 'window.config = ' + JSON.stringify({ brandName, locale }));
  }
}
files.set('/test', readFileSync(new URL('title-regression.js', import.meta.url)));
const html = `<!doctype html><meta charset="utf-8"><title>Initial</title><link rel="icon" href="data:,">
<style>body{font:16px system-ui;margin:3rem}pre{line-height:1.6}h1{font-size:24px}</style>
<div id="root"></div><h1>Browser title regression</h1><pre></pre>
<script src="/react"></script><script src="/react-dom"></script><script src="/config"></script>
<script>
const host = { Plugin: class { constructor(app) { this.app = app; } } };
const modules = {react: React, 'react-dom': ReactDOM, antd: {}, '@nocobase/client': host};
window.define = Object.assign((name, deps, factory) => {
  modules[name.split('/plugin-')[1]] = factory(...deps.map(dep => modules[dep]));
}, {amd: true});
</script>
${plugins.map(name => '<script src="/' + name + '"></script>').join('')}
<script type="module" src="/test"></script>`;
let report;
const server = createServer(async (req, res) => {
  if (req.url === '/results' && req.method === 'POST') {
    let data = '';
    for await (const chunk of req) data += chunk;
    report = JSON.parse(data);
    return res.end();
  }
  if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(html);
  if (!files.has(req.url)) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': 'application/javascript' }).end(files.get(req.url));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
try {
  const child = spawn('real-browser-shot', [
    '--url', 'http://127.0.0.1:' + server.address().port + '/', '--out', join(output, 'titles.png'),
    '--wait-selector', '#complete', '--strict', '--dpr', '2', '--viewport', '1440x900',
  ], { stdio: 'inherit' });
  const code = await new Promise((resolve, reject) => child.once('error', reject).once('exit', resolve));
  if (report) writeFileSync(join(output, 'results.json'), JSON.stringify(report, null, 2) + '\n');
  assert.equal(code, 0);
  assert.ok(report?.cases.length && report.cases.every(test => test.pass), 'Title regression failed');
} finally {
  server.close();
}
