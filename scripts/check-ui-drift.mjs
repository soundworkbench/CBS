import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);

const CLIENT_FILE_RE = /^plugins\/[^/]+\/src\/client\/.*\.(?:tsx?|css)$/;
const IGNORED_TEST_RE = /(?:\/__tests__\/|\.(?:test|spec)\.)/;
const ROUTE_VIEW_RE = /^plugins\/(?!workbench-shell\/)[^/]+\/src\/client\/.*(?:Page|View)\.tsx$/;
const NON_ROUTE_HELPER_RE = /(?:\/WorkbenchPage\.tsx$|\/use[A-Z][^/]*Page\.tsx$)/;

const DASHED_BORDER_RE =
  /(?:border(?:-(?:top|right|bottom|left|inline|block|style))?\s*:\s*[^;},\n]*\bdashed\b|border(?:Top|Right|Bottom|Left|Style)?\s*:\s*['"`][^'"`]*\bdashed\b[^'"`]*['"`]|\bborder-dashed\b)/gi;

const CARD_LEFT_ACCENT_RE =
  /(?:border-left\s*:\s*(?:[3-9]|\d{2,})px\s+solid|borderLeft\s*:\s*['"`](?:[3-9]|\d{2,})px\s+solid|\bborder-l-(?:4|8|\[(?:[3-9]|\d{2,})px\])\b)/gi;

const STATUS_PILL_DOT_RE =
  /(?:\b(?:sw-status-dot|status-pill-dot|pill-dot|badge-dot)\b|data-status-dot\s*=\s*["']true["']|<StatusPill\b[^>]*\bdot(?:\s*=\s*\{?\s*true\s*\}?|(?=\s|\/|>)))/g;

const WORKBENCH_PAGE_WRAPPER_RE =
  /(?:<\s*(?:WorkbenchPage|WorkbenchPageShell)\b|className\s*=\s*["'][^"']*\bsw-page(?:-shell)?\b)/;

export const uiDriftBaseline = JSON.parse(
  readFileSync(fileURLToPath(new URL('./ui-drift-baseline.json', import.meta.url)), 'utf8'),
);

function ratchetLimit(map, file) {
  return map && Object.prototype.hasOwnProperty.call(map, file) ? map[file] : 0;
}

function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

const DIALOG_NAME_RE = /^(?:confirm|alert|prompt)$/;
const DIALOG_CALL_RE = /\b(?:confirm|prompt|alert)\b\s*(?:['"`]\s*\]|\)|\?\.|\(|\/)/;
const HTTP_JARGON_RE = /\b(?:HTTP\s*[45]\d\d|[45]\d\d\s+(?:Bad Request|Unauthorized|Forbidden|Not Found|Method Not Allowed|Request Timeout|Conflict|Too Many Requests|Internal Server Error|Bad Gateway|Service Unavailable|Gateway Timeout))\b/gi;
const WIDE_CANDIDATE_RE = /(?:(?<![\w-])(?:min-?)?width['"]?\s*:\s*['"`(\s]*(?:\d(?:_?\d){3}|\/)|\bw-\[\d{4})/i;
const DRAWER_TAG_RE = /<\s*(?:[\w$]+\.)*DetailDrawer\b/g;
const WIDE_CSS_RE = /(?:^|[;{}])\s*(?:min-)?width\s*:\s*\d{4,}(?:\.\d+)?px\b/gi;
const WIDE_CLASS_RE = /(?<![\w-])(?:min-)?w-\[\d{4,}(?:\.\d+)?px\]/g;
const ANTD_MODULE_RE = /^(?:antd(?:\/|$)|@ant-design\/)/;
const EMOJI_RE = /\p{Extended_Pictographic}/gu;

function importsAntd(ts, node) {
  let specifier;
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) specifier = node.moduleSpecifier;
  else if (ts.isExternalModuleReference(node)) specifier = node.expression;
  else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
    (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) specifier = node.arguments[0];
  return specifier && ts.isStringLiteralLike(specifier) && ANTD_MODULE_RE.test(specifier.text);
}

function tabBudgetExcess(ts, node, opening, tag) {
  const labels = [];
  if (tag === 'PageTabs' || tag === 'WorkbenchPageTabs') {
    const items = opening.attributes.properties.find(p => p.name?.text === 'items')?.initializer;
    if (!items || !ts.isJsxExpression(items) || !items.expression) return 0;
    const array = ts.skipOuterExpressions(items.expression);
    if (!ts.isArrayLiteralExpression(array)) return 0;
    for (const element of array.elements) {
      if (ts.isSpreadElement(element) || ts.isOmittedExpression(element)) continue;
      const item = ts.skipOuterExpressions(element);
      const label = ts.isObjectLiteralExpression(item)
        ? item.properties.find(p => ts.isPropertyAssignment(p) && p.name.text === 'label')?.initializer
        : item;
      labels.push(label && ts.isStringLiteralLike(label) ? label.text : '');
    }
  } else if (tag === 'TabsList' && ts.isJsxElement(node)) {
    for (const child of node.children) {
      const trigger = ts.isJsxElement(child) ? child.openingElement : child;
      if (!(ts.isJsxOpeningElement(trigger) || ts.isJsxSelfClosingElement(trigger)) ||
        trigger.tagName.getText().split('.').at(-1) !== 'TabsTrigger') continue;
      labels.push((child.children ?? []).map(part => {
        if (ts.isJsxText(part)) return part.text;
        if (ts.isJsxExpression(part) && part.expression && ts.isStringLiteralLike(part.expression)) {
          return part.expression.text;
        }
        return '';
      }).join(''));
    }
  }
  return Math.max(0, labels.length - 4) + labels.filter(label => (label.match(/\p{Script=Han}/gu)?.length ?? 0) > 5).length;
}

function countWideStyles(text) {
  // Match declarations, excluding query conditions such as @media (min-width: ...).
  const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
  return (css.match(WIDE_CSS_RE)?.length ?? 0) + (css.match(WIDE_CLASS_RE)?.length ?? 0);
}

function localBindings(ts, tree) {
  // Resolve local callbacks and imports named "confirm" without loading dependencies or DOM globals.
  const options = { noLib: true, noResolve: true, types: [] };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = name => name === tree.fileName ? tree : undefined;
  return ts.createProgram([tree.fileName], options, host).getTypeChecker();
}

function countClientPatterns(file, text) {
  const counts = { bareSelect: 0, browserDialog: 0, rawHttpJargon: 0, fixedWideLayout: 0, nestedDrawer: 0,
    noAntdImport: 0, noEmoji: 0, pageTabsBudget: 0 };
  const business = !file.startsWith('plugins/workbench-shell/') && !/\/tests?\//.test(file);
  if (file.endsWith('.css')) {
    counts.fixedWideLayout = countWideStyles(text);
    if (business) {
      const css = text.replace(/\/\*[\s\S]*?\*\//g, '');
      counts.noEmoji = css.match(EMOJI_RE)?.length ?? 0;
      counts.noAntdImport = css.match(/@import\s*(?:url\(\s*)?['"]?(?:antd(?:\/|['")])|@ant-design\/)/gi)?.length ?? 0;
    }
    return counts;
  }
  // Share a single syntax tree, and avoid parsing files without candidate tokens.
  const newCandidate = business && /antd|@ant-design\/|PageTabs\b|TabsList\b|\p{Extended_Pictographic}/u.test(text);
  if (!newCandidate && !/<\s*select(?:\s|>|\/)/.test(text) && !DIALOG_CALL_RE.test(text)
    && !text.match(HTTP_JARGON_RE) && !WIDE_CANDIDATE_RE.test(text.replace(/\/\*[\s\S]*?\*\//g, ''))
    && (text.match(DRAWER_TAG_RE)?.length ?? 0) < 2) return counts;

  const ts = require('typescript');
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  let checker;
  function isBrowserDialog(callee) {
    const target = ts.skipParentheses(callee);
    if (ts.isIdentifier(target) && DIALOG_NAME_RE.test(target.text)) {
      checker ??= localBindings(ts, tree);
      return !checker.getSymbolAtLocation(target);
    }
    if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
      if (target.expression.getText(tree) !== 'window') return false;
      if (ts.isPropertyAccessExpression(target)) return DIALOG_NAME_RE.test(target.name.text);
      return ts.isStringLiteralLike(target.argumentExpression) && DIALOG_NAME_RE.test(target.argumentExpression.text);
    }
    return false;
  }

  function visit(node, drawerDepth) {
    if (business && importsAntd(ts, node)) counts.noAntdImport++;
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (node.tagName.getText(tree) === 'select') counts.bareSelect++;
    }
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = ts.isJsxElement(node) ? node.openingElement : node;
      const tag = opening.tagName.getText(tree).split('.').at(-1);
      if (business && (tag.endsWith('PageTabs') || tag === 'TabsList')) {
        counts.pageTabsBudget += tabBudgetExcess(ts, node, opening, tag);
      }
      if (tag === 'DetailDrawer') {
        if (drawerDepth > 0) counts.nestedDrawer++;
        drawerDepth++;
      }
    }
    if (ts.isCallExpression(node) && isBrowserDialog(node.expression)) counts.browserDialog++;
    if (ts.isPropertyAssignment(node) && /^(?:width|minWidth|min-width)$/.test(node.name.text)) {
      const value = ts.skipParentheses(node.initializer);
      if ((ts.isNumericLiteral(value) && Number(value.text) >= 1000)
        || (ts.isStringLiteralLike(value) && /^\s*\d{4,}(?:\.\d+)?px\s*$/i.test(value.text))) {
        counts.fixedWideLayout++;
      }
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) {
      if (business) counts.noEmoji += node.text.match(EMOJI_RE)?.length ?? 0;
      counts.fixedWideLayout += countWideStyles(node.text);
      const parent = node.parent;
      if (!(ts.isCallExpression(parent) && parent.expression.getText(tree).startsWith('console.'))) {
        counts.rawHttpJargon += node.text.match(HTTP_JARGON_RE)?.length ?? 0;
      }
    }
    ts.forEachChild(node, child => visit(child, drawerDepth));
  }
  visit(tree, 0);
  return counts;
}

export function isUiDriftFile(file) {
  return CLIENT_FILE_RE.test(file) && !IGNORED_TEST_RE.test(file);
}

/**
 * Inspects a single client source file for UI drift anti-patterns.
 * Returns an array of structured violation objects: { rule, file, message }.
 */
export function checkUiDriftFile(file, text, baseline = uiDriftBaseline) {
  if (!isUiDriftFile(file)) return [];
  const violations = [];
  const cleaned = stripComments(text);

  // 1. Bare <select> elements in client views
  const counts = countClientPatterns(file, text);
  const bareSelectCount = counts.bareSelect;
  if (bareSelectCount > ratchetLimit(baseline?.bareSelect, file)) {
    violations.push({
      rule: 'ui-drift/bare-select',
      file,
      message: `${file}: ui-drift/bare-select — found ${bareSelectCount} bare <select> element(s); use WorkbenchFacetFilterBar / WorkbenchFacetedFilter or RdSelect / Select instead`,
    });
  }

  // 2. Dashed borders in client UI styles/JSX
  const dashedCount = cleaned.match(DASHED_BORDER_RE)?.length ?? 0;
  if (dashedCount > ratchetLimit(baseline?.dashedBorder, file)) {
    violations.push({
      rule: 'ui-drift/dashed-border',
      file,
      message: `${file}: ui-drift/dashed-border — found ${dashedCount} dashed border declaration(s); use 1px solid var(--border) instead`,
    });
  }

  // 3. Thick left-border card accent bars (3px / 4px+ solid)
  const leftAccentCount = cleaned.match(CARD_LEFT_ACCENT_RE)?.length ?? 0;
  if (leftAccentCount > ratchetLimit(baseline?.cardLeftAccent, file)) {
    violations.push({
      rule: 'ui-drift/card-left-accent',
      file,
      message: `${file}: ui-drift/card-left-accent — found ${leftAccentCount} thick left-border card accent bar(s); use clean 1px solid WorkbenchDataCard instead`,
    });
  }

  // 4. Status-pill leading dots
  const statusDotCount = cleaned.match(STATUS_PILL_DOT_RE)?.length ?? 0;
  if (statusDotCount > ratchetLimit(baseline?.statusPillDot, file)) {
    violations.push({
      rule: 'ui-drift/status-pill-dot',
      file,
      message: `${file}: ui-drift/status-pill-dot — found ${statusDotCount} status-pill dot(s); use pure-text semantic StatusPill instead`,
    });
  }

  // 5. Route page views missing <WorkbenchPage> / standard outer page wrapper
  if (ROUTE_VIEW_RE.test(file) && !NON_ROUTE_HELPER_RE.test(file)) {
    const allowedLegacy = new Set(baseline?.missingWorkbenchPage ?? []);
    if (!allowedLegacy.has(file) && !WORKBENCH_PAGE_WRAPPER_RE.test(cleaned)) {
      violations.push({
        rule: 'ui-drift/missing-workbench-page',
        file,
        message: `${file}: ui-drift/missing-workbench-page — route view must wrap its top-level content in <WorkbenchPage> from @soundworkbench/workbench-kit`,
      });
    }
  }

  for (const [key, name, advice] of [
    ['browserDialog', 'browser-dialog', 'use ConfirmDangerDialog from @soundworkbench/workbench-kit or inline feedback'],
    ['rawHttpJargon', 'raw-http-jargon', 'explain the problem and next step in plain language'],
    ['fixedWideLayout', 'fixed-wide-layout', 'use responsive sizing instead of a fixed width of 1000px or more'],
    ['nestedDrawer', 'nested-drawer', 'show a single DetailDrawer at a time'],
    ['noAntdImport', 'no-antd-import', 'use components from @soundworkbench/workbench-kit'],
    ['noEmoji', 'no-emoji', 'use plain text or a kit icon'],
    ['pageTabsBudget', 'page-tabs-budget', 'use at most 4 top-level tabs and 5 Chinese characters per label'],
  ]) {
    if (counts[key] <= ratchetLimit(baseline?.[key], file)) continue;
    const rule = 'ui-drift/' + name;
    violations.push({ rule, file, message: `${file}: ${rule} — found ${counts[key]} occurrence(s); ${advice}` });
  }
  return violations;
}

export function checkUiDriftRepo(repoRoot = root, baseline = uiDriftBaseline) {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
    .split('\0')
    .filter(Boolean);

  const violations = [];
  for (const file of files) {
    if (!isUiDriftFile(file)) continue;
    const abs = resolve(repoRoot, file);
    if (!existsSync(abs)) continue;
    const text = readFileSync(abs, 'utf8');
    violations.push(...checkUiDriftFile(file, text, baseline));
  }
  return violations;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const start = performance.now();
  const violations = checkUiDriftRepo(root);
  const elapsed = Math.round(performance.now() - start);
  if (violations.length) {
    console.error(`UI Drift Gate failed with ${violations.length} violation(s) (${elapsed} ms):`);
    for (const v of violations) console.error('  - ' + v.message);
    process.exit(1);
  }
  console.log(`UI Drift Gate passed (0 violations in ${elapsed} ms)`);
}
