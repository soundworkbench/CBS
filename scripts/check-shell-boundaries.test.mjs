import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { checkShellBoundaries, shellBoundariesBaseline } from './check-shell-boundaries.mjs';

const domain = 'plugins/sample/src/shared/domain.ts';
const catalog = 'plugins/workbench-shell/src/shared/catalog.ts';
const empty = { mcpSettings: [], managementLabels: [], routeGaps: {} };
const scope = String.raw`
  export function workbenchScope(location: string) {
    return /^\/(primary|old-name)(?:[/?#]|$)/.exec(location)?.[1];
  }
`;

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'shell-boundaries-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  function write(file, text) {
    const target = join(root, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  write(catalog, scope);
  return { write, check: (baseline = empty) => checkShellBoundaries(root, baseline) };
}

test('the committed exceptions can shrink only and must still be present', () => {
  const rd = 'plugins/rd/src/shared/shell-domain.ts';
  const planning = 'plugins/planning/src/shared/workbench.ts';
  const gaps = {
    'plugins/hub/src/shared/shell-registration.ts': ['hub-workbench', 'overview'],
    'plugins/insights/src/shared/workbench-registration.ts': ['insights-workbench'],
    'plugins/ontology-core/src/shell-registration.ts': ['ontology-workbench'],
    [planning]: Array.from({ length: 12 }, (_, i) => 'legacy-' + (i + 1)),
  };
  const { mcpSettings, managementLabels, routeGaps } = shellBoundariesBaseline;
  for (const file of mcpSettings) assert.ok([rd, planning].includes(file), file);
  for (const file of managementLabels) assert.equal(file, rd);
  for (const [file, routes] of Object.entries(routeGaps)) {
    assert.ok(routes.length > 0);
    for (const route of routes) assert.ok(gaps[file]?.includes(route), file + ': ' + route);
  }
  assert.deepEqual(checkShellBoundaries(), []);
});

test('each forbidden key or path counts once per setting, including static references', t => {
  const { write, check } = fixture(t);
  write(domain, `
    const root = '/primary';
    const bad = { key: 'mcp', path: root + '/mcp' };
    const extras = [{ "key": "mcp-access" }, { key: 'mcp-credentials' }] as const;
    const settings = [bad, ...extras, { path: root + '/MCP-guide' },
      { path: 'mcp' }, { path: '/x/mcp/one' }, { path: '/mcp?view=1' }, { path: '/mcp#start' }];
    export const registration = { settings };
  `);
  const errors = check();
  assert.equal(errors.length, 8);
  for (const error of errors) assert.ok(error.startsWith(domain + ': mcp-settings'));
});

test('settings labels and paths are independent, including quoted keys and nested fields', t => {
  const { write, check } = fixture(t);
  write(domain, `
    const config = { "settings": [
      { roles: ['sample', 'other'], 'label': "工作台管理", path: '/mcp' },
      { label: '本台配置', path: '/mcp2' },
      { label: '工作台管理中心', path: '/prefix-mcp' },
    ] };
  `);
  const errors = check();
  assert.equal(errors.length, 2);
  assert.match(errors[0], /mcp-settings/);
  assert.match(errors[1], /management-label.*本台配置/);
});

test('shell, tests, comments, example strings, menus and sibling fields are excluded', t => {
  const { write, check } = fixture(t);
  const bad = "const x = { basePath: '/missing', settings: [{ key: 'mcp', label: '工作台管理' }] };";
  for (const file of ['plugins/workbench-shell/src/shared/entry.ts', 'plugins/sample/src/__tests__/a.ts',
    'plugins/sample/src/tests/a.tsx', 'plugins/sample/src/shared/a.spec.mjs',
    'plugins/sample/src/shared/a.test.ts', 'plugins/sample/other.ts']) write(file, bad);
  write(domain, `// ${bad}
    /* ${bad} */
    const example = "${bad}";
    const registration = { settings: [{ label: 'MCP', path: '/tools/mcpro' }],
      menus: [{ path: '/mcp', label: '工作台管理' }], key: 'mcp-access' };
  `);
  assert.deepEqual(check(), []);
});

