import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditBundle } from '../packages/workbench-kit/runtime.mjs';
import { allPlugins } from './plugin-scope.mjs';
import { inspect, SNAPSHOT_PNG_PATH } from './scan-hygiene.mjs';
import { chunkDir, declaredArchive, limits, localMember, memberText, notice, sha256 } from './plugin-archive.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const scratch = /(^|\/)(?:\.autoloop-[^/]*|\.npm-cache|node_modules|dist)(\/|$)/;
const CS_ZERO_TOLERANCE = /^(?:packages\/workbench-kit|plugins\/workbench-shell|plugins\/hub|plugins\/insights|plugins\/planning)\//;
const CS_TOKEN_RE = /--cs-[a-zA-Z0-9_-]*/g;
const ENTERPRISE_GRID_CHART_RE = /(?:(?:import|from)\s+['"]|(?:require|import)\(\s*['"])(?:ag-grid-enterprise|ag-charts-enterprise)(?:['"/])/;
const UI_STANDARDS_DOC = 'docs/ui-standards.md';
const UI_STANDARDS_REQUIRED_TERMS = ['TanStack Table', 'AG Grid', 'shadcn', 'AG Charts'];

export const csTokenBaseline = JSON.parse(
  readFileSync(fileURLToPath(new URL('./cs-token-baseline.json', import.meta.url)), 'utf8'),
);

export function checkUiStandardsDoc(repoRoot = root) {
  const problems = [];
  for (const file of Object.keys(csTokenBaseline)) {
    if (CS_ZERO_TOLERANCE.test(file)) {
      problems.push('scripts/cs-token-baseline.json: zero-tolerance path must not be baselined (' + file + ')');
    }
  }
  const docPath = resolve(repoRoot, UI_STANDARDS_DOC);
  if (!existsSync(docPath)) {
    problems.push(UI_STANDARDS_DOC + ': missing UI standards policy document');
    return problems;
  }
  const docText = readFileSync(docPath, 'utf8');
  for (const term of UI_STANDARDS_REQUIRED_TERMS) {
    if (!docText.includes(term)) {
      problems.push(UI_STANDARDS_DOC + ': missing table/chart selection redline term (' + term + ')');
    }
  }
  return problems;
}

