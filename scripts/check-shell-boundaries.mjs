import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const catalog = 'plugins/workbench-shell/src/shared/catalog.ts';
export const shellBoundariesBaseline = JSON.parse(
  readFileSync(new URL('./shell-boundaries-baseline.json', import.meta.url), 'utf8'),
);

// Keep strings and anchored route regexes intact. Nested expressions do not split
// a settings entry at their own commas. Never import or execute plugin code.
function tokenize(text) {
  const tokens = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60|\/\^(?:\\.|\[[^\]\n]*\]|[^/\\\n[])*\/[a-z]*|\.\.\.|[\w$]+|[^\s]/g;
  const stack = [[]];
  const blocks = [];
  for (const [token] of text.matchAll(tokens)) {
    if (token.startsWith('//') || token.startsWith('/*')) continue;
    if ('([{'.includes(token)) {
      const group = { open: token, tokens: [] };
      stack.at(-1).push(group);
      if (token === '{') blocks.push(group.tokens);
      stack.push(group.tokens);
    } else if (')]}'.includes(token)) {
      if (stack.length > 1) stack.pop();
    } else stack.at(-1).push(token);
  }
  return { top: stack[0], blocks };
}

function parts(tokens) {
  const items = [[]];
  for (const token of tokens) {
    if (token === ',') items.push([]);
    else items.at(-1).push(token);
  }
  return items.filter(item => item.length);
}

