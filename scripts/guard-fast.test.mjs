import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkSource, checkUiStandardsDoc, csTokenBaseline, guard, listRendererLines, scanGuardSources, staleBaselineErrors, staleTableMicroPills, staleUiCounts, tableMicroPills, uiGuardBaseline, wheelBaseline } from './guard-fast.mjs';
import { cbsBaseline, cbsFindings, checkCbsGovernance } from './cbs-governance.mjs';
import { checkUiDriftFile, checkUiDriftRepo } from './check-ui-drift.mjs';
import { limits } from './plugin-archive.mjs';
import { auditBundle, budget, ui } from '../packages/workbench-kit/runtime.mjs';

const file = 'plugins/plm/src/Page.tsx';
const crmSchema = 'plugins/crm/src/server/collections.ts';

function cacheFixture(t) {
  const repoRoot = mkdtempSync(join(tmpdir(), 'guard-cache-'));
  t.after(() => rmSync(repoRoot, { recursive: true, force: true }));
  const path = join(repoRoot, 'cache.json');
  function write(name, text) {
    const target = join(repoRoot, name);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  write('scripts/guard-fast.mjs', '// guard');
  write('scripts/cbs-governance.mjs', '// rule');
  write('scripts/ui-guard-baseline.json', '{}');
  const scan = (files, options) => scanGuardSources(files, { repoRoot, path, ci: '', args: [], ...options });
  return { write, scan, path, repoRoot };
}

test('cached results preserve every source and UI finding, order, path and content', t => {
  const { write, scan, path, repoRoot } = cacheFixture(t);
  const panel = 'plugins/crm/src/client/Sample.tsx';
  const text = 'export const fixture = <select style={{color:"#abc"}} />;';
  write(panel, text);
  write(crmSchema, "defineCollection({ name: 'crm_allowlist' })");
  const files = ['? ' + panel, 'H ' + crmSchema];
  const cold = scan(files, { args: ['--no-cache'] });
  assert.deepEqual(cold.errors.slice(0, 2), [panel + ': hex-color', panel + ': native-select']);
  assert.match(cold.errors.at(-1), /wheel-reinvention\/table/);
  assert.match(cold.drift[0], /ui-drift\/bare-select/);
  assert.deepEqual(scan(files), cold);
  assert.deepEqual(scan(files), { ...cold, hits: 2 });
  assert.ok(!readFileSync(path, 'utf8').includes('export const fixture'));
  for (const options of [{ ci: 'true' }, { args: ['--no-cache'] }]) {
    // An attempt to read or write this directory as a cache file would throw.
    assert.deepEqual(scan(files, { ...options, path: repoRoot }), cold);
    assert.deepEqual(scan(files, options), cold);
  }
  write('example.txt', text);
  write(panel, 'export const fixture = <Select />;');
  files.push('H example.txt');
  const changed = scan(files);
  assert.deepEqual(changed, { errors: cold.errors.slice(-1), drift: [], hits: 1 });
  assert.deepEqual(scan(files), { ...changed, hits: 3 });
  assert.deepEqual(scan(files, { ci: 'true' }), { ...changed, hits: 0 });
});

test('changing a script, baseline or chart token declaration invalidates all entries', t => {
  const { write, scan, path } = cacheFixture(t);
  const files = ['H first.txt', '? second.txt'];
  write('first.txt', 'first');
  write('second.txt', 'second');
  assert.equal(scan(files).hits, 0);
  for (const input of ['scripts/guard-fast.mjs', 'scripts/cbs-governance.mjs', 'scripts/ui-guard-baseline.json',
    'scripts/ui-drift-baseline.json', 'packages/workbench-kit/src/theme.css']) {
    assert.equal(scan(files).hits, 2);
    write(input, '{ "changed": true }');
    assert.equal(scan(files).hits, 0, input);
  }
  const data = JSON.parse(readFileSync(path, 'utf8'));
  data.entries['first.txt'].rules.push('unexpected');
  writeFileSync(path, JSON.stringify(data));
  assert.deepEqual(scan(files), { errors: [], drift: [], hits: 0 });
});

test('only unreadable untracked dot files tolerate access denial, even on a warm cache', t => {
  const { write, scan } = cacheFixture(t);
  const files = ['? .bash_profile', 'H ' + file];
  write('.bash_profile', 'placeholder');
  write(file, '<select />');
  const cold = scan(files);
  assert.deepEqual(cold.errors, [file + ': native-select']);
  const denied = Object.assign(new Error('denied'), { code: 'EACCES' });
  const read = path => {
    if (path.endsWith('.bash_profile') || path.endsWith('ordinary.txt')) throw denied;
    return readFileSync(path);
  };
  assert.deepEqual(scan(files, { read }), { ...cold, hits: 1 });
  assert.deepEqual(scan(files, { read, ci: 'true' }), cold);
  for (const tagged of ['H .bash_profile', '? ordinary.txt', 'H ordinary.txt']) {
    assert.throws(() => scan([tagged], { read }), denied);
  }
  const failure = Object.assign(new Error('read failure'), { code: 'EIO' });
  assert.throws(() => scan(files, { read: () => { throw failure; } }), failure);
});

test('current repository passes the guard with at most eight legacy tables and one Select stylesheet', () => {
  const tables = Object.values(wheelBaseline.tables).flatMap(entries => Object.keys(entries));
  assert.ok(tables.length <= 8);
  assert.equal(new Set(tables).size, tables.length);
  assert.ok(wheelBaseline.selectCss.length <= 1);
  for (const path of wheelBaseline.selectCss) assert.equal(path, 'plugins/plm/src/client/styles/select.css');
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
  const owner = 'plugins/plm/src/server/access-control/collections.ts';
  const existing = "defineCollection({ name: 'rd_access_audit_logs' });";
  assert.deepEqual(checkSource(owner, existing), []);
  assert.deepEqual(checkSource(owner, ''), []);
  assert.match(checkSource(owner, existing.repeat(3))[0], /rd_access_audit_logs/);
  assert.match(checkSource(owner, "db.query('CREATE TABLE rd_extra_audit_logs (id int)')")[0], /rd_extra_audit_logs/);
  for (const path of [crmSchema, 'plugins/plm/src/server/other.ts']) {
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
    'plugins/plm/src/client/styles/custom-select.css', 'plugins/plm/src/other/select.css']) {
    assert.match(checkSource(path, '')[0], /@soundworkbench\/workbench-kit Select/);
  }
  assert.deepEqual(checkSource('plugins/plm/src/client/styles/select.css', ''), []);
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
test('legacy shell archive entry is limited to 1024 KiB', () => {
  assert.equal(limits.legacyShell, 1024 * 1024);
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
  assert.deepEqual(checkSource('plugins/plm/src/client/NewComponent.tsx', 'color: var(--cs-brand);'), ['legacy-cs-token']);
  assert.deepEqual(checkSource('plugins/plm/src/client/styles/base.theme.ts', 'a { color: var(--cs-text); }', {
    'plugins/plm/src/client/styles/base.theme.ts': 1,
  }), []);
  assert.deepEqual(checkSource('plugins/plm/src/client/styles/base.theme.ts', 'a { color: var(--cs-text); border: 1px solid var(--cs-border); }', {
    'plugins/plm/src/client/styles/base.theme.ts': 1,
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
  assert.deepEqual(checkSource(newBiz, 'export const X = () => <WorkbenchDataTable label="List" data={[]} columns={[]} />;'), ['ui-standards/legacy-jsx-table']);
  assert.deepEqual(checkSource(newBiz, 'export const X = () => <CollectionView label="List" items={[]} columns={[]} />;'), []);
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
  assert.equal(sumValues(uiGuardBaseline.fakeSwDataTable), 0);
  assert.equal(sumValues(uiGuardBaseline.rawTable), 0);
  assert.ok(sumValues(csTokenBaseline) <= 405, 'csTokenBaseline ratchet must not exceed 405');
  const tables = Object.entries(uiGuardBaseline.legacyJsxTable);
  assert.ok(tables.length <= 48 && sumValues(uiGuardBaseline.legacyJsxTable) <= 59);
  assert.ok(tables.every(([, count]) => Number.isSafeInteger(count) && count > 0));
});

test('legacy JSX tables count opening tags only, even beside shared views', () => {
  const path = 'plugins/crm/src/client/Legacy.tsx';
  const fixture = { legacyJsxTable: { [path]: 2 } };
  const source = '<><Table><TableBody /></Table><WorkbenchDataTable<Row> /></>';
  const rule = ['ui-standards/legacy-jsx-table'];
  assert.deepEqual(checkSource(path, source), rule);
  assert.deepEqual(checkSource(path, source, {}, fixture), []);
  assert.deepEqual(checkSource(path, '<Table />', {}, fixture), []);
  assert.deepEqual(checkSource(path, source + '; <Table />', {}, fixture), rule);
  assert.deepEqual(checkSource(file, source, {}, fixture), rule);
  assert.deepEqual(checkSource(path, '<><TableCell /><TableHeader /><DataTable /></>; /* <Table/> */ "<Table>"'), []);
  assert.deepEqual(checkSource(path, "import { Table as Grid } from '@soundworkbench/workbench-kit'; <Grid />"), rule);
  assert.deepEqual(checkSource(path, '<Kit.WorkbenchDataTable />'), rule);
  assert.deepEqual(checkSource('packages/workbench-kit/src/table.tsx', source), []);
  const header = "import { CollectionView, DetailDrawer } from '@soundworkbench/workbench-kit';";
  assert.deepEqual(checkSource(path, header + '<><CollectionView /><DetailDrawer /><Table /></>'), rule);
  assert.deepEqual(checkSource(path, header + '<><CollectionView /><DetailDrawer /><table /></>'), ['ui-standards/raw-table']);
  assert.deepEqual(staleUiCounts(() => source, fixture), []);
  assert.match(staleUiCounts(() => '<Table />', fixture)[0], /lower legacyJsxTable for .*Legacy\.tsx to 1/);
});

test('list overrides are blocked across the repository, including conditional branches and spreads', () => {
  for (const source of [
    '<CollectionView renderers={{ list: render }} />',
    '<Kit.CollectionView<Row> renderers={ok ? undefined : { "list": render }} />',
    '<CollectionView renderers={{ ...(ok && { ["list"]: render }) }} />',
    '<CollectionView renderers={({ list } as const)} />',
    'const modes = { list() {} }; <CollectionView renderers={modes} />',
    '<CollectionView {...{ renderers: { list: render } }} />',
    'renderers.list = render', "props.renderers['list'] = render",
  ]) {
    for (const path of [file, 'apps/web/src/Page.tsx', 'packages/demo/src/Page.jsx', 'plugins/workbench-shell/src/client/Page.tsx']) {
      assert.match(checkSource(path, source).join(), /collection-view-list-renderer: line 1/, source);
    }
  }
  assert.deepEqual(checkSource(file, `
    // renderers.list = render
    const example = '<CollectionView renderers={{ list: render }} />';
    const modes = { cards: () => ({ list: 1 }), tree: render };
    const page = <CollectionView renderers={modes} modes={['list']} />;
  `), []);
});

test('only the three PLM list overrides may remain, once per path, with a notice on cleanup', () => {
  const audited = ['components/ProjectsView', 'ipd-ops/RisksView', 'ipd-ops/UnifiedIssuesView']
    .map(name => 'plugins/plm/src/client/' + name + '.tsx');
  const source = '<CollectionView renderers={grouped ? { list: () => grouped } : undefined} />';
  for (const [path, count] of Object.entries(uiGuardBaseline.collectionViewListRenderer)) {
    assert.ok(audited.includes(path), path);
    assert.equal(count, 1);
    assert.deepEqual(checkSource(path, source), []);
    assert.deepEqual(checkSource(path, ''), []);
    assert.match(checkSource(path, source + ';\n' + source).join(), /collection-view-list-renderer: line 2/);
    assert.match(checkSource(path, '<CollectionView renderers={a ? {list: a} : {list: b}} />').join(), /collection-view-list-renderer/);
  }
  const baseline = { collectionViewListRenderer: { [audited[0]]: 1 } };
  assert.deepEqual(listRendererLines(audited[0], source), [1]);
  assert.deepEqual(staleUiCounts(() => source, baseline), []);
  for (const cleaned of ['', undefined, '<CollectionView renderers={{cards}} />']) {
    const stale = staleUiCounts(() => cleaned, baseline);
    assert.match(stale[0], /lower collectionViewListRenderer for .*ProjectsView\.tsx to 0/);
    const notices = [];
    assert.deepEqual(staleBaselineErrors(stale, false, notice => notices.push(notice)), []);
    assert.equal(notices.length, 1);
    assert.deepEqual(staleBaselineErrors(stale, true, assert.fail), stale);
  }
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

const pill = "fontSize: 11, padding: '1px 6px', borderRadius: 4, background: 'var(--muted)'";
const inCell = (style, tag = 'span', body = '{code}') => `<td><${tag} style={{ ${style} }}>${body}</${tag}></td>`;
const pillLines = source => tableMicroPills('plugins/hub/src/client/List.tsx', source).map(hit => hit.line);

test('table cells reject private 11px pills however they are written', () => {
  for (const source of [
    inCell(pill),
    inCell(pill.replace('11', "'11px'").replace('background', 'backgroundColor'), 'div'),
    inCell(pill.replace('fontSize', "'fontSize'").replace('padding', 'paddingInline')),
    `<TableCell>{ready ? <><span style={{ ${pill} }}>就绪</span></> : '—'}</TableCell>`,
    `<TableCell><button><span style={{ ${pill} }}>{name}</span></button></TableCell>`,
    `<td><span style={{ fontSize: 11, padding: 2, borderRadius: 4, ...tone(status) }}>{status}</span></td>`,
    `const chip = { ${pill} } as const; const x = <td><span style={chip}>{code}</span></td>`,
    `import { TableCell as Cell } from '@soundworkbench/workbench-kit'; const x = <Cell><b style={{ ${pill} }}>x</b></Cell>`,
    `const columns = [{ key: 'a', header: 'A', cell: row => <span style={{ ${pill} }}>{row.a}</span> }]`,
    `const columns: Column[] = useMemo(() => [{ key: 'a', label: 'A', render(row) { return <span style={{ ${pill} }}>{row.a}</span> } }], [])`,
    `const x = <CollectionView columns={[{ key: 'a', label: 'A', render: row => <span style={{ ${pill} }}>{row.a}</span> }]} />`,
  ]) {
    assert.deepEqual(pillLines(source), [1], source);
    assert.match(checkSource('plugins/hub/src/client/List.tsx', source).join(), /^ui-standards\/table-micro-pill: line 1, use StatusPill/);
  }
  assert.deepEqual(pillLines(`<td>\n  <span\n    style={{\n      ${pill},\n    }}\n  >\n    {code}\n  </span>\n  <span style={{ ${pill} }}>x</span></td>`), [2, 9]);
});

test('text, actions, icons and anything outside a cell pass the table pill rule', () => {
  for (const source of [
    `<div><span style={{ ${pill} }}>表外</span></div>`,
    `<td><StatusPill tone="ok">完成</StatusPill><CellCode>{code}</CellCode><CellEmpty /></td>`,
    `<td><StatusPill style={{ ${pill} }}>完成</StatusPill></td>`,
    inCell(pill, 'span', ''), inCell(pill, 'span', '{/* bar */}'),
    `<td><span style={{ ${pill} }} /></td>`,
    inCell(pill.replace('11', '14')), inCell(pill.replace('11', '11.5')), inCell('fontSize: 11'),
    inCell("fontSize: 11, padding: '1px 6px', color: 'var(--muted-foreground)'"),
    inCell(pill, 'button'),
    `<td><Popover><span style={{ ${pill} }}>浮层</span></Popover></td>`,
    `<td>{/* <span style={{ ${pill} }}>x</span> */}</td>`,
    `import { chip } from './styles'; const x = <td><span style={chip}>{code}</span></td>`,
    `<td><span style={chipStyle(status)} className="chip">{code}</span></td>`,
    `const tabs = [{ key: 'a', label: 'A', render: () => <span style={{ ${pill} }}>页签</span> }]`,
  ]) assert.deepEqual(pillLines(source), [], source);
  assert.deepEqual(tableMicroPills('plugins/hub/src/client/list.ts', inCell(pill)), []);
  assert.deepEqual(checkSource('plugins/hub/src/client/List.test.tsx', inCell(pill)), []);
});

test('the table pill baseline is exact per file and style, and can only shrink', () => {
  const target = 'plugins/plm/src/client/Legacy.tsx';
  const [{ style }] = tableMicroPills(target, inCell(pill));
  const baseline = { tableMicroPill: { [target]: { [style]: 1 } } };
  const check = (source, path = target) => checkSource(path, source, csTokenBaseline, baseline).length;
  assert.equal(check(inCell(pill)), 0);
  assert.equal(check(inCell(pill.replaceAll(', ', ',\n  '))), 0, 'formatting is not part of the style');
  assert.equal(check(''), 0);
  assert.equal(check(inCell(pill) + '\n' + inCell(pill)), 1, 'a second copy');
  assert.equal(check(inCell(pill.replace('4', '999'))), 1, 'another style in its place');
  assert.equal(check(inCell(pill), 'plugins/plm/src/client/Other.tsx'), 1, 'another file');

  const stale = source => staleTableMicroPills(() => source, baseline.tableMicroPill);
  assert.deepEqual(stale(inCell(pill)), []);
  for (const source of ['', undefined]) assert.match(stale(source)[0], /lower tableMicroPill for .*Legacy\.tsx to 0/);

  // A cleanup passes with a notice. Only strict mode, off by default, rejects the leftover entry.
  const notices = [];
  assert.deepEqual(staleBaselineErrors(stale(''), false, notice => notices.push(notice)), []);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /^Notice: .*lower tableMicroPill/);
  assert.deepEqual(staleBaselineErrors(stale(''), true, assert.fail), stale(''));
  const before = process.env.STRICT_GUARD_BASELINE;
  try {
    delete process.env.STRICT_GUARD_BASELINE;
    assert.deepEqual(staleBaselineErrors(stale(''), undefined, () => {}), []);
    process.env.STRICT_GUARD_BASELINE = '1';
    assert.deepEqual(staleBaselineErrors(stale(''), undefined, assert.fail), stale(''));
  } finally {
    if (before === undefined) delete process.env.STRICT_GUARD_BASELINE;
    else process.env.STRICT_GUARD_BASELINE = before;
  }

  const files = Object.entries(uiGuardBaseline.tableMicroPill);
  assert.equal(files.length, 0, 'tableMicroPill has no remaining audited files');
  assert.ok(files.every(([path]) => path.startsWith('plugins/plm/src/client/')));
  assert.equal(files.flatMap(([, styles]) => Object.values(styles)).reduce((sum, count) => sum + count, 0), 0);
});

test('config declarations use the shell engine, including quoted DDL and indirect names', () => {
  for (const suffix of ['admin_configs', 'admin_config_snapshots', 'platform_configs', 'config_store']) {
    const name = 'crm_' + suffix;
    for (const source of [
      "defineCollection({ name: '" + name + "' })",
      "export const TABLE = '" + name + "' as const; export default { tableName: TABLE };",
      'db.query(`CREATE TABLE IF NOT EXISTS public."' + name + '" (id int)`)',
    ]) {
      assert.match(checkSource(crmSchema, source).join(), /wheel-reinvention\/table: crm_.*wb_platform_configs.*workbench-shell/);
    }
  }
  assert.deepEqual(checkSource(crmSchema, "db.getCollection('wb_platform_configs'); // {name:'crm_config_store'}"), []);
  assert.deepEqual(checkSource('plugins/workbench-shell/src/schema.ts', "defineCollection({name:'wb_platform_configs'})"), []);
  const owner = 'plugins/plm/src/server/admin-config/collections.ts';
  assert.deepEqual(wheelBaseline.configTables, { [owner]: { rd_admin_configs: 1, rd_admin_config_snapshots: 1 } });
  for (const name of Object.keys(wheelBaseline.configTables[owner])) {
    const source = "const T = '" + name + "'; defineCollection({name:T});";
    assert.deepEqual(checkSource(owner, source), []);
    assert.match(checkSource(owner, source + 'defineCollection({name:T});').join(), /wheel-reinvention\/table/);
    assert.match(checkSource(crmSchema, source).join(), /wheel-reinvention\/table/);
  }
});

const client = 'plugins/crm/src/client/Panel.tsx';
const css = 'plugins/crm/src/client/panel.css';

test('CBS flags raw inputs, search placeholders and grouped filters but leaves ordinary controls alone', () => {
  for (const source of [
    '<input type="date" />',
    ...['筛选', '搜索', '关键词', 'Search', 'filter'].map(word => '<Input placeholder={"' + word + ' records"} />'),
  ]) {
    assert.match(checkSource(client, source).join(),
      /cbs-governance\/custom-filter-toolbar: line 1, .*@soundworkbench\/workbench-kit.*CollectionView.*FilterBar/);
  }
  for (const source of [
    '<div className="filter-row"><Select /><DatePicker /></div>',
    '<div role="toolbar"><Select /><Select /></div>',
    '<div><Select value={filters.kind} /><Select value={filters.region} /></div>',
  ]) {
    assert.deepEqual(cbsFindings(client, source).map(hit => hit.rule), ['custom-filter-toolbar', 'custom-filter-toolbar']);
  }
  assert.deepEqual(checkSource(client, `
    const form = <form><Input placeholder="Name" /><Select /><Select /></form>;
    const actions = <div role="toolbar"><Button /><Button /></div>;
    // <input placeholder="搜索" />
  `), []);
});

test('CBS detects fixed styles, dialog roles and depth-based indentation in TSX', () => {
  for (const source of [
    "const overlay = {position: 'fixed'};",
    '<div style={{ "position": "fixed" }} />',
    '<aside role="dialog" />',
    "<div role={'dialog'} />",
  ]) {
    assert.match(checkSource(client, source).join(), /custom-fixed-drawer.*DetailDrawer.*Dialog.*ConfirmDangerDialog/);
  }
  for (const source of [
    'const style = { paddingLeft: 8 + depth * 16 };',
    '<li style={{ marginLeft: (row.level - 1) * 12 }} />',
    'const style = { paddingLeft: `${12 * node.depth}px` };',
  ]) {
    assert.match(checkSource(client, source).join(), /custom-indent-tree.*HierarchyTreeTable.*CategoryTreeSidebar/);
  }
  assert.deepEqual(checkSource(client, `
    const example = 'role="dialog"';
    /* position: 'fixed', paddingLeft: level * 4 */
    const style = { position: 'sticky', paddingLeft: width * 2, marginLeft: 16, zIndex: depth * 4 };
  `), []);
});

test('CBS exemptions require a matching workbench-kit value import and stay local to their rule', () => {
  for (const [source, names] of [
    ['<input />', ['CollectionView', 'RecordCollectionView', 'FilterBar', 'SavedViewsBar', 'QuickFilterStrip',
      'CategoryTreeSidebar', 'CommandInput', 'Search', 'SearchDialog', 'WorkbenchFacetFilterBar', 'FacetFilterBar']],
    ['<div role="dialog" />', ['DetailDrawer', 'Dialog', 'Sheet', 'ConfirmDangerDialog', 'AlertDialog', 'Popover']],
    ['const style = { marginLeft: level * 10 };', ['HierarchyTreeTable', 'CategoryTreeSidebar']],
  ]) {
    for (const name of names) {
      const header = "import { " + name + " as Shared } from '@soundworkbench/workbench-kit/patterns';\n";
      const local = name.endsWith('CollectionView') ? '<Shared placeholder="搜索" />' :
        '<Shared>{' + source.replace('const style = ', '').replace(';', '') + '}</Shared>';
      assert.deepEqual(checkCbsGovernance(client, header + local), [], name);
      assert.equal(checkCbsGovernance(client, header + source).length, 1, name);
      assert.equal(checkCbsGovernance(client, header + '<Shared />;\n' + source).length, 1, name);
    }
    const header = "import { " + names[0] + " } from '@soundworkbench/workbench-kit';\n";
    for (const fake of ['// ' + header, header.replace('import ', 'import type '),
      header.replace('{ ', '{ type '), header.replace('workbench-kit', 'workbench-kit-local')]) {
      assert.equal(checkCbsGovernance(client, fake + source).length, 1, fake);
    }
  }
  const mixed = "import * as Kit from '@soundworkbench/workbench-kit';\n<Kit.Dialog><input role='dialog' /></Kit.Dialog>";
  assert.deepEqual(cbsFindings(client, mixed).map(hit => hit.rule), ['custom-filter-toolbar']);
  const kit = "import * as Kit from '@soundworkbench/workbench-kit';\n";
  assert.deepEqual(checkCbsGovernance(client, kit + '<Kit.FilterBar filters={<input />} />'), []);
  assert.equal(checkCbsGovernance(client, kit + '<Kit.CollectionView contextBar={<input />} />').length, 1);
  const siblings = '<><Kit.CollectionView /><Kit.DetailDrawer /><div className="filters"><Select /><Select /></div><div role="dialog" /></>';
  assert.deepEqual(cbsFindings(client, kit + siblings).map(hit => hit.rule),
    ['custom-fixed-drawer', 'custom-filter-toolbar', 'custom-filter-toolbar']);
});

test('CBS component rules cover only business client TSX and ratchet every occurrence by file and fingerprint', () => {
  const samples = [
    ['custom-filter-toolbar', '<input name="a" />;', '<input name="b" />;'],
    ['custom-fixed-drawer', 'const a = { position: "fixed" };', '<aside role="dialog" />;'],
    ['custom-indent-tree', 'const a = { paddingLeft: depth * 12 };', 'const a = { paddingLeft: depth * 20 };'],
  ];
  const source = samples.map(([, sample]) => sample).join('\n');
  for (const path of ['plugins/workbench-shell/src/client/Panel.tsx', 'plugins/crm/src/client/tests/Panel.tsx',
    'plugins/crm/src/client/Panel.test.tsx', 'plugins/crm/src/server/Panel.tsx', 'packages/kit/src/client/Panel.tsx',
    'plugins/crm/src/client/Panel.ts', 'plugins/crm/src/client/Panel.jsx']) {
    assert.deepEqual(cbsFindings(path, source), [], path);
  }
  const other = 'plugins/ontology-core/src/client/nested/Other.tsx';
  for (const [rule, sample, changed] of samples) {
    const [{ key }] = cbsFindings(client, sample);
    const baseline = { [rule]: { [client]: { [key]: 1 } } };
    assert.deepEqual(checkCbsGovernance(client, sample, baseline), []);
    assert.deepEqual(checkCbsGovernance(client, '', baseline), []);
    assert.equal(checkCbsGovernance(other, sample, baseline).length, 1);
    assert.equal(checkCbsGovernance(client, changed, baseline).length, 1);
    const duplicate = checkCbsGovernance(client, sample + '\n' + sample, baseline);
    assert.equal(duplicate.length, 1);
    assert.ok(duplicate[0].includes('cbs-governance/' + rule + ': line 2,'));
  }
});

test('top-level role and product line arrays catch typed literals, spreads, records and Set inputs', () => {
  for (const source of [
    "export const ALLOWED_ROLES: readonly string[] = [\n 'reader'\n] as const;",
    "const TASK_ROLE_LIST = Object.freeze(['editor']);",
    "const WRITE_ROLES = [...shared, 'editor'] satisfies string[];",
    "const READ_ROLES = new Set<string>(['reader']);",
    "const TASK_ROLES = [{code: 'reader'}];",
  ]) assert.match(checkSource(crmSchema, source).join(), /cbs-governance\/hardcoded-role-array/);
  for (const source of [
    "export const PRODUCT_LINE_OPTIONS = [{value: 'A', label: 'Alpha'}];",
    "const DEFAULT_OWNER_LINES = (['Alpha'] as const);",
  ]) assert.match(checkSource(client, source).join(), /cbs-governance\/hardcoded-product-lines.*product_lines/);
  assert.deepEqual(checkSource(client, `
    // const ALLOWED_ROLES = ['demo'];
    const READ_ROLES = [...shared], EMPTY_ROLES = [], MORE_ROLES = [roleFromHost];
    const PRODUCT_LINES = dictionary('product_lines').map(item => item.value);
    function local() { const WRITE_ROLES = ['local']; }
  `), []);
});

test('body size checks ignore headings, comments, explicit font exemptions and nonliteral sizes', () => {
  for (const value of ['14', "'14px'", '"14px"']) {
    assert.match(checkSource(client, '<p style={{fontSize: ' + value + '}} />').join(),
      /cbs-governance\/bare-14px-body.*--sw-text-body.*--sw-text-card-title/);
  }
  assert.match(checkSource(css, '.body {font-size: 14px !important}').join(), /bare-14px-body/);
  assert.deepEqual(checkSource(css, `
    .panel-title {
      font-size: 14px;
    }
    h4, .heading { font-size: 14px }
    .body { font-size: var(--sw-text-body, 14px) }
    /* font-size: 14px */
    .special { font-size: 14px } /* guard-allow-font: vendor label */
  `), []);
  assert.deepEqual(checkSource(client, `
    const x = <h2 style={{fontSize: 14}} />;
    const heading = {fontSize: 14};
    const text = {fontSize: 14.5};
    // guard-allow-font: vendor label
    const label = {fontSize: 14};
    // fontSize: 14
  `), []);
});

test('padding belongs to the page selector and short pixel heights include both bounds', () => {
  for (const source of ['.sw-page {padding:24px}', '.app .sw-page-shell, .other {\n color: inherit; padding: 24px 0; }']) {
    assert.match(checkSource(css, source).join(), /cbs-governance\/wide-page-padding.*--sw-page-pad-y.*--sw-page-pad-x/);
  }
  assert.match(checkSource(client, 'const css = `.sw-page-shell {padding:24px}`;').join(), /wide-page-padding/);
  assert.deepEqual(checkSource(css, `
    .sw-page {padding: var(--sw-page-pad-y) var(--sw-page-pad-x)}
    .sw-page .card, .sw-page-content {padding: 24px}
    .other {padding: 24px}
    @media (max-height: 600px) { .card {max-height: 399px} }
    .tall { max-height: 801px }
  `), []);
  for (const value of [400, 544, 800]) {
    assert.match(checkSource(css, '.box {max-height:' + value + 'px}').join(), /cbs-governance\/fixed-short-box.*flex: 1; min-height: 0/);
  }
  for (const value of ['400', "'720px'", '800']) {
    assert.match(checkSource(client, 'const style = {maxHeight:' + value + '}').join(), /fixed-short-box/);
  }
  assert.deepEqual(checkSource(client, "const style = {maxHeight:'70vh', height: 500}"), []);
});

test('all shell token writes are forbidden even with an injected allowance, reads stay legal', () => {
  for (const suffix of ['sidebar-width', 'detail-rail-left', 'detail-rail-right', 'text-body',
    'text-base', 'text-card-title', 'page-pad-x', 'page-pad-y']) {
    const token = '--sw-' + suffix;
    const source = '.panel {' + token + ': 1rem}';
    const [{ rule, key }] = cbsFindings(css, source);
    assert.equal(rule, 'shell-token-override');
    assert.match(checkCbsGovernance(css, source, { [rule]: { [css]: { [key]: 1 } } }).join(), /shell-token-override/);
    assert.match(checkSource(client, "const style = {'" + token + "': '1rem'}").join(), /cbs-governance\/shell-token-override/);
    assert.match(checkSource(client, "style.setProperty('" + token + "', '1rem')").join(), /shell-token-override/);
    assert.deepEqual(checkSource(css, '.panel {' + token + '-extra: var(' + token + ')} /* ' + source + ' */'), []);
    assert.deepEqual(checkSource('packages/workbench-kit/src/theme.css', source), []);
    assert.deepEqual(checkSource('plugins/workbench-shell/src/client/theme.css', source), []);
  }
});

test('CBS path boundaries distinguish shared constants, business clients and tests', () => {
  const source = "const WRITE_ROLES = ['reader']; const style = {fontSize: 14};";
  for (const path of ['plugins/workbench-shell/src/client/Panel.tsx', 'plugins/crm/src/client/tests/Panel.tsx',
    'plugins/crm/src/client/Panel.test.tsx', 'plugins/crm/src/__tests__/x.ts', 'packages/kit/src/client/x.ts']) {
    assert.deepEqual(checkSource(path, source), []);
  }
  assert.deepEqual(cbsFindings('plugins/ontology-core/src/client/x.ts', source).map(hit => hit.rule), ['bare-14px-body']);
  assert.deepEqual(cbsFindings(crmSchema, source).map(hit => hit.rule), ['hardcoded-role-array']);
});

test('CBS allowances cannot transfer between files, literals or styles, and duplicates exceed the limit', () => {
  for (const [source, changed] of [
    ["const READ_ROLES = ['reader'];", "const READ_ROLES = ['reader', 'editor'];"],
    ["const PRODUCT_LINES = ['Alpha'];", "const PRODUCT_LINES = ['Beta'];"],
    ['const body = {fontSize: 14};', 'const label = {fontSize: 14};'],
    ['.sw-page {padding:24px}', '.sw-page-shell {padding:24px}'],
    ['const box = {maxHeight: 400};', 'const box = {maxHeight: 600};'],
  ]) {
    const [{ rule, key }] = cbsFindings(client, source);
    const baseline = { [rule]: { [client]: { [key]: 1 } } };
    assert.deepEqual(checkCbsGovernance(client, source, baseline), []);
    assert.deepEqual(checkCbsGovernance(client, '', baseline), []);
    assert.equal(checkCbsGovernance(client, source + '\n' + source, baseline).length, 1);
    assert.equal(checkCbsGovernance(client, changed, baseline).length, 1);
    assert.equal(checkCbsGovernance(client + '.ts', source, baseline).length, 1);
  }
  assert.deepEqual(cbsBaseline['hardcoded-product-lines'], {});
  const ceilings = { 'hardcoded-role-array': 23, 'hardcoded-product-lines': 0, 'bare-14px-body': 39,
    'wide-page-padding': 0, 'fixed-short-box': 7,
    'custom-filter-toolbar': 488, 'custom-fixed-drawer': 3, 'custom-indent-tree': 2 };
  for (const [rule, files] of Object.entries(cbsBaseline)) {
    const counts = Object.values(files).flatMap(entries => Object.values(entries));
    assert.ok(counts.every(count => Number.isSafeInteger(count) && count > 0));
    assert.ok(counts.reduce((sum, count) => sum + count, 0) <= ceilings[rule], rule);
  }
});
