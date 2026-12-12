import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditBundle } from '../packages/workbench-kit/runtime.mjs';
import { allPlugins } from './plugin-scope.mjs';
import { inspect } from './scan-hygiene.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const scratch = /(^|\/)(?:\.autoloop-[^/]*|\.npm-cache|node_modules|dist)(\/|$)/;
export function checkSource(file, text) {
  if (scratch.test(file)) return [];
  const hits = new Set(inspect(text).map(rule => 'privacy/' + rule));
  if (!/^(?:plugins|packages)\/[^/]+\/src\/.*\.(?:[cm]?[jt]sx?|css|scss|less)$/.test(file) ||
      /(?:\/__tests__\/|\.(?:test|spec)\.)/.test(file)) return [...hits];
  if (!/(?:^|[/.])(?:tokens?|theme)(?:[/.]|$)/i.test(file)) {
    for (const line of text.split('\n')) {
      if (/#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})\b/i.test(line) &&
          !/(?:\/\/|\/\*)\s*guard-allow-color:\s*\S+/.test(line)) hits.add('hex-color');
    }
  }
  if (!/<\s*(?:select\b|\w*PageHeader\b|\w*Sidebar\b|Sider\b|aside\b)|\bicon\b/.test(text)) return [...hits];
  const ts = require('typescript');
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const business = /^plugins\/(?!workbench-shell\/)/.test(file);
  const headers = new Set();
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(tree);
      const props = node.attributes.properties;
      if (tag === 'select') hits.add('native-select');
      if (/(?:SubMenu|MenuSubItem|SidebarMenuSubButton)$/.test(tag) &&
          props.some(p => p.name?.getText(tree) === 'icon')) hits.add('submenu-icon');
      if (business && (/^(?:\w*Sidebar|Sider|Layout\.Sider)$/.test(tag) ||
          (tag === 'aside' && /sidebar|side-nav/i.test(node.getText(tree))))) hits.add('page-layout');
      if (/PageHeader$/.test(tag)) {
        const scope = ts.findAncestor(node, n => ts.isFunctionLike(n)) ?? tree;
        if (headers.has(scope) || tag === 'PageHeader') hits.add('page-layout');
        headers.add(scope);
      }
    }
    if (ts.isPropertyAssignment(node) && node.name.getText(tree).replace(/['"]/g, '') === 'icon' &&
        ts.findAncestor(node, p => ts.isPropertyAssignment(p) &&
          /^(?:children|subMenu|subItems)$/.test(p.name.getText(tree).replace(/['"]/g, '')))) hits.add('submenu-icon');
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return [...hits];
}

export function guard() {
  const start = performance.now();
  const errors = [];
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  for (const file of files) {
    if (scratch.test(file) || file.endsWith('.tgz') || !existsSync(resolve(root, file))) continue;
    for (const rule of checkSource(file, readFileSync(resolve(root, file), 'utf8'))) errors.push(file + ': ' + rule);
  }
  for (const dir of allPlugins) {
    const slug = dir.split('/')[1];
    const meta = resolve(root, dir, '.client-meta.json');
    const js = resolve(root, dir, 'dist/client/index.js');
    if (!existsSync(meta) && !existsSync(js)) continue; // Clean checkout. Builds also enforce the contract.
    if (!existsSync(meta) || !existsSync(js)) { errors.push(dir + ': incomplete build'); continue; }
    const data = JSON.parse(readFileSync(meta, 'utf8'));
    const size = Math.max(statSync(js).size, data.bytes);
    for (const rule of auditBundle(slug, data, size, slug === 'workbench-shell' ? 'shell' : '')) errors.push(dir + ': ' + rule);
  }
  console.log('Guard: ' + files.length + ' paths in ' + Math.round(performance.now() - start) + ' ms');
  if (errors.length) throw new Error(errors.join('\n'));
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) guard();
