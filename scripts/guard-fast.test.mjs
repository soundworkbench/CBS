import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSource, checkUiStandardsDoc, csTokenBaseline, guard, uiGuardBaseline, wheelBaseline } from './guard-fast.mjs';
import { checkUiDriftFile, checkUiDriftRepo } from './check-ui-drift.mjs';
import { auditBundle, budget, ui } from '../packages/workbench-kit/runtime.mjs';

const file = 'plugins/rd/src/Page.tsx';
const crmSchema = 'plugins/crm/src/server/collections.ts';

test('current repository passes the guard with at most eight legacy tables and one Select stylesheet', () => {
  const tables = Object.values(wheelBaseline.tables).flatMap(entries => Object.keys(entries));
  assert.ok(tables.length <= 8);
  assert.equal(new Set(tables).size, tables.length);
  assert.ok(wheelBaseline.selectCss.length <= 1);
  for (const path of wheelBaseline.selectCss) assert.equal(path, 'plugins/rd/src/client/styles/select.css');
  assert.doesNotThrow(() => guard());
});

for (const name of ['crm_audit_logs', 'crm_allowlist', 'crm_mcp_api_keys']) {
  test('new plugin cannot declare ' + name + ' via SQL or collection metadata', () => {
    for (const [path, source] of [
      [crmSchema, 'db.query(`CREATE TABLE IF NOT EXISTS "' + name + '" (id int)`)'],
      [crmSchema, "defineCollection({ name: '" + name + "', fields: [] })"],
      [crmSchema, 'export default { "tableName": `' + name + '` }'],
      ['plugins/crm/src/server/schema.sql', 'create table\n public.`' + name + '` (id int)'],
      ['plugins/crm/src/server/schema.json', JSON.stringify({ name })],
    ]) {
      const hits = checkSource(path, source);
      assert.equal(hits.length, 1, source);
      assert.ok(hits[0].includes(name));
      assert.match(hits[0], /workbench-shell.*sw_governance_audit_logs.*sw_mcp_api_keys.*NocoBase 原生角色权限/);
    }
  });
}

test('legacy table allowances apply only to their original file, name and declaration count', () => {
  const owner = 'plugins/rd/src/server/access-control/collections.ts';
  const existing = "defineCollection({ name: 'rd_access_audit_logs' });";
  assert.deepEqual(checkSource(owner, existing), []);
  assert.deepEqual(checkSource(owner, ''), []);
  assert.match(checkSource(owner, existing.repeat(3))[0], /rd_access_audit_logs/);
  assert.match(checkSource(owner, "db.query('CREATE TABLE rd_extra_audit_logs (id int)')")[0], /rd_extra_audit_logs/);
  for (const path of [crmSchema, 'plugins/rd/src/server/other.ts']) {
    assert.match(checkSource(path, existing)[0], /rd_access_audit_logs/);
  }
});

test('shared infrastructure, tests and references are outside the private table rule', () => {
  for (const path of ['plugins/workbench-shell/src/schema.ts', 'plugins/ontology-core/src/schema.ts',
    'plugins/crm/src/__tests__/schema.ts', 'plugins/crm/src/schema.test.ts', 'plugins/crm/src/schema.spec.ts',
    'packages/kit/src/schema.ts']) {
    assert.deepEqual(checkSource(path, "defineCollection({ name: 'crm_allowlist' })"), []);
  }
  assert.deepEqual(checkSource(crmSchema, `
    // CREATE TABLE crm_audit_logs (id int)
    function lookup(name: 'crm_mcp_api_keys') { return db.getCollection('crm_allowlist'); }
    db.query('SELECT * FROM crm_audit_logs');
    defineCollection({ name: 'crm_audit_logs_archive' });
  `), []);
});

test('private Select styles are restricted by filename and exact legacy path', () => {
  for (const path of ['plugins/crm/src/client/styles/select.css', 'plugins/crm/src/MultiSelect.module.css',
    'plugins/rd/src/client/styles/custom-select.css', 'plugins/rd/src/other/select.css']) {
    assert.match(checkSource(path, '')[0], /@soundworkbench\/workbench-kit Select/);
  }
  assert.deepEqual(checkSource('plugins/rd/src/client/styles/select.css', ''), []);
  assert.deepEqual(checkSource('plugins/crm/src/client/select/base.css', ''), []);
});

