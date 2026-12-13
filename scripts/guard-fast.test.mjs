import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkSource, checkUiStandardsDoc, csTokenBaseline } from './guard-fast.mjs';
import { auditBundle, budget, ui } from '../packages/workbench-kit/runtime.mjs';

const file = 'plugins/rd/src/Page.tsx';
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
