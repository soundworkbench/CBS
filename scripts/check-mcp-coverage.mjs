import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allPlugins } from './plugin-scope.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const exempt = new Set(['plugins/workbench-shell', 'plugins/auth-oidc']);
export const mcpCoverageBaseline = JSON.parse(
  readFileSync(new URL('./mcp-coverage-baseline.json', import.meta.url), 'utf8'),
);

// Keep module paths for gateway imports, but ignore comments and example code in strings.
export function declaresMcp(text) {
  const code = text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\/|(['"`])(?:\\[\s\S]|(?!\1)[^\\])*?\1/g,
    (token, quote) => quote && /(?:^|\/)mcp-gateway(?:\/|$)/.test(token.slice(1, -1)) ? '"mcp-gateway"' : ' ');
  return /\b(?:serverMcpRegistry|createMcp\w*)\b/.test(code) ||
    /\b(?:from|import|require)\s*\(?\s*"mcp-gateway"/.test(code);
}

export function hasMcpServer(server) {
  if (!existsSync(server)) return false;
  function scan(dir, inMcp = false) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const name = entry.name;
      if (/^(?:__tests__|tests?|node_modules)$|\.(?:test|spec|d)\./.test(name)) continue;
      const path = join(dir, name);
      if (entry.isDirectory()) {
        if (scan(path, inMcp || name === 'mcp')) return true;
      } else if (entry.isFile() && /\.[cm]?[jt]sx?$/.test(name)) {
        if (inMcp || /^mcp[.-]/.test(name) || declaresMcp(readFileSync(path, 'utf8'))) return true;
      }
    }
    return false;
  }
  return scan(server);
}

export function checkMcpCoverage(repoRoot = root, baseline = mcpCoverageBaseline, plugins = allPlugins) {
  const allowed = new Set(baseline);
  return plugins.filter(plugin => !exempt.has(plugin) && !allowed.has(plugin) &&
    !hasMcpServer(join(repoRoot, plugin, 'src/server')))
    .map(plugin => `${plugin}: mcp-coverage — missing MCP integration in src/server`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = checkMcpCoverage();
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('MCP coverage passed');
}