function literal(token) {
  if (typeof token !== 'string' || !/^['"\x60]/.test(token)) return;
  return token.slice(1, -1).replace(/\\u([\da-f]{4})|\\(.)/gi, (_, hex, char) =>
    hex ? String.fromCharCode(parseInt(hex, 16)) : char);
}

function properties(tokens) {
  return parts(tokens).flatMap(([key, separator, ...rest]) => {
    if (key === '...') return [[key, [separator, ...rest]]];
    if (typeof key !== 'string' || (separator && separator !== ':')) return [];
    return [[literal(key) ?? key, separator ? rest : [key]]];
  });
}

// Resolve only static declaration forms used by the registrations, including
// QMS_ROUTES.root, Hub's const arrays and Planning's Object.keys(redirects).
function reader(top, file) {
  const constants = new Map();
  const values = new Map();
  for (let i = 0; i < top.length; i++) {
    if (file && top[i] === 'import' && top[i + 2] === 'from' && literal(top[i + 3]) === './default-organization.json') {
      const config = join(dirname(file), 'default-organization.json');
      if (lstatSync(config, { throwIfNoEntry: false })?.isFile()) {
        values.set(top[i + 1], JSON.parse(readFileSync(config, 'utf8')));
      }
    }
    if (top[i] !== 'const' || typeof top[i + 1] !== 'string') continue;
    let j = i + 2;
    if (top[j] === ':') while (j < top.length && top[j] !== '=' && top[j] !== ';') j++;
    if (top[j] === '=') constants.set(top[i + 1], j + 1);
  }

  function lookup(name) {
    if (constants.has(name) && !values.has(name)) {
      values.set(name, undefined); // Stop cyclic references.
      values.set(name, read(top, constants.get(name)));
    }
    return values.get(name);
  }

  function read(tokens, i = 0) {
    const token = tokens[i++];
    if (!token) return;
    if (token.open === '(') return read(token.tokens);
    if (token.open === '[') return parts(token.tokens).flatMap(item => {
      if (item[0] !== '...') return [read(item)];
      const spread = read(item, 1);
      return Array.isArray(spread) ? spread : [undefined];
    });
    if (token.open === '{') {
      const object = Object.create(null);
      for (const [key, expression] of properties(token.tokens)) {
        if (key === '...') Object.assign(object, read(expression));
        else object[key] = read(expression);
      }
      return object;
    }
    if (token === 'Object' && tokens[i] === '.' && tokens[i + 2]?.open === '(') {
      const value = read(tokens[i + 2].tokens);
      if (tokens[i + 1] === 'freeze') return value;
      if (tokens[i + 1] === 'keys' && value) return Object.keys(value);
    }
    if (token === 'new' && ['Map', 'Set'].includes(tokens[i]) && tokens[i + 1]?.open === '(') {
      return read(tokens[i + 1].tokens);
    }
    let value = literal(token) ?? lookup(token);
    if (token.startsWith('`')) {
      value = value.replace(/\$\{\s*([\w$]+)\s*\}/g, (match, name) => lookup(name) ?? match);
    }
    while (tokens[i] === '.') {
      const key = tokens[i + 1];
      value = value && Object.hasOwn(value, key) ? value[key] : undefined;
      i += 2;
    }
    if (tokens[i] === '+') return (value ?? '') + (read(tokens, i + 1) ?? '');
    return value;
  }
  return { read, lookup };
}

function shellRoutes(text) {
  const { top } = tokenize(text);
  const routes = new Set();
  const aliases = reader(top).lookup('KNOWN_DOMAIN_ROUTE_ALIASES');
  const keys = Array.isArray(aliases) ? aliases : Object.keys(aliases ?? {});
  for (const entry of keys) {
    const key = Array.isArray(entry) ? entry[0] : entry;
    if (typeof key === 'string') routes.add(key.replace(/^\//, ''));
  }
  const scope = top.findIndex((token, i) => token === 'workbenchScope' && ['function', 'const'].includes(top[i - 1]));
  if (scope >= 0) {
    const body = top.slice(scope + 1).find(token => token.open === '{');
    for (const token of body?.tokens ?? []) {
      const match = /^\/\^\\\/\((?:\?:)?([\w|-]+)\)/.exec(token);
      if (match) for (const route of match[1].split('|')) routes.add(route);
    }
  }
  return routes;
}

function* sources(root, dir) {
  if (!lstatSync(join(root, dir), { throwIfNoEntry: false })?.isDirectory()) return;
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (/^(?:__tests__|tests?|node_modules)$|\.(?:test|spec|d)\./.test(entry.name)) continue;
    const file = dir + '/' + entry.name;
    if (entry.isDirectory()) yield* sources(root, file);
    else if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(file)) yield file;
  }
}

function declarations(path, text) {
  const { top, blocks } = tokenize(text);
  const { read, lookup } = reader(top, path);
  const settings = new Set([lookup('settings')]);
  const segments = new Set();
  const unresolved = new Set();
  for (const block of blocks) {
    const fields = properties(block);
    // Schema definitions also contain basePath and legacyPaths. A concrete
    // registration with an id must not silently lose an unresolvable route.
    const domain = fields.some(([key, expr]) => key === 'id' && typeof read(expr) === 'string');
    for (const [key, expression] of fields) {
      if (key === 'settings') settings.add(read(expression));
      if (key !== 'basePath' && key !== 'legacyPaths') continue;
      const value = read(expression);
      for (const route of Array.isArray(value) ? value : [value]) {
        const segment = typeof route === 'string' && /^\/?([^/?#]+)/.exec(route)?.[1];
        if (segment && !segment.includes('${')) segments.add(segment);
        else if (domain) unresolved.add(key);
      }
    }
  }
  return { settings, segments, unresolved };
}

export function checkShellBoundaries(repoRoot = root, baseline = shellBoundariesBaseline) {
  const routes = shellRoutes(readFileSync(join(repoRoot, catalog), 'utf8'));
  const remaining = new Set();
  const errors = [];
  function allow(id) {
    if (remaining.has(id)) errors.push('duplicate shell boundary baseline: ' + id);
    remaining.add(id);
  }
  for (const file of baseline.mcpSettings) allow(file + ': mcp-settings');
  for (const file of baseline.managementLabels) allow(file + ': management-label');
  for (const [file, gaps] of Object.entries(baseline.routeGaps)) {
    for (const gap of gaps) allow(file + ': route-gap /' + gap);
  }
  function report(id, hint) {
    if (!remaining.delete(id)) errors.push(id + ' — ' + hint);
  }

  for (const entry of readdirSync(join(repoRoot, 'plugins'), { withFileTypes: true })) {
    if (!entry.isDirectory() || ['workbench-shell', 'node_modules'].includes(entry.name)) continue;
    for (const file of sources(repoRoot, 'plugins/' + entry.name + '/src')) {
      const path = join(repoRoot, file);
      const text = readFileSync(path, 'utf8');
      if (!/\b(?:basePath|legacyPaths|settings)\b/.test(text)) continue;
      const { settings, segments, unresolved } = declarations(path, text);
      for (const key of unresolved) errors.push(file + ': cannot statically resolve ' + key);
      for (const list of settings) {
        if (!Array.isArray(list)) continue;
        for (const item of list) {
          if (['mcp', 'mcp-access', 'mcp-credentials'].includes(item?.key) ||
              /(?:^|\/)mcp(?:[-/?#]|$)/i.test(item?.path ?? '')) {
            report(file + ': mcp-settings', 'use the personal MCP entry in workbench-shell');
          }
          if (item?.label === '工作台管理') report(file + ': management-label', 'use 本台配置 or XX台配置');
        }
      }
      for (const segment of segments) {
        if (!routes.has(segment)) report(file + ': route-gap /' + segment, 'missing from ' + catalog);
      }
    }
  }
  for (const id of remaining) errors.push('remove stale shell boundary baseline: ' + id);
  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkShellBoundaries();
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('Shell boundaries passed');
}
