import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { allPlugins, listPlugins } from './plugin-scope.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const infrastructure = new Set(['plugins/workbench-shell', 'plugins/auth-oidc']);
const marker = /\b(?:serverMcpRegistry|createMcp(?:[A-Z]\w*)?|mcp-gateway)\b/;
const entry = /(?:^|\/)(?:mcp|mcp-gateway|mcp\/index)\.[cm]?[jt]sx?$/;
export const mcpCoverageBaseline = JSON.parse(
  readFileSync(new URL('./mcp-coverage-baseline.json', import.meta.url), 'utf8'),
);

function serverSource(file) {
  return /\.[cm]?[jt]sx?$/.test(file) && !/(?:^|\/)(?:__tests__|tests?|node_modules)\//.test(file)
    && !/\.(?:test|spec|d)\.[cm]?[jt]sx?$/.test(file);
}

export function declaresMcp(file, text) {
  if (!serverSource(file)) return false;
  if (!entry.test(file) && !marker.test(text)) return false;
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
  if (entry.test(file) && tree.statements.length) return true;
  function visit(node) {
    if (ts.isIdentifier(node) && marker.test(node.text)) return true;
    if (ts.isStringLiteralLike(node) && /(?:^|\/)mcp-gateway(?:\/|$)/.test(node.text)) return true;
    return ts.forEachChild(node, visit);
  }
  return !!visit(tree);
}

function hasMcp(server) {
  if (!existsSync(server)) return false;
  return readdirSync(server, { recursive: true, withFileTypes: true }).some(item => {
    if (!item.isFile()) return false;
    const path = resolve(item.parentPath, item.name);
    const file = relative(server, path).split(sep).join('/');
    return serverSource(file) && declaresMcp(file, readFileSync(path, 'utf8'));
  });
}

export function checkMcpCoverageRepo(repoRoot = root, baseline = mcpCoverageBaseline,
  plugins = repoRoot === root ? allPlugins : listPlugins(repoRoot)) {
  const violations = [];
  for (const plugin of plugins) {
    if (infrastructure.has(plugin) || baseline.includes(plugin)) continue;
    const file = plugin + '/src/server';
    if (!hasMcp(resolve(repoRoot, file))) {
      violations.push({ rule: 'mcp-coverage/missing', file,
        message: file + ': mcp-coverage/missing — declare an MCP registry, factory, gateway or entry point' });
    }
  }
  return violations;
}
