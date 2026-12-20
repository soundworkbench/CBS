import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkMcpCoverageRepo, declaresMcp, mcpCoverageBaseline } from './check-mcp-coverage.mjs';

test('only the original MCP gaps can remain on the baseline', () => {
  const legacy = ['plugins/hub', 'plugins/insights', 'plugins/qms'];
  assert.deepEqual(mcpCoverageBaseline, legacy.filter(plugin => mcpCoverageBaseline.includes(plugin)));
  assert.deepEqual(checkMcpCoverageRepo(), []);
  const missing = checkMcpCoverageRepo(undefined, []).map(hit => hit.file.split('/src/server')[0]);
  assert.deepEqual(missing, mcpCoverageBaseline);
});

test('a new plugin without a server fails, independently of infrastructure and other exceptions', () => {
  const plugins = ['plugins/auth-oidc', 'plugins/workbench-shell', 'plugins/future', 'plugins/future-extra'];
  const hits = checkMcpCoverageRepo(undefined, ['plugins/future'], plugins);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].rule, 'mcp-coverage/missing');
  assert.equal(hits[0].file, 'plugins/future-extra/src/server');
  assert.match(hits[0].message, /plugins\/future-extra/);
});

test('server registry, factory, gateway and MCP entry files each establish static coverage', () => {
  for (const [file, source] of [
    ['index.ts', 'app.serverMcpRegistry.register(tools);'],
    ['plugin.ts', 'const rpc = createMcp(service);'],
    ['nested/handler.ts', 'export function createMcpHandler() {}'],
    ['index.js', 'const gateway = require("@example/mcp-gateway");'],
    ['mcp.ts', 'export function register() {}'],
    ['mcp/index.ts', 'export * from "./actions";'],
  ]) assert.equal(declaresMcp(file, source), true, file);
});

test('comments, unrelated prose, test code and types do not supply MCP coverage', () => {
  for (const [file, source] of [
    ['plugin.ts', '// serverMcpRegistry\n/* createMcp() and mcp-gateway */'],
    ['plugin.ts', 'const note = "createMcp and serverMcpRegistry";'],
    ['plugin.ts', 'const x = recreateMcp();'],
    ['mcp.ts', '/* pending */'],
    ['mcp.d.ts', 'declare function createMcp(): void;'],
    ['__tests__/mcp.ts', 'createMcp();'],
    ['plugin.test.ts', 'createMcp();'],
    ['plugin.spec.ts', 'serverMcpRegistry.register();'],
    ['metadata.json', '{"key":"mcp-gateway"}'],
  ]) assert.equal(declaresMcp(file, source), false, file);
});
