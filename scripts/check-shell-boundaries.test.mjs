import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  checkShellBoundaries, checkShellSource, shellAliases, shellBoundariesBaseline,
} from './check-shell-boundaries.mjs';

const file = 'plugins/sample/src/shared/registration.ts';
const scan = (source, catalog = '') => checkShellSource(file, source, shellAliases(catalog));

test('the repository passes and only unresolved inventory from the original baseline can remain', () => {
  const planning = 'plugins/planning/src/shared/workbench.ts: ';
  const rd = 'plugins/rd/src/shared/shell-domain.ts: ';
  const original = new Set([
    planning + 'duplicate MCP setting mcp-credentials /planning/settings/mcp-credentials',
    ...Array.from({ length: 12 }, (_, i) => planning + 'missing shell route alias legacyPaths /legacy-' + (i + 1)),
    rd + 'duplicate MCP setting mcp /plm/settings/mcp',
    rd + 'reserved setting label 工作台管理 admin /plm/admin',
  ]);
  for (const item of shellBoundariesBaseline) assert.ok(original.delete(item), item);
  assert.deepEqual(checkShellBoundaries(), []);
  assert.deepEqual(checkShellBoundaries(undefined, []), shellBoundariesBaseline);
});

test('the four repaired routes are covered by the real catalog', () => {
  const catalog = readFileSync(new URL('../plugins/workbench-shell/src/shared/catalog.ts', import.meta.url), 'utf8');
  const aliases = shellAliases(catalog);
  for (const route of ['hub-workbench', 'overview', 'ontology-workbench', 'insights-workbench']) {
    assert.ok(aliases.has(route), route);
  }
});

test('a stale entry must be removed even if other violations are still present', () => {
  const stale = file + ': missing shell route alias legacyPaths /retired';
  assert.deepEqual(checkShellBoundaries(undefined, [...shellBoundariesBaseline, stale]),
    ['remove stale shell boundary baseline: ' + stale]);
});

test('each reserved MCP key and each path boundary is blocked independently', () => {
  for (const key of ['mcp', 'mcp-access', 'mcp-credentials']) {
    const issues = scan(`register({ settings: [{ key: '${key}', path: '/tools' }] })`);
    assert.deepEqual(issues, [`${file}: duplicate MCP setting ${key} /tools`]);
  }
  for (const path of ['mcp', '/x/mCp', '/x/MCP-access', '/mcp/tools', '/mcp?tab=one', '/mcp#keys']) {
    assert.deepEqual(scan(`const domain = { "settings": [{ key: 'other', path: '${path}' }] }`),
      [`${file}: duplicate MCP setting other ${path}`]);
  }
});

test('settings resolve typed constants, shorthand, spread, templates and local bindings without running code', () => {
  const issues = scan([
    "throw Error('source must never execute');",
    "const prefix: string = '/demo';",
    "const link = { path: `${prefix}/mcp`, key: 'link' } as const;",
    "function registration() {",
    "  const title = '工作台' + '管理';",
    "  const group = [{ key: 'admin', label: title, path: prefix + '/admin' }];",
    "  const settings = Object.freeze([{ ...link }, ...group, link]);",
    "  return { settings };",
    "}",
  ].join('\n'));
  assert.deepEqual(issues, [
    file + ': duplicate MCP setting link /demo/mcp',
    file + ': reserved setting label 工作台管理 admin /demo/admin',
    file + ': duplicate MCP setting link /demo/mcp',
  ]);
});

test('ignore comments, quoted examples, menus, unrelated nested fields and safe sibling paths', () => {
  assert.deepEqual(scan(`
    /* { settings: [{ key: 'mcp' }] } */
    // { basePath: '/old' }
    const example = "settings: [{ label: '工作台管理' }]";
    const domain = {
      menus: [{ label: '工作台管理', key: 'mcp' }],
      settings: [
        { key: 'mcpx', label: '本台配置', path: '/demo/mcpx', meta: { key: 'mcp' } },
        { key: 'access', label: '只读数据与 MCP 接入', path: '/demo/other-mcp' },
      ]
    };
  `), []);
});

test('basePath and every legacyPaths segment use catalog keys, not alias values or sibling prefixes', () => {
  const catalog = `
    const KNOWN_DOMAIN_ROUTE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
      demo: 'id', 'old-demo': 'id', 'old-extra': 'id',
      // 'retired': 'id',
    });
    function workbenchScope(location) {
      if (pathWithin(location, '/older')) return 'id';
    }
  `;
  const registration = `
    const ROUTES = { root: '/demo/detail' } as const;
    const previous = ['/old-demo?x=1', '/older#one'];
    const legacyPaths = [...previous, '/old/page', '/retired', '/id'];
    register({ basePath: ROUTES.root, legacyPaths });
  `;
  assert.deepEqual(scan(registration, catalog), ['old', 'retired', 'id'].map(route =>
    file + ': missing shell route alias legacyPaths /' + route));
  assert.deepEqual(scan(registration, catalog.replace("demo: 'id'", "other: 'id'")).slice(0, 1),
    [file + ': missing shell route alias basePath /demo']);
});

test('resolve local JSON redirect keys without following arbitrary imports', () => {
  const issues = checkShellSource(file, `
    import config from './defaults.json';
    import ignored from '../../outside.json';
    const redirects: Record<string, string> = config.redirects;
    const legacyPaths = Object.keys(redirects);
    register({ basePath: '/demo', legacyPaths });
  `, new Set(['demo', 'old']), name => {
    assert.equal(name, './defaults.json');
    return { redirects: { '/old': '', '/unknown/one': '/target' } };
  });
  assert.deepEqual(issues, [file + ': missing shell route alias legacyPaths /unknown']);
});

test('invalid and cyclic constants cannot crash the scan or hide adjacent violations', () => {
  assert.deepEqual(scan(`
    const A = B;
    const B = A;
    const routes = [...routes, '/missing'];
    const broken = Object.keys(unknown);
    const list = [null, A, ...broken, { key: 'mcp', path: A }];
    register({ basePath: A, legacyPaths: routes, settings: list });
  `), [
    file + ': missing shell route alias legacyPaths /missing',
    file + ': duplicate MCP setting mcp',
  ]);
});
