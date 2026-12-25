import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { sha256 } from './plugin-archive.mjs';

const require = createRequire(import.meta.url);
export const cbsBaseline = JSON.parse(readFileSync(new URL('./cbs-governance-baseline.json', import.meta.url), 'utf8'));
export const KIT_IMPORT = /^@soundworkbench\/workbench-kit(?:\/|$)/;

const advice = {
  'hardcoded-role-array': '复用 workbench-shell 角色权限配置',
  'hardcoded-product-lines': '请读取底座 product_lines 字典',
  'bare-14px-body': '正文使用 var(--sw-text-body) 13px，卡片标题使用 var(--sw-text-card-title)',
  'wide-page-padding': '沿用 var(--sw-page-pad-y) var(--sw-page-pad-x)',
  'fixed-short-box': '使用 flex: 1; min-height: 0',
  'shell-token-override': '底座令牌只允许通过 var() 引用',
  'custom-filter-toolbar': '复用 @soundworkbench/workbench-kit 的 CollectionView / FilterBar',
  'custom-fixed-drawer': '复用 @soundworkbench/workbench-kit 的 DetailDrawer / Dialog / ConfirmDangerDialog',
  'custom-indent-tree': '复用 @soundworkbench/workbench-kit 的 HierarchyTreeTable / CategoryTreeSidebar',
};
const roleName = /_ROLES|_ROLE_LIST/;
const lineName = /PRODUCT_LINE|OWNER_LINE/;
const testPath = /\/(?:__tests__|tests?)\/|\.(?:test|spec)\./;
const fingerprint = text => sha256(text.trim().replace(/\s+/g, ' ')).slice(0, 16);

function scanConstants(file, text, report) {
  if (!roleName.test(text) && !lineName.test(text)) return;
  const ts = require('typescript');
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  for (const statement of tree.statements) {
    if (!ts.isVariableStatement(statement) || !(statement.declarationList.flags & ts.NodeFlags.Const)) continue;
    for (const { name, initializer } of statement.declarationList.declarations) {
      if (!initializer || !ts.isIdentifier(name)) continue;
      const rule = roleName.test(name.text) ? 'hardcoded-role-array' :
        lineName.test(name.text) ? 'hardcoded-product-lines' : null;
      if (!rule) continue;
      let array = ts.skipOuterExpressions(initializer);
      if ((ts.isNewExpression(array) && array.expression.getText(tree) === 'Set') ||
          (ts.isCallExpression(array) && array.expression.getText(tree) === 'Object.freeze')) {
        if (!array.arguments?.length) continue;
        array = ts.skipOuterExpressions(array.arguments[0]);
      }
      if (!ts.isArrayLiteralExpression(array)) continue;
      // Count each literal separately so adding a role to an existing array cannot reuse its allowance.
      for (const element of array.elements) {
        const value = ts.skipOuterExpressions(element);
        const literal = ts.isStringLiteralLike(value) || (ts.isObjectLiteralExpression(value) &&
          value.properties.some(p => ts.isPropertyAssignment(p) && ts.isStringLiteralLike(ts.skipOuterExpressions(p.initializer))));
        if (!literal) continue;
        const key = name.text + '/' + fingerprint(value.getText(tree));
        report(rule, key, tree.getLineAndCharacterOfPosition(value.getStart(tree)).line + 1);
      }
    }
  }
}

const shellToken = /^--sw-(?:sidebar-width|detail-rail-(?:left|right)|text-(?:body|base|card-title)|page-pad-[xy])$/;
const tokenWrite = /(?<![\w-])(--sw-[\w-]+)['"`]?\s*\]?\s*:|\bsetProperty\s*\(\s*['"`](--sw-[\w-]+)['"`]\s*,/g;
const bodySize = /(?<![\w-])(?:font-size['"]?\s*:\s*['"`]?14px\b|fontSize['"]?\s*:\s*(?:['"`]14px['"`]|14(?![\w.])))/gi;
const boxHeight = /(?<![\w-])(?:max-height['"]?\s*:\s*['"`]?(\d+(?:\.\d+)?)px\b|maxHeight['"]?\s*:\s*(?:['"`](\d+(?:\.\d+)?)px['"`]|(\d+(?:\.\d+)?)(?![\w.])))/gi;
const pagePadding = /(?<![\w-])padding['"]?\s*:\s*['"`]?24px\b/gi;
const pageSelector = /\.sw-page(?:-shell)?(?![\w-])[^\s>+~]*\s*:?\s*$/;

