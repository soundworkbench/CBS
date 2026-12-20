import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
export const shellBoundariesBaseline = JSON.parse(
  readFileSync(new URL('./shell-boundaries-baseline.json', import.meta.url), 'utf8'),
);

const mcpKeys = new Set(['mcp', 'mcp-access', 'mcp-credentials']);
const mcpPath = /(?:^|\/)mcp(?:[-/?#]|$)/i;
const segment = path => typeof path === 'string' && /^\/?([^/?#]+)/.exec(path)?.[1];

// Group nested expressions before splitting lists. Comments, examples in strings
// and regular expressions must not contribute properties or delimiters.
function tokenize(source) {
  const pattern = /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'(?:\\[\s\S]|[^'\\])*'|"(?:\\[\s\S]|[^"\\])*"|`(?:\\[\s\S]|[^`\\])*`|\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/[a-z]*|[\w$]+|\.\.\.|===?|=>|\S/g;
  const stack = [[]];
  for (const [token] of source.matchAll(pattern)) {
    if (token.startsWith('//') || token.startsWith('/*')) continue;
    if ('([{'.includes(token)) {
      const items = [];
      stack.at(-1).push({ open: token, items });
      stack.push(items);
    } else if (')]}'.includes(token)) {
      if (stack.length > 1) stack.pop();
    } else {
      stack.at(-1).push(token);
    }
  }
  return stack[0];
}

function parts(tokens) {
  const result = [];
  let start = 0;
  for (let i = 0; i <= tokens.length; i++) {
    if (i !== tokens.length && tokens[i] !== ',') continue;
    if (i > start) result.push(tokens.slice(start, i));
    start = i + 1;
  }
  return result;
}

function literal(token) {
  if (typeof token !== 'string' || !/^['"`]/.test(token)) return;
  return token.slice(1, -1).replace(/\\(?:u([\da-f]{4})|x([\da-f]{2})|(.))/gi,
    (_, unicode, hex, char) => char ?? String.fromCharCode(parseInt(unicode ?? hex, 16)));
}

// Evaluate only the literal forms used in registration data. No module loading,
// arbitrary calls or property lookup on the prototype chain.
function constants(tokens, readJson = () => {}, parent) {
  const declarations = new Map();
  const cache = new Map();
  for (let i = 0; i < tokens.length; i++) {
    const name = tokens[i + 1];
    if (tokens[i] === 'import' && tokens[i + 2] === 'from') {
      const path = literal(tokens[i + 3]);
      if (/^\.\/[\w.-]+\.json$/.test(path)) cache.set(name, readJson(path));
    }
    if (tokens[i] !== 'const' || typeof name !== 'string') continue;
    let j = i + 2;
    if (tokens[j] === ':') {
      while (j < tokens.length && !['=', ';', 'const'].includes(tokens[j])) j++;
    }
    if (tokens[j] === '=') declarations.set(name, j + 1);
  }

  function lookup(name, depth) {
    if (!cache.has(name) && declarations.has(name)) {
      cache.set(name, undefined); // Break cycles, including self-referential spreads.
      cache.set(name, value(tokens, declarations.get(name), depth + 1));
    }
    return cache.has(name) ? cache.get(name) : parent?.([name], 0, depth + 1);
  }

  function value(expr, i = 0, depth = 0) {
    if (depth > 64) return;
    const token = expr[i++];
    if (!token) return;
    const nested = items => value(items, 0, depth + 1);
    let result;
    if (token.open === '(') {
      result = nested(token.items);
    } else if (token.open === '[') {
      result = [];
      for (const item of parts(token.items)) {
        if (item[0] === '...') {
          const spread = nested(item.slice(1));
          if (Array.isArray(spread)) {
            for (const entry of spread) result.push(entry);
          }
        } else result.push(nested(item));
      }
    } else if (token.open === '{') {
      result = Object.create(null);
      for (const field of parts(token.items)) {
        const [key, colon] = field;
        if (key === '...') Object.assign(result, nested(field.slice(1)));
        else if (colon === ':' || field.length === 1) {
          const name = key.open === '[' ? nested(key.items) : literal(key) ?? key;
          if (typeof name === 'string') result[name] = nested(colon ? field.slice(2) : field);
        }
      }
    } else if (token === 'Object' && expr[i] === '.' && expr[i + 2]?.open === '(') {
      const arg = nested(expr[i + 2].items);
      if (expr[i + 1] === 'freeze') result = arg;
      if (expr[i + 1] === 'keys' && arg && typeof arg === 'object') result = Object.keys(arg);
      i += 3;
    } else {
      result = literal(token) ?? lookup(token, depth);
      if (token[0] === '`') {
        result = result.replace(/\$\{([^{}]+)\}/g, (_, ref) => {
          const resolved = nested(tokenize(ref));
          return typeof resolved === 'string' ? resolved : '';
        });
      }
    }
    while (expr[i] === '.' || expr[i]?.open === '[') {
      const key = expr[i] === '.' ? expr[++i] : nested(expr[i].items);
      if (!result || typeof key !== 'string' || !Object.hasOwn(result, key)) return;
      result = result[key];
      i++;
    }
    if (expr[i] === '+') {
      const suffix = value(expr, i + 1, depth + 1);
      if (typeof result === 'string' && typeof suffix === 'string') return result + suffix;
      return;
    }
    return result;
  }
  return value;
}

function walk(tokens, visit, value) {
  const pending = [{ items: tokens, value }];
  while (pending.length) {
    const { items, open, value } = pending.pop();
    const scope = open === '{' && items.includes('const') ? constants(items, undefined, value) : value;
    visit(items, open, scope);
    for (const token of items) if (token.items) pending.push({ ...token, value: scope });
  }
}

export function shellAliases(source) {
  const tokens = tokenize(source);
  const value = constants(tokens);
  const aliases = new Set(Object.keys(value(['KNOWN_DOMAIN_ROUTE_ALIASES']) ?? {}));
  const scope = tokens.indexOf('workbenchScope');
  if (scope < 0) return aliases;
  const body = tokens.slice(scope).find(token => token.open === '{');
  walk(body?.items ?? [], items => {
    for (let i = 0; i < items.length; i++) {
      const path = literal(items[i]);
      if (path && (path.startsWith('/') || ['case', '==', '==='].includes(items[i - 1]))) {
        aliases.add(segment(path));
      }
    }
  });
  return aliases;
}

export function checkShellSource(file, source, aliases = new Set(), readJson) {
  if (!/\b(?:settings|basePath|legacyPaths)\b/.test(source)) return [];
  const tokens = tokenize(source);
  const errors = [];
  walk(tokens, (items, open, value) => {
    if (open !== '{') return;
    for (const field of parts(items)) {
      const [key, colon] = field;
      if (colon !== ':' && field.length !== 1) continue;
      const name = key.open === '[' ? value(key.items) : literal(key) ?? key;
      if (!['basePath', 'legacyPaths', 'settings'].includes(name)) continue;
      const data = value(colon ? field.slice(2) : field);
      if (name === 'settings') {
        if (!Array.isArray(data)) continue;
        for (const entry of data) {
          if (!entry) continue;
          const { key, label, path } = entry;
          const id = [key, path].filter(part => typeof part === 'string').join(' ');
          if (mcpKeys.has(key) || (typeof path === 'string' && mcpPath.test(path))) {
            errors.push(`${file}: duplicate MCP setting ${id}`);
          }
          if (label === '工作台管理') errors.push(`${file}: reserved setting label 工作台管理 ${id}`);
        }
      } else {
        for (const path of Array.isArray(data) ? data : [data]) {
          const route = segment(path);
          if (route && !aliases.has(route)) errors.push(`${file}: missing shell route alias ${name} /${route}`);
        }
      }
    }
  }, constants(tokens, readJson));
  return errors;
}

function* sources(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (/^(?:__tests__|tests?|specs?|node_modules)$|\.(?:test|spec|d)\./.test(entry.name)) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* sources(path);
    else if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(entry.name)) yield path;
  }
}

export function checkShellBoundaries(repoRoot = root, baseline = shellBoundariesBaseline) {
  const plugins = join(repoRoot, 'plugins');
  const aliases = shellAliases(readFileSync(join(plugins, 'workbench-shell/src/shared/catalog.ts'), 'utf8'));
  const remaining = [...baseline];
  const errors = [];
  for (const plugin of readdirSync(plugins, { withFileTypes: true })) {
    if (!plugin.isDirectory() || plugin.name === 'workbench-shell') continue;
    const src = join(plugins, plugin.name, 'src');
    if (!lstatSync(src, { throwIfNoEntry: false })?.isDirectory()) continue;
    for (const path of sources(src)) {
      const file = relative(repoRoot, path).split(sep).join('/');
      const readJson = name => {
        const data = join(dirname(path), name);
        if (lstatSync(data, { throwIfNoEntry: false })?.isFile()) return JSON.parse(readFileSync(data, 'utf8'));
      };
      for (const error of checkShellSource(file, readFileSync(path, 'utf8'), aliases, readJson)) {
        const index = remaining.indexOf(error);
        if (index < 0) errors.push(error);
        else remaining.splice(index, 1);
      }
    }
  }
  return [...errors, ...remaining.map(item => 'remove stale shell boundary baseline: ' + item)].sort();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkShellBoundaries();
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  } else console.log('Shell boundaries passed');
}
