import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { sha256 } from './plugin-archive.mjs';

const require = createRequire(import.meta.url);
export const cbsBaseline = JSON.parse(readFileSync(new URL('./cbs-governance-baseline.json', import.meta.url), 'utf8'));

const advice = {
  'hardcoded-role-array': '复用 workbench-shell 角色权限配置',
  'hardcoded-product-lines': '请读取底座 product_lines 字典',
  'bare-14px-body': '正文使用 var(--sw-text-body) 13px，卡片标题使用 var(--sw-text-card-title)',
  'wide-page-padding': '沿用 var(--sw-page-pad-y) var(--sw-page-pad-x)',
  'fixed-short-box': '使用 flex: 1; min-height: 0',
  'shell-token-override': '底座令牌只允许通过 var() 引用',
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

export function cbsFindings(file, text) {
  const findings = [];
  if (!/^plugins\/(?!workbench-shell\/)[^/]+\/src\//.test(file) || testPath.test(file)) return findings;
  const report = (rule, key, line) => findings.push({ rule, key, line });
  if (!file.startsWith('plugins/ontology-core/') && /\.[cm]?[jt]sx?$/.test(file)) scanConstants(file, text, report);
  if (/^plugins\/[^/]+\/src\/client\/.*\.(?:css|tsx?)$/.test(file)) scanStyles(file, text, report);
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