function selectorBefore(source, offset) {
  const open = source.lastIndexOf('{', offset);
  if (open < 0 || source.lastIndexOf('}', offset) > open) return '';
  const start = Math.max(source.lastIndexOf('}', open), source.lastIndexOf('{', open - 1), source.lastIndexOf(';', open));
  return source.slice(start + 1, open).trim();
}

function scanStyles(file, text, report) {
  if (!/font-?size|max-?height|--sw-|\.sw-page/i.test(text)) return;
  const lines = text.split('\n');
  // Keep offsets intact across multiline comments and embedded CSS in template literals.
  const mask = comment => comment.replace(/[^\n]/g, ' ');
  let source = text.replace(/\/\*[\s\S]*?\*\//g, mask);
  if (!file.endsWith('.css')) source = source.replace(/(?<!:)\/\/[^\n]*/g, mask);
  function record(rule, match) {
    const line = source.slice(0, match.index).split('\n').length;
    const selector = file.endsWith('.css') ? selectorBefore(source, match.index) : '';
    if (rule === 'bare-14px-body' && (/title|heading|\bh[1-4]\b/i.test(selector + ' ' + lines[line - 1]) ||
        /(?:\/\/|\/\*)\s*guard-allow-font:/.test(lines[line - 1]) ||
        /^\s*(?:\/\/|\/\*)\s*guard-allow-font:/.test(lines[line - 2] ?? ''))) return;
    report(rule, fingerprint(selector + ' ' + lines[line - 1] + ' ' + match[0]), line);
  }
  for (const match of source.matchAll(tokenWrite)) {
    if (shellToken.test(match[1] ?? match[2])) record('shell-token-override', match);
  }
  for (const match of source.matchAll(bodySize)) record('bare-14px-body', match);
  for (const match of source.matchAll(boxHeight)) {
    const height = Number(match[1] ?? match[2] ?? match[3]);
    if (height >= 400 && height <= 800 && !/\(\s*$/.test(source.slice(0, match.index))) record('fixed-short-box', match);
  }
  for (const match of source.matchAll(pagePadding)) {
    const selectors = selectorBefore(source, match.index).split(',');
    if (selectors.some(selector => pageSelector.test(selector))) record('wide-page-padding', match);
  }
}

const sharedComponents = {
  'custom-filter-toolbar': ['CollectionView', 'RecordCollectionView', 'FilterBar', 'FacetFilterBar', 'WorkbenchFacetFilterBar', 'SavedViewsBar',
    'QuickFilterStrip', 'CategoryTreeSidebar', 'CommandInput', 'Search', 'SearchDialog'],
  'custom-fixed-drawer': ['DetailDrawer', 'Dialog', 'Sheet', 'ConfirmDangerDialog', 'AlertDialog', 'Popover'],
  'custom-indent-tree': ['HierarchyTreeTable', 'CategoryTreeSidebar'],
};

function scanClientComponents(file, text, report) {
  if (!/\b(?:input|placeholder|position|role|paddingLeft|marginLeft)\b|filter|toolbar|筛选|select/i.test(text)) return;
  const ts = require('typescript');
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const imports = new Map();
  const namespaces = new Set();
  for (const statement of tree.statements) {
    if (!ts.isImportDeclaration(statement) || !KIT_IMPORT.test(statement.moduleSpecifier.text)) continue;
    const clause = statement.importClause;
    if (!clause?.namedBindings || clause.isTypeOnly) continue;
    const bindings = clause.namedBindings;
    if (ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text);
    else for (const item of bindings.elements) {
      if (!item.isTypeOnly) imports.set(item.name.text, (item.propertyName ?? item.name).text);
    }
  }

  // CollectionView slots such as actions and contextBar can still contain a hand-built toolbar.
  function insideSharedComponent(node, rule) {
    return ts.findAncestor(node, parent => {
      const tag = (parent.openingElement ?? parent).tagName;
      if (!tag) return false;
      const name = ts.isIdentifier(tag) ? imports.get(tag.text) :
        ts.isPropertyAccessExpression(tag) && namespaces.has(tag.expression.text) ? tag.name.text : undefined;
      if ((name === 'CollectionView' || name === 'RecordCollectionView') && parent !== node) return false;
      return sharedComponents[rule].includes(name);
    });
  }

  const candidates = [];
  const filterControls = new Set();
  function record(rule, node) {
    candidates.push({ rule, node });
  }
  function literal(value) {
    if (value && ts.isJsxExpression(value)) value = value.expression;
    if (value) value = ts.skipOuterExpressions(value);
    return value && ts.isStringLiteralLike(value) ? value.text : '';
  }
  function referencesDepth(node) {
    return (ts.isIdentifier(node) && /^(?:depth|level)$/.test(node.text)) || ts.forEachChild(node, referencesDepth);
  }
  function scalesDepth(node) {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.AsteriskToken &&
        referencesDepth(node)) return true;
    return ts.forEachChild(node, scalesDepth);
  }

  // Keep filter groups local to the wrapper. A page's toolbar prop can contain unrelated JSX.
  function visit(node, group) {
    if (ts.isPropertyAssignment(node)) {
      const name = node.name.text;
      if (name === 'position' && literal(node.initializer) === 'fixed') record('custom-fixed-drawer', node);
      if ((name === 'paddingLeft' || name === 'marginLeft') && scalesDepth(node.initializer)) {
        record('custom-indent-tree', node);
      }
    }
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = node.openingElement ?? node;
      const tag = opening.tagName.getText(tree);
      const props = opening.attributes.properties;
      const attr = name => literal(props.find(p => p.name?.text === name)?.initializer);
      if (attr('role') === 'dialog') record('custom-fixed-drawer', opening);
      if (tag === 'input' || /筛选|搜索|关键词|search|filter/i.test(attr('placeholder'))) filterControls.add(opening);

      const field = /(?:select|input|picker|facetedfilter)$/i.test(tag);
      if (group && ((field && (group.explicit || /filter|筛选/i.test(opening.getText(tree)))) ||
          (group.filter && /button$/i.test(tag)))) {
        if (group.first) {
          filterControls.add(group.first);
          filterControls.add(opening);
        } else group.first = opening;
      }

      if (node.openingElement) {
        const markers = props.filter(p => /^(?:className|style|id|role|aria-label|data-testid)$/.test(p.name?.text));
        const label = [tag, ...markers.map(p => p.getText(tree))].join(' ');
        if (/filter|筛选|toolbar/i.test(label)) group = { explicit: true, filter: /filter|筛选/i.test(label) };
        else if (!group?.explicit) group = {};
      }
    }
    ts.forEachChild(node, child => visit(child, group));
  }
  visit(tree);
  for (const node of filterControls) record('custom-filter-toolbar', node);
  const lines = text.split('\n');
  for (const { node, rule } of candidates) {
    if (insideSharedComponent(node, rule)) continue;
    const line = tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
    report(rule, fingerprint(lines[line - 1] + ' ' + node.getText(tree)), line);
  }
}

export function cbsFindings(file, text) {
  const findings = [];
  if (!/^plugins\/(?!workbench-shell\/)[^/]+\/src\//.test(file) || testPath.test(file)) return findings;
  const report = (rule, key, line) => findings.push({ rule, key, line });
  if (!file.startsWith('plugins/ontology-core/') && /\.[cm]?[jt]sx?$/.test(file)) scanConstants(file, text, report);
  if (/^plugins\/[^/]+\/src\/client\/.*\.(?:css|tsx?)$/.test(file)) scanStyles(file, text, report);
  if (/^plugins\/[^/]+\/src\/client\/.*\.tsx$/.test(file)) scanClientComponents(file, text, report);
  return findings;
}

export function checkCbsGovernance(file, text, baseline = cbsBaseline) {
  const counts = new Map();
  const errors = [];
  for (const { rule, key, line } of cbsFindings(file, text)) {
    const id = rule + '/' + key;
    const count = (counts.get(id) ?? 0) + 1;
    counts.set(id, count);
    if (rule === 'shell-token-override' || count > (baseline[rule]?.[file]?.[key] ?? 0)) {
      errors.push('cbs-governance/' + rule + ': line ' + line + ', ' + advice[rule]);
    }
  }
  return errors;
}