test('a baseline exempts one entry per file and rule and cannot hide increases or moves', t => {
  const { write, check } = fixture(t);
  const baseline = { ...empty, mcpSettings: [domain], managementLabels: [domain] };
  const bad = "{ key: 'mcp', label: '工作台管理' }";
  write(domain, 'const x = { settings: [' + bad + '] };');
  assert.deepEqual(check(baseline), []);
  write(domain, 'const x = { settings: [' + bad + ', ' + bad + '] };');
  assert.equal(check(baseline).length, 2);
  write(domain, 'const x = { settings: [] };');
  const stale = check(baseline);
  assert.equal(stale.length, 2);
  for (const error of stale) assert.match(error, /remove stale/);
  write('plugins/other/src/domain.js', 'const x = { settings: [' + bad + '] };');
  assert.equal(check(baseline).length, 4);
  assert.match(check({ ...empty, mcpSettings: [domain, domain] })[0], /duplicate/);
});

test('scope coverage comes from route alternatives, not arbitrary strings or other functions', t => {
  const { write, check } = fixture(t);
  write(catalog, scope + String.raw`
    // const KNOWN_DOMAIN_ROUTE_ALIASES = { missing: 'primary' };
    function other() { return /^\/(missing|new-name)/.test(location); }
    const example = '/new-name';
  `);
  write(domain, `
    const ROUTES = { root: '/new-name/start' } as const;
    const previous = ['/old-name/detail', '/primary?x', '/missing#hash', '/missing/again'];
    const config = { basePath: ROUTES.root, legacyPaths: previous };
  `);
  const errors = check();
  assert.equal(errors.length, 2);
  assert.match(errors[0], /route-gap \/new-name/);
  assert.match(errors[1], /route-gap \/missing/);
});

test('concrete registrations cannot silently drop unresolved routes, while schemas are ignored', t => {
  const { write, check } = fixture(t);
  write(domain, `
    const schema = z.object({ id: identifier, basePath: route, legacyPaths: z.array(route) });
    const root = '/primary';
    const valid = { id: 'first', basePath: \`\${root}/home\` };
    const invalid = { id: 'second', basePath: importedPath, legacyPaths: ['/primary', ...unknown] };
  `);
  const errors = check();
  assert.equal(errors.length, 2);
  assert.match(errors[0], /cannot statically resolve basePath/);
  assert.match(errors[1], /cannot statically resolve legacyPaths/);
});

test('alias tables cover only declared keys, including frozen records and map entries', t => {
  const { write, check } = fixture(t);
  write(domain, "const domain = { basePath: '/plm', legacyPaths: ['/rd-workbench'] };");
  for (const form of [
    "Object.freeze({ plm: 'rd', 'rd-workbench': 'rd' })",
    "new Map([['plm', 'rd'], ['rd-workbench', 'rd']])",
    "['/plm', 'rd-workbench'] as const",
  ]) {
    write(catalog, 'export const KNOWN_DOMAIN_ROUTE_ALIASES = ' + form + ';');
    assert.deepEqual(check(), [], form);
  }
  write(catalog, "const KNOWN_DOMAIN_ROUTE_ALIASES = { other: 'plm' };");
  assert.equal(check().length, 2);
});

test('redirect keys are legacy segments and resolving even one gap makes its exception stale', t => {
  const { write, check } = fixture(t);
  write('plugins/sample/src/shared/default-organization.json', JSON.stringify({
    redirects: { '/one/start': '/target', '/two': '/target' },
  }));
  write(domain, `
    import config from './default-organization.json';
    const redirects: Record<string, string> = config.redirects;
    const legacyPaths = Object.keys(redirects);
    const basePath = '/primary';
    export const domain = { basePath, legacyPaths };
  `);
  const baseline = { ...empty, routeGaps: { [domain]: ['one', 'two'] } };
  assert.deepEqual(check(baseline), []);
  write(catalog, scope + "const KNOWN_DOMAIN_ROUTE_ALIASES = { one: 'primary' };");
  const errors = check(baseline);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /remove stale.*route-gap \/one/);
  assert.deepEqual(check({ ...empty, routeGaps: { [domain]: ['two'] } }), []);
  write(domain, 'export const domain = {};');
  assert.equal(check(baseline).length, 2);
});
