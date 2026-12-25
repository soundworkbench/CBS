import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditBundle } from '../packages/workbench-kit/runtime.mjs';
import { allPlugins } from './plugin-scope.mjs';
import { inspect, SNAPSHOT_PNG_PATH } from './scan-hygiene.mjs';
import { checkUiDriftFile, isUiDriftFile } from './check-ui-drift.mjs';
import { checkMcpCoverage } from './check-mcp-coverage.mjs';
import { checkShellBoundaries } from './check-shell-boundaries.mjs';
import { checkCbsGovernance, KIT_IMPORT } from './cbs-governance.mjs';
import { chunkDir, declaredArchive, limits, localMember, memberText, notice, sha256 } from './plugin-archive.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const scratch = /(^|\/)(?:\.autoloop-[^/]*|\.npm-cache|node_modules|dist)(\/|$)/;
const CS_ZERO_TOLERANCE = /^(?:packages\/workbench-kit|plugins\/workbench-shell|plugins\/hub|plugins\/insights|plugins\/planning)\//;
const CS_TOKEN_RE = /--cs-[a-zA-Z0-9_-]*/g;
const SW_CHART_TOKEN_RE = /--sw-chart-[a-zA-Z0-9_-]*/g;
const ATTACH_SHADOW_RE = /\battachShadow\s*\(/g;
const RAW_TABLE_RE = /<table(?:\s|>|\/)/g;
const FAKE_SW_DATA_TABLE_RE = /className\s*=\s*(?:["'][^"']*\bsw-data-table\b[^"']*["']|\{[^}]*\bsw-data-table\b[^}]*\})/g;
const TAILWIND_HEX_COLOR_RE = /(?:bg|text|border|ring)-\[#/gi;
const TAILWIND_MICRO_FONT_RE = /text-\[(?:9|10|10\.5|11|11\.5)px\]/g;
const ENTERPRISE_GRID_CHART_RE = /(?:(?:import|from)\s+['"]|(?:require|import)\(\s*['"])(?:ag-grid-enterprise|ag-charts-enterprise)(?:['"/])/;
const UI_STANDARDS_DOC = 'docs/ui-standards.md';
const THEME_CSS_PATH = 'packages/workbench-kit/src/theme.css';
const UI_STANDARDS_REQUIRED_TERMS = ['TanStack Table', 'AG Grid', 'shadcn', 'AG Charts', 'CellCode', 'CellEmpty', 'StatusPill'];

export const csTokenBaseline = JSON.parse(
  readFileSync(fileURLToPath(new URL('./cs-token-baseline.json', import.meta.url)), 'utf8'),
);

export const uiGuardBaseline = JSON.parse(
  readFileSync(fileURLToPath(new URL('./ui-guard-baseline.json', import.meta.url)), 'utf8'),
);

export const wheelBaseline = JSON.parse(
  readFileSync(new URL('./wheel-reinvention-baseline.json', import.meta.url), 'utf8'),
);

const PRIVATE_TABLE = /_(?:audit_logs|allowlist|mcp_api_keys|(?<config>admin_configs|admin_config_snapshots|platform_configs|config_store))$/i;
const TABLE_CANDIDATE = new RegExp(PRIVATE_TABLE.source.replace(/\$$/, '\\b'), 'i');
const CREATE_TABLE = /\bCREATE\s+(?:(?:TEMP(?:ORARY)?|UNLOGGED)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:["`\[]?[\w$]+["`\]]?\s*\.\s*)*["'`\[]?([\w$]+)/gi;

function checkWheelReinvention(file, text, hits) {
  if (!/^plugins\/[^/]+\/src\//.test(file) || /\/(?:__tests__|tests?)\/|\.(?:test|spec)\./.test(file)) return;
  if (/\/[^/]*select[^/]*\.css$/i.test(file) && !wheelBaseline.selectCss.includes(file)) {
    hits.add('wheel-reinvention/select.css: use the shared @soundworkbench/workbench-kit Select component');
  }
  if (/^plugins\/(?:workbench-shell|ontology-core)\//.test(file) ||
      !/\.(?:[cm]?[jt]sx?|json|sql)$/i.test(file) || !TABLE_CANDIDATE.test(text)) return;

  // Count both collection properties and DDL. A legacy file can declare the same table several times.
  const counts = new Map();
  function record(name) {
    const match = PRIVATE_TABLE.exec(name);
    if (!match) return;
    const count = (counts.get(name) ?? 0) + 1;
    counts.set(name, count);
    const config = match.groups.config;
    const limits = config ? wheelBaseline.configTables : wheelBaseline.tables;
    if (count > ratchetLimit(limits[file], name)) {
      hits.add('wheel-reinvention/table: ' + name + ' — use workbench-shell shared services ' +
        (config ? '(wb_platform_configs / workbench-shell 配置引擎)' :
          '(sw_governance_audit_logs / sw_mcp_api_keys / NocoBase 原生角色权限)'));
    }
  }
  function scanSql(sql) {
    const statements = sql.replace(/\/\*[\s\S]*?\*\/|--[^\n\r]*/g, ' ');
    for (const match of statements.matchAll(CREATE_TABLE)) record(match[1]);
  }
  if (/\.sql$/i.test(file) || /^\s*CREATE\s+TABLE\b/i.test(text)) return scanSql(text);

  // Ignore comments, type annotations and ordinary references to a collection.
  const ts = require('typescript');
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  // The config collections use module constants for their names. References alone are not declarations.
  const constants = new Map();
  for (const statement of tree.statements) {
    if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (!initializer || !ts.isIdentifier(name)) continue;
      const value = ts.skipOuterExpressions(initializer);
      if (ts.isStringLiteralLike(value)) constants.set(name.text, value.text);
    }
  }
  function visit(node) {
    if (ts.isPropertyAssignment(node) && ['name', 'tableName'].includes(node.name.text)) {
      const value = ts.skipOuterExpressions(node.initializer);
      if (ts.isStringLiteralLike(value)) record(value.text);
      else if (ts.isIdentifier(value) && constants.has(value.text)) record(constants.get(value.text));
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) scanSql(node.text);
    ts.forEachChild(node, visit);
  }
  visit(tree);
}

const PILL_TAG = /^(?:span|div|p|em|strong|small|b|i|code)$/;
const CELL_WRAPPER_TAG = /^(?:span|div|p|em|strong|small|b|i|code|button|a)$/;
const TABLE_PILL_ADVICE = 'use StatusPill for a status, CellCode or CellText for anything else';

/**
 * Hand-written 11px pills in table cells: a text tag whose own style sets the size, padding, radius and
 * background. Styles are read from the attribute or a constant of the same file. Classes, imported styles
 * and custom components are not resolved, so that every hit is certain.
 */
export function tableMicroPills(file, text) {
  if (!/\.[jt]sx$/.test(file) || !/fontSize['"]?\s*:\s*['"]?11(?:px)?\b(?!\.)/.test(text)) return [];
  const ts = require('typescript');
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const cells = new Set(['td', 'TableCell']);
  const constants = new Map();
  const nameOf = node => node.name && (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) ? node.name.text : '';
  function objectOf(node) {
    while (node && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node))) node = node.expression;
    if (node && ts.isIdentifier(node)) return constants.get(node.text);
    return node && ts.isObjectLiteralExpression(node) ? node : undefined;
  }
  function collect(node) {
    if (ts.isImportDeclaration(node) && KIT_IMPORT.test(node.moduleSpecifier.text)) {
      const bindings = node.importClause?.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const { name, propertyName } of bindings.elements) if (propertyName?.text === 'TableCell') cells.add(name.text);
      }
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const object = objectOf(node.initializer);
      if (object) constants.set(node.name.text, object);
    }
    ts.forEachChild(node, collect);
  }
  collect(tree);

  /** `cell` or `render` of a definition inside something called columns. Tabs and property lists have a `render` too. */
  function rendersColumn(node) {
    return (ts.isPropertyAssignment(node) || ts.isMethodDeclaration(node)) && /^(?:cell|render)$/.test(nameOf(node)) &&
      !!ts.findAncestor(node.parent, parent => (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) ||
        ts.isJsxAttribute(parent)) && /columns?$/i.test(nameOf(parent)));
  }
  function pillStyle(node) {
    const style = node.openingElement.attributes.properties.find(attribute => attribute.name?.getText(tree) === 'style');
    const object = objectOf(style?.initializer?.expression);
    if (!object) return;
    const values = new Map(object.properties.map(property => [nameOf(property), property.initializer]));
    const size = values.get('fontSize');
    const names = [...values.keys()];
    if (!size || !(ts.isNumericLiteral(size) || ts.isStringLiteralLike(size)) || !/^11(?:px)?$/.test(size.text) ||
        !names.some(name => name.startsWith('padding')) || !values.has('borderRadius') ||
        !(values.has('background') || values.has('backgroundColor') || object.properties.some(ts.isSpreadAssignment))) return;
    return object;
  }
  const hits = [];
  function visit(node, cell) {
    if (rendersColumn(node)) cell = true;
    if (ts.isJsxElement(node)) {
      const tag = node.openingElement.tagName.getText(tree);
      if (cells.has(tag)) cell = true;
      else if (!CELL_WRAPPER_TAG.test(tag)) cell = false;
      const style = cell && PILL_TAG.test(tag) &&
        node.children.some(child => ts.isJsxText(child) ? child.text.trim() : !ts.isJsxExpression(child) || child.expression) && pillStyle(node);
      if (style) hits.push({
        line: tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1,
        // Layout of the source does not matter, any change of the style does.
        style: style.properties.map(property => property.getText(tree).replace(/\s+/g, ' ')).join('; '),
      });
    }
    ts.forEachChild(node, child => visit(child, cell));
  }
  visit(tree, false);
  return hits;
}

/** Entries higher than the actual count. Until they are lowered, the same style could come back unnoticed. */
export function staleTableMicroPills(read, baseline = uiGuardBaseline.tableMicroPill ?? {}) {
  return Object.entries(baseline).flatMap(([file, allowed]) => {
    const current = tableMicroPills(file, read(file) ?? '');
    return Object.entries(allowed).flatMap(([style, limit]) => {
      const count = current.filter(pill => pill.style === style).length;
      return count < limit ? ['scripts/ui-guard-baseline.json: lower tableMicroPill for ' + file + ' to ' + count + ' (' + style + ')'] : [];
    });
  });
}

/**
 * Stale entries only warn, since a plugin cleanup may not be allowed to touch the baseline.
 * STRICT_GUARD_BASELINE=1 turns them into errors for whoever maintains it.
 */
export function staleBaselineErrors(stale, strict = process.env.STRICT_GUARD_BASELINE === '1', warn = console.warn) {
  if (strict) return stale;
  for (const entry of stale) warn('Notice: ' + entry);
  return [];
}

const declaredSwChartTokens = new Set(
  existsSync(resolve(root, THEME_CSS_PATH))
    ? (readFileSync(resolve(root, THEME_CSS_PATH), 'utf8').match(SW_CHART_TOKEN_RE) ?? [])
    : [],
);

function ratchetLimit(map, file) {
  return map && Object.prototype.hasOwnProperty.call(map, file) ? map[file] : 0;
}

export function legacyJsxTableCount(file, text) {
  if (!/\.[jt]sx$/.test(file) || !/\b(?:Table|WorkbenchDataTable)\b/.test(text)) return 0;
  const ts = require('typescript');
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  const tags = new Set(['Table', 'WorkbenchDataTable']);
  for (const statement of tree.statements) {
    if (!ts.isImportDeclaration(statement) || !KIT_IMPORT.test(statement.moduleSpecifier.text)) continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const { name, propertyName } of bindings.elements) {
        if (tags.has(propertyName?.text)) tags.add(name.text);
      }
    }
  }
  let count = 0;
  function visit(node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName;
      if (tags.has(ts.isPropertyAccessExpression(tag) ? tag.name.text : tag.text)) count++;
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return count;
}

// Count list keys on the renderer object, never inside another mode's implementation.
export function listRendererLines(file, text) {
  if (!/\.[cm]?[jt]sx?$/.test(file) || !/\brenderers\b/.test(text)) return [];
  const ts = require('typescript');
  // Parse JSX with the TSX grammar so type arguments and assertions cannot hide a prop.
  const kind = /\.[cm]?[jt]sx$/.test(file) ? ts.ScriptKind.TSX : undefined;
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const found = new Set();
  function nameOf(node) {
    if (ts.isElementAccessExpression(node) || ts.isComputedPropertyName(node)) {
      const key = ts.skipOuterExpressions(node.argumentExpression ?? node.expression);
      return ts.isStringLiteralLike(key) ? key.text : undefined;
    }
    if (ts.isPropertyAccessExpression(node)) return node.name.text;
    return node.text;
  }
  function inspectValue(value, seen = new Set()) {
    if (!value) return;
    const node = ts.skipOuterExpressions(value);
    if (seen.has(node)) return;
    seen.add(node);
    if (ts.isObjectLiteralExpression(node)) {
      for (const prop of node.properties) {
        if (ts.isSpreadAssignment(prop)) inspectValue(prop.expression, seen);
        else if (nameOf(prop.name) === 'list') found.add(prop);
      }
    } else if (ts.isConditionalExpression(node)) {
      inspectValue(node.whenTrue, seen);
      inspectValue(node.whenFalse, seen);
    } else if (ts.isBinaryExpression(node) && ['&&', '||', '??'].includes(node.operatorToken.getText(tree))) {
      inspectValue(node.left, seen);
      inspectValue(node.right, seen);
    } else if (ts.isIdentifier(node)) {
      // Follow local aliases in the nearest enclosing block, including forward declarations.
      for (let scope = node.parent; scope; scope = scope.parent) {
        if (!ts.isBlock(scope) && !ts.isSourceFile(scope)) continue;
        for (const statement of scope.statements) {
          if (!ts.isVariableStatement(statement)) continue;
          const match = statement.declarationList.declarations.find(d => d.name.text === node.text);
          if (match) return inspectValue(match.initializer, seen);
        }
      }
    }
  }
  function visit(node) {
    if (ts.isJsxAttribute(node) && node.name.text === 'renderers') {
      inspectValue(node.initializer?.expression);
    } else if ((ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)) && nameOf(node.name) === 'renderers') {
      inspectValue(node.initializer);
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        nameOf(node.left) === 'renderers') {
      inspectValue(node.right);
    } else if ((ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) &&
        nameOf(node) === 'list' && nameOf(ts.skipOuterExpressions(node.expression)) === 'renderers') {
      // The kit itself reads renderers?.list to select the built-in table engine.
      if (!node.questionDotToken || file !== 'packages/workbench-kit/src/collection-view.tsx') found.add(node);
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return [...found].map(node => tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1);
}

export function staleUiCounts(read, baseline = uiGuardBaseline) {
  const stale = [];
  for (const [rule, measure] of [
    ['legacyJsxTable', legacyJsxTableCount],
    ['collectionViewListRenderer', (file, text) => listRendererLines(file, text).length],
  ]) {
    for (const [file, limit] of Object.entries(baseline[rule] ?? {})) {
      const count = measure(file, read(file) ?? '');
      if (count < limit) stale.push('scripts/ui-guard-baseline.json: lower ' + rule + ' for ' + file + ' to ' + count);
    }
  }
  return stale;
}

export function checkUiStandardsDoc(repoRoot = root) {
  const problems = [];
  for (const file of Object.keys(csTokenBaseline)) {
    if (CS_ZERO_TOLERANCE.test(file)) {
      problems.push('scripts/cs-token-baseline.json: zero-tolerance path must not be baselined (' + file + ')');
    }
  }
  for (const zeroKey of ['attachShadow', 'tailwindHexColor', 'tailwindMicroFont', 'swChart', 'rawTable', 'fakeSwDataTable', 'tableMicroPill']) {
    const entries = uiGuardBaseline[zeroKey];
    if (entries && Object.keys(entries).length > 0) {
      problems.push('scripts/ui-guard-baseline.json: zero-tolerance rule must not be baselined (' + zeroKey + ')');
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

export function checkSource(file, text, baseline = csTokenBaseline, uiBaselines = uiGuardBaseline) {
  if (scratch.test(file)) return [];
  const hits = new Set(inspect(text).map(rule => 'privacy/' + rule));
  checkWheelReinvention(file, text, hits);
  for (const issue of checkCbsGovernance(file, text)) hits.add(issue);
  const listLines = listRendererLines(file, text);
  const listLimit = ratchetLimit(uiBaselines?.collectionViewListRenderer, file);
  if (listLines.length > listLimit) {
    hits.add('ui-standards/collection-view-list-renderer: line ' + listLines[listLimit] + ', use CollectionView columns instead of renderers.list');
  }
  if (!/^(?:plugins|packages|apps)\/[^/]+\/src\/.*\.(?:[cm]?[jt]sx?|css|scss|less)$/.test(file) ||
      /(?:\/__tests__\/|\.(?:test|spec)\.)/.test(file)) return [...hits];
  const business = /^plugins\/(?!workbench-shell\/)/.test(file);
  const csMatches = text.match(CS_TOKEN_RE)?.length ?? 0;
  if (csMatches > 0) {
    if (CS_ZERO_TOLERANCE.test(file)) {
      hits.add('legacy-cs-token');
    } else {
      const limit = Object.prototype.hasOwnProperty.call(baseline, file) ? baseline[file] : 0;
      if (csMatches > limit) hits.add('legacy-cs-token');
    }
  }
  // Rule b (zero-tolerance, no ratchet): undeclared --sw-chart-* tokens.
  const swChartMatches = text.match(SW_CHART_TOKEN_RE);
  if (swChartMatches?.some(token => !declaredSwChartTokens.has(token))) {
    hits.add('ui-standards/undeclared-sw-chart-token');
  }
  // Rule a (business plugins, ratcheted for Wave 2 removal): attachShadow breaks theme token inheritance.
  if (business) {
    const shadowCount = text.match(ATTACH_SHADOW_RE)?.length ?? 0;
    if (shadowCount > ratchetLimit(uiBaselines?.attachShadow, file)) {
      hits.add('ui-standards/attach-shadow');
    }
    // Rule c (business plugins, ratcheted for Wave 2 removal): bare <table> and fake sw-data-table wrapper.
    const rawTableCount = text.match(RAW_TABLE_RE)?.length ?? 0;
    if (rawTableCount > ratchetLimit(uiBaselines?.rawTable, file)) {
      hits.add('ui-standards/raw-table');
    }
    if (legacyJsxTableCount(file, text) > ratchetLimit(uiBaselines?.legacyJsxTable, file)) {
      hits.add('ui-standards/legacy-jsx-table');
    }
    const fakeDataTableCount = text.match(FAKE_SW_DATA_TABLE_RE)?.length ?? 0;
    if (fakeDataTableCount > ratchetLimit(uiBaselines?.fakeSwDataTable, file)) {
      hits.add('ui-standards/fake-sw-data-table');
    }
  }
  // Rule d (zero-tolerance locked in repo, ratchet-capable): Tailwind arbitrary hex colors and micro font sizes.
  const twHexCount = text.match(TAILWIND_HEX_COLOR_RE)?.length ?? 0;
  if (twHexCount > ratchetLimit(uiBaselines?.tailwindHexColor, file)) {
    hits.add('ui-standards/tailwind-hex-color');
  }
  const twMicroFontCount = text.match(TAILWIND_MICRO_FONT_RE)?.length ?? 0;
  if (twMicroFontCount > ratchetLimit(uiBaselines?.tailwindMicroFont, file)) {
    hits.add('ui-standards/tailwind-micro-font');
  }
  // Rule e (ratcheted per style, new files and lines start at zero): private 11px pills in table cells.
  const pillCounts = new Map();
  for (const { line, style } of tableMicroPills(file, text)) {
    const count = (pillCounts.get(style) ?? 0) + 1;
    pillCounts.set(style, count);
    if (count > ratchetLimit(uiBaselines?.tableMicroPill?.[file], style)) {
      hits.add('ui-standards/table-micro-pill: line ' + line + ', ' + TABLE_PILL_ADVICE);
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
        const kitPageHeader = tag === 'PageHeader' &&
          /import\s*\{[^}]*\bPageHeader\b[^}]*\}\s*from\s*['"]@soundworkbench\/workbench-kit(?:\/patterns)?['"]/.test(text);
        if (headers.has(scope) || (tag === 'PageHeader' && !kitPageHeader)) hits.add('page-layout');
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

const cacheFile = resolve(tmpdir().startsWith(root) ? tmpdir() : resolve(root, 'node_modules/.cache'),
  'cbs-guard-fast.json');

// The theme declares the chart tokens accepted in every other file.
function ruleHash(repoRoot) {
  const scripts = readdirSync(resolve(repoRoot, 'scripts'))
    .filter(name => !name.startsWith('.') && /(?:\.[cm]?js|-baseline\.json)$/.test(name))
    .sort().map(name => 'scripts/' + name);
  const inputs = [...scripts, 'packages/workbench-kit/runtime.mjs', THEME_CSS_PATH];
  return sha256(JSON.stringify([process.version, require('typescript/package.json').version,
    ...inputs.map(file => {
      const path = resolve(repoRoot, file);
      return [file, existsSync(path) ? sha256(readFileSync(path)) : null];
    }),
  ]));
}

function loadCache(path, version) {
  try {
    const data = JSON.parse(readFileSync(path, 'utf8'));
    if (data?.version === version && data.checksum === sha256(JSON.stringify(data.entries))) return data.entries;
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  return {};
}

function saveCache(path, version, entries) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = path + '.' + randomUUID();
  const checksum = sha256(JSON.stringify(entries));
  writeFileSync(temporary, JSON.stringify({ version, checksum, entries }), { flag: 'wx', mode: 0o600 });
  renameSync(temporary, path);
}

export function scanGuardSources(files, {
  repoRoot = root, path = cacheFile, ci = process.env.CI, args = process.argv.slice(2), read = readFileSync,
} = {}) {
  const enabled = ci !== 'true' && !args.includes('--no-cache');
  const version = enabled && ruleHash(repoRoot);
  const previous = enabled && loadCache(path, version);
  const entries = Object.create(null);
  let hits = 0;
  const errors = [];
  const drift = [];
  for (const tagged of files) {
    // git ls-files -t marks only untracked paths with "? ".
    const file = tagged.slice(2);
    if ((scratch.test(file) && !isUiDriftFile(file)) || file.endsWith('.tgz') || SNAPSHOT_PNG_PATH.test(file)) continue;
    let bytes;
    try {
      bytes = read(resolve(repoRoot, file));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      if (error.code === 'EACCES' && tagged.startsWith('? ') && basename(file).startsWith('.')) continue;
      throw error;
    }
    // Path-specific rules and allowances must not transfer between identical files.
    const digest = enabled && sha256(bytes);
    let result = previous && Object.hasOwn(previous, file) && previous[file];
    if (enabled && result?.digest === digest && Array.isArray(result.rules) && Array.isArray(result.drift)) {
      hits++;
    } else {
      const text = bytes.toString('utf8');
      result = { digest, rules: checkSource(file, text), drift: checkUiDriftFile(file, text).map(v => v.message) };
    }
    if (enabled) entries[file] = result;
    for (const rule of result.rules) errors.push(file + ': ' + rule);
    drift.push(...result.drift);
  }
  if (enabled) saveCache(path, version, entries);
  return { errors, drift, hits };
}

export function guard() {
  const start = performance.now();
  const files = execFileSync('git', ['ls-files', '-t', '-z', '--cached', '--others', '--exclude-standard'],
    { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
  const { errors, drift, hits } = scanGuardSources(files);
  for (const dir of allPlugins) {
    const slug = dir.split('/')[1];
    for (const rule of checkBuiltClient(resolve(root, dir), slug)) errors.push(dir + ': ' + rule);
  }
  for (const rule of checkUiStandardsDoc(root)) errors.push(rule);
  const read = file => existsSync(resolve(root, file)) ? readFileSync(resolve(root, file), 'utf8') : undefined;
  errors.push(...staleBaselineErrors([...staleTableMicroPills(read), ...staleUiCounts(read)]));
  errors.push(...drift);
  errors.push(...checkMcpCoverage(root));
  errors.push(...checkShellBoundaries(root));
  console.log('Guard: ' + files.length + ' paths in ' + Math.round(performance.now() - start) + ' ms, ' + hits + ' cache hits');
  if (errors.length) throw new Error(errors.join('\n'));
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) guard();
