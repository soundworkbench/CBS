import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const catalog = 'plugins/workbench-shell/src/shared/catalog.ts';
const mcpKeys = new Set(['mcp', 'mcp-access', 'mcp-credentials']);
export const shellBoundariesBaseline = JSON.parse(
  readFileSync(new URL('./shell-boundaries-baseline.json', import.meta.url), 'utf8'),
);

// Keep quoted text opaque and group delimiters so nested menus, role arrays and
// callbacks cannot supply properties to a neighbouring setting. Never load a plugin.
function tokens(source) {
  const pattern = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[dgimsuvy]*|[\w$]+|\.\.\.|===|==|\S/g;
  const stack = [{ items: [] }];
  for (const [token] of source.matchAll(pattern)) {
    if (token.startsWith('//') || token.startsWith('/*')) continue;
    if ([')', ']', '}'].includes(token) && stack.length > 1) {
      stack.pop();
      continue;
    }
    const parent = stack.at(-1).items;
    if (['(', '[', '{'].includes(token)) {
      const group = { open: token, items: [] };
      parent.push(group);
      stack.push(group);
    } else parent.push(token);
  }
  return stack[0].items;
}

function* groups(items) {
  for (const token of items) {
    if (!token.open) continue;
    yield token;
    yield* groups(token.items);
  }
}

function entries(items) {
  const parts = [];
  let part = [];
  for (const token of items) {
    if (token === ',') {
      if (part.length) parts.push(part);
      part = [];
    } else part.push(token);
  }
  if (part.length) parts.push(part);
  return parts;
}

