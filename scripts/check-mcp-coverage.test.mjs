import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { checkMcpCoverage, declaresMcp, mcpCoverageBaseline } from './check-mcp-coverage.mjs';

test('only existing gaps may be baselined and resolved gaps must be removed', () => {
  const legacy = ['plugins/hub', 'plugins/insights', 'plugins/qms'];
  assert.deepEqual(mcpCoverageBaseline, legacy.filter(plugin => mcpCoverageBaseline.includes(plugin)));
  assert.deepEqual(checkMcpCoverage(), []);
  assert.deepEqual(checkMcpCoverage(undefined, []).map(error => error.split(':')[0]), mcpCoverageBaseline);
});

test('a new plugin without a server fails independently of existing gaps and platform exemptions', () => {
  const errors = checkMcpCoverage(undefined, mcpCoverageBaseline, [
    'plugins/workbench-shell', 'plugins/auth-oidc', 'plugins/new-business', 'plugins/planning',
  ]);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /^plugins\/new-business: mcp-coverage/);
});

test('MCP declarations include registry, factories and gateway dependencies, excluding comments and examples', () => {
  for (const code of [
    'app.serverMcpRegistry.register(tool);', 'createMcp(db);', 'export function createMcpHandler() {}',
    'import { register } from "@scope/mcp-gateway";', 'require("mcp-gateway/server");',
    'await import("mcp-gateway");',
  ]) assert.equal(declaresMcp(code), true, code);
  for (const code of [
    '// createMcp(db)', '/* serverMcpRegistry.register(tool) */', 'const hint = "createMcp";',
    'const example = `import "mcp-gateway"`;', 'import "fake-mcp-gateway";', 'recreateMcp(db);',
  ]) assert.equal(declaresMcp(code), false, code);
});

test('the pre-install guard entry imports without loading TypeScript', () => {
  const output = execFileSync(process.execPath, ['-e', `
    import("./scripts/guard-fast.mjs").then(() => {
      if (Object.keys(require.cache).some(path => path.includes("typescript"))) throw Error("eager TypeScript");
      console.log("top-level import ok");
    });
  `], { cwd: new URL('../', import.meta.url), encoding: 'utf8' });
  assert.equal(output.trim(), 'top-level import ok');
});