for (const [rule, bad, good] of [
  ['hex-color', 'const c = "#a1b2c3"', 'const c = "var(--accent)"'],
  ['native-select', 'const x = <select multiple />', 'const x = <Select />'],
  ['submenu-icon', 'const x = {children: [{title: "x", icon: Star}]}', 'const x = {icon: Star, children: [{title: "x"}]}'],
  ['submenu-icon', 'const x = <SubMenu icon={Star} />', 'const x = <SubMenu />'],
  ['page-layout', 'const x = <><WorkbenchPageHeader/><WorkbenchPageHeader/></>', 'const x = <WorkbenchPageHeader />'],
  ['page-layout', 'const x = <LegacySidebar />', 'const x = <aside aria-label="Details" />'],
  ['privacy/email', 'const x = "user' + '@private.' + 'invalid"', 'const x = "user@example.org"'],
]) test(rule + ' rejects ' + bad.slice(0, 10) + ' and accepts safe counterpart', () => {
  assert.deepEqual(checkSource(file, bad), [rule]);
  assert.deepEqual(checkSource(file, good), []);
});
test('color exceptions and scratch paths are narrow', () => {
  assert.deepEqual(checkSource('packages/kit/src/theme.ts', '"#fff"'), []);
  assert.deepEqual(checkSource(file, '"#fff" // guard-allow-color: fixed vendor logo'), []);
  assert.deepEqual(checkSource(file, '"#fff" // guard-allow-color: logo\n"#aaa"'), ['hex-color']);
  for (const dir of ['.autoloop-run', '.npm-cache']) assert.deepEqual(checkSource(dir + '/' + file, '<select/>'), []);
});
test('consumer input paths cannot hide in pnpm folders or use relative kit sources', () => {
  for (const input of ['../../node_modules/.pnpm/react/node_modules/react/index.js',
    '../../packages/workbench-kit/src/sidebar.tsx', 'node_modules/lucide-react/a.js',
    'node_modules/@radix-ui/react-menu/dist/index.js', 'node_modules/ag-grid-react/index.js',
    'node_modules/occt-import-js/dist/occt-import-js.js']) {
    assert.deepEqual(auditBundle('rd', { inputs: { [input]: {} } }, 42), ['embedded-runtime']);
  }
  assert.deepEqual(auditBundle('workbench-shell', { inputs: { 'node_modules/lucide-react/a.js': {} } }, 42, 'shell'), []);
  assert.equal(ui.length, new Set(ui).size);
});
test('byte boundary is inclusive and missing measurements fail', () => {
  assert.deepEqual(auditBundle('hub', { inputs: {} }, budget.default), []);
  for (const bytes of [budget.default + 1, NaN]) assert.deepEqual(auditBundle('hub', { inputs: {} }, bytes), ['bundle-budget']);
});
test('legacy --cs-* token ratchet blocks zero-tolerance zones and any new or increased usage', () => {
  for (const zeroFile of [
    'packages/workbench-kit/src/theme.css',
    'plugins/workbench-shell/src/client/styles.css',
    'plugins/hub/src/client/HubPage.tsx',
    'plugins/insights/src/client/styles.css',
    'plugins/planning/src/client/styles.css',
  ]) {
    assert.deepEqual(checkSource(zeroFile, 'color: var(--cs-text);'), ['legacy-cs-token']);
    assert.deepEqual(checkSource(zeroFile, 'color: var(--foreground);'), []);
  }
  assert.deepEqual(checkSource('plugins/rd/src/client/NewComponent.tsx', 'color: var(--cs-brand);'), ['legacy-cs-token']);
  assert.deepEqual(checkSource('plugins/rd/src/client/styles/base.theme.ts', 'a { color: var(--cs-text); }', {
    'plugins/rd/src/client/styles/base.theme.ts': 1,
  }), []);
  assert.deepEqual(checkSource('plugins/rd/src/client/styles/base.theme.ts', 'a { color: var(--cs-text); border: 1px solid var(--cs-border); }', {
    'plugins/rd/src/client/styles/base.theme.ts': 1,
  }), ['legacy-cs-token']);
  for (const baselined of Object.keys(csTokenBaseline)) {
    assert.equal(/^(?:packages\/workbench-kit|plugins\/workbench-shell|plugins\/hub|plugins\/insights|plugins\/planning)\//.test(baselined), false);
  }
});
test('ui-standards policy doc and enterprise grid/chart prohibition are enforced', () => {
  assert.deepEqual(checkUiStandardsDoc(), []);
  assert.deepEqual(checkSource(file, "import 'ag-grid-enterprise';"), ['ui-standards/enterprise-grid-chart']);
  assert.deepEqual(checkSource(file, "import { AgCharts } from 'ag-charts-enterprise';"), ['ui-standards/enterprise-grid-chart']);
  assert.deepEqual(checkSource(file, "import { WorkbenchGrid } from '@soundworkbench/workbench-kit';"), []);
});

test('wave 1 guard rules block attachShadow, undeclared --sw-chart-*, bare <table>, fake sw-data-table, tailwind hex and micro fonts', () => {
  const newBiz = 'plugins/hub/src/client/NewWidget.tsx';
  const kitFile = 'packages/workbench-kit/src/NewChart.tsx';

  // Rule a: attachShadow in business plugins
  assert.deepEqual(checkSource(newBiz, 'const r = el.attachShadow({ mode: "open" });'), ['ui-standards/attach-shadow']);
  assert.deepEqual(checkSource(newBiz, 'const r = el.querySelector(".card");'), []);

  // Rule b: --sw-chart-* is strictly zero-tolerance (no ratchet)
  assert.deepEqual(checkSource(newBiz, 'color: var(--sw-chart-1);'), ['ui-standards/undeclared-sw-chart-token']);
  assert.deepEqual(checkSource(kitFile, 'style.getPropertyValue("--sw-chart-2")'), ['ui-standards/undeclared-sw-chart-token']);
  assert.deepEqual(checkSource(kitFile, 'color: var(--chart-1);'), []);

  // Rule c: raw <table> and fake className="sw-data-table" in business plugins
  assert.deepEqual(checkSource(newBiz, 'export const X = () => <table><tbody><tr/></tbody></table>;'), ['ui-standards/raw-table']);
  assert.deepEqual(checkSource(newBiz, 'export const X = () => <div className="sw-data-table" />;'), ['ui-standards/fake-sw-data-table']);
  assert.deepEqual(checkSource(newBiz, 'export const X = () => <WorkbenchDataTable label="List" data={[]} columns={[]} />;'), []);
  // workbench-kit itself owns Table and WorkbenchDataTable primitives
  assert.deepEqual(checkSource('packages/workbench-kit/src/table.tsx', 'export const T = () => <div className="sw-data-table"><table /></div>;'), []);

  // Rule d: Tailwind arbitrary hex color classes & micro font sizes (zero-tolerance locked in repo)
  const twHexHits = checkSource(newBiz, 'const cls = "bg-[#ff00aa]"; // guard-allow-color: test');
  assert.deepEqual(twHexHits, ['ui-standards/tailwind-hex-color']);
  assert.deepEqual(checkSource(newBiz, 'const cls = "ring-[#123] border-[#abc] text-[#000]"; // guard-allow-color: test'), ['ui-standards/tailwind-hex-color']);
  assert.deepEqual(checkSource(newBiz, 'const cls = "bg-(--hub-solid) text-primary border-border";'), []);

  for (const badFont of ['text-[9px]', 'text-[10px]', 'text-[10.5px]', 'text-[11px]', 'text-[11.5px]']) {
    assert.deepEqual(checkSource(newBiz, `const cls = "${badFont}";`), ['ui-standards/tailwind-micro-font']);
  }
  assert.deepEqual(checkSource(newBiz, 'const cls = "text-xs text-sm text-[12px]";'), []);
});

test('wave 1 ratchet baselines enforce monotonic decrease (block increases, allow decreases)', () => {
  const target = 'plugins/insights/src/client/LegacyView.tsx';
  const customBaseline = {
    attachShadow: { [target]: 1 },
    rawTable: { [target]: 2 },
    fakeSwDataTable: { [target]: 1 },
    tailwindHexColor: { [target]: 1 },
    tailwindMicroFont: { [target]: 1 },
  };

  // Equal or lower counts pass
  assert.deepEqual(checkSource(target, 'el.attachShadow({ mode: "open" });', csTokenBaseline, customBaseline), []);
  assert.deepEqual(checkSource(target, 'const ok = 1;', csTokenBaseline, customBaseline), []);
  assert.deepEqual(checkSource(target, '<table /><table />', csTokenBaseline, customBaseline), []);
  assert.deepEqual(checkSource(target, '<table />', csTokenBaseline, customBaseline), []);
  assert.deepEqual(checkSource(target, '<div className="sw-data-table" />', csTokenBaseline, customBaseline), []);
  assert.deepEqual(checkSource(target, 'const a = "bg-[#112233]"; // guard-allow-color: legacy', csTokenBaseline, customBaseline), []);
  assert.deepEqual(checkSource(target, 'const a = "text-[10px]";', csTokenBaseline, customBaseline), []);

  // Any increase above baseline fails immediately
  assert.deepEqual(
    checkSource(target, 'a.attachShadow({ mode: "open" }); b.attachShadow({ mode: "open" });', csTokenBaseline, customBaseline),
    ['ui-standards/attach-shadow'],
  );
  assert.deepEqual(
    checkSource(target, '<table /><table /><table />', csTokenBaseline, customBaseline),
    ['ui-standards/raw-table'],
  );
  assert.deepEqual(
    checkSource(target, '<div className="sw-data-table" /><div className="sw-data-table" />', csTokenBaseline, customBaseline),
    ['ui-standards/fake-sw-data-table'],
  );
  assert.deepEqual(
    checkSource(target, 'const a = "bg-[#112233] text-[#445566]"; // guard-allow-color: legacy', csTokenBaseline, customBaseline),
    ['ui-standards/tailwind-hex-color'],
  );
  assert.deepEqual(
    checkSource(target, 'const a = "text-[10px] text-[11px]";', csTokenBaseline, customBaseline),
    ['ui-standards/tailwind-micro-font'],
  );

  // Committed baseline keeps zero-inventory rules strictly locked
  assert.equal(uiGuardBaseline.attachShadow, undefined);
  assert.equal(uiGuardBaseline.tailwindHexColor, undefined);
  assert.equal(uiGuardBaseline.tailwindMicroFont, undefined);
  assert.equal(uiGuardBaseline.swChart, undefined);

  // Wave 2 tightened ratchet ceilings (monotonically non-increasing)
  const sumValues = (map) => Object.values(map ?? {}).reduce((acc, n) => acc + n, 0);
  assert.ok(sumValues(uiGuardBaseline.fakeSwDataTable) <= 1, 'fakeSwDataTable ratchet must not exceed 1');
  assert.ok(sumValues(uiGuardBaseline.rawTable) <= 29, 'rawTable ratchet must not exceed 29');
  assert.ok(sumValues(csTokenBaseline) <= 464, 'csTokenBaseline ratchet must not exceed 464');
});

test('PageHeader alias from workbench-kit passes page-layout while legacy PageHeader and duplicate headers fail', () => {
  const kitAlias = 'import { PageHeader } from "@soundworkbench/workbench-kit";\nexport const V = () => <PageHeader title="OK" />;';
  const dupAlias = 'import { PageHeader } from "@soundworkbench/workbench-kit";\nexport const V = () => <><PageHeader title="A" /><PageHeader title="B" /></>;';
  const legacy = 'import { PageHeader } from "antd";\nexport const V = () => <PageHeader title="Legacy" />;';

  assert.deepEqual(checkSource(file, kitAlias), []);
  assert.deepEqual(checkSource(file, dupAlias), ['page-layout']);
  assert.deepEqual(checkSource(file, legacy), ['page-layout']);
});

test('UI anti-drift gate catches bare <select>, dashed borders, thick left accents, status dots, and missing WorkbenchPage', () => {
  assert.deepEqual(checkUiDriftRepo(), []);
  assert.equal(
    checkUiDriftFile('plugins/hub/src/client/SampleView.tsx', 'export const SampleView = () => <select />;')[0]?.rule,
    'ui-drift/bare-select',
  );
  assert.equal(
    checkUiDriftFile('plugins/hub/src/client/styles.css', '.x { border: 1px dashed var(--border); }')[0]?.rule,
    'ui-drift/dashed-border',
  );
  assert.equal(
    checkUiDriftFile('plugins/hub/src/client/styles.css', '.card { border-left: 4px solid var(--primary); }')[0]?.rule,
    'ui-drift/card-left-accent',
  );
  assert.equal(
    checkUiDriftFile('plugins/hub/src/client/Pill.tsx', 'export const P = () => <StatusPill tone="ok" dot>OK</StatusPill>;')[0]?.rule,
    'ui-drift/status-pill-dot',
  );
  assert.equal(
    checkUiDriftFile('plugins/hub/src/client/BrandNewPage.tsx', 'export const BrandNewPage = () => <div />;')[0]?.rule,
    'ui-drift/missing-workbench-page',
  );
});