function unquote(token) {
  return typeof token === 'string' && /^['"`]/.test(token) ? token.slice(1, -1) : token;
}

function fields(group) {
  const result = new Map();
  for (const part of entries(group.items)) {
    const name = unquote(part[0]);
    if (part[1] === ':') result.set(name, part.slice(2));
    else if (part.length === 1) result.set(name, part);
  }
  return result;
}

// Resolve the small set of static expressions used in domain declarations.
// Adapter calls and organization-supplied redirects are runtime data.
function staticValues(items) {
  const constants = new Map();
  for (let i = 0; i < items.length; i++) {
    if (items[i] !== 'const' || typeof items[i + 1] !== 'string') continue;
    let start = i + 2;
    if (items[start] === ':') {
      while (start < items.length && !['=', ';'].includes(items[start])) start++;
    }
    if (items[start] !== '=') continue;
    let end = start + 1;
    while (end < items.length && ![';', ','].includes(items[end])) end++;
    constants.set(items[i + 1], items.slice(start + 1, end));
  }

  function value(expr = [], depth = 0) {
    if (!expr.length || depth > 16) return;
    const next = part => value(part, depth + 1);
    const first = expr[0];
    if (expr.includes('+')) {
      const plus = expr.indexOf('+');
      const left = next(expr.slice(0, plus));
      const right = next(expr.slice(plus + 1));
      if (typeof left === 'string' && typeof right === 'string') return left + right;
      return;
    }
    if (first.open === '(') return next(first.items);
    if (first.open === '{' || first.open === '[') return first;
    if (first === 'Object' && expr[1] === '.' && expr[2] === 'freeze') return next(expr[3]?.items);
    if (unquote(first) !== first) {
      const text = unquote(first);
      if (!first.startsWith('`')) return text;
      return text.replace(/\$\{([\w$]+)\}/g, (match, name) => next([name]) ?? match);
    }
    let result = next(constants.get(first));
    for (let i = 1; expr[i] === '.'; i += 2) {
      if (result?.open !== '{') return;
      result = next(fields(result).get(expr[i + 1]));
    }
    return result;
  }
  return value;
}

export function routeAliases(source) {
  const items = tokens(source);
  const aliases = staticValues(items)(['KNOWN_DOMAIN_ROUTE_ALIASES']);
  const known = new Set(aliases?.open === '{' ? fields(aliases).keys() : []);
  const scope = items.indexOf('workbenchScope');
  if (scope < 0) return known;
  const body = items.slice(scope).find(token => token.open === '{');
  if (!body) return known;
  // Older catalogs compare a segment or test an anchored path in workbenchScope.
  for (const { items } of [body, ...groups(body.items)]) {
    for (const [i, token] of items.entries()) {
      if (typeof token !== 'string') continue;
      if (['===', '==', 'case'].includes(items[i - 1]) && unquote(token) !== token) {
        known.add(unquote(token).replace(/^\//, ''));
      }
      const routes = /^\/\^\\\/(?:\((?:\?:)?)?([\w|-]+)/.exec(token);
      if (routes) for (const name of routes[1].split('|')) known.add(name);
    }
  }
  return known;
}

export function checkShellSource(file, source, known) {
  const problems = [];
  if (!/\b(?:settings|basePath|legacyPaths)\b/.test(source)) return problems;
  const items = tokens(source);
  const value = staticValues(items);
  function* elements(array, depth = 0) {
    if (array?.open !== '[' || depth > 16) return;
    for (const part of entries(array.items)) {
      if (part[0] === '...') yield* elements(value(part.slice(1)), depth + 1);
      else yield value(part);
    }
  }
  function checkRoute(field, path) {
    if (typeof path !== 'string') return;
    const segment = /^\/([^/?#]+)/.exec(path)?.[1];
    if (!segment || !known.has(segment)) problems.push(`${file}: uncovered ${field} ${path}`);
  }
  for (const group of groups(items)) {
    if (group.open !== '{') continue;
    const domain = fields(group);
    if (domain.has('basePath')) checkRoute('basePath', value(domain.get('basePath')));
    for (const path of elements(value(domain.get('legacyPaths')))) checkRoute('legacyPaths', path);
    for (const setting of elements(value(domain.get('settings')))) {
      if (setting?.open !== '{') continue;
      const props = fields(setting);
      const key = value(props.get('key'));
      const path = value(props.get('path'));
      const description = [key, path].filter(Boolean).join(' ');
      if (mcpKeys.has(key) || /(?:^|\/)mcp(?:[-/?#]|$)/i.test(path)) {
        problems.push(`${file}: duplicate MCP setting ${description}`.trimEnd());
      }
      if (value(props.get('label')) === '工作台管理') {
        problems.push(`${file}: reserved setting label 工作台管理 ${description}`.trimEnd());
      }
    }
  }
  return problems;
}

export function checkShellBoundaries(repoRoot = root, baseline = shellBoundariesBaseline) {
  const known = routeAliases(readFileSync(join(repoRoot, catalog), 'utf8'));
  const errors = [];
  const pending = [...baseline];
  function scan(dir) {
    for (const entry of readdirSync(join(repoRoot, dir), { withFileTypes: true })) {
      if (/^(?:__tests__|tests?|node_modules)$|\.(?:test|spec|d)\./.test(entry.name)) continue;
      const file = dir + '/' + entry.name;
      if (entry.isDirectory()) scan(file);
      else if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(file)) {
        const source = readFileSync(join(repoRoot, file), 'utf8');
        for (const issue of checkShellSource(file, source, known)) {
          // Consume each allowance only once, including identical duplicate settings.
          const index = pending.indexOf(issue);
          if (index < 0) errors.push(issue);
          else pending.splice(index, 1);
        }
      }
    }
  }
  for (const plugin of readdirSync(join(repoRoot, 'plugins'), { withFileTypes: true })) {
    if (!plugin.isDirectory() || ['workbench-shell', 'node_modules'].includes(plugin.name)) continue;
    const src = 'plugins/' + plugin.name + '/src';
    if (lstatSync(join(repoRoot, src), { throwIfNoEntry: false })?.isDirectory()) scan(src);
  }
  return [...errors.sort(), ...pending.map(issue => 'remove stale shell boundary baseline: ' + issue)];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkShellBoundaries();
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Shell boundaries passed');
}
