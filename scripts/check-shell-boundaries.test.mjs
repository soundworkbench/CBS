import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { checkShellBoundaries, checkShellSource, routeAliases, shellBoundariesBaseline } from './check-shell-boundaries.mjs';

const file = 'plugins/sample/src/shared/domain.ts';
const catalog = `
  const other = { missing: 'sample' };
  export const KNOWN_DOMAIN_ROUTE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
    sample: 'sample', 'old-route': 'sample', "overview": 'sample',
    // retired: 'sample',
    second: 'value-only',
  });
`;
const check = source => checkShellSource(file, source, routeAliases(catalog));

test('reserved MCP keys and path segments are checked independently, once per setting', () => {
  for (const key of ['mcp', 'mcp-access', 'mcp-credentials']) {
    assert.deepEqual(check(`register({settings: [{path: '/sample/access', key: '${key}'}]})`),
      [`${file}: duplicate MCP setting ${key} /sample/access`]);
  }
  for (const path of ['/sample/mcp', '/MCP/settings', '/sample/mcp-guide', 'mcp?tab=1', '/sample/mcp#item']) {
    assert.deepEqual(check(`const x = { "settings": [{key: "tools", "path": "${path}"}] }`),
      [`${file}: duplicate MCP setting tools ${path}`]);
  }
  assert.deepEqual(check(`const x = {settings: [{key:'mcp', path:'/sample/mcp', label:'工作台管理'}]}`), [
    file + ': duplicate MCP setting mcp /sample/mcp',
    file + ': reserved setting label 工作台管理 mcp /sample/mcp',
  ]);
});

test('only direct setting properties count, including after nested lists and comments', () => {
  assert.deepEqual(check(`
    // settings: [{key:'mcp'}]
    const example = "settings: [{label:'工作台管理'}]";
    const x = {
      menus: [{key: 'mcp', path: '/sample/mcp', label: '工作台管理'}],
      settings: [
        {key: 'mcp-guide', path: '/sample/mcpx', label: '工作台管理中心', meta: {key:'mcp'}},
        {key: 'ok', path: '/sample/not-mcp', label: 'MCP', requiredRoles: ['reader', 'editor']},
        /* {key:'mcp'}, */
        {label: '工作台管理', requiredRoles: ['admin'], path: '/sample/admin', key: 'admin'},
      ],
    };
  `), [file + ': reserved setting label 工作台管理 admin /sample/admin']);
});

test('local paths, readonly arrays, object fields and shorthand settings resolve without executing code', () => {
  assert.deepEqual(check(`
    const paths = { root: '/sample' } as const;
    const base = paths.root;
    const legacyPaths = ['/old-route/sub', '/overview?x', '/second#page', '/missing/path'] as const;
    const mcpPath = base + '/settings/mcp-credentials';
    const entry = {key: 'tools', path: mcpPath};
    const settings = Object.freeze([entry]);
    register({ basePath: paths.root, legacyPaths, settings });
  `), [
    file + ': uncovered legacyPaths /missing/path',
    file + ': duplicate MCP setting tools /sample/settings/mcp-credentials',
  ]);
});

test('only catalog keys cover exact first segments, never comments, unrelated objects or values', () => {
  assert.deepEqual(check(`register({basePath:'/sampled', legacyPaths:['/retired','/value-only','/old-route/a']})`), [
    file + ': uncovered basePath /sampled',
    file + ': uncovered legacyPaths /retired',
    file + ': uncovered legacyPaths /value-only',
  ]);
  const scope = String.raw`
    function workbenchScope(location: string) {
      if (/^\/(?:hub|hub-workbench)(?:\/|$)/.test(location)) return 'hub';
      if (segment === 'overview') return 'hub';
    }
    function elsewhere() { return segment === 'other'; }
  `;
  assert.deepEqual(routeAliases(scope), new Set(['hub', 'hub-workbench', 'overview']));
});

test('scan excludes shell and tests, rejects increases and requires removal of resolved allowances', t => {
  const root = mkdtempSync(join(tmpdir(), 'shell-boundaries-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(path, source) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), source);
  }
  write('plugins/workbench-shell/src/shared/catalog.ts', catalog);
  const bad = "throw Error('never execute'); register({ settings: [{ key: 'mcp' }] });";
  for (const path of ['plugins/workbench-shell/src/menu.ts', 'plugins/sample/src/extra.test.tsx',
    'plugins/sample/src/items.spec.js', 'plugins/sample/src/__tests__/fixture.ts',
    'plugins/sample/src/tests/example.mjs', 'plugins/sample/dist/domain.js']) write(path, bad);
  const issue = file + ': duplicate MCP setting mcp';
  write(file, bad);
  assert.deepEqual(checkShellBoundaries(root, []), [issue]);
  assert.deepEqual(checkShellBoundaries(root, [issue]), []);
  write(file, bad + bad);
  assert.deepEqual(checkShellBoundaries(root, [issue]), [issue]);
  write(file, "register({ basePath: '/new' });");
  assert.deepEqual(checkShellBoundaries(root, [issue]), [
    file + ': uncovered basePath /new',
    'remove stale shell boundary baseline: ' + issue,
  ]);
});

test('the repository baseline may only shrink as planning removes its old setting', () => {
  const legacy = ['plugins/planning/src/shared/workbench.ts: duplicate MCP setting mcp-credentials /planning/settings/mcp-credentials'];
  assert.deepEqual(shellBoundariesBaseline, legacy.filter(entry => shellBoundariesBaseline.includes(entry)));
  assert.deepEqual(checkShellBoundaries(undefined, []), shellBoundariesBaseline);
  assert.deepEqual(checkShellBoundaries(), []);
});