export function checkSource(file, text, baseline = csTokenBaseline) {
  if (scratch.test(file)) return [];
  const hits = new Set(inspect(text).map(rule => 'privacy/' + rule));
  if (!/^(?:plugins|packages)\/[^/]+\/src\/.*\.(?:[cm]?[jt]sx?|css|scss|less)$/.test(file) ||
      /(?:\/__tests__\/|\.(?:test|spec)\.)/.test(file)) return [...hits];
  const csMatches = text.match(CS_TOKEN_RE)?.length ?? 0;
  if (csMatches > 0) {
    if (CS_ZERO_TOLERANCE.test(file)) {
      hits.add('legacy-cs-token');
    } else {
      const limit = Object.prototype.hasOwnProperty.call(baseline, file) ? baseline[file] : 0;
      if (csMatches > limit) hits.add('legacy-cs-token');
    }
  }
  if (ENTERPRISE_GRID_CHART_RE.test(text)) hits.add('ui-standards/enterprise-grid-chart');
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

export function checkBuiltClient(plugin, slug) {
  const manifest = JSON.parse(readFileSync(resolve(plugin, 'package.json'), 'utf8'));
  const { entries, extra, isShell } = declaredArchive(manifest);
  const problems = [];
  const meta = resolve(plugin, '.client-meta.json');
  const main = 'dist/client/index.js';
  const chunks = resolve(plugin, chunkDir);
  const present = file => !!lstatSync(file, { throwIfNoEntry: false });
  const actual = present(chunks) ? (lstatSync(chunks).isDirectory() ? readdirSync(chunks).sort() : ['<invalid-directory>']) : [];
  const expected = entries.map(([id]) => id + '.js');
  const dist = resolve(plugin, 'dist');
  const assets = resolve(dist, 'client/assets');
  const serverData = resolve(dist, 'server/data');
  const expectedData = extra.filter(file => file.startsWith('dist/server/data/')).sort();
  const distStat = lstatSync(dist, { throwIfNoEntry: false });
  if (distStat && !distStat.isDirectory()) problems.push('invalid distribution directory');
  if (distStat?.isDirectory()) {
    const actualData = [];
    for (const entry of readdirSync(dist, { withFileTypes: true, recursive: true })) {
      if (/\.(?:html|webp|wasm)$/i.test(entry.name) ||
          entry.parentPath === assets || entry.parentPath.startsWith(assets + sep)) {
        problems.push('native client assets are forbidden in public plugins');
      }
      if (entry.isFile() && (entry.parentPath === serverData || entry.parentPath.startsWith(serverData + sep))) {
        actualData.push(relative(plugin, resolve(entry.parentPath, entry.name)).split(sep).join('/'));
      }
    }
    if (JSON.stringify(actualData.sort()) !== JSON.stringify(expectedData)) {
      problems.push('unexpected or missing server data files');
    }
    if (lstatSync(assets, { throwIfNoEntry: false })?.isSymbolicLink()) {
      problems.push('native client assets directory must not be a symlink');
    }
  }
  if (!distStat && !present(meta) && !present(resolve(plugin, main)) && !actual.length) return problems;
  if (!present(meta) || !present(resolve(plugin, main))) {
    return [...problems, 'incomplete build or unexpected client chunks'];
  }
  if (JSON.stringify(actual) !== JSON.stringify(expected)) problems.push('unexpected or missing client chunks');
  const data = JSON.parse(readFileSync(meta, 'utf8'));
  if (JSON.stringify(Object.keys(data.chunks ?? {}).sort()) !== JSON.stringify(entries.map(([id]) => id))) {
    problems.push('unexpected or missing client metadata');
  }
  function check(file, metadata, limit, provider = '') {
    try {
      const bytes = localMember(plugin, file, limit);
      if (!metadata || metadata.bytes !== bytes.length ||
          ((entries.length || metadata.sha256 !== undefined) && metadata.sha256 !== sha256(bytes))) {
        problems.push(file + ': stale build metadata');
      }
      if (metadata?.inputs) {
        for (const issue of auditBundle(provider ? slug : 'chunk', metadata, bytes.length, provider)) {
          problems.push(file + ': ' + issue);
        }
      } else problems.push(file + ': missing build inputs');
      const text = memberText(file, bytes);
      for (const issue of inspect(text, { neutral: true })) problems.push(file + ': privacy/' + issue);
      return bytes.length;
    } catch (error) {
      problems.push(file + ': ' + error.message);
      return 0;
    }
  }
  check(main, data, isShell ? limits.legacyShell : limits.client, isShell ? 'shell' : '');
  let total = 0;
  for (const [id] of entries) total += check(chunkDir + id + '.js', data.chunks?.[id], limits.chunk);
  if (total > limits.chunkBytes) problems.push('client chunk total budget exceeded');
  for (const file of extra) {
    try {
      const bytes = localMember(plugin, file, file === notice ? limits.notice : limits.data);
      for (const rule of inspect(memberText(file, bytes), { neutral: true })) problems.push(file + ': privacy/' + rule);
    } catch (error) {
      problems.push(file + ': invalid archive asset (' + (error.code ?? error.name) + ')');
    }
  }
  return problems;
}

export function guard() {
  const start = performance.now();
  const errors = [];
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  for (const file of files) {
    if (scratch.test(file) || file.endsWith('.tgz') || SNAPSHOT_PNG_PATH.test(file) || !existsSync(resolve(root, file))) continue;
    for (const rule of checkSource(file, readFileSync(resolve(root, file), 'utf8'))) errors.push(file + ': ' + rule);
  }
  for (const dir of allPlugins) {
    const slug = dir.split('/')[1];
    for (const rule of checkBuiltClient(resolve(root, dir), slug)) errors.push(dir + ': ' + rule);
  }
  for (const rule of checkUiStandardsDoc(root)) errors.push(rule);
  console.log('Guard: ' + files.length + ' paths in ' + Math.round(performance.now() - start) + ' ms');
  if (errors.length) throw new Error(errors.join('\n'));
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) guard();
